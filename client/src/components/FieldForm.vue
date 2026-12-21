<template>
  <form class="field-form" @submit.prevent="submit">
    <label>
      Label
      <input v-model="label" maxlength="255" required aria-label="Field label" />
    </label>
    <label>
      Type
      <select v-model="type" aria-label="Field type" :disabled="Boolean(field?.is_core)">
        <option v-for="option in TYPES" :key="option.value" :value="option.value">{{ option.label }}</option>
      </select>
    </label>
    <label class="check">
      <input v-model="important" type="checkbox" :disabled="Boolean(field?.is_core)" />
      Important (shown in blue)
    </label>
    <label class="check">
      <input v-model="required" type="checkbox" />
      Required (an item cannot be saved without it)
    </label>
    <div v-if="type === 'expiry'" class="thresholds">
      <label>
        Yellow when this many days are left
        <input v-model="yellow" type="number" min="0" aria-label="Yellow days" />
      </label>
      <label>
        Red when this many days are left
        <input v-model="red" type="number" min="0" aria-label="Red days" />
      </label>
    </div>
    <label v-if="type === 'dropdown' && !field">
      Values, one per line
      <textarea v-model="optionsText" rows="4" aria-label="Dropdown values"></textarea>
    </label>
    <div class="form-actions">
      <button type="submit" class="btn-primary" :disabled="!label.trim()">{{ field ? 'Save field' : 'Add field' }}</button>
      <button type="button" class="btn-secondary" @click="$emit('cancel')">Cancel</button>
    </div>
  </form>
</template>

<script setup>
import { ref } from 'vue';

const props = defineProps({
  // The field being edited, or null to add a new one
  field: { type: Object, default: null }
});
const emit = defineEmits(['save', 'cancel']);

const TYPES = [
  { value: 'text', label: 'Text' },
  { value: 'dropdown', label: 'Dropdown menu' },
  { value: 'boolean', label: 'True / false' },
  { value: 'expiry', label: 'Expiration date' },
  { value: 'integer', label: 'Whole number' },
  { value: 'decimal', label: 'Number with decimals' }
];

const label = ref(props.field?.label ?? '');
const type = ref(props.field?.type ?? 'text');
const important = ref(Boolean(props.field?.is_important));
const required = ref(Boolean(props.field?.is_required));
const yellow = ref(props.field?.yellow_days ?? '');
const red = ref(props.field?.red_days ?? '');
const optionsText = ref('');

const days = (value) => (value === '' || value === null || value === undefined ? null : Number(value));

const submit = () => {
  const payload = { label: label.value.trim(), type: type.value, is_important: important.value, is_required: required.value };
  if (type.value === 'expiry') {
    payload.yellow_days = days(yellow.value);
    payload.red_days = days(red.value);
  }
  if (!props.field && type.value === 'dropdown') {
    const values = [...new Set(optionsText.value.split('\n').map((line) => line.trim()).filter(Boolean))];
    if (values.length > 0) payload.options = values;
  }
  emit('save', payload);
};
</script>

<style scoped>
.field-form {
  display: flex;
  flex-direction: column;
  gap: 0.6rem;
  padding: 0.8rem;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--surface-2);
}

.field-form label {
  display: flex;
  flex-direction: column;
  gap: 0.2rem;
  font-size: 0.85rem;
  color: var(--text-muted);
}

.field-form label.check {
  flex-direction: row;
  align-items: center;
  gap: 0.4rem;
  color: var(--text);
}

.field-form input:not([type='checkbox']),
.field-form select,
.field-form textarea {
  padding: 0.5rem 0.65rem;
  background: var(--surface);
  color: var(--text);
  border: 1px solid var(--border);
  border-radius: 4px;
  box-shadow: none;
  font: inherit;
}

.field-form input:not([type='checkbox']):focus,
.field-form select:focus,
.field-form textarea:focus {
  outline: none;
  border-color: var(--accent);
}

.thresholds {
  display: flex;
  flex-wrap: wrap;
  gap: 0.8rem;
}

.form-actions {
  display: flex;
  gap: 0.5rem;
}
</style>
