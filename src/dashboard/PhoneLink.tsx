import { useEffect, useState } from 'react'
import qrcode from 'qrcode-generator'
import { BRIDGE_HTTP_URL } from '../config'

/**
 * "Open JARVIS on your phone": the Tailscale link as a QR code.
 *
 * Point the phone's camera at the screen and it opens the dashboard over
 * https, with the access key in the link, so there is nothing to type. The
 * page stays open while Tailscale is still being set up and fills in the
 * moment the link exists (the launcher keeps retrying in the background).
 */

type Links = { ready: boolean; phone?: string | null; wifi?: string[]; note?: string }

export function PhoneLink({ onClose }: { onClose: () => void }) {
  const [links, setLinks] = useState<Links | null>(null)

  useEffect(() => {
    let alive = true
    const load = async () => {
      try {
        const res = await fetch(`${BRIDGE_HTTP_URL}/links`, { cache: 'no-store', credentials: 'include' })
        if (res.ok && alive) setLinks((await res.json()) as Links)
      } catch {
        if (alive) setLinks({ ready: false, note: 'Can’t reach the JARVIS host right now.' })
      }
    }
    void load()
    const t = setInterval(load, 5000)
    return () => {
      alive = false
      clearInterval(t)
    }
  }, [])

  const url = links?.ready ? links.phone : null
  let src = ''
  if (url) {
    const qr = qrcode(0, 'M')
    qr.addData(url)
    qr.make()
    src = qr.createDataURL(6, 3)
  }

  return (
    <div className="db-modal" onClick={onClose}>
      <div className="db-dialog db-phone" onClick={(e) => e.stopPropagation()}>
        <h2>
          JARVIS on your phone
          <button className="db-link" onClick={onClose}>
            Close
          </button>
        </h2>
        {url ? (
          <>
            <img className="db-qr" src={src} alt="QR code that opens JARVIS on your phone" />
            <ol className="db-steps">
              <li>Make sure the Tailscale app is on your phone and switched on.</li>
              <li>Point your phone’s camera at this code and tap the link.</li>
              <li>
                Tap <strong>🎙 Talk</strong> and just talk. Add it to your home screen (Share → Add to Home
                Screen) so it’s one tap next time.
              </li>
            </ol>
            <details>
              <summary>Show the link</summary>
              <code className="db-url">{url}</code>
            </details>
          </>
        ) : (
          <>
            <p className="db-wait">
              {links === null ? 'Checking…' : 'Waiting for Tailscale on this computer.'}
            </p>
            {links?.note && <p className="db-help">{links.note}</p>}
            <p className="db-help">
              This fills in by itself once Tailscale is signed in on this PC and HTTPS is turned on for your
              tailnet. The installer walks you through both.
            </p>
          </>
        )}
      </div>
    </div>
  )
}
