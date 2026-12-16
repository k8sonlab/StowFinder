import { describe, expect, it } from 'vitest';
import { hotspotLink, hotspotTitle, isBigEnough, MIN_SIZE, moveRect, rectFromPoints, resizeRect } from '../src/utils/hotspots.js';
import { fitWithin } from '../src/utils/imageResize.js';

describe('square geometry', () => {
  it('builds a rectangle from any drag direction and keeps it inside the photo', () => {
    expect(rectFromPoints({ x: 0.5, y: 0.5 }, { x: 0.2, y: 0.1 })).toEqual({ x: 0.2, y: 0.1, w: 0.3, h: 0.4 });
    const clipped = rectFromPoints({ x: 0.8, y: 0.8 }, { x: 1.4, y: 1.2 });
    expect(clipped.x + clipped.w).toBeCloseTo(1);
    expect(clipped.y + clipped.h).toBeCloseTo(1);
    expect(rectFromPoints({ x: -1, y: 0.2 }, { x: 0.3, y: 0.4 }).x).toBe(0);
  });

  it('ignores accidental taps', () => {
    expect(isBigEnough({ x: 0, y: 0, w: 0.005, h: 0.3 })).toBe(false);
    expect(isBigEnough({ x: 0, y: 0, w: MIN_SIZE, h: MIN_SIZE })).toBe(true);
  });

  it('moves a square but never out of the photo', () => {
    const rect = { x: 0.1, y: 0.1, w: 0.3, h: 0.2, label: 'keep' };
    const moved = moveRect(rect, 0.2, 0.1);
    expect(moved.x).toBeCloseTo(0.3);
    expect(moved.y).toBeCloseTo(0.2);
    expect(moved).toMatchObject({ w: 0.3, h: 0.2, label: 'keep' });
    const far = moveRect(rect, 5, 5);
    expect(far.x).toBeCloseTo(0.7);
    expect(far.y).toBeCloseTo(0.8);
    expect(moveRect(rect, -5, -5)).toMatchObject({ x: 0, y: 0 });
  });

  it('resizes from the bottom-right corner within the photo and above the minimum', () => {
    const rect = { x: 0.5, y: 0.5, w: 0.2, h: 0.2 };
    const grown = resizeRect(rect, 0.1, 0.1);
    expect(grown.w).toBeCloseTo(0.3);
    expect(grown.h).toBeCloseTo(0.3);
    expect(grown).toMatchObject({ x: 0.5, y: 0.5 });
    const max = resizeRect(rect, 9, 9);
    expect(max.w).toBeCloseTo(0.5);
    expect(max.h).toBeCloseTo(0.5);
    expect(resizeRect(rect, -9, -9)).toMatchObject({ w: MIN_SIZE, h: MIN_SIZE });
  });
});

describe('square links', () => {
  it('maps each square to where a click goes', () => {
    expect(hotspotLink({ target_type: 'shelf', target_id: 's1', target_name: 'S01' })).toEqual({ name: 'locations', query: { shelf: 's1' } });
    expect(hotspotLink({ target_type: 'photo', target_id: 'p1', target_name: 'Zoom' })).toEqual({ name: 'photo', params: { id: 'p1' } });
    expect(hotspotLink({ target_type: 'box', target_id: 'b1', target_name: 'S01-B03' })).toEqual({ name: 'items', query: { shelf: 'S01', box: 'B03' } });
    expect(hotspotLink({ target_type: 'none', target_id: null })).toBeNull();
    expect(hotspotLink({ target_type: 'shelf', target_id: 's1', broken: true })).toBeNull();
  });

  it('describes squares for tooltips and the link list', () => {
    expect(hotspotTitle({ target_type: 'shelf', target_name: 'S01', label: '' })).toBe('Shelf S01');
    expect(hotspotTitle({ target_type: 'box', target_name: 'S01-B03', label: 'Screws' })).toBe('Screws · Box S01-B03');
    expect(hotspotTitle({ target_type: 'none', label: '' })).toBe('Unlinked square');
    expect(hotspotTitle({ target_type: 'shelf', broken: true, label: 'Old' })).toContain('no longer exists');
  });
});

describe('photo resizing', () => {
  it('shrinks large photos to 1600px and leaves small ones alone', () => {
    expect(fitWithin(4000, 3000)).toEqual({ width: 1600, height: 1200 });
    expect(fitWithin(3000, 4000)).toEqual({ width: 1200, height: 1600 });
    expect(fitWithin(800, 600)).toEqual({ width: 800, height: 600 });
  });
});
