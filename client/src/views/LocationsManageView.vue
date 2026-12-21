<template>
  <div class="locations-manage-view">
    <h1>📍 Manage Locations</h1>

    <div class="shelf-picker">
      <label for="shelf-select">Location</label>
      <select id="shelf-select" :value="selected" @change="select($event.target.value)">
        <option value="" disabled>Choose a location…</option>
        <option v-for="shelf in shelves" :key="shelf.id" :value="shelf.id">{{ shelf.shelf_code }}{{ shelf.location ? ' - ' + shelf.location : '' }}</option>
        <option v-if="canWrite" :value="NEW_SHELF">➕ New location</option>
      </select>
    </div>

    <p v-if="!selected" class="empty-state">Choose a location to open, or add a new one.</p>

    <div v-else-if="selected === NEW_SHELF" class="manage-section">
      <h2>➕ New Location</h2>
      <div class="manage-form">
        <input v-model="newShelf.shelf_code" placeholder="Location code (e.g., S01, T01)" />
        <input v-model="newShelf.location" placeholder="Description (e.g., Garage)" />
        <input v-model="newShelf.notes" placeholder="Notes" />
        <button @click="addShelf" class="btn-primary" :disabled="!newShelf.shelf_code.trim()">Add Location</button>
      </div>
    </div>

    <div v-else-if="selectedShelf" class="manage-section">
      <h2>🏭 Location {{ selectedShelf.shelf_code }}</h2>
      <div class="manage-item">
        <div v-if="editing?.kind === 'shelf'" class="item-content edit-row">
          <input v-model="editing.shelf_code" placeholder="Location code" aria-label="Location code" />
          <input v-model="editing.location" placeholder="Description (e.g., Garage)" />
          <input v-model="editing.notes" placeholder="Notes" />
        </div>
        <div v-else class="item-content">
          <strong>{{ selectedShelf.location || 'No location' }}</strong>
          <small v-if="selectedShelf.notes">{{ selectedShelf.notes }}</small>
        </div>
        <template v-if="canWrite && editing?.kind === 'shelf'">
          <button @click="saveEdit" class="btn-icon" title="Save" :disabled="!editing.shelf_code.trim()" :aria-label="`Save location ${selectedShelf.shelf_code}`"><AppIcon name="save" /></button>
          <button @click="editing = null" class="btn-icon" title="Cancel"><AppIcon name="close" /></button>
        </template>
        <button v-else-if="canWrite" @click="startEdit('shelf', selectedShelf)" class="btn-icon" title="Edit" :aria-label="`Edit location ${selectedShelf.shelf_code}`"><AppIcon name="edit" /></button>
        <button v-if="canWrite && selectedBoxes.length && otherShelves.length && !movingAll" @click="startMoveAll" class="btn-icon" title="Move all containers to another location" :aria-label="`Move all containers of location ${selectedShelf.shelf_code}`"><AppIcon name="move" /></button>
        <button v-if="canWrite" @click="deleteShelf(selectedShelf)" class="btn-icon" title="Delete" :aria-label="`Delete location ${selectedShelf.shelf_code}`"><AppIcon name="trash" /></button>
      </div>

      <div v-if="movingAll" class="manage-item">
        <div class="item-content edit-row">
          <strong>Move all {{ selectedBoxes.length }} {{ selectedBoxes.length === 1 ? 'container' : 'containers' }} to</strong>
          <select v-model="movingAll.shelf_id" aria-label="Target location for all containers">
            <option value="" disabled>Choose a location…</option>
            <option v-for="shelf in otherShelves" :key="shelf.id" :value="shelf.id">{{ shelf.shelf_code }}{{ shelf.location ? ' - ' + shelf.location : '' }}</option>
          </select>
        </div>
        <button @click="confirmMoveAll" class="btn-icon" title="Move all" :disabled="!movingAll.shelf_id" aria-label="Confirm moving all containers"><AppIcon name="check" /></button>
        <button @click="movingAll = null" class="btn-icon" title="Cancel"><AppIcon name="close" /></button>
      </div>

      <div v-if="relabel" class="relabel-panel">
        <h3>🏷️ New labels</h3>
        <p class="hint">{{ relabel.title }}</p>
        <table>
          <thead><tr><th>Old label</th><th></th><th>New label</th><th>Name</th><th>Items</th></tr></thead>
          <tbody>
            <tr v-for="row in relabel.rows" :key="row.old_storage_id">
              <td>{{ row.old_storage_id }}</td><td>→</td><td><strong>{{ row.new_storage_id }}</strong></td><td>{{ row.box_name }}</td><td>{{ row.item_count ?? '' }}</td>
            </tr>
          </tbody>
        </table>
        <div class="manage-form">
          <button @click="printRelabel" class="btn-primary">🖨️ Print</button>
          <button @click="relabel = null" class="btn-primary btn-secondary">Dismiss</button>
        </div>
      </div>

      <h3>📦 Containers</h3>
      <div v-if="canWrite" class="manage-form">
        <select v-model="newBoxType" aria-label="Container type">
          <option v-for="type in types" :key="type.id" :value="type.id">{{ type.code }} – {{ type.name }}</option>
        </select>
        <input v-model="newBoxName" placeholder="Container name (optional - auto-generated if empty)" />
        <button @click="addBox" class="btn-primary">Add Container</button>
      </div>
      <p v-if="canWrite" class="hint">Auto-generates: <code>{{ nextBoxName }}</code></p>

      <div class="manage-list">
        <div v-if="selectedBoxes.length === 0" class="empty-state">No containers</div>
        <div v-for="box in selectedBoxes" :key="box.id" class="manage-item">
          <div v-if="editing?.kind === 'box' && editing.id === box.id" class="item-content edit-row">
            <strong>{{ box.storage_id }}</strong>
            <input v-model="editing.box_name" placeholder="Container name" />
            <select v-model="editing.type_id" aria-label="Container type">
              <option v-for="type in types" :key="type.id" :value="type.id">{{ type.code }} – {{ type.name }}</option>
            </select>
            <input v-model="editing.box_type" placeholder="Description (optional)" />
            <div v-if="typeChanged(editing)" class="type-change" role="group" aria-label="What happens to the ID">
              <label><input v-model="editing.rename_id" type="radio" :value="false" /> Keep the ID <strong>{{ box.storage_id }}</strong></label>
              <label><input v-model="editing.rename_id" type="radio" :value="true" /> Rename it to the new letter</label>
              <p v-if="editing.rename_id" class="warning">The printed label and NFC sticker of this container must be redone. Its items stay in it.</p>
            </div>
          </div>
          <div v-else-if="moving?.id === box.id" class="item-content edit-row">
            <strong>{{ box.storage_id }}</strong>
            <select v-model="moving.shelf_id" :aria-label="`Move container ${box.storage_id} to location`">
              <option value="" disabled>Move to location…</option>
              <option v-for="shelf in otherShelves" :key="shelf.id" :value="shelf.id">{{ shelf.shelf_code }}{{ shelf.location ? ' - ' + shelf.location : '' }}</option>
            </select>
          </div>
          <div v-else class="item-content">
            <strong>{{ box.storage_id }}</strong>
            <small>{{ boxDetails(box) }}</small>
          </div>
          <template v-if="moving?.id === box.id">
            <button @click="confirmMove(box)" class="btn-icon" title="Move" :disabled="!moving.shelf_id" :aria-label="`Confirm move of container ${box.storage_id}`"><AppIcon name="check" /></button>
            <button @click="moving = null" class="btn-icon" title="Cancel move"><AppIcon name="close" /></button>
          </template>
          <button v-else-if="canWrite && otherShelves.length" @click="startMove(box)" class="btn-icon" title="Move to another location" :aria-label="`Move container ${box.storage_id}`"><AppIcon name="move" /></button>
          <router-link v-if="moving?.id !== box.id && photoLinkFor(box.storage_id)" :to="photoLinkFor(box.storage_id)" class="photo-btn" :aria-label="`Show container ${box.storage_id} on photo`">
            <AppIcon name="image" /> Show on photo
          </router-link>
          <template v-if="canWrite && editing?.kind === 'box' && editing.id === box.id">
            <button @click="saveEdit" class="btn-icon" title="Save" :aria-label="`Save container ${box.storage_id}`"><AppIcon name="save" /></button>
            <button @click="editing = null" class="btn-icon" title="Cancel"><AppIcon name="close" /></button>
          </template>
          <button v-else-if="canWrite" @click="startEdit('box', box)" class="btn-icon" title="Edit" :aria-label="`Edit container ${box.storage_id}`"><AppIcon name="edit" /></button>
          <button v-if="canWrite" @click="deleteBox(box)" class="btn-icon" title="Delete" :aria-label="`Delete container ${box.storage_id || box.box_name}`"><AppIcon name="trash" /></button>
        </div>
      </div>
    </div>

    <section class="manage-section types-section" aria-label="Container types">
      <h2>🏷️ Container types</h2>
      <p class="hint">The letter starts the ID of every new container, for example <code>S01-T03</code>. IDs of existing containers never change.</p>
      <div class="manage-list">
        <div v-for="(type, index) in types" :key="type.id" class="manage-item">
          <div v-if="editingType?.id === type.id" class="item-content edit-row">
            <input v-model="editingType.code" class="code-input" maxlength="1" aria-label="Type letter" />
            <input v-model="editingType.name" placeholder="Name, for example Trays" aria-label="Type name" @keyup.enter="saveType" />
          </div>
          <div v-else class="item-content">
            <span class="type-code">{{ type.code }}</span>
            <strong>{{ type.name }}</strong>
            <small>{{ typeCountText(type) }}</small>
          </div>
          <template v-if="canWrite">
            <template v-if="editingType?.id === type.id">
              <button class="btn-icon" title="Save" :disabled="!editingType.code.trim() || !editingType.name.trim()" :aria-label="`Save type ${type.name}`" @click="saveType"><AppIcon name="save" /></button>
              <button class="btn-icon" title="Cancel" @click="editingType = null"><AppIcon name="close" /></button>
            </template>
            <template v-else>
              <button class="btn-icon" title="Move up" :disabled="index === 0" :aria-label="`Move type ${type.name} up`" @click="moveType(index, -1)">↑</button>
              <button class="btn-icon" title="Move down" :disabled="index === types.length - 1" :aria-label="`Move type ${type.name} down`" @click="moveType(index, 1)">↓</button>
              <button class="btn-icon" title="Edit" :aria-label="`Edit type ${type.name}`" @click="editingType = { id: type.id, code: type.code, name: type.name }"><AppIcon name="edit" /></button>
              <button class="btn-icon" title="Delete" :aria-label="`Delete type ${type.name}`" @click="deleteType(type)"><AppIcon name="trash" /></button>
            </template>
          </template>
        </div>
      </div>
      <p v-if="editingType" class="hint">Changing a letter only affects containers you add from now on.</p>
      <div v-if="canWrite" class="manage-form">
        <input v-model="newType.code" class="code-input" maxlength="1" placeholder="T" aria-label="New type letter" />
        <input v-model="newType.name" placeholder="Name, for example Trays" aria-label="New type name" @keyup.enter="addType" />
        <button class="btn-primary" :disabled="!newType.code.trim() || !newType.name.trim()" @click="addType">Add type</button>
      </div>
    </section>
  </div>
</template>

<script setup>
import AppIcon from '../components/AppIcon.vue';
import { computed, inject, ref, watch, onMounted } from 'vue';
import { routeLocationKey } from 'vue-router';
import { containerTypesService, locationsService } from '../services/api.js';
import { useAuth } from '../composables/useAuth.js';
import { loadLocationPhotos, photoLinkFor } from '../composables/useLocationPhotos.js';
import { confirmAction, errorMessage, notifyError, notifyInfo } from '../composables/useNotifications.js';

const NEW_SHELF = 'new';
const { canWrite } = useAuth();
loadLocationPhotos();
const route = inject(routeLocationKey, null);

// A shelf id, NEW_SHELF, or '' while nothing is open
const selected = ref('');
const shelves = ref([]);
const boxes = ref([]);
const newShelf = ref({ shelf_code: '', location: '', notes: '' });
const newBoxName = ref('');
const types = ref([]);
const newBoxType = ref('');
const nextId = ref('');
const editingType = ref(null);
const newType = ref({ code: '', name: '' });
const editing = ref(null);
const moving = ref(null);
const movingAll = ref(null);
const relabel = ref(null);

const selectedShelf = computed(() => shelves.value.find((shelf) => shelf.id === selected.value));
const selectedBoxes = computed(() => boxes.value.filter((box) => box.shelf_id === selected.value));

const otherShelves = computed(() => shelves.value.filter((shelf) => shelf.id !== selected.value));

const select = (value) => {
  selected.value = value;
  moving.value = null;
  movingAll.value = null;
  relabel.value = null;
  editing.value = null;
  newBoxName.value = '';
};

const startEdit = (kind, row) => {
  moving.value = null;
  editing.value = kind === 'shelf'
    ? { kind, id: row.id, shelf_code: row.shelf_code, location: row.location || '', notes: row.notes || '' }
    : { kind, id: row.id, box_name: row.box_name || '', box_type: row.box_type || '', type_id: row.type_id || '', original_type_id: row.type_id || '', rename_id: false };
};

const typeChanged = (edit) => Boolean(edit.type_id) && edit.type_id !== edit.original_type_id;

// "Small screws - Type · 3 items"; the name is skipped when it only repeats the box number
const boxDetails = (box) => {
  const count = Number(box.item_count) || 0;
  const label = box.box_name && box.box_name !== box.storage_id ? box.box_name + (box.box_type ? ' - ' + box.box_type : '') : box.box_type || '';
  return [box.type_name, label, count === 1 ? '1 item' : `${count} items`].filter(Boolean).join(' · ');
};

const startMove = (box) => {
  editing.value = null;
  moving.value = { id: box.id, shelf_id: '' };
};

const confirmMove = async (box) => {
  const target = shelves.value.find((shelf) => shelf.id === moving.value?.shelf_id);
  if (!target) return;
  const confirmed = await confirmAction({
    title: `Move container "${box.storage_id}" to location ${target.shelf_code}?`,
    message: 'The container gets a new number in the new location. All its items move with it.',
    confirmLabel: 'Move',
    danger: false
  });
  if (!confirmed) return;
  try {
    const response = await locationsService.moveBox(box.id, target.id);
    moving.value = null;
    await loadBoxes();
    notifyInfo(`Container moved to ${response?.data?.storage_id || target.shelf_code}.`);
  } catch (error) {
    console.error('Error moving box:', error);
    notifyError(errorMessage(error, 'Could not move the box.'));
  }
};

const startMoveAll = () => {
  editing.value = null;
  moving.value = null;
  movingAll.value = { shelf_id: '' };
};

const confirmMoveAll = async () => {
  const source = selectedShelf.value;
  const target = shelves.value.find((shelf) => shelf.id === movingAll.value?.shelf_id);
  if (!source || !target) return;
  const count = selectedBoxes.value.length;
  const confirmed = await confirmAction({
    title: `Move all ${count} ${count === 1 ? 'container' : 'containers'} from ${source.shelf_code} to ${target.shelf_code}?`,
    message: `Each container gets the next free number on ${target.shelf_code}. Location ${source.shelf_code} stays, empty. All items move with their containers.`,
    confirmLabel: 'Move all',
    danger: false
  });
  if (!confirmed) return;
  try {
    const response = await locationsService.moveShelfBoxes(source.id, target.id);
    movingAll.value = null;
    await loadBoxes();
    relabel.value = { title: `Containers moved from ${source.shelf_code} to ${target.shelf_code}. Relabel them:`, rows: response?.data?.moved || [] };
  } catch (error) {
    console.error('Error moving boxes:', error);
    notifyError(errorMessage(error, 'Could not move the containers.'));
  }
};

const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// Prints in a separate window so only the list ends up on paper
const printRelabel = () => {
  if (!relabel.value) return;
  const rows = relabel.value.rows.map((row) => `<tr><td>${escapeHtml(row.old_storage_id)}</td><td>→</td><td><strong>${escapeHtml(row.new_storage_id)}</strong></td><td>${escapeHtml(row.box_name)}</td><td>${escapeHtml(row.item_count)}</td></tr>`).join('');
  const win = window.open('', '_blank');
  if (!win) {
    notifyError('The print window was blocked. Allow pop-ups for this site and try again.');
    return;
  }
  win.document.write(`<!DOCTYPE html><html><head><title>Container relabel list</title><style>
    body{font-family:sans-serif;margin:24px}table{border-collapse:collapse;width:100%}
    th,td{border:1px solid #888;padding:8px 12px;text-align:left;font-size:18px}th{background:#eee}</style></head>
    <body><h2>${escapeHtml(relabel.value.title)}</h2>
    <table><thead><tr><th>Old label</th><th></th><th>New label</th><th>Name</th><th>Items</th></tr></thead><tbody>${rows}</tbody></table></body></html>`);
  win.document.close();
  win.focus();
  win.print();
};

const saveEdit = async () => {
  const { kind, id, ...fields } = editing.value;
  try {
    if (kind === 'shelf') {
      const oldCode = selectedShelf.value?.shelf_code;
      const response = await locationsService.updateShelf(id, { ...fields, shelf_code: fields.shelf_code.trim() });
      await loadShelves();
      const changes = response?.data?.relabeled || [];
      if (changes.length) {
        relabel.value = { title: `Location ${oldCode} renamed to ${response.data.shelf_code}. Relabel these containers:`, rows: changes };
      }
    } else {
      await locationsService.updateBox(id, { box_name: fields.box_name, box_type: fields.box_type, type_id: fields.type_id, rename_id: fields.rename_id });
    }
    // Boxes also display their shelf's location
    await loadBoxes();
    editing.value = null;
  } catch (error) {
    console.error('Error saving location:', error);
    notifyError(errorMessage(error, `Could not save the ${kind}.`));
  }
};

const loadShelves = async () => {
  try {
    const response = await locationsService.getShelves();
    shelves.value = response.data || [];
  } catch (error) {
    console.error('Error loading shelves:', error);
  }
};

const loadBoxes = async () => {
  try {
    const response = await locationsService.getBoxes();
    boxes.value = response.data || [];
  } catch (error) {
    console.error('Error loading boxes:', error);
  }
};

const addShelf = async () => {
  if (!newShelf.value.shelf_code.trim() || !newShelf.value.location.trim()) return;
  try {
    const response = await locationsService.createShelf(
      newShelf.value.shelf_code,
      newShelf.value.location,
      newShelf.value.notes
    );
    newShelf.value = { shelf_code: '', location: '', notes: '' };
    await loadShelves();
    // Open the new shelf so boxes can be added right away
    if (response?.data?.id) select(response.data.id);
  } catch (error) {
    console.error('Error adding shelf:', error);
    notifyError(errorMessage(error, 'Could not add the location.'));
  }
};

const deleteShelf = async (shelf) => {
  if (boxes.value.some((box) => box.shelf_id === shelf.id)) {
    notifyInfo('Cannot delete a location that still has containers. Delete or move its containers first.');
    return;
  }
  const confirmed = await confirmAction({ title: `Delete location "${shelf.shelf_code}"?`, message: 'This cannot be undone.' });
  if (!confirmed) return;
  try {
    await locationsService.deleteShelf(shelf.id);
    select('');
    await loadShelves();
  } catch (error) {
    console.error('Error deleting shelf:', error);
    notifyError(errorMessage(error, 'Could not delete the location.'));
  }
};

// The server picks the number, so the preview always matches the ID the container will get
const nextBoxName = computed(() => nextId.value);

const refreshNextId = async () => {
  nextId.value = '';
  if (!selectedShelf.value || !newBoxType.value) return;
  try {
    const response = await locationsService.nextContainerId(selectedShelf.value.id, newBoxType.value);
    nextId.value = response?.data?.storage_id || '';
  } catch (error) {
    console.error('Error getting the next container ID:', error);
  }
};
watch([() => selected.value, newBoxType, boxes], refreshNextId);

const typeCountText = (type) => {
  const count = Number(type.container_count) || 0;
  return count === 1 ? '1 container' : `${count} containers`;
};

const loadTypes = async () => {
  try {
    const response = await containerTypesService.getAll();
    types.value = response.data || [];
    if (!types.value.some((type) => type.id === newBoxType.value)) newBoxType.value = types.value[0]?.id || '';
  } catch (error) {
    console.error('Error loading container types:', error);
  }
};

// A change of a type can change what containers show (name, count), so they are loaded again
const typesChanged = async () => {
  await Promise.all([loadTypes(), loadBoxes()]);
};

const addType = async () => {
  if (!newType.value.code.trim() || !newType.value.name.trim()) return;
  try {
    await containerTypesService.create({ code: newType.value.code.trim(), name: newType.value.name.trim() });
    newType.value = { code: '', name: '' };
    await typesChanged();
  } catch (error) {
    console.error('Error adding container type:', error);
    notifyError(errorMessage(error, 'Could not add the container type.'));
  }
};

const saveType = async () => {
  if (!editingType.value || !editingType.value.code.trim() || !editingType.value.name.trim()) return;
  try {
    await containerTypesService.update(editingType.value.id, { code: editingType.value.code.trim(), name: editingType.value.name.trim() });
    editingType.value = null;
    await typesChanged();
  } catch (error) {
    console.error('Error saving container type:', error);
    notifyError(errorMessage(error, 'Could not save the container type.'));
  }
};

const moveType = async (index, step) => {
  const ids = types.value.map((type) => type.id);
  [ids[index], ids[index + step]] = [ids[index + step], ids[index]];
  try {
    await containerTypesService.reorder(ids);
    await typesChanged();
  } catch (error) {
    console.error('Error ordering container types:', error);
    notifyError(errorMessage(error, 'Could not change the order.'));
  }
};

const deleteType = async (type) => {
  const confirmed = await confirmAction({ title: `Delete the type "${type.name}"?`, message: 'This cannot be undone.' });
  if (!confirmed) return;
  try {
    await containerTypesService.remove(type.id);
    await typesChanged();
  } catch (error) {
    console.error('Error deleting container type:', error);
    notifyError(errorMessage(error, 'Could not delete the container type.'));
  }
};

const addBox = async () => {
  if (!selectedShelf.value) return;
  try {
    await locationsService.createBox(selectedShelf.value.id, null, newBoxName.value || '', '', newBoxType.value || null);
    newBoxName.value = '';
    loadBoxes();
  } catch (error) {
    console.error('Error adding box:', error);
    notifyError(errorMessage(error, 'Could not add the box.'));
  }
};

const deleteBox = async (box) => {
  const name = box.storage_id || box.box_name || 'this container';
  const count = Number(box.item_count) || 0;
  const confirmed = await confirmAction({
    title: `Delete container "${name}"?`,
    message: count > 0 ? `This container still holds ${count} ${count === 1 ? 'item' : 'items'}. This cannot be undone.` : 'This cannot be undone.'
  });
  if (!confirmed) return;
  try {
    await locationsService.deleteBox(box.id);
    loadBoxes();
  } catch (error) {
    console.error('Error deleting box:', error);
    notifyError(errorMessage(error, 'Could not delete the box.'));
  }
};

onMounted(async () => {
  await loadShelves();
  loadBoxes();
  await loadTypes();
  // Opened from a location photo: #/locations?shelf=<id>
  const wanted = route?.query?.shelf;
  if (wanted && shelves.value.some((shelf) => shelf.id === wanted)) select(wanted);
});
</script>

<style scoped>
.photo-btn {
  display: inline-flex;
  align-items: center;
  gap: 0.35rem;
  min-height: 36px;
  padding: 0.25rem 0.7rem;
  color: var(--accent);
  border: 1px solid var(--accent);
  border-radius: var(--radius-sm);
  font-size: 0.85rem;
  text-decoration: none;
  white-space: nowrap;
}

.photo-btn:hover {
  background: var(--accent-soft);
}

.locations-manage-view {
  padding: 20px;
  max-width: 1200px;
  margin: 0 auto;
}

.locations-manage-view h1 {
  margin-bottom: 30px;
  font-size: 28px;
  color: var(--text);
}

.shelf-picker {
  display: flex;
  align-items: center;
  gap: 0.75rem;
  margin-bottom: 20px;
}

.shelf-picker label {
  font-weight: 600;
  color: var(--text);
}

.shelf-picker select {
  min-width: 260px;
  padding: 10px;
  border: 1px solid var(--border-strong);
  border-radius: 4px;
  font-size: 14px;
  background: var(--surface);
}

.manage-section {
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: 8px;
  padding: 20px;
  margin-bottom: 20px;
  box-shadow: var(--shadow);
}

.manage-section h2 {
  margin-bottom: 15px;
  font-size: 18px;
  color: var(--text);
  border-bottom: 2px solid var(--surface-2);
  padding-bottom: 10px;
}

.types-section .item-content { flex-direction: row; align-items: center; gap: 8px; }
.types-section .item-content small { margin-top: 0; }
.type-code {
  display: inline-grid;
  place-items: center;
  width: 28px;
  height: 28px;
  border-radius: var(--radius-sm);
  background: var(--accent-soft);
  color: var(--accent);
  font-weight: 700;
}
.manage-form .code-input, .types-section .edit-row .code-input { flex: 0 0 56px; min-width: 56px; width: 56px; text-align: center; text-transform: uppercase; }
.manage-item .edit-row { flex-wrap: wrap; }
.edit-row .type-change input { flex: none; padding: 0; }
.type-change { display: flex; flex-direction: column; gap: 4px; flex-basis: 100%; font-size: 0.9rem; }
.type-change label { display: flex; align-items: center; gap: 6px; }
.type-change .warning { background: var(--warning-soft); color: var(--warning); border-radius: var(--radius-sm); padding: 8px 10px; margin: 4px 0 0; }

.manage-form {
  display: flex;
  gap: 10px;
  margin-bottom: 20px;
  flex-wrap: wrap;
  align-items: flex-end;
}

.manage-form input,
.manage-form select {
  flex: 1;
  min-width: 150px;
  padding: 10px;
  border: 1px solid var(--border-strong);
  border-radius: 4px;
  font-size: 14px;
}

.manage-form input:focus,
.manage-form select:focus {
  outline: none;
  border-color: var(--accent);
  box-shadow: 0 0 0 2px rgba(52, 152, 219, 0.1);
}

.btn-primary {
  background: var(--accent-solid);
  color: white;
  padding: 10px 20px;
  border: none;
  border-radius: 4px;
  cursor: pointer;
  font-size: 14px;
  font-weight: 500;
  transition: background 0.2s;
}

.btn-primary:hover:not(:disabled) {
  background: var(--accent-solid-hover);
}

.btn-primary:disabled {
  background: var(--text-muted);
  cursor: not-allowed;
  opacity: 0.6;
}

.hint {
  color: var(--text-muted);
  font-size: 12px;
  margin-bottom: 15px;
}

.hint code {
  background: var(--surface-2);
  padding: 2px 6px;
  border-radius: 3px;
  font-weight: 600;
  color: var(--text);
}

.manage-section h3 {
  margin: 20px 0 15px;
  font-size: 16px;
  color: var(--text);
}

.manage-list {
  margin-top: 15px;
}

.empty-state {
  padding: 20px;
  text-align: center;
  color: var(--text-muted);
  font-style: italic;
}

.manage-item {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 12px;
  border: 1px solid var(--surface-2);
  border-radius: 4px;
  margin-bottom: 8px;
  background: var(--surface-2);
  transition: background 0.2s;
}

.manage-item:hover {
  background: var(--surface-2);
}

.item-content {
  display: flex;
  flex-direction: column;
  flex: 1;
}

.item-content strong {
  color: var(--text);
  font-size: 16px;
}

.item-content small {
  color: var(--text-muted);
  font-size: 12px;
  margin-top: 4px;
}

.edit-row {
  flex-direction: row;
  align-items: center;
  gap: 8px;
}

.edit-row select {
  flex: 1;
  padding: 6px;
}

.edit-row input {
  flex: 1;
  padding: 6px;
  border: 1px solid var(--border-strong);
  border-radius: 4px;
}

.relabel-panel {
  margin: 15px 0;
  padding: 12px;
  border: 1px solid var(--border-strong);
  border-radius: 4px;
  overflow-x: auto;
}

.relabel-panel table {
  border-collapse: collapse;
  width: 100%;
  margin-bottom: 12px;
}

.relabel-panel th,
.relabel-panel td {
  text-align: left;
  padding: 6px 10px;
  border-bottom: 1px solid var(--border);
  color: var(--text);
}

.btn-secondary {
  background: var(--text-muted);
}

.btn-danger {
  background: var(--danger-solid);
  color: white;
  padding: 6px 12px;
  border: none;
  border-radius: 4px;
  cursor: pointer;
  font-size: 12px;
  transition: background 0.2s;
}

.btn-danger:hover {
  background: var(--danger);
}

.btn-small {
  padding: 6px 12px;
  font-size: 12px;
}

@media (max-width: 768px) {
  .locations-manage-view {
    padding: 0;
  }

  .locations-manage-view h1 {
    font-size: 22px;
    margin-bottom: 16px;
  }

  .shelf-picker {
    flex-direction: column;
    align-items: stretch;
    gap: 0.25rem;
  }

  .shelf-picker select,
  .manage-form input,
  .manage-form button {
    min-height: 44px;
    min-width: 0;
    width: 100%;
  }

  .manage-section {
    padding: 14px;
  }

  /* Names on the first line, the buttons wrap underneath instead of squeezing the name */
  .manage-item {
    flex-wrap: wrap;
    justify-content: flex-end;
    gap: 0.25rem;
  }

  .item-content {
    flex: 1 1 100%;
  }

  .edit-row {
    flex-wrap: wrap;
  }

  .edit-row select,
  .edit-row input {
    flex: 1 1 100%;
    min-height: 44px;
  }

  .manage-item .btn-icon {
    min-width: 44px;
    min-height: 44px;
    font-size: 1.15rem;
  }
}
</style>
