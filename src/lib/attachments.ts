/**
 * Files and photos you hand JARVIS in the chat.
 *
 * A file is read in the browser and sent with the question as base64. The
 * bridge passes images and PDFs straight to the model and saves every file in
 * JARVIS's workspace on the host, so it can open anything else (a spreadsheet,
 * a zip, code) with its own tools.
 *
 * Phone photos are routinely 4000px and 5–10 MB, far bigger than the model
 * looks at (and past its 5 MB image limit), so images are scaled down to
 * 1600px here before they leave the device. That is quicker on mobile data too.
 */

export type Attachment = {
  name: string
  type: string
  size: number
  /** Base64, no data: prefix. */
  data: string
  /** A tiny preview for the chat history (images only). */
  thumb?: string
}

/** What a chat message keeps once sent: enough to show it, not the bytes. */
export type AttachmentInfo = Pick<Attachment, 'name' | 'type' | 'size' | 'thumb'>

export const MAX_FILE_BYTES = 20 * 1024 * 1024
export const MAX_TOTAL_BYTES = 30 * 1024 * 1024
export const MAX_FILES = 10

const SCALABLE = /^image\/(jpeg|png|webp|heic|heif|bmp)$/
const MAX_EDGE = 1600

function base64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf)
  let s = ''
  for (let i = 0; i < bytes.length; i += 0x8000) {
    s += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  }
  return btoa(s)
}

async function bitmap(file: Blob): Promise<ImageBitmap | null> {
  try {
    return await createImageBitmap(file)
  } catch {
    return null
  }
}

function draw(img: ImageBitmap, edge: number): HTMLCanvasElement {
  const scale = Math.min(1, edge / Math.max(img.width, img.height))
  const c = document.createElement('canvas')
  c.width = Math.max(1, Math.round(img.width * scale))
  c.height = Math.max(1, Math.round(img.height * scale))
  c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height)
  return c
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`
  return `${(n / 1024 / 1024).toFixed(1)} MB`
}

/** Read one picked, pasted or dropped file. Throws a sentence for the user. */
export async function readAttachment(file: File): Promise<Attachment> {
  const name = file.name || (file.type.startsWith('image/') ? 'photo.jpg' : 'file')
  if (file.size > MAX_FILE_BYTES) {
    throw new Error(`${name} is ${formatBytes(file.size)}; the limit is ${formatBytes(MAX_FILE_BYTES)}.`)
  }

  if (file.type.startsWith('image/')) {
    const img = await bitmap(file)
    if (img) {
      const thumb = draw(img, 96).toDataURL('image/jpeg', 0.7)
      const big = Math.max(img.width, img.height) > MAX_EDGE || file.size > 1.5 * 1024 * 1024
      if (SCALABLE.test(file.type) && (big || !/^image\/(jpeg|png|webp)$/.test(file.type))) {
        const url = draw(img, MAX_EDGE).toDataURL('image/jpeg', 0.85)
        img.close()
        const data = url.slice(url.indexOf(',') + 1)
        return {
          name: name.replace(/\.(heic|heif|bmp|png|webp)$/i, '') + (/\.jpe?g$/i.test(name) ? '' : '.jpg'),
          type: 'image/jpeg',
          size: Math.round((data.length * 3) / 4),
          data,
          thumb,
        }
      }
      img.close()
      return { name, type: file.type, size: file.size, data: base64(await file.arrayBuffer()), thumb }
    }
  }

  return {
    name,
    type: file.type || guessType(name),
    size: file.size,
    data: base64(await file.arrayBuffer()),
  }
}

function guessType(name: string): string {
  const ext = name.split('.').pop()?.toLowerCase() ?? ''
  const map: Record<string, string> = {
    pdf: 'application/pdf',
    md: 'text/markdown',
    txt: 'text/plain',
    csv: 'text/csv',
    json: 'application/json',
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    png: 'image/png',
    webp: 'image/webp',
    gif: 'image/gif',
  }
  return map[ext] ?? 'application/octet-stream'
}

const IMAGE = new Set(['image/jpeg', 'image/png', 'image/gif', 'image/webp'])
const TEXTISH = /^text\/|json|xml|csv|javascript|typescript|yaml|markdown|x-sh|x-python/

/**
 * Content blocks for the direct API path, which has no host to save files on.
 * Images, PDFs and text go in; anything else is named so the model can say it
 * can't open it rather than pretend.
 */
export function directContent(text: string, atts: Attachment[]): unknown[] {
  const blocks: unknown[] = []
  const skipped: string[] = []
  for (const a of atts) {
    if (IMAGE.has(a.type)) {
      blocks.push({ type: 'image', source: { type: 'base64', media_type: a.type, data: a.data } })
    } else if (a.type === 'application/pdf') {
      blocks.push({
        type: 'document',
        source: { type: 'base64', media_type: 'application/pdf', data: a.data },
        title: a.name,
      })
    } else if (TEXTISH.test(a.type) && a.size < 200_000) {
      const body = new TextDecoder().decode(Uint8Array.from(atob(a.data), (c) => c.charCodeAt(0)))
      blocks.push({ type: 'text', text: `<file name="${a.name}">\n${body}\n</file>` })
    } else {
      skipped.push(a.name)
    }
  }
  const note = skipped.length
    ? `[Also attached but not readable here: ${skipped.join(', ')}.]\n\n`
    : ''
  blocks.push({ type: 'text', text: note + (text || 'Have a look at the attached file(s).') })
  return blocks
}
