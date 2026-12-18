<template>
  <div ref="root" class="settings">
    <button
      ref="toggle"
      type="button"
      class="settings-toggle"
      :class="{ open, active }"
      aria-label="Settings"
      aria-haspopup="true"
      :aria-expanded="open"
      aria-controls="settings-panel"
      @click="open = !open"
    >
      <AppIcon name="cog" />
    </button>

    <div v-if="open" id="settings-panel" class="settings-panel">
      <template v-if="auth.user">
        <p class="settings-heading">Signed in</p>
        <p class="settings-user">{{ auth.user.username }} · {{ auth.user.role }}</p>
      </template>

      <p class="settings-heading">Manage</p>
      <router-link v-for="link in links" :key="link.label" :to="link.to" class="settings-link" exact-active-class="current" @click="close()">
        <AppIcon :name="link.icon" />
        {{ link.label }}
      </router-link>
      <button v-if="auth.user" type="button" class="settings-link" @click="leave">
        <AppIcon name="move" />
        Sign out
      </button>

      <button v-if="canInstall" type="button" class="settings-link install" @click="install">
        <AppIcon name="download" />
        Install app
      </button>

      <hr />
      <p class="settings-heading" id="theme-heading">Theme</p>
      <div class="theme-options" role="radiogroup" aria-labelledby="theme-heading">
        <button
          v-for="option in THEME_OPTIONS"
          :key="option.value"
          type="button"
          role="radio"
          class="theme-option"
          :class="{ on: theme === option.value }"
          :aria-checked="theme === option.value"
          @click="setTheme(option.value)"
        >{{ option.label }}</button>
      </div>

      <hr />
      <p class="settings-version">Inventory Manager · {{ version }}</p>
    </div>
  </div>
</template>

<script setup>
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import AppIcon from './AppIcon.vue';
import { signOut, useAuth } from '../composables/useAuth.js';
import { notifyError } from '../composables/useNotifications.js';
import { useTheme } from '../composables/useTheme.js';
import { useInstallPrompt } from '../composables/useInstallPrompt.js';

defineProps({
  version: { type: String, default: '' },
  // Highlights the cog while one of the pages inside the menu is open
  active: { type: Boolean, default: false }
});

const LINKS = [
  { label: 'Manage Locations', icon: 'pin', to: { name: 'locations' } },
  { label: 'Location photos', icon: 'image', to: { name: 'photos' } },
  { label: 'Categories', icon: 'list', to: { name: 'manage', params: { section: 'categories' } } },
  { label: 'Field options', icon: 'sliders', to: { name: 'manage' } },
  { label: 'Backup & restore', icon: 'download', to: { name: 'manage', params: { section: 'backup' } } }
];
// Settings (accounts and access) is for administrators; everybody else can sign in or look after their own account
const SETTINGS_LINK = { label: 'Settings', icon: 'sliders', to: { name: 'settings' } };
const ACCOUNT_LINK = { label: 'My account', icon: 'sliders', to: { name: 'settings' } };
const SIGN_IN_LINK = { label: 'Sign in', icon: 'move', to: { name: 'login' } };
const THEME_OPTIONS = [
  { value: 'auto', label: 'Auto' },
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' }
];

const { state: auth, isAdmin } = useAuth();
const links = computed(() => [
  ...LINKS.filter((link) => isAdmin.value || link.to.params?.section !== 'backup'),
  ...(isAdmin.value ? [SETTINGS_LINK] : auth.user ? [ACCOUNT_LINK] : [SIGN_IN_LINK])
]);
const leave = async () => {
  try {
    await signOut();
    close();
  } catch {
    notifyError('Could not sign out.');
  }
};
const { theme, setTheme } = useTheme();
const { canInstall, promptInstall } = useInstallPrompt();
const install = async () => {
  await promptInstall();
  close();
};
const route = useRoute();
const open = ref(false);
const root = ref(null);
const toggle = ref(null);

const close = (returnFocus = false) => {
  open.value = false;
  if (returnFocus) toggle.value?.focus();
};

// Clicking anywhere else closes the menu
const onOutsideClick = (event) => {
  if (open.value && root.value && !root.value.contains(event.target)) close();
};

// Escape closes it wherever the focus is (on the cog or inside the menu) and puts the focus back on the cog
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
.settings {
  position: relative;
  margin-bottom: 0.6rem;
}

.settings-toggle {
  display: grid;
  place-items: center;
  width: 40px;
  height: 40px;
  background: var(--surface-2);
  color: var(--text-muted);
  border: 1px solid transparent;
  border-radius: 999px;
  cursor: pointer;
}

.settings-toggle:hover {
  color: var(--text);
  border-color: var(--border-strong);
}

.settings-toggle.open,
.settings-toggle.active {
  color: var(--accent);
  border-color: var(--accent);
}

.settings-panel {
  position: absolute;
  right: 0;
  top: calc(100% + 6px);
  z-index: 50;
  width: min(270px, calc(100vw - 2rem));
  padding: 0.4rem;
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: var(--radius);
  box-shadow: var(--shadow-lg);
}

.settings-heading {
  margin: 0;
  padding: 0.35rem 0.7rem 0.2rem;
  color: var(--text-muted);
  font-size: 0.72rem;
  font-weight: 600;
  letter-spacing: 0.05em;
  text-transform: uppercase;
}

.settings-link {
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

.settings-link:hover {
  background: var(--surface-2);
}

button.settings-link {
  width: 100%;
  background: none;
  border: none;
  font-family: inherit;
  cursor: pointer;
  text-align: left;
}

.settings-link.current {
  color: var(--accent);
  background: var(--accent-soft);
}

hr {
  margin: 0.35rem 0;
  border: 0;
  border-top: 1px solid var(--border);
}

.theme-options {
  display: flex;
  margin: 0.2rem 0.5rem 0.4rem;
  padding: 3px;
  background: var(--surface-2);
  border-radius: var(--radius-sm);
}

.theme-option {
  flex: 1;
  min-height: 36px;
  background: transparent;
  color: var(--text-muted);
  border: none;
  border-radius: 4px;
  font: inherit;
  font-size: 0.85rem;
  cursor: pointer;
}

.theme-option.on {
  background: var(--surface);
  color: var(--text);
  font-weight: 600;
  box-shadow: var(--shadow);
}

.settings-user {
  margin: 0;
  padding: 0 0.7rem 0.35rem;
  font-size: 0.9rem;
  font-weight: 600;
  overflow-wrap: anywhere;
}

.settings-version {
  margin: 0;
  padding: 0.3rem 0.7rem 0.4rem;
  color: var(--text-muted);
  font-size: 0.75rem;
}
</style>
