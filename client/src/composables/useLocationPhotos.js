import { ref } from 'vue';
import { photosService } from '../services/api.js';

// Which shelves and boxes appear on a photo. Loaded once and shared by every page that shows a "photo" link.
const squares = ref(new Map());
let loading = null;

export function loadLocationPhotos({ force = false } = {}) {
  if (!loading || force) {
    // The photo links are a convenience: if they cannot be loaded, the pages simply show no links
    loading = Promise.resolve()
      .then(() => photosService.getLocator())
      .then(({ data }) => { squares.value = new Map((data || []).map((entry) => [entry.code, entry])); })
      .catch(() => { squares.value = new Map(); });
  }
  return loading;
}

// "S02-B01" uses its own square if it has one, otherwise the square of shelf "S02"
export function photoLinkFor(code) {
  if (!code) return null;
  const entry = squares.value.get(code) || squares.value.get(String(code).split('-')[0]);
  return entry ? { name: 'photo', params: { id: entry.photo_id }, query: { spot: entry.hotspot_id } } : null;
}
