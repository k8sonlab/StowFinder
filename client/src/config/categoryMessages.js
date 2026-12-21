// What the person is told after a category was deleted: the counts the server removed
export function deletedMessage(name, result = {}) {
  const items = Number(result.deleted_items ?? 0);
  const fields = Number(result.deleted_fields ?? 0);
  return `Deleted ${name}: ${items} item${items === 1 ? '' : 's'} and ${fields} field${fields === 1 ? '' : 's'}.`;
}
