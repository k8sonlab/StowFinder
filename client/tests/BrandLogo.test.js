import { describe, expect, it } from 'vitest';
import { mount } from '@vue/test-utils';
import BrandLogo from '../src/components/BrandLogo.vue';

describe('BrandLogo', () => {
  it('renders the StowFinder mark as an accessible svg that takes its colours from the theme', () => {
    const wrapper = mount(BrandLogo);
    const svg = wrapper.get('svg.brand-logo');
    expect(svg.attributes('role')).toBe('img');
    expect(svg.attributes('aria-label')).toBe('StowFinder logo');
    expect(svg.findAll('path').every((p) => p.attributes('stroke') === 'currentColor')).toBe(true);
    expect(svg.get('rect').attributes('fill')).toBe('var(--accent)');
  });
});
