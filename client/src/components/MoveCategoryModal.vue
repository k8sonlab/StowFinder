<template>
  <ModalShell :title="`Delete ${category.name}`" wide @close="emit('close')">
    <div class="modal-content">
      <p>
        <strong>{{ count }}</strong> item{{ count === 1 ? '' : 's' }} {{ count === 1 ? 'is' : 'are' }} in this category. What should happen to
        {{ count === 1 ? 'it' : 'them' }}?
      </p>

      <label class="choice-row">
        <input v-model="action" type="radio" value="move" :disabled="others.length === 0" />
        Move the items to another category
      </label>
      <label class="choice-row">
        <input v-model="action" type="radio" value="delete" />
        Delete the items too
      </label>

      <template v-if="action === 'move'">
        <label class="block">
          Move to
          <select v-model="targetId" aria-label="Move items to">
            <option v-for="other in others" :key="other.id" :value="other.id">{{ other.emoji || '📁' }} {{ other.name }}</option>
          </select>
        </label>

        <table v-if="sourceFields.length > 0" class="mapping" aria-label="Field mapping">
          <thead><tr><th>Field in {{ category.name }}</th><th>Goes into</th></tr></thead>
          <tbody>
            <tr v-for="field in sourceFields" :key="field.id">
              <td>{{ field.label }} <span class="type">{{ field.type }}</span></td>
              <td>
                <select v-model="mapping[field.id]" :aria-label="`Where ${field.label} goes`">
                  <option value="">Do not keep</option>
                  <option v-for="target in targetsFor(field)" :key="target.id" :value="target.id">{{ target.label }} ({{ target.type }})</option>
                </select>
              </td>
            </tr>
          </tbody>
        </table>
        <p class="hint">Quantity, notes and container always move with the item.</p>

        <div v-if="preview" class="preview" role="status">
          <p>{{ preview.entries }} item{{ preview.entries === 1 ? '' : 's' }} will move to <strong>{{ preview.target }}</strong>.</p>
          <p v-for="field in preview.dropped" :key="field.field_id" class="warn">
            {{ field.label }}: {{ field.values }} value{{ field.values === 1 ? '' : 's' }} will be lost.
          </p>
          <p v-for="added in preview.new_options" :key="added.field_id" class="note">
            New choices added to {{ added.label }}: {{ added.values.join(', ') }}.
          </p>
        </div>
        <label class="choice-row">
          <input v-model="deleteSource" type="checkbox" />
          Delete {{ category.name }} afterwards
        </label>
      </template>

      <template v-else>
        <p class="warn">The {{ count }} item{{ count === 1 ? '' : 's' }} and {{ count === 1 ? 'its' : 'their' }} values will be deleted. This cannot be undone.</p>
        <label class="block">
          Type the category name to confirm
          <input v-model="typed" :placeholder="category.name" aria-label="Type the category name" />
        </label>
      </template>
    </div>

    <div class="modal-actions">
      <button type="button" class="btn-secondary" @click="emit('close')">Cancel</button>
      <button v-if="action === 'move'" type="button" class="btn-primary" :disabled="busy || !targetId || !preview" @click="runMove">
        Move {{ count }} item{{ count === 1 ? '' : 's' }}
      </button>
      <button v-else type="button" class="btn-danger" :disabled="busy || typed.trim() !== category.name" @click="runDelete">
        Delete category and items
      </button>
    </div>
  </ModalShell>
</template>

<script setup>
import { computed, onMounted, ref, watch } from 'vue';
import ModalShell from './ModalShell.vue';
import { categoriesService } from '../services/api.js';
import { canMove, suggestMapping } from '../config/fieldConversion.js';
import { errorMessage, notifyError, notifyInfo } from '../composables/useNotifications.js';
import { deletedMessage } from '../config/categoryMessages.js';

const props = defineProps({
  category: { type: Object, required: true },
  count: { type: Number, required: true },
  sourceFields: { type: Array, required: true },
  // Every category, including this one
  categories: { type: Array, required: true }
});
const emit = defineEmits(['close', 'done']);

const chosenTarget = computed(() => props.categories.find((cat) => cat.id === targetId.value));
const others = computed(() => props.categories.filter((cat) => cat.id !== props.category.id));
const action = ref(others.value.length > 0 ? 'move' : 'delete');
const targetId = ref(others.value[0]?.id ?? '');
const targetFields = ref([]);
const mapping = ref({});
const deleteSource = ref(true);
const preview = ref(null);
const typed = ref('');
const busy = ref(false);
const targetLoaded = ref(false);
let latest = 0;

const targetsFor = (field) => targetFields.value.filter((target) => canMove(field, target)
  && (mapping.value[field.id] === target.id || !Object.values(mapping.value).includes(target.id)));

async function loadTarget() {
  // A check of the old target still in flight must not be shown for the new one
  latest += 1;
  preview.value = null;
  targetLoaded.value = false;
  targetFields.value = [];
  if (!targetId.value) return;
  const wanted = targetId.value;
  try {
    const { data } = await categoriesService.getFields(wanted);
    if (wanted !== targetId.value) return;
    targetFields.value = data || [];
    mapping.value = suggestMapping(props.sourceFields, targetFields.value);
    targetLoaded.value = true;
  } catch (error) {
    notifyError(errorMessage(error, 'Could not load the fields of that category.'));
  }
}

const body = () => ({
  target_id: targetId.value,
  delete_source: deleteSource.value,
  mapping: Object.entries(mapping.value).filter(([, to]) => to).map(([from, to]) => ({ from_field_id: from, to_field_id: to }))
});

async function refreshPreview() {
  if (action.value !== 'move' || !targetId.value || !targetLoaded.value) return;
  const mine = ++latest;
  try {
    const { data } = await categoriesService.movePreview(props.category.id, body());
    if (mine === latest) preview.value = data;
  } catch (error) {
    if (mine === latest) {
      preview.value = null;
      notifyError(errorMessage(error, 'Could not check the move.'));
    }
  }
}

async function runMove() {
  busy.value = true;
  try {
    const { data } = await categoriesService.move(props.category.id, body());
    notifyInfo(`${data.moved} item${data.moved === 1 ? '' : 's'} moved from ${props.category.name} (now ${data.source_after}) to ${chosenTarget.value?.name ?? 'the new category'} (now ${data.target_after}).`);
    emit('done');
  } catch (error) {
    notifyError(errorMessage(error, 'Could not move the items.'));
  } finally {
    busy.value = false;
  }
}

async function runDelete() {
  busy.value = true;
  try {
    const { data } = await categoriesService.delete(props.category.id, true);
    notifyInfo(deletedMessage(props.category.name, data));
    emit('done');
  } catch (error) {
    notifyError(errorMessage(error, 'Could not delete the category.'));
  } finally {
    busy.value = false;
  }
}

watch(targetId, loadTarget);
// The old preview no longer describes the new choice, so Move stays off until the new one has arrived
watch([mapping, deleteSource, action], () => {
  preview.value = null;
  refreshPreview();
}, { deep: true });
onMounted(loadTarget);
</script>

<style scoped>
.modal-content {
  display: flex;
  flex-direction: column;
  gap: 0.7rem;
  max-height: 65vh;
  overflow-y: auto;
  margin-bottom: 1rem;
}

.choice-row {
  display: flex;
  align-items: center;
  gap: 0.5rem;
}

.block {
  display: flex;
  flex-direction: column;
  gap: 0.25rem;
  font-size: 0.9rem;
}

.mapping {
  width: 100%;
  border-collapse: collapse;
}

.mapping th,
.mapping td {
  padding: 0.35rem 0.5rem;
  text-align: left;
  border-bottom: 1px solid var(--border);
}

.type,
.hint {
  color: var(--text-muted);
  font-size: 0.8rem;
}

.preview {
  padding: 0.6rem 0.8rem;
  border-radius: 6px;
  background: var(--surface-2);
}

.preview p,
.warn {
  margin: 0.2rem 0;
}

.warn {
  color: var(--danger);
}

.note {
  color: var(--text-muted);
}

.modal-actions {
  display: flex;
  justify-content: flex-end;
  gap: 0.5rem;
}
</style>
