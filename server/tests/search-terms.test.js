import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MAX_SEARCH_TERMS, searchTerms } from '../utils/searchTerms.js';

test('words are separated by spaces and "quoted text" stays together', () => {
  assert.deepEqual(searchTerms('m3 bolt'), ['m3', 'bolt']);
  assert.deepEqual(searchTerms('  m3    bolt  '), ['m3', 'bolt']);
  assert.deepEqual(searchTerms('"flat head" m3'), ['flat head', 'm3']);
  assert.deepEqual(searchTerms('m3 "flat head"'), ['m3', 'flat head']);
  assert.deepEqual(searchTerms('"  padded  "'), ['padded']);
  assert.deepEqual(searchTerms('m3"flat head"'), ['m3', 'flat head']);
  assert.deepEqual(searchTerms('m3"flat head'), ['m3', 'flat head']);
});

test('an unclosed quote takes the rest, empty and missing text give nothing', () => {
  assert.deepEqual(searchTerms('m3 "flat head'), ['m3', 'flat head']);
  assert.deepEqual(searchTerms('""'), []);
  assert.deepEqual(searchTerms('" "'), []);
  assert.deepEqual(searchTerms(''), []);
  assert.deepEqual(searchTerms(undefined), []);
  assert.deepEqual(searchTerms(42), []);
});

test('the number of terms is limited', () => {
  const many = Array.from({ length: 30 }, (_, index) => `w${index}`).join(' ');
  assert.equal(searchTerms(many).length, MAX_SEARCH_TERMS);
});
