<template>
  <div class="options-editor">
    <div v-for="option in sortedOptions" :key="option.id" class="option-row">
      <input
        :value="drafts[option.id] ?? option.value"
        :aria-label="`Value ${option.value}`"
        :disabled="!canWrite"
        @input="drafts[option.id] = $event.target.value"
        @change="rename(option, $event.target.value)"
      />
      <button
        v-if="canWrite && isEdited(option)"
        type="button"
        class="btn-icon option-save"
        :aria-label="`Save value ${option.value}`"
        title="Save"
        @click="rename(option, drafts[option.id])"
      ><AppIcon name="check" /></button>
      <button v-if="canWrite" type="button" class="btn-icon" :aria-label="`Delete value ${option.value}`" @click="remove(option)"><AppIcon name="trash" /></button>
    </div>
    <p v-if="options.length === 0" class="empty-state">No values yet</p>
    <div v-if="canWrite" class="option-row">
      <input v-model="newValue" placeholder="New value" aria-label="New value" @keyup.enter="add" />
      <button type="button" class="btn-primary" :disabled="!newValue.trim()" @click="add">Add</button>
    </div>
  </div>
</template>

<script setup>
import { computed, reactive, ref } from 'vue';
import AppIcon from './AppIcon.vue';
import { fieldsService } from '../services/api.js';
import { sortOptions } from '../config/entryFields.js';
import { useAuth } from '../composables/useAuth.js';
import { confirmAction, errorMessage, notifyError } from '../composables/useNotifications.js';

const props = defineProps({
  fieldId: { type: String, required: true },
  options: { type: Array, required: true }
});
const emit = defineEmits(['changed']);
const sortedOptions = computed(() => sortOptions(props.options));
const { canWrite } = useAuth();
const newValue = ref('');
// What is typed in a value but not saved yet; saving happens on Enter, when leaving the box, or with the Save button
const drafts = reactive({});
const isEdited = (option) => drafts[option.id] !== undefined && drafts[option.id].trim() !== option.value;

const add = async () => {
  const value = newValue.value.trim();
  if (!value) return;
  try {
    await fieldsService.addOption(props.fieldId, value);
    newValue.value = '';
    emit('changed');
  } catch (error) {
    notifyError(errorMessage(error, 'Could not add the value.'));
  }
};

const rename = async (option, value) => {
  const clean = value.trim();
  delete drafts[option.id];
  if (!clean || clean === option.value) return emit('changed');
  try {
    await fieldsService.renameOption(option.id, clean);
  } catch (error) {
    notifyError(errorMessage(error, 'Could not rename the value.'));
  }
  emit('changed');
};

const remove = async (option) => {
  try {
    await fieldsService.removeOption(option.id);
  } catch (error) {
    const used = error?.response?.status === 409 ? error.response.data?.in_use : null;
    if (!used) return notifyError(errorMessage(error, 'Could not delete the value.'));
    const confirmed = await confirmAction({
      title: `Delete "${option.value}"?`,
      message: `${used} item${used === 1 ? ' uses' : 's use'} this value. It will be cleared from them.`
    });
    if (!confirmed) return;
    try {
      await fieldsService.removeOption(option.id, true);
    } catch (second) {
      return notifyError(errorMessage(second, 'Could not delete the value.'));
    }
  }
  emit('changed');
};
</script>

<style scoped>
.options-editor {
  display: flex;
  flex-direction: column;
  gap: 0.4rem;
  margin: 0.5rem 0 0.25rem 1.2rem;
  padding: 0.6rem;
  background: var(--surface-2);
  border: 1px solid var(--border);
  border-radius: var(--radius);
}

.option-row {
  display: flex;
  align-items: center;
  gap: 0.4rem;
}

.option-row input {
  flex: 1;
  min-width: 0;
  padding: 0.5rem 0.65rem;
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: 4px;
  box-shadow: none;
}

.option-row input:focus {
  outline: none;
  border-color: var(--accent);
}

.option-save {
  color: var(--success);
  background: var(--success-soft);
  border-radius: var(--radius-sm);
}

.empty-state {
  margin: 0;
  color: var(--text-muted);
  font-size: 0.9rem;
}
</style>
