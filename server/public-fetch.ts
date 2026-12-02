import { lookup } from 'node:dns/promises'
import { request } from 'node:https'
import { publicHost, publicIp, publicUrl, sensitiveRoute } from '../lib/public-url.ts'

const agent = 'SignalScope/1.0 (public metadata research)'
const deadlineMs = 8500

export async function resolvePublic(host: string) {
  if (!publicHost(host)) throw new Error('Dirección no pública.')
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const records = await Promise.race([
      lookup(host, { all: true }),
      new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('DNS sin respuesta.')), 4500) }),
    ])
    if (!records.length || records.some((record) => !publicIp(record.address))) throw new Error('El destino no resuelve únicamente a IP públicas.')
    return records.sort((a, b) => a.family - b.family)
  } finally { clearTimeout(timer) }
}

interface PublicResponse { status: number; body: string; truncated: boolean }
interface RequestOptions {
  limit?: number; redirects?: number; check?: (url: URL) => Promise<void> | void; signal?: AbortSignal
}

export async function fetchPublic(raw: string, options: RequestOptions = {}): Promise<PublicResponse> {
  const signal = options.signal ? AbortSignal.any([options.signal, AbortSignal.timeout(deadlineMs)]) : AbortSignal.timeout(deadlineMs)
  let url = publicUrl(raw)
  for (let i = 0; i <= (options.redirects ?? 4); i++) {
    if (sensitiveRoute(url)) throw new Error('La página redirige a una ruta de acceso restringido.')
    await options.check?.(url)
    const [address] = await resolvePublic(publicHost(url.hostname))
    const current = url
    const result = await new Promise<PublicResponse & { location?: string }>((resolve, reject) => {
      const req = request(current, {
        agent: false, signal,
        lookup: (_hostname, _opts, callback) => callback(null, address.address, address.family),
        family: address.family,
        headers: { 'User-Agent': agent, Accept: '*/*', 'Accept-Encoding': 'identity' },
      }, (res) => {
        const status = res.statusCode ?? 0
        const location = status >= 300 && status < 400 ? res.headers.location : undefined
        const response = { status, location, body: '', truncated: false }
        const limit = options.limit ?? 300_000
        if (location || status < 200 || status >= 300) {
          resolve(response)
          res.destroy()
          return
        }
        const buffers: Buffer[] = []
        let size = 0
        res.on('data', (chunk: Buffer) => {
          if (size + chunk.length > limit) {
            buffers.push(chunk.subarray(0, limit - size))
            resolve({ ...response, truncated: true, body: Buffer.concat(buffers).toString('utf8') })
            res.destroy()
            return
          }
          buffers.push(chunk)
          size += chunk.length
        })
        res.on('end', () => {
          resolve({ ...response, body: Buffer.concat(buffers).toString('utf8') })
        })
        res.on('error', reject)
        res.on('aborted', () => reject(new Error('Respuesta interrumpida.')))
      })
      req.on('error', reject)
      req.end()
    })
    if (!result.location) return result
    url = publicUrl(new URL(result.location, url).href)
  }
  throw new Error('Se superó el límite de redirecciones.')
}
