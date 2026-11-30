import { appName } from '../src/model'
import { desktopSources } from '../config/sources'
import { randomBytes, randomUUID } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import type { Availability, Config, EntryReview, EntryView, Evidence, EvidenceInput, FileData, Investigation, Match, MatchEdit, Playlist, Snapshot, Source, SourceEdit } from '../src/model'
import { chileDateTime, currentMatchAdnReference, currentMatchReference, isUniversidad } from './calendar'
import { Catalog, compareCatalog, evidenceForCatalog, premium } from './catalog'
import { compareEntries, playbackReference, type ParsedEntry } from './playlist'
import { cleanText, publicHost, reference, safeText } from './privacy'
import { builtInList, seedSources } from './seed'

const schema = `
PRAGMA foreign_keys = ON;
PRAGMA journal_mode = WAL;
CREATE TABLE IF NOT EXISTS matches (
  id TEXT PRIMARY KEY, home TEXT NOT NULL, away TEXT NOT NULL, date TEXT NOT NULL, time TEXT, kickoff TEXT,
  round TEXT NOT NULL, competition TEXT NOT NULL, venue TEXT NOT NULL, broadcaster TEXT NOT NULL,
  broadcastRef TEXT NOT NULL, calendarRef TEXT NOT NULL, status TEXT NOT NULL, manual INTEGER NOT NULL, isU INTEGER NOT NULL
) STRICT;
CREATE TABLE IF NOT EXISTS sources (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, url TEXT NOT NULL, kind TEXT NOT NULL,
  permission TEXT NOT NULL, matchId TEXT REFERENCES matches(id), monitor INTEGER NOT NULL,
  availability TEXT NOT NULL DEFAULT 'sin verificar', checkedAt TEXT, detail TEXT NOT NULL DEFAULT '', reproducible INTEGER NOT NULL DEFAULT 0
) STRICT;
CREATE TABLE IF NOT EXISTS investigations (
  id INTEGER PRIMARY KEY, matchId TEXT NOT NULL REFERENCES matches(id), startedAt TEXT NOT NULL, endedAt TEXT
) STRICT;
CREATE UNIQUE INDEX IF NOT EXISTS active_session_per_match ON investigations(matchId) WHERE endedAt IS NULL;
CREATE TABLE IF NOT EXISTS evidence (
  id INTEGER PRIMARY KEY, matchId TEXT NOT NULL REFERENCES matches(id), sessionId INTEGER REFERENCES investigations(id),
  at TEXT NOT NULL, kind TEXT NOT NULL, host TEXT NOT NULL, value TEXT NOT NULL, via TEXT NOT NULL, confidence TEXT NOT NULL,
  site TEXT, role TEXT, viaRole TEXT, sourceId TEXT REFERENCES sources(id), meta TEXT NOT NULL DEFAULT '{}'
) STRICT;
CREATE INDEX IF NOT EXISTS evidence_by_match ON evidence(matchId, id DESC);
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT;
CREATE TABLE IF NOT EXISTS playlists (id TEXT PRIMARY KEY, name TEXT NOT NULL, url TEXT NOT NULL) STRICT;
CREATE TABLE IF NOT EXISTS snapshots (
  id INTEGER PRIMARY KEY, listId TEXT NOT NULL REFERENCES playlists(id), at TEXT NOT NULL,
  count INTEGER NOT NULL, relevant INTEGER NOT NULL, origin TEXT NOT NULL, previousId INTEGER REFERENCES snapshots(id)
) STRICT;
CREATE INDEX IF NOT EXISTS snapshots_by_list ON snapshots(listId, id DESC);
CREATE TABLE IF NOT EXISTS playlist_entries (
  id INTEGER PRIMARY KEY, snapshotId INTEGER NOT NULL REFERENCES snapshots(id), fingerprint TEXT NOT NULL,
  channel TEXT NOT NULL, name TEXT NOT NULL, host TEXT NOT NULL, format TEXT NOT NULL, protocol TEXT NOT NULL, hint TEXT NOT NULL,
  relevance TEXT NOT NULL, permission TEXT NOT NULL, availability TEXT NOT NULL, UNIQUE(snapshotId, fingerprint)
) STRICT;
CREATE TABLE IF NOT EXISTS playlist_dns (
  id INTEGER PRIMARY KEY, snapshotId INTEGER NOT NULL REFERENCES snapshots(id), host TEXT NOT NULL, at TEXT NOT NULL,
  status TEXT NOT NULL, addresses TEXT NOT NULL
) STRICT;
CREATE INDEX IF NOT EXISTS dns_by_snapshot ON playlist_dns(snapshotId, host, id DESC);
CREATE TABLE IF NOT EXISTS playlist_reviews (
  id INTEGER PRIMARY KEY, entryId INTEGER NOT NULL REFERENCES playlist_entries(id), at TEXT NOT NULL,
  permission TEXT NOT NULL, availability TEXT NOT NULL, url TEXT NOT NULL
) STRICT;
CREATE INDEX IF NOT EXISTS review_by_entry ON playlist_reviews(entryId, id DESC);
CREATE TABLE IF NOT EXISTS match_playlists (
  matchId TEXT NOT NULL REFERENCES matches(id), snapshotId INTEGER NOT NULL REFERENCES snapshots(id),
  PRIMARY KEY(matchId, snapshotId)
) STRICT;
CREATE TABLE IF NOT EXISTS match_playlist_entries (
  matchId TEXT NOT NULL REFERENCES matches(id), entryId INTEGER NOT NULL REFERENCES playlist_entries(id),
  PRIMARY KEY (matchId,entryId)
) STRICT;
CREATE TABLE IF NOT EXISTS playlist_playback (
  entryId INTEGER PRIMARY KEY REFERENCES playlist_entries(id), url TEXT NOT NULL
) STRICT;
`;

const now = () => new Date().toISOString()
const matchKeys = ['id', 'home', 'away', 'date', 'time', 'kickoff', 'round', 'competition', 'venue', 'broadcaster', 'broadcastRef', 'calendarRef', 'status', 'manual', 'isU'] as const
export const defaultConfig: Config = { enabled: false, interval: 30, hours: 6 }

export class Store {
  private db: DatabaseSync
  private catalogIndex: Catalog
  constructor(path: string, seed: Match[] = []) {
    this.db = new DatabaseSync(path)
    this.db.exec(schema)
    const sourceColumns = this.db.prepare('PRAGMA table_info(sources)').all().map((row) => row.name)
    if (!sourceColumns.includes('reproducible')) this.db.exec("ALTER TABLE sources ADD COLUMN reproducible INTEGER NOT NULL DEFAULT 0")
    this.catalogIndex = new Catalog(this.db)
    this.transaction(() => {
      for (const source of seedSources) this.db.prepare('INSERT OR IGNORE INTO sources (id,name,url,kind,permission,matchId,monitor) VALUES (?,?,?,?,?,?,?)')
        .run(source.id, source.name, source.url, source.kind, source.permission, source.matchId, source.monitor)
      this.db.prepare('INSERT OR IGNORE INTO playlists VALUES (?,?,?)').run(builtInList.id, builtInList.name, builtInList.url)
      if (!this.get('la18hd-reproducible-v1')) {
        this.db.prepare("UPDATE sources SET reproducible=1 WHERE lower(name) LIKE 'la18hd%' AND url LIKE ?").run(desktopSources.knownSource + '%')
        this.set('la18hd-reproducible-v1', '1')
      }
      if (!this.matches().length) for (const match of seed) this.writeMatch(match)
      this.seedPublicMatchReferences()
      if (!this.get('playlist-key')) this.set('playlist-key', randomBytes(32).toString('hex'))
      if (!this.get('catalog-v2')) {
        this.catalogIndex.migrateEntries()
        for (const match of this.matches()) this.catalogIndex.inferChannels(match)
        for (const id of ['tnt', 'hbo']) this.catalogIndex.bindSource(id, premium.id)
        for (const source of this.sources()) this.catalogIndex.revise(source)
        for (const item of this.db.prepare("SELECT id,matchId,at,kind,host,site,sourceId FROM evidence WHERE host<>'' ORDER BY id").all()) {
          this.catalogIndex.observe(String(item.matchId), Number(item.id), item as unknown as EvidenceInput, String(item.at))
        }
        this.set('catalog-v2', '1')
      }
    })
  }
  private seedPublicMatchReferences() {
    const match = this.db.prepare("SELECT id FROM matches WHERE date='2026-11-29' AND home='Deportes Concepción' AND away LIKE '%Universidad de Chile%' LIMIT 1").get() as { id: string } | undefined
    if (!match) return
    const refs = [
      ['match-ref-tnt-2026-11-29', 'Referencia pública · TNT Sports', currentMatchReference],
      ['match-ref-adn-2026-11-29', 'Referencia pública · ADN Deportes', currentMatchAdnReference],
      ['match-ref-anfp-2026-11-29', 'Ficha pública · Campeonato Chileno', desktopSources.currentMatch.anfp],
    ] as const
    for (const [id, name, url] of refs) this.db.prepare(`INSERT OR IGNORE INTO sources (id,name,url,kind,permission,matchId,monitor,detail)
      VALUES (?,?,?,?,?,?,0,?)`).run(id, name, url, 'referencia', '', match.id, 'Referencia pública del partido · no es una señal de reproducción.')
  }
  close() { this.db.close() }
  private transaction<T>(fn: () => T) {
    this.db.exec('BEGIN IMMEDIATE')
    try { const result = fn(); this.db.exec('COMMIT'); return result } catch (error) { this.db.exec('ROLLBACK'); throw error }
  }
  get(key: string) { return (this.db.prepare('SELECT value FROM settings WHERE key=?').get(key) as { value: string } | undefined)?.value ?? null }
  set(key: string, value: string) { this.db.prepare('INSERT INTO settings VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(key, value) }
  config(): Config { return this.get('monitor') ? JSON.parse(this.get('monitor')!) : defaultConfig }
  saveConfig(input: Config) {
    if (typeof input.enabled !== 'boolean' || !Number.isInteger(input.interval) || input.interval < 15 || input.interval > 180 || !Number.isInteger(input.hours) || input.hours < 1 || input.hours > 24) throw new Error('Usa un intervalo de 15 a 180 minutos y una ventana de 1 a 24 horas.')
    this.set('monitor', JSON.stringify(input))
  }
  matches() { return this.db.prepare('SELECT * FROM matches ORDER BY date, time, id').all() as unknown as Match[] }
  match(id: string) {
    const match = this.db.prepare('SELECT * FROM matches WHERE id=?').get(id) as unknown as Match | undefined
    if (!match) throw new Error('No se encontró el partido.')
    return match
  }
  private writeMatch(match: Match) {
    this.db.prepare(`INSERT INTO matches (${matchKeys.join(',')}) VALUES (${matchKeys.map(() => '?')}) ON CONFLICT(id) DO UPDATE SET ${matchKeys.slice(1).map((key) => `${key}=excluded.${key}`)}`)
      .run(...matchKeys.map((key) => match[key]))
    this.catalogIndex.inferChannels(match)
  }
  mergeCalendar(incoming: Match[]) {
    const previous = new Map(this.matches().map((match) => [match.id, match]))
    this.transaction(() => {
      for (const match of incoming) {
        const current = previous.get(match.id)
        if (current?.manual) {
          match.date = current.date
          match.time = current.time
          match.kickoff = current.kickoff
          match.home = current.home
          match.away = current.away
          match.competition = current.competition
          match.venue = current.venue
          match.broadcaster = current.broadcaster
          match.broadcastRef = current.broadcastRef
          match.isU = current.isU
          match.manual = 1
        }
        if (current) match.status = current.status
        this.writeMatch(match)
        if (current && (match.kickoff !== current.kickoff || match.date !== current.date || match.broadcaster !== current.broadcaster)) {
          this.add(match.id, { kind: 'actividad', host: '', value: 'Actualización de programación', via: match.calendarRef, confidence: 'alta',
            meta: { anterior: `${current.date} ${current.time ?? ''}`.trim(), actual: `${match.date} ${match.time ?? ''}`.trim(), emisora: match.broadcaster } })
        }
      }
      this.set('calendar-at', now())
    })
    return incoming.length
  }
  saveMatch(input: MatchEdit) {
    const current = input.id ? this.match(input.id) : null
    const home = safeText(input.home, 100)
    const away = safeText(input.away, 100)
    const competition = safeText(input.competition, 100)
    const venue = safeText(input.venue, 140)
    const broadcaster = safeText(input.broadcaster, 120)
    const broadcastRef = input.broadcastRef ? reference(input.broadcastRef) : ''
    if (!home || !away || !competition || home === away || !['pendiente', 'en curso', 'cerrada'].includes(input.status)) throw new Error('Completa dos equipos distintos, la competición y el estado.')
    const { date, time, status } = input
    const kickoff = chileDateTime(date, time)
    const fields = { home, away, competition, venue, broadcaster, date, time, broadcastRef }
    const edited = !current || (Object.keys(fields) as Array<keyof typeof fields>).some((key) => current[key] !== fields[key])
    const id = current?.id ?? randomUUID()
    return this.transaction(() => {
      this.writeMatch({ id, ...fields, kickoff, status, round: current?.round ?? '', calendarRef: current?.calendarRef ?? '', manual: edited ? 1 : current?.manual ?? 0, isU: Number(isUniversidad(home, away)) })
      if (edited || status !== current?.status) this.add(id, { kind: 'actividad', host: '', value: current ? 'Ficha editada' : 'Partido creado', via: 'Entrada manual', confidence: 'media',
        meta: { fechaAnterior: current?.date, horaAnterior: current?.time, fecha: date, hora: time, estado: status, emisora: broadcaster } })
      return id
    })
  }
  sources() { return this.db.prepare('SELECT s.*,c.channelId FROM sources s LEFT JOIN source_channels c ON c.sourceId=s.id ORDER BY s.rowid').all() as unknown as Source[] }
  source(id: string) {
    const source = this.db.prepare('SELECT s.*,c.channelId FROM sources s LEFT JOIN source_channels c ON c.sourceId=s.id WHERE s.id=?').get(id) as unknown as Source | undefined
    if (!source) throw new Error('No se encontró la fuente.')
    return source
  }
  saveSource(input: SourceEdit) {
    const current = input.id ? this.source(input.id) : null
    if (current && ['demo', 'oficial'].includes(current.kind)) throw new Error('Las referencias oficiales incorporadas se conservan como registro de origen.')
    const { kind, matchId } = input
    if (matchId) this.match(matchId)
    if (!['candidato', 'referencia', 'integrada'].includes(kind)) throw new Error('Tipo de fuente inválido.')
    const name = safeText(input.name, 140)
    const url = input.url ? reference(input.url, kind === 'integrada', false, true) : ''
    const permission = input.permission ? reference(input.permission) : ''
    if (!name || (!url && kind !== 'candidato') || (kind === 'integrada' && !matchId)) {
      throw new Error('Completa el nombre y la referencia. Una reproducción integrada requiere un partido.')
    }
    const monitor = Number(Boolean(input.monitor && url && kind !== 'integrada'))
    const reproducible = Number(Boolean(input.reproducible ?? current?.reproducible))
    const id = current?.id ?? randomUUID()
    const same = current?.url === url && current.kind === kind && current.permission === permission
    this.transaction(() => {
      this.db.prepare(`INSERT INTO sources (id,name,url,kind,permission,matchId,monitor,availability,checkedAt,detail,reproducible) VALUES (?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET
        name=excluded.name,url=excluded.url,kind=excluded.kind,permission=excluded.permission,matchId=excluded.matchId,monitor=excluded.monitor,
        availability=excluded.availability,checkedAt=excluded.checkedAt,detail=excluded.detail,reproducible=excluded.reproducible`)
        .run(id, name, url, kind, permission, matchId, monitor, same ? current.availability : 'sin verificar', same ? current.checkedAt : null, same ? current.detail : '', reproducible)
      this.catalogIndex.bindSource(id, input.channelId === undefined ? current?.channelId ?? null : input.channelId)
      this.catalogIndex.revise(this.source(id))
      const scope = matchId ?? current?.matchId
      if (scope) this.add(scope, { kind: 'actividad', host: url ? new URL(url).hostname : '', value: `${current ? 'Fuente editada' : 'Fuente registrada'} · ${name}`, via: 'Entrada manual', confidence: 'media', sourceId: id,
        meta: { tipo: kind, evidenciaDePermiso: permission } })
    })
    return id
  }
  setAvailability(source: Source, availability: Availability, detail: string) {
    this.db.prepare('UPDATE sources SET availability=?,checkedAt=?,detail=? WHERE id=? AND url=?').run(availability, now(), detail, source.id, source.url)
  }
  session(matchId: string, close: boolean) {
    const match = this.match(matchId)
    return this.transaction(() => {
      const active = this.active(matchId)
      if (close) {
        if (!active) return null
        const endedAt = now()
        this.add(matchId, { kind: 'actividad', host: '', value: 'Sesión cerrada', via: appName, confidence: 'alta' })
        this.db.prepare('UPDATE investigations SET endedAt=? WHERE id=?').run(endedAt, active.id)
        this.db.prepare("UPDATE matches SET status='cerrada' WHERE id=?").run(match.id)
        return { ...active, endedAt }
      }
      if (active) return active
      const startedAt = now()
      const result = this.db.prepare('INSERT INTO investigations (matchId,startedAt) VALUES (?,?)').run(match.id, startedAt)
      this.db.prepare("UPDATE matches SET status='en curso' WHERE id=?").run(match.id)
      this.add(matchId, { kind: 'actividad', host: '', value: 'Sesión iniciada', via: appName, confidence: 'alta' })
      return { id: Number(result.lastInsertRowid), matchId, startedAt, endedAt: null }
    })
  }
  private active(id: string) { return (this.db.prepare('SELECT * FROM investigations WHERE matchId=? AND endedAt IS NULL').get(id) as unknown as Investigation | undefined) ?? null }
  add(matchId: string, entry: EvidenceInput) {
    const at = now()
    const result = this.db.prepare(`INSERT INTO evidence (matchId,sessionId,at,kind,host,value,via,confidence,site,role,viaRole,sourceId,meta)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(matchId, this.active(matchId)?.id ?? null, at, entry.kind, entry.host, safeText(entry.value, 8000), entry.via,
      entry.confidence, entry.site ?? null, entry.role ?? null, entry.viaRole ?? null, entry.sourceId ?? null, JSON.stringify(entry.meta ?? {}))
    if (entry.host || entry.site) this.catalogIndex.observe(matchId, Number(result.lastInsertRowid), entry, at)
  }
  catalog(matchId: string) { return this.catalogIndex.sources(this.match(matchId), this.sources()) }
  compareSources(current: string, previous: string) { return compareCatalog(this.catalog(current), this.catalog(previous)) }
  saveChannel(matchId: string, channelId: string | undefined, name: string, via: string) {
    this.match(matchId)
    return this.transaction(() => {
      const id = this.catalogIndex.associate(matchId, channelId, name, via)
      const channel = this.db.prepare('SELECT name FROM channels WHERE id=?').get(id)
      this.add(matchId, { kind: 'actividad', host: '', value: `Canal vinculado · ${channel?.name}`, via: via ? reference(via) : 'Asociación manual', confidence: 'media' })
      return id
    })
  }
  captureCatalog(matchId: string, key: string) {
    const item = this.catalog(matchId).sources.find((candidate) => candidate.key === key)
    if (!item) throw new Error('La fuente ya no figura en el catálogo de este partido.')
    this.add(matchId, evidenceForCatalog(item))
  }
  dossier(matchId: string, limit = 5000): FileData {
    this.match(matchId)
    const rows = this.db.prepare('SELECT * FROM evidence WHERE matchId=? ORDER BY id DESC LIMIT ?').all(matchId, limit) as unknown as Array<Omit<Evidence, 'meta'> & { meta: string }>
    return { evidence: rows.map((row) => ({ ...row, meta: JSON.parse(row.meta) })),
      sessions: this.db.prepare('SELECT * FROM investigations WHERE matchId=? ORDER BY id DESC').all(matchId) as unknown as Investigation[],
      playlistLinks: this.db.prepare('SELECT snapshots.* FROM snapshots JOIN match_playlists ON snapshotId=id WHERE matchId=? ORDER BY id DESC').all(matchId) as unknown as Snapshot[] }
  }
  investigated() { return (this.db.prepare('SELECT DISTINCT matchId FROM evidence').all() as Array<{ matchId: string }>).map((row) => row.matchId) }
  lists() { return this.db.prepare('SELECT * FROM playlists ORDER BY rowid').all() as unknown as Playlist[] }
  list(id: string) {
    const list = this.db.prepare('SELECT * FROM playlists WHERE id=?').get(id) as unknown as Playlist | undefined
    if (!list) throw new Error('Lista M3U no encontrada.')
    return list
  }
  saveList(input: Playlist) {
    if (input.id === builtInList.id) throw new Error('La referencia de iptv-org está fijada al proyecto público.')
    if (input.id) this.list(input.id)
    const id = input.id || randomUUID()
    const name = safeText(input.name, 120)
    const url = input.url ? reference(input.url, true) : ''
    if (!name) throw new Error('La lista necesita un nombre.')
    if (url && !/\.m3u8?$/i.test(new URL(url).pathname)) throw new Error('Usa la URL directa del catálogo .m3u o .m3u8.')
    this.db.prepare('INSERT INTO playlists VALUES (?,?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name,url=excluded.url').run(id, name, url)
    return id
  }
  snapshots() { return this.db.prepare('SELECT * FROM snapshots ORDER BY id DESC').all() as unknown as Snapshot[] }
  snapshot(id: number) {
    const item = this.db.prepare('SELECT * FROM snapshots WHERE id=?').get(id) as unknown as Snapshot | undefined
    if (!item) throw new Error('Versión M3U no encontrada.')
    return item
  }
  saveSnapshot(listId: string, origin: string, entries: ParsedEntry[]) {
    this.list(listId)
    return this.transaction(() => {
      const previous = this.db.prepare('SELECT id FROM snapshots WHERE listId=? ORDER BY id DESC LIMIT 1').get(listId) as { id: number } | undefined
      const result = this.db.prepare('INSERT INTO snapshots (listId,at,count,relevant,origin,previousId) VALUES (?,?,?,?,?,?)')
        .run(listId, now(), entries.length, entries.filter((entry) => entry.relevance !== 'otro').length, origin, previous?.id ?? null)
      const id = Number(result.lastInsertRowid)
      const insert = this.db.prepare(`INSERT INTO playlist_entries (snapshotId, fingerprint, channel, name, host, format, protocol, hint, relevance, permission, availability,groupName,referenceOrigin,channelId)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
      const snapshot = this.snapshot(id)
      for (const entry of entries) insert.run(id, entry.fingerprint, entry.channel, entry.name, entry.host, entry.format, entry.protocol, entry.hint, entry.relevance, entry.permission, entry.availability,
        entry.group, entry.referenceOrigin, this.catalogIndex.indexEntry(entry, snapshot.at))
      this.autoAssociateSnapshot(id)
      return this.snapshot(id)
    })
  }
  private autoAssociateSnapshot(snapshotId: number) {
    const matches = this.db.prepare(`SELECT DISTINCT m.id
      FROM matches m JOIN match_channels mc ON mc.matchId=m.id
      JOIN playlist_entries pe ON pe.snapshotId=? AND (pe.relevance<>'otro' OR pe.channelId=mc.channelId)
      WHERE m.isU=1`).all(snapshotId) as Array<{ id: string }>
    for (const match of matches) {
      const relation = this.db.prepare('INSERT OR IGNORE INTO match_playlists (matchId,snapshotId) VALUES (?,?)').run(match.id, snapshotId)
      const linked = this.db.prepare(`INSERT OR IGNORE INTO match_playlist_entries (matchId,entryId)
        SELECT ?,id FROM playlist_entries WHERE snapshotId=? AND relevance<>'otro'`).run(match.id, snapshotId)
      if (relation.changes || linked.changes) {
        this.add(match.id, { kind: 'actividad', host: '', value: `M3U vinculada automáticamente · versión ${snapshotId}`, via: 'Catálogo público iptv-org', confidence: 'media',
          meta: { snapshotId, entries: linked.changes, association: 'Referencia de catálogo. No acredita autorización ni operación.' } })
      }
    }
  }
  entries(id: number) {
    this.snapshot(id)
    return this.db.prepare(`SELECT e.id, channel, name, e.host, format, protocol, hint, relevance, groupName AS 'group', referenceOrigin,
      coalesce(r.permission,e.permission) AS permission, coalesce(r.availability,e.availability) AS availability,
      r.url AS reviewUrl, r.at AS reviewedAt,
      d.status AS hostStatus, d.at AS hostChecked FROM playlist_entries e
      LEFT JOIN playlist_reviews r ON r.id=(SELECT id FROM playlist_reviews WHERE entryId=e.id ORDER BY id DESC LIMIT 1)
      LEFT JOIN playlist_dns d ON d.id =
      (SELECT id FROM playlist_dns WHERE snapshotId=e.snapshotId AND host=e.host ORDER BY id DESC LIMIT 1)
      WHERE e.snapshotId=? ORDER BY CASE relevance WHEN 'Chile' THEN 0 WHEN 'otro' THEN 2 ELSE 1 END, e.id`).all(id) as unknown as EntryView[]
  }
  attachPlaylistEntry(matchId: string, snapshotId: number, entryId: number) {
    this.match(matchId)
    const snapshot = this.snapshot(snapshotId)
    const entry = this.entries(snapshotId).find((item) => item.id === entryId)
    if (!entry) throw new Error('No se encontró la entrada de esta versión.')
    this.transaction(() => {
      const insert = this.db.prepare('INSERT OR IGNORE INTO match_playlist_entries VALUES (?,?)').run(matchId, entryId)
      if (insert.changes) this.add(matchId, this.playlistEvidence(snapshot, entry))
    })
  }
  playableEntry(matchId: string, snapshotId: number, entryId: number) {
    const selected = this.catalog(matchId).sources.find((row) => row.snapshotId === snapshotId && row.entryId === entryId)
    if (!selected) throw new Error('Vincula esta entrada al partido antes de reproducirla.')
    const entry = this.entries(snapshotId).find((item) => item.id === entryId)
    if (!entry) throw new Error('No se encontró la entrada de esta versión.')
    if (!selected.playlistPlayback) throw new Error('Usa la versión actual de esta entrada para reproducirla.')
    const record = this.db.prepare(`SELECT e.fingerprint,p.url FROM playlist_entries e LEFT JOIN playlist_playback p ON p.entryId=e.id
      WHERE e.snapshotId=? AND e.id=?`).get(snapshotId, entryId) as { fingerprint: string; url: string | null }
    return { entry, ...record }
  }
  rememberPlaylistUrl(entryId: number, address: string) {
    this.db.prepare('INSERT INTO playlist_playback VALUES (?,?) ON CONFLICT(entryId) DO UPDATE SET url=excluded.url').run(entryId, playbackReference(address))
  }
  compare(from: number, to: number) {
    if (this.snapshot(from).listId !== this.snapshot(to).listId) throw new Error('Selecciona dos versiones de la misma lista.')
    const entries = (id: number) => this.db.prepare(`SELECT e.channel,e.name,e.host,e.format,e.protocol,e.hint,e.relevance,e.groupName AS 'group',e.referenceOrigin,
      coalesce(r.permission,e.permission) AS permission, coalesce(r.availability,e.availability) AS availability, e.fingerprint
      FROM playlist_entries e LEFT JOIN playlist_reviews r ON r.id=(SELECT id FROM playlist_reviews WHERE entryId=e.id ORDER BY id DESC LIMIT 1)
      WHERE snapshotId=?`).all(id) as unknown as ParsedEntry[]
    return compareEntries(entries(from), entries(to))
  }
  link(matchId: string, snapshotId: number) {
    this.match(matchId)
    const snapshot = this.snapshot(snapshotId)
    const entries = this.entries(snapshotId).filter((entry) => entry.relevance !== 'otro')
    return this.transaction(() => {
      if (!this.db.prepare('INSERT OR IGNORE INTO match_playlists VALUES (?,?)').run(matchId, snapshotId).changes) return 0
      this.add(matchId, { kind: 'actividad', host: '', value: `Lista vinculada · ${this.list(snapshot.listId).name}`, via: snapshot.origin, confidence: 'alta',
        meta: { versión: snapshot.id, captura: snapshot.at, entradas: snapshot.count, coincidencias: snapshot.relevant } })
      for (const entry of entries) this.add(matchId, this.playlistEvidence(snapshot, entry))
      return entries.length
    })
  }
  private playlistEvidence(snapshot: Snapshot, entry: EntryView): EvidenceInput {
    return { kind: 'referencia M3U', host: entry.host, value: entry.name, confidence: 'baja', via: snapshot.origin,
      meta: { versión: snapshot.id, captura: snapshot.at, tvgId: entry.channel, grupo: entry.group, origen: entry.referenceOrigin, formato: entry.format, protocolo: entry.protocol,
        alcance: entry.relevance, disponibilidadDeSeñal: entry.availability, autorización: entry.permission, dominio: entry.hostStatus,
        dnsObservadoEn: entry.hostChecked, referenciaDeRevisión: entry.reviewUrl, revisión: entry.reviewedAt } }
  }
  reviewEntry(input: EntryReview) {
    const entry = this.entries(input.snapshotId).find((item) => item.id === input.entryId)
    if (!entry || !['sin autorización acreditada', 'autorización acreditada', 'solo proveedor oficial'].includes(input.permission) ||
      !['sin comprobar', 'disponibilidad corroborada', 'no disponible según referencia'].includes(input.availability)) throw new Error('Revisión M3U inválida.')
    const url = reference(input.url)
    this.transaction(() => {
      const at = now()
      this.db.prepare('INSERT INTO playlist_reviews (entryId,at,permission,availability,url) VALUES (?,?,?,?,?)').run(entry.id, at, input.permission, input.availability, url)
      for (const row of this.db.prepare('SELECT matchId FROM match_playlists WHERE snapshotId=?').all(input.snapshotId)) {
        this.add(String(row.matchId), { kind: 'referencia M3U', host: entry.host, value: `Revisión documental · ${entry.name}`, via: url, confidence: 'media',
          meta: { versión: input.snapshotId, revisión: at, disponibilidadDeSeñal: input.availability, autorización: input.permission } })
      }
    })
  }
  logPlaylistDns(snapshotId: number, host: string, status: string, addresses: string[]) {
    const snapshot = this.snapshot(snapshotId)
    if (!publicHost(host) || !this.db.prepare('SELECT 1 FROM playlist_entries WHERE snapshotId=? AND host=?').get(snapshotId, host)) throw new Error('El dominio no pertenece a la versión seleccionada.')
    this.transaction(() => {
      const at = now()
      this.db.prepare('INSERT INTO playlist_dns (snapshotId,host,at,status,addresses) VALUES (?,?,?,?,?)').run(snapshotId, host, at, status, JSON.stringify(addresses))
      for (const row of this.db.prepare('SELECT matchId FROM match_playlists WHERE snapshotId=?').all(snapshotId)) {
        this.add(String(row.matchId), { kind: 'infraestructura', host, value: `M3U · ${status}`, via: 'DNS del sistema · referencia M3U', confidence: 'alta',
          meta: { versión: snapshot.id, ip: addresses, estadoSeñal: 'sin comprobar' } })
      }
    })
  }
}
