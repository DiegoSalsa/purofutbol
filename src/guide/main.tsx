import { useEffect, useMemo, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { guide } from '../../config/sources'
import { configuredDays, dayIn, eventStatus, slug } from '../../lib/events'
import { agendaSchema, sports, type Agenda, type Event, type Sport } from '../../lib/guide-model'
import { EventPlayer, Icon } from './player'
import './style.css'

const names: Record<Sport, string> = { futbol: 'Fútbol', nba: 'NBA', nfl: 'NFL', nhl: 'NHL', f1: 'Fórmula 1', tenis: 'Tenis', ufc: 'UFC', otros: 'Otros' }
const kickoff = new Intl.DateTimeFormat('es-CL', { timeZone: guide.timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
const weekDay = new Intl.DateTimeFormat('es-CL', { timeZone: 'UTC', weekday: 'short' })
const dateLabel = new Intl.DateTimeFormat('es-CL', { timeZone: 'UTC', day: 'numeric', month: 'long' })
const tv = /SmartTV|Smart-TV|Tizen|webOS|HbbTV|Android TV|BRAVIA|AFT\w/i.test(navigator.userAgent)
const agendaKey = (date: string) => `purofutbol:agenda:${date}`
const lifetime = (day: string, now: number) => day === dayIn(now) ? guide.ttl.maxTodayAge : guide.ttl.future

function readAgenda(day: string) {
  try {
    const saved = agendaSchema.parse(JSON.parse(localStorage.getItem(agendaKey(day)) ?? 'null'))
    if (Date.now() - Date.parse(saved.updatedAt) < lifetime(day, Date.now())) return saved
  } catch { /* Offline storage is optional. */ }
}

function useAgenda(day: string, live: boolean) {
  const [snapshot, setSnapshot] = useState<{ day: string; data: Agenda | undefined; error: boolean }>()
  const [, setExpiry] = useState(0)
  useEffect(() => {
    const saved = readAgenda(day)
    setSnapshot((previous) => previous?.day === day ? previous : { day, data: saved, error: false })
    const controller = new AbortController()
    let timer: number
    const refresh = async () => {
      try {
        const params = new URLSearchParams({ day, live: live ? '1' : '0' })
        const result = await fetch(`${guide.routes.agenda}?${params}`, {
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(12_000)]),
        })
        if (!result.ok) throw new Error('Agenda temporalmente no disponible')
        const data = agendaSchema.parse(await result.json())
        if (Date.now() - Date.parse(data.updatedAt) >= lifetime(day, Date.now())) throw new Error('Agenda vencida')
        if (!controller.signal.aborted) {
          setSnapshot({ day, data, error: false })
          try { localStorage.setItem(agendaKey(day), JSON.stringify(data)) } catch { /* Storage unavailable. */ }
        }
      } catch {
        if (!controller.signal.aborted) setSnapshot((old) => ({ day, data: old?.day === day ? old.data : saved, error: true }))
      }
      if (!controller.signal.aborted) timer = window.setTimeout(refresh, live ? 20_000 : 60_000)
    }
    void refresh()
    function reconnect() { window.clearTimeout(timer); void refresh() }
    window.addEventListener('online', reconnect)
    return () => { controller.abort(); window.clearTimeout(timer); window.removeEventListener('online', reconnect) }
  }, [day, live])

  const visible = snapshot?.day === day ? snapshot : undefined
  const checkedAt = visible?.data?.updatedAt
  useEffect(() => {
    if (!checkedAt) return
    const wait = Date.parse(checkedAt) + lifetime(day, Date.now()) - Date.now()
    if (wait <= 0) return
    const timer = window.setTimeout(() => setExpiry((value) => value + 1), wait + 5)
    return () => window.clearTimeout(timer)
  }, [checkedAt, day])
  const expired = checkedAt && Date.now() - Date.parse(checkedAt) >= lifetime(day, Date.now())
  return { data: expired ? undefined : visible?.data, error: Boolean(expired || visible?.error) }
}

function Team({ name, url }: { name: string; url?: string }) {
  const [broken, setBroken] = useState(false)
  const letters = name.split(/\s+/).slice(0, 2).map((word) => word[0]).join('').toUpperCase()
  return <span className="team">
    <span className="crest">{url && !broken ? <img src={url} alt="" loading="lazy" onError={() => setBroken(true)}/> : letters}</span>
    <strong>{name}</strong>
  </span>
}

function EventCard({ event, now, open }: { event: Event; now: number; open: () => void }) {
  const status = eventStatus(event, now)
  return <button className="event-card" onClick={open}>
    <span className="event-meta"><span>{kickoff.format(new Date(event.startsAt))}</span>
      <span className={status === 'en vivo' ? 'live' : 'event-status'}>{status}</span></span>
    {event.home && event.away ? <span className="teams">
      <Team key={event.home} name={event.home} url={event.logos.home}/><span className="versus">vs.</span><Team key={event.away} name={event.away} url={event.logos.away}/>
    </span> : <strong className="event-title">{event.title}</strong>}
    <span className="event-bottom"><span>{event.league ?? names[event.sport]}</span><Icon name="arrow"/></span>
  </button>
}

function App() {
  const [now, setNow] = useState(Date.now)
  const days = configuredDays(now)
  const [selectedDay, setSelectedDay] = useState('')
  const day = days.includes(selectedDay) ? selectedDay : days[0]
  const [sport, setSport] = useState<Sport | 'todos'>('todos')
  const [search, setSearch] = useState('')
  const [selected, setSelected] = useState<Event>()
  const [mayBeLive, setMayBeLive] = useState(false)
  const modal = useRef<HTMLDialogElement>(null)
  const opener = useRef<HTMLElement | null>(null)
  const { data, error } = useAgenda(day, day === days[0] && mayBeLive)
  const anyLive = data?.events.some((event) => eventStatus(event, now) === 'en vivo')
  useEffect(() => {
    if (anyLive !== undefined) setMayBeLive(anyLive)
  }, [anyLive])
  useEffect(() => {
    const interval = window.setInterval(() => setNow(Date.now()), 15_000)
    return () => window.clearInterval(interval)
  }, [])
  useEffect(() => {
    if (selected && !modal.current?.open) modal.current?.showModal()
  }, [selected])
  useEffect(() => {
    if (!tv) return
    function move(event: KeyboardEvent) {
      const focused = document.activeElement
      if (['Backspace', 'GoBack', 'BrowserBack', 'Escape'].includes(event.key) || [10009, 461, 4].includes(event.keyCode)) {
        if (focused instanceof HTMLInputElement && event.key === 'Backspace') return
        if (modal.current?.open) { event.preventDefault(); modal.current.close() }
        return
      }
      if (!event.key.startsWith('Arrow') || focused instanceof HTMLInputElement || focused instanceof HTMLMediaElement) return
      const candidates = Array.from((modal.current?.open ? modal.current : document).querySelectorAll<HTMLElement>('button:not([disabled]), a[href], input, [tabindex="0"]'))
        .filter((candidate) => candidate.getClientRects().length)
      const current = focused?.getBoundingClientRect()
      if (!current || !candidates.includes(focused as HTMLElement)) { event.preventDefault(); candidates[0]?.focus(); return }
      const horizontal = event.key === 'ArrowLeft' || event.key === 'ArrowRight'
      const sign = event.key === 'ArrowUp' || event.key === 'ArrowLeft' ? -1 : 1
      const score = (target: HTMLElement) => {
        const rect = target.getBoundingClientRect()
        const dx = rect.x + rect.width / 2 - current.x - current.width / 2
        const dy = rect.y + rect.height / 2 - current.y - current.height / 2
        const primary = sign * (horizontal ? dx : dy)
        return primary > 1 ? primary + 2.5 * Math.abs(horizontal ? dy : dx) : Infinity
      }
      const next = candidates.filter((candidate) => Number.isFinite(score(candidate))).sort((a, b) => score(a) - score(b))[0]
      if (next) { event.preventDefault(); next.focus() }
    }
    window.addEventListener('keydown', move)
    return () => window.removeEventListener('keydown', move)
  }, [])
  const visible = useMemo(() => (data?.events ?? []).filter((event) => (sport === 'todos' || sport === event.sport)
    && (!search.trim() || slug(`${event.title} ${event.league ?? ''}`).includes(slug(search)))), [data, sport, search])

  return <main className={`guide-shell${tv ? ' tv' : ''}`}>
    <header className="guide-header"><a href="./" className="brand"><Icon name="brand"/> PuroFutbol</a>
      <label className="search"><Icon name="search"/><input aria-label="Buscar partidos o ligas" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Buscar partidos o ligas"/></label>
    </header>
    <section className="guide-content" aria-labelledby="guide-heading">
      <div className="heading"><h1 id="guide-heading">Guía deportiva</h1><p>Horarios de Santiago</p></div>
      <div className="days" aria-label="Calendario de siete días">{days.map((date, index) => {
        const value = new Date(date + 'T12:00:00Z')
        return <button key={date} aria-pressed={date === day} onClick={() => { setSelectedDay(date); setMayBeLive(false) }}>
          <span>{index === 0 ? 'Hoy' : index === 1 ? 'Mañana' : weekDay.format(value)}</span><small>{dateLabel.format(value)}</small>
        </button>
      })}</div>
      <nav className="sports" aria-label="Deportes">
        {(['todos', ...sports] as const).map((item) => <button key={item} aria-pressed={sport === item} onClick={() => setSport(item)}>{item === 'todos' ? 'Todos' : names[item]}</button>)}
      </nav>
      {error && <p className="notice" role="status">{data ? 'La actualización falló. Viendo la última agenda disponible.' : 'La agenda no está disponible en este momento.'}</p>}
      {!data && !error && <div className="event-grid" aria-busy="true" aria-label="Cargando agenda">{Array.from({ length: 6 }, (_, i) =>
        <div className="event-card skeleton" key={i} aria-hidden="true"><span/><span/><span/></div>)}</div>}
      {data && !visible.length && <p className="empty">No hay eventos con estos filtros.</p>}
      {visible.length > 0 && <div className="event-grid">{visible.map((event) => <EventCard key={event.key} event={event} now={now} open={() => {
        opener.current = document.activeElement as HTMLElement
        setSelected(event)
      }}/>)}</div>}
    </section>
    <dialog ref={modal} aria-labelledby="event-heading" onClose={() => { setSelected(undefined); opener.current?.focus() }} onClick={(event) => {
      if (event.target === event.currentTarget) event.currentTarget.close()
    }}>
      {selected && <section className="event-dialog"><header><h2 id="event-heading">{selected.title}</h2>
        <button className="close" aria-label="Cerrar reproductor" onClick={() => modal.current?.close()}><Icon name="close"/></button>
      </header><EventPlayer key={selected.key} event={selected}/></section>}
    </dialog>
  </main>
}

const manifest = document.createElement('link')
manifest.rel = 'manifest'
manifest.href = guide.routes.manifest
document.head.append(manifest)
createRoot(document.getElementById('root')!).render(<App/>)
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  void navigator.serviceWorker.register(guide.routes.worker).catch(() => undefined)
}
