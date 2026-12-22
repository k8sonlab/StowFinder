<template>
  <ModalShell :title="`Import CSV into ${category.name}`" wide @close="close">
    <div class="csv-import">
      <div class="csv-file">
        <label>
          CSV file
          <input type="file" accept=".csv,text/csv" aria-label="CSV file" :disabled="busy" @change="onFile" />
        </label>
        <button type="button" @click="downloadTemplate">Download template</button>
      </div>
      <p class="csv-hint">The first row must be the column names. Columns are matched to fields by name; you can change the match below. Nothing is saved until you press Import.</p>

      <p v-if="error" class="csv-error" role="alert">{{ error }}</p>

      <template v-if="preview">
        <div class="csv-settings">
          <label>
            One container for the whole file
            <select v-model="containerId" aria-label="Container for the whole file" :disabled="busy" @change="check()">
              <option value="">None (use a Container column)</option>
              <option v-for="box in boxes" :key="box.id" :value="box.id">{{ box.storage_id }} - {{ box.box_name }}</option>
            </select>
          </label>
        </div>

        <table class="csv-map">
          <thead>
            <tr><th scope="col">Column in the file</th><th scope="col">Goes to</th></tr>
          </thead>
          <tbody>
            <tr v-for="(header, column) in preview.headers" :key="column">
              <th scope="row">{{ header }}</th>
              <td>
                <select :value="targetToValue(mapping[column])" :aria-label="`Target for ${header}`" :disabled="busy" @change="onMap(column, $event.target.value)">
                  <option value="ignore">Ignore</option>
                  <option v-for="field in fields" :key="field.key" :value="`field:${field.key}`">{{ field.label }}</option>
                  <option value="quantity">Quantity</option>
                  <option value="notes">Notes</option>
                  <option value="container">Container</option>
                </select>
              </td>
            </tr>
          </tbody>
        </table>

        <p class="csv-summary" role="status">
          {{ preview.rows.length }} rows: {{ preview.valid }} ready, {{ preview.invalid }} with errors.
        </p>

        <div v-if="preview.new_options.length" class="csv-choice">
          <p>These dropdown values do not exist yet:</p>
          <ul>
            <li v-for="option in preview.new_options" :key="`${option.key}:${option.value}`">
              {{ fieldLabel(option.key) }}: <strong>{{ option.value }}</strong> (rows {{ option.rows.join(', ') }})
            </li>
          </ul>
          <label>
            <input v-model="onNewOption" type="radio" value="add" name="new-option" /> Add them as options
          </label>
          <label>
            <input v-model="onNewOption" type="radio" value="skip" name="new-option" /> Skip those rows
          </label>
        </div>

        <div v-if="preview.invalid" class="csv-choice">
          <ul class="csv-errors">
            <li v-for="row in failedRows" :key="row.row"><strong>Row {{ row.row }}:</strong> {{ row.errors.join('; ') }}</li>
          </ul>
          <p v-if="preview.invalid > failedRows.length">…and {{ preview.invalid - failedRows.length }} more.</p>
          <label>
            <input v-model="skipErrors" type="checkbox" /> Skip rows with errors and import the rest
          </label>
        </div>

        <table v-if="sampleRows.length" class="csv-sample">
          <caption>First rows</caption>
          <thead>
            <tr>
              <th scope="col">Row</th>
              <th v-for="field in mappedFields" :key="field.key" scope="col">{{ field.label }}</th>
              <th scope="col">Qty</th>
              <th scope="col">Notes</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="row in sampleRows" :key="row.row" :class="{ 'row-bad': row.errors.length }">
              <th scope="row">{{ row.row }}</th>
              <td v-for="field in mappedFields" :key="field.key">{{ row.values[field.key] ?? '' }}</td>
              <td>{{ row.quantity }}</td>
              <td>{{ row.notes }}</td>
            </tr>
          </tbody>
        </table>
      </template>

      <div class="csv-footer">
        <span role="status">{{ busy ? 'Working...' : '' }}</span>
        <button type="button" class="save-button" :disabled="!canImport" @click="runImport">Import {{ importCount }} {{ importCount === 1 ? 'item' : 'items' }}</button>
        <button type="button" :disabled="busy" @click="close">Cancel</button>
      </div>
    </div>
  </ModalShell>
</template>

<script setup>
import { computed, ref } from 'vue';
import ModalShell from './ModalShell.vue';
import { categoriesService } from '../services/api.js';
import { errorMessage, notifyInfo } from '../composables/useNotifications.js';
import { csvTemplate, targetToValue, valueToTarget } from '../utils/csvTemplate.js';

const props = defineProps({
  category: { type: Object, required: true },
  fields: { type: Array, default: () => [] },
  boxes: { type: Array, default: () => [] }
});
const emit = defineEmits(['close', 'imported']);

const csv = ref('');
const preview = ref(null);
const mapping = ref([]);
const containerId = ref('');
const onNewOption = ref('');
const skipErrors = ref(false);
const busy = ref(false);
const error = ref('');

const failedRows = computed(() => (preview.value?.rows || []).filter((row) => row.errors.length).slice(0, 20));
const sampleRows = computed(() => (preview.value?.rows || []).slice(0, 5));
const mappedFields = computed(() => {
  const keys = new Set(mapping.value.filter((target) => target.to === 'field').map((target) => target.key));
  return props.fields.filter((field) => keys.has(field.key));
});
const fieldLabel = (key) => props.fields.find((field) => field.key === key)?.label || key;

const skippedBecauseOfOptions = computed(() => {
  if (onNewOption.value !== 'skip') return new Set();
  return new Set(preview.value.new_options.flatMap((option) => option.rows));
});
const importCount = computed(() => {
  if (!preview.value) return 0;
  return preview.value.rows.filter((row) => !row.errors.length && !skippedBecauseOfOptions.value.has(row.row)).length;
});
const canImport = computed(() => {
  if (!preview.value || busy.value) return false;
  if (preview.value.new_options.length && !onNewOption.value) return false;
  if (preview.value.invalid && !skipErrors.value) return false;
  return importCount.value > 0;
});

const requestBody = () => ({
  csv: csv.value,
  mapping: mapping.value,
  ...(containerId.value ? { container_id: containerId.value } : {})
});

// Asks the server to check the file with the current mapping and container; nothing is saved
async function check(withMapping = true) {
  busy.value = true;
  error.value = '';
  try {
    const body = requestBody();
    if (!withMapping) delete body.mapping;
    const { data } = await categoriesService.importPreview(props.category.id, body);
    preview.value = data;
    mapping.value = data.mapping;
    if (!data.new_options.length) onNewOption.value = '';
  } catch (failure) {
    preview.value = null;
    error.value = errorMessage(failure, 'Could not read this file.');
  } finally {
    busy.value = false;
  }
}

const readFile = (file) => new Promise((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(String(reader.result));
  reader.onerror = () => reject(reader.error);
  reader.readAsText(file);
});

async function onFile(event) {
  const file = event.target.files?.[0];
  preview.value = null;
  error.value = '';
  if (!file) return;
  try {
    csv.value = await readFile(file);
  } catch {
    error.value = 'Could not open this file.';
    return;
  }
  await check(false);
}

const onMap = (column, value) => {
  const next = [...mapping.value];
  next[column] = valueToTarget(value);
  mapping.value = next;
  check();
};

function downloadTemplate() {
  const blob = new Blob([csvTemplate(props.fields)], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `${props.category.name.replace(/[^\p{L}\p{N}]+/gu, '-')}-template.csv`;
  link.click();
  URL.revokeObjectURL(url);
}

async function runImport() {
  busy.value = true;
  error.value = '';
  try {
    const body = {
      ...requestBody(),
      on_error: skipErrors.value ? 'skip' : 'stop',
      ...(onNewOption.value ? { on_new_option: onNewOption.value } : {})
    };
    const { data } = await categoriesService.importCsv(props.category.id, body);
    notifyInfo(`${data.created} ${data.created === 1 ? 'item' : 'items'} imported${data.skipped ? `, ${data.skipped} skipped` : ''}.`);
    emit('imported');
    emit('close');
  } catch (failure) {
    error.value = errorMessage(failure, 'Could not import this file. Nothing was saved.');
  } finally {
    busy.value = false;
  }
}

const close = () => {
  if (!busy.value) emit('close');
};
</script>

<style scoped>
.csv-import { padding: 1.25rem; display: grid; gap: 1rem; }
.csv-file { display: flex; flex-wrap: wrap; gap: 1rem; align-items: flex-end; justify-content: space-between; }
.csv-file label, .csv-settings label { display: grid; gap: 0.5rem; font-weight: 500; }
.csv-hint { margin: 0; color: var(--text-muted); font-size: 0.9rem; }
.csv-error { margin: 0; color: var(--danger-hover); }
input[type="file"], select { width: 100%; min-width: 0; padding: 0.5rem; border: 1px solid var(--border-strong); border-radius: 4px; font: inherit; background: var(--surface); color: var(--text); }
select:focus { outline: 2px solid var(--accent); outline-offset: 1px; }
table { width: 100%; border-collapse: collapse; font-size: 0.9rem; }
th, td { padding: 0.4rem; text-align: left; vertical-align: top; overflow-wrap: anywhere; border-bottom: 1px solid var(--border); }
thead th, caption { background: var(--surface-2); }
caption { text-align: left; padding: 0.4rem; font-weight: 500; }
.row-bad { color: var(--danger-hover); }
.csv-summary { margin: 0; font-weight: 500; }
.csv-choice { display: grid; gap: 0.5rem; padding: 0.75rem; border: 1px solid var(--border-strong); border-radius: 4px; }
.csv-choice p, .csv-choice ul { margin: 0; }
.csv-choice ul { padding-left: 1.25rem; }
.csv-errors { max-height: 10rem; overflow-y: auto; }
.csv-choice label { display: flex; align-items: center; gap: 0.5rem; }
.csv-choice input { width: 1rem; height: 1rem; }
button { display: inline-flex; align-items: center; justify-content: center; gap: 0.4rem; border: 1px solid var(--border-strong); border-radius: 4px; background: var(--surface); color: var(--text); padding: 0.6rem 0.9rem; font: inherit; cursor: pointer; }
button:hover { background: var(--surface-2); }
button:disabled { opacity: 0.6; cursor: not-allowed; }
.csv-footer { display: flex; flex-wrap: wrap; align-items: center; gap: 0.75rem; }
.csv-footer span { margin-right: auto; }
.save-button { background: var(--accent-solid); color: white; border-color: var(--accent-solid); }
.save-button:hover:not(:disabled) { background: var(--accent-solid-hover); }
</style>
