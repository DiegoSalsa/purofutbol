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

export function publicUrl(raw: string) {
  let url: URL
  try { url = new URL(raw) } catch { throw new Error('Ingresa una URL pública válida.') }
  if (url.protocol !== 'https:' || !publicHost(url.hostname) || url.username || url.password) {
    throw new Error('Se requiere una dirección pública sin credenciales.')
  }
  if (url.port) throw new Error('Usa HTTPS en su puerto estándar.')
  return url
}

const privateRoute = /(?:^|[\/._-])(?:login|log-in|signin|sign-in|auth|oauth|oauth2|sso|token|licen[cs]e|widevine|playready|fairplay|drm|session|password|checkout|account)(?:[\/._-]|$)/i

export function sensitiveRoute(url: URL) {
  try { return privateRoute.test(decodeURIComponent(url.pathname)) } catch { return true }
}
