<template>
  <label v-if="field.type === 'boolean'" class="checkbox-label">
    <input :checked="Boolean(modelValue)" type="checkbox" :aria-label="field.label" @change="emit('update:modelValue', $event.target.checked)" />
    <template v-if="!compact">{{ field.label }}</template>
  </label>
  <EnumSelect
    v-else-if="field.type === 'dropdown'"
    :model-value="modelValue ?? ''"
    :options="optionValues"
    :create="createOption"
    :label="field.label"
    :aria-label="field.label"
    :placeholder="`-- Select ${field.label} --`"
    :required="needsValue"
    :compact="compact"
    @update:model-value="emit('update:modelValue', $event)"
    @created="emit('option-added', field, $event)"
  />
  <input
    v-else-if="field.type === 'expiry'"
    :value="modelValue ?? ''"
    type="date"
    :required="needsValue"
    :aria-label="field.label"
    @input="emit('update:modelValue', $event.target.value)"
  />
  <input
    v-else-if="field.type === 'integer' || field.type === 'decimal'"
    :value="modelValue ?? ''"
    type="number"
    :required="needsValue"
    :step="field.type === 'integer' ? '1' : 'any'"
    :aria-label="field.label"
    @input="emit('update:modelValue', $event.target.value === '' ? '' : Number($event.target.value))"
  />
  <input
    v-else
    :value="modelValue ?? ''"
    type="text"
    :required="needsValue"
    maxlength="2000"
    :aria-label="field.label"
    @input="emit('update:modelValue', $event.target.value)"
  />
</template>

<script setup>
import { computed } from 'vue';
import EnumSelect from './EnumSelect.vue';
import { fieldsService } from '../services/api.js';
import { sortOptions } from '../config/entryFields.js';

// One input for one field of a category, chosen by the field's type
const props = defineProps({
  field: { type: Object, required: true },
  modelValue: { type: [String, Number, Boolean], default: '' },
  compact: { type: Boolean, default: false },
  // An item saved before the field was required may stay empty while it is edited
  allowEmpty: { type: Boolean, default: false }
});
const emit = defineEmits(['update:modelValue', 'option-added']);

// A required field must be filled in; a true/false field always has a value
const needsValue = computed(() => Boolean(props.field.is_required) && props.field.type !== 'boolean' && !props.allowEmpty);
const optionValues = computed(() => sortOptions(props.field.options).map((option) => option.value));
const createOption = (value) => fieldsService.addOption(props.field.id, value);
</script>
