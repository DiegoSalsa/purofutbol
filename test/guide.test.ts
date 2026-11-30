import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { aggregate, createAgendaCache } from '../server/agenda'
import { eventStatus, makeEvent, mergeEvents, startsAt } from '../lib/events'
import type { Event, Signal, Source } from '../lib/guide-model'
import { nextSignal, normalizeSignal, orderedSignals, playbackStalled, verifySignal } from '../lib/signals'
import { parseAgenda18 } from '../lib/sources/agenda18'
import { parsePirlo } from '../lib/sources/pirlo'
import { parseAngulo } from '../lib/sources/angulo'
import { parseAdstrim } from '../lib/sources/adstrim'
import { calendarSource, parseBundledCalendar } from '../lib/sources/calendar'
import { parseOperatorAgenda } from '../lib/sources/operator'

const fixture = (name: string) => readFileSync(new URL(`../fixtures/guide/${name}`, import.meta.url), 'utf8')
const now = Date.parse('2026-11-29T23:40:00Z')
const scheduled = makeEvent({ source: 'test', title: 'Liga: Colo Colo FC vs Audax Italiano', startsAt: '2026-11-29T21:00:00.000Z', logos: {} })!

test('Agenda18 admite ambos contratos capturados y convierte la hora de Lima', () => {
  const primary = parseAgenda18(fixture('agenda18-a.json'))
  assert.equal(primary[0].home, 'Cruz Azul')
  assert.equal(primary[0].startsAt, '2026-11-30T03:00:00.000Z')
  const secondary = parseAgenda18(fixture('agenda18-b.json'))
  assert.equal(secondary[0].sport, 'nhl')
  assert.deepEqual(secondary[0].signals, [])
  assert.deepEqual(parseAgenda18('{"data":[null,{"attributes":{"diary_description":"Incompleta"}}]}'), [])
})

test('Pirlo normaliza la captura de la redirección verificada', () => {
  const [event] = parsePirlo(fixture('pirlo.json'))
  assert.equal(event.home, 'Corinthians')
  assert.equal(event.startsAt, '2026-11-29T21:30:00.000Z')
  assert.throws(() => parsePirlo('{"events":[]}'))
})

test('AnguloTV lee claves JS sin evaluar código y conserva las barras escapadas válidas', () => {
  const [event] = parseAngulo(fixture('angulo.js.txt'), now)
  assert.equal(event.home, 'Internacional')
  assert.equal(event.sport, 'futbol')
  assert.equal(event.startsAt, '2026-11-29T21:30:00.000Z')
  const result = parseAngulo(String.raw`const EVENTOS_DATA = [{titulo:"Prueba\_2026", hora:"04:00",}];`, now)
  assert.equal(result[0].title, 'Prueba_2026')
  assert.equal(result[0].startsAt, '2026-11-30T03:00:00.000Z')
  assert.throws(() => parseAngulo('const EVENTOS_DATA = [{titulo:globalThis.TEST, hora:"13:00"}];', now))
})

test('Adstrim conserva el identificador del contrato y el estado de juego', () => {
  const [event] = parseAdstrim(fixture('adstrim.json'))
  assert.equal(event.key, 'espn:3096')
  assert.equal(event.startsAt, '2026-11-29T21:30:00.000Z')
  assert.equal(eventStatus(event, now), 'en vivo')
  assert.equal(eventStatus(event, now + 24 * 60 * 60_000), 'finalizado')
  assert.equal(startsAt('2026-02-29', '00:00', 0), undefined)
})

test('La agenda incorporada conserva eventos con hora y aísla filas inválidas', async () => {
  const events = await calendarSource.load(AbortSignal.timeout(1000))
  assert.ok(events.length > 100)
  assert.ok(events.some((event) => event.home === 'Deportes Concepción' && event.startsAt === '2026-11-29T21:00:00.000Z'))
  assert.deepEqual(parseBundledCalendar([{}, []]), [])
})

const signal = (id: string, kind: Signal['kind'] = 'direct', weight = 1): Signal => ({
  id, kind, weight, host: 'video.example.com', embedUrl: `https://video.example.com/${id}.m3u8`, label: id,
})
test('La agenda propia descarta referencias privadas y conserva señales autorizadas distintas', () => {
  const data = parseOperatorAgenda(JSON.stringify([null, {
    ...scheduled, signals: [signal('a'), signal('b'), { ...signal('private'), host: '127.0.0.1', embedUrl: 'https://127.0.0.1/a.m3u8' }],
  }]))
  assert.equal(data.length, 1)
  assert.deepEqual(data[0].signals.map((item) => item.id), ['a', 'b'])
  assert.deepEqual(data[0].sources, ['test', 'operador'])
})
test('La deduplicación cruza el identificador y los equipos sin descartar señales de un mismo host', () => {
  const alias: Event = { ...scheduled, key: 'espn:123', home: 'Colo Colo', signals: [signal('b')], sources: ['adstrim'] }
  const [merged, ...others] = mergeEvents([{ ...scheduled, signals: [signal('a')] }, alias])
  assert.equal(others.length, 0)
  assert.equal(merged.key, 'espn:123')
  assert.deepEqual(merged.sources, ['test', 'adstrim'])
  assert.deepEqual(merged.signals.map((value) => value.id), ['a', 'b'])
  assert.deepEqual(orderedSignals([signal('frame', 'iframe', 0), signal('second', 'direct', 8), signal('first')]).map((s) => s.id), ['first', 'second', 'frame'])
})
test('El pipeline tolera caídas y comparte actualizaciones concurrentes', async () => {
  let calls = 0
  let time = now
  const source: Source = { id: 'test', async load() { return [{ ...scheduled, signals: [signal('a'), signal('b')] }] } }
  const failing: Source = { id: 'fallen', async load() { throw new Error('offline') } }
  const fetchAgenda = createAgendaCache((at) => { calls++; return aggregate([failing, source], at) }, () => time)
  const [a, b] = await Promise.all([fetchAgenda('2026-11-29'), fetchAgenda('2026-11-29')])
  assert.deepEqual(a, b)
  assert.deepEqual(a.unavailable, ['fallen'])
  assert.equal(a.events[0].signals.length, 2)
  assert.equal(calls, 1)
  time += 46_000
  assert.notEqual((await fetchAgenda('2026-11-29')).updatedAt, a.updatedAt)
  assert.equal(calls, 2)
})

test('El verificador HLS distingue HTML, recursos cifrados y manifiestos públicos', async () => {
  const manifest = '#EXTM3U\n#EXT-X-TARGETDURATION:4\n#EXTINF:4.0,\na.ts\n'
  const fetcher = (text: string, status = 200): typeof fetch => async () => new Response(text, { status })
  assert.equal(await verifySignal(signal('good'), fetcher(manifest)), 'directo')
  assert.equal(await verifySignal(signal('blocked'), fetcher(manifest, 403)), 'protegido')
  assert.equal(await verifySignal(signal('encrypted'), fetcher(manifest + '#EXT-X-KEY:METHOD=AES-128,URI="secret"\n')), 'protegido')
  assert.equal(await verifySignal(signal('html'), fetcher('<html></html>')), 'sin señal')
  assert.equal(await verifySignal(signal('gone'), fetcher('', 404)), 'muerta')
  const target = signal('good')
  const wrapped = `https://list.example.com/embed/eventos.html?r=${encodeURIComponent(btoa(target.embedUrl))}`
  assert.equal(normalizeSignal({ ...target, embedUrl: wrapped })?.embedUrl, target.embedUrl)
  assert.equal(normalizeSignal({ ...target, embedUrl: wrapped, host: 'other.example.com' }), undefined)
  assert.equal(normalizeSignal({ ...target, embedUrl: 'https://127.0.0.1/a.m3u8' }), undefined)
})

test('El watchdog cambia de señal tras 12 segundos sin avance y respeta la pausa', () => {
  const available = [{ key: 'a' }, { key: 'b' }, { key: 'c' }]
  const statuses = { a: 'directo', b: 'directo', c: 'externa' } as const
  const failed = new Set<string>()
  assert.equal(nextSignal(available, statuses, failed, '')?.key, 'a')
  assert.equal(playbackStalled(0, 12_000, false, false), false)
  assert.equal(playbackStalled(0, 12_000, true, true), false)
  assert.equal(playbackStalled(0, 11_999, true, false), false)
  if (playbackStalled(0, 12_000, true, false)) failed.add('a')
  assert.equal(nextSignal(available, statuses, failed, '')?.key, 'b')
  failed.add('b')
  assert.equal(nextSignal(available, statuses, failed, 'a')?.key, 'c')
})
