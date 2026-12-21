import { ref } from 'vue';

// Bumped whenever a category is created, renamed or deleted, so the sidebar reloads its list
export const categoriesVersion = ref(0);
export const categoriesChanged = () => { categoriesVersion.value += 1; };
