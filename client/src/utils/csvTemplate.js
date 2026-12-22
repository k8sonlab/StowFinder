const quote = (value) => (/[",;\n\r]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value);

// The header row for a category's CSV import: its fields, then Quantity, Notes and Container
export function csvTemplate(fields) {
  const headers = [...fields.filter((field) => !field.is_hidden).map((field) => field.label), 'Quantity', 'Notes', 'Container'];
  return `${headers.map(quote).join(',')}\n`;
}

// Mapping targets travel as one string in a <select>: 'ignore', 'quantity', 'notes', 'container' or 'field:<key>'
export const targetToValue = (target) => (target.to === 'field' ? `field:${target.key}` : target.to);
export const valueToTarget = (value) => (value.startsWith('field:') ? { to: 'field', key: value.slice(6) } : { to: value });
