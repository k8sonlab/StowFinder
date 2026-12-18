import { computed, reactive } from 'vue';
import { authService, setUnauthorizedHandler } from '../services/api.js';

const RANK = { none: 0, read: 1, write: 2, admin: 3 };

// Until the server answers, assume the open default; the server enforces the real rules either way
const NO_OIDC = { enabled: false, provider: null, linked_email: null };
const state = reactive({ loaded: false, login_enabled: false, needs_setup: false, anonymous_access: 'admin', access: 'admin', user: null, oidc: { ...NO_OIDC } });

export async function loadSession() {
  try {
    const { data } = await authService.getSession();
    Object.assign(state, { oidc: { ...NO_OIDC } }, data);
  } catch (error) {
    console.error('Could not load the session:', error);
  } finally {
    state.loaded = true;
  }
}

export async function signIn(username, password) {
  await authService.login(username, password);
  await loadSession();
}

// First run: create the first administrator; the server signs them in and turns login on
export async function createFirstAdmin(username, password) {
  await authService.setup(username, password);
  await loadSession();
}

export async function signOut() {
  await authService.logout();
  await loadSession();
}

// The server rejected a request for lack of a session: show the sign-in page without waiting for a reload
export function markSignedOut() {
  state.user = null;
  state.access = 'none';
  state.login_enabled = true;
}

export function initAuth() {
  setUnauthorizedHandler(markSignedOut);
}

export function resetAuth() {
  Object.assign(state, { loaded: false, login_enabled: false, needs_setup: false, anonymous_access: 'admin', access: 'admin', user: null, oidc: { ...NO_OIDC } });
}

export function useAuth() {
  const can = (level) => RANK[state.access] >= RANK[level];
  return {
    state,
    needsLogin: computed(() => state.loaded && state.login_enabled && !state.user),
    canWrite: computed(() => can('write')),
    isAdmin: computed(() => can('admin')),
    isReadOnly: computed(() => state.loaded && state.access === 'read'),
    can
  };
}
