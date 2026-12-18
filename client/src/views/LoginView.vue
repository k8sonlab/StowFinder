<template>
  <section class="login-view">
    <form class="login-card" @submit.prevent="submit">
      <h2>Sign in</h2>
      <p v-if="auth.login_enabled" class="login-help">Enter your account to use the inventory.</p>
      <p v-else class="login-help">Anyone can use this inventory without an account. Sign in to get the access level of your account, for example administrator rights.</p>

      <label for="login-username">Username</label>
      <input id="login-username" v-model="username" autocomplete="username" autocapitalize="none" spellcheck="false" required />

      <label for="login-password">Password</label>
      <input id="login-password" v-model="password" type="password" autocomplete="current-password" required />

      <p v-if="error || redirectError" class="login-error" role="alert">{{ error || redirectError }}</p>
      <button type="submit" class="btn-primary" :disabled="busy">{{ busy ? 'Signing in…' : 'Sign in' }}</button>

      <template v-if="auth.oidc.enabled">
        <p class="login-or">or</p>
        <a class="btn-google" :href="authService.oidcStartUrl('login')">Sign in with {{ auth.oidc.provider }}</a>
      </template>
    </form>
  </section>
</template>

<script setup>
import { computed, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { authService } from '../services/api.js';
import { googleMessage } from '../utils/googleMessages.js';
import { signIn, useAuth } from '../composables/useAuth.js';
import { errorMessage } from '../composables/useNotifications.js';

const { state: auth } = useAuth();
const router = useRouter();
const route = useRoute();
// Coming back from the provider with a problem (for example a Google account that is not linked)
const redirectError = computed(() => googleMessage(route.query.error));
const username = ref('');
const password = ref('');
const error = ref('');
const busy = ref(false);

async function submit() {
  busy.value = true;
  error.value = '';
  try {
    await signIn(username.value.trim(), password.value);
    password.value = '';
    // Leave the sign-in route; when the page is only a gate, the app simply appears
    if (router.currentRoute.value.name === 'login') router.push('/items');
  } catch (failure) {
    error.value = errorMessage(failure, 'Could not sign in.');
  } finally {
    busy.value = false;
  }
}
</script>

<style scoped>
.login-view {
  display: grid;
  place-items: start center;
  padding-top: 2rem;
}

.login-card {
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
  width: min(380px, 100%);
  padding: 1.5rem;
  background: var(--surface);
  border-radius: var(--radius);
  box-shadow: var(--shadow);
}

h2 {
  margin: 0;
}

.login-help {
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

.login-error {
  margin: 0.25rem 0;
  padding: 0.5rem 0.75rem;
  color: var(--danger);
  background: var(--danger-soft);
  border-radius: var(--radius-sm);
  font-size: 0.9rem;
}

.btn-primary {
  margin-top: 0.5rem;
  padding: 0.75rem;
  color: white;
  background: var(--accent-solid);
  border: none;
  border-radius: 4px;
  font: inherit;
  font-weight: 500;
  cursor: pointer;
}

.btn-primary:hover {
  background: var(--accent-solid-hover);
}

.login-or {
  margin: 0.25rem 0;
  text-align: center;
  color: var(--text-muted);
  font-size: 0.85rem;
}

.btn-google {
  display: block;
  padding: 0.75rem;
  text-align: center;
  color: var(--text);
  background: var(--surface-2);
  border: 1px solid var(--border-strong);
  border-radius: 4px;
  text-decoration: none;
  font-weight: 500;
}

.btn-google:hover {
  border-color: var(--accent);
}

.btn-primary:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}
</style>
