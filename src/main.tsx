import { createRoot } from 'react-dom/client'
import { lazy, Suspense } from 'react'
import './index.css'
import App from './App.tsx'
import { captureAccessKey } from './lib/access'

// A link opened with #key=… (remote mode) stores the key and tidies the URL.
captureAccessKey()

const Dashboard = lazy(() => import('./dashboard/Dashboard'))

const onDashboard =
  location.pathname.replace(/\/+$/, '') === '/dashboard' || location.hash === '#dashboard'

// Deliberately no StrictMode: its double-invoked effects would open the
// microphone and arm the wake-word engine twice, and the second subscription
// steals the audio stream from the first.
createRoot(document.getElementById('root')!).render(
  onDashboard ? (
    <Suspense fallback={null}>
      <Dashboard />
    </Suspense>
  ) : (
    <App />
  ),
)
