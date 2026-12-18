<template>
  <div class="settings-view">
    <section v-if="isAdmin" class="card" aria-labelledby="access-heading">
      <h2 id="access-heading">Access</h2>
      <label class="switch">
        <input type="checkbox" role="switch" :checked="settings.login_enabled" :disabled="busy || !canTurnLoginOn" @change="setLogin($event)" />
        <span>Require login</span>
      </label>
      <p v-if="!settings.login_enabled && !hasAdmin" class="muted">Create an administrator account below before you can turn login on.</p>
      <p v-else-if="settings.login_enabled" class="muted">Everyone must sign in with an account. The access level of the account decides what they can do.</p>

      <fieldset v-if="!settings.login_enabled" class="stack">
        <legend>Without login, anyone who can reach this site may</legend>
        <label class="option">
          <input type="radio" name="anonymous" value="read" :checked="settings.anonymous_access === 'read'" :disabled="busy" @change="setAnonymous('read')" />
          <span><strong>Only look.</strong> Changing anything needs an account with write access.</span>
        </label>
        <label class="option">
          <input type="radio" name="anonymous" value="write" :checked="settings.anonymous_access === 'write'" :disabled="busy" @change="setAnonymous('write')" />
          <span><strong>Look and change inventory.</strong> Settings, accounts and backups need an administrator account.</span>
        </label>
        <label class="option">
          <input type="radio" name="anonymous" value="admin" :checked="settings.anonymous_access === 'admin'" :disabled="busy" @change="setAnonymous('admin')" />
          <span><strong>Full control</strong>, including settings, accounts and backups. This is how the app worked before login existed.</span>
        </label>
      </fieldset>
    </section>

    <section v-if="isAdmin" class="card" aria-labelledby="accounts-heading">
      <h2 id="accounts-heading">Accounts</h2>
      <p class="muted">Read: look only. Write: also add, change and delete inventory. Admin: also manage accounts, settings and backups.</p>

      <p v-if="!users.length" class="muted">No accounts yet.</p>
      <ul v-else class="users">
        <li v-for="user in users" :key="user.id" class="user" :class="{ disabled: user.disabled }">
          <div class="who">
            <strong>{{ user.username }}</strong>
            <span v-if="user.disabled" class="tag">disabled</span>
            <span v-if="user.id === auth.user?.id" class="tag">you</span>
            <span v-if="user.google_email !== null && user.google_email !== undefined" class="tag">{{ auth.oidc.provider }}: {{ user.google_email || 'linked' }}</span>
          </div>
          <select :value="user.role" :aria-label="`Access level of ${user.username}`" :disabled="busy" @change="changeRole(user, $event.target.value)">
            <option v-for="role in ROLES" :key="role" :value="role">{{ LEVEL_LABELS[role] }}</option>
          </select>
          <div class="row actions">
            <button type="button" class="btn-secondary" :disabled="busy" @click="resetPassword(user)">Reset password</button>
            <button v-if="user.google_email !== null && user.google_email !== undefined" type="button" class="btn-secondary" :disabled="busy" @click="unlinkUserGoogle(user)">Unlink {{ auth.oidc.provider }}</button>
            <button type="button" class="btn-secondary" :disabled="busy" @click="toggleDisabled(user)">{{ user.disabled ? 'Enable' : 'Disable' }}</button>
            <button type="button" class="btn-danger" :disabled="busy" :aria-label="`Delete account ${user.username}`" @click="removeUser(user)">Delete</button>
          </div>
        </li>
      </ul>

      <form class="stack add" @submit.prevent="addUser">
        <h3>Add an account</h3>
        <label for="new-username">Username</label>
        <input id="new-username" v-model="draft.username" autocomplete="off" autocapitalize="none" spellcheck="false" required />
        <label for="new-user-password">Password (at least {{ PASSWORD_MIN }} characters)</label>
        <input id="new-user-password" v-model="draft.password" type="password" autocomplete="new-password" :minlength="PASSWORD_MIN" required />
        <label for="new-user-role">Access level</label>
        <select id="new-user-role" v-model="draft.role">
          <option v-for="role in ROLES" :key="role" :value="role">{{ LEVEL_LABELS[role] }}</option>
        </select>
        <button type="submit" class="btn-primary" :disabled="busy">Add account</button>
      </form>
    </section>

    <section v-if="auth.user" class="card" aria-labelledby="account-heading">
      <h2 id="account-heading">My account</h2>
      <p class="muted">Signed in as <strong>{{ auth.user.username }}</strong> ({{ LEVEL_LABELS[auth.user.role] }}). This device stays signed in for up to {{ SESSION_DAYS }} days of use.</p>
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

    <p v-if="!auth.user && !isAdmin" class="muted">Sign in to see your account and settings.</p>
  </div>
</template>

<script setup>
import { computed, onMounted, reactive, ref } from 'vue';
import { useRoute } from 'vue-router';
import { googleMessage } from '../utils/googleMessages.js';
import { settingsService, usersService, authService } from '../services/api.js';
import { loadSession, signOut, useAuth } from '../composables/useAuth.js';
import { confirmAction, errorMessage, notifyError, notifyInfo } from '../composables/useNotifications.js';

const ROLES = ['read', 'write', 'admin'];
const LEVEL_LABELS = { read: 'Read', write: 'Write', admin: 'Admin' };
const PASSWORD_MIN = 10;
const SESSION_DAYS = 90;

const { state: auth, isAdmin } = useAuth();
const route = useRoute();
// Back from the provider after trying to link: say how it went
const googleNotice = computed(() => {
  if (route.query.oidc === 'linked') return { type: 'good', text: 'Your account is linked.' };
  return route.query.oidc_error ? { type: 'bad', text: googleMessage(route.query.oidc_error) } : null;
});
const users = ref([]);
const settings = reactive({ login_enabled: false, anonymous_access: 'write' });
const busy = ref(false);
const draft = reactive({ username: '', password: '', role: 'write' });
const passwords = reactive({ current: '', next: '' });

const hasAdmin = computed(() => users.value.some((user) => user.role === 'admin' && !user.disabled));
const canTurnLoginOn = computed(() => settings.login_enabled || hasAdmin.value);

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

async function load() {
  if (!isAdmin.value) return;
  try {
    const [loadedUsers, loadedSettings] = await Promise.all([usersService.getAll(), settingsService.get()]);
    users.value = loadedUsers.data;
    Object.assign(settings, loadedSettings.data);
  } catch (error) {
    notifyError(errorMessage(error, 'Could not load the settings.'));
  }
}

async function saveSettings(change, message) {
  const ok = await run(async () => {
    const { data } = await settingsService.update(change);
    Object.assign(settings, data);
    await loadSession();
  }, 'Could not save the setting.');
  if (ok) notifyInfo(message);
  else await load();
}

const setLogin = async (event) => {
  const enabled = event.target.checked;
  if (enabled && !(await confirmAction({
    title: 'Turn login on?',
    message: auth.user ? 'Everyone will need an account to use the inventory.' : 'Everyone, including you, will need to sign in. Make sure you know the password of an administrator account.',
    confirmLabel: 'Turn on', danger: false
  }))) {
    event.target.checked = false; // the switch must not stay on when login was not turned on
    return;
  }
  await saveSettings({ login_enabled: enabled }, enabled ? 'Login is now required.' : 'Login is now off.');
};
const setAnonymous = (level) => saveSettings({ anonymous_access: level }, 'Access without login updated.');

async function addUser() {
  const ok = await run(async () => {
    await usersService.create({ username: draft.username, password: draft.password, role: draft.role });
    draft.username = '';
    draft.password = '';
    await load();
  }, 'Could not add the account.');
  if (ok) notifyInfo('Account added.');
}

const changeRole = async (user, role) => {
  await run(() => usersService.update(user.id, { role }), 'Could not change the access level.');
  await load();
  if (user.id === auth.user?.id) await loadSession();
};

async function toggleDisabled(user) {
  await run(() => usersService.update(user.id, { disabled: !user.disabled }), 'Could not update the account.');
  await load();
}

async function resetPassword(user) {
  const password = window.prompt(`New password for ${user.username} (at least ${PASSWORD_MIN} characters). They are signed out everywhere.`);
  if (!password) return;
  const ok = await run(() => usersService.update(user.id, { password }), 'Could not reset the password.');
  if (ok) notifyInfo(`Password for ${user.username} changed.`);
}

async function removeUser(user) {
  if (!(await confirmAction({ title: `Delete account ${user.username}?`, message: 'They are signed out immediately. Inventory data is not affected.' }))) return;
  await run(() => usersService.delete(user.id), 'Could not delete the account.');
  await load();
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

async function unlinkUserGoogle(user) {
  const ok = await run(() => usersService.unlinkGoogle(user.id), 'Could not unlink the account.');
  if (ok) notifyInfo(`${user.username} can no longer sign in with ${auth.oidc.provider}.`);
  await load();
}

async function logOut() {
  await run(() => signOut(), 'Could not sign out.');
}

onMounted(load);
</script>

<style scoped>
.settings-view {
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
