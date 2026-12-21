<template>
  <ModalShell :title="`Delete the field ${field.label}`" @close="emit('close')">
    <div class="modal-content">
      <p>
        <strong>{{ count }}</strong> item{{ count === 1 ? ' has' : 's have' }} a value in this field. What should happen to
        {{ count === 1 ? 'it' : 'them' }}?
      </p>
      <label class="choice-row">
        <input v-model="choice" type="radio" value="notes" />
        Add the value to each item's notes (nothing is lost)
      </label>
      <label class="choice-row">
        <input v-model="choice" type="radio" value="field" :disabled="targets.length === 0" />
        Move the values into another field
      </label>
      <select v-if="choice === 'field'" v-model="targetId" aria-label="Move values into">
        <option v-for="target in targets" :key="target.id" :value="target.id">{{ target.label }} ({{ target.type }})</option>
      </select>
      <p v-if="choice === 'field' && field.type !== 'text' && selected?.type === 'text'" class="hint">The values are written as text.</p>
      <p v-if="choice === 'field'" class="hint">An item that already has a value in that field keeps it; its other value is added to its notes.</p>
      <label class="choice-row">
        <input v-model="choice" type="radio" value="drop" />
        Delete the values
      </label>
    </div>
    <div class="modal-actions">
      <button type="button" class="btn-secondary" @click="emit('close')">Cancel</button>
      <button type="button" :class="choice === 'drop' ? 'btn-danger' : 'btn-primary'" :disabled="busy || (choice === 'field' && !targetId)" @click="run">
        {{ choice === 'drop' ? 'Delete field and values' : 'Move values and delete field' }}
      </button>
    </div>
  </ModalShell>
</template>

<script setup>
import { computed, ref } from 'vue';
import ModalShell from './ModalShell.vue';
import { fieldsService } from '../services/api.js';
import { canMove } from '../config/fieldConversion.js';
import { errorMessage, notifyError } from '../composables/useNotifications.js';

const props = defineProps({
  field: { type: Object, required: true },
  // The other fields of the same category
  siblings: { type: Array, required: true },
  count: { type: Number, required: true }
});
const emit = defineEmits(['close', 'done']);

const targets = computed(() => props.siblings.filter((other) => other.id !== props.field.id && canMove(props.field, other)));
const choice = ref('notes');
const targetId = ref(targets.value[0]?.id ?? '');
const selected = computed(() => targets.value.find((target) => target.id === targetId.value));
const busy = ref(false);

async function run() {
  busy.value = true;
  try {
    if (choice.value === 'notes') await fieldsService.migrateDelete(props.field.id, { to_notes: true });
    else if (choice.value === 'field') await fieldsService.migrateDelete(props.field.id, { target_field_id: targetId.value });
    else await fieldsService.remove(props.field.id, true);
    emit('done');
  } catch (error) {
    notifyError(errorMessage(error, 'Could not delete the field.'));
  } finally {
    busy.value = false;
  }
}
</script>

<style scoped>
.modal-content {
  display: flex;
  flex-direction: column;
  gap: 0.6rem;
  margin-bottom: 1rem;
}

.choice-row {
  display: flex;
  align-items: center;
  gap: 0.5rem;
}

.hint {
  margin: 0;
  color: var(--text-muted);
  font-size: 0.8rem;
}

.modal-actions {
  display: flex;
  justify-content: flex-end;
  gap: 0.5rem;
}
</style>
