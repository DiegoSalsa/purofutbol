import { createHmac } from 'node:crypto'
import { desktopSources } from '../config/sources'
import type { Entry, PlaylistDiff } from '../src/model'
import { format, publicHost, publicUrl, reference, safeText } from './privacy'

export const playlistPage = desktopSources.iptv.repositoryPage
export const playlistUrl = desktopSources.iptv.playlist
export interface ParsedEntry extends Entry { fingerprint: string }
export const publicEntry = ({ fingerprint: _, ...entry }: ParsedEntry): Entry => entry

function attribute(line: string, name: string) {
  const match = new RegExp(`(?:^|\\s)${name}=(?:"([^"]*)"|'([^']*)'|([^\\s,]+))`, 'i').exec(line)
  return safeText(match?.[1] ?? match?.[2] ?? match?.[3], 120)
}

export function parsePlaylist(text: string, key: string, onEntry?: (entry: ParsedEntry, address: string) => void): ParsedEntry[] {
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/)
  if (!/^#EXTM3U(?:\s|$)/.test(lines[0]?.trim() ?? '') || lines.some((line) => /^#EXT-X-/i.test(line.trim()))) {
    throw new Error('Selecciona un catálogo IPTV M3U con #EXTM3U, no un manifiesto de reproducción HLS.')
  }
  const entries = new Map<string, ParsedEntry>()
  let pending: { channel: string; name: string; group: string } | undefined
  for (const input of lines) {
    const line = input.trim()
    if (line.startsWith('#EXTINF:')) {
      const match = /^#EXTINF:((?:[^,"']|"[^"]*"|'[^']*')*),(.*)$/i.exec(line)
      pending = match ? { channel: attribute(match[1], 'tvg-id'), group: attribute(match[1], 'group-title'), name: safeText(match[2], 150) || attribute(match[1], 'tvg-name') } : undefined
      continue
    }
    if (!pending || !line || line.startsWith('#')) continue
    const details = pending
    pending = undefined
    let url: URL
    try { url = publicUrl(line.split('|', 1)[0], false) } catch { continue }
    const host = publicHost(url.hostname)
    const id = details.channel.split('@')[0]
    const regional = /argentina|brazil|brasil|mexico|méxico|colombia|\.ar$|\.br$|\.mx$/i.test(`${details.channel} ${details.name}`)
    const related = /^tntsports(?:premium|2|3|hd)?\./i.test(id) || /\btnt\s*sports\b|\bcdf\b/i.test(details.name)
    const relevance = !related ? 'otro' : regional ? 'regional' : /\.cl$/i.test(id) || /\bchile\b/i.test(details.name) ? 'Chile' : 'sin país confirmado'
    const fingerprint = createHmac('sha256', key).update(`${details.channel}\n${url.origin}${url.pathname}`).digest('hex')
    const hint = /geo.?block|geo.?restric/i.test(details.name) ? 'Restricción geográfica declarada' : /not 24\/7/i.test(details.name) ? 'Emisión intermitente declarada' : ''
    const entry: ParsedEntry = { ...details, host, referenceOrigin: url.origin, format: format(url.pathname) || 'Sin identificar', protocol: url.protocol.slice(0, -1).toUpperCase(),
      relevance, hint, permission: 'sin autorización acreditada', availability: 'sin comprobar', fingerprint }
    entries.set(fingerprint, entry)
    onEntry?.(entry, url.href)
  }
  if (entries.size > 20_000) throw new Error('La lista excede el máximo de 20.000 entradas.')
  return [...entries.values()]
}

export function playbackReference(address: string) {
  try { return reference(address, true, true) } catch { throw new Error('La entrada necesita una dirección pública estable, sin credenciales ni parámetros de acceso.') }
}

export function compareEntries(before: ParsedEntry[], after: ParsedEntry[]): PlaylistDiff {
  const byId = new Map(before.map((entry) => [entry.fingerprint, entry]))
  const add: ParsedEntry[] = []
  const updated: PlaylistDiff['updated'] = []
  for (const entry of after) {
    const old = byId.get(entry.fingerprint)
    if (!old) { add.push(entry); continue }
    byId.delete(entry.fingerprint)
    if (JSON.stringify(publicEntry(old)) !== JSON.stringify(publicEntry(entry))) updated.push({ before: publicEntry(old), after: publicEntry(entry) })
  }
  const removed = new Set(byId.values())
  const group = (items: Iterable<ParsedEntry>) => {
    const grouped = new Map<string, ParsedEntry[]>()
    for (const entry of items) {
      const key = `${entry.channel}\n${entry.host}`
      const list = grouped.get(key) ?? []
      list.push(entry); grouped.set(key, list)
    }
    return grouped
  }
  const removedGroups = group(removed)
  const addedGroups = group(add)
  const added = add.filter((entry) => {
    const key = `${entry.channel}\n${entry.host}`
    const candidates = removedGroups.get(key)
    if (!entry.channel || candidates?.length !== 1 || addedGroups.get(key)?.length !== 1) return true
    removed.delete(candidates[0])
    updated.push({ before: publicEntry(candidates[0]), after: publicEntry(entry) })
    return false
  })
  return { added: added.map(publicEntry), removed: [...removed].map(publicEntry), updated }
}
