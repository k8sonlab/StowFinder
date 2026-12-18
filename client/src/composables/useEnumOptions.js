import { ref } from 'vue';
import { enumsService } from '../services/api.js';

// Option lists for the form dropdowns, fetched once per list and kept for as long as the component lives
export function useEnumOptions() {
  const options = ref({});

  const load = async (enumTypes) => {
    await Promise.all(enumTypes.map(async (enumType) => {
      if (options.value[enumType]) return;
      try {
        const response = await enumsService.getValues(enumType);
        options.value[enumType] = response.data || [];
      } catch (error) {
        console.error(`Error loading ${enumType} options:`, error);
      }
    }));
  };

  // A value just saved from a form joins the list at once, in alphabetical place, for every dropdown that shares it
  const add = (enumType, value) => {
    const list = options.value[enumType] || [];
    if (list.some((existing) => existing.toLowerCase() === value.toLowerCase())) return;
    options.value[enumType] = [...list, value].sort((a, b) => a.localeCompare(b));
  };

  return { options, load, add };
}
