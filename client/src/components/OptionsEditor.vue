<template>
  <div class="options-editor">
    <div v-for="option in options" :key="option.id" class="option-row">
      <input
        :value="option.value"
        :aria-label="`Value ${option.value}`"
        :disabled="!canWrite"
        @change="rename(option, $event.target.value)"
      />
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
import { ref } from 'vue';
import AppIcon from './AppIcon.vue';
import { fieldsService } from '../services/api.js';
import { useAuth } from '../composables/useAuth.js';
import { confirmAction, errorMessage, notifyError } from '../composables/useNotifications.js';

const props = defineProps({
  fieldId: { type: String, required: true },
  options: { type: Array, required: true }
});
const emit = defineEmits(['changed']);
const { canWrite } = useAuth();
const newValue = ref('');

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
  gap: 0.35rem;
  margin: 0.4rem 0 0 1.2rem;
}

.option-row {
  display: flex;
  gap: 0.4rem;
}

.option-row input {
  flex: 1;
}
</style>
