import { createRoot } from 'react-dom/client'
import './tokens.css'
import './app/app.css'
import { App } from './app/App'
import { isMac } from './app/keyLabel'
import { applyLanguage } from './app/language'
import { installShortcuts } from './app/platform'

document.documentElement.dataset.platform = isMac ? 'mac' : 'windows'
installShortcuts()

// The first thing shown is already in the right language.
void window.api.getSettings()
  .then(({ language }) => applyLanguage(language))
  .finally(() => createRoot(document.getElementById('root')!).render(<App />))
