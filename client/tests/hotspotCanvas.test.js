import { afterEach, describe, expect, it, vi } from 'vitest';
import { enableAutoUnmount, mount } from '@vue/test-utils';
import { nextTick } from 'vue';
import HotspotCanvas from '../src/components/HotspotCanvas.vue';

enableAutoUnmount(afterEach);

const SPOTS = [
  { key: 'a', x: 0.1, y: 0.1, w: 0.3, h: 0.3, target_type: 'shelf', target_id: 's1', target_name: 'S01', label: '' },
  { key: 'b', x: 0.5, y: 0.5, w: 0.2, h: 0.2, target_type: 'none', target_id: null, target_name: null, label: 'Note' },
  { key: 'c', x: 0.8, y: 0.1, w: 0.1, h: 0.1, target_type: 'shelf', target_id: 'gone', target_name: null, label: '', broken: true }
];

// jsdom has no layout: pretend the photo is 1000 x 500 px
function mountCanvas(props = {}) {
  const wrapper = mount(HotspotCanvas, {
    props: { src: '/p.jpg', alt: 'Wall', hotspots: SPOTS, ...props },
    global: { stubs: { 'router-link': { props: ['to'], template: '<a class="rl"><slot /></a>' } } },
    attachTo: document.body
  });
  wrapper.element.getBoundingClientRect = () => ({ left: 0, top: 0, width: 1000, height: 500, right: 1000, bottom: 500 });
  return wrapper;
}

const pointer = (type, x, y) => {
  const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y });
  Object.defineProperty(event, 'pointerId', { value: 1 });
  return event;
};
const fire = (element, type, x, y) => element.dispatchEvent(pointer(type, x, y));

describe('HotspotCanvas viewing', () => {
  it('draws each square at its place and labels it', () => {
    const wrapper = mountCanvas();
    const spots = wrapper.findAll('.spot');
    expect(spots).toHaveLength(3);
    expect(spots[0].attributes('style')).toContain('left: 10.000%');
    expect(spots[0].text()).toBe('S01');
    expect(spots[1].text()).toBe('Note');
    expect(spots[2].classes()).toContain('broken');
  });

  it('links squares that go somewhere and leaves labels and broken squares plain', () => {
    const wrapper = mountCanvas();
    const spots = wrapper.findAll('.spot');
    expect(spots[0].element.tagName).toBe('A');
    expect(spots[1].element.tagName).toBe('DIV');
    expect(spots[2].element.tagName).toBe('DIV');
  });

  it('lights up the spotlight square', () => {
    const wrapper = mountCanvas({ spotlightKey: 'a' });
    expect(wrapper.findAll('.spot.spotlight')).toHaveLength(1);
  });

  it('does not react to the pointer when not editing', async () => {
    const wrapper = mountCanvas();
    fire(wrapper.element, 'pointerdown', 100, 100);
    expect(wrapper.emitted('select')).toBeUndefined();
  });

  it('tells its parent when the photo has loaded', async () => {
    const wrapper = mountCanvas();
    await wrapper.get('img').trigger('load');
    expect(wrapper.emitted('loaded')).toHaveLength(1);
  });
});

describe('HotspotCanvas editing', () => {
  it('draws a new square by dragging, as fractions of the photo', async () => {
    const wrapper = mountCanvas({ editable: true });
    fire(wrapper.element, 'pointerdown', 100, 50);
    fire(wrapper.element, 'pointermove', 300, 200);
    await nextTick();
    expect(wrapper.find('.draft').exists()).toBe(true);
    fire(wrapper.element, 'pointerup', 300, 200);
    const [rect] = wrapper.emitted('create')[0];
    expect(rect.x).toBeCloseTo(0.1);
    expect(rect.y).toBeCloseTo(0.1);
    expect(rect.w).toBeCloseTo(0.2);
    expect(rect.h).toBeCloseTo(0.3);
    await nextTick();
    expect(wrapper.find('.draft').exists()).toBe(false);
    expect(wrapper.emitted('select')[0]).toEqual(['']);
  });

  it('ignores a drag that is too small to be a square', () => {
    const wrapper = mountCanvas({ editable: true });
    fire(wrapper.element, 'pointerdown', 100, 50);
    fire(wrapper.element, 'pointermove', 102, 52);
    fire(wrapper.element, 'pointerup', 102, 52);
    expect(wrapper.emitted('create')).toBeUndefined();
  });

  it('selects and moves a square within the photo', () => {
    const wrapper = mountCanvas({ editable: true });
    const spot = wrapper.findAll('.spot')[0];
    fire(spot.element, 'pointerdown', 200, 100);
    expect(wrapper.emitted('select')[0]).toEqual(['a']);
    fire(wrapper.element, 'pointermove', 300, 150);
    const [key, rect] = wrapper.emitted('update').at(-1);
    expect(key).toBe('a');
    expect(rect.x).toBeCloseTo(0.2);
    expect(rect.y).toBeCloseTo(0.2);
    fire(wrapper.element, 'pointermove', 5000, 5000);
    expect(wrapper.emitted('update').at(-1)[1].x).toBeCloseTo(0.7);
    fire(wrapper.element, 'pointerup', 5000, 5000);
    // the drag has ended: further movement changes nothing
    const count = wrapper.emitted('update').length;
    fire(wrapper.element, 'pointermove', 10, 10);
    expect(wrapper.emitted('update')).toHaveLength(count);
  });

  it('resizes the selected square from its corner handle', async () => {
    const wrapper = mountCanvas({ editable: true, selectedKey: 'a' });
    const handle = wrapper.get('.handle');
    fire(handle.element, 'pointerdown', 400, 200);
    fire(wrapper.element, 'pointermove', 500, 250);
    const [key, rect] = wrapper.emitted('update').at(-1);
    expect(key).toBe('a');
    expect(rect.w).toBeCloseTo(0.4);
    expect(rect.h).toBeCloseTo(0.4);
    fire(wrapper.element, 'pointercancel', 500, 250);
  });

  it('shows a resize handle only on the selected square', () => {
    expect(mountCanvas({ editable: true }).find('.handle').exists()).toBe(false);
    expect(mountCanvas({ editable: true, selectedKey: 'b' }).findAll('.handle')).toHaveLength(1);
  });

  it('uses pointer capture when the browser provides it', () => {
    const wrapper = mountCanvas({ editable: true });
    wrapper.element.setPointerCapture = vi.fn();
    wrapper.element.releasePointerCapture = vi.fn();
    fire(wrapper.element, 'pointerdown', 100, 50);
    fire(wrapper.element, 'pointerup', 100, 50);
    expect(wrapper.element.setPointerCapture).toHaveBeenCalledWith(1);
    expect(wrapper.element.releasePointerCapture).toHaveBeenCalledWith(1);
  });
});
