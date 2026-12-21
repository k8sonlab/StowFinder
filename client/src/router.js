import { createRouter, createWebHashHistory } from 'vue-router';
import ItemsView from './views/ItemsView.vue';
import LocationsManageView from './views/LocationsManageView.vue';
import ManageView from './views/ManageView.vue';
import PhotosView from './views/PhotosView.vue';
import PhotoDetailView from './views/PhotoDetailView.vue';
import LoginView from './views/LoginView.vue';
import SettingsView from './views/SettingsView.vue';
import AccountView from './views/AccountView.vue';

// Hash URLs keep the existing links working: #/items, #/items/<category-slug>, #/locations, #/manage, #/settings
export const routes = [
  { path: '/', redirect: '/items' },
  { path: '/items/:category?', name: 'items', component: ItemsView },
  { path: '/locations', name: 'locations', component: LocationsManageView },
  { path: '/manage/:section?', name: 'manage', component: ManageView },
  { path: '/settings', name: 'settings', component: SettingsView },
  { path: '/account', name: 'account', component: AccountView },
  { path: '/login', name: 'login', component: LoginView },
  { path: '/photos', name: 'photos', component: PhotosView },
  { path: '/photos/:id', name: 'photo', component: PhotoDetailView, props: true },
  { path: '/:pathMatch(.*)*', redirect: '/items' }
];

export function createAppRouter(history = createWebHashHistory()) {
  return createRouter({ history, routes });
}
