import { describe, expect, it } from 'vitest';
import { GOOGLE_MESSAGES, googleMessage } from '../src/utils/googleMessages.js';

describe('googleMessage', () => {
  it('has a plain sentence for every code the server sends', () => {
    for (const code of ['google_off', 'google_failed', 'google_not_linked', 'account_disabled', 'google_taken', 'expired', 'login_first']) {
      expect(GOOGLE_MESSAGES[code]).toMatch(/\S+ \S+/);
      expect(googleMessage(code)).toBe(GOOGLE_MESSAGES[code]);
    }
  });

  it('falls back to a generic message for unknown codes and says nothing without one', () => {
    expect(googleMessage('brand-new-code')).toBe(GOOGLE_MESSAGES.google_failed);
    expect(googleMessage(undefined)).toBe('');
    expect(googleMessage('')).toBe('');
  });
});
