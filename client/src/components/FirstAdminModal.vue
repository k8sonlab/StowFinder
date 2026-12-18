<template>
  <ModalShell title="Create the first administrator" @close="emit('close')">
    <form class="first-admin" @submit.prevent="submit">
      <p class="help">No accounts exist yet, so anyone who can reach this page can change everything. Create an administrator and sign-in will be switched on. You can add more accounts in Settings.</p>

      <label for="first-admin-username">Username</label>
      <input id="first-admin-username" v-model="username" autocomplete="username" autocapitalize="none" spellcheck="false" required />

      <label for="first-admin-password">Password</label>
      <input id="first-admin-password" v-model="password" type="password" autocomplete="new-password" minlength="8" required />

      <label for="first-admin-confirm">Repeat the password</label>
      <input id="first-admin-confirm" v-model="confirm" type="password" autocomplete="new-password" required />

      <p v-if="error" class="error" role="alert">{{ error }}</p>

      <div class="actions">
        <button type="button" class="btn-secondary" @click="emit('close')">Not now</button>
        <button type="submit" class="btn-primary" :disabled="busy">{{ busy ? 'Creating…' : 'Create administrator' }}</button>
      </div>
    </form>
  </ModalShell>
</template>

<script setup>
import { ref } from 'vue';
import ModalShell from './ModalShell.vue';
import { createFirstAdmin } from '../composables/useAuth.js';
import { errorMessage } from '../composables/useNotifications.js';

const emit = defineEmits(['close', 'created']);
const username = ref('');
const password = ref('');
const confirm = ref('');
const error = ref('');
const busy = ref(false);

async function submit() {
  error.value = '';
  if (password.value !== confirm.value) {
    error.value = 'The two passwords do not match.';
    return;
  }
  busy.value = true;
  try {
    await createFirstAdmin(username.value.trim(), password.value);
    emit('created');
  } catch (failure) {
    error.value = errorMessage(failure, 'Could not create the account.');
  } finally {
    busy.value = false;
  }
}
</script>

<style scoped>
.first-admin {
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
}

.help {
  margin: 0 0 0.5rem;
  color: var(--text-muted);
  font-size: 0.9rem;
}

label {
  font-size: 0.85rem;
  font-weight: 600;
}

input {
  padding: 0.75rem;
  border: 1px solid var(--border);
  border-radius: 4px;
  font: inherit;
  background: var(--surface);
  color: var(--text);
}

input:focus {
  outline: none;
  border-color: var(--accent);
}

.error {
  margin: 0.25rem 0;
  padding: 0.5rem 0.75rem;
  color: var(--danger);
  background: var(--danger-soft);
  border-radius: var(--radius-sm);
  font-size: 0.9rem;
}

.actions {
  display: flex;
  justify-content: flex-end;
  gap: 0.5rem;
  margin-top: 0.5rem;
}

.actions button {
  padding: 0.6rem 1rem;
  border-radius: 4px;
  font: inherit;
  cursor: pointer;
}

.btn-primary {
  color: white;
  background: var(--accent-solid);
  border: none;
}

.btn-primary:hover {
  background: var(--accent-solid-hover);
}

.btn-secondary {
  color: var(--text);
  background: var(--surface);
  border: 1px solid var(--border);
}
</style>
