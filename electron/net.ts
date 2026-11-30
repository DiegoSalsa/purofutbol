import { lookup, Resolver } from 'node:dns/promises'
import { request } from 'node:https'
import { request as insecureRequest } from 'node:http'
import { connect } from 'node:tls'
import { desktopSources } from '../config/sources.ts'
import { getDomain } from 'tldts'
import robotsParser from 'robots-parser'
import { cleanText, format, observed, publicHost, publicIp, publicUrl, sensitiveRoute } from './privacy.ts'
import type { Availability, EvidenceInput } from '../src/model.ts'

const agent = 'SignalScope/1.0 (public metadata research)'
const deadlineMs = 8500
export const dns = new Resolver({ timeout: 3000, tries: 1 })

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

interface PublicResponse { url: string; status: number; type: string; body: string; prefix: Buffer; cors: string; truncated: boolean }
interface RequestOptions {
  head?: boolean; limit?: number; htmlOnly?: boolean; manifestOnly?: boolean; allowPlainHttp?: boolean; redirects?: number; check?: (url: URL) => Promise<void> | void
  redirected?: (from: URL, to: URL, status: number) => void; signal?: AbortSignal
}

export async function fetchPublic(raw: string, options: RequestOptions = {}): Promise<PublicResponse> {
  const signal = options.signal ? AbortSignal.any([options.signal, AbortSignal.timeout(deadlineMs)]) : AbortSignal.timeout(deadlineMs)
  let url = publicUrl(raw, !options.allowPlainHttp)
  for (let i = 0; i <= (options.redirects ?? 4); i++) {
    if (sensitiveRoute(url)) throw new Error('La página redirige a una ruta de acceso restringido.')
    await options.check?.(url)
    const [address] = await resolvePublic(publicHost(url.hostname))
    const current = url
    const result = await new Promise<PublicResponse & { location?: string }>((resolve, reject) => {
      const transport = current.protocol === 'http:' ? insecureRequest : request
      const req = transport(current, {
        agent: false, method: options.head ? 'HEAD' : 'GET', signal,
        lookup: (_hostname, _opts, callback) => callback(null, address.address, address.family),
        family: address.family,
        headers: { 'User-Agent': agent, Accept: '*/*', 'Accept-Encoding': 'identity' },
      }, (res) => {
        const status = res.statusCode ?? 0
        const type = String(res.headers['content-type'] ?? '').split(';')[0].toLowerCase()
        const location = status >= 300 && status < 400 ? res.headers.location : undefined
        const response = { url: current.href, status, type, location, body: '', prefix: Buffer.alloc(0), cors: String(res.headers['access-control-allow-origin'] ?? ''), truncated: false }
        const limit = options.limit ?? 300_000
        const manifestMime = /^(?:audio|application)\/(?:x-|vnd\.apple\.)?mpegurl$|^(?:text\/plain|(?:application|text)\/(?:dash\+)?xml)$/.test(type)
        if (options.head || location || status < 200 || status >= 300 || (options.htmlOnly && type !== 'text/html') || (options.manifestOnly && !manifestMime)) {
          resolve(response)
          res.destroy()
          return
        }
        const buffers: Buffer[] = []
        let size = 0
        res.on('data', (chunk: Buffer) => {
          if (size + chunk.length > limit) {
            buffers.push(chunk.subarray(0, limit - size))
            const prefix = Buffer.concat(buffers)
            resolve({ ...response, truncated: true, body: prefix.toString('utf8'), prefix })
            res.destroy()
            return
          }
          buffers.push(chunk)
          size += chunk.length
        })
        res.on('end', () => {
          const prefix = Buffer.concat(buffers)
          resolve({ ...response, body: prefix.toString('utf8'), prefix })
        })
        res.on('error', reject)
        res.on('aborted', () => reject(new Error('Respuesta interrumpida.')))
      })
      req.on('error', reject)
      req.end()
    })
    if (!result.location) return result
    const next = publicUrl(new URL(result.location, url).href, !options.allowPlainHttp || url.protocol === 'https:')
    options.redirected?.(url, next, result.status)
    url = next
  }
  throw new Error('Se superó el límite de redirecciones.')
}

const policies = new Map<string, { until: number; allowed: (url: string) => boolean }>()
export async function allowProbe(url: URL) {
  let cached = policies.get(url.origin)
  if (!cached || cached.until < Date.now()) {
    const robotsUrl = `${url.origin}/robots.txt`
    const response = await fetchPublic(robotsUrl, { redirects: 2, limit: 100_000 })
    const unrestricted = response.status === 404 || response.status === 410
    const parsed = robotsParser(robotsUrl, response.body)
    const usable = response.status >= 200 && response.status < 300 && !response.truncated && response.type !== 'text/html'
    const slow = (parsed.getCrawlDelay('SignalScope') ?? 0) > 0
    cached = { until: Date.now() + 30 * 60_000, allowed: (target) => unrestricted || (usable && !slow && parsed.isAllowed(target, 'SignalScope') !== false) }
    if (policies.size >= 200) policies.delete(policies.keys().next().value!)
    policies.set(url.origin, cached)
  }
  if (!cached.allowed(url.href)) throw new Error('Consulta aplazada por la política robots.txt o por límites del sitio.')
}

export function responseStatus(code: number): Availability {
  if (code >= 200 && code < 300) return 'responde'
  if ([401, 403, 451].includes(code)) return 'restringida'
  if (code === 429 || code === 503) return 'aplazada'
  return 'sin respuesta'
}

function certificate(host: string, address: string) {
  return new Promise<Record<string, unknown>>((resolve) => {
    const socket = connect({ host: address, port: 443, servername: host, rejectUnauthorized: true }, () => {
      const peer = socket.getPeerCertificate()
      resolve({ commonName: cleanText(peer.subject?.CN, 160), issuer: cleanText(peer.issuer?.O ?? peer.issuer?.CN, 160), validFrom: peer.valid_from, validTo: peer.valid_to, fingerprint: peer.fingerprint256 })
      socket.destroy()
    })
    socket.setTimeout(4500, () => socket.destroy(new Error('Timeout')))
    socket.on('error', () => resolve({ state: 'Certificado válido no observado' }))
  })
}

async function asnFor(ip: string) {
  if (!/^\d+\.\d+\.\d+\.\d+$/.test(ip)) return null
  try {
    const [answer] = await dns.resolveTxt(`${ip.split('.').reverse().join('.')}.${desktopSources.asnRegistry}`)
    const [asn, prefix] = answer.join('').split('|').map((value) => value.trim())
    if (!/^\d+$/.test(asn)) return null
    const [org] = await dns.resolveTxt(`AS${asn}.${desktopSources.asnNames}`)
    const name = cleanText(org.join('').split('|').at(-1), 140)
    return { asn: `AS${asn}`, prefix, name }
  } catch { return null }
}

type Bootstrap = { services: Array<[string[], string[]]> }
let bootstrap: Promise<Bootstrap> | undefined
async function rdapFor(host: string) {
  const domain = getDomain(host)
  if (!domain) return null
  try {
    bootstrap ??= fetchPublic(desktopSources.rdapRegistry, { limit: 500_000 }).then((result) => {
      if (result.status !== 200 || result.truncated) throw new Error('Bootstrap no disponible')
      return JSON.parse(result.body) as Bootstrap
    }).catch((error) => { bootstrap = undefined; throw error })
    const data = await bootstrap
    const endpoints = data.services.find(([tlds]) => tlds.includes(domain.split('.').at(-1)!))?.[1]
    const endpoint = endpoints?.find((url) => url.startsWith('https:'))
    if (!endpoint) return { domain, state: 'Sin registro RDAP HTTPS en IANA' }
    const result = await fetchPublic(new URL(`domain/${domain}`, endpoint).href, { limit: 300_000 })
    if (result.status !== 200 || result.truncated) return { domain, status: result.status }
    const record = JSON.parse(result.body) as { status?: unknown[]; events?: Array<{ eventAction: string; eventDate: string }> }
    return { domain, registry: new URL(result.url).hostname, status: record.status?.slice(0, 12).map((item) => cleanText(item, 60)),
      events: record.events?.filter((event) => ['registration', 'expiration', 'last changed'].includes(event.eventAction)).map((event) => ({ action: event.eventAction, date: cleanText(event.eventDate, 45) })) }
  } catch { return { domain, state: 'RDAP no disponible' } }
  }

export async function infrastructure(host: string): Promise<EvidenceInput[]> {
  const records = await resolvePublic(host)
  const ip = records[0].address
  const [cname, ns, tls, asn, rdap] = await Promise.all([
    dns.resolveCname(host).catch(() => []), dns.resolveNs(getDomain(host) ?? host).catch(() => []),
    certificate(host, ip), asnFor(ip), rdapFor(host),
  ])
  const evidence: EvidenceInput[] = [{ kind: 'infraestructura', host, via: 'DNS del sistema · TLS HTTPS · RDAP/IANA', confidence: 'alta',
    value: 'Resolución pública y metadatos de registro', meta: { ip: records.map((record) => record.address), cname: cname.map(publicHost).filter(Boolean), ns: ns.map(publicHost).filter(Boolean), tls, rdap } }]
  if (asn) evidence.push({ kind: 'infraestructura', host: `${asn.asn} ${asn.name}`, site: host, via: 'Team Cymru · anuncio BGP', confidence: 'media', role: 'infraestructura', viaRole: 'recursos',
    value: 'Operador de red anunciado para la IP consultada', meta: { ip, ...asn, attribution: 'El anuncio de red no identifica al operador del sitio ni a un servidor de origen.' } })
  return evidence
}

export function resourceFormat(raw: string, type: string) {
  return observed(raw) ? format(new URL(raw).pathname, cleanText(type, 80)) : ''
}
