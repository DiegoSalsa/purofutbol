import { createHash } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type { CatalogSource, Channel, Entry, EvidenceInput, Match, MatchCatalog, MatchChannel, Source } from '../src/model'
import { format, publicHost, reference, safeText } from './privacy'

const schema = `
CREATE TABLE IF NOT EXISTS channels (id TEXT PRIMARY KEY, name TEXT NOT NULL, region TEXT NOT NULL) STRICT;
CREATE TABLE IF NOT EXISTS match_channels (
  matchId TEXT NOT NULL REFERENCES matches(id), channelId TEXT NOT NULL REFERENCES channels(id),
  via TEXT NOT NULL, at TEXT NOT NULL, automatic INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(matchId, channelId)
) STRICT;
CREATE TABLE IF NOT EXISTS source_channels (
  sourceId TEXT PRIMARY KEY REFERENCES sources(id), channelId TEXT NOT NULL REFERENCES channels(id)
) STRICT;
CREATE TABLE IF NOT EXISTS domains (host TEXT PRIMARY KEY, firstSeen TEXT NOT NULL, lastSeen TEXT NOT NULL) STRICT;
CREATE TABLE IF NOT EXISTS players (
  matchId TEXT NOT NULL REFERENCES matches(id), sourceKey TEXT NOT NULL, host TEXT NOT NULL REFERENCES domains(host),
  firstSeen TEXT NOT NULL, lastSeen TEXT NOT NULL, evidenceId INTEGER NOT NULL REFERENCES evidence(id),
  PRIMARY KEY(matchId, sourceKey, host)
) STRICT;
CREATE TABLE IF NOT EXISTS source_revisions (
  id INTEGER PRIMARY KEY, sourceId TEXT NOT NULL REFERENCES sources(id), matchId TEXT REFERENCES matches(id),
  channelId TEXT REFERENCES channels(id), name TEXT NOT NULL, resource TEXT NOT NULL, reference TEXT NOT NULL,
  host TEXT REFERENCES domains(host), at TEXT NOT NULL, address TEXT NOT NULL
) STRICT;
CREATE INDEX IF NOT EXISTS revisions_by_source ON source_revisions(sourceId, id DESC);
CREATE INDEX IF NOT EXISTS match_players ON players(matchId,lastSeen DESC);
`;

export const premium: Channel = { id: 'tnt-sports-premium-cl', name: 'TNT Sports Premium', region: 'Chile' }
const tnt: Channel = { id: 'tnt-sports-cl', name: 'TNT Sports', region: 'Chile' }
const now = () => new Date().toISOString()
const keyFor = (value: string) => createHash('sha256').update(value).digest('hex').slice(0, 24)

export function channelFor(entry: Pick<Entry, 'channel' | 'name' | 'relevance'>): Channel {
  const tvgId = entry.channel.split('@')[0].trim().toLowerCase()
  const premiumName = /premium/i.test(`${tvgId} ${entry.name}`)
  if (entry.relevance === 'Chile' && premiumName) return premium
  if (entry.relevance === 'Chile' && (tvgId === 'tntsports.cl' || (!tvgId && /^tnt\s*sports(?:\s*(?:chile|hd|sd)|\s*\(\d+p\))*$/i.test(entry.name)))) return tnt
  const country = entry.relevance === 'otro' ? (/\.cl$/i.test(tvgId) ? 'Chile' : '') : entry.relevance
  const label = entry.name.replace(/\s*\(\d{3,4}p\)|\s*\[[^\]]*\]/gi, '').trim()
  return { id: `m3u-${keyFor(`${tvgId || label.toLowerCase()}/${country}`)}`, name: label || tvgId || 'Canal sin nombre', region: country }
}

export function resourceOf(source: Source) {
  return source.url ? format(new URL(source.url).pathname) || (source.kind === 'integrada' ? 'Página de reproductor' : 'Página pública') : 'Sin página registrada'
}

export function playbackFor(source: Source) {
  const resource = resourceOf(source)
  if (source.kind === 'demo') return { playable: true, reason: 'Muestra pública de compatibilidad.' }
  if (source.kind === 'oficial') return { playable: false, reason: 'El acceso a la emisión se gestiona con el proveedor oficial.' }
  if (source.reproducible === 1) return { playable: true, reason: 'Reproducción marcada manualmente.' }
  if (source.kind !== 'integrada' || !source.permission) return { playable: false, reason: 'Permiso de integración pendiente de acreditar.' }
  if (source.availability !== 'responde') return { playable: false, reason: source.detail || 'Comprueba la fuente antes de reproducir.' }
  if (['DASH', 'Segmento multimedia'].includes(resource)) return { playable: false, reason: `${resource} se conserva como metadato. Usa la página autorizada del proveedor.` }
  return { playable: true, reason: resource === 'Página de reproductor' ? 'Página autorizada. La reproducción depende de los controles del proveedor.' : 'Permiso documentado y comprobación compatible.' }
}

type PlaylistRow = Entry & { id: number; channelId: string; snapshotId: number; capturedAt: string; origin: string; historical: number; attached: number; channelName: string; reviewUrl: string | null; reviewedAt: string | null; hostStatus: string | null; hostChecked: string | null }
type RevisionRow = { id: number; sourceId: string; name: string; resource: string; reference: string; host: string | null; at: string; matchId: string | null; channel: string | null }

export class Catalog {
  constructor(private db: DatabaseSync) {
    db.exec(schema)
    const columns = db.prepare('PRAGMA table_info(playlist_entries)').all().map((row) => row.name)
    if (!columns.includes('groupName')) db.exec("ALTER TABLE playlist_entries ADD COLUMN groupName TEXT NOT NULL DEFAULT ''")
    if (!columns.includes('referenceOrigin')) db.exec("ALTER TABLE playlist_entries ADD COLUMN referenceOrigin TEXT NOT NULL DEFAULT ''")
    if (!columns.includes('channelId')) db.exec('ALTER TABLE playlist_entries ADD COLUMN channelId TEXT REFERENCES channels(id)')
    db.exec(`CREATE INDEX IF NOT EXISTS playlist_entries_by_channel ON playlist_entries(channelId,snapshotId);
      CREATE INDEX IF NOT EXISTS playlist_entries_by_reference ON playlist_entries(fingerprint,snapshotId);`)
    this.channel(premium); this.channel(tnt)
  }
  private channel(channel: Channel) {
    this.db.prepare('INSERT OR IGNORE INTO channels VALUES (?,?,?)').run(channel.id, channel.name, channel.region)
    return channel.id
  }
  indexEntry(entry: Entry, at: string) {
    this.domain(entry.host, at)
    return this.channel(channelFor(entry))
  }
  migrateEntries() {
    const entries = this.db.prepare('SELECT e.id,e.channel,e.name,e.relevance,e.host,s.at FROM playlist_entries e JOIN snapshots s ON s.id=e.snapshotId WHERE e.channelId IS NULL').all() as unknown as Array<Entry & { id: number; at: string }>
    const update = this.db.prepare('UPDATE playlist_entries SET channelId=? WHERE id=?')
    for (const entry of entries) update.run(this.indexEntry(entry, entry.at), entry.id)
  }
  domain(host: string, at: string) {
    const canonical = publicHost(host)
    if (!canonical) return null
    this.db.prepare(`INSERT INTO domains VALUES (?,?,?) ON CONFLICT(host) DO UPDATE SET
      firstSeen=min(firstSeen,excluded.firstSeen),lastSeen=max(lastSeen,excluded.lastSeen)`).run(canonical, at, at)
    return canonical
  }
  observe(matchId: string, id: number, item: EvidenceInput, at: string) {
    const host = this.domain(item.host, at)
    if (item.site) this.domain(item.site, at)
    if (host && item.kind === 'iframe') this.db.prepare(`INSERT INTO players VALUES (?,?,?,?,?,?) ON CONFLICT(matchId,sourceKey,host) DO UPDATE SET
      firstSeen=min(firstSeen,excluded.firstSeen),lastSeen=max(lastSeen,excluded.lastSeen),evidenceId=CASE WHEN excluded.lastSeen>=lastSeen THEN excluded.evidenceId ELSE evidenceId END`)
      .run(matchId, item.sourceId ?? '', host, at, at, id)
  }
  inferChannels(match: Match) {
    if (/tnt\s*sports\s*premium/i.test(match.broadcaster)) {
      this.db.prepare(`INSERT INTO match_channels VALUES (?,?,?,?,1) ON CONFLICT(matchId, channelId) DO UPDATE SET via=excluded.via
        WHERE match_channels.automatic=1 AND match_channels.via<>excluded.via`)
        .run(match.id, premium.id, match.broadcastRef || match.calendarRef || 'Emisora registrada en la ficha', now())
    } else this.db.prepare('DELETE FROM match_channels WHERE matchId=? AND channelId=? AND automatic=1').run(match.id, premium.id)
  }
  associate(matchId: string, id: string | undefined, name: string, via: string) {
    const label = safeText(name, 100)
    if (!id && !label) throw new Error('Indica un canal de referencia.')
    const channelId = id || this.channel({ id: `manual-${keyFor(label.toLowerCase())}`, name: label, region: '' })
    if (!this.db.prepare('SELECT 1 FROM channels WHERE id=?').get(channelId)) throw new Error('El canal seleccionado no existe.')
    this.db.prepare(`INSERT INTO match_channels VALUES (?,?,?,?,0) ON CONFLICT(matchId,channelId) DO UPDATE SET via=excluded.via, at=excluded.at, automatic=0`)
      .run(matchId, channelId, via ? reference(via) : 'Asociación manual en expediente', now())
    return channelId
  }
  bindSource(sourceId: string, channelId: string | null) {
    if (!channelId) this.db.prepare('DELETE FROM source_channels WHERE sourceId=?').run(sourceId)
    else {
      if (!this.db.prepare('SELECT 1 FROM channels WHERE id=?').get(channelId)) throw new Error('No se encontró el canal registrado.')
      this.db.prepare('INSERT INTO source_channels VALUES (?,?) ON CONFLICT(sourceId) DO UPDATE SET channelId=excluded.channelId').run(sourceId, channelId)
    }
  }
  revise(source: Source) {
    const at = now()
    const host = source.url ? this.domain(new URL(source.url).hostname, at) : null
    const ref = source.url ? (source.kind === 'integrada' ? source.permission || source.url : source.url) : ''
    const address = source.url ? keyFor(source.url) : ''
    const last = this.db.prepare('SELECT * FROM source_revisions WHERE sourceId=? ORDER BY id DESC LIMIT 1').get(source.id)
    if (last?.name === source.name && last?.resource === resourceOf(source) && last?.reference === ref && last?.host === host && last?.matchId === source.matchId && last?.channelId === (source.channelId ?? null) && last?.address === address) return
    this.db.prepare('INSERT INTO source_revisions (sourceId,matchId,channelId,name,resource,reference,host,at,address) VALUES (?,?,?,?,?,?,?,?,?)')
      .run(source.id, source.matchId, source.channelId ?? null, source.name, resourceOf(source), ref, host, at, address)
  }
  sources(match: Match, sources: Source[]): MatchCatalog {
    const channels = this.db.prepare('SELECT c.*,m.via,m.at FROM match_channels m JOIN channels c ON c.id=m.channelId WHERE m.matchId=? ORDER BY c.name').all(match.id) as unknown as MatchChannel[]
    const availableChannels = this.db.prepare('SELECT * FROM channels ORDER BY name,region LIMIT 800').all() as unknown as Channel[]
    const names = new Map(availableChannels.map((channel) => [channel.id, channel.name]))
    const rows: CatalogSource[] = []
    const channelIds = new Set(channels.map((channel) => channel.id))
    for (const source of sources) {
      if ((source.matchId && source.matchId !== match.id) || source.kind === 'demo' || !source.url) continue
      if (source.kind === 'oficial') continue
      if (!source.matchId && source.channelId && !channelIds.has(source.channelId)) continue
      const host = new URL(source.url).hostname
      const allowed = playbackFor(source)
      const resource = resourceOf(source)
      const state = source.reproducible === 1 ? 'reproducible' : source.availability === 'restringida' || source.availability === 'aplazada' ? 'restringida' : source.availability === 'sin respuesta' ? 'inaccesible' : allowed.playable && resource !== 'Página de reproductor' ? 'reproducible y autorizada' : source.availability === 'responde' ? 'página accesible' : 'detectada, sin verificar'
      rows.push({ key: `source:${source.id}`, kind: 'fuente', name: source.name, host, reference: source.kind === 'integrada' ? source.permission || source.url : source.url,
        channel: names.get(source.channelId ?? '') ?? '', group: '', resource, sourceId: source.id, state, ...allowed, checkedAt: source.checkedAt, observedAt: null })
    }
    const refs = this.db.prepare(`SELECT e.id,e.channel,e.name,e.host,e.format,e.protocol,e.groupName AS 'group',e.referenceOrigin,e.relevance,e.hint,
      e.channelId,e.snapshotId,s.at AS capturedAt,s.origin,c.name AS channelName,coalesce(r.permission,e.permission) AS permission,
      coalesce(r.availability,e.availability) AS availability,r.url AS reviewUrl,r.at AS reviewedAt,d.status AS hostStatus,d.at AS hostChecked,
      (s.id<>(SELECT max(id) FROM snapshots WHERE listId=s.listId)) AS historical,(mp.snapshotId IS NOT NULL) AS attached
      FROM playlist_entries e JOIN snapshots s ON s.id=e.snapshotId JOIN channels c ON c.id=e.channelId
      LEFT JOIN match_playlists mp ON mp.snapshotId=s.id AND mp.matchId=?
      LEFT JOIN match_playlist_entries me ON me.entryId=e.id AND me.matchId=?
      LEFT JOIN playlist_reviews r ON r.id=(SELECT id FROM playlist_reviews WHERE entryId=e.id ORDER BY id DESC LIMIT 1)
      LEFT JOIN playlist_dns d ON d.id=(SELECT id FROM playlist_dns WHERE snapshotId=s.id AND host=e.host ORDER BY id DESC LIMIT 1)
      WHERE (me.entryId IS NOT NULL OR e.channelId IN (SELECT channelId FROM match_channels WHERE matchId=?)
        OR (e.relevance<>'otro' AND (mp.snapshotId IS NOT NULL OR EXISTS(SELECT 1 FROM match_channels WHERE matchId=? AND channelId=?))))
      AND (me.entryId IS NOT NULL OR mp.snapshotId IS NOT NULL OR s.id=(SELECT max(id) FROM snapshots WHERE listId=s.listId)
        OR s.id=(SELECT max(pe.snapshotId) FROM playlist_entries pe JOIN snapshots ps ON ps.id=pe.snapshotId WHERE ps.listId=s.listId AND pe.fingerprint=e.fingerprint))
      ORDER BY historical, CASE WHEN e.channelId IN (SELECT channelId FROM match_channels WHERE matchId=?) THEN 0 ELSE 1 END,s.id DESC,e.id LIMIT 800`)
      .all(match.id, match.id, match.id, match.id, premium.id, match.id) as unknown as PlaylistRow[]
    for (const entry of refs) {
      const related = channelIds.has(entry.channelId) ? '' : 'Coincidencia de catálogo sin confirmar para el partido. '
      rows.push({ key: `m3u:${entry.id}`, kind: 'M3U', name: entry.name, host: entry.host, reference: entry.origin, channel: entry.channelName, group: entry.group,
        resource: `${entry.protocol} · ${entry.format}`, state: entry.historical ? 'histórica' : entry.availability === 'no disponible según referencia' ? 'inaccesible' : entry.permission === 'solo proveedor oficial' ? 'restringida' : entry.reviewedAt ? 'revisada documentalmente' : 'detectada, sin verificar',
        reason: `${related}${entry.historical ? 'Versión anterior del catálogo.' : 'Pulsa Reproducir para comprobar la señal.'}`, checkedAt: entry.reviewedAt || entry.hostChecked,
        observedAt: entry.capturedAt, snapshotId: entry.snapshotId, entryId: entry.id, playable: false, playlistPlayback: !entry.historical })
    }
    const players = this.db.prepare(`SELECT p.*,e.meta,COALESCE(p.lastSeen<(SELECT max(at) FROM source_revisions WHERE sourceId=p.sourceKey),0) AS historical
      FROM players p JOIN evidence e ON e.id=p.evidenceId WHERE p.matchId=? ORDER BY p.lastSeen DESC LIMIT 250`).all(match.id) as Array<{ sourceKey: string; host: string; lastSeen: string; evidenceId: number; meta: string; historical: number }>
    for (const player of players) {
      const origin = JSON.parse(player.meta).origen as string | undefined
      rows.push({ key: `player:${player.evidenceId}`, kind: 'iframe', name: `Iframe · ${player.host}`, host: player.host, reference: origin ?? '', channel: names.get(sources.find((source) => source.id === player.sourceKey)?.channelId ?? '') ?? '', group: '',
        resource: 'Iframe · posible reproductor', state: player.historical ? 'histórica' : 'detectada, sin verificar', reason: 'Iframe observado. Compatibilidad y permiso de reproducción pendientes de acreditar.', checkedAt: null,
        observedAt: player.lastSeen, evidenceId: player.evidenceId, playable: false })
    }
    const history = this.db.prepare(`SELECT r.*,c.name AS channel FROM source_revisions r LEFT JOIN channels c ON c.id=r.channelId
      WHERE r.host IS NOT NULL AND (r.matchId=? OR (r.matchId IS NULL AND r.sourceId IN (SELECT DISTINCT sourceId FROM evidence WHERE matchId=?) ))
      AND r.id<>(SELECT max(id) FROM source_revisions WHERE sourceId=r.sourceId) ORDER BY r.id DESC LIMIT 160`).all(match.id, match.id) as unknown as RevisionRow[]
    for (const item of history) rows.push({ key: `history:${item.id}`, kind: 'versión anterior', name: item.name, host: item.host ?? '', reference: item.reference, channel: item.channel ?? '', group: '', resource: item.resource,
      state: 'histórica', reason: 'Versión anterior de la fuente. Conservada como referencia de investigación.', checkedAt: null, observedAt: item.at, playable: false })
    return { channels, availableChannels, sources: rows }
  }
}

export function evidenceForCatalog(row: CatalogSource): EvidenceInput {
  return { kind: row.kind === 'M3U' ? 'referencia M3U' : 'actividad', host: row.host, value: row.name, via: row.reference || 'Catálogo del partido', confidence: row.kind === 'M3U' ? 'baja' : 'media',
    meta: { fuente: row.kind, canal: row.channel, recurso: row.resource, clasificación: row.state, comprobación: row.checkedAt, observadaEn: row.observedAt, versión: row.snapshotId, evidencia: row.evidenceId }, sourceId: row.sourceId }
}

export function compareCatalog(current: MatchCatalog, previous: MatchCatalog) {
  const key = (row: CatalogSource) => JSON.stringify([row.kind, row.name, row.host, row.channel, row.resource])
  const old = new Map(previous.sources.map((row) => [key(row), row]))
  const selected = new Map(current.sources.map((row) => [key(row), row]))
  return { shared: [...selected].filter(([id]) => old.has(id)).map(([, row]) => row), currentOnly: [...selected].filter(([id]) => !old.has(id)).map(([, row]) => row),
    previousOnly: [...old].filter(([id]) => !selected.has(id)).map(([, row]) => row) }
}
