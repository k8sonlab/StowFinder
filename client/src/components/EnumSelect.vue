<template>
  <div class="enum-select">
    <select
      v-bind="$attrs"
      ref="select"
      :value="modelValue"
      :class="{ compact }"
      :required="required"
      @change="onChange"
    >
      <option value="">{{ placeholder }}</option>
      <option :value="ADD">-- New entry --</option>
      <option v-for="value in options" :key="value" :value="value">{{ value }}</option>
    </select>

    <div v-if="adding" class="add-row">
      <input
        ref="input"
        v-model="draft"
        type="text"
        :class="{ compact }"
        :aria-label="`New ${label}`"
        :placeholder="`New ${label}`"
        maxlength="100"
        @keydown.enter.prevent="add"
        @keydown.esc.stop.prevent="cancel"
      />
      <button type="button" class="add-confirm" :disabled="busy || !draft.trim()" @click="add">Add</button>
      <button type="button" class="add-cancel" :disabled="busy" @click="cancel">Cancel</button>
    </div>
  </div>
</template>

<script setup>
import { nextTick, ref } from 'vue';
import { enumsService } from '../services/api.js';
import { errorMessage, notifyError } from '../composables/useNotifications.js';

defineOptions({ inheritAttrs: false });

const props = defineProps({
  modelValue: { type: [String, Number], default: '' },
  options: { type: Array, default: () => [] },
  // The field option list the new value is saved to (the same lists as Manage → Field options)
  enumType: { type: String, default: '' },
  // Saves a new value instead of the field option list above (the custom category fields use their own options)
  create: { type: Function, default: null },
  label: { type: String, default: 'value' },
  placeholder: { type: String, default: '--' },
  required: { type: Boolean, default: false },
  compact: { type: Boolean, default: false }
});
const emit = defineEmits(['update:modelValue', 'created']);

const ADD = '__add_new__';
const select = ref(null);
const input = ref(null);
const adding = ref(false);
const draft = ref('');
const busy = ref(false);

async function onChange(event) {
  if (event.target.value !== ADD) {
    emit('update:modelValue', event.target.value);
    return;
  }
  // Keep showing the earlier choice while the new value is typed
  select.value.value = props.modelValue;
  adding.value = true;
  await nextTick();
  input.value?.focus();
}

function cancel() {
  adding.value = false;
  draft.value = '';
  select.value?.focus();
}

async function add() {
  const value = draft.value.trim();
  if (!value || busy.value) return;
  const existing = props.options.find((option) => option.toLowerCase() === value.toLowerCase());
  if (existing) {
    emit('update:modelValue', existing);
    return cancel();
  }
  busy.value = true;
  try {
    if (props.create) await props.create(value);
    else await enumsService.createValue(props.enumType, value);
    emit('created', value);
    emit('update:modelValue', value);
    cancel();
  } catch (error) {
    notifyError(errorMessage(error, `Could not add the ${props.label}.`));
    input.value?.focus();
  } finally {
    busy.value = false;
  }
}
</script>

<style scoped>
.enum-select {
  display: flex;
  flex-direction: column;
  gap: 0.4rem;
  min-width: 0;
}

select,
input {
  width: 100%;
  min-width: 0;
  padding: 0.75rem;
  border: 1px solid var(--border-strong);
  border-radius: var(--radius-sm);
  font: inherit;
  background: var(--surface);
  color: var(--text);
}

select.compact,
input.compact {
  padding: 0.5rem;
}

select:focus,
input:focus {
  outline: 2px solid var(--accent);
  outline-offset: 1px;
}

.add-row {
  display: flex;
  flex-wrap: wrap;
  gap: 0.4rem;
}

.add-row input {
  flex: 1 1 8rem;
}

.add-row button {
  min-height: 40px;
  padding: 0 0.8rem;
  border-radius: var(--radius-sm);
  font: inherit;
  cursor: pointer;
}

.add-confirm {
  color: white;
  background: var(--accent-solid);
  border: none;
}

.add-cancel {
  color: var(--text);
  background: var(--surface-2);
  border: 1px solid var(--border-strong);
}

button:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}
</style>
