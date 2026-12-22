import { describe, expect, it } from 'vitest';
import { csvTemplate, targetToValue, valueToTarget } from '../src/utils/csvTemplate.js';

describe('csvTemplate', () => {
  it('lists the visible fields, then quantity, notes and container, quoting where needed', () => {
    const fields = [
      { label: 'Name' },
      { label: 'Size, mm' },
      { label: 'Secret', is_hidden: true },
      { label: 'The "best"' }
    ];
    expect(csvTemplate(fields)).toBe('Name,"Size, mm","The ""best""",Quantity,Notes,Container\n');
  });

  it('turns mapping targets into select values and back', () => {
    expect(targetToValue({ to: 'field', key: 'model' })).toBe('field:model');
    expect(targetToValue({ to: 'notes' })).toBe('notes');
    expect(valueToTarget('field:model')).toEqual({ to: 'field', key: 'model' });
    expect(valueToTarget('ignore')).toEqual({ to: 'ignore' });
  });
});
