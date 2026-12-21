// Splits search text into terms: words separated by spaces, and "quoted text" kept together as one phrase.
// An opening quote without a closing one takes the rest of the text as a phrase. Empty terms are dropped.
export const MAX_SEARCH_TERMS = 10;

export function searchTerms(text) {
  if (typeof text !== 'string') return [];
  const terms = [];
  const pattern = /"([^"]*)(?:"|$)|([^\s"]+)/g;
  for (const match of text.matchAll(pattern)) {
    const term = (match[1] ?? match[2] ?? '').trim();
    if (term) terms.push(term);
    if (terms.length === MAX_SEARCH_TERMS) break;
  }
  return terms;
}
