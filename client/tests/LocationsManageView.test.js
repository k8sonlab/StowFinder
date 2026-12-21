import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { enableAutoUnmount, flushPromises } from '@vue/test-utils';
import LocationsManageView from '../src/views/LocationsManageView.vue';
import { containerTypesService, locationsService } from '../src/services/api.js';
import { resetAuth, useAuth } from '../src/composables/useAuth.js';
import { resetNotifications } from '../src/composables/useNotifications.js';
import { cancelButton, confirmButton, confirmDialog, mountWithHost, toastTexts } from './helpers.js';

vi.mock('../src/services/api.js', () => ({
  locationsService: {
    getShelves: vi.fn(), getBoxes: vi.fn(), createShelf: vi.fn(), createBox: vi.fn(), deleteBox: vi.fn(), moveBox: vi.fn(), updateShelf: vi.fn(), deleteShelf: vi.fn(), moveShelfBoxes: vi.fn(), updateBox: vi.fn(), nextContainerId: vi.fn()
  },
  containerTypesService: { getAll: vi.fn(), create: vi.fn(), update: vi.fn(), reorder: vi.fn(), remove: vi.fn() }
}));

enableAutoUnmount(afterEach);

const SHELVES = [{ id: 's1', shelf_code: 'S01', location: 'Brown Kallax' }, { id: 's2', shelf_code: 'S02', location: 'Empty shelf' }];
const TYPES = [{ id: 't1', code: 'B', name: 'Boxes', container_count: 1 }, { id: 't2', code: 'T', name: 'Trays', container_count: 0 }];
const BOXES = [{ id: 'b1', shelf_id: 's1', shelf_code: 'S01', storage_id: 'S01-B01', box_name: 'Big Box', type_id: 't1', type_code: 'B', type_name: 'Boxes' }];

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
  locationsService.updateBox.mockResolvedValue({ data: {} });
  locationsService.nextContainerId.mockImplementation(async (shelfId, typeId) => ({
    data: { storage_id: `${shelfId === 's2' ? 'S02' : 'S01'}-${typeId === 't2' ? 'T' : 'B'}01` }
  }));
  containerTypesService.getAll.mockResolvedValue({ data: TYPES });
  for (const name of ['create', 'update', 'reorder', 'remove']) containerTypesService[name].mockResolvedValue({ data: {} });
});

describe('opening a shelf', () => {
  it('lists the shelves in a dropdown and shows nothing until one is chosen', async () => {
    const wrapper = await mountView();
    const options = wrapper.get('#shelf-select').findAll('option').map((o) => o.text());
    expect(options).toEqual(['Choose a location…', 'S01 - Brown Kallax', 'S02 - Empty shelf', '➕ New location']);
    expect(wrapper.find('.choice').exists()).toBe(false);
    expect(wrapper.text()).toContain('Choose a location to open');
    expect(wrapper.find('.manage-section:not(.types-section)').exists()).toBe(false);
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
    expect(wrapper.text()).toContain('No containers');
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
    const details = wrapper.findAll('.manage-section:not(.types-section) .manage-list .item-content small').map((small) => small.text());
    expect(details).toEqual(['Big Box · 3 items', '1 item', '0 items']);
  });

  it('warns in the delete confirmation when the box still holds items', async () => {
    locationsService.getBoxes.mockResolvedValue({ data: [{ ...BOXES[0], item_count: 4 }] });
    const wrapper = await mountView('S01');
    await wrapper.get('button[aria-label="Delete container S01-B01"]').trigger('click');
    expect(confirmDialog(wrapper).text()).toContain('still holds 4 items');
  });
});

describe('moving a box', () => {
  it('moves the box to the chosen shelf after confirmation', async () => {
    locationsService.moveBox.mockResolvedValue({ data: { storage_id: 'S02-B01' } });
    const wrapper = await mountView('S01');
    await wrapper.get('button[aria-label="Move container S01-B01"]').trigger('click');
    const target = wrapper.get('select[aria-label="Move container S01-B01 to location"]');
    expect(target.findAll('option').map((o) => o.text())).toEqual(['Move to location…', 'S02 - Empty shelf']);
    await target.setValue('s2');
    await wrapper.get('button[aria-label="Confirm move of container S01-B01"]').trigger('click');
    expect(confirmDialog(wrapper).text()).toContain('Move container "S01-B01" to location S02?');
    await confirmButton(wrapper).trigger('click');
    await flushPromises();
    expect(locationsService.moveBox).toHaveBeenCalledWith('b1', 's2');
    expect(toastTexts(wrapper)).toContain('Container moved to S02-B01.');
  });
});

describe('deleting a box', () => {
  it('asks first, naming the box, and deletes it only after confirmation', async () => {
    const wrapper = await mountView('S01');
    const button = wrapper.get('button[aria-label="Delete container S01-B01"]');
    await button.trigger('click');
    expect(confirmDialog(wrapper).text()).toContain('Delete container "S01-B01"?');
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
    await wrapper.get('button[aria-label="Delete container S01-B01"]').trigger('click');
    await confirmButton(wrapper).trigger('click');
    await flushPromises();
    expect(toastTexts(wrapper)).toEqual(['Request conflicts with existing data']);
  });
});

describe('deleting a shelf', () => {
  it('says so straight away when the shelf still has boxes, without a pointless confirmation', async () => {
    const wrapper = await mountView('S01');
    await wrapper.get('button[aria-label="Delete location S01"]').trigger('click');
    expect(confirmDialog(wrapper).exists()).toBe(false);
    expect(toastTexts(wrapper)).toEqual(['Cannot delete a location that still has containers. Delete or move its containers first.']);
    expect(locationsService.deleteShelf).not.toHaveBeenCalled();
  });

  it('deletes an empty shelf after confirmation', async () => {
    const wrapper = await mountView('S02');
    await wrapper.get('button[aria-label="Delete location S02"]').trigger('click');
    await confirmButton(wrapper).trigger('click');
    await flushPromises();
    expect(locationsService.deleteShelf).toHaveBeenCalledWith('s2');
  });

  it('keeps the shelf when the confirmation is cancelled', async () => {
    const wrapper = await mountView('S02');
    await wrapper.get('button[aria-label="Delete location S02"]').trigger('click');
    await cancelButton(wrapper).trigger('click');
    await flushPromises();
    expect(locationsService.deleteShelf).not.toHaveBeenCalled();
  });
});

describe('renaming a shelf', () => {
  it('sends the new code and lists the boxes to relabel', async () => {
    locationsService.updateShelf.mockResolvedValue({ data: { shelf_code: 'S09', relabeled: [{ old_storage_id: 'S01-B01', new_storage_id: 'S09-B01', box_name: 'Big Box' }] } });
    const wrapper = await mountView('S01');
    await wrapper.get('button[aria-label="Edit location S01"]').trigger('click');
    await wrapper.get('input[aria-label="Location code"]').setValue('S09');
    await wrapper.get('button[aria-label="Save location S01"]').trigger('click');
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
    await wrapper.get('button[aria-label="Move all containers of location S01"]').trigger('click');
    await wrapper.get('select[aria-label="Target location for all containers"]').setValue('s2');
    await wrapper.get('button[aria-label="Confirm moving all containers"]').trigger('click');
    await confirmButton(wrapper).trigger('click');
    await flushPromises();
    expect(locationsService.moveShelfBoxes).toHaveBeenCalledWith('s1', 's2');
    expect(wrapper.get('.relabel-panel').text()).toContain('S02-B01');
  });
});

describe('adding shelves and boxes', () => {
  it('shows a failure to add a shelf in the page and keeps what was typed', async () => {
    locationsService.createShelf.mockRejectedValue({ response: { status: 409, data: { error: 'Request conflicts with existing data' } } });
    const wrapper = await mountView('New location');
    await wrapper.get('input[placeholder^="Location code"]').setValue('S01');
    await wrapper.get('input[placeholder="Description (e.g., Garage)"]').setValue('Dup');
    await wrapper.get('button.btn-primary').trigger('click');
    await flushPromises();
    expect(toastTexts(wrapper)).toEqual(['Request conflicts with existing data']);
    expect(wrapper.get('input[placeholder^="Location code"]').element.value).toBe('S01');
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
    await wrapper.get('input[placeholder^="Container name"]').setValue('Screws');
    await wrapper.get('button.btn-primary').trigger('click');
    await flushPromises();
    expect(locationsService.createBox).toHaveBeenCalledExactlyOnceWith('s2', null, 'Screws', '', 't1');
    expect(wrapper.get('input[placeholder^="Container name"]').element.value).toBe('');
  });

  it('opens a newly added shelf', async () => {
    locationsService.createShelf.mockResolvedValue({ data: { id: 's3' } });
    locationsService.getShelves
      .mockResolvedValueOnce({ data: SHELVES })
      .mockResolvedValueOnce({ data: [...SHELVES, { id: 's3', shelf_code: 'S03', location: 'Garage' }] });
    const wrapper = await mountView('New location');
    await wrapper.get('input[placeholder^="Location code"]').setValue('S03');
    await wrapper.get('input[placeholder="Description (e.g., Garage)"]').setValue('Garage');
    await wrapper.get('button.btn-primary').trigger('click');
    await flushPromises();
    expect(wrapper.get('.manage-section h2').text()).toContain('S03');
  });

  it('adds a shelf and clears the form on success', async () => {
    const wrapper = await mountView('New location');
    await wrapper.get('input[placeholder^="Location code"]').setValue('S03');
    await wrapper.get('input[placeholder="Description (e.g., Garage)"]').setValue('Garage');
    await wrapper.get('button.btn-primary').trigger('click');
    await flushPromises();
    expect(locationsService.createShelf).toHaveBeenCalledWith('S03', 'Garage', '');
    expect(wrapper.get('input[placeholder^="Location code"]').element.value).toBe('');
    expect(toastTexts(wrapper)).toEqual([]);
  });
});

describe('with read-only access', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    locationsService.getShelves.mockResolvedValue({ data: SHELVES });
    locationsService.getBoxes.mockResolvedValue({ data: BOXES });
    containerTypesService.getAll.mockResolvedValue({ data: TYPES });
    useAuth().state.access = 'read';
  });
  afterEach(() => resetAuth());

  it('lets a reader look at shelves and boxes but offers no way to change them', async () => {
    const wrapper = mountWithHost(LocationsManageView);
    await flushPromises();
    expect(wrapper.get('#shelf-select').text()).not.toContain('New location');
    await pickShelf(wrapper, 'S01');
    expect(wrapper.text()).toContain('S01-B01');
    expect(wrapper.find('button[title="Edit"]').exists()).toBe(false);
    expect(wrapper.find('button[title="Delete"]').exists()).toBe(false);
    expect(wrapper.find('button[title="Move to another location"]').exists()).toBe(false);
    expect(wrapper.find('button[title="Move all containers to another location"]').exists()).toBe(false);
    expect(wrapper.text()).not.toContain('Add Container');
    // Types are listed but cannot be changed
    expect(wrapper.text()).toContain('Trays');
    expect(wrapper.find('button[aria-label="Edit type Trays"]').exists()).toBe(false);
    expect(wrapper.find('input[aria-label="New type letter"]').exists()).toBe(false);
  });
});

describe('container types', () => {
  it('lists the types with their letters and how many containers use them', async () => {
    const wrapper = await mountView();
    const section = wrapper.get('section[aria-label="Container types"]');
    expect(section.findAll('.manage-item').map((item) => item.text())).toEqual([
      expect.stringContaining('BBoxes1 container'),
      expect.stringContaining('TTrays0 containers')
    ]);
  });

  it('adds a type and reloads the list', async () => {
    const wrapper = await mountView();
    const add = wrapper.get('section[aria-label="Container types"] button.btn-primary');
    expect(add.attributes('disabled')).toBeDefined();
    await wrapper.get('input[aria-label="New type letter"]').setValue('D');
    await wrapper.get('input[aria-label="New type name"]').setValue(' Drawers ');
    await add.trigger('click');
    await flushPromises();
    expect(containerTypesService.create).toHaveBeenCalledExactlyOnceWith({ code: 'D', name: 'Drawers' });
    expect(containerTypesService.getAll).toHaveBeenCalledTimes(2);
    expect(wrapper.get('input[aria-label="New type name"]').element.value).toBe('');
  });

  it('renames a type and its letter, and says that existing IDs stay', async () => {
    const wrapper = await mountView();
    await wrapper.get('button[aria-label="Edit type Trays"]').trigger('click');
    expect(wrapper.text()).toContain('only affects containers you add from now on');
    await wrapper.get('input[aria-label="Type letter"]').setValue('R');
    await wrapper.get('input[aria-label="Type name"]').setValue('Racks');
    await wrapper.get('button[aria-label="Save type Trays"]').trigger('click');
    await flushPromises();
    expect(containerTypesService.update).toHaveBeenCalledExactlyOnceWith('t2', { code: 'R', name: 'Racks' });
    expect(wrapper.find('input[aria-label="Type letter"]').exists()).toBe(false);
  });

  it('cancels an edit without saving', async () => {
    const wrapper = await mountView();
    await wrapper.get('button[aria-label="Edit type Boxes"]').trigger('click');
    await wrapper.get('button[title="Cancel"]').trigger('click');
    expect(containerTypesService.update).not.toHaveBeenCalled();
    expect(wrapper.find('input[aria-label="Type name"]').exists()).toBe(false);
  });

  it('puts a type up or down in the list', async () => {
    const wrapper = await mountView();
    expect(wrapper.get('button[aria-label="Move type Boxes up"]').attributes('disabled')).toBeDefined();
    expect(wrapper.get('button[aria-label="Move type Trays down"]').attributes('disabled')).toBeDefined();
    await wrapper.get('button[aria-label="Move type Trays up"]').trigger('click');
    await flushPromises();
    expect(containerTypesService.reorder).toHaveBeenCalledExactlyOnceWith(['t2', 't1']);
  });

  it('deletes a type only after confirmation', async () => {
    const wrapper = await mountView();
    const button = wrapper.get('button[aria-label="Delete type Trays"]');
    await button.trigger('click');
    expect(confirmDialog(wrapper).text()).toContain('Delete the type "Trays"?');
    await cancelButton(wrapper).trigger('click');
    await flushPromises();
    expect(containerTypesService.remove).not.toHaveBeenCalled();
    await button.trigger('click');
    await confirmButton(wrapper).trigger('click');
    await flushPromises();
    expect(containerTypesService.remove).toHaveBeenCalledExactlyOnceWith('t2');
  });

  it('shows what the server says when a type cannot be added, saved, ordered or deleted', async () => {
    const wrapper = await mountView();
    for (const name of ['create', 'update', 'reorder', 'remove']) containerTypesService[name].mockRejectedValue({ response: { data: { error: `Cannot ${name}.` } } });
    await wrapper.get('input[aria-label="New type letter"]').setValue('T');
    await wrapper.get('input[aria-label="New type name"]').setValue('Again');
    await wrapper.get('section[aria-label="Container types"] button.btn-primary').trigger('click');
    await flushPromises();
    await wrapper.get('button[aria-label="Edit type Boxes"]').trigger('click');
    await wrapper.get('button[aria-label="Save type Boxes"]').trigger('click');
    await flushPromises();
    await wrapper.get('button[aria-label="Move type Trays up"]').trigger('click');
    await flushPromises();
    await wrapper.get('button[aria-label="Delete type Trays"]').trigger('click');
    await confirmButton(wrapper).trigger('click');
    await flushPromises();
    expect(toastTexts(wrapper)).toHaveLength(4);
    expect(toastTexts(wrapper)).toEqual(['Cannot create.', 'Cannot update.', 'Cannot reorder.', 'Cannot remove.']);
  });

  it('adds a container of the chosen type and previews the ID the server will give it', async () => {
    const wrapper = await mountView('S02');
    expect(wrapper.get('.hint').text()).toContain('S02-B01');
    const select = wrapper.get('select[aria-label="Container type"]');
    expect(select.findAll('option').map((o) => o.text())).toEqual(['B – Boxes', 'T – Trays']);
    await select.setValue('t2');
    await flushPromises();
    expect(wrapper.get('.hint').text()).toContain('S02-T01');
    await wrapper.get('button.btn-primary').trigger('click');
    await flushPromises();
    expect(locationsService.createBox).toHaveBeenCalledExactlyOnceWith('s2', null, '', '', 't2');
  });

  it('shows the type of a container', async () => {
    const wrapper = await mountView('S01');
    expect(wrapper.text()).toContain('Boxes · Big Box');
  });

  it('keeps the ID when the type of a container changes, unless renaming is chosen', async () => {
    const wrapper = await mountView('S01');
    await wrapper.get('button[aria-label="Edit container S01-B01"]').trigger('click');
    expect(wrapper.find('.type-change').exists()).toBe(false);
    await wrapper.get('.edit-row select[aria-label="Container type"]').setValue('t2');
    const choice = wrapper.get('.type-change');
    expect(choice.text()).toContain('Keep the ID S01-B01');
    expect(choice.find('.warning').exists()).toBe(false);
    await wrapper.get('button[aria-label="Save container S01-B01"]').trigger('click');
    await flushPromises();
    expect(locationsService.updateBox).toHaveBeenLastCalledWith('b1', { box_name: 'Big Box', box_type: '', type_id: 't2', rename_id: false });

    await wrapper.get('button[aria-label="Edit container S01-B01"]').trigger('click');
    await wrapper.get('.edit-row select[aria-label="Container type"]').setValue('t2');
    const rename = wrapper.get('.type-change');
    await rename.findAll('input[type="radio"]')[1].setValue(true);
    expect(rename.get('.warning').text()).toContain('printed label and NFC sticker');
    await wrapper.get('button[aria-label="Save container S01-B01"]').trigger('click');
    await flushPromises();
    expect(locationsService.updateBox).toHaveBeenLastCalledWith('b1', { box_name: 'Big Box', box_type: '', type_id: 't2', rename_id: true });
  });
});
