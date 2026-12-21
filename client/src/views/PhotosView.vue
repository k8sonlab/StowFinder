<template>
  <div class="photos-view">
    <h1>Location photos</h1>
    <p class="intro">Upload a photo of a wall or shelf unit, then draw a square on it for each location or container. Tap a square later to jump straight to what is stored there.</p>

    <form v-if="canWrite" class="upload" @submit.prevent="upload">
      <label class="file-pick">
        <span>Photo</span>
        <input ref="fileInput" type="file" accept="image/jpeg,image/png,image/webp,image/*" @change="chosen = $event.target.files[0] || null" />
      </label>
      <label class="caption">
        <span>Name</span>
        <input v-model="caption" type="text" maxlength="255" placeholder="e.g. Kallax wall" />
      </label>
      <button type="submit" class="primary" :disabled="!chosen || busy">{{ busy ? 'Uploading…' : 'Upload and add squares' }}</button>
    </form>

    <p v-if="loading" class="status">Loading…</p>
    <p v-else-if="!photos.length" class="status">No photos yet. Upload one above to get started.</p>

    <ul v-else class="cards">
      <li v-for="photo in photos" :key="photo.id" class="card">
        <router-link :to="{ name: 'photo', params: { id: photo.id } }" class="thumb">
          <img :src="photosService.imageUrl(photo.id, photo.version)" :alt="photo.caption || 'Location photo'" loading="lazy" />
        </router-link>
        <div class="card-body">
          <router-link :to="{ name: 'photo', params: { id: photo.id } }" class="name">{{ photo.caption || 'Untitled photo' }}</router-link>
          <small>{{ photo.hotspot_count }} {{ photo.hotspot_count === 1 ? 'square' : 'squares' }}</small>
        </div>
        <button v-if="canWrite" type="button" class="btn-icon" :title="`Delete ${photo.caption || 'photo'}`" :aria-label="`Delete ${photo.caption || 'photo'}`" @click="remove(photo)">
          <AppIcon name="trash" />
        </button>
      </li>
    </ul>
  </div>
</template>

<script setup>
import { onMounted, ref } from 'vue';
import { useRouter } from 'vue-router';
import AppIcon from '../components/AppIcon.vue';
import { photosService } from '../services/api.js';
import { useAuth } from '../composables/useAuth.js';
import { resizeImage } from '../utils/imageResize.js';
import { confirmAction, errorMessage, notifyError } from '../composables/useNotifications.js';

const router = useRouter();
const { canWrite } = useAuth();
const photos = ref([]);
const loading = ref(true);
const chosen = ref(null);
const caption = ref('');
const busy = ref(false);
const fileInput = ref(null);

const load = async () => {
  try {
    photos.value = (await photosService.getAll()).data || [];
  } catch (failure) {
    notifyError(errorMessage(failure, 'Could not load the photos.'));
  } finally {
    loading.value = false;
  }
};

const upload = async () => {
  if (!chosen.value) return;
  busy.value = true;
  try {
    const blob = await resizeImage(chosen.value);
    const { data } = await photosService.upload(blob, caption.value.trim());
    // Straight into the editor: drawing the squares is the next thing to do
    router.push({ name: 'photo', params: { id: data.id }, query: { edit: '1' } });
  } catch (failure) {
    notifyError(errorMessage(failure, 'Could not upload the photo.'));
  } finally {
    busy.value = false;
  }
};

const remove = async (photo) => {
  const name = photo.caption || 'this photo';
  const confirmed = await confirmAction({
    title: `Delete "${name}"?`,
    message: photo.hotspot_count ? `Its ${photo.hotspot_count} squares are deleted too. Locations and containers are not affected.` : 'This cannot be undone.'
  });
  if (!confirmed) return;
  try {
    await photosService.delete(photo.id);
    await load();
  } catch (failure) {
    notifyError(errorMessage(failure, 'Could not delete the photo.'));
  }
};

onMounted(load);
</script>

<style scoped>
.photos-view { padding: 20px; max-width: 1100px; margin: 0 auto; }
h1 { margin-bottom: 0.5rem; font-size: 28px; color: var(--text); }
.intro, .status { color: var(--text-muted); margin-bottom: 1.25rem; }

.upload {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-end;
  gap: 0.75rem;
  padding: 1rem;
  margin-bottom: 1.5rem;
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: var(--radius);
}
.upload label { display: flex; flex-direction: column; gap: 0.25rem; font-size: 0.85rem; color: var(--text-muted); }
.caption { flex: 1 1 14rem; }
.caption input { padding: 0.5rem; border: 1px solid var(--border-strong); border-radius: var(--radius-sm); }
.primary {
  min-height: 40px; padding: 0.5rem 1rem; font: inherit; font-weight: 600; cursor: pointer;
  color: #fff; background: var(--accent-solid); border: none; border-radius: var(--radius-sm);
}
.primary:hover:not(:disabled) { background: var(--accent-solid-hover); }
.primary:disabled { opacity: 0.5; cursor: not-allowed; }

.cards { list-style: none; padding: 0; margin: 0; display: grid; grid-template-columns: repeat(auto-fill, minmax(240px, 1fr)); gap: 1rem; }
.card { position: relative; display: flex; flex-direction: column; background: var(--surface); border: 1px solid var(--border); border-radius: var(--radius); box-shadow: var(--shadow); overflow: hidden; }
.thumb { display: block; aspect-ratio: 4 / 3; background: var(--surface-2); }
.thumb img { width: 100%; height: 100%; object-fit: cover; display: block; }
.card-body { display: flex; flex-direction: column; padding: 0.6rem 3rem 0.7rem 0.8rem; }
.name { font-weight: 600; color: var(--text); text-decoration: none; }
.name:hover { color: var(--accent); }
.card small { color: var(--text-muted); }
.card .btn-icon { position: absolute; right: 0.3rem; bottom: 0.3rem; }
</style>
