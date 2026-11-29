import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { createAdminApi } from './api'
import { AdminApp } from './app'
import { installedAdminPlugins } from './plugins'
import './styles.css'
import { applyStoredTheme } from './theme'

// Before anything is drawn, so the chosen colours are there from the first frame.
applyStoredTheme()

const container = document.getElementById('root')
if (!container) throw new Error('The admin page has no #root element')

createRoot(container).render(
  <StrictMode>
    <AdminApp api={createAdminApi(window.location.origin)} plugins={installedAdminPlugins} />
  </StrictMode>,
)
