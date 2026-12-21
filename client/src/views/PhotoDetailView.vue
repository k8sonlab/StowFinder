<template>
  <div class="photo-view">
    <p v-if="loading" class="status">Loading…</p>
    <p v-else-if="!photo" class="status">This photo does not exist. <router-link :to="{ name: 'photos' }">Back to all photos</router-link></p>

    <template v-else>
      <div class="bar">
        <router-link :to="{ name: 'photos' }" class="back">← All photos</router-link>
        <h1>{{ photo.caption || 'Untitled photo' }}</h1>
        <div class="bar-actions">
          <template v-if="editing">
            <button type="button" class="primary" :disabled="!dirty || saving" @click="save">{{ saving ? 'Saving…' : 'Save squares' }}</button>
            <button type="button" @click="stopEditing">{{ dirty ? 'Cancel' : 'Done' }}</button>
          </template>
          <button v-else-if="canWrite" type="button" class="primary" @click="startEditing">
            <AppIcon name="edit" /> Edit squares
          </button>
        </div>
      </div>

      <div class="layout" :class="{ editing }">
        <div class="picture">
          <HotspotCanvas
            :src="photosService.imageUrl(photo.id, photo.version)"
            :alt="photo.caption || 'Location photo'"
            :hotspots="spots"
            :editable="editing"
            :selected-key="selectedKey"
            :spotlight-key="editing ? '' : spotlightKey"
            @create="onCreate"
            @update="onUpdate"
            @select="selectedKey = $event"
          />
          <p v-if="spotlight && !editing" class="spotlight-note">
            <AppIcon name="pin" /> {{ hotspotTitle(spotlight) }}
            <router-link :to="{ name: 'photo', params: { id: photo.id } }">Show all</router-link>
          </p>
          <p v-if="editing" class="hint">Drag on the photo to draw a square. Drag a square to move it; drag its round corner to resize.</p>
          <p v-else-if="!spots.length" class="hint">No squares yet. Choose “Edit squares” to add some.</p>
        </div>

        <aside v-if="editing" class="panel" aria-label="Square settings">
          <template v-if="selected">
            <h2>Square</h2>
            <label>
              <span>Links to</span>
              <select :value="selected.target_type" @change="setType($event.target.value)">
                <option value="shelf">Location</option>
                <option value="box">Container</option>
                <option value="none">Label only</option>
              </select>
            </label>

            <label v-if="selected.target_type !== 'none'">
              <span>{{ TYPE_NAMES[selected.target_type] }}</span>
              <select v-model="selected.target_id">
                <option value="" disabled>Choose…</option>
                <option v-for="option in optionsFor(selected.target_type)" :key="option.id" :value="option.id">{{ option.name }}</option>
              </select>
            </label>

            <label>
              <span>Label <small>(optional)</small></span>
              <input v-model="selected.label" type="text" maxlength="100" placeholder="Shown on the square" />
            </label>

            <p v-if="selected.broken" class="warn">What this square linked to no longer exists. Choose a new target or delete the square.</p>
            <button v-if="canWrite" type="button" class="danger" @click="removeSelected"><AppIcon name="trash" /> Delete square</button>
          </template>
          <p v-else class="panel-empty">Select a square to choose what it links to, or draw a new one.</p>

          <hr />
          <label>
            <span>Photo name</span>
            <input v-model="captionDraft" type="text" maxlength="255" @change="saveCaption" />
          </label>
          <label class="replace">
            <span>Replace the picture <small>(squares stay where they are)</small></span>
            <input type="file" accept="image/*" @change="replacePicture" />
          </label>
        </aside>
      </div>

      <section v-if="!editing && spots.length" class="links" aria-label="Squares on this photo">
        <h2>On this photo</h2>
        <ul>
          <li v-for="spot in spots" :key="spot.key">
            <router-link v-if="linkFor(spot)" :to="linkFor(spot)">{{ hotspotTitle(spot) }}</router-link>
            <span v-else :class="{ broken: spot.broken }">{{ hotspotTitle(spot) }}</span>
          </li>
        </ul>
      </section>
    </template>
  </div>
</template>

<script setup>
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { onBeforeRouteLeave, useRoute, useRouter } from 'vue-router';
import AppIcon from '../components/AppIcon.vue';
import HotspotCanvas from '../components/HotspotCanvas.vue';
import { locationsService, photosService } from '../services/api.js';
import { useAuth } from '../composables/useAuth.js';
import { hotspotLink, hotspotTitle } from '../utils/hotspots.js';
import { resizeImage } from '../utils/imageResize.js';
import { confirmAction, errorMessage, notifyError, notifyInfo } from '../composables/useNotifications.js';

const props = defineProps({ id: { type: String, required: true } });
const route = useRoute();
const router = useRouter();
const { canWrite } = useAuth();

const TYPE_NAMES = { shelf: 'Location', box: 'Container', photo: 'Photo' };

const photo = ref(null);
const loading = ref(true);
const spots = ref([]);
const snapshot = ref('[]');
const selectedKey = ref('');
const saving = ref(false);
const captionDraft = ref('');
const shelves = ref([]);
const boxes = ref([]);
const photos = ref([]);
const editing = computed(() => route.query.edit === '1');
// #/photos/<id>?spot=<square id> lights up one square ("show on photo")
const spotlightKey = computed(() => String(route.query.spot || ''));
const spotlight = computed(() => spots.value.find((spot) => spot.key === spotlightKey.value) || null);

let counter = 0;
const withKey = (spot) => ({ ...spot, key: spot.id || `new-${++counter}` });
// What the server stores: no keys, names or flags
const plain = (list) => list.map(({ x, y, w, h, target_type, target_id, label }) => ({
  x, y, w, h, target_type, target_id: target_type === 'none' ? null : target_id || null, label: (label || '').trim()
}));

const dirty = computed(() => JSON.stringify(plain(spots.value)) !== snapshot.value);
const selected = computed(() => spots.value.find((spot) => spot.key === selectedKey.value) || null);
const linkFor = (spot) => hotspotLink(spot);

const optionsFor = (type) => {
  if (type === 'shelf') return shelves.value.map((s) => ({ id: s.id, name: s.location ? `${s.shelf_code} · ${s.location}` : s.shelf_code }));
  if (type === 'box') return boxes.value.map((b) => ({ id: b.id, name: b.box_name && b.box_name !== b.storage_id ? `${b.storage_id} · ${b.box_name}` : b.storage_id }));
  return photos.value.filter((p) => p.id !== props.id).map((p) => ({ id: p.id, name: p.caption || 'Untitled photo' }));
};

const applyServer = (data) => {
  photo.value = data;
  captionDraft.value = data.caption || '';
  spots.value = (data.hotspots || []).map(withKey);
  snapshot.value = JSON.stringify(plain(spots.value));
  selectedKey.value = '';
};

const load = async () => {
  loading.value = true;
  try {
    applyServer((await photosService.getById(props.id)).data);
  } catch (failure) {
    photo.value = null;
    if (failure?.response?.status !== 404) notifyError(errorMessage(failure, 'Could not load the photo.'));
  } finally {
    loading.value = false;
  }
};

const loadTargets = async () => {
  try {
    const [s, b, p] = await Promise.all([locationsService.getShelves(), locationsService.getBoxes(), photosService.getAll()]);
    shelves.value = (s.data || []).slice().sort((a, c) => a.shelf_code.localeCompare(c.shelf_code, undefined, { numeric: true }));
    boxes.value = (b.data || []).slice().sort((a, c) => a.storage_id.localeCompare(c.storage_id, undefined, { numeric: true }));
    photos.value = p.data || [];
  } catch (failure) {
    notifyError(errorMessage(failure, 'Could not load locations and containers.'));
  }
};

const setEditing = (on) => router.replace({ query: on ? { ...route.query, edit: '1' } : {} });
const startEditing = () => { loadTargets(); setEditing(true); };

const stopEditing = async () => {
  if (dirty.value && !(await confirmAction({ title: 'Discard changes?', message: 'The squares you changed have not been saved.' }))) return;
  applyServer({ ...photo.value, hotspots: await currentServerSpots() });
  setEditing(false);
};
const currentServerSpots = async () => (await photosService.getById(props.id)).data.hotspots;

// A new square starts on the next shelf that has no square yet, so a row of Kallax units goes quickly
const onCreate = (rect) => {
  const used = new Set(spots.value.filter((s) => s.target_type === 'shelf').map((s) => s.target_id));
  const next = shelves.value.find((shelf) => !used.has(shelf.id));
  const spot = withKey({ ...rect, target_type: next ? 'shelf' : 'none', target_id: next ? next.id : null, label: '' });
  spots.value.push(spot);
  selectedKey.value = spot.key;
};

const onUpdate = (key, rect) => {
  const spot = spots.value.find((s) => s.key === key);
  if (spot) Object.assign(spot, rect);
};

const setType = (type) => {
  const spot = selected.value;
  if (!spot) return;
  spot.target_type = type;
  spot.target_id = null;
  spot.broken = false;
};

const removeSelected = () => {
  spots.value = spots.value.filter((s) => s.key !== selectedKey.value);
  selectedKey.value = '';
};

// Names shown on the squares follow the choice made in the panel
watch(() => spots.value.map((s) => [s.target_type, s.target_id]), () => {
  for (const spot of spots.value) {
    if (spot.target_type === 'none') { spot.target_name = null; continue; }
    const option = optionsFor(spot.target_type).find((o) => o.id === spot.target_id);
    if (option) {
      spot.broken = false;
      spot.target_name = spot.target_type === 'photo' ? option.name : option.name.split(' · ')[0];
      spot.box_storage_id = spot.target_type === 'box' ? spot.target_name : null;
    }
  }
}, { deep: true });

const save = async () => {
  const unlinked = spots.value.find((s) => s.target_type !== 'none' && !s.target_id);
  if (unlinked) {
    selectedKey.value = unlinked.key;
    notifyError('Choose what each square links to, or set it to “Label only”.');
    return;
  }
  saving.value = true;
  try {
    const { data } = await photosService.saveHotspots(props.id, plain(spots.value));
    applyServer({ ...photo.value, hotspots: data });
    notifyInfo('Squares saved.');
  } catch (failure) {
    notifyError(errorMessage(failure, 'Could not save the squares.'));
  } finally {
    saving.value = false;
  }
};

const saveCaption = async () => {
  try {
    const { data } = await photosService.updateCaption(props.id, captionDraft.value.trim());
    photo.value = { ...photo.value, caption: data.caption };
  } catch (failure) {
    notifyError(errorMessage(failure, 'Could not rename the photo.'));
  }
};

const replacePicture = async (event) => {
  const file = event.target.files[0];
  event.target.value = '';
  if (!file) return;
  try {
    const { data } = await photosService.replaceImage(props.id, await resizeImage(file));
    photo.value = { ...photo.value, version: data.version };
    notifyInfo('Picture replaced. Check that the squares still line up.');
  } catch (failure) {
    notifyError(errorMessage(failure, 'Could not replace the picture.'));
  }
};

// Leaving with unsaved squares asks first
onBeforeRouteLeave(async () => {
  if (!editing.value || !dirty.value) return true;
  return confirmAction({ title: 'Discard changes?', message: 'The squares you changed have not been saved.' });
});
const warnClose = (event) => { if (dirty.value) { event.preventDefault(); event.returnValue = ''; } };

onMounted(() => {
  load();
  if (editing.value) loadTargets();
  window.addEventListener('beforeunload', warnClose);
});
onBeforeUnmount(() => window.removeEventListener('beforeunload', warnClose));
watch(() => props.id, () => { load(); });
watch(editing, (on) => { if (on && !shelves.value.length) loadTargets(); });
</script>

<style scoped>
.photo-view { padding: 20px; max-width: 1200px; margin: 0 auto; }
.status { color: var(--text-muted); }
.bar { display: flex; flex-wrap: wrap; align-items: center; gap: 0.5rem 1rem; margin-bottom: 1rem; }
.bar h1 { flex: 1 1 12rem; margin: 0; font-size: 1.5rem; color: var(--text); }
.back { color: var(--accent); text-decoration: none; }
.bar-actions { display: flex; gap: 0.5rem; }
.bar-actions button { min-height: 40px; padding: 0.4rem 0.9rem; display: inline-flex; align-items: center; gap: 0.35rem; }
.primary { color: #fff; background: var(--accent-solid); border: none; border-radius: var(--radius-sm); font: inherit; font-weight: 600; cursor: pointer; }
.primary:hover:not(:disabled) { background: var(--accent-solid-hover); }
.primary:disabled { opacity: 0.5; cursor: not-allowed; }

.layout { display: grid; gap: 1rem; grid-template-columns: minmax(0, 1fr); align-items: start; }
.layout.editing { grid-template-columns: minmax(0, 1fr) 300px; }
.spotlight-note { display: flex; align-items: center; gap: 0.4rem; margin-top: 0.6rem; padding: 0.5rem 0.75rem; background: var(--accent-soft); color: var(--text); border-radius: var(--radius-sm); }
.spotlight-note a { margin-left: auto; color: var(--accent); }
.hint { margin-top: 0.6rem; font-size: 0.85rem; color: var(--text-muted); }

.panel { display: flex; flex-direction: column; gap: 0.8rem; padding: 1rem; background: var(--surface); border: 1px solid var(--border); border-radius: var(--radius); box-shadow: var(--shadow); }
.panel h2 { margin: 0; font-size: 1.05rem; }
.panel label { display: flex; flex-direction: column; gap: 0.25rem; font-size: 0.85rem; color: var(--text-muted); }
.panel input[type='text'], .panel select { min-height: 40px; padding: 0.4rem 0.5rem; border: 1px solid var(--border-strong); border-radius: var(--radius-sm); font-size: 1rem; }
.panel hr { border: none; border-top: 1px solid var(--border); width: 100%; }
.panel-empty { color: var(--text-muted); font-size: 0.9rem; }
.warn { color: var(--danger); font-size: 0.85rem; }
.danger { display: inline-flex; align-items: center; justify-content: center; gap: 0.35rem; min-height: 40px; color: var(--danger); background: var(--danger-soft); border: 1px solid transparent; border-radius: var(--radius-sm); font: inherit; cursor: pointer; }

.links { margin-top: 1.25rem; }
.links h2 { font-size: 1rem; margin-bottom: 0.4rem; }
.links ul { list-style: none; padding: 0; margin: 0; display: flex; flex-wrap: wrap; gap: 0.5rem; }
.links li > a, .links li > span { display: inline-block; padding: 0.4rem 0.75rem; background: var(--surface); border: 1px solid var(--border); border-radius: 999px; color: var(--text); text-decoration: none; }
.links li > a { color: var(--accent); }
.links .broken { color: var(--danger); border-style: dashed; }

@media (max-width: 800px) {
  .layout.editing { grid-template-columns: minmax(0, 1fr); }
  .photo-view { padding: 12px; }
}
</style>
