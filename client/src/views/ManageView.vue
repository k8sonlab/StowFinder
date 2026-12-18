<template>
  <div class="manage-view">
    <div class="choice-bar family-bar" role="group" aria-label="What to manage">
      <button
        v-for="tab in tabs"
        :key="tab.variant"
        type="button"
        class="choice"
        :class="{ active: selected === tab.variant }"
        :aria-pressed="selected === tab.variant"
        @click="selected = tab.variant"
      >{{ tab.label }}</button>
    </div>

    <p v-if="!selected" class="empty-state">Choose what you want to manage.</p>

    <FieldOptionsCard v-else-if="selectedGroup" :key="selectedGroup.variant" v-bind="selectedGroup" />

    <div v-else-if="selected === 'backup'" class="manage-section">
      <h2>💾 Backup &amp; Restore</h2>
      <p class="backup-help">Download all inventory data (items, categories, shelves, boxes, field options and location photos) as one file.</p>
      <div class="manage-form">
        <label class="backup-option">
          <input v-model="includeAccounts" type="checkbox" :disabled="backupBusy" />
          <span>Include accounts, access levels and settings. The file then contains every password hash, so keep it private.</span>
        </label>
        <button type="button" class="btn-primary" :disabled="backupBusy" @click="downloadBackup">Download backup</button>
      </div>
      <p class="backup-help">Restoring replaces <strong>all</strong> current data with the contents of a backup file.</p>
      <div class="manage-form">
        <input type="file" accept=".json,application/json" aria-label="Backup file" :disabled="backupBusy" @change="restoreFile = $event.target.files[0] || null" />
        <label class="backup-option">
          <input v-model="restoreAccounts" type="checkbox" :disabled="backupBusy" />
          <span>Also restore accounts, access levels and settings from the file. Everybody is signed out afterwards.</span>
        </label>
        <button type="button" class="btn-danger" :disabled="!restoreFile || backupBusy" @click="restoreBackup">Restore from file</button>
      </div>
    </div>

    <div v-else class="manage-section">
      <h2>📂 Categories</h2>
      <div v-if="canWrite" class="manage-form">
        <input v-model="newCategory" placeholder="Category name" aria-label="Category name" />
        <button type="button" class="btn-primary" @click="addCategory">Add Category</button>
      </div>
      <div class="manage-list">
        <div v-if="categories.length === 0" class="empty-state">No categories</div>
        <div v-for="cat in categories" :key="cat.id" class="manage-item">
          <span>{{ cat.name }}</span>
          <button v-if="canWrite" type="button" class="btn-icon" title="Delete" :aria-label="`Delete category ${cat.name}`" @click="deleteCategory(cat)"><AppIcon name="trash" /></button>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup>
import AppIcon from '../components/AppIcon.vue';
import { computed, inject, ref, onMounted, watch } from 'vue';
import { routeLocationKey } from 'vue-router';
import FieldOptionsCard from '../components/FieldOptionsCard.vue';
import { backupService, categoriesService } from '../services/api.js';
import { loadSession, useAuth } from '../composables/useAuth.js';
import { confirmAction, errorMessage, notifyError, notifyInfo } from '../composables/useNotifications.js';

// One card per item family; `fields` are the catalog enum types shown in the item forms' dropdowns
const FIELD_GROUPS = [
  {
    variant: 'other', title: '📦 Other Items Fields', subject: 'Other Item',
    fields: [{ value: 'other_item_type', label: 'Item Type' }]
  },
  {
    variant: 'cable', title: '🔌 Cable Fields', subject: 'Cable',
    fields: [
      { value: 'cable_type', label: 'Type' },
      { value: 'cable_end', label: 'Ends' },
      { value: 'cable_gauge', label: 'Gauge' },
      { value: 'cable_color', label: 'Color' },
      { value: 'cable_company', label: 'Company' }
    ]
  },
  {
    variant: 'rc', title: '🏎️ RC Parts Fields', subject: 'RC',
    fields: [
      { value: 'rc_company', label: 'RC Company' },
      { value: 'rc_model', label: 'RC Model' }
    ]
  },
  {
    variant: 'screw', title: '🔩 Screw Fields', subject: 'Screw',
    fields: [
      { value: 'screw_size', label: 'Size' },
      { value: 'screw_head_type', label: 'Head Type' },
      { value: 'screw_drive_type', label: 'Drive Type' },
      { value: 'screw_thread_type', label: 'Thread Type' },
      { value: 'screw_color', label: 'Color' },
      { value: 'screw_material', label: 'Material' }
    ]
  },
  {
    variant: 'nut', title: '⚙️ Nut Fields', subject: 'Nut',
    fields: [
      { value: 'nut_size', label: 'Size' },
      { value: 'nut_type', label: 'Type' },
      { value: 'nut_color', label: 'Color' }
    ]
  },
  {
    variant: 'washer-bearing', title: '⚪ Washers & Bearings Fields', subject: 'Washer/Bearing',
    fields: [
      { value: 'washer_bearing_subtype', label: 'Subtype' },
      { value: 'washer_bearing_material', label: 'Material' }
    ]
  },
  {
    variant: 'battery', title: '🔋 Battery Fields', subject: 'Battery',
    fields: [
      { value: 'battery_size', label: 'Size' },
      { value: 'battery_company', label: 'Company' },
      { value: 'battery_model', label: 'Model' },
      { value: 'battery_type', label: 'Type' }
    ]
  },
  {
    variant: 'oil', title: '🛢️ Oil/Paste Fields', subject: 'Oil/Paste',
    fields: [
      { value: 'oil_paste_company', label: 'Company' },
      { value: 'oil_paste_type', label: 'Type' }
    ]
  }
];

const TABS = [
  ...FIELD_GROUPS.map(({ variant, title }) => ({ variant, label: title.replace(/ Fields$/, '') })),
  { variant: 'categories', label: '📂 Categories' },
  { variant: 'backup', label: '💾 Backup' }
];

// #/manage/categories or #/manage/backup opens that section directly (no router in some tests, hence the default)
const route = inject(routeLocationKey, null);
// Backups hand out the whole database and restoring replaces it, so only administrators see them
const { isAdmin, canWrite } = useAuth();
const tabs = computed(() => (isAdmin.value ? TABS : TABS.filter((tab) => tab.variant !== 'backup')));
const fromAddress = () => (tabs.value.some((tab) => tab.variant === route?.params?.section) ? route.params.section : '');
const selected = ref(fromAddress());
watch(() => route?.params?.section, () => { selected.value = fromAddress(); });
// Losing administrator rights (for example by signing out) closes the backup section
watch(isAdmin, (admin) => { if (!admin && selected.value === 'backup') selected.value = ''; });
const selectedGroup = computed(() => FIELD_GROUPS.find((group) => group.variant === selected.value));

const categories = ref([]);
const newCategory = ref('');

const loadCategories = async () => {
  try {
    const response = await categoriesService.getAll();
    categories.value = response.data || [];
  } catch (error) {
    console.error('Error loading categories:', error);
  }
};

const addCategory = async () => {
  if (!newCategory.value.trim()) return;
  try {
    await categoriesService.create(newCategory.value);
    newCategory.value = '';
    loadCategories();
  } catch (error) {
    console.error('Error adding category:', error);
    notifyError(errorMessage(error, 'Could not add the category.'));
  }
};

const deleteCategory = async (category) => {
  const confirmed = await confirmAction({ title: `Delete category "${category.name}"?`, message: 'This cannot be undone.' });
  if (!confirmed) return;
  try {
    await categoriesService.delete(category.id);
    loadCategories();
  } catch (error) {
    console.error('Error deleting category:', error);
    notifyError(errorMessage(error, 'Could not delete the category.'));
  }
};

const backupBusy = ref(false);
const restoreFile = ref(null);
const includeAccounts = ref(false);
const restoreAccounts = ref(false);

const downloadBackup = async () => {
  backupBusy.value = true;
  try {
    const response = await backupService.download(includeAccounts.value);
    const url = URL.createObjectURL(response.data);
    const link = document.createElement('a');
    link.href = url;
    link.download = `inventory-backup${includeAccounts.value ? '-with-accounts' : ''}-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.json`;
    link.click();
    URL.revokeObjectURL(url);
  } catch (error) {
    console.error('Error downloading backup:', error);
    notifyError(errorMessage(error, 'Could not download the backup.'));
  } finally {
    backupBusy.value = false;
  }
};

const restoreBackup = async () => {
  const file = restoreFile.value;
  if (!file) return;
  const confirmed = await confirmAction({
    title: `Restore "${file.name}"?`,
    message: 'All current data will be replaced by the contents of this file. This cannot be undone, so download a backup first if you may need the current data.'
      + (restoreAccounts.value ? ' The accounts, access levels and settings will be replaced too, and everybody, including you, will be signed out.' : ''),
    confirmLabel: 'Restore'
  });
  if (!confirmed) return;
  backupBusy.value = true;
  try {
    await backupService.restore(file, restoreAccounts.value);
    restoreFile.value = null;
    notifyInfo('Backup restored.');
    loadCategories();
    // Restored accounts end every session, so the app asks for a sign-in again when one is needed
    if (restoreAccounts.value) await loadSession();
    restoreAccounts.value = false;
  } catch (error) {
    console.error('Error restoring backup:', error);
    notifyError(errorMessage(error, 'Could not restore the backup.'));
  } finally {
    backupBusy.value = false;
  }
};

onMounted(loadCategories);
</script>

<style>
/* Not scoped: the cards are rendered by FieldOptionsCard, so these rules are limited to the Manage page by prefix */
.manage-view {
  display: flex;
  flex-direction: column;
  gap: 1.5rem;
  max-width: 800px;
  margin: 0 auto;
}

.manage-view .choice-bar {
  display: flex;
  flex-wrap: wrap;
  gap: 0.5rem;
  margin-bottom: 1rem;
}

.manage-view .choice {
  padding: 0.5rem 1rem;
  border: 1px solid var(--border-strong);
  border-radius: 999px;
  background: var(--surface);
  cursor: pointer;
  font-size: 0.95rem;
}

.manage-view .choice.active {
  background: var(--accent-solid);
  border-color: var(--accent-solid);
  color: white;
}

.manage-view .family-bar {
  margin-bottom: 0;
}

.manage-view .manage-section {
  background: var(--surface);
  border-radius: 8px;
  padding: 1.5rem;
  box-shadow: var(--shadow);
}

.manage-view .manage-section--rc {
  border-left: 5px solid var(--cat-rc);
}

.manage-view .manage-section--screw {
  border-left: 5px solid var(--cat-screw);
}

.manage-view .manage-section--nut {
  border-left: 5px solid var(--cat-nut);
}

.manage-view .manage-section--battery {
  border-left: 5px solid var(--cat-battery);
}

.manage-view .manage-section--oil {
  border-left: 5px solid var(--cat-oil);
}

.manage-view .manage-section h2 {
  margin: 0 0 1.5rem 0;
  color: var(--text);
  font-size: 1.2rem;
}

.manage-view .manage-form {
  display: flex;
  flex-direction: column;
  gap: 0.75rem;
  margin-bottom: 1.5rem;
}

.manage-view .manage-form input,
.manage-view .manage-form select {
  padding: 0.75rem;
  border: 1px solid var(--border);
  border-radius: 4px;
  font-size: 0.95rem;
  font-family: inherit;
}

.manage-view .manage-form input:focus,
.manage-view .manage-form select:focus {
  outline: none;
  border-color: var(--accent);
  box-shadow: 0 0 0 2px rgba(52, 152, 219, 0.1);
}

.manage-view .manage-form .btn-primary {
  padding: 0.75rem;
  background: var(--accent-solid);
  color: white;
  border: none;
  border-radius: 4px;
  cursor: pointer;
  font-weight: 500;
  transition: background 0.3s;
}

.manage-view .manage-form .btn-primary:hover {
  background: var(--accent-solid-hover);
}

.manage-view .manage-form .btn-danger {
  padding: 0.75rem;
  background: var(--danger-solid);
  color: white;
  border: none;
  border-radius: 4px;
  cursor: pointer;
  font-weight: 500;
}

.manage-view .manage-form button:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.manage-view .backup-option {
  display: flex;
  align-items: flex-start;
  gap: 0.6rem;
  font-size: 0.9rem;
  color: var(--text-muted);
}

.manage-view .backup-option input {
  margin-top: 0.2rem;
  padding: 0;
}

.manage-view .backup-help {
  color: var(--text-muted);
  margin: 0 0 0.75rem 0;
}

.manage-view .manage-list {
  display: flex;
  flex-direction: column;
  gap: 0.75rem;
}

.manage-view .manage-item {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 0.75rem;
  background: var(--surface-2);
  border-radius: 4px;
  border-left: 4px solid var(--accent);
  gap: 1rem;
}

.manage-view .empty-state {
  text-align: center;
  padding: 2rem;
  color: var(--text-muted);
  font-style: italic;
}

@media (max-width: 768px) {
  .manage-view .manage-form {
    gap: 0.5rem;
  }
}
</style>
