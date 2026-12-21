<template>
  <ModalShell :title="editing ? 'Edit Item' : 'Add New Item'" wide @close="emit('close')">
    <form class="modal-form" @submit.prevent="save">
      <div v-if="!editing && !categoryId" class="form-group">
        <label>Category *</label>
        <select v-model="chosenCategory" required aria-label="Category">
          <option value="">Select Category</option>
          <option v-for="category in categories" :key="category.id" :value="category.id">{{ categoryLabel(category) }}</option>
        </select>
      </div>

      <template v-if="fields.length || categoryChosen">
        <div v-for="field in shownFields" :key="field.id" class="form-group" :class="{ 'checkbox-group': field.type === 'boolean' }">
          <label v-if="field.type !== 'boolean'">{{ field.label }}{{ field.is_required ? ' *' : '' }}</label>
          <FieldInput v-model="values[field.key]" :field="field" :allow-empty="wasEmpty(field)" @option-added="onOptionAdded" />
        </div>
      </template>

      <div class="form-group">
        <label>Container *</label>
        <select v-model="containerId" required aria-label="Container">
          <option value="">-- Select Container --</option>
          <option v-for="box in boxes" :key="box.id" :value="box.id">
            {{ box.storage_id }} - {{ box.box_name }} ({{ box.shelf_code }})
          </option>
        </select>
      </div>

      <div class="form-group">
        <label>Quantity</label>
        <input v-model.number="quantity" type="number" min="0" max="2147483647" step="1" placeholder="Quantity" aria-label="Quantity" />
      </div>

      <div class="form-group notes-group">
        <label>Notes</label>
        <textarea v-model="notes" placeholder="Additional notes" aria-label="Notes"></textarea>
      </div>

      <div class="modal-actions">
        <button type="submit" class="btn-primary" :disabled="saving || !fieldsReady">Save</button>
        <button type="button" class="btn-secondary" @click="emit('close')">Cancel</button>
      </div>
    </form>
  </ModalShell>
</template>

<script setup>
import { computed, ref, watch } from 'vue';
import ModalShell from './ModalShell.vue';
import FieldInput from './FieldInput.vue';
import { categoriesService, entriesService } from '../services/api.js';
import { errorMessage, notifyError } from '../composables/useNotifications.js';
import { blankValues, valuesFromEntry, valuesPayload, visibleFields } from '../config/entryFields.js';

const props = defineProps({
  // The item being edited, or null to add a new one
  item: { type: Object, default: null },
  categories: { type: Array, default: () => [] },
  boxes: { type: Array, default: () => [] },
  // The category the list is showing; a new item starts in it
  categoryId: { type: String, default: '' },
  // The category's fields when the list already has them
  categoryFields: { type: Array, default: null }
});
const emit = defineEmits(['saved', 'close', 'option-added']);

const editing = computed(() => Boolean(props.item));
const chosenCategory = ref(props.item?.category_id || props.categoryId || '');
const categoryChosen = computed(() => Boolean(chosenCategory.value));
const fields = ref(props.categoryFields && chosenCategory.value === props.categoryId ? props.categoryFields.map((field) => ({ ...field })) : []);
const shownFields = computed(() => visibleFields(fields.value));
const values = ref(blankValues(fields.value));
// Saving waits until the fields of the chosen category are known, so no value is left out or saved under the wrong fields
const fieldsReady = ref(fields.value.length > 0 || (Boolean(props.categoryFields) && chosenCategory.value === props.categoryId));
const containerId = ref(props.item?.container_id || '');
const quantity = ref(props.item ? props.item.quantity : 0);
const notes = ref(props.item?.notes || '');
const saving = ref(false);

const categoryLabel = (category) => `${category.emoji ? `${category.emoji} ` : ''}${category.name}`;

let latestLoad = 0;
const loadFields = async (categoryId) => {
  const request = ++latestLoad;
  fieldsReady.value = false;
  fields.value = [];
  values.value = {};
  if (!categoryId) return;
  try {
    const response = await categoriesService.getFields(categoryId);
    if (request !== latestLoad) return;
    fields.value = response.data || [];
    fieldsReady.value = true;
  } catch (error) {
    if (request !== latestLoad) return;
    console.error('Error loading fields:', error);
    notifyError(errorMessage(error, 'Could not load the fields of this category.'));
    return;
  }
  values.value = props.item ? valuesFromEntry(fields.value, props.item) : blankValues(fields.value);
};

if (chosenCategory.value && !fields.value.length) loadFields(chosenCategory.value);
else if (props.item) values.value = valuesFromEntry(fields.value, props.item);

// Choosing another category starts its own fields from scratch; container, quantity and notes carry over
watch(chosenCategory, (categoryId, previous) => {
  if (categoryId !== previous && !editing.value) loadFields(categoryId);
});

// A dropdown value just added joins the list at once
const onOptionAdded = (field, value) => {
  const target = fields.value.find((candidate) => candidate.id === field.id);
  if (target && !(target.options || []).some((option) => option.value === value)) {
    target.options = [...(target.options || []), { value }];
  }
  emit('option-added', field, value);
};

// Editing an item that never had a value for a field: the field may stay empty, as the server allows
const wasEmpty = (field) => editing.value && (props.item?.values?.[field.key] ?? '') === '';

const save = async () => {
  if (saving.value || !categoryChosen.value || !fieldsReady.value) return;
  saving.value = true;
  try {
    const body = {
      container_id: containerId.value || null,
      quantity: Number.isFinite(quantity.value) ? quantity.value : 0,
      notes: notes.value || '',
      values: valuesPayload(fields.value, values.value)
    };
    if (editing.value) {
      await entriesService.update(props.item.id, body);
    } else {
      await entriesService.create({ ...body, category_id: chosenCategory.value });
    }
    emit('saved');
  } catch (error) {
    console.error('Error saving item:', error);
    notifyError(errorMessage(error, 'Could not save the item.'));
  } finally {
    saving.value = false;
  }
};
</script>
<style scoped>
.modal-form {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 1rem 1.25rem;
  padding: 1.25rem;
}

.form-group {
  min-width: 0;
}

.notes-group,
.modal-actions {
  grid-column: 1 / -1;
}

.form-group label {
  display: block;
  margin-bottom: 0.5rem;
  font-weight: 500;
  color: var(--text);
}

.form-group input,
.form-group select,
.form-group textarea {
  width: 100%;
  padding: 0.75rem;
  border: 1px solid var(--border);
  border-radius: 4px;
  font-size: 1rem;
  font-family: inherit;
}

.form-group input:focus,
.form-group select:focus,
.form-group textarea:focus {
  outline: none;
  border-color: var(--accent);
  box-shadow: 0 0 0 2px rgba(52, 152, 219, 0.1);
}

.form-group textarea {
  resize: vertical;
  min-height: 60px;
}

.checkbox-label {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  cursor: pointer;
  font-weight: normal;
}

.checkbox-group {
  align-self: center;
}

.checkbox-group .checkbox-label input[type="checkbox"] {
  width: auto;
  padding: 0;
  cursor: pointer;
}

.checkbox-label input[type="checkbox"] {
  width: auto;
  margin: 0;
}

.modal-actions {
  display: flex;
  gap: 1rem;
}

.modal-actions button {
  flex: 1;
  padding: 0.75rem;
  border: none;
  border-radius: 4px;
  cursor: pointer;
  font-size: 1rem;
  transition: all 0.3s;
}

.btn-primary {
  background: var(--accent-solid);
  color: white;
  padding: 0.75rem 1.5rem;
  border: none;
  cursor: pointer;
}

.btn-primary:hover {
  background: var(--accent-solid-hover);
}

.btn-primary:disabled {
  opacity: 0.6;
  cursor: wait;
}

.btn-secondary {
  background: var(--text-muted);
  color: white;
  padding: 0.75rem 1.5rem;
  border: none;
  cursor: pointer;
}

.btn-secondary:hover {
  background: var(--text-muted);
}

@media (max-width: 900px) {
  .modal-form {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

@media (max-width: 600px) {
  .modal-form {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
