<template>
  <div class="category-builder">
    <h2>📂 Categories</h2>

    <div v-if="canWrite" class="manage-form new-category">
      <input v-model="newEmoji" class="emoji-input" maxlength="16" placeholder="🙂" aria-label="New category emoji" />
      <input v-model="newName" placeholder="New category name" aria-label="New category name" @keyup.enter="addCategory" />
      <button type="button" class="btn-primary" :disabled="!newName.trim()" @click="addCategory">Add category</button>
    </div>

    <p v-if="categories.length === 0" class="empty-state">No categories</p>

    <div class="builder-body" v-else>
      <ul class="category-list" aria-label="Categories">
        <li v-for="cat in categories" :key="cat.id">
          <button type="button" class="category-pick" :class="{ active: cat.id === selectedId }" :aria-pressed="cat.id === selectedId" @click="select(cat.id)">
            <span aria-hidden="true">{{ cat.emoji || '📁' }}</span> {{ cat.name }}
          </button>
        </li>
      </ul>

      <section v-if="selected" class="category-panel" :aria-label="`Category ${selected.name}`">
        <div v-if="canWrite" class="manage-form">
          <input v-model="editEmoji" class="emoji-input" maxlength="16" aria-label="Category emoji" />
          <input v-model="editName" maxlength="255" aria-label="Category name" @keyup.enter="saveCategory" />
          <button type="button" class="btn-primary" :disabled="!editName.trim() || !categoryChanged" @click="saveCategory">Save</button>
          <button type="button" class="btn-danger" @click="removeCategory">Delete category</button>
        </div>
        <p class="hint">Every item also has a quantity, a container and notes. Add the fields that describe this kind of item.</p>

        <div v-if="fields.length > 1 || orderChanged" class="list-tools">
          <button type="button" class="btn-secondary" @click="expandAll">Expand all</button>
          <button type="button" class="btn-secondary" @click="collapseAll">Collapse all</button>
          <template v-if="canWrite && orderChanged">
            <button type="button" class="btn-primary" :disabled="savingOrder" @click="saveOrder">Save order</button>
            <button type="button" class="btn-secondary" :disabled="savingOrder" @click="cancelOrder">Cancel</button>
          </template>
          <span v-else-if="canWrite && fields.length > 1" class="hint">Drag a field by its handle, or use the arrows, then save the order.</span>
        </div>

        <ul class="field-list" aria-label="Fields">
          <li
            v-for="(field, index) in shownFields"
            :key="field.id"
            class="field-row"
            :class="{ dragging: dragId === field.id, 'drop-target': overId === field.id && dragId && dragId !== field.id }"
            :draggable="canWrite && dragReady === field.id"
            @dragstart="onDragStart(field, $event)"
            @dragover.prevent="onDragOver(field)"
            @drop.prevent="onDrop(field)"
            @dragend="onDragEnd"
          >
            <div class="field-summary">
              <span v-if="canWrite" class="drag-handle" role="img" aria-label="Drag to reorder" title="Drag to reorder" @mousedown="dragReady = field.id" @touchstart.passive="dragReady = field.id">⠿</span>
              <button type="button" class="toggle" :aria-expanded="isOpen(field)" :aria-label="`${isOpen(field) ? 'Collapse' : 'Expand'} ${field.label}`" @click="toggle(field)">{{ isOpen(field) ? '▾' : '▸' }}</button>
              <strong :class="{ important: field.is_important }">{{ field.label }}</strong>
              <span class="type">{{ typeLabel(field.type) }}</span>
              <span v-if="field.is_required" class="type">required</span>
              <span v-if="field.is_core" class="type">name</span>
              <span v-if="field.is_hidden" class="type">hidden</span>
              <span v-if="field.is_card_title" class="type">card title</span>
              <span v-if="canWrite" class="field-actions">
                <button type="button" class="btn-icon" :disabled="index === 0" :aria-label="`Move ${field.label} up`" @click="move(index, -1)">↑</button>
                <button type="button" class="btn-icon" :disabled="index === shownFields.length - 1" :aria-label="`Move ${field.label} down`" @click="move(index, 1)">↓</button>
              </span>
            </div>
            <div v-if="isOpen(field)" class="field-details">
              <div class="field-summary">
                <span v-if="field.type === 'expiry'" class="type">{{ thresholdText(field) }}</span>
                <span v-if="field.is_core" class="type">The Name field cannot be removed.</span>
                <label v-if="canWrite" class="check">
                  <input type="checkbox" :checked="field.is_important" :disabled="field.is_core" :aria-label="`${field.label} is important`" @change="setImportant(field, $event.target.checked)" />
                  Important
                </label>
                <label v-if="canWrite && !['boolean', 'expiry'].includes(field.type)" class="check" title="The big first line of an item card on phones. Tick several fields to join them in the order of this list.">
                  <input type="checkbox" :checked="field.is_card_title" :aria-label="`${field.label} is the card title`" @change="setCardTitle(field, $event.target.checked)" />
                  Card title
                </label>
                <label v-if="canWrite" class="check">
                  <input type="checkbox" :checked="field.is_required" :disabled="field.is_hidden" :aria-label="`${field.label} is required`" @change="setRequired(field, $event.target.checked)" />
                  Required
                </label>
                <label v-if="canWrite && field.is_core" class="check" :title="field.is_required ? 'A required field cannot be hidden' : ''">
                  <input type="checkbox" :checked="field.is_hidden" :disabled="field.is_required" :aria-label="`${field.label} is hidden`" @change="setHidden(field, $event.target.checked)" />
                  Hidden
                </label>
                <span v-if="canWrite" class="field-actions">
                  <button type="button" class="btn-secondary" :aria-label="`Edit ${field.label}`" @click="editing = field.id">Edit</button>
                  <button v-if="!field.is_core" type="button" class="btn-icon" :aria-label="`Delete field ${field.label}`" @click="removeField(field)"><AppIcon name="trash" /></button>
                </span>
              </div>
              <FieldForm v-if="editing === field.id" :field="field" @save="(payload) => saveField(field, payload)" @cancel="editing = ''" />
              <OptionsEditor v-if="field.type === 'dropdown'" :field-id="field.id" :options="field.options || []" @changed="loadFields" />
            </div>
          </li>
        </ul>
        <p v-if="fields.length === 0" class="empty-state">No fields yet</p>

        <template v-if="canWrite">
          <FieldForm v-if="adding" @save="addField" @cancel="adding = false" />
          <button v-else type="button" class="btn-primary" @click="adding = true">Add field</button>
        </template>
      </section>
    </div>

    <MoveCategoryModal
      v-if="removing"
      :category="removing.category"
      :count="removing.count"
      :source-fields="removing.fields"
      :categories="categories"
      @close="removing = null"
      @done="afterCategoryRemoved"
    />
    <FieldMigrateModal
      v-if="migrating"
      :field="migrating.field"
      :siblings="fields"
      :count="migrating.count"
      @close="migrating = null"
      @done="afterFieldMigrated"
    />
  </div>
</template>

<script setup>
import { computed, onMounted, ref } from 'vue';
import AppIcon from './AppIcon.vue';
import FieldForm from './FieldForm.vue';
import OptionsEditor from './OptionsEditor.vue';
import MoveCategoryModal from './MoveCategoryModal.vue';
import FieldMigrateModal from './FieldMigrateModal.vue';
import { categoriesService, fieldsService } from '../services/api.js';
import { useAuth } from '../composables/useAuth.js';
import { categoriesChanged } from '../composables/categoryChanges.js';
import { errorMessage, notifyError, notifyInfo } from '../composables/useNotifications.js';
import { deletedMessage } from '../config/categoryMessages.js';

const TYPE_LABELS = { text: 'Text', dropdown: 'Dropdown menu', boolean: 'True / false', expiry: 'Expiration date', integer: 'Whole number', decimal: 'Decimal number' };
const typeLabel = (type) => TYPE_LABELS[type] || type;
const thresholdText = (field) => {
  const parts = [];
  if (field.yellow_days !== null && field.yellow_days !== undefined) parts.push(`yellow at ${field.yellow_days} days`);
  if (field.red_days !== null && field.red_days !== undefined) parts.push(`red at ${field.red_days} days`);
  return parts.join(', ');
};

const { canWrite } = useAuth();
const categories = ref([]);
const selectedId = ref('');
const fields = ref([]);
const adding = ref(false);
const editing = ref('');
const newName = ref('');
const newEmoji = ref('');
const editName = ref('');
const editEmoji = ref('');
const removing = ref(null);
const migrating = ref(null);
// Fields start collapsed; the ids of the open ones
const openIds = ref(new Set());
// The order being arranged (field ids) until it is saved; null while it is the saved order
const draftOrder = ref(null);
const savingOrder = ref(false);
const dragId = ref('');
const dragReady = ref('');
const overId = ref('');

const shownFields = computed(() => {
  if (!draftOrder.value) return fields.value;
  const byId = new Map(fields.value.map((field) => [field.id, field]));
  return draftOrder.value.map((id) => byId.get(id)).filter(Boolean);
});
const orderChanged = computed(() => Boolean(draftOrder.value) && draftOrder.value.some((id, index) => id !== fields.value[index]?.id));
const isOpen = (field) => openIds.value.has(field.id);
const toggle = (field) => {
  const next = new Set(openIds.value);
  if (next.has(field.id)) next.delete(field.id);
  else next.add(field.id);
  openIds.value = next;
};
const expandAll = () => { openIds.value = new Set(fields.value.map((field) => field.id)); };
const collapseAll = () => { openIds.value = new Set(); editing.value = ''; };

const selected = computed(() => categories.value.find((cat) => cat.id === selectedId.value) || null);
const categoryChanged = computed(() => selected.value && (editName.value.trim() !== selected.value.name || editEmoji.value.trim() !== (selected.value.emoji || '')));

async function loadCategories() {
  try {
    categories.value = (await categoriesService.getAll()).data || [];
  } catch (error) {
    notifyError(errorMessage(error, 'Could not load the categories.'));
  }
}

async function loadFields() {
  if (!selectedId.value) {
    fields.value = [];
    return;
  }
  const id = selectedId.value;
  try {
    const response = await categoriesService.getFields(id);
    if (id === selectedId.value) {
      fields.value = response.data || [];
      const known = new Set(fields.value.map((field) => field.id));
      if (draftOrder.value && (draftOrder.value.length !== known.size || draftOrder.value.some((fieldId) => !known.has(fieldId)))) draftOrder.value = null;
    }
  } catch (error) {
    notifyError(errorMessage(error, 'Could not load the fields.'));
  }
}

async function select(id) {
  selectedId.value = id;
  adding.value = false;
  editing.value = '';
  draftOrder.value = null;
  openIds.value = new Set();
  editName.value = selected.value?.name ?? '';
  editEmoji.value = selected.value?.emoji ?? '';
  fields.value = [];
  await loadFields();
}

async function addCategory() {
  const name = newName.value.trim();
  if (!name) return;
  try {
    const { data } = await categoriesService.create(name, newEmoji.value.trim());
    newName.value = '';
    newEmoji.value = '';
    await loadCategories();
    categoriesChanged();
    await select(data.id);
  } catch (error) {
    notifyError(errorMessage(error, 'Could not add the category.'));
  }
}

async function saveCategory() {
  try {
    await categoriesService.update(selectedId.value, { name: editName.value.trim(), emoji: editEmoji.value.trim() });
    await loadCategories();
    categoriesChanged();
  } catch (error) {
    notifyError(errorMessage(error, 'Could not save the category.'));
  }
}

async function addField(payload) {
  try {
    await categoriesService.createField(selectedId.value, payload);
    adding.value = false;
    await loadFields();
  } catch (error) {
    notifyError(errorMessage(error, 'Could not add the field.'));
  }
}

async function saveField(field, payload) {
  try {
    await fieldsService.update(field.id, payload);
    editing.value = '';
    await loadFields();
  } catch (error) {
    notifyError(errorMessage(error, 'Could not save the field.'));
  }
}

async function setRequired(field, value) {
  try {
    await fieldsService.update(field.id, { is_required: value });
  } catch (error) {
    notifyError(errorMessage(error, 'Could not change the field.'));
  }
  await loadFields();
}

async function setHidden(field, value) {
  try {
    await fieldsService.update(field.id, { is_hidden: value });
  } catch (error) {
    notifyError(errorMessage(error, 'Could not change the field.'));
  }
  await loadFields();
}

async function setCardTitle(field, value) {
  try {
    await fieldsService.update(field.id, { is_card_title: value });
  } catch (error) {
    notifyError(errorMessage(error, 'Could not change the field.'));
  }
  await loadFields();
}

async function setImportant(field, value) {
  try {
    await fieldsService.update(field.id, { is_important: value });
  } catch (error) {
    notifyError(errorMessage(error, 'Could not change the field.'));
  }
  await loadFields();
}

// Arranging only changes the draft; "Save order" stores all the positions in one request
function arrange(ids) {
  draftOrder.value = ids;
}

function move(index, step) {
  const other = index + step;
  const ids = shownFields.value.map((field) => field.id);
  if (other < 0 || other >= ids.length) return;
  [ids[index], ids[other]] = [ids[other], ids[index]];
  arrange(ids);
}

function onDragStart(field, event) {
  dragId.value = field.id;
  if (event.dataTransfer) {
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('text/plain', field.id);
  }
}

function onDragOver(field) {
  if (dragId.value) overId.value = field.id;
}

function onDrop(target) {
  const from = dragId.value;
  onDragEnd();
  if (!from || from === target.id) return;
  const ids = shownFields.value.map((field) => field.id);
  const fromIndex = ids.indexOf(from);
  const toIndex = ids.indexOf(target.id);
  if (fromIndex < 0 || toIndex < 0) return;
  ids.splice(toIndex, 0, ids.splice(fromIndex, 1)[0]);
  arrange(ids);
}

function onDragEnd() {
  dragId.value = '';
  dragReady.value = '';
  overId.value = '';
}

function cancelOrder() {
  draftOrder.value = null;
}

async function saveOrder() {
  if (!orderChanged.value || savingOrder.value) return;
  savingOrder.value = true;
  try {
    await categoriesService.reorderFields(selectedId.value, draftOrder.value);
    draftOrder.value = null;
  } catch (error) {
    notifyError(errorMessage(error, 'Could not save the order.'));
  } finally {
    savingOrder.value = false;
  }
  await loadFields();
}

async function removeField(field) {
  try {
    await fieldsService.remove(field.id);
  } catch (error) {
    const used = error?.response?.status === 409 ? error.response.data?.in_use : null;
    if (!used) return notifyError(errorMessage(error, 'Could not delete the field.'));
    // Items hold values for it: ask what should happen to them
    migrating.value = { field, count: used };
    return;
  }
  await loadFields();
}

async function afterFieldMigrated() {
  migrating.value = null;
  await loadFields();
}

async function removeCategory() {
  const category = selected.value;
  try {
    const { data } = await categoriesService.delete(category.id);
    notifyInfo(deletedMessage(category.name, data));
  } catch (error) {
    const used = error?.response?.status === 409 ? error.response.data?.in_use : null;
    if (!used) return notifyError(errorMessage(error, 'Could not delete the category.'));
    removing.value = { category, count: used, fields: fields.value };
    return;
  }
  await afterCategoryRemoved();
}

async function afterCategoryRemoved() {
  removing.value = null;
  selectedId.value = '';
  fields.value = [];
  await loadCategories();
  categoriesChanged();
  if (categories.value.length > 0) await select(categories.value[0].id);
}

onMounted(async () => {
  await loadCategories();
  if (categories.value.length > 0) await select(categories.value[0].id);
});
</script>

<style scoped>
.new-category,
.category-panel .manage-form {
  margin-bottom: 0.8rem;
}

.category-panel input:not([type='checkbox']),
.new-category input {
  padding: 0.5rem 0.65rem;
  background: var(--surface);
  color: var(--text);
  border: 1px solid var(--border);
  border-radius: 4px;
  box-shadow: none;
  font: inherit;
}

.category-panel input:not([type='checkbox']):focus,
.new-category input:focus {
  outline: none;
  border-color: var(--accent);
}

.emoji-input {
  width: 4rem;
  text-align: center;
}

.builder-body {
  display: flex;
  gap: 1.2rem;
  align-items: flex-start;
}

.category-list {
  list-style: none;
  margin: 0;
  padding: 0;
  flex: 0 0 11rem;
  display: flex;
  flex-direction: column;
  gap: 0.2rem;
}

.category-pick {
  width: 100%;
  text-align: left;
  padding: 0.45rem 0.7rem;
  background: none;
  border: 1px solid transparent;
  border-radius: 6px;
  color: var(--text);
  cursor: pointer;
}

.category-pick.active {
  border-color: var(--accent);
  color: var(--accent);
}

.category-panel {
  flex: 1;
  min-width: 0;
}

.hint {
  color: var(--text-muted);
  font-size: 0.85rem;
}

.field-list {
  list-style: none;
  margin: 0 0 0.8rem 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
}

.field-row {
  padding: 0.5rem 0.7rem;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--surface);
}

.field-summary {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.6rem;
}

.field-summary .important {
  color: var(--accent);
}

.field-summary .type {
  color: var(--text-muted);
  font-size: 0.8rem;
}

.field-summary .check {
  display: flex;
  align-items: center;
  gap: 0.3rem;
  font-size: 0.85rem;
}

.list-tools {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.5rem;
  margin-bottom: 0.6rem;
}

.field-row.dragging {
  opacity: 0.5;
}

.field-row.drop-target {
  border-color: var(--accent);
}

.drag-handle {
  cursor: grab;
  color: var(--text-muted);
  user-select: none;
  padding: 0 0.2rem;
}

.toggle {
  background: none;
  border: none;
  color: var(--text);
  cursor: pointer;
  padding: 0 0.2rem;
}

.field-details {
  margin-top: 0.5rem;
  padding-top: 0.5rem;
  border-top: 1px solid var(--border);
}

.field-actions {
  margin-left: auto;
  display: flex;
  gap: 0.3rem;
}

@media (max-width: 768px) {
  .builder-body {
    flex-direction: column;
  }

  .category-list {
    flex-basis: auto;
    width: 100%;
  }
}
</style>
