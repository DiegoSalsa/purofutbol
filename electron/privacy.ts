import ipaddr from 'ipaddr.js'

export function publicIp(ip: string) {
  if (!ipaddr.isValid(ip)) return false
  const parsed = ipaddr.process(ip)
  if (parsed.range() !== 'unicast') return false
  return parsed.kind() === 'ipv4' || parsed.toByteArray()[0] >> 5 === 1
}

export function publicHost(value: string) {
  const host = value.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '')
  if (ipaddr.isValid(host)) return publicIp(host) ? host : ''
  if (host.length > 253 || !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(host)) return ''
  return /\.(?:localhost|local|internal|lan|home|onion|invalid|test|example|alt|arpa)$/.test(host) ? '' : host
}

export function publicUrl(raw: string, httpsOnly = true) {
  let url: URL
  try { url = new URL(raw) } catch { throw new Error('Ingresa una URL pública válida.') }
  if (!(url.protocol === 'https:' || (!httpsOnly && url.protocol === 'http:')) || !publicHost(url.hostname) || url.username || url.password) {
    throw new Error('Se requiere una dirección pública sin credenciales.')
  }
  if (httpsOnly && url.port) throw new Error('Usa HTTPS en su puerto estándar.')
  return url
}

const privateRoute = /(?:^|[\/._-])(?:login|log-in|signin|sign-in|auth|oauth|oauth2|sso|token|licen[cs]e|widevine|playready|fairplay|drm|session|password|checkout|account)(?:[\/._-]|$)/i
const encodedSecret = /(?:^|[\/._-])(?:[a-f0-9]{24,}|[a-z0-9_+=]{32,})(?:[\/._-]|$)/i
const mediaType = /\.(?:m3u8|mpd|mp4|webm|mov|ts|m4s|aac|mp3|key|m4v|ogg|vtt)$/i

export function sensitiveRoute(url: URL) {
  try { return privateRoute.test(decodeURIComponent(url.pathname)) } catch { return true }
}

export function reference(raw: string, allowMedia = false, allowPlainHttp = false, allowPublicQuery = false) {
  const url = publicUrl(raw.trim(), !allowPlainHttp)
  let path: string
  try { path = decodeURIComponent(url.pathname) } catch { throw new Error('Ruta HTTPS inválida.') }
  const publicQuery = [...url.searchParams.keys()].every((key) => /^(stream|channel|id|feed|lang|region)$/i.test(key)) && [...url.searchParams.values()].every((value) => /^[a-z0-9._-]{1,80}$/i.test(value))
  if ((url.search && (!allowPublicQuery || !publicQuery)) || url.hash || sensitiveRoute(url) || encodedSecret.test(path) || /[%\\\x00-\x20]/.test(path) || (!allowMedia && mediaType.test(path))) {
    throw new Error('Usa una referencia pública estable, sin credenciales ni rutas privadas.')
  }
  return url.href
}

export function observed(raw: string) {
  try {
    const url = publicUrl(raw, false)
    if (sensitiveRoute(url)) return null
    const kind = format(url.pathname)
    return { host: publicHost(url.hostname), origin: url.origin, format: kind }
  } catch { return null }
}

export function format(path: string, mime = '') {
  if (/mpegurl/i.test(mime) || /\.m3u8$/i.test(path)) return 'HLS'
  if (/dash\+xml/i.test(mime) || /\.mpd$/i.test(path)) return 'DASH'
  if (/video\/mp4/i.test(mime) || /\.(mp4|m4v)$/i.test(path)) return 'MP4'
  if (/video\/webm/i.test(mime) || /\.webm$/i.test(path)) return 'WebM'
  if (/\.(m4s|ts|aac)$/i.test(path) || /video\/mp2t/i.test(mime)) return 'Segmento multimedia'
  if (/\.(mp3|ogg)$/i.test(path) || /^audio\//i.test(mime)) return 'Audio'
  if (/^video\//i.test(mime)) return 'Video'
  return ''
}

export function cleanText(value: unknown, max: number) {
  if (typeof value !== 'string') return ''
  return value.replace(/[\x00-\x08\x0b-\x1f\x7f\u202a-\u202e\u2066-\u2069]/g, '').trim().slice(0, max)
}

export function safeText(value: unknown, max: number) {
  return cleanText(value, max * 2)
    .replace(/(?:https?|rtmps?|rtsps?|ftp):\/\/[^\s<>"']+/gi, (url) => observed(url)?.origin ?? '[dirección omitida]')
    .replace(/\b(authorization|cookie|set-cookie)\s*:\s*[^\n]+/gi, '$1 [omitido]')
    .replace(/\b(bearer|cookie|set-cookie|authorization|api[_-]?key|access[_-]?token|token|signature|password|secret|licen[cs]e)\s*[:= ]\s*[^\s,;]+/gi, '$1 [omitido]')
    .replace(/\beyJ[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+){1,2}\b/g, '[credencial omitida]')
    .slice(0, max)
}
