<template>
  <div class="items-view">
    <div class="search-bar">
      <input
        v-model="query"
        type="text"
        placeholder="Search items..."
        @keydown.enter.prevent="handleSearch"
      />
      <input
        v-model="shelfFilter"
        type="text"
        class="location-filter"
        placeholder="Shelf (e.g. S01)"
        aria-label="Filter by shelf"
      />
      <input
        v-model="boxFilter"
        type="text"
        class="location-filter"
        placeholder="Box (e.g. B03)"
        aria-label="Filter by box"
      />
      <select v-model="filterCategory" @change="load()">
        <option value="">All Categories</option>
        <option v-for="cat in categories" :key="cat.id" :value="cat.id">
          {{ cat.name }}
        </option>
      </select>
      <button v-if="canWrite" class="btn-primary" @click="openAddForm">+ Add Item</button>
      <button v-if="canWrite" class="btn-primary" @click="showBulkForm = true">+ Add Multiple</button>
    </div>

    <div v-if="canWrite" class="box-bar">
      <label>
        Adding to box
        <select v-model="selectedBoxId" aria-label="Box to add items to">
          <option value="">-- Choose a box --</option>
          <option v-for="box in boxes" :key="box.id" :value="box.id">{{ box.storage_id }} - {{ box.box_name }}</option>
        </select>
      </label>
      <template v-if="nfc">
        <button type="button" class="btn-secondary" :disabled="nfcBusy" @click="scanBox">Scan box sticker</button>
        <button type="button" class="btn-secondary" :disabled="nfcBusy || !selectedBox" @click="writeSticker">Write sticker</button>
        <button v-if="nfcBusy" type="button" class="btn-secondary" @click="cancelNfc">Cancel</button>
      </template>
    </div>

    <p v-if="error" class="items-error" role="alert">{{ error }}</p>
    <p v-if="loading" role="status">Loading items...</p>

    <div v-if="!filterCategory" class="category-summary">
      <div class="summary-header">
        <h3>Browse by category</h3>
        <span>{{ visibleItems.length }} matches</span>
      </div>
      <div class="summary-grid">
        <button
          v-for="cat in categorySummary"
          :key="cat.id"
          class="summary-card"
          @click="openCategory(cat.id)"
        >
          <span class="summary-name">{{ cat.name }}</span>
          <strong class="summary-count">{{ cat.count }}</strong>
          <small>items</small>
        </button>
      </div>
    </div>

    <div v-else class="items-list">
      <ItemsTable
        v-model="page"
        :items="visibleItems"
        :category-id="filterCategory"
        :category-name="currentCategory?.name ?? ''"
        :search-query="query"
        @edit="openEditForm"
        @delete="deleteItem"
        @view-notes="openNotes"
        @quantity-updated="updateQuantity"
      />
      <div v-if="visibleItems.length === 0 && !error && !loading" class="empty-state">
        <p>No items found. Try adjusting your search filters or add a new item.</p>
      </div>
    </div>

    <NotesModal v-if="viewingNotes !== null" :notes="viewingNotes" @close="viewingNotes = null" />

    <BulkItemFormModal
      v-if="showBulkForm"
      :categories="categories"
      :boxes="boxes"
      :default-box-id="selectedBoxId"
      :category-name="currentCategory?.name ?? ''"
      @saved="load()"
      @close="showBulkForm = false"
    />

    <ItemFormModal
      v-if="showForm"
      :item="editingItem"
      :categories="categories"
      :boxes="boxes"
      :default-box-id="selectedBoxId"
      :category-name="currentCategory?.name ?? ''"
      @saved="onSaved"
      @close="closeForm"
    />
  </div>
</template>

<script setup>
import { computed, inject, onMounted, ref, watch } from 'vue';
import { routeLocationKey } from 'vue-router';
import ItemsTable from '../components/ItemsTable.vue';
import ItemFormModal from '../components/ItemFormModal.vue';
import BulkItemFormModal from '../components/BulkItemFormModal.vue';
import NotesModal from '../components/NotesModal.vue';
import { itemsService, categoriesService, locationsService } from '../services/api.js';
import { useItemsSearch } from '../composables/useItemsSearch.js';
import { confirmAction, errorMessage, notifyError, notifyInfo } from '../composables/useNotifications.js';
import { formTypeForItem } from '../config/itemForms.js';
import { useAuth } from '../composables/useAuth.js';
import { boxRefFromText, boxStickerUrl, findBox, nfcSupported, readTag, writeTag } from '../composables/useNfc.js';

const { canWrite } = useAuth();

const props = defineProps({
  selectedCategory: {
    type: [Number, String, null],
    default: null
  }
});
const emit = defineEmits(['select-category']);

const categories = ref([]);
const boxes = ref([]);
const filterCategory = ref(props.selectedCategory || '');
const page = ref(1);

const { items, loading, error, query, load, searchNow } = useItemsSearch(filterCategory, {
  onQueryChange: () => { page.value = 1; }
});

const currentCategory = computed(() => categories.value.find((cat) => cat.id === filterCategory.value));

// Storage IDs look like "S01-B03": the shelf is the part before the dash, the box the part after it
const route = inject(routeLocationKey, null);
const shelfFilter = ref('');
const boxFilter = ref('');
// Links from the location photos open the list already narrowed to a shelf or box: #/items?shelf=S01&box=B03
const applyLocationQuery = () => {
  if (route?.query?.shelf !== undefined) shelfFilter.value = String(route.query.shelf);
  if (route?.query?.box !== undefined) boxFilter.value = String(route.query.box);
};
applyLocationQuery();

const normalizeLocationFilter = (value) => value.trim().replace(/-+$/, '').replace(/^-+/, '').toLowerCase();

const visibleItems = computed(() => {
  const shelf = normalizeLocationFilter(shelfFilter.value);
  const box = normalizeLocationFilter(boxFilter.value);
  if (!shelf && !box) return items.value;
  return items.value.filter((item) => {
    const [itemShelf = '', ...rest] = String(item.storage_id || '').toLowerCase().split('-');
    const itemBox = rest.join('-');
    return itemShelf.startsWith(shelf) && itemBox.startsWith(box);
  });
});

const categorySummary = computed(() => {
  const counts = {};
  visibleItems.value.forEach((item) => {
    const categoryId = item.category_id || item.category_name;
    if (!categoryId) return;
    counts[categoryId] = (counts[categoryId] || 0) + 1;
  });
  return categories.value.map((cat) => ({ ...cat, count: counts[cat.id] || 0 }));
});

const loadCategories = async () => {
  try {
    const response = await categoriesService.getAll();
    categories.value = response.data || [];
  } catch (failure) {
    console.error('Error loading categories:', failure);
  }
};

const loadBoxes = async () => {
  try {
    const response = await locationsService.getBoxes();
    boxes.value = response.data || [];
    applyBoxQuery();
  } catch (failure) {
    console.error('Error loading boxes:', failure);
  }
};

// The box new items go into. A sticker link (#/items?addBox=S01-B03) or a scan selects it; both add forms start from it.
const selectedBoxId = ref('');
const selectedBox = computed(() => boxes.value.find((box) => box.id === selectedBoxId.value) ?? null);
const selectBoxByRef = (ref) => {
  const box = findBox(boxes.value, ref);
  if (box) selectedBoxId.value = box.id;
  return box;
};
const applyBoxQuery = () => {
  const ref = route?.query?.addBox;
  if (ref === undefined) return;
  if (!selectBoxByRef(String(ref))) notifyError(`Box ${ref} was not found.`);
};

const nfc = nfcSupported();
const nfcBusy = ref(false);
let nfcAbort = null;
const cancelNfc = () => nfcAbort?.abort();
const withNfc = async (task) => {
  nfcAbort = new AbortController();
  nfcBusy.value = true;
  try {
    await task(nfcAbort.signal);
  } catch (failure) {
    if (failure?.name !== 'AbortError') notifyError(errorMessage(failure, 'Could not use the NFC sticker.'));
  } finally {
    nfcBusy.value = false;
    nfcAbort = null;
  }
};
const scanBox = () => withNfc(async (signal) => {
  notifyInfo('Hold your phone to the box sticker.');
  const text = await readTag(signal);
  const box = selectBoxByRef(boxRefFromText(text));
  if (box) notifyInfo(`Box ${box.storage_id} selected.`);
  else notifyError('That sticker is not for a box in this inventory.');
});
const writeSticker = () => withNfc(async (signal) => {
  notifyInfo(`Hold a sticker to your phone to write ${selectedBox.value.storage_id}.`);
  await writeTag(boxStickerUrl(selectedBox.value.storage_id), signal);
  notifyInfo(`Sticker written for box ${selectedBox.value.storage_id}.`);
});

const openCategory = (categoryId) => {
  filterCategory.value = categoryId;
  page.value = 1;
  // The parent app reflects the category in the URL
  emit('select-category', categoryId);
  load();
};

const handleSearch = () => {
  page.value = 1;
  searchNow();
};

const updateQuantity = (item, quantity) => {
  item.quantity = quantity;
};

// Notes
const viewingNotes = ref(null);
const openNotes = (item) => {
  viewingNotes.value = item.notes;
};

// Add and edit
const showForm = ref(false);
const showBulkForm = ref(false);
const editingItem = ref(null);

const openAddForm = () => {
  editingItem.value = null;
  showForm.value = true;
};

const openEditForm = (item) => {
  if (!formTypeForItem(item)) {
    notifyInfo('This kind of item cannot be edited here.');
    return;
  }
  editingItem.value = item;
  showForm.value = true;
};

const closeForm = () => {
  showForm.value = false;
  editingItem.value = null;
};

const onSaved = () => {
  closeForm();
  load();
};

const deleteItem = async (item) => {
  const name = item.display_name || item.name || item.item_code || item.size || 'this item';
  const confirmed = await confirmAction({ title: `Delete "${name}"?`, message: 'This cannot be undone.' });
  if (!confirmed) return;
  try {
    await itemsService.delete(item.id, item.source_type);
    load({ preserveItems: true });
  } catch (failure) {
    console.error('Error deleting item:', failure);
    notifyError(errorMessage(failure, 'Could not delete the item.'));
  }
};

onMounted(() => {
  load();
  loadCategories();
  loadBoxes();
});

watch(() => props.selectedCategory, (newValue) => {
  filterCategory.value = newValue || '';
  page.value = 1;
  load();
});

watch(() => [route?.query?.shelf, route?.query?.box], applyLocationQuery);
watch(() => route?.query?.addBox, applyBoxQuery);

watch([filterCategory, shelfFilter, boxFilter], () => {
  page.value = 1;
});
</script>

<style scoped>
.items-view {
  background: var(--surface);
  border-radius: 8px;
  padding: 2rem;
  box-shadow: var(--shadow);
}

.search-bar {
  display: flex;
  gap: 1rem;
  margin-bottom: 2rem;
  flex-wrap: wrap;
}

.category-summary {
  margin-bottom: 2rem;
  background: var(--surface-2);
  border: 1px solid var(--border);
  border-radius: 12px;
  padding: 1rem;
}

.summary-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 1rem;
  margin-bottom: 1rem;
  color: var(--text);
}

.summary-header h3 {
  margin: 0;
  font-size: 1.05rem;
}

.summary-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(140px, 1fr));
  gap: 0.75rem;
}

.summary-card {
  border: 1px solid var(--accent-soft);
  background: var(--surface);
  color: var(--text);
  border-radius: 12px;
  padding: 1rem;
  text-align: left;
  cursor: pointer;
  display: flex;
  flex-direction: column;
  gap: 0.25rem;
  transition: transform 0.15s ease, box-shadow 0.15s ease;
}

.summary-card:hover {
  transform: translateY(-1px);
  box-shadow: 0 8px 18px rgba(37, 99, 235, 0.08);
}

.summary-name {
  font-weight: 600;
}

.summary-count {
  font-size: 1.8rem;
  line-height: 1.1;
  color: var(--accent-hover);
}

.search-bar input,
.search-bar select {
  padding: 0.75rem;
  border: 1px solid var(--border);
  border-radius: 4px;
  font-size: 1rem;
  flex: 1;
  min-width: 150px;
}

.box-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-end;
  gap: 0.75rem;
  margin-bottom: 1rem;
}

.box-bar label {
  display: grid;
  gap: 0.25rem;
  font-size: 0.85rem;
}

.search-bar input.location-filter {
  flex: 0 1 140px;
  min-width: 110px;
}

.search-bar input:focus,
.search-bar select:focus {
  outline: none;
  border-color: var(--accent);
  box-shadow: 0 0 0 2px rgba(52, 152, 219, 0.1);
}

.items-list {
  overflow-x: auto;
}

.items-error {
  color: var(--danger);
  padding: 0.75rem;
  background: var(--danger-soft);
  border-radius: 4px;
}

.btn-primary {
  background: var(--accent-solid);
  border-radius: var(--radius-sm);
  font-weight: 600;
  color: white;
  padding: 0.75rem 1.5rem;
  border: none;
  cursor: pointer;
}

.btn-primary:hover {
  background: var(--accent-solid-hover);
}

.empty-state {
  text-align: center;
  padding: 3rem;
  color: var(--text-muted);
}

@media (max-width: 768px) {
  .items-view {
    padding: 1rem;
  }

  .search-bar {
    gap: 0.5rem;
    margin-bottom: 1rem;
  }

  /* Search and category use the full width; shelf/box and the two add buttons sit side by side */
  .search-bar input,
  .search-bar select {
    flex: 1 1 100%;
    min-width: 0;
    min-height: 44px;
  }

  .search-bar input.location-filter,
  .search-bar button {
    flex: 1 1 calc(50% - 0.25rem);
    min-width: 0;
  }

  .search-bar button {
    min-height: 44px;
  }
}
</style>
