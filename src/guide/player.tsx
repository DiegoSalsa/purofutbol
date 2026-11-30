import { useEffect, useRef, useState, type ComponentProps } from 'react'
import { guide } from '../../config/sources'
import type { Event } from '../../lib/guide-model'
import { nextSignal, orderedSignals, playbackStalled, safeHttps, verifySignal, type SignalStatus } from '../../lib/signals'

const storage = {
  read(key: string) { try { return localStorage.getItem(key) ?? '' } catch { return '' } },
  write(key: string, value: string) { try { localStorage.setItem(key, value) } catch { /* Storage unavailable. */ } },
}

export function Icon({ name, ...props }: ComponentProps<'svg'> & { name: string }) {
  return <svg aria-hidden="true" viewBox="0 0 24 24" {...props}><use href={`./guide-icons.svg#${name}`}/></svg>
}

const usable = (value?: SignalStatus) => value === 'directo' || value === 'externa'

export function EventPlayer({ event }: { event: Event }) {
  const lastKey = `purofutbol:signal:${event.key}`
  const [order] = useState(() => {
    const ordered = orderedSignals(event.signals, storage.read(lastKey), storage.read('purofutbol:hosts').split(','))
    // Each occurrence gets its own option, even when providers repeat an ID.
    return ordered.map((signal, index) => ({ key: `${index}:${signal.id}`, signal }))
  })
  const [statuses, setStatuses] = useState<Record<string, SignalStatus>>({})
  const [failed, setFailed] = useState<Set<string>>(() => new Set())
  const [choice, setChoice] = useState('')
  const checking = order.some((item) => !statuses[item.key])
  const selected = nextSignal(order, statuses, failed, choice)
  const video = useRef<HTMLVideoElement>(null)
  const frame = useRef<HTMLDivElement>(null)
  const fail = useRef((key: string) => {
    setFailed((previous) => new Set([...previous, key]))
  })

  useEffect(() => {
    let closed = false
    async function verify() {
      for (let i = 0; i < order.length && !closed; i += guide.verificationConcurrency) {
        const batch = order.slice(i, i + guide.verificationConcurrency)
        const results = await Promise.all(batch.map(async ({ key, signal }) => [key, await verifySignal(signal)] as const))
        if (!closed) setStatuses((previous) => ({ ...previous, ...Object.fromEntries(results) }))
      }
    }
    void verify()
    return () => { closed = true }
  }, [order])

  const activeKey = selected?.key
  const stream = selected?.signal
  useEffect(() => {
    const element = video.current
    if (!activeKey || !stream || stream.kind !== 'direct' || !element) return
    const url = stream.embedUrl
    let live = true
    let hls: import('hls.js').default | undefined
    let progress = 0
    let lastProgress = performance.now()
    let waitingForStart = true
    const failCurrent = () => { if (live) fail.current(activeKey) }
    const start = () => void element.play().catch((error: unknown) => {
      if (live && error instanceof DOMException && error.name === 'NotAllowedError') waitingForStart = false
    })
    const onProgress = () => {
      if (element.currentTime === progress) return
      progress = element.currentTime
      lastProgress = performance.now()
      waitingForStart = false
    }
    const onPlaying = () => {
      lastProgress = performance.now()
      waitingForStart = false
      storage.write(lastKey, stream.id)
      const hosts = new Set([stream.host, ...storage.read('purofutbol:hosts').split(',').filter(Boolean)])
      storage.write('purofutbol:hosts', [...hosts].slice(0, 30).join(','))
      if ('mediaSession' in navigator && 'MediaMetadata' in window) {
        navigator.mediaSession.metadata = new MediaMetadata({ title: event.title, artist: event.league ?? 'PuroFutbol' })
      }
    }
    const onAttempt = () => { lastProgress = performance.now() }
    element.addEventListener('timeupdate', onProgress)
    element.addEventListener('playing', onPlaying)
    element.addEventListener('play', onAttempt)
    element.addEventListener('error', failCurrent)
    element.addEventListener('encrypted', failCurrent)
    const timer = window.setInterval(() => {
      if (playbackStalled(lastProgress, performance.now(), waitingForStart || !element.paused, element.seeking)) failCurrent()
    }, 500)

    void import('hls.js/light').then(({ default: Hls }) => {
      if (!live) return
      if (Hls.isSupported()) {
        hls = new Hls({
          progressive: true,
          enableWorker: false,
          fetchSetup(context, init) {
            if (!safeHttps(context.url)) throw new Error('Recurso HLS fuera de alcance')
            return new Request(context.url, { ...init, credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer' })
          },
          xhrSetup(xhr, destination) {
            if (!safeHttps(destination)) throw new Error('Recurso HLS fuera de alcance')
            xhr.withCredentials = false
          },
        })
        hls.on(Hls.Events.ERROR, (_event, detail) => { if (detail.fatal) failCurrent() })
        hls.on(Hls.Events.KEY_LOADING, () => { hls?.stopLoad(); failCurrent() })
        hls.on(Hls.Events.MANIFEST_PARSED, start)
        hls.attachMedia(element)
        hls.loadSource(url)
      } else if (element.canPlayType('application/vnd.apple.mpegurl')) {
        element.src = url
        start()
      } else failCurrent()
    }).catch(failCurrent)

    if ('mediaSession' in navigator) {
      navigator.mediaSession.setActionHandler('play', start)
      navigator.mediaSession.setActionHandler('pause', () => element.pause())
    }
    return () => {
      live = false
      window.clearInterval(timer)
      element.removeEventListener('timeupdate', onProgress)
      element.removeEventListener('playing', onPlaying)
      element.removeEventListener('play', onAttempt)
      element.removeEventListener('error', failCurrent)
      element.removeEventListener('encrypted', failCurrent)
      if ('mediaSession' in navigator) {
        navigator.mediaSession.metadata = null
        navigator.mediaSession.setActionHandler('play', null)
        navigator.mediaSession.setActionHandler('pause', null)
      }
      hls?.destroy()
      element.removeAttribute('src')
      element.load()
    }
  }, [activeKey, event.league, event.title, lastKey, stream])

  const fullscreen = () => { if (document.fullscreenElement) void document.exitFullscreen(); else void frame.current?.requestFullscreen?.().catch(() => undefined) }
  const pip = () => {
    if (document.pictureInPictureElement) void document.exitPictureInPicture().catch(() => undefined)
    else void video.current?.requestPictureInPicture?.().catch(() => undefined)
  }
  return <div className="player-grid">
    <div className="screen" ref={frame} tabIndex={0} aria-label="Reproductor" onKeyDown={(event) => {
      if (event.target !== event.currentTarget) return
      if (event.key.toLowerCase() === 'f') { event.preventDefault(); fullscreen() }
      if (event.key.toLowerCase() === 'p') { event.preventDefault(); pip() }
      if (event.key === ' ' && video.current) {
        event.preventDefault()
        if (video.current.paused) void video.current.play().catch(() => undefined)
        else video.current.pause()
      }
    }}>
      {stream?.kind === 'direct' ? <video ref={video} controls playsInline crossOrigin="anonymous" aria-label={event.title}/>
        : stream?.kind === 'iframe' ? <iframe title={stream.label} src={stream.embedUrl} sandbox="allow-scripts allow-presentation" referrerPolicy="no-referrer" allowFullScreen/>
          : <div className="screen-empty"><Icon name="play"/><p role="status">{checking ? 'Comprobando señales…' : order.length ? 'No hay una señal disponible.' : 'Este evento no tiene señales autorizadas.'}</p></div>}
      {stream && <div className="player-tools">
        {stream.kind === 'iframe' && <a href={stream.embedUrl} target="_blank" rel="noreferrer">Abrir en el navegador</a>}
        {stream.kind === 'direct' && document.pictureInPictureEnabled && <button onClick={pip} aria-label="Imagen en imagen"><Icon name="pip"/></button>}
        <button onClick={fullscreen} aria-label="Pantalla completa"><Icon name="full"/></button>
      </div>}
    </div>
    {order.length > 0 && <ul className="signal-list" aria-label="Señales">
      {order.map(({ key, signal }) => {
        const status = failed.has(key) ? 'sin señal' : statuses[key] ?? 'comprobando'
        return <li key={key}><button onClick={() => setChoice(key)} disabled={!usable(status)} aria-pressed={activeKey === key}>
          <span>{signal.label}<small>{signal.host}</small></span><span className="signal-state">{status}</span>
        </button></li>
      })}
    </ul>}
  </div>
}
