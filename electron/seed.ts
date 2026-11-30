import type { SourceEdit } from '../src/model'
import { desktopSources } from '../config/sources'
import { broadcastUrl } from './calendar'
import { playlistUrl } from './playlist'

export const builtInList = { id: 'iptv-org-cl', name: 'iptv-org · Chile', url: playlistUrl }
export const demoUrl = desktopSources.demo.video
export const officialPlayers = [
  { id: 'hbo', name: 'HBO Max · TNT Sports', url: desktopSources.official.hbo, kind: 'oficial' },
  { id: 'tnt', name: 'TNT Sports Premium', url: desktopSources.official.tnt, kind: 'oficial' },
] as const
export const seedSources: SourceEdit[] = [
  ...officialPlayers.map((source) => ({ ...source, permission: broadcastUrl, monitor: 0, matchId: null })),
  { id: 'mdn', name: 'Video de prueba · MDN', url: demoUrl, kind: 'demo', permission: desktopSources.demo.videoDocs, monitor: 0, matchId: null },
  ...['LibreFútbol y variantes', 'AlÁnguloTV', 'RojaDirecta', 'Pelota Libre', 'PirloTV', 'StreamTP', 'La18HD', 'StreamXHD', 'EmbedTV'].map((name, index): SourceEdit => ({
    id: `candidate-${index + 1}`, name, url: '', kind: 'candidato', permission: '', monitor: 0, matchId: null,
  })),
]
