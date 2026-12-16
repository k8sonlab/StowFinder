<template>
  <div ref="stage" class="stage" :class="{ editing: editable }" @pointerdown="onStagePointerDown">
    <img :src="src" :alt="alt" draggable="false" class="photo" @load="$emit('loaded')" />

    <template v-for="spot in hotspots" :key="spot.key">
      <component
        :is="linkFor(spot) && !editable ? 'router-link' : 'div'"
        v-bind="linkFor(spot) && !editable ? { to: linkFor(spot) } : {}"
        class="spot"
        :class="[`type-${spot.target_type}`, { broken: spot.broken, selected: spot.key === selectedKey, spotlight: !!spotlightKey && spot.key === spotlightKey, linked: !!linkFor(spot) }]"
        :style="boxStyle(spot)"
        :title="hotspotTitle(spot)"
        :aria-label="hotspotTitle(spot)"
        @pointerdown="(event) => onSpotPointerDown(event, spot)"
      >
        <span v-if="caption(spot)" class="spot-label">{{ caption(spot) }}</span>
        <span v-if="editable && spot.key === selectedKey" class="handle" @pointerdown.stop="(event) => onHandlePointerDown(event, spot)"></span>
      </component>
    </template>

    <div v-if="draft" class="spot draft" :style="boxStyle(draft)"></div>
  </div>
</template>

<script setup>
import { ref } from 'vue';
import { hotspotLink, hotspotTitle, isBigEnough, moveRect, rectFromPoints, resizeRect } from '../utils/hotspots.js';

const props = defineProps({
  src: { type: String, required: true },
  alt: { type: String, default: '' },
  hotspots: { type: Array, default: () => [] },
  editable: { type: Boolean, default: false },
  selectedKey: { type: String, default: '' },
  // "Show on photo": this square is lit up and the rest of the photo is dimmed
  spotlightKey: { type: String, default: '' }
});
const emit = defineEmits(['create', 'update', 'select', 'loaded']);

const stage = ref(null);
const draft = ref(null);

const pct = (value) => `${(value * 100).toFixed(3)}%`;
const boxStyle = (rect) => ({ left: pct(rect.x), top: pct(rect.y), width: pct(rect.w), height: pct(rect.h) });
const linkFor = (spot) => hotspotLink(spot);
// Short text printed on the square itself: the label, or the name of what it links to
const caption = (spot) => spot.label || (spot.target_type === 'none' ? '' : spot.target_name || '');

function pointOf(event) {
  const box = stage.value.getBoundingClientRect();
  return { x: (event.clientX - box.left) / box.width, y: (event.clientY - box.top) / box.height, width: box.width, height: box.height };
}

function track(event, onMove, onEnd) {
  stage.value.setPointerCapture?.(event.pointerId);
  const move = (e) => onMove(e);
  const end = (e) => {
    stage.value.removeEventListener('pointermove', move);
    stage.value.removeEventListener('pointerup', end);
    stage.value.removeEventListener('pointercancel', end);
    stage.value.releasePointerCapture?.(event.pointerId);
    onEnd(e);
  };
  stage.value.addEventListener('pointermove', move);
  stage.value.addEventListener('pointerup', end);
  stage.value.addEventListener('pointercancel', end);
}

function onStagePointerDown(event) {
  if (!props.editable || event.target.closest('.spot')) return;
  event.preventDefault();
  const start = pointOf(event);
  emit('select', '');
  track(event, (e) => {
    draft.value = rectFromPoints(start, pointOf(e));
  }, () => {
    const rect = draft.value;
    draft.value = null;
    if (rect && isBigEnough(rect)) emit('create', rect);
  });
}

function onSpotPointerDown(event, spot) {
  if (!props.editable) return;
  event.preventDefault();
  event.stopPropagation();
  emit('select', spot.key);
  const start = pointOf(event);
  const origin = { x: spot.x, y: spot.y, w: spot.w, h: spot.h };
  track(event, (e) => {
    const now = pointOf(e);
    emit('update', spot.key, moveRect(origin, now.x - start.x, now.y - start.y));
  }, () => {});
}

function onHandlePointerDown(event, spot) {
  event.preventDefault();
  const start = pointOf(event);
  const origin = { x: spot.x, y: spot.y, w: spot.w, h: spot.h };
  track(event, (e) => {
    const now = pointOf(e);
    emit('update', spot.key, resizeRect(origin, now.x - start.x, now.y - start.y));
  }, () => {});
}
</script>

<style scoped>
.stage {
  position: relative;
  display: block;
  width: 100%;
  line-height: 0;
  border-radius: var(--radius);
  overflow: hidden;
  background: var(--surface-2);
  user-select: none;
  -webkit-user-select: none;
}

.stage.editing {
  touch-action: none;
  cursor: crosshair;
}

.photo {
  display: block;
  width: 100%;
  height: auto;
  pointer-events: none;
}

.spot {
  position: absolute;
  box-sizing: border-box;
  display: flex;
  align-items: flex-start;
  border: 2px solid var(--accent-solid);
  background: color-mix(in srgb, var(--accent-solid) 18%, transparent);
  border-radius: 4px;
  text-decoration: none;
  line-height: 1.2;
  touch-action: none;
}

.spot.type-shelf { border-color: #f59e0b; background: color-mix(in srgb, #f59e0b 20%, transparent); }
.spot.type-photo { border-color: #9333ea; background: color-mix(in srgb, #9333ea 20%, transparent); }
.spot.type-none { border-color: #94a3b8; background: color-mix(in srgb, #94a3b8 22%, transparent); }
.spot.broken { border-style: dashed; border-color: var(--danger); background: color-mix(in srgb, var(--danger) 15%, transparent); }

.spot.linked { cursor: pointer; }
.stage:not(.editing) .spot.linked:hover,
.stage:not(.editing) .spot.linked:focus-visible { background: color-mix(in srgb, var(--accent-solid) 38%, transparent); outline: 2px solid #fff; }

.editing .spot { cursor: move; }
.spot.selected { box-shadow: 0 0 0 2px #fff, 0 0 0 4px var(--accent-solid); z-index: 2; }
.stage .spot.spotlight,
.stage:not(.editing) .spot.linked.spotlight:hover {
  z-index: 3;
  border-color: #fff;
  background: color-mix(in srgb, var(--amber, #f59e0b) 30%, transparent);
  box-shadow: 0 0 0 3px var(--accent-solid), 0 0 0 9999px rgba(15, 23, 42, 0.6);
  animation: pulse 1.4s ease-in-out infinite;
}

@keyframes pulse {
  50% { box-shadow: 0 0 0 6px var(--accent-solid), 0 0 0 9999px rgba(15, 23, 42, 0.6); }
}

@media (prefers-reduced-motion: reduce) {
  .spot.spotlight { animation: none; }
}

.spot.draft { border-style: dashed; pointer-events: none; }

.spot-label {
  max-width: 100%;
  padding: 1px 5px;
  font-size: 0.75rem;
  font-weight: 600;
  color: #fff;
  background: rgba(15, 23, 42, 0.78);
  border-radius: 3px 0 4px 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.handle {
  position: absolute;
  right: -10px;
  bottom: -10px;
  width: 22px;
  height: 22px;
  background: #fff;
  border: 3px solid var(--accent-solid);
  border-radius: 50%;
  cursor: nwse-resize;
  touch-action: none;
}
</style>
