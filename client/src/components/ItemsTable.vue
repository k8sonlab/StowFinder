<template>
  <div>
    <div class="mobile-sort">
      <label for="mobile-sort-key">Sort by</label>
      <select id="mobile-sort-key" :value="sortBy" @change="toggleSort($event.target.value, true)">
        <option v-for="option in sortOptions" :key="option.key" :value="option.key">{{ option.label }}</option>
      </select>
      <button type="button" class="sort-direction" :aria-label="sortOrder === 'asc' ? 'Ascending' : 'Descending'" @click="toggleSort(sortBy)">
        {{ sortOrder === 'asc' ? '↑' : '↓' }}
      </button>
    </div>
    <table class="items-table">
      <thead>
        <tr>
          <th
            v-for="column in columns"
            :key="column.key"
            class="sortable"
            :class="{ active: sortBy === column.key }"
            @click="toggleSort(column.key)"
          >
            {{ column.label }} {{ indicator(column.key) }}
          </th>
          <th class="sortable" :class="{ active: sortBy === 'storage' }" @click="toggleSort('storage')">
            Container {{ indicator('storage') }}
          </th>
          <th class="sortable" :class="{ active: sortBy === 'quantity' }" @click="toggleSort('quantity')">
            Qty {{ indicator('quantity') }}
          </th>
          <th>Notes</th>
          <th>Actions</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="item in pageItems" :key="item.id" class="item-row">
          <td v-for="column in columns" :key="column.key" :data-label="column.label" :class="[column.cellClass, column.statusClass?.(item), { empty: isBlank(column.value(item)) }]">
            {{ column.value(item) }}
          </td>
          <td class="storage" data-label="Container">
            <router-link v-if="photoLink(item)" :to="photoLink(item)" class="photo-link" :title="`Show ${item.storage_id} on the location photo`">
              <AppIcon name="image" />{{ storageText(item) }}
            </router-link>
            <template v-else>{{ storageText(item) }}</template>
          </td>
          <td class="quantity" data-label="Qty">
            <QuantityEditor :key="item.id" :item="item" @updated="emit('quantity-updated', item, $event)" />
          </td>
          <td class="details">
            <div class="details-cell">
              <button v-if="item.notes" class="notes-btn" title="Click to view notes" @click="emit('view-notes', item)"><AppIcon name="note" /></button>
              <span v-if="notesMatchSearch(item)" class="badge-match" title="Match found in notes">📄</span>
            </div>
          </td>
          <td class="actions">
            <button v-if="canWrite" class="btn-icon" title="Edit" :aria-label="`Edit ${itemName(item)}`" @click="emit('edit', item)"><AppIcon name="edit" /></button>
            <button v-if="canWrite" class="btn-icon" title="Delete" :aria-label="`Delete ${itemName(item)}`" @click="emit('delete', item)"><AppIcon name="trash" /></button>
          </td>
        </tr>
      </tbody>
    </table>

    <div v-if="items.length > 0" class="pagination">
      <div class="pagination-info">
        Showing {{ (page - 1) * PAGE_SIZE + 1 }} - {{ Math.min(page * PAGE_SIZE, items.length) }} of {{ items.length }} items
      </div>
      <div class="pagination-controls">
        <button :disabled="page === 1" class="btn-pagination" @click="goToPage(page - 1)">← Previous</button>
        <span class="page-numbers">
          <button
            v-for="number in totalPages"
            :key="number"
            :class="{ active: page === number }"
            class="page-number"
            @click="goToPage(number)"
          >
            {{ number }}
          </button>
        </span>
        <button :disabled="page === totalPages" class="btn-pagination" @click="goToPage(page + 1)">Next →</button>
      </div>
    </div>
  </div>
</template>

<script setup>
import AppIcon from './AppIcon.vue';
import { searchTerms } from '../utils/searchTerms.js';
import { computed, ref, watch } from 'vue';
import QuantityEditor from './QuantityEditor.vue';
import { useAuth } from '../composables/useAuth.js';
import { loadLocationPhotos, photoLinkFor } from '../composables/useLocationPhotos.js';
import { columnsForFields, entryName, fieldSortKey, sortEntries, visibleFields } from '../config/entryFields.js';

const PAGE_SIZE = 20;
const { canWrite } = useAuth();

// The storage number links to the location photo when its box (or shelf) has a square on one
loadLocationPhotos();
const photoLink = (item) => photoLinkFor(item.storage_id);
const props = defineProps({
  items: { type: Array, required: true },
  categoryId: { type: [Number, String], default: '' },
  // The category's field definitions: they decide the columns
  fields: { type: Array, default: () => [] },
  searchQuery: { type: String, default: '' },
  // The current page (1-based); use as v-model
  modelValue: { type: Number, default: 1 }
});
const emit = defineEmits(['update:modelValue', 'edit', 'delete', 'view-notes', 'quantity-updated']);

const page = computed(() => props.modelValue);
const goToPage = (number) => emit('update:modelValue', number);

const columns = computed(() => columnsForFields(visibleFields(props.fields)));
const storageText = (item) => item.storage_id || item.box_name || '-';

// Until the user picks a column, each layout sorts by its own default
const chosenSort = ref(null);
const sortOrder = ref('asc');
// The first important field, else the first field
const defaultSortKey = computed(() => {
  const shown = visibleFields(props.fields);
  const field = shown.find((item) => item.is_important) ?? shown[0];
  return field ? fieldSortKey(field.key) : 'quantity';
});
const sortBy = computed(() => chosenSort.value ?? defaultSortKey.value);

watch(() => props.categoryId, () => {
  chosenSort.value = null;
  sortOrder.value = 'asc';
});

const sortOptions = computed(() => [
  ...columns.value.map((column) => ({ key: column.key, label: column.label })),
  { key: 'storage', label: 'Container' },
  { key: 'quantity', label: 'Qty' }
]);

const toggleSort = (key, fromSelect = false) => {
  if (fromSelect) {
    chosenSort.value = key;
    sortOrder.value = 'asc';
  } else if (sortBy.value === key) {
    sortOrder.value = sortOrder.value === 'asc' ? 'desc' : 'asc';
  } else {
    chosenSort.value = key;
    sortOrder.value = 'asc';
  }
  goToPage(1);
};

const indicator = (key) => (sortBy.value === key ? (sortOrder.value === 'asc' ? '↑' : '↓') : '');

const totalPages = computed(() => Math.ceil(props.items.length / PAGE_SIZE));
const pageItems = computed(() => {
  const sorted = sortEntries(props.items, columns.value, sortBy.value, sortOrder.value);
  return sorted.slice((page.value - 1) * PAGE_SIZE, page.value * PAGE_SIZE);
});

// Deleting the last item of the last page must not leave an empty page behind
watch(totalPages, (total) => {
  if (total > 0 && page.value > total) goToPage(total);
});

// Notes are shown next to the row when any search term (a word, or a "quoted phrase") is found in them
const notesMatchSearch = (item) => {
  if (!item.notes) return false;
  const notes = item.notes.toLowerCase();
  return searchTerms(props.searchQuery).some((term) => notes.includes(term.toLowerCase()));
};

const isBlank = (value) => value === '-' || value === '' || value === null || value === undefined;

const itemName = entryName;
</script>

<style scoped>
.items-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 0.95rem;
}

.items-table thead {
  background: var(--surface-2);
  border-bottom: 2px solid var(--border);
}

.items-table th {
  padding: 1rem;
  text-align: left;
  font-weight: 600;
  color: var(--text);
}

.item-row {
  background: var(--surface);
  border-bottom: 1px solid var(--border);
  transition: background 0.2s;
}

.item-row:hover {
  background: var(--surface-2);
}

/* Category is shown by a coloured edge instead of tinting the whole row */
.item-row td:first-child {
  box-shadow: inset 4px 0 0 var(--edge, transparent);
}

.item-row.rc-part {
  --edge: var(--cat-rc);
}

.item-row.screw {
  --edge: var(--cat-screw);
}

.item-row.nut {
  --edge: var(--cat-nut);
}

.item-row.bearing {
  --edge: var(--cat-bearing);
}

.item-row.oil-paste {
  --edge: var(--cat-oil);
}

.item-row.battery {
  --edge: var(--cat-battery);
}

/* Expiration date styling */
.expiration-date {
  font-weight: 500;
}

.expiration-date.expired {
  background-color: var(--danger-soft);
  color: var(--danger-hover);
  font-weight: 600;
}

.expiration-date.expiring-soon {
  background-color: var(--warning-soft);
  color: var(--warning);
  font-weight: 600;
}

/* Table cell alignment and spacing */
.items-table td.size,
.items-table td.company,
.items-table td.model,
.items-table td.type,
.items-table td.mah,
.items-table td.rechargeable,
.items-table td.expiration-date {
  text-align: left;
  padding: 0.75rem 0.5rem;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.items-table td.rechargeable {
  text-align: center;
}

.items-table th {
  padding: 1rem 0.5rem;
  text-align: left;
}

.items-table th.sortable {
  cursor: pointer;
  user-select: none;
  transition: background 0.2s;
}

.items-table th.sortable:hover {
  background: var(--surface-2);
}

.items-table th.sortable.active {
  background: var(--accent-soft);
  font-weight: 600;
}

.items-table td {
  padding: 0.75rem 1rem;
  vertical-align: middle;
}

.item-name {
  font-weight: 500;
  color: var(--text);
  word-break: break-word;
}

.important {
  color: var(--accent);
  font-weight: 500;
}

.photo-link {
  display: inline-flex;
  align-items: center;
  gap: 0.3rem;
  color: var(--accent);
  text-decoration: none;
  border-bottom: 1px dashed currentColor;
}

.storage {
  color: var(--text-muted);
  white-space: nowrap;
}

.quantity {
  font-weight: 600;
  color: var(--success);
}

.details {
  font-size: 0.85rem;
  color: var(--text-muted);
}

.details-cell {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  flex-wrap: wrap;
}

.notes-btn {
  background: none;
  border: none;
  font-size: 1.1rem;
  cursor: pointer;
  padding: 0.2rem;
  transition: transform 0.2s, opacity 0.2s;
}

.notes-btn:hover {
  transform: scale(1.2);
  opacity: 0.7;
}

.badge-match {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font-size: 1rem;
  cursor: help;
  opacity: 0.8;
  transition: opacity 0.2s;
}

.badge-match:hover {
  opacity: 1;
}

.actions {
  display: flex;
  gap: 0.5rem;
}

.pagination {
  display: flex;
  flex-direction: column;
  gap: 1rem;
  align-items: center;
  margin-top: 2rem;
  padding: 1.5rem;
  background: var(--surface-2);
  border-radius: 8px;
}

.pagination-info {
  font-size: 0.9rem;
  color: var(--text-muted);
  font-weight: 500;
}

.pagination-controls {
  display: flex;
  gap: 0.5rem;
  align-items: center;
  flex-wrap: wrap;
  justify-content: center;
}

.btn-pagination {
  background: var(--accent-solid);
  color: white;
  border: none;
  padding: 0.5rem 1rem;
  border-radius: 4px;
  cursor: pointer;
  transition: background 0.2s;
  font-weight: 500;
}

.btn-pagination:hover:not(:disabled) {
  background: var(--accent-hover);
}

.btn-pagination:disabled {
  background: var(--border-strong);
  cursor: not-allowed;
  opacity: 0.6;
}

.page-numbers {
  display: flex;
  gap: 0.25rem;
}

.page-number {
  background: var(--surface);
  color: var(--accent);
  border: 1px solid var(--accent);
  padding: 0.4rem 0.7rem;
  border-radius: 4px;
  cursor: pointer;
  transition: all 0.2s;
  font-weight: 500;
  font-size: 0.9rem;
}

.page-number:hover {
  background: var(--surface-2);
}

.page-number.active {
  background: var(--accent-solid);
  color: white;
}

.mobile-sort {
  display: none;
}

/* Phones: every row becomes a card, so storage and quantity are never hidden off-screen */
@media (max-width: 768px) {
  .mobile-sort {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    margin-bottom: 0.75rem;
  }

  .mobile-sort select {
    flex: 1;
    min-height: 44px;
    padding: 0 0.5rem;
  }

  .sort-direction {
    min-width: 44px;
    min-height: 44px;
  }

  .items-table,
  .items-table tbody {
    display: block;
  }

  .items-table thead {
    display: none;
  }

  .items-table tr.item-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.25rem 0.75rem;
    padding: 0.75rem;
    margin-bottom: 0.6rem;
    border: 1px solid var(--border);
    border-left: 4px solid var(--edge, var(--border));
    border-radius: 8px;
  }

  .items-table .item-row td:first-child {
    box-shadow: none;
  }

  .items-table td,
  .items-table td.size,
  .items-table td.company,
  .items-table td.model,
  .items-table td.type,
  .items-table td.mah,
  .items-table td.rechargeable,
  .items-table td.expiration-date {
    display: block;
    padding: 0;
    white-space: normal;
    font-size: 0.9rem;
  }

  /* First column is the item's title; the other attributes are small "label: value" chips */
  .items-table td:first-child {
    flex: 1 1 100%;
    font-size: 1.1rem;
    font-weight: 700;
    color: var(--text);
  }

  .items-table td[data-label]:not(:first-child):not(.storage):not(.quantity)::before {
    content: attr(data-label) ': ';
    color: var(--text-muted);
    font-size: 0.8rem;
  }

  /* Blank attributes are hidden instead of showing "Head Type: -" */
  .items-table td.empty:not(:first-child) {
    display: none;
  }

  .items-table td.storage {
    flex: 1 1 100%;
    margin-top: 0.25rem;
  }

  .items-table td.storage::before {
    content: '📍 ';
  }

  .items-table td.quantity {
    margin-right: auto;
  }

  .items-table td.details:empty,
  .items-table td.details .details-cell:empty {
    display: none;
  }

  .items-table td.actions {
    display: flex;
    gap: 0.25rem;
  }

  .btn-icon,
  .notes-btn {
    min-width: 44px;
    min-height: 44px;
    font-size: 1.15rem;
  }
}
</style>
