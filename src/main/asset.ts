import { open, realpath } from 'node:fs/promises'
import { ASSET_SCHEME } from '@shared/types'
import { extensionOf, MEDIA_TYPES } from './paths'

const CHUNK = 256 * 1024

/** Inverse of assetUrl(); null if the URL is malformed. */
export function pathFromAssetUrl(url: string, windows = process.platform === 'win32'): string | null {
  try {
    const { protocol, host, pathname } = new URL(url)
    if (protocol !== `${ASSET_SCHEME}:` || host !== 'local') return null
    const segments = pathname.split('/').map(decodeURIComponent)
    if (segments.some((s) => s.includes('/') || s.includes('\0') || (windows && s.includes('\\')))) return null
    const path = segments.join('/')
    return windows ? path.replace(/^\/(?=[a-z]:\/)/i, '') : path
  } catch {
    return null
  }
}

/** Byte range of a Range header: undefined = serve everything, null = not satisfiable. */
function parseRange(header: string | null, size: number): { start: number; end: number } | null | undefined {
  const match = header?.match(/^bytes=(\d*)-(\d*)$/)
  if (!match || (!match[1] && !match[2])) return undefined
  const start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]))
  const end = match[1] && match[2] ? Math.min(Number(match[2]), size - 1) : size - 1
  return start <= end ? { start, end } : null
}

export async function serveAsset(request: Request): Promise<Response> {
  // fetch() from the page is cross-origin (file: or the dev server), so it needs CORS.
  const headers: Record<string, string> = { 'Access-Control-Allow-Origin': '*' }
  const plain = (status: number): Response => new Response(null, { status, headers })

  if (request.method !== 'GET' && request.method !== 'HEAD') return plain(405)
  const requested = pathFromAssetUrl(request.url)
  if (!requested) return plain(400)

  let file
  try {
    const path = await realpath(requested)
    // The real name counts: photo.png may be a symlink to something that is not a picture.
    const type = MEDIA_TYPES[extensionOf(path)]
    if (!type || !(extensionOf(requested) in MEDIA_TYPES)) return plain(403)

    file = await open(path)
    const info = await file.stat()
    if (!info.isFile()) {
      await file.close()
      return plain(404)
    }
    const range = parseRange(request.headers.get('range'), info.size)
    if (range === null) {
      await file.close()
      headers['Content-Range'] = `bytes */${info.size}`
      return plain(416)
    }
    const { start, end } = range ?? { start: 0, end: info.size - 1 }
    Object.assign(headers, {
      'Content-Type': type,
      'Content-Length': String(end - start + 1),
      'Accept-Ranges': 'bytes',
      'Cache-Control': 'no-cache',
      'X-Content-Type-Options': 'nosniff',
      // SVG is the one type that could carry scripts.
      'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:"
    })
    if (range) headers['Content-Range'] = `bytes ${start}-${end}/${info.size}`
    if (request.method === 'HEAD') {
      await file.close()
      return new Response(null, { status: range ? 206 : 200, headers })
    }

    const source = file
    let position = start
    const body = new ReadableStream<Uint8Array>({
      async pull(controller) {
        try {
          const length = Math.min(CHUNK, end + 1 - position)
          const { bytesRead, buffer } = await source.read(Buffer.alloc(length), 0, length, position)
          position += bytesRead
          if (bytesRead > 0) controller.enqueue(buffer.subarray(0, bytesRead))
          if (bytesRead === 0 || position > end) {
            await source.close()
            controller.close()
          }
        } catch (error) {
          await source.close().catch(() => {})
          controller.error(error)
        }
      },
      cancel: () => source.close()
    })
    return new Response(body, { status: range ? 206 : 200, headers })
  } catch {
    await file?.close().catch(() => {})
    return plain(404)
  }
}
