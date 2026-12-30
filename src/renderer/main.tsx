import { createRoot } from 'react-dom/client'
import './tokens.css'
import './app/app.css'
import { App } from './app/App'
import { isMac } from './app/keyLabel'
import { installShortcuts } from './app/platform'

document.documentElement.dataset.platform = isMac ? 'mac' : 'windows'
installShortcuts()
createRoot(document.getElementById('root')!).render(<App />)
