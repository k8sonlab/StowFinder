// Which field types a value can move between (the server checks the same rules)
export function conversion(fromType, toType) {
  if (fromType === toType) return fromType === 'dropdown' ? 'options' : 'same';
  if (toType === 'text') return fromType === 'dropdown' ? 'same' : 'to_text';
  if (toType === 'dropdown' && fromType === 'text') return 'options';
  if (fromType === 'integer' && toType === 'decimal') return 'same';
  return null;
}

export const canMove = (fromField, toField) => conversion(fromField.type, toField.type) !== null;

const norm = (text) => String(text ?? '').trim().toLowerCase();

// Suggests where each field of the old category goes: a field with the same label (or key) and a compatible type.
// Each target field is used once. Fields without a match map to nothing ('').
export function suggestMapping(sourceFields, targetFields) {
  const taken = new Set();
  const mapping = {};
  for (const field of sourceFields) {
    const match = targetFields.find((target) => !taken.has(target.id) && canMove(field, target)
      && (norm(target.label) === norm(field.label) || target.key === field.key));
    mapping[field.id] = match ? match.id : '';
    if (match) taken.add(match.id);
  }
  return mapping;
}
