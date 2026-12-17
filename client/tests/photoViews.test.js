import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import { defineComponent, h } from 'vue';
import { RouterView, createMemoryHistory } from 'vue-router';
import { createAppRouter } from '../src/router.js';
import NotificationHost from '../src/components/NotificationHost.vue';
import HotspotCanvas from '../src/components/HotspotCanvas.vue';
import { locationsService, photosService } from '../src/services/api.js';
import { resizeImage } from '../src/utils/imageResize.js';
import { resetNotifications } from '../src/composables/useNotifications.js';
import { confirmButton, cancelButton, toastTexts } from './helpers.js';

vi.mock('../src/services/api.js', () => ({
  locationsService: { getShelves: vi.fn(), getBoxes: vi.fn() },
  photosService: {
    getAll: vi.fn(), getById: vi.fn(), getLocator: vi.fn(), upload: vi.fn(), replaceImage: vi.fn(),
    updateCaption: vi.fn(), saveHotspots: vi.fn(), delete: vi.fn(), imageUrl: (id, v = 1) => `/img/${id}?v=${v}`
  }
}));
vi.mock('../src/utils/imageResize.js', () => ({ resizeImage: vi.fn(async (file) => new Blob([file], { type: 'image/jpeg' })) }));

enableAutoUnmount(afterEach);

const SHELVES = [
  { id: 's2', shelf_code: 'S02', location: 'Kallax' },
  { id: 's1', shelf_code: 'S01', location: '' }
];
const BOXES = [{ id: 'b1', storage_id: 'S01-B01', box_name: 'S01-B01' }, { id: 'b2', storage_id: 'S01-B02', box_name: 'Screws' }];
const PHOTO = {
  id: 'p1', caption: 'Kallax wall', version: 1,
  hotspots: [
    { id: 'h1', x: 0.1, y: 0.1, w: 0.3, h: 0.3, target_type: 'shelf', target_id: 's1', label: '', target_name: 'S01', broken: false },
    { id: 'h2', x: 0.5, y: 0.1, w: 0.3, h: 0.3, target_type: 'none', target_id: null, label: 'Top', target_name: null, broken: false }
  ]
};

async function open(path) {
  const router = createAppRouter(createMemoryHistory());
  router.push(path);
  await router.isReady();
  const App = defineComponent({ render: () => h('div', [h(RouterView), h(NotificationHost)]) });
  const wrapper = mount(App, { global: { plugins: [router] }, attachTo: document.body });
  await flushPromises();
  return { wrapper, router };
}

beforeEach(() => {
  vi.clearAllMocks();
  resetNotifications();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  locationsService.getShelves.mockResolvedValue({ data: SHELVES });
  locationsService.getBoxes.mockResolvedValue({ data: BOXES });
  photosService.getAll.mockResolvedValue({ data: [{ id: 'p1', caption: 'Kallax wall', version: 1, hotspot_count: 2 }, { id: 'p2', caption: '', version: 1, hotspot_count: 0 }] });
  photosService.getById.mockImplementation(async () => ({ data: JSON.parse(JSON.stringify(PHOTO)) }));
  photosService.getLocator.mockResolvedValue({ data: [] });
  photosService.upload.mockResolvedValue({ data: { id: 'new1' } });
  photosService.saveHotspots.mockImplementation(async (id, hotspots) => ({ data: hotspots.map((h, i) => ({ ...h, id: `saved${i}`, target_name: 'X', broken: false })) }));
  photosService.updateCaption.mockResolvedValue({ data: { caption: 'New name' } });
  photosService.replaceImage.mockResolvedValue({ data: { version: 2 } });
  photosService.delete.mockResolvedValue({ data: {} });
});

describe('Location photos list', () => {
  it('shows each photo with its square count and an empty state', async () => {
    const { wrapper } = await open('/photos');
    expect(wrapper.findAll('.card')).toHaveLength(2);
    expect(wrapper.text()).toContain('2 squares');
    expect(wrapper.text()).toContain('Untitled photo');
    expect(wrapper.text()).toContain('0 squares');

    photosService.getAll.mockResolvedValue({ data: [] });
    const empty = await open('/photos');
    expect(empty.wrapper.text()).toContain('No photos yet');
  });

  it('reports a list that cannot be loaded', async () => {
    photosService.getAll.mockRejectedValue({});
    const { wrapper } = await open('/photos');
    expect(toastTexts(wrapper)).toEqual(['Could not load the photos.']);
  });

  it('uploads a shrunk photo with its name and opens the editor', async () => {
    const { wrapper, router } = await open('/photos');
    const button = wrapper.get('button.primary');
    expect(button.attributes('disabled')).toBeDefined();
    const file = new File(['x'], 'wall.png', { type: 'image/png' });
    const input = wrapper.get('input[type=file]');
    Object.defineProperty(input.element, 'files', { value: [file], configurable: true });
    await input.trigger('change');
    await wrapper.get('.caption input').setValue('  Kallax  ');
    await wrapper.get('form.upload').trigger('submit');
    await flushPromises();
    expect(resizeImage).toHaveBeenCalledWith(file);
    expect(photosService.upload).toHaveBeenCalledWith(expect.any(Blob), 'Kallax');
    expect(router.currentRoute.value.fullPath).toBe('/photos/new1?edit=1');
  });

  it('shows why an upload failed', async () => {
    photosService.upload.mockRejectedValue({ response: { data: { error: 'Only JPEG, PNG and WebP photos can be uploaded.' } } });
    const { wrapper } = await open('/photos');
    const input = wrapper.get('input[type=file]');
    Object.defineProperty(input.element, 'files', { value: [new File(['x'], 'a.gif')], configurable: true });
    await input.trigger('change');
    await wrapper.get('form.upload').trigger('submit');
    await flushPromises();
    expect(toastTexts(wrapper)[0]).toContain('Only JPEG');
  });

  it('deletes a photo only after confirmation', async () => {
    const { wrapper } = await open('/photos');
    await wrapper.get('.card .btn-icon').trigger('click');
    await cancelButton(wrapper).trigger('click');
    expect(photosService.delete).not.toHaveBeenCalled();

    await wrapper.get('.card .btn-icon').trigger('click');
    await confirmButton(wrapper).trigger('click');
    await flushPromises();
    expect(photosService.delete).toHaveBeenCalledWith('p1');
  });

  it('reports a failed delete', async () => {
    photosService.delete.mockRejectedValue({});
    const { wrapper } = await open('/photos');
    await wrapper.get('.card .btn-icon').trigger('click');
    await confirmButton(wrapper).trigger('click');
    await flushPromises();
    expect(toastTexts(wrapper)).toEqual(['Could not delete the photo.']);
  });
});

describe('Location photo page, viewing', () => {
  it('shows the squares as links and a list of them', async () => {
    const { wrapper } = await open('/photos/p1');
    expect(wrapper.get('h1').text()).toBe('Kallax wall');
    expect(wrapper.findAll('.spot')).toHaveLength(2);
    const links = wrapper.findAll('.links li');
    expect(links.map((li) => li.text())).toEqual(['Shelf S01', 'Top']);
    expect(links[0].find('a').exists()).toBe(true);
    expect(links[1].find('a').exists()).toBe(false);
  });

  it('says so when the photo does not exist', async () => {
    photosService.getById.mockRejectedValue({ response: { status: 404 } });
    const { wrapper } = await open('/photos/nope');
    expect(wrapper.text()).toContain('This photo does not exist');
    expect(toastTexts(wrapper)).toEqual([]);
  });

  it('reports other load failures', async () => {
    photosService.getById.mockRejectedValue({});
    const { wrapper } = await open('/photos/p1');
    expect(toastTexts(wrapper)).toEqual(['Could not load the photo.']);
  });

  it('lights up the square it was opened for, with a way back to all squares', async () => {
    const { wrapper, router } = await open('/photos/p1?spot=h1');
    expect(wrapper.get('.spot.spotlight').attributes('aria-label')).toBe('Shelf S01');
    expect(wrapper.get('.spotlight-note').text()).toContain('Shelf S01');
    await wrapper.get('.spotlight-note a').trigger('click');
    await flushPromises();
    expect(router.currentRoute.value.query.spot).toBeUndefined();
    expect(wrapper.find('.spot.spotlight').exists()).toBe(false);
  });

  it('tells you when there are no squares yet', async () => {
    photosService.getById.mockResolvedValue({ data: { ...PHOTO, hotspots: [] } });
    const { wrapper } = await open('/photos/p1');
    expect(wrapper.text()).toContain('No squares yet');
  });
});

describe('Location photo page, editing', () => {
  const canvas = (wrapper) => wrapper.getComponent(HotspotCanvas);

  it('starts editing from the button and loads the shelves to link to', async () => {
    const { wrapper, router } = await open('/photos/p1');
    await wrapper.get('.bar-actions button').trigger('click');
    await flushPromises();
    expect(router.currentRoute.value.query.edit).toBe('1');
    expect(locationsService.getShelves).toHaveBeenCalled();
    expect(wrapper.find('.panel').exists()).toBe(true);
  });

  it('adds a square that starts on the next shelf without one, then saves it', async () => {
    const { wrapper } = await open('/photos/p1?edit=1');
    expect(wrapper.get('button.primary').attributes('disabled')).toBeDefined();
    canvas(wrapper).vm.$emit('create', { x: 0.2, y: 0.6, w: 0.2, h: 0.2 });
    await flushPromises();
    // S01 is already used, so the new square takes S02
    expect(wrapper.findAll('.panel select')[1].element.selectedOptions[0].textContent).toContain('S02');

    await wrapper.get('button.primary').trigger('click');
    await flushPromises();
    const sent = photosService.saveHotspots.mock.calls[0][1];
    expect(sent).toHaveLength(3);
    expect(sent[2]).toEqual({ x: 0.2, y: 0.6, w: 0.2, h: 0.2, target_type: 'shelf', target_id: 's2', label: '' });
    expect(toastTexts(wrapper)).toEqual(['Squares saved.']);
  });

  it('moves a square and changes what it links to', async () => {
    const { wrapper } = await open('/photos/p1?edit=1');
    canvas(wrapper).vm.$emit('select', 'h2');
    await flushPromises();
    const [type] = wrapper.findAll('.panel select');
    await type.setValue('box');
    await flushPromises();
    const target = wrapper.findAll('.panel select')[1];
    expect(target.findAll('option').map((o) => o.text())).toEqual(['Choose…', 'S01-B01', 'S01-B02 · Screws']);
    await target.setValue('b2');
    canvas(wrapper).vm.$emit('update', 'h2', { x: 0.4, y: 0.4, w: 0.1, h: 0.1 });
    await wrapper.get('.panel input[type=text]').setValue('  Small screws ');
    await wrapper.get('button.primary').trigger('click');
    await flushPromises();
    expect(photosService.saveHotspots.mock.calls[0][1][1]).toEqual({ x: 0.4, y: 0.4, w: 0.1, h: 0.1, target_type: 'box', target_id: 'b2', label: 'Small screws' });
  });

  it('will not save a square that links to nothing', async () => {
    const { wrapper } = await open('/photos/p1?edit=1');
    canvas(wrapper).vm.$emit('select', 'h2');
    await flushPromises();
    await wrapper.findAll('.panel select')[0].setValue('shelf');
    await wrapper.get('button.primary').trigger('click');
    await flushPromises();
    expect(photosService.saveHotspots).not.toHaveBeenCalled();
    expect(toastTexts(wrapper)[0]).toContain('Choose what each square links to');
  });

  it('deletes the selected square', async () => {
    const { wrapper } = await open('/photos/p1?edit=1');
    canvas(wrapper).vm.$emit('select', 'h1');
    await flushPromises();
    await wrapper.get('button.danger').trigger('click');
    expect(canvas(wrapper).props('hotspots')).toHaveLength(1);
    expect(wrapper.text()).toContain('Select a square');
  });

  it('shows a save failure and keeps the changes', async () => {
    photosService.saveHotspots.mockRejectedValue({ response: { data: { error: 'A square cannot link to its own photo' } } });
    const { wrapper } = await open('/photos/p1?edit=1');
    canvas(wrapper).vm.$emit('create', { x: 0.2, y: 0.6, w: 0.2, h: 0.2 });
    await flushPromises();
    await wrapper.get('button.primary').trigger('click');
    await flushPromises();
    expect(toastTexts(wrapper)[0]).toContain('own photo');
    expect(canvas(wrapper).props('hotspots')).toHaveLength(3);
  });

  it('asks before throwing away unsaved squares, and leaves cleanly when nothing changed', async () => {
    const { wrapper, router } = await open('/photos/p1?edit=1');
    canvas(wrapper).vm.$emit('create', { x: 0.2, y: 0.6, w: 0.2, h: 0.2 });
    await flushPromises();
    const cancel = wrapper.findAll('.bar-actions button')[1];
    expect(cancel.text()).toBe('Cancel');
    await cancel.trigger('click');
    await flushPromises();
    await cancelButton(wrapper).trigger('click');
    await flushPromises();
    expect(router.currentRoute.value.query.edit).toBe('1');

    await cancel.trigger('click');
    await flushPromises();
    await confirmButton(wrapper).trigger('click');
    await flushPromises();
    expect(router.currentRoute.value.query.edit).toBeUndefined();
    expect(wrapper.findAll('.spot')).toHaveLength(2);
  });

  it('asks before navigating away with unsaved squares', async () => {
    const { wrapper, router } = await open('/photos/p1?edit=1');
    canvas(wrapper).vm.$emit('create', { x: 0.2, y: 0.6, w: 0.2, h: 0.2 });
    await flushPromises();
    const leaving = router.push('/photos');
    await flushPromises();
    await cancelButton(wrapper).trigger('click');
    await leaving;
    expect(router.currentRoute.value.path).toBe('/photos/p1');
  });

  it('renames the photo and replaces its picture', async () => {
    const { wrapper } = await open('/photos/p1?edit=1');
    const name = wrapper.findAll('.panel input[type=text]').at(-1);
    await name.setValue('New name');
    await name.trigger('change');
    await flushPromises();
    expect(photosService.updateCaption).toHaveBeenCalledWith('p1', 'New name');

    const file = new File(['x'], 'b.jpg', { type: 'image/jpeg' });
    const input = wrapper.get('.replace input[type=file]');
    Object.defineProperty(input.element, 'files', { value: [file], configurable: true });
    await input.trigger('change');
    await flushPromises();
    expect(photosService.replaceImage).toHaveBeenCalledWith('p1', expect.any(Blob));
    expect(toastTexts(wrapper)[0]).toContain('Picture replaced');
  });

  it('reports a failed rename and a failed picture replacement', async () => {
    photosService.updateCaption.mockRejectedValue({});
    photosService.replaceImage.mockRejectedValue({});
    const { wrapper } = await open('/photos/p1?edit=1');
    await wrapper.findAll('.panel input[type=text]').at(-1).trigger('change');
    const input = wrapper.get('.replace input[type=file]');
    Object.defineProperty(input.element, 'files', { value: [new File(['x'], 'b.jpg')], configurable: true });
    await input.trigger('change');
    await flushPromises();
    expect(toastTexts(wrapper)).toEqual(['Could not rename the photo.', 'Could not replace the picture.']);
  });

  it('flags a square whose target has been deleted', async () => {
    photosService.getById.mockResolvedValue({ data: { ...PHOTO, hotspots: [{ ...PHOTO.hotspots[0], broken: true, target_name: null }] } });
    const { wrapper } = await open('/photos/p1?edit=1');
    canvas(wrapper).vm.$emit('select', 'h1');
    await flushPromises();
    expect(wrapper.get('.warn').text()).toContain('no longer exists');
  });
});
