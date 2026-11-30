import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'
import { chileDateTime, parseCalendar } from '../electron/calendar'
import { manifestMetadata, protectedHls } from '../electron/manifest'
import { fetchPublic, resolvePublic, responseStatus } from '../electron/net'
import { compareEntries, parsePlaylist, playbackReference } from '../electron/playlist'
import { isTransportStream } from '../electron/transport'
import { format, observed, publicHost, publicIp, reference, safeText } from '../electron/privacy'
import { report } from '../electron/reports'
import { Store } from '../electron/store'
import type { MatchEdit } from '../src/model'

const match: MatchEdit = { id: '', home: 'Universidad de Chile', away: 'Cobresal', date: '2026-11-21', time: '18:00', competition: 'Liga de Primera', venue: 'El Teniente', broadcaster: '', broadcastRef: '', status: 'pendiente' }
const listFixture = (path = 'original') => `#EXTM3U\n#EXTINF:-1 tvg-id="TNTSports.cl@HD" group-title="Chile, TV",TNT Sports (HD)\nhttps://video.example.com/${path}.m3u8?token=topsecret\n#EXTINF:-1 tvg-id="TNTSportsPremium.cl@ArgentinaHD",TNT Sports Premium ArgentinaHD\nhttp://9.9.9.9:8000/stable\n#EXTINF:-1 tvg-id="Example.cl",Otro canal\nhttps://example.com/live.mp4\n#EXTINF:-1,Privado\nhttp://127.0.0.1/stream\n`

test('M3U playback resolves selected entries without provider or approval forms', () => {
  const store = new Store(':memory:')
  try {
    const id = store.saveMatch({ ...match, broadcaster: 'TNT Sports Premium · HBO Max', broadcastRef: 'https://example.com/programacion' })
    const snapshot = store.saveSnapshot('iptv-org-cl', 'Catálogo', parsePlaylist(listFixture(), 'test-key'))
    const entry = store.entries(snapshot.id).find((item) => item.name.includes('ArgentinaHD'))!
    assert.equal(store.dossier(id).playlistLinks.length, 1)
    assert.ok(store.catalog(id).sources.some((item) => item.entryId === entry.id))
    assert.ok(store.catalog(id).sources.some((item) => item.entryId === entry.id && item.playlistPlayback))
    assert.ok(!store.catalog(id).sources.some((item) => item.sourceId === 'hbo' || item.sourceId === 'tnt'))
    assert.equal(store.playableEntry(id, snapshot.id, entry.id).entry.permission, 'sin autorización acreditada')
    assert.equal(playbackReference('http://9.9.9.9:8000/stable'), 'http://9.9.9.9:8000/stable')
    assert.throws(() => playbackReference('http://127.0.0.1:8000/stable'), /pública estable/)
    const sample = new Uint8Array(565)
    for (const offset of [0,188,376,564]) sample[offset] = 0x47
    assert.equal(isTransportStream(sample), true)
    assert.equal(isTransportStream(new Uint8Array(565)), false)
  } finally { store.close() }
})

test('privacy retains origin and MIME evidence while excluding signed routes and credentials', () => {
  assert.deepEqual(observed('https://video.example.com/abc/live.m3u8?sig=secret'), { host: 'video.example.com', origin: 'https://video.example.com', format: 'HLS' })
  assert.equal(observed('https://video.example.com/api/%6cicense'), null)
  assert.equal(observed('https://user:pass@video.example.com/path'), null)
  assert.equal(format('/index', 'application/dash+xml'), 'DASH')
  assert.throws(() => reference('https://video.example.com/live.mp4?sig=abc', true), /referencia pública/)
  assert.throws(() => reference('https://video.example.com/file/09876543210987654321098765432109.mp4', true), /referencia pública/)
  assert.equal(reference('https://la18hd.su/vivo/canales.php?stream=tntsportschile', false, false, true), 'https://la18hd.su/vivo/canales.php?stream=tntsportschile')
  assert.throws(() => reference('https://example.com/player?token=secret', false, false, true), /referencia pública/)
  assert.match(safeText('https://video.example.com/abc?token=hidden access_token=hidden', 180), /^https:\/\/video.example.com access_token \[omitido\]$/)
})

test('HTTPS transport rejects private and special destinations before making requests', async () => {
  for (const ip of ['127.0.0.1', '0.0.0.0', '10.0.0.1', '172.16.0.1', '192.168.0.1', '169.254.169.254', '::1', '::ffff:192.168.0.1', '100.64.0.1', '64:ff9b::7f00:1', '2001:db8::1']) assert.equal(publicIp(ip), false, ip)
  assert.equal(publicHost('server.lan'), '')
  assert.equal(publicIp('2606:4700::1111'), true)
  assert.equal(publicIp('8.8.8.8'), true)
  await assert.rejects(fetchPublic('https://2130706433'), /pública/)
  await assert.rejects(resolvePublic('localhost'), /no pública/)
  assert.equal(responseStatus(429), 'aplazada')
  assert.equal(responseStatus(403), 'restringida')
})

test('calendar preserves date-only fixtures and handles Chilean clock changes', () => {
  assert.equal(chileDateTime('2026-11-21', '18:00'), '2026-11-21T21:00:00.000Z')
  assert.equal(chileDateTime('2026-06-20', '18:00'), '2026-06-20T22:00:00.000Z')
  assert.equal(chileDateTime('2026-12-06', null), null)
  assert.throws(() => chileDateTime('2026-02-29', null), /Fecha inválida/)
  assert.throws(() => parseCalendar('<html>Contenido sin fixture</html>'), /estructura/)
  const initial = JSON.parse(readFileSync(new URL('../electron/calendar-2026.json', import.meta.url), 'utf8')) as unknown[][]
  assert.equal(initial.length, 240)
  assert.ok(initial.some((row) => row[1] === 'Universidad de Chile' && row[2] === 'Unión La Calera' && row[4] === null))
})

test('M3U detects Chilean and regional variants and compares anonymous endpoint changes', () => {
  const entries = parsePlaylist(listFixture(), 'test-key')
  assert.equal(entries.length, 3)
  assert.deepEqual(entries.map((row) => row.relevance), ['Chile', 'regional', 'otro'])
  assert.equal(entries[0].group, 'Chile, TV')
  assert.equal(entries[0].referenceOrigin, 'https://video.example.com')
  assert.equal(entries[0].host, 'video.example.com')
  assert.equal(entries[0].permission, 'sin autorización acreditada')
  assert.equal(entries[0].availability, 'sin comprobar')
  assert.equal(JSON.stringify(entries).includes('topsecret'), false)
  assert.equal(compareEntries(entries, parsePlaylist(listFixture('changed'), 'test-key')).updated.length, 1)
  assert.equal(compareEntries(entries, parsePlaylist(listFixture().replace('topsecret', 'rotated'), 'test-key')).updated.length, 0)
  assert.equal(compareEntries(entries, entries.slice(1)).removed.length, 1)
  assert.throws(() => parsePlaylist('#EXTM3U\n#EXT-X-TARGETDURATION:5', 'test-key'), /catálogo IPTV/)
})

test('manifest metadata keeps technical properties without segment or key URLs', () => {
  const master = '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=2300000,RESOLUTION=1280x720\nhttps://example.com/private.m3u8?sig=secret\n'
  assert.deepEqual(manifestMetadata(master, 'HLS')?.variantes, [{ bandwidth: 2300000, resolution: '1280x720' }])
  assert.doesNotMatch(JSON.stringify(manifestMetadata(master, 'HLS')), /https:|private|secret/)
  assert.equal(protectedHls('#EXT-X-KEY:  METHOD=NONE\n'), false)
  assert.equal(protectedHls('#EXT-X-SESSION-KEY:METHOD=AES-128,URI="https://example.com/key"'), true)
  assert.equal(protectedHls('#EXT-X-KEY:URI="https://example.com/key",METHOD=SAMPLE-AES'), true)
  assert.equal(manifestMetadata('<MPD type="dynamic"><ContentProtection/><Representation/><Representation/></MPD>', 'DASH')?.protecciónDeclarada, true)
})

test('viewer catalog ties a channel to fixtures and tracks sources, players and disappearing M3U entries', () => {
  const store = new Store(':memory:')
  try {
    const id = store.saveMatch({ ...match, broadcaster: 'TNT Sports Premium · HBO Max' })
    const other = store.saveMatch({ ...match, date: '2026-11-29', away: "O’Higgins" })
    const manualChannel = store.saveChannel(id, undefined, 'Radio deportiva de referencia', 'https://example.com/programacion')
    assert.equal(store.catalog(id).channels.length, 2)
    assert.equal(store.catalog(other).channels.length, 0)
    const premiumId = store.catalog(id).channels.find((channel) => channel.name === 'TNT Sports Premium')!.id
    store.saveChannel(other, premiumId, '', 'https://example.com/programacion')
    const m3u = (host: string) => `#EXTM3U\n#EXTINF:-1 group-title="Deportes" tvg-id="TNTSportsPremium.cl@HD",TNT Sports Premium HD\nhttps://${host}/index.m3u8?token=secret\n#EXTINF:-1 tvg-id="TNTSportsPremium.cl@ArgentinaHD",TNT Sports Premium ArgentinaHD\nhttps://regional.example.com/stream.m3u8\n`
    const fp = store.get('playlist-key')!
    const previous = store.saveSnapshot('iptv-org-cl', 'Referencia pública', parsePlaylist(m3u('former.example.com'), fp))
    const latest = store.saveSnapshot('iptv-org-cl', 'Referencia pública', parsePlaylist(m3u('current.example.com'), fp))
    const result = store.compare(previous.id, latest.id)
    assert.equal(result.added.length, 1)
    assert.equal(result.removed.length, 1)
    const item = store.catalog(id).sources.find((source) => source.host === 'current.example.com')!
    assert.equal(item.channel, 'TNT Sports Premium')
    assert.equal(item.group, 'Deportes')
    assert.equal(item.playable, false)
    assert.equal(store.catalog(id).sources.find((source) => source.host === 'former.example.com')?.state, 'histórica')
    assert.match(store.catalog(id).sources.find((source) => source.host === 'regional.example.com')?.reason ?? '', /sin confirmar/)
    store.captureCatalog(id, item.key)
    assert.ok(store.dossier(id).evidence.some((evidence) => evidence.kind === 'referencia M3U' && evidence.host === item.host))
    const portal = { id: '', name: 'Página de radio', url: 'https://radio.example.com/agenda', matchId: id, channelId: manualChannel, monitor: 0, kind: 'referencia', permission: '' } as const
    const sourceId = store.saveSource(portal)
    store.add(id, { kind: 'iframe', sourceId, host: 'player.example.com', site: 'radio.example.com', confidence: 'media', value: 'iframe', via: 'Navegador aislado' })
    assert.equal(store.catalog(id).sources.find((source) => source.kind === 'iframe')?.host, 'player.example.com')
    store.saveSource({ ...portal, id: sourceId, url: 'https://new-radio.example.com/agenda' })
    assert.equal(store.catalog(id).sources.find((source) => source.kind === 'versión anterior')?.host, 'radio.example.com')
    assert.ok(store.compareSources(id, other).currentOnly.some((source) => source.sourceId === sourceId))
    assert.ok(store.compareSources(id, other).shared.some((source) => source.host === 'current.example.com'))
  } finally { store.close() }
})

test('SQLite keeps manual edits, session history, snapshots, and domain-only exports across restarts', () => {
  const dir = mkdtempSync(join(tmpdir(), 'signalscope-test-'))
  const path = join(dir, 'observatorio.sqlite')
  let store = new Store(path)
  try {
    const id = store.saveMatch(match)
    store.mergeCalendar([{ ...store.match(id), date: '2026-11-22', time: '20:00', manual: 0 }])
    assert.equal(store.match(id).date, match.date)
    const active = store.session(id, false)
    assert.equal(store.session(id, false)?.id, active?.id)
    const pendingSource = store.saveSource({ id: '', name: 'Video', url: 'https://example.com/video.mp4', kind: 'integrada', permission: '', monitor: 0, matchId: id })
    assert.equal(store.source(pendingSource).permission, '')
    assert.equal(store.catalog(id).sources.find((source) => source.sourceId === pendingSource)?.playable, false)
    store.add(id, { kind: 'nota', host: '', via: 'Entrada manual', value: '<script>alert(1)</script> https://example.com/a?secret=topsecret', confidence: 'media' })
    const list = store.saveList({ id: '', name: 'Lista propia', url: 'https://example.com/lista.m3u8' })
    const key = store.get('playlist-key')!
    const old = store.saveSnapshot(list, 'Fixture local', parsePlaylist(listFixture(), key))
    const next = store.saveSnapshot(list, 'Fixture local', parsePlaylist(listFixture('changed'), key))
    assert.equal(next.previousId, old.id)
    assert.equal(store.link(id, old.id), 2)
    assert.equal(store.link(id, old.id), 0)
    store.logPlaylistDns(old.id, 'video.example.com', 'IP pública observada', ['8.8.8.8'])
    assert.equal(store.entries(old.id)[0].hostStatus, 'IP pública observada')
    assert.equal(store.entries(old.id)[0].availability, 'sin comprobar')
    store.reviewEntry({ snapshotId: old.id, entryId: store.entries(old.id)[0].id, permission: 'solo proveedor oficial', availability: 'disponibilidad corroborada', url: 'https://example.com/programacion' })
    assert.equal(store.entries(old.id)[0].availability, 'disponibilidad corroborada')
    assert.equal(store.entries(next.id)[0].availability, 'sin comprobar')
    assert.equal(store.compare(old.id, next.id).updated.length, 1)
    store.session(id, true)
    store.close()
    store = new Store(path)
    const dossier = store.dossier(id)
    assert.equal(dossier.playlistLinks.length, 1)
    assert.ok(dossier.sessions[0].endedAt)
    assert.ok(dossier.evidence.find((item) => item.kind === 'infraestructura' && item.meta.versión === old.id))
    assert.ok(dossier.evidence.find((item) => item.kind === 'referencia M3U' && item.via === 'https://example.com/programacion'))
    const json = report('json', store.match(id), dossier, store.sources())
    assert.ok(json.includes('video.example.com'))
    assert.doesNotMatch(json, /topsecret|original\.m3u8|fingerprint/)
    assert.match(report('html', store.match(id), dossier, []), /&lt;script&gt;/)
    assert.match(report('timeline', store.match(id), dossier, []), /Sesión iniciada/)
    assert.doesNotMatch(report('csv', store.match(id), dossier, []), /Sesión iniciada/)
    const db = new DatabaseSync(path, { readOnly: true })
    const entry = db.prepare('SELECT * FROM playlist_entries LIMIT 1').get()
    assert.doesNotMatch(JSON.stringify(entry), /topsecret|original\.m3u8/)
    db.close()
  } finally { store.close(); rmSync(dir, { recursive: true, force: true }) }
})

test('manual reproducibility marks an integrated source as playable', () => {
  const store = new Store(':memory:')
  try {
    const id = store.saveMatch(match)
    const sourceId = store.saveSource({ id: '', name: 'La18HD · TNT Sports Chile', url: 'https://la18hd.su/vivo/canales.php?stream=tntsportschile', kind: 'integrada', permission: '', monitor: 0, matchId: id, reproducible: 1 })
    const source = store.catalog(id).sources.find((item) => item.sourceId === sourceId)!
    assert.equal(source.playable, true)
    assert.equal(source.state, 'reproducible')
  } finally { store.close() }
})
