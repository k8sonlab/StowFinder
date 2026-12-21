import { afterEach, describe, expect, it } from 'vitest';
import { enableAutoUnmount, mount } from '@vue/test-utils';
import ModalShell from '../src/components/ModalShell.vue';
import NotesModal from '../src/components/NotesModal.vue';
enableAutoUnmount(afterEach);

describe('ModalShell', () => {
  it('is a labelled modal dialog with a title, content and a close button', async () => {
    const wrapper = mount(ModalShell, { props: { title: 'Edit Item' }, slots: { default: '<p class="body">hello</p>' } });
    const box = wrapper.get('.modal-box');
    expect(box.attributes('role')).toBe('dialog');
    expect(box.attributes('aria-modal')).toBe('true');
    expect(box.attributes('aria-label')).toBe('Edit Item');
    expect(wrapper.get('h2').text()).toBe('Edit Item');
    expect(wrapper.get('.body').text()).toBe('hello');
    expect(wrapper.get('.close-btn').attributes('aria-label')).toBe('Close');
    await wrapper.get('.close-btn').trigger('click');
    expect(wrapper.emitted('close')).toHaveLength(1);
  });
});

describe('NotesModal', () => {
  it('shows the notes with their line breaks and closes from either button', async () => {
    const wrapper = mount(NotesModal, { props: { notes: 'one\ntwo' } });
    expect(wrapper.get('.notes-text').text()).toBe('one\ntwo');
    await wrapper.get('.close-btn').trigger('click');
    await wrapper.get('.modal-actions .btn-secondary').trigger('click');
    expect(wrapper.emitted('close')).toHaveLength(2);
  });

  it('renders notes as text, not HTML', () => {
    const wrapper = mount(NotesModal, { props: { notes: '<img src=x onerror=alert(1)>' } });
    expect(wrapper.find('img').exists()).toBe(false);
    expect(wrapper.get('.notes-text').text()).toBe('<img src=x onerror=alert(1)>');
  });
});
