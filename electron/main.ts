import { app, BrowserWindow, dialog, ipcMain, protocol, session, shell } from 'electron'
import { desktopSources } from '../config/sources'
import { mkdirSync, mkdtempSync } from 'node:fs'
import { appendFile, open, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { appName, type Commands, type Match, type ViewerState } from '../src/model'
import { broadcastUrl, calendarUrl, parseCalendar } from './calendar'
import { transportHls } from './audio-compat'
import { playbackFor } from './catalog'
import fixture from './calendar-2026.json'
import { fetchPublic, infrastructure, resolvePublic, responseStatus } from './net'
import { inspectPlaylistMedia } from './media-probe'
import { parsePlaylist, playbackReference, playlistPage } from './playlist'
import { publicHost, reference, safeText } from './privacy'
import { report } from './reports'
import { Research, scopedSource } from './research'
import { Store } from './store'
import { httpPlayerScheme, idle, playerScheme, Viewer, webSecurity } from './viewer'

const here = dirname(fileURLToPath(import.meta.url))
const uiFile = join(here, '../dist/index.html')
const localUrl = pathToFileURL(uiFile).href
const smoke = process.argv.includes('--smoke-test')
const testLog = process.env.PUROFUTBOL_SMOKE_LOG ?? process.env.SIGNALSCOPE_SMOKE_LOG
const testShot = process.env.PUROFUTBOL_SMOKE_PNG ?? process.env.SIGNALSCOPE_SMOKE_PNG
app.setName(appName)
// Retain the existing profile across the product rename.
const profilePath = smoke ? mkdtempSync(join(tmpdir(), 'purofutbol-smoke-')) : join(app.getPath('appData'), 'SignalScope')
mkdirSync(profilePath, { recursive: true })
app.setPath('userData', profilePath)
protocol.registerSchemesAsPrivileged([
  { scheme: playerScheme, privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } },
  { scheme: httpPlayerScheme, privileges: { standard: true, supportFetchAPI: true, corsEnabled: true, stream: true } },
])
app.setAppUserModelId('local.signalscope.desktop')
app.enableSandbox()
app.commandLine.appendSwitch('disable-background-networking')
app.commandLine.appendSwitch('disable-quic')
app.commandLine.appendSwitch('force-webrtc-ip-handling-policy', 'disable_non_proxied_udp')
app.commandLine.appendSwitch('disable-features', 'MediaRouter,AutofillServerCommunication')
if (!smoke && !app.requestSingleInstanceLock()) app.quit()

const fixtureMatches = fixture.map(([id, home, away, date, time, kickoff, round, venue, broadcaster, broadcastRef, calendarRef, isU]) => ({
  id, home, away, date, time, kickoff, round, competition: 'Liga de Primera', venue, broadcaster, broadcastRef, calendarRef, isU, status: 'pendiente', manual: 0,
})) as Match[]

async function boot() {
  const store = new Store(join(app.getPath('userData'), 'observatorio.sqlite'), fixtureMatches)
  const window = new BrowserWindow({ width: 1460, height: 950, minWidth: 1000, minHeight: 660, show: false, autoHideMenuBar: true,
    backgroundColor: '#0a0f17', title: appName, webPreferences: { ...webSecurity, backgroundThrottling: !smoke, preload: join(here, 'preload.cjs') } })
  window.setMenu(null)
  const mainSession = session.defaultSession
  mainSession.setPermissionCheckHandler(() => false)
  mainSession.setPermissionRequestHandler((_web, _permission, callback) => callback(false))
  mainSession.webRequest.onBeforeRequest((details, callback) => callback({ cancel: !details.url.startsWith(pathToFileURL(join(here, '../dist') + '/').href) }))
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  window.webContents.on('will-navigate', (event) => event.preventDefault())
  window.webContents.on('will-attach-webview', (event) => event.preventDefault())
  window.on('closed', () => app.quit())
  app.on('second-instance', () => { if (window.isMinimized()) window.restore(); window.focus() })
  const notify = () => { if (!window.isDestroyed()) window.webContents.send('scope:changed') }
  let viewerState = idle
  const viewer = new Viewer(window, (next) => {
    viewerState = next
    if (!window.isDestroyed()) window.webContents.send('scope:viewer', next)
  }, smoke)
  window.on('close', () => viewer.close())
  let refresh: Promise<number> | null = null
  const research = new Research(store, notify)
  let running = false
  let writeTimer: ReturnType<typeof setTimeout> | undefined
  let viewerMatch: string | null = null
  let viewRequest = 0
  const busyLists = new Set<string>()
  const busyInfra = new Set<string>()
  const busyListDns = new Set<string>()
  const addresses = new Map<number, Map<string, string>>()
  function capturePlaylist(id: string, origin: string, data: string) {
    const captured = new Map<string, string>()
    const entries = parsePlaylist(data, store.get('playlist-key')!, (item, url) => captured.set(item.fingerprint, url))
    if (!entries.length) throw new Error('La lista no contiene entradas públicas de catálogo.')
    const snapshot = store.saveSnapshot(id, origin, entries)
    addresses.set(snapshot.id, captured)
    if (addresses.size > 4) addresses.delete(addresses.keys().next().value!)
    return snapshot
  }
  async function readOnlinePlaylist(url: string) {
    const origin = new URL(url).origin
    const result = await fetchPublic(url, { limit: 2_000_000, check: (target) => {
      if (target.origin !== origin || target.search) throw new Error('La referencia M3U redirigió fuera del origen permitido.')
    } })
    if (result.status !== 200 || result.truncated) throw new Error(`No se pudo leer la lista completa (HTTP ${result.status}).`)
    return result.body
  }
  const updatePlaylist = async (id: string) => {
    const list = store.list(id)
    if (!list.url) throw new Error('Esta lista se actualiza importando un archivo local.')
    if (busyLists.has(id)) throw new Error('Ya hay una actualización de esta lista en curso.')
    busyLists.add(id)
    try {
      const snapshot = capturePlaylist(id, id === 'iptv-org-cl' ? playlistPage : list.url, await readOnlinePlaylist(list.url))
      notify()
      return snapshot
    } finally { busyLists.delete(id) }
  }
  const eligible = () => {
    const config = store.config()
    return store.matches().filter((match) => match.isU && match.kickoff && match.status !== 'cerrada')
      .find((match) => { const minutes = (Date.parse(match.kickoff!) - Date.now()) / 60_000; return minutes <= config.hours * 60 && minutes >= -180 })
  }
  const nextScan = () => {
    const config = store.config()
    if (!config.enabled) return null
    const due = Date.parse(store.get('last-scan') ?? '') + config.interval * 60_000
    if (eligible()) return new Date(Math.max(due || 0, Date.now())).toISOString()
    const next = store.matches().find((match) => match.isU && match.kickoff && match.status !== 'cerrada' && Date.parse(match.kickoff) > Date.now())
    return next?.kickoff ? new Date(Math.max(due || 0, Date.parse(next.kickoff) - config.hours * 3_600_000)).toISOString() : null
  }
  const scan = async (matchId: string) => {
    if (running) throw new Error('Ya hay un análisis de fuentes en curso.')
    running = true
    notify()
    try { return await research.scan(matchId) } finally { running = false; notify() }
  }
  const timer = setInterval(() => {
    const match = eligible()
    const due = nextScan()
    if (!running && match && due && Date.parse(due) <= Date.now()) {
      store.set('last-scan', new Date().toISOString())
      store.session(match.id, false)
      void scan(match.id).catch(() => undefined)
    }
  }, 30_000)
  window.once('closed', () => { clearInterval(timer); clearTimeout(writeTimer) })

  const handle = <K extends keyof Commands>(key: K, operation: (value: Commands[K][0]) => Commands[K][1] | Promise<Commands[K][1]>) => {
    ipcMain.handle(`scope:${key}`, async (event, input) => {
      if (window.isDestroyed() || event.sender.isDestroyed()) return
      if (event.sender !== window.webContents || event.senderFrame?.url !== localUrl || event.senderFrame.parent) throw new Error('Origen IPC no autorizado.')
      return operation(input)
    })
  }
  handle('workspace', () => ({ matches: store.matches(), sources: store.sources(), lists: store.lists(), snapshots: store.snapshots(), config: store.config(),
    calendarAt: store.get('calendar-at'), nextScanAt: nextScan(), running, investigated: store.investigated() }))
  handle('calendar', () => {
    if (refresh) return refresh
    refresh = fetchPublic(calendarUrl, { limit: 4_000_000, htmlOnly: true, check: (url) => {
      if (url.origin !== new URL(calendarUrl).origin || url.pathname !== new URL(calendarUrl).pathname || url.search) throw new Error('La fuente oficial cambió de dirección.')
    } }).then((result) => {
      if (result.status !== 200 || result.truncated) throw new Error('No se pudo sincronizar el calendario oficial. El calendario local sigue disponible.')
      const count = store.mergeCalendar(parseCalendar(result.body)); notify(); return count
    }).finally(() => { refresh = null })
    return refresh
  })
  handle('dossier', (id) => store.dossier(id))
  handle('catalog', (id) => store.catalog(id))
  handle('addChannel', ({ matchId, channelId, name, via }) => { const result = store.saveChannel(matchId, channelId, name, via); notify(); return result })
  handle('compareSources', ({ current, previous }) => store.compareSources(current, previous))
  handle('captureCatalog', ({ matchId, key }) => { store.captureCatalog(matchId, key); notify(); return null })
  handle('inspectUrl', ({ matchId, url }) => {
    store.match(matchId)
    const address = reference(url, false, false, true)
    const existing = store.sources().find((source) => source.url === address && (!source.matchId || source.matchId === matchId))
    if (existing) return existing.id
    const id = store.saveSource({ id: '', name: new URL(address).hostname, url: address, kind: 'referencia', matchId, permission: '', monitor: 0 })
    notify(); return id
  })
  handle('saveMatch', (input) => { const id = store.saveMatch(input); notify(); return id })
  handle('session', ({ matchId, close }) => {
    if (close && viewerMatch === matchId) { viewer.close(); viewerMatch = null }
    const result = store.session(matchId, close); notify(); return result
  })
  handle('note', ({ matchId, value }) => {
    store.match(matchId)
    const note = safeText(value, 8000)
    if (!note) throw new Error('Escribe una observación.')
    store.add(matchId, { kind: 'nota', host: '', value: note, via: 'Observación local', confidence: 'media' }); notify(); return null
  })
  handle('saveSource', (input) => { const id = store.saveSource(input); notify(); return id })
  handle('probe', async ({ matchId, sourceId }) => { await research.probe(matchId, scopedSource(store, matchId, sourceId)); return null })
  handle('scan', scan)
  handle('infra', async ({ matchId, host }) => {
    store.match(matchId)
    const domain = publicHost(host)
    if (!domain || domain !== host) throw new Error('Usa un dominio público válido.')
    const key = `${matchId}/${host}`
    if (busyInfra.has(key)) throw new Error('Ya hay una consulta para ese dominio.')
    busyInfra.add(key)
    try { for (const evidence of await infrastructure(domain)) store.add(matchId, evidence); notify(); return null }
    finally { busyInfra.delete(key) }
  })
  handle('view', async ({ matchId, sourceId, mode, bounds }) => {
    viewRequest++
    const source = scopedSource(store, matchId, sourceId)
    if (mode === 'reproducción') {
      const access = playbackFor(source)
      if (!access.playable) throw new Error(access.reason)
    } else if (mode !== 'inspección') throw new Error('Modo de visor inválido.')
    store.session(matchId, false)
    viewerMatch = matchId
    store.add(matchId, { kind: 'actividad', host: new URL(source.url).hostname, value: `Visor · ${mode} · ${source.name}`, via: appName, confidence: 'alta', sourceId,
      meta: { origen: new URL(source.url).origin, permiso: source.permission } })
    notify()
    await viewer.open(source, mode, bounds, (evidence) => {
      store.add(matchId, evidence)
      if (mode === 'inspección' && source.kind !== 'integrada' && evidence.kind === 'página' && typeof evidence.meta?.status === 'number') {
        store.setAvailability(source, responseStatus(evidence.meta.status), `HTTP ${evidence.meta.status} · ${evidence.host}`)
      }
      if (!writeTimer) writeTimer = setTimeout(() => { writeTimer = undefined; notify() }, 280)
    })
    return null
  })
  handle('bounds', (bounds) => { viewer.resize(bounds); return null })
  handle('fullscreenView', (enabled) => { viewer.setFullscreen(enabled === true); return null })
  handle('closeView', () => { viewRequest++; viewer.close(); viewerMatch = null; return null })
  handle('external', async ({ matchId, sourceId }) => {
    const source = scopedSource(store, matchId, sourceId)
    if (!['oficial', 'integrada', 'referencia', 'demo'].includes(source.kind)) throw new Error('Los candidatos se pueden examinar en el visor de lectura.')
    await shell.openExternal(source.url)
    store.add(matchId, { kind: 'actividad', host: new URL(source.url).hostname, value: `Abierta en navegador del sistema · ${source.name}`, via: appName, confidence: 'alta', sourceId }); notify(); return null
  })
  handle('attachM3U', ({ matchId, snapshotId, entryId }) => { store.attachPlaylistEntry(matchId, snapshotId, entryId); notify(); return null })
  handle('playM3U', async ({ matchId, snapshotId, entryId, bounds }) => {
    const version = ++viewRequest
    viewer.close()
    viewerMatch = null
    const ref = store.playableEntry(matchId, snapshotId, entryId)
    const snapshot = store.snapshot(snapshotId)
    const list = store.list(snapshot.listId)
    let url = ref.url ?? addresses.get(snapshotId)?.get(ref.fingerprint)
    if (!url && list.url) {
      parsePlaylist(await readOnlinePlaylist(list.url), store.get('playlist-key')!, (item, found) => {
        if (item.fingerprint === ref.fingerprint) url = found
      })
    }
    if (!url) throw new Error('La señal cambió o salió del catálogo. Actualiza la lista o vuelve a importar el archivo M3U.')
    const playback = await inspectPlaylistMedia(url)
    const transport = playback.resource === 'HLS' && !playback.reason ? await transportHls(playback.address, AbortSignal.timeout(5000)) : null
    if (version !== viewRequest || window.isDestroyed()) return null
    store.session(matchId, false)
    store.add(matchId, { kind: 'multimedia', host: ref.entry.host, value: playback.resource ? `${ref.entry.name} · ${playback.resource}` : `${ref.entry.name} · ${playback.reason}`,
      via: snapshot.origin, confidence: 'alta', meta: { versión: snapshotId, entrada: entryId, status: playback.status, tipo: playback.mime, manifiesto: playback.manifest } })
    notify()
    if (!playback.resource || playback.reason) throw new Error(playback.reason || 'El visor no reconoce el formato de la señal.')
    store.rememberPlaylistUrl(entryId, playbackReference(url))
    viewerMatch = matchId
    await viewer.open({ name: ref.entry.name, url: playback.address }, 'reproducción', bounds, (evidence) => {
      store.add(matchId, evidence)
      if (!writeTimer) writeTimer = setTimeout(() => { writeTimer = undefined; notify() }, 280)
    }, playback.resource, transport)
    return null
  })
  handle('official', async (key) => {
    const urls = { calendar: calendarUrl, iptv: playlistPage, broadcast: broadcastUrl }
    if (!Object.hasOwn(urls, key)) throw new Error('Referencia inválida.')
    await shell.openExternal(urls[key]); return null
  })
  handle('config', (config) => { store.saveConfig(config); notify(); return null })
  handle('export', async ({ matchId, format }) => {
    if (!['json', 'csv', 'html', 'timeline'].includes(format)) throw new Error('Formato inválido.')
    const match = store.match(matchId)
    const ext = format === 'timeline' ? 'csv' : format
    const answer = await dialog.showSaveDialog(window, { defaultPath: `${match.date}-${appName}${format === 'timeline' ? '-cronologia' : ''}.${ext}`, filters: [{ name: ext.toUpperCase(), extensions: [ext] }] })
    if (answer.canceled || !answer.filePath) return null
    await writeFile(answer.filePath, report(format, match, store.dossier(matchId, -1), store.sources()), 'utf8')
    return answer.filePath
  })
  handle('saveList', (list) => { const id = store.saveList(list); notify(); return id })
  handle('updateList', updatePlaylist)
  handle('importList', async ({ listId }) => {
    store.list(listId)
    if (listId === 'iptv-org-cl') throw new Error('Crea una lista local para conservar el origen de cada versión.')
    const { canceled, filePaths } = await dialog.showOpenDialog(window, { properties: ['openFile'], filters: [{ name: 'Catálogo M3U', extensions: ['m3u', 'm3u8'] }] })
    if (canceled || !filePaths[0]) return null
    const file = await open(filePaths[0])
    try {
      const buffer = Buffer.alloc(2_000_001)
      const { bytesRead } = await file.read(buffer, 0, buffer.length, 0)
      if (bytesRead >= buffer.length) throw new Error('El archivo supera 2 MB.')
      const snapshot = capturePlaylist(listId, `Archivo local · ${safeText(basename(filePaths[0]), 128)}`, buffer.subarray(0, bytesRead).toString('utf8'))
      notify(); return snapshot
    } finally { await file.close() }
  })
  handle('entries', (id) => store.entries(id))
  handle('diff', ({ from, to }) => store.compare(from, to))
  handle('linkList', ({ matchId, snapshotId }) => { const count = store.link(matchId, snapshotId); notify(); return count })
  handle('reviewList', (input) => { store.reviewEntry(input); notify(); return null })
  handle('dnsList', async ({ snapshotId, host }) => {
    if (!publicHost(host) || !store.entries(snapshotId).some((entry) => entry.host === host)) throw new Error('Dominio fuera de la versión seleccionada.')
    if (busyListDns.has(host)) throw new Error('Ya se está comprobando ese dominio.')
    busyListDns.add(host)
    try {
      const entries = store.entries(snapshotId)
      if (entries.some((entry) => entry.host === host && entry.hostChecked && Date.now() - Date.parse(entry.hostChecked) < 60_000)) return null
      let ips: string[] = []
      try { ips = (await resolvePublic(host)).map((record) => record.address) } catch { /* DNS failure remains separate from stream status. */ }
      store.logPlaylistDns(snapshotId, host, ips.length ? 'IP pública observada' : 'sin resolución pública', ips)
      notify(); return null
    } finally { busyListDns.delete(host) }
  })

  await window.loadFile(uiFile)
  if (!smoke) {
    window.show()
    if (!store.snapshots().some((item) => item.listId === 'iptv-org-cl') && Date.now() - Number(store.get('iptv-first-at') ?? 0) > 3_600_000) {
      store.set('iptv-first-at', String(Date.now()))
      void updatePlaylist('iptv-org-cl').catch(() => undefined)
    }
    return
  }
  const log = async (value: string) => { if (testLog) await appendFile(testLog, `${value}\n`); else console.log(value) }
  const waitForViewer = async () => {
    const end = Date.now() + 26_000
    while (['inactivo', 'cargando'].includes(viewerState.phase) && Date.now() < end) await new Promise((resolve) => setTimeout(resolve, 350))
    return viewerState
  }
  const verifyFullscreen = async (enabled: boolean) => {
    const end = Date.now() + 4500
    while (Date.now() < end) {
      const layout = viewer.testFullscreenLayout()
      if (layout && viewerState.fullscreen === enabled && layout.native === enabled) {
        const fills = layout.bounds.x === 0 && layout.bounds.y === 0 && layout.bounds.width === layout.content[0] && layout.bounds.height === layout.content[1]
        if (fills === enabled) return
      }
      await new Promise((resolve) => setTimeout(resolve, 50))
    }
    throw new Error(`Pantalla completa esperada=${enabled}; estado=${JSON.stringify(viewerState)}; tamaño=${JSON.stringify(viewer.testFullscreenLayout())}`)
  }
  try {
    const execute = <T>(script: string): Promise<T> => window.webContents.executeJavaScript(script)
    const title = await execute<string>('document.title')
    if (title !== appName || window.getTitle() !== appName) throw new Error('El nombre de la aplicación no coincide en la ventana y el visor.')
    await log(`Aplicación: ${appName} ${app.getVersion()}`)
    const totals = await execute<number>(`window.scope.invoke('workspace', null).then(x => x.matches.length)`)
    if (totals < 240) throw new Error(`Unexpected fixture size: ${totals}`)
    await log(`Calendario local: ${totals} partidos`)
    const updated = await execute<number>(`window.scope.invoke('calendar', null)`)
    await log(`Calendario oficial: ${updated} partidos`)
    const snapshot = await execute<{ id: number; count: number; relevant: number }>(`window.scope.invoke('updateList', 'iptv-org-cl')`)
    if (snapshot.count < 20) throw new Error('Unexpected live playlist size')
    await log(`M3U pública: ${snapshot.count} entradas, ${snapshot.relevant} coincidencias de TNT/CDF`)
    const match = fixtureMatches.find((fixture) => fixture.isU && fixture.date === '2026-11-21')!
    const channels = store.catalog(match.id)
    const catalogEntry = channels.sources.find((item) => item.kind === 'M3U' && item.channel === 'TNT Sports Premium')
    if (!channels.channels.some((channel) => channel.name === 'TNT Sports Premium') || !catalogEntry || catalogEntry.playable) throw new Error('El visor no recibió las referencias por canal.')
    await log('Catálogo del partido: TNT Sports Premium y entradas M3U asociadas')
    const refreshed = await execute<{ id: number }>(`window.scope.invoke('updateList', 'iptv-org-cl')`)
    const diff = await execute<{ added: unknown[]; removed: unknown[]; updated: unknown[] }>(`window.scope.invoke('diff', {from:${snapshot.id},to:${refreshed.id}})`)
    await log(`Comparación M3U: ${diff.added.length} altas, ${diff.removed.length} bajas, ${diff.updated.length} cambios`)
    const latestEntries = store.catalog(match.id).sources.filter((item) => item.kind === 'M3U' && item.snapshotId === refreshed.id)
    const currentEntry = latestEntries.find((item) => /ArgentinaHD/i.test(item.name))
    if (!currentEntry) throw new Error('La versión reciente no tiene la entrada ArgentinaHD.')
    await execute(`{
      const picker = document.querySelector('[aria-label="Partido operativo"]');
      picker.value = ${JSON.stringify(match.id)};
      picker.dispatchEvent(new Event('change', { bubbles: true }));
    }`)
    await execute(`(async () => {
      const key = ${JSON.stringify(currentEntry.key)};
      const label = ${JSON.stringify(currentEntry.name)};
      const until = Date.now() + 6500;
      let picker;
      let inspect;
      while (Date.now() < until) {
        picker = document.querySelector('[aria-label="Señal del catálogo"]');
        inspect = [...document.querySelectorAll('.catalog-row button')].find(button => button.getAttribute('aria-label') === 'Inspeccionar ' + label);
        if (picker && [...picker.options].some(option => option.value === key) && inspect) break;
        await new Promise(resolve => setTimeout(resolve, 80));
      }
      if (!picker || ![...picker.options].some(option => option.value === key) || /hbo max/i.test(picker.textContent) || document.querySelector('.player input[type=url]')) throw new Error('El selector no está conectado directamente al catálogo M3U.');
      if (!inspect) throw new Error('La entrada M3U no llegó a la columna de investigación.');
      inspect.click();
      while (Date.now() < until && !document.querySelector('.research-detail')) await new Promise(resolve => setTimeout(resolve, 80));
      if (!document.querySelector('.research-detail')?.textContent.includes('DNS / TLS / ASN')) throw new Error('La selección no abrió el panel técnico.');
      const watch = document.querySelector('.player-controls button');
      if (picker.value !== key || !watch?.textContent.includes('Reproducir')) throw new Error('Inspeccionar no seleccionó la entrada M3U.');
      watch.click();
    })()`)
    const direct = await waitForViewer()
    if (direct.phase !== 'lista' || !(await viewer.verifyTestPlayback(true))) throw new Error(`Reproducción ArgentinaHD: ${JSON.stringify(direct)} ${JSON.stringify(await viewer.testPlaybackState())}`)
    await log('TNT Sports Premium ArgentinaHD · MPEG-TS en reproducción desde el botón')
    await execute(`(async () => {
      const until = Date.now() + 3000;
      while (Date.now() < until) {
        const button = document.querySelector('button[aria-label="Pantalla completa"]');
        if (button) { button.click(); return }
        await new Promise(resolve => setTimeout(resolve, 50));
      }
      throw new Error('No aparece el botón de pantalla completa.');
    })()`)
    await verifyFullscreen(true)
    viewer.testEscapeFullscreen()
    await verifyFullscreen(false)
    await viewer.clickTestPlayerFullscreen()
    await verifyFullscreen(true)
    viewer.testEscapeFullscreen()
    await verifyFullscreen(false)
    await log('Pantalla completa comprobada en ArgentinaHD con el botón del visor y el control del video. Esc restauró la ventana.')
    const mediaBounds = { x: 255, y: 350, width: 620, height: 320 }
    for (const item of latestEntries.filter((entry) => /^TNT Sports \(480p\)/i.test(entry.name))) {
      await execute(`window.scope.invoke('playM3U', ${JSON.stringify({ matchId: match.id, snapshotId: item.snapshotId, entryId: item.entryId, bounds: mediaBounds })})`)
      const m3u = await waitForViewer()
      if (m3u.phase !== 'lista' || !(await viewer.verifyTestPlayback(true))) throw new Error(`Reproducción HLS del catálogo: ${JSON.stringify(m3u)} ${JSON.stringify(await viewer.testPlaybackState())}`)
      await log(`TNT Sports (480p) · HLS en reproducción · ${m3u.host}`)
    }
    const unreachable = latestEntries.find((entry) => entry.name === 'TNT Sports Premium HD')
    if (unreachable) {
      const status = await execute<string>(`window.scope.invoke('playM3U', ${JSON.stringify({ matchId: match.id, snapshotId: unreachable.snapshotId, entryId: unreachable.entryId, bounds: mediaBounds })}).then(() => 'respondió', error => error.message.match(/HTTP [0-9]+/)?.[0] || 'error de conexión')`)
      await log(`TNT Sports Premium HD · ${status}`)
    }
    await execute(`window.scope.invoke('session', {matchId:${JSON.stringify(match.id)},close:false}).then(() => window.scope.invoke('linkList', {matchId:${JSON.stringify(match.id)},snapshotId:${snapshot.id}}))`)
    const sourceId = await execute<string>(`window.scope.invoke('inspectUrl', { url:${JSON.stringify(desktopSources.demo.videoDocs)}, matchId:${JSON.stringify(match.id)} })`)
    await execute(`window.scope.invoke('view', {matchId:${JSON.stringify(match.id)},sourceId:${JSON.stringify(sourceId)},mode:'inspección',bounds:{x:255,y:350,width:620,height:320}})`)
    const inspection = await waitForViewer()
    if (inspection.phase !== 'lista') throw new Error(`Inspección de página pública: ${JSON.stringify(inspection)}`)
    await log(`Navegación aislada: ${inspection.host}`)
    await execute(`window.scope.invoke('infra', {matchId:${JSON.stringify(match.id)},host:${JSON.stringify(inspection.host)}})`)
    if (!store.dossier(match.id).evidence.some((item) => item.kind === 'infraestructura' && item.host === inspection.host && Array.isArray(item.meta.ip))) throw new Error('No se conservó la consulta de infraestructura.')
    await log('Consulta DNS y TLS registrada en el expediente')
    await execute(`window.scope.invoke('view', {matchId:${JSON.stringify(match.id)},sourceId:'mdn',mode:'reproducción',bounds:{x:255,y:350,width:620,height:320}})`)
    const playback = await waitForViewer()
    if (playback.phase !== 'lista' || !(await viewer.verifyTestPlayback())) throw new Error(`Reproducción de prueba: ${JSON.stringify(playback)}`)
    await log(`Reproducción autorizada: MP4 de MDN con avance y pausa · ${playback.host}`)
    const hlsSource = await execute<string>(`window.scope.invoke('saveSource', { id:'', name:'Muestra pública de HLS.js', url:${JSON.stringify(desktopSources.demo.hls)}, kind:'integrada', permission:${JSON.stringify(desktopSources.demo.hlsDocs)}, matchId:${JSON.stringify(match.id)}, monitor:0 })`)
    await execute(`window.scope.invoke('probe', {matchId:${JSON.stringify(match.id)},sourceId:${JSON.stringify(hlsSource)}})`)
    if (!store.catalog(match.id).sources.some((item) => item.sourceId === hlsSource && item.playable)) throw new Error(`Comprobación HLS: ${store.source(hlsSource).detail}`)
    await execute(`window.scope.invoke('view', {matchId:${JSON.stringify(match.id)},sourceId:${JSON.stringify(hlsSource)},mode:'reproducción',bounds:{x:255,y:350,width:620,height:320}})`)
    const streaming = await waitForViewer()
    if (streaming.phase !== 'lista' || !(await viewer.verifyTestPlayback())) throw new Error(`Reproducción HLS: ${JSON.stringify(streaming)}`)
    await log(`Reproducción autorizada: HLS.js con avance y pausa · ${streaming.host}`)
    const observed = store.dossier(match.id)
    if (!observed.evidence.some((item) => item.kind === 'multimedia') || !observed.playlistLinks.length) throw new Error('No se guardó toda la evidencia del expediente.')
    await execute("window.scope.invoke('closeView', null)")
    if (testShot) {
      await new Promise((resolve) => setTimeout(resolve, 500))
      await writeFile(testShot, (await window.webContents.capturePage()).toPNG())
    }
    await log('Flujo Electron y expediente verificados')
    app.exit(0)
  } catch (error) { await log(String(error)); app.exit(1) }
}

app.whenReady().then(boot).catch(async (error) => {
  if (testLog) await appendFile(testLog, `${String(error)}\n`)
  else dialog.showErrorBox(appName, String(error))
  app.exit(1)
})
