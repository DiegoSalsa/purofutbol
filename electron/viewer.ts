import { appName } from '../src/model'
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { BrowserWindow, session, WebContentsView, type Input, type OnCompletedListenerDetails } from 'electron'
import type { Bounds, EvidenceInput, Source, ViewerState } from '../src/model'
import type { StreamFormat } from './media-probe'
import { audioCompatibility, convertLive } from './audio-compat'
import { resourceFormat } from './net'
import { format, observed, publicHost, publicIp, publicUrl, sensitiveRoute } from './privacy'

export const idle: ViewerState = { mode: null, phase: 'inactivo', name: '', host: '', message: '', fullscreen: false }
export const webSecurity = { sandbox: true, contextIsolation: true, nodeIntegration: false, webSecurity: true, webviewTag: false, devTools: false, spellcheck: false } as const
export const playerScheme = 'ssplayer'
export const httpPlayerScheme = 'sspublic'

export class Viewer {
  private view: WebContentsView | null = null
  private rect: Bounds | null = null
  private ownsFullscreen = false
  private htmlFullscreen = false
  private playerPage: string | null = null
  private state: ViewerState = idle
  constructor(private window: BrowserWindow, private send: (state: ViewerState) => void, private testMode = false) {
    this.window.on('resize', () => this.applyBounds())
    this.window.on('enter-full-screen', () => this.applyBounds())
    this.window.on('leave-full-screen', () => this.exitFullscreen(false))
    this.window.webContents.on('before-input-event', this.onFullscreenInput)
  }

  private update(patch: Partial<ViewerState>) { this.state = { ...this.state, ...patch }; this.send(this.state) }

  private updateFullscreen(enabled: boolean) {
    this.update({ fullscreen: enabled })
    const web = this.view?.webContents
    if (web && !web.isDestroyed() && this.playerPage === web.getURL()) {
      void web.executeJavaScript(`document.documentElement.dataset.fullscreen = '${enabled}'`).catch(() => undefined)
    }
  }

  resize(bounds: Bounds) {
    if (this.window.isDestroyed() || [bounds.x, bounds.y, bounds.width, bounds.height].some((value) => !Number.isFinite(value))) return
    this.rect = bounds
    this.applyBounds()
  }

  private applyBounds() {
    if (!this.view || this.window.isDestroyed()) return
    const [width, height] = this.window.getContentSize()
    if (this.state.fullscreen) { this.view.setBounds({ x: 0, y: 0, width, height }); return }
    if (!this.rect) return
    const bounds = this.rect
    const x = Math.min(width, Math.max(0, Math.floor(bounds.x)))
    const y = Math.min(height, Math.max(0, Math.floor(bounds.y)))
    this.view.setBounds({ x, y, width: Math.min(width - x, Math.max(0, Math.floor(bounds.width))), height: Math.min(height - y, Math.max(0, Math.floor(bounds.height))) })
  }

  private onFullscreenInput = (event: { preventDefault(): void }, input: Input) => {
    if (!this.state.fullscreen || input.type !== 'keyDown' || input.key !== 'Escape') return
    event.preventDefault()
    this.exitFullscreen()
  }

  setFullscreen(enabled: boolean) {
    if (!enabled) { this.exitFullscreen(); return }
    if (!this.view || this.state.mode !== 'reproducción' || this.state.phase === 'error') throw new Error('Abre una señal antes de usar pantalla completa.')
    if (this.state.fullscreen || this.window.isDestroyed()) return
    this.ownsFullscreen = !this.window.isFullScreen()
    this.updateFullscreen(true)
    if (this.ownsFullscreen) this.window.setFullScreen(true)
    this.applyBounds()
    this.view.webContents.focus()
  }

  private exitFullscreen(restoreWindow = true) {
    if (!this.state.fullscreen) return
    const restore = this.ownsFullscreen
    const html = this.htmlFullscreen
    this.ownsFullscreen = false
    this.htmlFullscreen = false
    this.updateFullscreen(false)
    const web = this.view?.webContents
    if (html && web && !web.isDestroyed()) void web.executeJavaScript('if (document.fullscreenElement) document.exitFullscreen()').catch(() => undefined)
    if (restore && restoreWindow && !this.window.isDestroyed()) this.window.setFullScreen(false)
    this.applyBounds()
  }

  close() {
    this.exitFullscreen()
    const view = this.view
    this.view = null
    this.playerPage = null
    if (view) {
      if (!this.window.isDestroyed()) this.window.contentView.removeChildView(view)
      if (!view.webContents.isDestroyed()) view.webContents.close()
    }
    this.state = idle
    this.send(idle)
  }

  async verifyTestPlayback(alreadyPlaying = false) {
    const web = this.view?.webContents
    if (!web || this.state.phase !== 'lista') return false
    return web.executeJavaScript(`(async () => {
      const video = document.querySelector('video');
      if (!video) return false;
      video.muted = true;
      if (!${alreadyPlaying}) await video.play();
      const from = video.currentTime;
      const progressed = await new Promise(resolve => {
        const check = () => { if (video.currentTime > from + 0.15 && !video.paused && video.videoWidth > 0) resolve(true); };
        video.addEventListener('timeupdate', check);
        check();
        setTimeout(() => resolve(false), 9500);
      });
      video.pause();
      return progressed;
    })()`, true) as Promise<boolean>
  }

  testPlaybackState() {
    return this.view?.webContents.executeJavaScript(`(() => {
      const v = document.querySelector('video');
      return v && { paused:v.paused,ready:v.readyState,network:v.networkState,width:v.videoWidth,error:v.error?.code,
        time:v.currentTime,frames:v.getVideoPlaybackQuality().totalVideoFrames,buffer:[...Array(v.buffered.length)].map((_,i)=>[v.buffered.start(i),v.buffered.end(i)]) };
    })()`)
  }

  testFullscreenLayout() {
    if (!this.view || this.window.isDestroyed()) return null
    return { native: this.window.isFullScreen(), bounds: this.view.getBounds(), content: this.window.getContentSize() }
  }

  clickTestPlayerFullscreen() {
    return this.view?.webContents.executeJavaScript("document.querySelector('#player-fullscreen').click()", true)
  }

  testEscapeFullscreen() {
    this.view?.webContents.emit('before-input-event', { preventDefault: () => undefined }, { type: 'keyDown', key: 'Escape' })
  }

  async open(source: Pick<Source, 'url' | 'name'> & { id?: string }, mode: 'inspección' | 'reproducción', bounds: Bounds, write: (value: EvidenceInput) => void, playlistFormat?: StreamFormat, hlsTransport?: string | null) {
    this.close()
    const playback = mode === 'reproducción'
    const plain = Boolean(playback && playlistFormat && source.url.startsWith('http:'))
    const initial = publicUrl(source.url, !plain)
    const directFormat = playlistFormat ?? format(initial.pathname)
    const native = playback && ['MP4', 'WebM', 'Audio'].includes(directFormat)
    const embedded = playback && (native || directFormat === 'HLS' || directFormat === 'MPEG-TS')
    const scheme = plain ? httpPlayerScheme : playerScheme
    const playerOrigin = `${scheme}://renderer`
    const playerHome = `${playerOrigin}/player.html`
    const playerBundle = `${playerOrigin}/player.js`
    const playerLinear = `${playerOrigin}/linear`
    const playerFullscreen = `${playerOrigin}/fullscreen`
    const linear = Boolean(playlistFormat && audioCompatibility && (directFormat === 'MPEG-TS' || hlsTransport))
    const mediaSession = new AbortController()
    const tag = directFormat === 'Audio' ? 'audio' : 'video'
    const address = source.url.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;')
    const sessionId = `inspector-${randomUUID()}`
    const isolated = session.fromPartition(sessionId, { cache: false })
    if (embedded) {
      isolated.protocol.handle(scheme, async (request) => {
        if (request.url === playerFullscreen && request.method === 'POST' && this.view === view && this.playerPage === playerHome) {
          this.setFullscreen(!this.state.fullscreen)
          return Response.json({ fullscreen: this.state.fullscreen })
        }
        if (linear && request.url === playerLinear && request.method === 'GET') {
          try { return await convertLive(hlsTransport ?? source.url, AbortSignal.any([request.signal, mediaSession.signal]), Boolean(hlsTransport)) } catch { return new Response(null, { status: 502 }) }
        }
        if (request.method !== 'GET') return new Response(null, { status: 405 })
        if (request.url === playerBundle) return new Response(await readFile(new URL('./player.js', import.meta.url), 'utf8'), { headers: { 'Content-Type': 'application/javascript; charset=utf-8' } })
        if (request.url !== playerHome) return new Response(null, { status: 404 })
        const network = plain ? `${initial.origin} https:` : 'https:'
        const media = linear ? playerLinear : address
        const engine = media === playerLinear ? 'fMP4' : directFormat
        return new Response(`<!doctype html><html lang="es"><meta charset="utf-8"><title>${appName}</title><style>html,body{width:100%;height:100%;margin:0;background:#0a1119;display:grid;place-items:center;color:#cee1ef;font:14px system-ui}video,audio{width:100%;height:100%;object-fit:contain;grid-area:1/1}output{grid-area:1/1;z-index:1;margin:18px;text-align:center;pointer-events:none}#player-fullscreen{position:fixed;z-index:2;right:12px;top:12px;display:grid;place-items:center;width:36px;height:36px;border:1px solid #8fa7ba;border-radius:6px;background:#0a1119d9;color:white;cursor:pointer;opacity:.8}#player-fullscreen:hover,#player-fullscreen:focus-visible{opacity:1}#player-fullscreen svg{width:18px;height:18px;fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round}[data-fullscreen=true] #player-fullscreen .expand,#player-fullscreen .shrink{display:none}[data-fullscreen=true] #player-fullscreen .shrink{display:block}</style><body><${tag} controls controlslist="nofullscreen" ${playlistFormat ? 'autoplay' : ''} data-source="${media}" data-format="${engine}"></${tag}><output>Cargando señal…</output><button type="button" id="player-fullscreen" aria-label="Pantalla completa" title="Pantalla completa" disabled><svg viewBox="0 0 24 24" aria-hidden="true" class="expand"><path d="M9 4H4v5m11-5h5v5M4 15v5h5m11-5v5h-5"/></svg><svg viewBox="0 0 24 24" aria-hidden="true" class="shrink"><path d="M4 9h5V4m11 5h-5V4M4 15h5v5m11-5h-5v5"/></svg></button><script src="/player.js" defer></script></body></html>`, { headers: {
          'Content-Type': 'text/html; charset=utf-8', 'Content-Security-Policy': `default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; connect-src 'self' ${network}; media-src 'self' blob: ${network}; base-uri 'none'; form-action 'none'`, 'Referrer-Policy': 'no-referrer',
        } })
      })
    }
    const view = new WebContentsView({ webPreferences: { ...webSecurity, session: isolated, javascript: playback, disableHtmlFullscreenWindowResize: true, autoplayPolicy: playlistFormat ? 'no-user-gesture-required' : 'user-gesture-required', backgroundThrottling: !this.testMode } })
    const web = view.webContents
    this.view = view
    this.playerPage = embedded ? playerHome : null
    this.window.contentView.addChildView(view)
    view.setBackgroundColor('#0a1119')
    this.resize(bounds)
    this.update({ mode, name: source.name, phase: 'cargando', host: initial.hostname, message: '' })
    isolated.setPermissionCheckHandler(() => false)
    isolated.setPermissionRequestHandler((_web, _permission, callback) => callback(false))
    isolated.setDevicePermissionHandler(() => false)
    isolated.setDisplayMediaRequestHandler((_request, callback) => callback({}))
    isolated.setDownloadPath('')
    isolated.on('will-download', (event) => {
      event.preventDefault()
      if (this.view === view) this.update({ phase: 'error', message: 'La dirección ofrece una descarga. Abre el reproductor autorizado del proveedor.' })
    })
    web.setWindowOpenHandler(() => ({ action: 'deny' }))
    web.on('login', (event, _details, _auth, callback) => { event.preventDefault(); callback() })
    web.on('will-attach-webview', (event) => event.preventDefault())
    web.on('will-frame-navigate', (event) => {
      if (!observed(event.url) || (event.isMainFrame && new URL(event.url).origin !== initial.origin)) event.preventDefault()
    })
    web.on('before-input-event', (event, input) => { if (this.view === view) this.onFullscreenInput(event, input) })
    web.on('enter-html-full-screen', () => {
      if (!playback || this.view !== view || this.state.phase === 'error') return
      this.htmlFullscreen = true
      this.setFullscreen(true)
    })
    web.on('leave-html-full-screen', () => {
      if (this.view !== view || !this.htmlFullscreen) return
      this.htmlFullscreen = false
      this.exitFullscreen()
    })

    const seen = new Set<string>()
    const log = (evidence: EvidenceInput) => {
      const key = [evidence.kind, evidence.host, evidence.site, evidence.value, evidence.meta?.status].join('|')
      if (this.view !== view || seen.has(key) || seen.size >= 180) return
      seen.add(key)
      write({ ...evidence, sourceId: source.id })
    }
    const dnsChecks = new Map<string, { result: Promise<boolean>; until: number }>()
    let requests = 0
    isolated.webRequest.onBeforeRequest((details, callback) => {
      if (embedded && (details.url === playerHome || details.url === playerBundle || (details.resourceType === 'media' && details.url.startsWith(`blob:${scheme}://renderer/`)))) { callback({}); return }
      if (embedded && details.url === playerFullscreen && details.method === 'POST' && this.view === view && details.webContentsId === web.id && details.initiatorOrigin === playerOrigin) { callback({}); return }
      if (linear && details.url === playerLinear) { callback({}); return }
      let url: URL
      try { url = publicUrl(details.url, !plain) } catch { callback({ cancel: true }); return }
      const root = details.resourceType === 'mainFrame'
      const media = Boolean(format(url.pathname)) || details.resourceType === 'media'
      if (!(embedded ? ['GET', 'HEAD', 'OPTIONS'] : ['GET', 'HEAD']).includes(details.method) || sensitiveRoute(url) || (plain && url.protocol === 'http:' && url.origin !== initial.origin) || (root && (url.origin !== initial.origin || (url.search && url.href !== initial.href))) ||
        ['webSocket', 'ping', 'cspReport', 'object'].includes(details.resourceType) || (!playback && (media || !['mainFrame', 'subFrame', 'image', 'stylesheet', 'font'].includes(details.resourceType))) ||
        (!playback && ++requests > 240)) {
        if (!playback && media && !sensitiveRoute(url)) {
          const site = observed(details.initiatorOrigin ?? '')?.host ?? initial.hostname
          log({ kind: 'multimedia', host: url.hostname, site, role: 'recursos', viaRole: 'portal', value: format(url.pathname) || 'Solicitud multimedia', via: 'Navegador aislado · solicitud observada', confidence: 'media', meta: { cargaComprobada: false } })
        }
        callback({ cancel: true }); return
      }
      const host = publicHost(url.hostname)
      const cache = dnsChecks.get(host)
      const result = cache && cache.until > Date.now() ? cache.result : isolated.resolveHost(host).then(({ endpoints }) =>
        endpoints.length > 0 && endpoints.every((endpoint) => publicIp(endpoint.address)), () => false)
      if (!cache || cache.until <= Date.now()) {
        if (dnsChecks.size >= 100) { callback({ cancel: true }); return }
        dnsChecks.set(host, { result, until: Date.now() + 15_000 })
      }
      let timeout: ReturnType<typeof setTimeout>
      void Promise.race([result, new Promise<boolean>((resolve) => { timeout = setTimeout(() => resolve(false), 4200) })]).then((allowed) => {
        clearTimeout(timeout)
        callback({ cancel: !allowed || this.view !== view })
      })
    })
    isolated.webRequest.onBeforeSendHeaders((details, callback) => {
      const headers = Object.fromEntries(Object.entries(details.requestHeaders).filter(([key]) => !/^(cookie|authorization|proxy-authorization)$/i.test(key)))
      callback({ requestHeaders: headers })
    })
    isolated.webRequest.onHeadersReceived((details, callback) => {
      const headers = Object.fromEntries(Object.entries(details.responseHeaders ?? {}).filter(([key]) => !/^set-cookie2?$/i.test(key)))
      const mime = Object.entries(headers).find(([key]) => /^content-type$/i.test(key))?.[1]?.[0] ?? ''
      const media = resourceFormat(details.url, mime)
      if (!playback && media) {
        const item = observed(details.url)
        if (item) log({ kind: 'multimedia', host: item.host, site: initial.hostname, value: media, via: 'Navegador aislado · tipo de contenido', confidence: 'alta', role: 'recursos', viaRole: 'portal' })
      }
      callback({ responseHeaders: headers, cancel: !playback && Boolean(media) })
    })
    isolated.webRequest.onBeforeRedirect((details) => {
      if (this.view !== view) return
      const from = observed(details.url)
      const to = observed(details.redirectURL)
      if (!from || !to) return
      log({ kind: 'redirección', host: to.host, site: from.host, value: `HTTP ${details.statusCode}`, via: 'Navegador aislado', confidence: 'alta', role: 'portal', viaRole: 'portal',
        meta: { ip: details.ip && publicIp(details.ip) ? details.ip : undefined, destinoDentroDelAlcance: publicUrl(to.origin, false).origin === initial.origin } })
    })
    isolated.webRequest.onErrorOccurred((details) => {
      if (details.resourceType !== 'mainFrame' && details.resourceType !== 'media') return
      const target = observed(details.url)
      if (!target) return
      const reason = /^net::ERR_[A-Z0-9_]+$/.test(details.error) ? details.error : 'Error de red'
      log({ kind: 'página', host: target.host, value: reason, via: 'Navegador aislado · error de conexión', confidence: 'alta' })
    })
    isolated.webRequest.onCompleted((details: OnCompletedListenerDetails) => {
      if (this.view !== view) return
      const item = observed(details.url)
      if (!item) return
      const { resourceType, statusCode } = details
      const header = Object.entries(details.responseHeaders ?? {}).find(([key]) => /^content-type$/i.test(key))?.[1]?.[0] ?? ''
      const media = resourceFormat(details.url, header)
      if (resourceType === 'mainFrame') {
        log({ kind: 'página', host: item.host, value: `HTTP ${statusCode}`, via: 'Navegador aislado', confidence: 'alta', meta: { origen: item.origin, status: statusCode } })
        if (statusCode >= 400) this.update({ phase: 'error', message: `La fuente respondió HTTP ${statusCode}.` })
      }
      if (resourceType !== 'mainFrame' || media) {
        const site = observed(details.initiatorOrigin ?? '')?.host ?? initial.hostname
        const kind = resourceType === 'subFrame' ? 'iframe' : media || resourceType === 'media' ? 'multimedia' : 'recurso'
        log({ kind, host: item.host, site, value: media || resourceType, role: kind === 'iframe' ? 'reproductor' : 'recursos',
          viaRole: playback ? 'reproductor' : 'portal', via: 'Navegador aislado', confidence: kind === 'iframe' ? 'media' : 'alta',
          meta: { origen: item.origin, status: statusCode, rolPorConfirmar: kind === 'iframe' || undefined } })
        if (playback && media && statusCode < 400 && this.state.phase !== 'error') this.update({ host: item.host, message: `${media} observado en ${item.host}` })
      }
    })
    const readyToPlay = () => {
      this.update({ phase: 'lista', message: `${directFormat || 'HTML5'} listo` })
      if (playlistFormat) void web.executeJavaScript("document.querySelector('video,audio').play()", true).catch(() => undefined)
    }
    let playbackPoll: ReturnType<typeof setInterval> | undefined
    web.on('did-finish-load', () => {
      if (this.view !== view || this.state.phase === 'error') return
      if (embedded) {
        const deadline = Date.now() + 19_000
        clearInterval(playbackPoll)
        playbackPoll = setInterval(() => {
          if (this.view !== view || web.isDestroyed()) { clearInterval(playbackPoll); return }
          void web.executeJavaScript(`({ state:document.body.dataset.state, text:document.querySelector('output')?.textContent })`).then((result: { state?: string; text?: string }) => {
            if (this.view !== view) return
            if (result.state === 'ready' && this.state.phase === 'cargando') readyToPlay()
            if (result.state === 'error' || (this.state.phase === 'cargando' && Date.now() >= deadline)) {
              this.update({ phase: 'error', message: result.state === 'error' ? result.text || `Error de ${directFormat}` : 'La señal no respondió a tiempo.' })
              clearInterval(playbackPoll)
            }
          }).catch(() => clearInterval(playbackPoll))
        }, 400)
        return
      }
      this.update({ phase: 'lista', message: playback ? 'Página del reproductor cargada' : 'Página pública cargada en modo lectura' })
    })
    web.on('did-fail-load', (_event, code, _description, _url, isMainFrame) => {
      if (this.view === view && isMainFrame && code !== -3) this.update({ phase: 'error', message: `La página no se pudo cargar (${code}). Comprueba HTTPS, el alcance y la disponibilidad.` })
    })
    web.on('render-process-gone', () => {
      if (this.view === view) this.update({ phase: 'error', message: 'Se cerró el proceso aislado del navegador.' })
    })
    web.on('destroyed', () => {
      clearInterval(playbackPoll)
      mediaSession.abort()
      if (embedded) isolated.protocol.unhandle(scheme)
      void isolated.clearStorageData().catch(() => undefined)
      void isolated.closeAllConnections().catch(() => undefined)
    })
    try {
      await isolated.setProxy({ mode: 'direct' })
      if (this.view === view) void web.loadURL(embedded ? playerHome : source.url).catch((error: Error) => {
        const code = /\bERR_[A-Z0-9_]+\b/.exec(error.message)?.[0]
        if (this.view === view && this.state.phase === 'cargando') this.update({ phase: 'error', message: `No fue posible cargar la página aislada${code ? ` (${code})` : ''}.` })
      })
    } catch {
      if (this.view === view) this.update({ phase: 'error', message: 'No fue posible iniciar la sesión aislada.' })
    }
  }
}
