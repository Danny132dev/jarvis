/**
 * The remote-access key (see `npm start -- --remote`).
 *
 * Held as a cookie rather than in localStorage because it has to ride along on
 * requests the page does not make by hand — the WebSocket handshake, and every
 * <img> and <video> fetched through the bridge. SameSite=Strict keeps another
 * site's page from sending it.
 */

const NAME = 'jarvis_key'

export function setAccessKey(key: string): void {
  const value = encodeURIComponent(key.trim())
  document.cookie = value
    ? `${NAME}=${value}; path=/; max-age=31536000; SameSite=Strict`
    : `${NAME}=; path=/; max-age=0; SameSite=Strict`
}

export function hasAccessKey(): boolean {
  return document.cookie.split(/;\s*/).some((c) => c.startsWith(`${NAME}=`) && c.length > NAME.length + 1)
}

export function captureAccessKey(): void {
  const m = /(?:^#|&)key=([^&]+)/.exec(location.hash)
  if (!m) return
  setAccessKey(decodeURIComponent(m[1]))
  // Out of the address bar, so it doesn't end up in a bookmark or a screenshot.
  history.replaceState(null, '', location.pathname + location.search)
}
