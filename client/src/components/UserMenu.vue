<template>
  <div ref="root" class="user-menu">
    <button
      ref="toggle"
      type="button"
      class="user-toggle"
      :class="{ open, active, signed: Boolean(auth.user) }"
      :aria-label="auth.user ? `Account of ${shownName}` : 'Account'"
      aria-haspopup="true"
      :aria-expanded="open"
      aria-controls="user-panel"
      @click="open = !open"
    >
      <span v-if="auth.user" class="initial" aria-hidden="true">{{ initial }}</span>
      <AppIcon v-else name="user" />
    </button>

    <div v-if="open" id="user-panel" class="user-panel">
      <div class="user-info">
        <template v-if="auth.user">
          <p class="user-name">{{ shownName }}</p>
          <p v-if="auth.user.display_name" class="user-level">{{ auth.user.username }} · {{ LEVEL_LABELS[auth.user.role] }} access</p>
          <p v-else class="user-level">{{ LEVEL_LABELS[auth.user.role] }} access</p>
        </template>
        <template v-else>
          <p class="user-name">Not signed in</p>
          <p class="user-level">{{ auth.login_enabled ? 'Sign in to continue' : `Visitors have ${LEVEL_LABELS[auth.access].toLowerCase()} access` }}</p>
        </template>
      </div>

      <hr />
      <router-link v-if="auth.user" :to="{ name: 'account' }" class="user-link" exact-active-class="current" @click="close()">
        <AppIcon name="user" />
        My account
      </router-link>
      <router-link v-if="isAdmin" :to="{ name: 'settings' }" class="user-link" exact-active-class="current" @click="close()">
        <AppIcon name="sliders" />
        Settings
      </router-link>
      <router-link v-if="!auth.user" :to="{ name: 'login' }" class="user-link" exact-active-class="current" @click="close()">
        <AppIcon name="move" />
        Sign in
      </router-link>
      <button v-if="auth.user" type="button" class="user-link" @click="leave">
        <AppIcon name="move" />
        Sign out
      </button>
    </div>
  </div>
</template>

<script setup>
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import AppIcon from './AppIcon.vue';
import { signOut, useAuth } from '../composables/useAuth.js';
import { notifyError } from '../composables/useNotifications.js';

defineProps({
  // Highlights the circle while the settings or sign-in page is open
  active: { type: Boolean, default: false }
});

const LEVEL_LABELS = { none: 'No', read: 'Read', write: 'Write', admin: 'Admin' };

const { state: auth, isAdmin } = useAuth();
const route = useRoute();
const open = ref(false);
const root = ref(null);
const toggle = ref(null);
const shownName = computed(() => auth.user?.display_name || auth.user?.username || '');
const initial = computed(() => (shownName.value || '?').slice(0, 1).toUpperCase());

const close = (returnFocus = false) => {
  open.value = false;
  if (returnFocus) toggle.value?.focus();
};

const leave = async () => {
  try {
    await signOut();
    close();
  } catch {
    notifyError('Could not sign out.');
  }
};

const onOutsideClick = (event) => {
  if (open.value && root.value && !root.value.contains(event.target)) close();
};
const onKeydown = (event) => {
  if (open.value && event.key === 'Escape') close(true);
};

watch(() => route.fullPath, () => close());
onMounted(() => {
  document.addEventListener('click', onOutsideClick);
  document.addEventListener('keydown', onKeydown);
});
onBeforeUnmount(() => {
  document.removeEventListener('click', onOutsideClick);
  document.removeEventListener('keydown', onKeydown);
});
</script>

<style scoped>
.user-menu {
  position: relative;
  margin-bottom: 0.6rem;
}

.user-toggle {
  display: grid;
  place-items: center;
  width: 40px;
  height: 40px;
  background: var(--surface-2);
  color: var(--text-muted);
  border: 1px solid transparent;
  border-radius: 999px;
  font: inherit;
  cursor: pointer;
}

.user-toggle.signed {
  color: white;
  background: var(--accent-solid);
}

.user-toggle:hover {
  border-color: var(--border-strong);
}

.user-toggle.open,
.user-toggle.active {
  border-color: var(--accent);
}

.initial {
  font-weight: 700;
  font-size: 1rem;
}

.user-panel {
  position: absolute;
  right: 0;
  top: calc(100% + 6px);
  z-index: 50;
  width: min(250px, calc(100vw - 2rem));
  padding: 0.4rem;
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: var(--radius);
  box-shadow: var(--shadow-lg);
}

.user-info {
  padding: 0.4rem 0.7rem;
}

.user-name {
  margin: 0;
  font-weight: 600;
  overflow-wrap: anywhere;
}

.user-level {
  margin: 0.1rem 0 0;
  color: var(--text-muted);
  font-size: 0.8rem;
}

.user-link {
  display: flex;
  align-items: center;
  gap: 0.7rem;
  min-height: 44px;
  padding: 0 0.7rem;
  border-radius: var(--radius-sm);
  color: var(--text);
  text-decoration: none;
  font-size: 0.92rem;
}

.user-link:hover {
  background: var(--surface-2);
}

button.user-link {
  width: 100%;
  background: none;
  border: none;
  font-family: inherit;
  cursor: pointer;
  text-align: left;
}

.user-link.current {
  color: var(--accent);
  background: var(--accent-soft);
}

hr {
  margin: 0.35rem 0;
  border: 0;
  border-top: 1px solid var(--border);
}
</style>
