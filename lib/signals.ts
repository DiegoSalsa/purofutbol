import { guide } from '../config/sources.ts'
import { manifestMetadata } from '../electron/manifest.ts'
import { publicHost } from '../electron/privacy.ts'
import type { Signal } from './guide-model.ts'

export function safeHttps(raw: string) {
  try {
    const url = new URL(raw)
    if (url.protocol === 'https:' && publicHost(url.hostname) && !url.port && !url.username && !url.password && !url.hash) return url
  } catch { /* El proveedor entregó una referencia inválida. */ }
}

export function allowedSignal(signal: Signal) {
  const url = safeHttps(signal.embedUrl)
  return Boolean(url && url.hostname === signal.host && !signal.referer)
}

export function normalizeSignal(signal: Signal): Signal | undefined {
  const url = safeHttps(signal.embedUrl)
  if (!url) return
  if (url.pathname !== guide.embed.path) return allowedSignal(signal) ? signal : undefined
  const value = url.searchParams.get(guide.embed.param)
  if (!value || !/^[A-Za-z0-9+/]+={0,2}$/.test(value)) return
  try {
    const decoded = new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(atob(value), (char) => char.charCodeAt(0)))
    const target = safeHttps(decoded)
    if (target?.hostname !== signal.host) return
    const normalized = { ...signal, embedUrl: target.href }
    return allowedSignal(normalized) ? normalized : undefined
  } catch { /* Invalid base64 or invalid UTF-8 in the reference. */ }
}

export type SignalStatus = 'comprobando' | 'directo' | 'sin señal' | 'protegido' | 'muerta' | 'externa'
const cache = new Map<string, { until: number; result: Promise<SignalStatus> }>()

export function verifySignal(signal: Signal, fetcher: typeof fetch = fetch): Promise<SignalStatus> {
  if (!allowedSignal(signal)) return Promise.resolve('protegido')
  if (signal.kind === 'iframe') return Promise.resolve('externa')
  if (signal.kind === 'dead') return Promise.resolve('muerta')
  if (signal.kind !== 'direct') return Promise.resolve('protegido')
  const cached = cache.get(signal.embedUrl)
  if (cached && cached.until > Date.now()) return cached.result
  const result = fetcher(signal.embedUrl, {
    signal: AbortSignal.timeout(guide.timeout.signal), redirect: 'error', mode: 'cors',
    credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store',
  }).then(async (response): Promise<SignalStatus> => {
    if (response.status === 401 || response.status === 403 || response.status === 451) return 'protegido'
    if (!response.ok || !response.body) return 'muerta'
    const reader = response.body.getReader()
    let size = 0
    const decoder = new TextDecoder()
    let content = ''
    try {
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        size += value.byteLength
        if (size > 524_288) return 'sin señal'
        content += decoder.decode(value, { stream: true })
      }
    } finally { void reader.cancel().catch(() => undefined) }
    const manifest = manifestMetadata(content + decoder.decode(), 'HLS')
    if (manifest?.protecciónDeclarada) return 'protegido'
    return manifest ? 'directo' : 'sin señal'
  }).catch((): SignalStatus => 'sin señal')
  if (cache.size >= 256) cache.delete(cache.keys().next().value!)
  cache.set(signal.embedUrl, { until: Date.now() + guide.ttl.signal, result })
  return result
}

export function orderedSignals(signals: Signal[], last?: string, successfulHosts: string[] = []) {
  const priority: Record<Signal['kind'], number> = { direct: 0, proxy: 1, iframe: 2, dead: 3, unsupported: 4 }
  return [...signals].sort((a, b) => priority[a.kind] - priority[b.kind]
    || Number(b.id === last) - Number(a.id === last) || a.weight - b.weight
    || Number(successfulHosts.includes(b.host)) - Number(successfulHosts.includes(a.host)))
}

export function nextSignal<T extends { key: string }>(
  options: T[], statuses: Readonly<Record<string, SignalStatus>>, failed: ReadonlySet<string>, choice: string,
) {
  const available = (option: T) => !failed.has(option.key)
  const manual = options.find((option) => available(option) && option.key === choice)
  if (manual && ['directo', 'externa'].includes(statuses[manual.key])) return manual
  const direct = options.find((option) => available(option) && statuses[option.key] === 'directo')
  return direct ?? (options.every((option) => statuses[option.key])
    ? options.find((option) => available(option) && statuses[option.key] === 'externa') : undefined)
}

export function playbackStalled(lastProgress: number, now: number, playingOrStarting: boolean, seeking: boolean) {
  return playingOrStarting && !seeking && now - lastProgress >= guide.timeout.stall
}
