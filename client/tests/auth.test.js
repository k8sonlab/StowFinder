import { beforeEach, describe, expect, it, vi } from 'vitest';
import { authService, setUnauthorizedHandler } from '../src/services/api.js';
import { initAuth, loadSession, markSignedOut, resetAuth, signIn, signOut, useAuth } from '../src/composables/useAuth.js';

vi.mock('../src/services/api.js', () => ({
  authService: { getSession: vi.fn(), login: vi.fn(), logout: vi.fn() },
  setUnauthorizedHandler: vi.fn()
}));

const session = (overrides = {}) => ({ data: { login_enabled: true, anonymous_access: 'write', access: 'write', user: { id: 'u1', username: 'ann', role: 'write' }, ...overrides } });

beforeEach(() => {
  vi.resetAllMocks();
  resetAuth();
});

describe('useAuth', () => {
  it('starts open until the server answers, and then follows what it says', async () => {
    const auth = useAuth();
    expect(auth.state.loaded).toBe(false);
    expect(auth.needsLogin.value).toBe(false);
    authService.getSession.mockResolvedValue(session());
    await loadSession();
    expect(auth.state.loaded).toBe(true);
    expect(auth.state.user.username).toBe('ann');
    expect(auth.needsLogin.value).toBe(false);
    expect(auth.canWrite.value).toBe(true);
    expect(auth.isAdmin.value).toBe(false);
    expect(auth.isReadOnly.value).toBe(false);
    expect(auth.can('read')).toBe(true);
    expect(auth.can('admin')).toBe(false);
  });

  it('needs a sign-in when login is on and nobody is signed in', async () => {
    authService.getSession.mockResolvedValue(session({ user: null, access: 'none' }));
    await loadSession();
    const auth = useAuth();
    expect(auth.needsLogin.value).toBe(true);
    expect(auth.canWrite.value).toBe(false);
  });

  it('knows a read-only visitor', async () => {
    authService.getSession.mockResolvedValue(session({ login_enabled: false, user: null, access: 'read' }));
    await loadSession();
    expect(useAuth().isReadOnly.value).toBe(true);
    expect(useAuth().canWrite.value).toBe(false);
  });

  it('keeps going when the server cannot be reached', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    authService.getSession.mockRejectedValue(new Error('offline'));
    await loadSession();
    expect(useAuth().state.loaded).toBe(true);
    expect(error).toHaveBeenCalled();
    error.mockRestore();
  });

  it('signs in and out, then asks the server who we are', async () => {
    authService.login.mockResolvedValue({});
    authService.logout.mockResolvedValue({});
    authService.getSession.mockResolvedValue(session());
    await signIn('ann', 'a good password');
    expect(authService.login).toHaveBeenCalledWith('ann', 'a good password');
    expect(useAuth().state.user.username).toBe('ann');
    authService.getSession.mockResolvedValue(session({ user: null, access: 'none' }));
    await signOut();
    expect(authService.logout).toHaveBeenCalled();
    expect(useAuth().needsLogin.value).toBe(true);
  });

  it('shows the sign-in page as soon as the server ends the session', async () => {
    authService.getSession.mockResolvedValue(session());
    await loadSession();
    initAuth();
    expect(setUnauthorizedHandler).toHaveBeenCalledWith(markSignedOut);
    markSignedOut();
    expect(useAuth().needsLogin.value).toBe(true);
    expect(useAuth().state.access).toBe('none');
  });
});
