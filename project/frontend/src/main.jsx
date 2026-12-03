import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.jsx'

// PawaPay rejects localhost return URLs. Use one canonical local origin so the
// payment redirect returns to the same storage origin as the authenticated app.
if (import.meta.env.DEV && window.location.hostname === 'localhost') {
  const canonicalUrl = new URL(window.location.href)
  canonicalUrl.hostname = '127.0.0.1'
  window.location.replace(canonicalUrl.toString())
} else {
  // Master impersonation is passed in the URL fragment (never sent to the
  // backend), copied to this tab's sessionStorage, then immediately removed.
  const impersonationHash = new URLSearchParams(window.location.hash.slice(1))
  const impersonationToken = impersonationHash.get('oak_impersonation')
  if (impersonationToken) {
    sessionStorage.setItem('oak_client_impersonation_token', impersonationToken)
    window.history.replaceState({}, '', `${window.location.pathname}${window.location.search}`)
  }

  createRoot(document.getElementById('root')).render(
    <StrictMode>
      <App />
    </StrictMode>,
  )
}
