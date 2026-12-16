// Geometry for squares drawn on a photo. Every position is a fraction (0-1) of the photo's width and height.
export const MIN_SIZE = 0.02;

const clamp = (value, min, max) => Math.min(Math.max(value, min), max);

// Rectangle between two points (a drag), kept inside the photo
export function rectFromPoints(a, b) {
  const x1 = clamp(Math.min(a.x, b.x), 0, 1);
  const y1 = clamp(Math.min(a.y, b.y), 0, 1);
  const x2 = clamp(Math.max(a.x, b.x), 0, 1);
  const y2 = clamp(Math.max(a.y, b.y), 0, 1);
  return { x: x1, y: y1, w: x2 - x1, h: y2 - y1 };
}

export const isBigEnough = (rect) => rect.w >= MIN_SIZE && rect.h >= MIN_SIZE;

// Moves a square by (dx, dy) without letting it leave the photo
export function moveRect(rect, dx, dy) {
  return {
    ...rect,
    x: clamp(rect.x + dx, 0, 1 - rect.w),
    y: clamp(rect.y + dy, 0, 1 - rect.h)
  };
}

// Drags the bottom-right corner; the top-left corner stays put
export function resizeRect(rect, dx, dy) {
  return {
    ...rect,
    w: clamp(rect.w + dx, MIN_SIZE, 1 - rect.x),
    h: clamp(rect.h + dy, MIN_SIZE, 1 - rect.y)
  };
}

// Where a link goes when a square is clicked (null for plain labels and broken links)
export function hotspotLink(hotspot) {
  if (hotspot.broken || !hotspot.target_id) return null;
  if (hotspot.target_type === 'shelf') return { name: 'locations', query: { shelf: hotspot.target_id } };
  if (hotspot.target_type === 'photo') return { name: 'photo', params: { id: hotspot.target_id } };
  if (hotspot.target_type === 'box' && hotspot.target_name) {
    const [shelf, ...rest] = hotspot.target_name.split('-');
    return { name: 'items', query: { shelf, box: rest.join('-') } };
  }
  return null;
}

export function hotspotTitle(hotspot) {
  const targets = { shelf: 'Shelf', box: 'Box', photo: 'Photo' };
  if (hotspot.broken) return `${hotspot.label || 'Square'} (link no longer exists)`;
  if (hotspot.target_type === 'none') return hotspot.label || 'Unlinked square';
  const target = `${targets[hotspot.target_type]} ${hotspot.target_name}`;
  return hotspot.label ? `${hotspot.label} · ${target}` : target;
}
