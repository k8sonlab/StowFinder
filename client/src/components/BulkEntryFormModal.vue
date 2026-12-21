<template>
  <ModalShell title="Add Multiple Items" wide class="bulk-modal" @close="close">
    <form ref="form" class="bulk-form" @submit.prevent="saveAll">
      <fieldset :disabled="saving">
        <div class="bulk-settings">
          <label>
            Category *
            <select v-model="chosenCategory" aria-label="Category" required>
              <option value="">Select Category</option>
              <option v-for="category in categories" :key="category.id" :value="category.id">{{ categoryLabel(category) }}</option>
            </select>
          </label>
          <label>
            Shared Container
            <select v-model="defaultBox" aria-label="Shared Container">
              <option value="">-- Select Container --</option>
              <option v-for="box in boxes" :key="box.id" :value="box.id">
                {{ box.storage_id }} - {{ box.box_name }} ({{ box.shelf_code }})
              </option>
            </select>
          </label>
        </div>

        <table v-if="chosenCategory" class="bulk-table">
          <thead>
            <tr>
              <th scope="col">#</th>
              <th v-for="field in shownFields" :key="field.id" scope="col">{{ field.label }}</th>
              <th scope="col">Container *</th>
              <th scope="col">Quantity</th>
              <th scope="col">Notes</th>
              <th scope="col">Actions</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="(row, index) in rows" :key="row.id">
              <th scope="row">{{ index + 1 }}</th>
              <td v-for="field in shownFields" :key="field.id" :data-label="field.is_required ? `${field.label} *` : field.label">
                <FieldInput v-model="row.values[field.key]" :field="field" compact @option-added="onOptionAdded" />
              </td>
              <td data-label="Container *">
                <select v-model="row.containerId" aria-label="Container" :required="!defaultBox">
                  <option value="">{{ defaultBox ? 'Shared container' : '-- Select --' }}</option>
                  <option v-for="box in boxes" :key="box.id" :value="box.id">{{ box.storage_id }} - {{ box.box_name }}</option>
                </select>
              </td>
              <td data-label="Quantity">
                <input v-model.number="row.quantity" aria-label="Quantity" type="number" min="0" max="2147483647" step="1" />
              </td>
              <td data-label="Notes">
                <input v-model="row.notes" aria-label="Notes" type="text" />
              </td>
              <td class="row-actions" data-label="Actions">
                <button type="button" :aria-label="`Duplicate row ${index + 1}`" :title="`Duplicate row ${index + 1}`" @click="duplicateRow(row)"><Copy :size="16" /></button>
                <button type="button" :aria-label="`Remove row ${index + 1}`" :title="`Remove row ${index + 1}`" @click="removeRow(row)"><Trash2 :size="16" /></button>
                <span v-if="row.error" class="row-error" role="alert">{{ row.error }}</span>
              </td>
            </tr>
          </tbody>
        </table>
        <button v-if="chosenCategory" type="button" class="add-row" @click="addRow"><Plus :size="16" /> Add Row</button>
      </fieldset>

      <div class="bulk-footer">
        <span role="status">{{ saving ? 'Saving items...' : `${rows.length} items` }}</span>
        <button type="submit" class="save-button" :disabled="saving || !chosenCategory || !rows.length">Save All</button>
        <button type="button" :disabled="saving" @click="close">Cancel</button>
      </div>
    </form>
  </ModalShell>
</template>

<script setup>
import { computed, ref, watch } from 'vue';
import { Copy, Plus, Trash2 } from '@lucide/vue';
import ModalShell from './ModalShell.vue';
import FieldInput from './FieldInput.vue';
import { categoriesService, entriesService } from '../services/api.js';
import { errorMessage, notifyError, notifyInfo } from '../composables/useNotifications.js';
import { blankValues, valuesPayload, visibleFields } from '../config/entryFields.js';

const props = defineProps({
  categories: { type: Array, default: () => [] },
  boxes: { type: Array, default: () => [] },
  // The category the list is showing; rows start in it
  categoryId: { type: String, default: '' }
});
const emit = defineEmits(['saved', 'close', 'option-added']);
const form = ref(null);
const chosenCategory = ref(props.categoryId || '');
const fieldsByCategory = ref({});
const defaultBox = ref('');
const drafts = ref({});
const saving = ref(false);
let nextId = 1;

const categoryLabel = (category) => `${category.emoji ? `${category.emoji} ` : ''}${category.name}`;
const fields = computed(() => fieldsByCategory.value[chosenCategory.value] ?? []);
const shownFields = computed(() => visibleFields(fields.value));
const rows = computed(() => drafts.value[chosenCategory.value] ?? []);

const newRow = () => ({ id: nextId++, values: blankValues(fields.value), containerId: '', quantity: 0, notes: '', error: '' });
const addRow = () => rows.value.push(newRow());
const duplicateRow = (row) => rows.value.push({ ...row, id: nextId++, values: { ...row.values }, error: '' });
const removeRow = (row) => { drafts.value[chosenCategory.value] = rows.value.filter((candidate) => candidate.id !== row.id); };
const close = () => { if (!saving.value) emit('close'); };

// A dropdown value just added joins the list at once
const onOptionAdded = (field, value) => {
  const target = fields.value.find((candidate) => candidate.id === field.id);
  if (target && !(target.options || []).some((option) => option.value === value)) target.options = [...(target.options || []), { value }];
  emit('option-added', field, value);
};

watch(chosenCategory, async (categoryId) => {
  if (!categoryId) return;
  if (!fieldsByCategory.value[categoryId]) {
    try {
      const response = await categoriesService.getFields(categoryId);
      fieldsByCategory.value[categoryId] = response.data || [];
    } catch (failure) {
      console.error('Error loading fields:', failure);
      notifyError(errorMessage(failure, 'Could not load the fields of this category.'));
      // A failure for a category that is no longer chosen must not undo the current choice
      if (chosenCategory.value === categoryId) chosenCategory.value = '';
      return;
    }
  }
  // A category whose rows were all saved starts again with fresh rows when it is chosen again
  if (chosenCategory.value === categoryId && !drafts.value[categoryId]) drafts.value[categoryId] = [newRow(), newRow()];
}, { immediate: true });

const saveAll = async () => {
  if (saving.value || !chosenCategory.value || !rows.value.length || !form.value.reportValidity()) return;
  saving.value = true;
  const categoryId = chosenCategory.value;
  // The save belongs to the category and fields it started with, whatever happens to the choice meanwhile
  const categoryFields = fields.value;
  const categoryRows = [...rows.value];
  let saved = 0;
  try {
    for (const row of categoryRows) {
      row.error = '';
      try {
        await entriesService.create({
          category_id: categoryId,
          container_id: row.containerId || defaultBox.value || null,
          quantity: Number.isFinite(row.quantity) ? row.quantity : 0,
          notes: row.notes || '',
          values: valuesPayload(categoryFields, row.values)
        });
        drafts.value[categoryId] = (drafts.value[categoryId] ?? []).filter((candidate) => candidate.id !== row.id);
        saved++;
      } catch (failure) {
        row.error = errorMessage(failure, 'Could not save this item.');
      }
    }
  } finally {
    saving.value = false;
    if (saved) {
      emit('saved');
      notifyInfo(`${saved} ${saved === 1 ? 'item' : 'items'} added.`);
    }
    if (!drafts.value[categoryId]?.length) {
      delete drafts.value[categoryId];
      const remaining = Object.keys(drafts.value).find((key) => drafts.value[key].length);
      if (remaining) chosenCategory.value = remaining;
      else emit('close');
    }
  }
};
</script>

<style scoped>
.bulk-modal {
  --modal-max-width: 1600px;
}

.bulk-form { padding: 1.25rem; }
fieldset { border: 0; padding: 0; margin: 0; min-width: 0; }
.bulk-settings { display: grid; grid-template-columns: 1fr 1fr; gap: 1rem; margin-bottom: 1.25rem; }
.bulk-settings label { display: grid; gap: 0.5rem; font-weight: 500; }
input, select { width: 100%; min-width: 0; padding: 0.5rem; border: 1px solid var(--border-strong); border-radius: 4px; font: inherit; background: var(--surface); color: var(--text); }
input:focus, select:focus { outline: 2px solid var(--accent); outline-offset: 1px; }
input[type="checkbox"] { width: 1rem; height: 1rem; }
.bulk-table { width: 100%; table-layout: fixed; border-collapse: collapse; font-size: 0.85rem; }
th, td { padding: 0.4rem; text-align: left; vertical-align: top; overflow-wrap: anywhere; border-bottom: 1px solid var(--border); }
thead th { background: var(--surface-2); }
th:first-child { width: 2rem; }
th:last-child { width: 5.5rem; }
button { display: inline-flex; align-items: center; justify-content: center; gap: 0.4rem; border: 1px solid var(--border-strong); border-radius: 4px; background: var(--surface); color: var(--text); padding: 0.6rem 0.9rem; font: inherit; cursor: pointer; }
button:hover { background: var(--surface-2); }
button:disabled { opacity: 0.6; cursor: not-allowed; }
.row-actions button { width: 2rem; height: 2rem; padding: 0; margin-right: 0.2rem; }
.row-error { display: block; margin-top: 0.5rem; color: var(--danger-hover); }
.add-row { margin-top: 1rem; }
.bulk-footer { display: flex; flex-wrap: wrap; align-items: center; gap: 0.75rem; margin-top: 1.25rem; }
.bulk-footer span { margin-right: auto; }
.save-button { background: var(--accent-solid); color: white; border-color: var(--accent-solid); }
.save-button:hover { background: var(--accent-solid-hover); }

@media (max-width: 1100px) {
  .bulk-table, tbody { display: block; }
  thead { display: none; }
  tr { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 0.75rem; border-bottom: 1px solid var(--border-strong); padding: 1rem 0; }
  th:first-child { width: auto; grid-column: 1 / -1; }
  td { border: 0; padding: 0; min-width: 0; }
  td::before { content: attr(data-label); display: block; margin-bottom: 0.4rem; font-weight: 500; }
  .row-actions { grid-column: 1 / -1; }
}

@media (max-width: 600px) {
  .bulk-settings { grid-template-columns: minmax(0, 1fr); }
  tr { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .bulk-form { padding: 1rem; }
}
</style>