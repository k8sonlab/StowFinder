import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { enableAutoUnmount, flushPromises } from '@vue/test-utils';
import LocationsManageView from '../src/views/LocationsManageView.vue';
import { locationsService } from '../src/services/api.js';
import { resetAuth, useAuth } from '../src/composables/useAuth.js';
import { resetNotifications } from '../src/composables/useNotifications.js';
import { cancelButton, confirmButton, confirmDialog, mountWithHost, toastTexts } from './helpers.js';

vi.mock('../src/services/api.js', () => ({
  locationsService: {
    getShelves: vi.fn(), getBoxes: vi.fn(), createShelf: vi.fn(), createBox: vi.fn(), deleteBox: vi.fn(), moveBox: vi.fn(), updateShelf: vi.fn(), deleteShelf: vi.fn(), moveShelfBoxes: vi.fn()
  }
}));

enableAutoUnmount(afterEach);

const SHELVES = [{ id: 's1', shelf_code: 'S01', location: 'Brown Kallax' }, { id: 's2', shelf_code: 'S02', location: 'Empty shelf' }];
const BOXES = [{ id: 'b1', shelf_id: 's1', shelf_code: 'S01', storage_id: 'S01-B01', box_name: 'Big Box' }];

// Choose an option of the shelf dropdown by its visible text
async function pickShelf(wrapper, text) {
  const select = wrapper.get('#shelf-select');
  const option = select.findAll('option').find((o) => o.text().includes(text));
  await select.setValue(option.element.value);
}

async function mountView(pill) {
  const wrapper = mountWithHost(LocationsManageView);
  await flushPromises();
  if (pill) {
    await pickShelf(wrapper, pill);
  }
  return wrapper;
}

beforeEach(() => {
  vi.clearAllMocks();
  resetNotifications();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(window, 'alert').mockImplementation(() => {});
  vi.spyOn(window, 'confirm').mockImplementation(() => true);
  locationsService.getShelves.mockResolvedValue({ data: SHELVES });
  locationsService.getBoxes.mockResolvedValue({ data: BOXES });
  locationsService.createShelf.mockResolvedValue({ data: {} });
  locationsService.createBox.mockResolvedValue({ data: {} });
  locationsService.deleteBox.mockResolvedValue({ data: {} });
  locationsService.updateShelf.mockResolvedValue({ data: { relabeled: [] } });
  locationsService.deleteShelf.mockResolvedValue({ data: {} });
  locationsService.moveShelfBoxes.mockResolvedValue({ data: { moved: [] } });
});

describe('opening a shelf', () => {
  it('lists the shelves in a dropdown and shows nothing until one is chosen', async () => {
    const wrapper = await mountView();
    const options = wrapper.get('#shelf-select').findAll('option').map((o) => o.text());
    expect(options).toEqual(['Choose a shelf…', 'S01 - Brown Kallax', 'S02 - Empty shelf', '➕ New shelf']);
    expect(wrapper.find('.choice').exists()).toBe(false);
    expect(wrapper.text()).toContain('Choose a shelf to open');
    expect(wrapper.find('.manage-section').exists()).toBe(false);
  });

  it('opens only the chosen shelf with its own boxes', async () => {
    const wrapper = await mountView();
    await pickShelf(wrapper, 'S01');
    expect(wrapper.get('#shelf-select').element.value).toBe('s1');
    expect(wrapper.get('.manage-section h2').text()).toContain('S01');
    expect(wrapper.text()).toContain('Brown Kallax');
    expect(wrapper.text()).toContain('S01-B01');
    await pickShelf(wrapper, 'S02');
    expect(wrapper.get('.manage-section h2').text()).toContain('S02');
    expect(wrapper.text()).not.toContain('S01-B01');
    expect(wrapper.text()).toContain('No boxes');
  });
});

describe('box details', () => {
  it('shows the item count and does not repeat the box number as a name', async () => {
    locationsService.getBoxes.mockResolvedValue({ data: [
      { id: 'b1', shelf_id: 's1', storage_id: 'S01-B01', box_name: 'Big Box', item_count: 3 },
      { id: 'b2', shelf_id: 's1', storage_id: 'S01-B02', box_name: 'S01-B02', item_count: 1 },
      { id: 'b3', shelf_id: 's1', storage_id: 'S01-B03', box_name: 'S01-B03', item_count: 0 }
    ] });
    const wrapper = await mountView('S01');
    const details = wrapper.findAll('.manage-list .item-content small').map((small) => small.text());
    expect(details).toEqual(['Big Box · 3 items', '1 item', '0 items']);
  });

  it('warns in the delete confirmation when the box still holds items', async () => {
    locationsService.getBoxes.mockResolvedValue({ data: [{ ...BOXES[0], item_count: 4 }] });
    const wrapper = await mountView('S01');
    await wrapper.get('button[aria-label="Delete box S01-B01"]').trigger('click');
    expect(confirmDialog(wrapper).text()).toContain('still holds 4 items');
  });
});

describe('moving a box', () => {
  it('moves the box to the chosen shelf after confirmation', async () => {
    locationsService.moveBox.mockResolvedValue({ data: { storage_id: 'S02-B01' } });
    const wrapper = await mountView('S01');
    await wrapper.get('button[aria-label="Move box S01-B01"]').trigger('click');
    const target = wrapper.get('select[aria-label="Move box S01-B01 to shelf"]');
    expect(target.findAll('option').map((o) => o.text())).toEqual(['Move to shelf…', 'S02 - Empty shelf']);
    await target.setValue('s2');
    await wrapper.get('button[aria-label="Confirm move of box S01-B01"]').trigger('click');
    expect(confirmDialog(wrapper).text()).toContain('Move box "S01-B01" to shelf S02?');
    await confirmButton(wrapper).trigger('click');
    await flushPromises();
    expect(locationsService.moveBox).toHaveBeenCalledWith('b1', 's2');
    expect(toastTexts(wrapper)).toContain('Box moved to S02-B01.');
  });
});

describe('deleting a box', () => {
  it('asks first, naming the box, and deletes it only after confirmation', async () => {
    const wrapper = await mountView('S01');
    const button = wrapper.get('button[aria-label="Delete box S01-B01"]');
    await button.trigger('click');
    expect(confirmDialog(wrapper).text()).toContain('Delete box "S01-B01"?');
    await cancelButton(wrapper).trigger('click');
    await flushPromises();
    expect(locationsService.deleteBox).not.toHaveBeenCalled();
    await button.trigger('click');
    await confirmButton(wrapper).trigger('click');
    await flushPromises();
    expect(locationsService.deleteBox).toHaveBeenCalledExactlyOnceWith('b1');
    expect(locationsService.getBoxes).toHaveBeenCalledTimes(2);
    expect(window.confirm).not.toHaveBeenCalled();
  });

  it('explains the failure, such as a box that still holds items', async () => {
    locationsService.deleteBox.mockRejectedValue({ response: { status: 409, data: { error: 'Request conflicts with existing data' } } });
    const wrapper = await mountView('S01');
    await wrapper.get('button[aria-label="Delete box S01-B01"]').trigger('click');
    await confirmButton(wrapper).trigger('click');
    await flushPromises();
    expect(toastTexts(wrapper)).toEqual(['Request conflicts with existing data']);
  });
});

describe('deleting a shelf', () => {
  it('says so straight away when the shelf still has boxes, without a pointless confirmation', async () => {
    const wrapper = await mountView('S01');
    await wrapper.get('button[aria-label="Delete shelf S01"]').trigger('click');
    expect(confirmDialog(wrapper).exists()).toBe(false);
    expect(toastTexts(wrapper)).toEqual(['Cannot delete a shelf that still has boxes. Delete or move its boxes first.']);
    expect(locationsService.deleteShelf).not.toHaveBeenCalled();
  });

  it('deletes an empty shelf after confirmation', async () => {
    const wrapper = await mountView('S02');
    await wrapper.get('button[aria-label="Delete shelf S02"]').trigger('click');
    await confirmButton(wrapper).trigger('click');
    await flushPromises();
    expect(locationsService.deleteShelf).toHaveBeenCalledWith('s2');
  });

  it('keeps the shelf when the confirmation is cancelled', async () => {
    const wrapper = await mountView('S02');
    await wrapper.get('button[aria-label="Delete shelf S02"]').trigger('click');
    await cancelButton(wrapper).trigger('click');
    await flushPromises();
    expect(locationsService.deleteShelf).not.toHaveBeenCalled();
  });
});

describe('renaming a shelf', () => {
  it('sends the new code and lists the boxes to relabel', async () => {
    locationsService.updateShelf.mockResolvedValue({ data: { shelf_code: 'S09', relabeled: [{ old_storage_id: 'S01-B01', new_storage_id: 'S09-B01', box_name: 'Big Box' }] } });
    const wrapper = await mountView('S01');
    await wrapper.get('button[aria-label="Edit shelf S01"]').trigger('click');
    await wrapper.get('input[aria-label="Shelf code"]').setValue('S09');
    await wrapper.get('button[aria-label="Save shelf S01"]').trigger('click');
    await flushPromises();
    expect(locationsService.updateShelf).toHaveBeenCalledWith('s1', expect.objectContaining({ shelf_code: 'S09' }));
    expect(wrapper.get('.relabel-panel').text()).toContain('S01-B01');
    expect(wrapper.get('.relabel-panel').text()).toContain('S09-B01');
  });
});

describe('moving all boxes of a shelf', () => {
  it('moves them to the chosen shelf and shows the old and new labels', async () => {
    locationsService.moveShelfBoxes.mockResolvedValue({ data: { moved: [{ old_storage_id: 'S01-B01', new_storage_id: 'S02-B01', box_name: 'Big Box', item_count: 2 }] } });
    const wrapper = await mountView('S01');
    await wrapper.get('button[aria-label="Move all boxes of shelf S01"]').trigger('click');
    await wrapper.get('select[aria-label="Target shelf for all boxes"]').setValue('s2');
    await wrapper.get('button[aria-label="Confirm moving all boxes"]').trigger('click');
    await confirmButton(wrapper).trigger('click');
    await flushPromises();
    expect(locationsService.moveShelfBoxes).toHaveBeenCalledWith('s1', 's2');
    expect(wrapper.get('.relabel-panel').text()).toContain('S02-B01');
  });
});

describe('adding shelves and boxes', () => {
  it('shows a failure to add a shelf in the page and keeps what was typed', async () => {
    locationsService.createShelf.mockRejectedValue({ response: { status: 409, data: { error: 'Request conflicts with existing data' } } });
    const wrapper = await mountView('New shelf');
    await wrapper.get('input[placeholder^="Shelf Code"]').setValue('S01');
    await wrapper.get('input[placeholder="Location/Description"]').setValue('Dup');
    await wrapper.get('button.btn-primary').trigger('click');
    await flushPromises();
    expect(toastTexts(wrapper)).toEqual(['Request conflicts with existing data']);
    expect(wrapper.get('input[placeholder^="Shelf Code"]').element.value).toBe('S01');
    expect(window.alert).not.toHaveBeenCalled();
  });

  it('shows a failure to add a box in the page', async () => {
    locationsService.createBox.mockRejectedValue(new Error('Network Error'));
    const wrapper = await mountView('S01');
    await wrapper.get('button.btn-primary').trigger('click');
    await flushPromises();
    expect(toastTexts(wrapper)).toEqual(['Network Error']);
  });

  it('adds a box to the open shelf without choosing the shelf again', async () => {
    const wrapper = await mountView('S02');
    expect(wrapper.get('.hint').text()).toContain('S02-B01');
    await wrapper.get('input[placeholder^="Box Name"]').setValue('Screws');
    await wrapper.get('button.btn-primary').trigger('click');
    await flushPromises();
    expect(locationsService.createBox).toHaveBeenCalledExactlyOnceWith('s2', null, 'Screws', '');
    expect(wrapper.get('input[placeholder^="Box Name"]').element.value).toBe('');
  });

  it('opens a newly added shelf', async () => {
    locationsService.createShelf.mockResolvedValue({ data: { id: 's3' } });
    locationsService.getShelves
      .mockResolvedValueOnce({ data: SHELVES })
      .mockResolvedValueOnce({ data: [...SHELVES, { id: 's3', shelf_code: 'S03', location: 'Garage' }] });
    const wrapper = await mountView('New shelf');
    await wrapper.get('input[placeholder^="Shelf Code"]').setValue('S03');
    await wrapper.get('input[placeholder="Location/Description"]').setValue('Garage');
    await wrapper.get('button.btn-primary').trigger('click');
    await flushPromises();
    expect(wrapper.get('.manage-section h2').text()).toContain('S03');
  });

  it('adds a shelf and clears the form on success', async () => {
    const wrapper = await mountView('New shelf');
    await wrapper.get('input[placeholder^="Shelf Code"]').setValue('S03');
    await wrapper.get('input[placeholder="Location/Description"]').setValue('Garage');
    await wrapper.get('button.btn-primary').trigger('click');
    await flushPromises();
    expect(locationsService.createShelf).toHaveBeenCalledWith('S03', 'Garage', '');
    expect(wrapper.get('input[placeholder^="Shelf Code"]').element.value).toBe('');
    expect(toastTexts(wrapper)).toEqual([]);
  });
});

describe('with read-only access', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    locationsService.getShelves.mockResolvedValue({ data: SHELVES });
    locationsService.getBoxes.mockResolvedValue({ data: BOXES });
    useAuth().state.access = 'read';
  });
  afterEach(() => resetAuth());

  it('lets a reader look at shelves and boxes but offers no way to change them', async () => {
    const wrapper = mountWithHost(LocationsManageView);
    await flushPromises();
    expect(wrapper.get('#shelf-select').text()).not.toContain('New shelf');
    await pickShelf(wrapper, 'S01');
    expect(wrapper.text()).toContain('S01-B01');
    expect(wrapper.find('button[title="Edit"]').exists()).toBe(false);
    expect(wrapper.find('button[title="Delete"]').exists()).toBe(false);
    expect(wrapper.find('button[title="Move to another shelf"]').exists()).toBe(false);
    expect(wrapper.find('button[title="Move all boxes to another shelf"]').exists()).toBe(false);
    expect(wrapper.text()).not.toContain('Add Box');
  });
});
