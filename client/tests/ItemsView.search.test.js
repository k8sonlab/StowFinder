import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import ItemsView from '../src/views/ItemsView.vue';
import { entriesService, categoriesService, locationsService } from '../src/services/api.js';
import { NAME_FIELD, entry } from './helpers.js';

vi.mock('../src/services/api.js', () => ({
  entriesService: { getAll: vi.fn(), update: vi.fn(), create: vi.fn(), delete: vi.fn(), updateQuantity: vi.fn() },
  categoriesService: { getAll: vi.fn(), getFields: vi.fn().mockResolvedValue({ data: [] }) },
  locationsService: { getBoxes: vi.fn() },
  enumsService: { getValues: vi.fn() }
}));

const row = (name) => entry(name, name);
const searches = () => entriesService.getAll.mock.calls.map(([filters]) => filters.search);

function deferred() {
  let resolve;
  const promise = new Promise((done) => { resolve = done; });
  return { promise, resolve };
}

async function mountView() {
  const wrapper = mount(ItemsView, { props: { selectedCategory: 'c1' } });
  await flushPromises();
  return wrapper;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  entriesService.getAll.mockResolvedValue({ data: [row('M3 screw')] });
  categoriesService.getAll.mockResolvedValue({ data: [] });
  categoriesService.getFields.mockResolvedValue({ data: [NAME_FIELD] });
  locationsService.getBoxes.mockResolvedValue({ data: [] });
});

afterEach(() => {
  vi.useRealTimers();
});

describe('ItemsView search', () => {
  it('loads once on mount', async () => {
    const wrapper = await mountView();
    expect(entriesService.getAll).toHaveBeenCalledTimes(1);
    expect(wrapper.text()).toContain('M3 screw');
  });

  it('waits until typing stops, then sends a single request for the final text', async () => {
    const wrapper = await mountView();
    const input = wrapper.get('input[type="text"]');
    await input.setValue('M');
    await vi.advanceTimersByTimeAsync(200);
    await input.setValue('M3');
    await vi.advanceTimersByTimeAsync(349);
    expect(entriesService.getAll).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(searches()).toEqual(['', 'M3']);
  });

  it('searches immediately on Enter without a duplicate debounced request', async () => {
    const wrapper = await mountView();
    const input = wrapper.get('input[type="text"]');
    await input.setValue('M3');
    await input.trigger('keydown.enter');
    await flushPromises();
    expect(searches()).toEqual(['', 'M3']);
    await vi.advanceTimersByTimeAsync(1000);
    expect(searches()).toEqual(['', 'M3']);
  });

  it('ignores a slow response that arrives after a newer search', async () => {
    const wrapper = await mountView();
    const slow = deferred();
    entriesService.getAll.mockReturnValueOnce(slow.promise).mockResolvedValueOnce({ data: [row('Newer result')] });
    const input = wrapper.get('input[type="text"]');
    await input.setValue('old');
    await vi.advanceTimersByTimeAsync(350);
    await input.setValue('new');
    await vi.advanceTimersByTimeAsync(350);
    await flushPromises();
    expect(wrapper.text()).toContain('Newer result');
    slow.resolve({ data: [row('Stale result')] });
    await flushPromises();
    expect(wrapper.text()).toContain('Newer result');
    expect(wrapper.text()).not.toContain('Stale result');
  });

  it('shows an error and no stale rows when a search fails, and recovers on the next search', async () => {
    const wrapper = await mountView();
    entriesService.getAll.mockRejectedValueOnce({ response: { data: { error: 'Internal server error' } } });
    const input = wrapper.get('input[type="text"]');
    await input.setValue('M3');
    await vi.advanceTimersByTimeAsync(350);
    await flushPromises();
    expect(wrapper.get('[role="alert"]').text()).toBe('Internal server error');
    expect(wrapper.text()).not.toContain('M3 screw');
    await input.setValue('M4');
    await vi.advanceTimersByTimeAsync(350);
    await flushPromises();
    expect(wrapper.find('[role="alert"]').exists()).toBe(false);
    expect(wrapper.text()).toContain('M3 screw');
  });

  it('filters rows by the location and container parts of the storage ID without another request', async () => {
    const located = (name, storage_id) => ({ ...row(name), storage_id });
    entriesService.getAll.mockResolvedValue({ data: [
      located('Alpha', 'S01-B01'), located('Bravo', 'S01-B02'), located('Charlie', 'T21-B01'), located('Delta', null)
    ] });
    const wrapper = await mountView();
    const shown = () => ['Alpha', 'Bravo', 'Charlie', 'Delta'].filter((name) => wrapper.text().includes(name));

    await wrapper.get('input[aria-label="Filter by location"]').setValue('S01-');
    expect(shown()).toEqual(['Alpha', 'Bravo']);
    await wrapper.get('input[aria-label="Filter by container"]').setValue('b02');
    expect(shown()).toEqual(['Bravo']);
    await wrapper.get('input[aria-label="Filter by location"]').setValue('');
    await wrapper.get('input[aria-label="Filter by container"]').setValue('B01');
    expect(shown()).toEqual(['Alpha', 'Charlie']);
    expect(entriesService.getAll).toHaveBeenCalledTimes(1);
  });

  it('does not search after the view is unmounted', async () => {
    const wrapper = await mountView();
    await wrapper.get('input[type="text"]').setValue('M3');
    wrapper.unmount();
    await vi.advanceTimersByTimeAsync(1000);
    expect(entriesService.getAll).toHaveBeenCalledTimes(1);
  });
});
