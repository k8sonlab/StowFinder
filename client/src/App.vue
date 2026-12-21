<template>
  <div class="inventory-app">
    <p v-if="channel" class="prerelease-banner" role="status">
      {{ channel.toUpperCase() }} · {{ appVersion }} · Not a stable release: expect changes and bugs, and keep a backup.
    </p>

    <header>
      <div class="header-row">
        <h1><BrandLogo />StowFinder</h1>
        <div class="header-menus">
          <button
            v-if="showSetupPrompt"
            type="button"
            class="status-badge no-admin"
            title="No accounts exist yet, so anyone who can open this page can change everything. Click to create an administrator."
            aria-label="No administrator yet. Create an administrator"
            @click="setupOpen = true"
          >NoAdmin</button>
          <span
            v-if="isReadOnly"
            class="status-badge read-only"
            role="status"
            title="You have read-only access. Ask an administrator for write access to change anything."
            aria-label="Read-only access"
          >RO</span>
          <SettingsMenu :active="isManagePage" />
          <UserMenu v-if="!needsLogin" :active="isAccountPage" />
        </div>
      </div>
    </header>

    <p v-if="!online" class="offline-banner" role="status">You are offline. Stock numbers cannot be loaded or saved until the connection is back.</p>

    <FirstAdminModal v-if="setupOpen" @close="setupOpen = false" @created="onAdminCreated" />

    <div class="app-body" :class="{ 'with-sidebar': !needsLogin }">
      <div v-if="!needsLogin" class="sidebar">
        <button
          type="button"
          class="sidebar-toggle"
          :aria-expanded="menuOpen"
          aria-controls="category-menu"
          @click="menuOpen = !menuOpen"
        >☰ Categories</button>
        <nav id="category-menu" aria-label="Main" :class="{ open: menuOpen }">
          <router-link to="/items" exact-active-class="active" @click="menuOpen = false">
            <span class="emoji" aria-hidden="true">🗂️</span>All
          </router-link>
          <router-link
            v-for="cat in categories"
            :key="cat.id"
            :to="categoryRoute(cat)"
            class="category-link"
            exact-active-class="active"
            @click="menuOpen = false"
          >
            <span class="emoji" aria-hidden="true">{{ cat.emoji || '📁' }}</span>{{ cat.name }}
          </router-link>
        </nav>
        <div class="sidebar-about" :class="{ open: menuOpen }">
          <span class="app-version">{{ appVersion }}</span>
          <p class="app-credit">StowFinder · © K8s OnLab</p>
          <a class="app-license" href="https://github.com/k8sonlab/StowFinder" target="_blank" rel="noopener">AGPL-3.0</a>
        </div>
      </div>

      <main v-if="ready && needsLogin">
        <LoginView />
      </main>
      <main v-else-if="ready">
        <router-view v-slot="{ Component, route: current }">
          <component
            :is="Component"
            v-bind="current.name === 'items' ? { selectedCategory, onSelectCategory: openCategory } : {}"
          />
        </router-view>
      </main>
    </div>

    <!-- The sidebar carries the credit; the sign-in screen has no sidebar, so it keeps a footer -->
    <footer v-if="needsLogin" class="app-footer">
      StowFinder · © K8s OnLab ·
      <a href="https://github.com/k8sonlab/StowFinder" target="_blank" rel="noopener">AGPL-3.0</a>
    </footer>

    <NotificationHost />
  </div>
</template>

<script setup>
import { computed, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import SettingsMenu from './components/SettingsMenu.vue';
import UserMenu from './components/UserMenu.vue';
import BrandLogo from './components/BrandLogo.vue';
import NotificationHost from './components/NotificationHost.vue';
import LoginView from './views/LoginView.vue';
import FirstAdminModal from './components/FirstAdminModal.vue';
import { categoriesService } from './services/api.js';
import { useOnline } from './composables/useOnline.js';
import { loadSession, useAuth } from './composables/useAuth.js';
import { categoriesVersion } from './composables/categoryChanges.js';
import { prereleaseChannel } from './utils/version.js';

const online = useOnline();
const { state: auth, needsLogin, isReadOnly } = useAuth();

// First run: offer to create the first administrator until the person says "Not now" or an account exists
const setupOpen = ref(false);
const showSetupPrompt = computed(() => auth.needs_setup);
const onAdminCreated = () => {
  setupOpen.value = false;
  router.push('/items');
};
const buildVersion = import.meta.env.VITE_APP_VERSION || 'dev';
const appVersion = /^\d+\.\d+\.\d+/.test(buildVersion) ? `v${buildVersion}` : buildVersion;
const channel = prereleaseChannel(buildVersion);

const route = useRoute();
const menuOpen = ref(false);
const router = useRouter();
const categories = ref([]);
// The first view waits for the categories so a #/items/<slug> link loads its items once
const ready = ref(false);

const slugify = (name) => name.toLowerCase().replace(/\s+/g, '-').replace(/[^\w-]/g, '') || 'category';
// Names such as "RC Parts" and "RC-Parts" would give the same address, so the later one gets -2, -3 ...
const slugs = computed(() => {
  const taken = new Set();
  const byId = new Map();
  for (const category of categories.value) {
    const base = slugify(category.name);
    let slug = base;
    for (let n = 2; taken.has(slug); n += 1) slug = `${base}-${n}`;
    taken.add(slug);
    byId.set(category.id, slug);
  }
  return byId;
});
const categoryRoute = (category) => ({ name: 'items', params: { category: slugs.value.get(category.id) ?? slugify(category.name) } });

const isManagePage = computed(() => route.name === 'locations' || route.name === 'manage');
const isAccountPage = computed(() => route.name === 'settings' || route.name === 'account' || route.name === 'login');

const selectedCategory = computed(() => {
  const slug = route.params.category;
  if (!slug) return null;
  return categories.value.find((cat) => slugs.value.get(cat.id) === slug)?.id ?? null;
});

const openCategory = (categoryId) => {
  const category = categories.value.find((cat) => cat.id === categoryId);
  if (category) router.push(categoryRoute(category));
};

async function loadCategories() {
  try {
    const response = await categoriesService.getAll();
    categories.value = response.data || [];
  } catch (error) {
    console.error('Error loading categories:', error);
  }
}

watch(categoriesVersion, loadCategories);

onMounted(async () => {
  await loadSession();
  if (!needsLogin.value) await loadCategories();
  ready.value = true;
});

// After signing in (or in again), the categories and the first view load for the new session
watch(needsLogin, async (now, before) => {
  if (!before || now) return;
  ready.value = false;
  await loadCategories();
  ready.value = true;
});
</script>

<style scoped>
.prerelease-banner {
  margin: 0;
  padding: 0.35rem 1rem;
  text-align: center;
  font-size: 0.8rem;
  font-weight: 600;
  color: var(--warning);
  background: var(--warning-soft);
  border-bottom: 1px solid var(--border);
}

.offline-banner {
  margin: 0;
  padding: 0.6rem 1rem;
  text-align: center;
  font-size: 0.9rem;
  color: var(--warning);
  background: var(--warning-soft);
  border-bottom: 1px solid var(--border);
}


.status-badge {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 40px;
  height: 40px;
  padding: 0 0.5rem;
  box-sizing: border-box;
  border: 1px solid transparent;
  border-radius: 999px;
  font: inherit;
  font-size: 0.7rem;
  font-weight: 700;
  line-height: 1;
}

.status-badge.read-only {
  color: var(--warning);
  background: var(--warning-soft);
  border-color: var(--warning);
}

.status-badge.no-admin {
  color: var(--danger);
  background: var(--danger-soft);
  border-color: var(--danger);
  cursor: pointer;
}

.inventory-app {
  min-height: 100vh;
  background: var(--bg);
}

header {
  background: var(--surface);
  color: var(--text);
  padding: 0.9rem 2rem 0;
  border-bottom: 1px solid var(--border);
  box-shadow: var(--shadow);
}

.header-menus {
  display: flex;
  align-items: flex-start;
  gap: 0.5rem;
}

.header-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 1rem;
}

header h1 {
  display: flex;
  align-items: center;
  gap: 0.55rem;
  margin: 0 0 0.6rem 0;
  font-size: 1.35rem;
  font-weight: 700;
  letter-spacing: -0.01em;
}

/* Categories sit in a left sidebar, so any number of them fits; on a phone it folds into a menu */
.app-body.with-sidebar {
  display: flex;
  align-items: flex-start;
}

.app-body main {
  flex: 1 1 auto;
  min-width: 0;
}

.sidebar {
  display: flex;
  flex-direction: column;
  flex: 0 0 13rem;
  position: sticky;
  top: 0;
  align-self: stretch;
  max-height: 100vh;
  overflow-y: auto;
  background: var(--surface);
  border-right: 1px solid var(--border);
}

.sidebar-toggle {
  display: none;
}

.sidebar-about {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 0.25rem;
  margin: auto 1rem 0; /* pushed to the bottom of a tall sidebar */
  padding: 0.8rem 0 1rem;
  border-top: 1px solid var(--border);
  text-align: center;
  font-size: 0.75rem;
  color: var(--text-muted);
}

.app-version {
  padding: 0.1rem 0.6rem;
  border: 1px solid var(--border-strong);
  border-radius: 999px;
  font-weight: 600;
  color: var(--text);
  background: var(--surface-2);
}

.app-credit {
  margin: 0.2rem 0 0;
}

.app-license {
  color: inherit;
  text-decoration: underline;
  text-underline-offset: 2px;
}

.app-license:hover {
  color: var(--accent);
}

nav {
  display: flex;
  flex-direction: column;
  padding: 0.75rem 0.5rem;
  gap: 0.1rem;
}

nav a {
  display: flex;
  align-items: center;
  gap: 0.55rem;
  color: var(--text-muted);
  text-decoration: none;
  padding: 0.55rem 0.75rem;
  border-left: 3px solid transparent;
  border-radius: 0 6px 6px 0;
  cursor: pointer;
  transition: color 0.15s, border-color 0.15s, background 0.15s;
  font-size: 0.92rem;
  font-weight: 500;
}

nav a .emoji {
  width: 1.4rem;
  text-align: center;
}

nav a:hover {
  color: var(--text);
  background: var(--surface-2);
}

nav a.active {
  color: var(--accent);
  border-left-color: var(--accent);
  background: var(--surface-2);
}

.app-footer {
  padding: 1rem;
  text-align: center;
  font-size: 0.8rem;
  color: var(--text-muted);
}

.app-footer a {
  color: inherit;
}

main {
  padding: 2rem;
  max-width: 1200px;
  margin: 0 auto;
}

@media (max-width: 768px) {
  header {
    padding: 0.6rem 1rem 0;
  }

  header h1 {
    margin: 0 0 0.5rem 0;
    font-size: 1.25rem;
  }

  .app-body.with-sidebar {
    display: block;
  }

  .sidebar {
    position: static;
    max-height: none;
    border-right: none;
    border-bottom: 1px solid var(--border);
  }

  .sidebar-toggle {
    display: block;
    width: 100%;
    padding: 0.7rem 1rem;
    text-align: left;
    font: inherit;
    font-weight: 600;
    color: var(--text);
    background: none;
    border: none;
    cursor: pointer;
  }

  nav {
    display: none;
    padding-top: 0;
  }

  nav.open {
    display: flex;
  }

  /* The version and credit only show while the category menu is open */
  .sidebar-about {
    display: none;
  }

  .sidebar-about.open {
    display: flex;
  }

  main {
    padding: 1rem;
  }
}

</style>
