import { createRoot } from 'react-dom/client'
import './dashboard.css'
import { Dashboard } from './Dashboard'

createRoot(document.getElementById('root')!).render(<Dashboard />)

// Installable on a phone's home screen; works offline only as far as the shell.
if ('serviceWorker' in navigator && location.protocol === 'https:') {
  void navigator.serviceWorker.register('/sw.js').catch(() => {})
}
