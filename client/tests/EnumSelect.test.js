import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { defineComponent, h, ref } from 'vue';
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import EnumSelect from '../src/components/EnumSelect.vue';
import NotificationHost from '../src/components/NotificationHost.vue';
import { enumsService } from '../src/services/api.js';
import { resetNotifications } from '../src/composables/useNotifications.js';
import { mountWithHost, toastTexts } from './helpers.js';

vi.mock('../src/services/api.js', () => ({ enumsService: { createValue: vi.fn() } }));

enableAutoUnmount(afterEach);

beforeEach(() => {
  vi.clearAllMocks();
  resetNotifications();
  enumsService.createValue.mockResolvedValue({ data: {} });
});

// A form around the select, so Enter would submit it if the component did not stop that
function mountInForm(props = {}) {
  const submitted = vi.fn();
  const created = vi.fn();
  const Host = defineComponent({
    setup() {
      const value = ref(props.initial ?? '');
      return () => h('div', [
        h('form', { onSubmit: (event) => { event.preventDefault(); submitted(); } }, [
          h(EnumSelect, {
            modelValue: value.value,
            'onUpdate:modelValue': (next) => { value.value = next; },
            onCreated: created,
            options: props.options ?? ['Acme', 'Zed'],
            enumType: 'battery_company',
            label: 'Company',
            placeholder: '-- Select Company --',
            'aria-label': 'Company'
          })
        ]),
        h(NotificationHost)
      ]);
    }
  });
  const wrapper = mount(Host, { attachTo: document.body });
  return { wrapper, submitted, created, value: () => wrapper.get('select').element.value };
}

const choose = async (wrapper, value) => {
  await wrapper.get('select').setValue(value);
  await flushPromises();
};
const type = async (wrapper, text) => wrapper.get('input').setValue(text);

describe('EnumSelect', () => {
  it('lists the options, a blank choice and "New entry" right after the blank choice', () => {
    const { wrapper } = mountInForm();
    expect(wrapper.findAll('option').map((option) => option.text())).toEqual(['-- Select Company --', '-- New entry --', 'Acme', 'Zed']);
    expect(wrapper.find('input').exists()).toBe(false);
    expect(wrapper.get('select').attributes('aria-label')).toBe('Company');
  });

  it('picks an ordinary option like any dropdown', async () => {
    const { wrapper, value } = mountInForm();
    await choose(wrapper, 'Zed');
    expect(value()).toBe('Zed');
    expect(wrapper.find('input').exists()).toBe(false);
  });

  it('opens a text box on "New entry", keeping the earlier choice meanwhile', async () => {
    const { wrapper, value } = mountInForm({ initial: 'Acme' });
    await choose(wrapper, '__add_new__');
    expect(wrapper.get('input').element).toBe(document.activeElement);
    expect(value()).toBe('Acme');
  });

  it('saves a new value to the field options, selects it, and tells the form', async () => {
    const { wrapper, created } = mountInForm({ initial: 'Acme' });
    await choose(wrapper, '__add_new__');
    await type(wrapper, '  Energizer ');
    await wrapper.get('.add-confirm').trigger('click');
    await flushPromises();
    expect(enumsService.createValue).toHaveBeenCalledWith('battery_company', 'Energizer');
    expect(created).toHaveBeenCalledWith('Energizer');
    expect(wrapper.find('input').exists()).toBe(false);
    expect(wrapper.getComponent(EnumSelect).props('modelValue')).toBe('Energizer');
  });

  it('adds on Enter without submitting the form around it', async () => {
    const { wrapper, submitted } = mountInForm();
    await choose(wrapper, '__add_new__');
    await type(wrapper, 'Energizer');
    await wrapper.get('input').trigger('keydown.enter');
    await flushPromises();
    expect(enumsService.createValue).toHaveBeenCalledTimes(1);
    expect(submitted).not.toHaveBeenCalled();
  });

  it('cancels with the button or Escape, leaving the choice alone and the Escape to itself', async () => {
    const { wrapper, value } = mountInForm({ initial: 'Zed' });
    await choose(wrapper, '__add_new__');
    await wrapper.get('.add-cancel').trigger('click');
    expect(wrapper.find('input').exists()).toBe(false);
    expect(value()).toBe('Zed');

    await choose(wrapper, '__add_new__');
    await type(wrapper, 'half typed');
    const closeDialog = vi.fn();
    document.addEventListener('keydown', closeDialog);
    await wrapper.get('input').trigger('keydown.esc');
    document.removeEventListener('keydown', closeDialog);
    expect(wrapper.find('input').exists()).toBe(false);
    expect(closeDialog).not.toHaveBeenCalled();
    await choose(wrapper, '__add_new__');
    expect(wrapper.get('input').element.value).toBe('');
    expect(enumsService.createValue).not.toHaveBeenCalled();
  });

  it('uses the existing value when the name is already there, whatever its case', async () => {
    const { wrapper, created } = mountInForm();
    await choose(wrapper, '__add_new__');
    await type(wrapper, 'zED');
    await wrapper.get('.add-confirm').trigger('click');
    await flushPromises();
    expect(enumsService.createValue).not.toHaveBeenCalled();
    expect(created).not.toHaveBeenCalled();
    expect(wrapper.getComponent(EnumSelect).props('modelValue')).toBe('Zed');
  });

  it('does nothing for an empty name', async () => {
    const { wrapper } = mountInForm();
    await choose(wrapper, '__add_new__');
    expect(wrapper.get('.add-confirm').attributes('disabled')).toBeDefined();
    await type(wrapper, '   ');
    await wrapper.get('input').trigger('keydown.enter');
    await flushPromises();
    expect(enumsService.createValue).not.toHaveBeenCalled();
    expect(wrapper.find('input').exists()).toBe(true);
  });

  it('keeps the text box open and explains when the server refuses', async () => {
    enumsService.createValue.mockRejectedValue({ response: { status: 500, data: { error: 'Internal server error' } } });
    const { wrapper, created } = mountInForm();
    await choose(wrapper, '__add_new__');
    await type(wrapper, 'Energizer');
    await wrapper.get('.add-confirm').trigger('click');
    await flushPromises();
    expect(toastTexts(wrapper)).toEqual(['Internal server error']);
    expect(created).not.toHaveBeenCalled();
    expect(wrapper.get('input').element.value).toBe('Energizer');
  });

  it('ignores a second press while the first is being saved', async () => {
    let finish;
    enumsService.createValue.mockReturnValue(new Promise((resolve) => { finish = resolve; }));
    const { wrapper } = mountInForm();
    await choose(wrapper, '__add_new__');
    await type(wrapper, 'Energizer');
    await wrapper.get('input').trigger('keydown.enter');
    await wrapper.get('input').trigger('keydown.enter');
    expect(enumsService.createValue).toHaveBeenCalledTimes(1);
    finish({ data: {} });
    await flushPromises();
  });
});

describe('with its own way of saving a value', () => {
  it('uses the given function instead of the field option list, and keeps the dialog open when it fails', async () => {
    const create = vi.fn().mockResolvedValueOnce({}).mockRejectedValueOnce({ response: { data: { error: 'Nope' } } });
    const wrapper = mountWithHost(EnumSelect, { modelValue: '', options: ['A'], create, label: 'Size' });
    const select = wrapper.get('select');
    await select.setValue(select.findAll('option')[1].element.value);
    await wrapper.get('input').setValue('B');
    await wrapper.get('.add-confirm').trigger('click');
    await flushPromises();
    expect(create).toHaveBeenCalledWith('B');
    expect(enumsService.createValue).not.toHaveBeenCalled();
    expect(wrapper.find('input').exists()).toBe(false);

    await select.setValue(select.findAll('option')[1].element.value);
    await wrapper.get('input').setValue('C');
    await wrapper.get('.add-confirm').trigger('click');
    await flushPromises();
    expect(toastTexts(wrapper)).toEqual(['Nope']);
    expect(wrapper.find('input').exists()).toBe(true);
  });
});
