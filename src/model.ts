export const appName = 'PuroFutbol'

export type Confidence = 'alta' | 'media' | 'baja'
export type ResearchStatus = 'pendiente' | 'en curso' | 'cerrada'
export type SourceKind = 'candidato' | 'referencia' | 'oficial' | 'integrada' | 'demo'
export type Availability = 'sin verificar' | 'responde' | 'restringida' | 'sin respuesta' | 'aplazada'
export type Role = 'portal' | 'reproductor' | 'recursos' | 'infraestructura'
export type EvidenceKind = 'página' | 'redirección' | 'iframe' | 'recurso' | 'multimedia' | 'infraestructura' | 'referencia M3U' | 'actividad' | 'nota'

export interface Match {
  id: string
  home: string
  away: string
  date: string
  time: string | null
  kickoff: string | null
  round: string
  competition: string
  venue: string
  broadcaster: string
  broadcastRef: string
  calendarRef: string
  status: ResearchStatus
  manual: number
  isU: number
}

export interface Source {
  id: string
  name: string
  url: string
  kind: SourceKind
  permission: string
  matchId: string | null
  monitor: number
  availability: Availability
  checkedAt: string | null
  detail: string
  reproducible?: number
  channelId?: string | null
}

export interface Channel { id: string; name: string; region: string }
export interface MatchChannel extends Channel { via: string; at: string }
export type CatalogState = 'reproducible' | 'reproducible y autorizada' | 'detectada, sin verificar' | 'inaccesible' | 'restringida' | 'histórica' | 'página accesible' | 'revisada documentalmente'
export interface CatalogSource {
  key: string
  kind: 'fuente' | 'M3U' | 'iframe' | 'versión anterior'
  name: string
  host: string
  reference: string
  channel: string
  group: string
  resource: string
  state: CatalogState
  reason: string
  checkedAt: string | null
  observedAt: string | null
  sourceId?: string
  snapshotId?: number
  entryId?: number
  evidenceId?: number
  playable: boolean
  playlistPlayback?: boolean
}
export interface MatchCatalog { channels: MatchChannel[]; availableChannels: Channel[]; sources: CatalogSource[] }
export interface SourceComparison { shared: CatalogSource[]; currentOnly: CatalogSource[]; previousOnly: CatalogSource[] }

export interface Investigation {
  id: number
  matchId: string
  startedAt: string
  endedAt: string | null
}

export interface EvidenceInput {
  kind: EvidenceKind
  host: string
  value: string
  via: string
  confidence: Confidence
  site?: string
  role?: Role
  viaRole?: Role
  sourceId?: string | null
  meta?: Record<string, unknown>
}

export interface Evidence extends EvidenceInput {
  id: number
  matchId: string
  sessionId: number | null
  at: string
  meta: Record<string, unknown>
}

export interface Playlist { id: string; name: string; url: string }
export interface Snapshot { id: number; listId: string; at: string; count: number; relevant: number; origin: string; previousId: number | null }
export interface Entry {
  channel: string
  name: string
  group: string
  referenceOrigin: string
  host: string
  format: string
  protocol: string
  hint: string
  relevance: 'Chile' | 'regional' | 'sin país confirmado' | 'otro'
  permission: 'sin autorización acreditada' | 'autorización acreditada' | 'solo proveedor oficial'
  availability: 'sin comprobar' | 'disponibilidad corroborada' | 'no disponible según referencia'
}
export interface EntryView extends Entry { id: number; hostStatus: string | null; hostChecked: string | null; reviewUrl: string | null; reviewedAt: string | null }
export interface EntryReview { snapshotId: number; entryId: number; permission: Entry['permission']; availability: Entry['availability']; url: string }
export interface PlaylistDiff { added: Entry[]; removed: Entry[]; updated: Array<{ before: Entry; after: Entry }> }
export interface Config { enabled: boolean; interval: number; hours: number }
export interface Workspace {
  matches: Match[]; sources: Source[]; lists: Playlist[]; snapshots: Snapshot[]; config: Config
  calendarAt: string | null; nextScanAt: string | null; running: boolean
  investigated: string[]
}
export interface FileData { evidence: Evidence[]; sessions: Investigation[]; playlistLinks: Snapshot[] }
export interface ViewerState { mode: 'inspección' | 'reproducción' | null; phase: 'inactivo' | 'cargando' | 'lista' | 'error'; name: string; host: string; message: string; fullscreen: boolean }
export interface Bounds { x: number; y: number; width: number; height: number }
export type MatchEdit = Pick<Match, 'id' | 'home' | 'away' | 'date' | 'time' | 'competition' | 'venue' | 'broadcaster' | 'broadcastRef' | 'status'>
export type SourceEdit = Pick<Source, 'id' | 'name' | 'url' | 'kind' | 'permission' | 'monitor' | 'matchId' | 'channelId' | 'reproducible'>
export type ExportFormat = 'json' | 'csv' | 'html' | 'timeline'

export interface Commands {
  workspace: [null, Workspace]
  dossier: [string, FileData]
  calendar: [null, number]
  saveMatch: [MatchEdit, string]
  session: [{ matchId: string; close: boolean }, Investigation | null]
  note: [{ matchId: string; value: string }, null]
  saveSource: [SourceEdit, string]
  probe: [{ matchId: string; sourceId: string }, null]
  scan: [string, number]
  infra: [{ matchId: string; host: string }, null]
  view: [{ matchId: string; sourceId: string; mode: 'inspección' | 'reproducción'; bounds: Bounds }, null]
  bounds: [Bounds, null]
  closeView: [null, null]
  fullscreenView: [boolean, null]
  external: [{ matchId: string; sourceId: string }, null]
  official: ['calendar' | 'iptv' | 'broadcast', null]
  config: [Config, null]
  export: [{ matchId: string; format: ExportFormat }, string | null]
  saveList: [{ id: string; name: string; url: string }, string]
  updateList: [string, Snapshot]
  importList: [{ listId: string }, Snapshot | null]
  entries: [number, EntryView[]]
  diff: [{ from: number; to: number }, PlaylistDiff]
  linkList: [{ matchId: string; snapshotId: number }, number]
  dnsList: [{ snapshotId: number; host: string }, null]
  reviewList: [EntryReview, null]
  catalog: [string, MatchCatalog]
  addChannel: [{ matchId: string; channelId?: string; name: string; via: string }, string]
  compareSources: [{ current: string; previous: string }, SourceComparison]
  inspectUrl: [{ matchId: string; url: string }, string]
  captureCatalog: [{ matchId: string; key: string }, null]
  playM3U: [{ matchId: string; snapshotId: number; entryId: number; bounds: Bounds }, null]
  attachM3U: [{ matchId: string; snapshotId: number; entryId: number }, null]
}

export interface Bridge {
  invoke<K extends keyof Commands>(key: K, input: Commands[K][0]): Promise<Commands[K][1]>
  change(listener: () => void): () => void
  viewer(listener: (state: ViewerState) => void): () => void
}

declare global { interface Window { scope: Bridge } }
