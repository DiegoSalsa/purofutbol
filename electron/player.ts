import Hls, { type HlsConfig, type Loader as HlsLoader, type PlaylistLoaderContext } from 'hls.js'
import mpegts from 'mpegts.js'
import { protectedHls } from './manifest'

const video = document.querySelector<HTMLMediaElement>('video,audio')!
const status = document.querySelector('output')!
const address = video.dataset.source!
const fullscreen = document.querySelector<HTMLButtonElement>('#player-fullscreen')!
const page = document.documentElement

const syncFullscreenLabel = () => {
  const enabled = page.dataset.fullscreen === 'true'
  const label = enabled ? 'Salir de pantalla completa (Esc)' : 'Pantalla completa'
  fullscreen.setAttribute('aria-label', label)
  fullscreen.title = label
  fullscreen.disabled = !enabled && document.body.dataset.state !== 'ready'
}
new MutationObserver(syncFullscreenLabel).observe(page, { attributes: true, attributeFilter: ['data-fullscreen'] })
fullscreen.addEventListener('click', async () => {
  fullscreen.disabled = true
  try {
    const response = await fetch('/fullscreen', { method: 'POST' })
    if (!response.ok) throw new Error('fullscreen')
    page.dataset.fullscreen = String((await response.json()).fullscreen)
  } catch {
    fullscreen.title = 'No se pudo cambiar la pantalla completa. Usa el botón del visor.'
  } finally {
    fullscreen.disabled = page.dataset.fullscreen !== 'true' && document.body.dataset.state !== 'ready'
  }
})
const update = (state: 'ready' | 'error', message = '') => {
  document.body.dataset.state = state
  status.textContent = message
  status.hidden = state === 'ready'
  syncFullscreenLabel()
}

async function fragmentedPlayback() {
  const stream = new MediaSource()
  const objectUrl = URL.createObjectURL(stream)
  const abort = new AbortController()
  window.addEventListener('pagehide', () => { abort.abort(); URL.revokeObjectURL(objectUrl) }, { once: true })
  const opened = new Promise<void>((resolve) => stream.addEventListener('sourceopen', () => resolve(), { once: true }))
  video.src = objectUrl
  video.addEventListener('loadedmetadata', () => update('ready'))
  video.addEventListener('error', () => update('error', `Chromium interrumpió la señal (${video.error?.code ?? 0}).`))
  await opened
  const response = await fetch(address, { signal: abort.signal })
  if (!response.ok || !response.body) throw new Error(`HTTP ${response.status} al iniciar la adaptación MPEG-TS.`)
  const reader = response.body.getReader()
  let init = new Uint8Array(0)
  let buffer: SourceBuffer | undefined
  function append(target: SourceBuffer, data: Uint8Array<ArrayBuffer>) {
    return new Promise<void>((resolve, reject) => {
      const error = () => { target.removeEventListener('updateend', done); reject(new Error('Chromium rechazó un fragmento MP4 de la señal.')) }
      const done = () => { target.removeEventListener('error', error); resolve() }
      target.addEventListener('updateend', done, { once: true })
      target.addEventListener('error', error, { once: true })
      try { target.appendBuffer(data) } catch { target.removeEventListener('updateend', done); error() }
    })
  }
  try {
    while (!abort.signal.aborted) {
      const { done, value } = await reader.read()
      if (done) break
      if (buffer) {
        if (video.currentTime > 45 && buffer.buffered.length && buffer.buffered.start(0) < video.currentTime - 35) {
          buffer.remove(0, video.currentTime - 30)
          await new Promise<void>((resolve) => buffer!.addEventListener('updateend', () => resolve(), { once: true }))
        }
        await append(buffer, value)
        continue
      }
      const joined = new Uint8Array(init.length + value.length)
      joined.set(init); joined.set(value, init.length)
      init = joined
      const view = new DataView(init.buffer)
      let endOfInit = 0
      for (let offset = 0; offset + 8 <= init.length;) {
        const length = view.getUint32(offset)
        if (length < 8 || offset + length > init.length) break
        if (view.getUint32(offset + 4) === 0x6d6f6f76) { endOfInit = offset + length; break }
        offset += length
      }
      if (!endOfInit) {
        if (init.length > 262_144) throw new Error('No se recibió la cabecera de video MP4.')
        continue
      }
      const avc = init.subarray(0, endOfInit - 8).findIndex((code, i) => code === 0x61 && init[i + 1] === 0x76 && init[i + 2] === 0x63 && init[i + 3] === 0x43 && init[i + 4] === 1)
      if (avc < 0) throw new Error('No se identificó un códec H.264 compatible en la señal.')
      const profile = [...init.subarray(avc + 5, avc + 8)].map((n) => n.toString(16).padStart(2, '0')).join('')
      const audio = new TextDecoder().decode(init.subarray(0, endOfInit)).includes('mp4a')
      buffer = stream.addSourceBuffer(`video/mp4; codecs="avc1.${profile}${audio ? ', mp4a.40.2' : ''}"`)
      await append(buffer, init)
    }
    if (stream.readyState === 'open') stream.endOfStream()
  } finally {
    void reader.cancel().catch(() => undefined)
  }
}

if (video.dataset.format === 'fMP4') {
  void fragmentedPlayback().catch((error: Error) => update('error', error.message || 'La señal MPEG-TS se interrumpió.'))
} else if (video.dataset.format === 'MPEG-TS') {
  if (!mpegts.getFeatureList().mseLivePlayback) update('error', 'El visor no puede decodificar MPEG-TS en directo.')
  else {
    const player = mpegts.createPlayer({ type: 'mpegts', isLive: true, url: address, cors: true, withCredentials: false }, { enableWorker: false, enableStashBuffer: false, autoCleanupSourceBuffer: true, liveBufferLatencyChasing: true })
    player.on(mpegts.Events.ERROR, (_type: string, detail: string) => {
      player.destroy()
      update('error', `La señal MPEG-TS se interrumpió${/^[A-Za-z]+$/.test(detail) ? ` (${detail})` : ''}.`)
    })
    video.addEventListener('loadedmetadata', () => update('ready'))
    window.addEventListener('pagehide', () => player.destroy(), { once: true })
    player.attachMediaElement(video)
    player.load()
  }
} else if (video.dataset.format !== 'HLS') {
  video.addEventListener('loadedmetadata', () => update('ready'))
  video.addEventListener('error', () => update('error', 'Chromium no pudo reproducir este recurso.'))
  video.src = address
} else if (!Hls.isSupported()) update('error', 'HLS requiere Media Source Extensions compatibles.')
else {
  let encrypted = false
  const Loader = Hls.DefaultConfig.loader as new (config: HlsConfig) => HlsLoader<PlaylistLoaderContext>
  class ClearPlaylistLoader extends Loader {
    override load(context: Parameters<InstanceType<typeof Loader>['load']>[0], config: Parameters<InstanceType<typeof Loader>['load']>[1], callbacks: Parameters<InstanceType<typeof Loader>['load']>[2]) {
      super.load(context, config, {
        ...callbacks,
        onSuccess(response, stats, request, details) {
          if (typeof response.data === 'string' && protectedHls(response.data)) {
            encrypted = true
            callbacks.onError({ code: 403, text: 'Lista con protección declarada' }, request, details, stats)
            return
          }
          callbacks.onSuccess(response, stats, request, details)
        },
      })
    }
  }
  const hls = new Hls({ pLoader: ClearPlaylistLoader, enableWorker: false, emeEnabled: false, enableInterstitialPlayback: false,
    maxBufferLength: 20, backBufferLength: 0, lowLatencyMode: false })
  hls.on(Hls.Events.MEDIA_ATTACHED, () => hls.loadSource(address))
  hls.on(Hls.Events.ERROR, (_event, error) => {
    if (!encrypted && !error.fatal) return
    hls.destroy()
    if (encrypted) update('error', 'La lista HLS declara cifrado.')
    else update('error', 'HLS no se pudo cargar. Comprueba la disponibilidad, los permisos CORS y el formato.')
  })
  video.addEventListener('loadedmetadata', () => update('ready'))
  video.addEventListener('error', () => { hls.destroy(); update('error', 'Chromium no pudo decodificar esta señal.') })
  window.addEventListener('pagehide', () => hls.destroy(), { once: true })
  hls.attachMedia(video as HTMLVideoElement)
}
