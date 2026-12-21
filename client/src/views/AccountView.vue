<template>
  <div class="account-view">
    <section v-if="auth.user" class="card" aria-labelledby="account-heading">
      <h2 id="account-heading">My account</h2>
      <p class="muted">Signed in as <strong>{{ auth.user.username }}</strong> ({{ LEVEL_LABELS[auth.user.role] }}). This device stays signed in for up to {{ SESSION_DAYS }} days of use.</p>
      <form class="stack" @submit.prevent="saveName">
        <label for="display-name">Name</label>
        <input id="display-name" v-model="displayName" type="text" maxlength="100" autocomplete="name" placeholder="How you want to be shown, e.g. Vassilis" />
        <div class="row"><button type="submit" class="btn-primary" :disabled="busy">Save name</button></div>
      </form>

      <div v-if="auth.oidc.enabled" class="stack google">
        <h3>{{ auth.oidc.provider }} sign-in</h3>
        <p v-if="googleNotice" class="notice" :class="googleNotice.type" role="status">{{ googleNotice.text }}</p>
        <template v-if="auth.oidc.linked_email !== null">
          <p class="muted">Linked to <strong>{{ auth.oidc.linked_email || `a ${auth.oidc.provider} account` }}</strong>. You can sign in with it instead of your password.</p>
          <div class="row"><button type="button" class="btn-secondary" :disabled="busy" @click="unlinkGoogle">Unlink</button></div>
        </template>
        <template v-else>
          <p class="muted">Link your {{ auth.oidc.provider }} account to sign in with one click.</p>
          <div class="row"><a class="btn-secondary link" :href="authService.oidcStartUrl('link')">Link {{ auth.oidc.provider }} account</a></div>
        </template>
      </div>

      <form class="stack" @submit.prevent="changePassword">
        <label for="current-password">Current password</label>
        <input id="current-password" v-model="passwords.current" type="password" autocomplete="current-password" required />
        <label for="new-password">New password (at least {{ PASSWORD_MIN }} characters)</label>
        <input id="new-password" v-model="passwords.next" type="password" autocomplete="new-password" :minlength="PASSWORD_MIN" required />
        <p class="muted">Changing the password signs out your other devices.</p>
        <div class="row">
          <button type="submit" class="btn-primary" :disabled="busy">Change password</button>
          <button type="button" class="btn-secondary" @click="logOut">Sign out</button>
        </div>
      </form>
    </section>

    <p v-else class="muted">Sign in to see your account. <router-link :to="{ name: 'login' }">Sign in</router-link></p>
  </div>
</template>

<script setup>
import { computed, reactive, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import { googleMessage } from '../utils/googleMessages.js';
import { authService } from '../services/api.js';
import { loadSession, signOut, useAuth } from '../composables/useAuth.js';
import { errorMessage, notifyError, notifyInfo } from '../composables/useNotifications.js';

const LEVEL_LABELS = { read: 'Read', write: 'Write', admin: 'Admin' };
const PASSWORD_MIN = 10;
const SESSION_DAYS = 90;

const { state: auth } = useAuth();
const route = useRoute();
// Back from the provider after trying to link: say how it went
const googleNotice = computed(() => {
  if (route.query.oidc === 'linked') return { type: 'good', text: 'Your account is linked.' };
  return route.query.oidc_error ? { type: 'bad', text: googleMessage(route.query.oidc_error) } : null;
});
const busy = ref(false);
const passwords = reactive({ current: '', next: '' });
const displayName = ref(auth.user?.display_name || '');
watch(() => auth.user?.display_name, (name) => { displayName.value = name || ''; });

// Runs one action with the buttons disabled, and reports a server refusal in plain words
async function run(action, fallback) {
  busy.value = true;
  try {
    await action();
    return true;
  } catch (error) {
    notifyError(errorMessage(error, fallback));
    return false;
  } finally {
    busy.value = false;
  }
}

async function saveName() {
  const ok = await run(() => authService.updateProfile(displayName.value), 'Could not save the name.');
  if (ok) {
    await loadSession();
    notifyInfo('Name saved.');
  }
}

async function changePassword() {
  const ok = await run(() => authService.changePassword(passwords.current, passwords.next), 'Could not change the password.');
  if (ok) {
    passwords.current = '';
    passwords.next = '';
    notifyInfo('Password changed.');
  }
}

async function unlinkGoogle() {
  const ok = await run(() => authService.unlinkGoogle(), 'Could not unlink the account.');
  if (ok) {
    await loadSession();
    notifyInfo('Unlinked.');
  }
}

async function logOut() {
  await run(() => signOut(), 'Could not sign out.');
}
</script>

<style scoped>
.account-view {
  display: flex;
  flex-direction: column;
  gap: 1.5rem;
  max-width: 800px;
  margin: 0 auto;
}

.card {
  padding: 1.5rem;
  background: var(--surface);
  border-radius: var(--radius);
  box-shadow: var(--shadow);
}

h2 {
  margin: 0 0 0.75rem;
  font-size: 1.2rem;
}

h3 {
  margin: 1rem 0 0;
  font-size: 1rem;
}

.muted {
  margin: 0.25rem 0 0.75rem;
  color: var(--text-muted);
  font-size: 0.9rem;
}

.stack {
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
  border: 0;
  padding: 0;
  margin: 0.75rem 0 0;
}

legend {
  padding: 0;
  margin-bottom: 0.5rem;
  font-weight: 600;
}

label {
  font-size: 0.85rem;
  font-weight: 600;
}

input:not([type='checkbox']):not([type='radio']),
select {
  padding: 0.7rem;
  border: 1px solid var(--border);
  border-radius: 4px;
  font: inherit;
  background: var(--surface);
  color: var(--text);
}

.switch,
.option {
  display: flex;
  align-items: flex-start;
  gap: 0.6rem;
  min-height: 44px;
  align-items: center;
  font-size: 0.95rem;
  font-weight: 500;
}

.option span {
  font-weight: 400;
}

.row {
  display: flex;
  flex-wrap: wrap;
  gap: 0.5rem;
}

.users {
  list-style: none;
  margin: 0;
  padding: 0;
}

.user {
  display: grid;
  grid-template-columns: 1fr auto;
  gap: 0.5rem 1rem;
  align-items: center;
  padding: 0.75rem 0;
  border-top: 1px solid var(--border);
}

.user.disabled .who {
  opacity: 0.6;
}

.actions {
  grid-column: 1 / -1;
}

.tag {
  margin-left: 0.4rem;
  padding: 0.1rem 0.45rem;
  color: var(--text-muted);
  background: var(--surface-2);
  border-radius: 999px;
  font-size: 0.75rem;
}

.btn-primary,
.btn-secondary,
.btn-danger {
  min-height: 40px;
  padding: 0.5rem 1rem;
  border-radius: 4px;
  font: inherit;
  font-weight: 500;
  cursor: pointer;
}

.btn-primary {
  color: white;
  background: var(--accent-solid);
  border: none;
}

.btn-danger {
  color: white;
  background: var(--danger-solid);
  border: none;
}

.btn-secondary {
  color: var(--text);
  background: var(--surface-2);
  border: 1px solid var(--border-strong);
}

a.link {
  display: inline-flex;
  align-items: center;
  text-decoration: none;
}

.notice {
  margin: 0;
  padding: 0.5rem 0.75rem;
  border-radius: var(--radius-sm);
  font-size: 0.9rem;
}

.notice.good {
  color: var(--success);
  background: var(--success-soft);
}

.notice.bad {
  color: var(--danger);
  background: var(--danger-soft);
}

.google {
  padding-bottom: 0.75rem;
  border-bottom: 1px solid var(--border);
}

button:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}
</style>
