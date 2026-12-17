import { ref } from 'vue';

// Chrome on Android fires "beforeinstallprompt" when the app can be installed; keeping the event lets a menu
// button open the install dialog. After installing (or when already installed) the button disappears.
const canInstall = ref(false);
let deferred = null;
let listening = false;

export function initInstallPrompt() {
  if (listening || typeof window === 'undefined') return;
  listening = true;
  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    deferred = event;
    canInstall.value = true;
  });
  window.addEventListener('appinstalled', () => {
    deferred = null;
    canInstall.value = false;
  });
}

export async function promptInstall() {
  if (!deferred) return false;
  const event = deferred;
  deferred = null;
  canInstall.value = false;
  await event.prompt();
  const { outcome } = await event.userChoice;
  return outcome === 'accepted';
}

export function useInstallPrompt() {
  return { canInstall, promptInstall };
}
