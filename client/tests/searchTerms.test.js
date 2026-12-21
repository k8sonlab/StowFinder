import { describe, it, expect } from 'vitest';
import { searchTerms } from '../src/utils/searchTerms.js';

describe('searchTerms', () => {
  it('splits on spaces and keeps quoted phrases whole', () => {
    expect(searchTerms('  a   b ')).toEqual(['a', 'b']);
    expect(searchTerms('a "b c" d')).toEqual(['a', 'b c', 'd']);
  });
  it('takes the rest after an unclosed quote and drops empty terms', () => {
    expect(searchTerms('a "b c')).toEqual(['a', 'b c']);
    expect(searchTerms('""')).toEqual([]);
  });
  it('starts a phrase at a quote in the middle of a word', () => {
    expect(searchTerms('m3"flat head"')).toEqual(['m3', 'flat head']);
    expect(searchTerms('m3"flat head')).toEqual(['m3', 'flat head']);
  });
  it('handles non-strings', () => {
    expect(searchTerms(undefined)).toEqual([]);
    expect(searchTerms(5)).toEqual([]);
  });
});
