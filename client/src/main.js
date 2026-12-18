import { createApp } from 'vue'
import App from './App.vue'
import { createAppRouter } from './router.js'
import './styles/theme.css'
import { initTheme } from './composables/useTheme.js'
import { initInstallPrompt } from './composables/useInstallPrompt.js'
import { initAuth } from './composables/useAuth.js'
import { registerSW } from 'virtual:pwa-register'

initTheme()
initInstallPrompt()
initAuth()
// Installable app: the service worker keeps the app shell and updates itself in the background
registerSW({ immediate: true })

createApp(App).use(createAppRouter()).mount('#app')
