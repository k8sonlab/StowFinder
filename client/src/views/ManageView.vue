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

    <CategoryBuilder v-if="selected === 'categories'" class="manage-section" />

    <div v-else-if="selected === 'backup'" class="manage-section">
      <h2>💾 Backup &amp; Restore</h2>
      <p class="backup-help">Download all inventory data (items, categories with their fields and options, shelves, boxes and location photos) as one file.</p>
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

  </div>
</template>

<script setup>
import { computed, inject, ref, watch } from 'vue';
import { routeLocationKey } from 'vue-router';
import CategoryBuilder from '../components/CategoryBuilder.vue';
import { backupService } from '../services/api.js';
import { categoriesChanged } from '../composables/categoryChanges.js';
import { loadSession, useAuth } from '../composables/useAuth.js';
import { confirmAction, errorMessage, notifyError, notifyInfo } from '../composables/useNotifications.js';

const TABS = [
  { variant: 'categories', label: '📂 Categories' },
  { variant: 'backup', label: '💾 Backup' }
];

// #/manage/categories or #/manage/backup opens that section directly; Categories is the default (no router in some tests)
const route = inject(routeLocationKey, null);
// Backups hand out the whole database and restoring replaces it, so only administrators see them
const { isAdmin } = useAuth();
const tabs = computed(() => (isAdmin.value ? TABS : TABS.filter((tab) => tab.variant !== 'backup')));
const fromAddress = () => (tabs.value.some((tab) => tab.variant === route?.params?.section) ? route.params.section : 'categories');
const selected = ref(fromAddress());
watch(() => route?.params?.section, () => { selected.value = fromAddress(); });
// Losing administrator rights (for example by signing out) closes the backup section
watch(isAdmin, (admin) => { if (!admin && selected.value === 'backup') selected.value = 'categories'; });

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
    categoriesChanged();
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
