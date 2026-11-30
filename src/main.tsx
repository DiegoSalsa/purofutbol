import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { Activity, ArrowRight, ArrowUpRight, AudioLines, CalendarDays, ChevronDown, CircleDot, Clock3, Database, FileText, GitFork, Globe2, ListMusic, MapPin, Maximize2, Minimize2, Play, Plus, Radar, RefreshCw, ScanLine, Search, Settings2, ShieldCheck, X } from 'lucide-react'
import { appName, type Bounds, type Channel, type Commands, type Evidence, type ExportFormat, type FileData, type Match, type MatchCatalog, type ResearchStatus, type Source, type SourceComparison, type SourceKind, type ViewerState, type Workspace } from './model'
import { Calendar, invoke, Playlists, Sources, type Action } from './pages'
import { dateLabel, Empty, EvidenceDetail, ExportMenu, External, Field, Form, Mark, matchTitle, Modal, timeLabel } from './ui'
import { Graph } from './graph'
import { ResearchPanel } from './research-panel'
import './style.css'

const navigation = [
  ['inicio', 'Observatorio', Activity], ['calendar', 'Calendario', CalendarDays], ['files', 'Expedientes', FileText], ['sources', 'Fuentes', Globe2],
  ['playlists', 'Listas M3U', ListMusic], ['graph', 'Grafo de red', GitFork], ['settings', 'Configuración', Settings2],
] as const
type Page = typeof navigation[number][0]
type ModalState = { type: 'match'; match?: Match } | { type: 'source'; source?: Source } | { type: 'list'; id?: string } | { type: 'channel' } | { type: 'url' } | { type: 'evidence'; entry: Evidence }
type Pending = { matchId: string; sourceId: string; mode: 'inspección' | 'reproducción' }
const noFile: FileData = { evidence: [], sessions: [], playlistLinks: [] }
const noView: ViewerState = { mode: null, phase: 'inactivo', name: '', host: '', message: '', fullscreen: false }
const noCatalog: MatchCatalog = { channels: [], availableChannels: [], sources: [] }

function preferred(matches: Match[], date: Date) {
  const today = date.toLocaleDateString('sv-SE', { timeZone: 'America/Santiago' })
  const club = matches.filter((match) => match.isU)
  const start = +date - 3 * 3_600_000
  return club.find((match) => match.date >= today && (!match.kickoff || Date.parse(match.kickoff) >= start)) ?? club.at(-1)
}

function App() {
  const [page, setPage] = useState<Page>('inicio')
  const [data, setData] = useState<Workspace | null>(null)
  const [selectedId, setSelectedId] = useState('')
  const [file, setFile] = useState<FileData>(noFile)
  const [catalogData, setCatalogData] = useState<{ id: string; value: MatchCatalog } | null>(null)
  const [sourceSelection, setSourceSelection] = useState('')
  const [watchSelection, setWatchSelection] = useState('')
  const [modal, setModal] = useState<ModalState | null>(null)
  const [busy, setBusy] = useState(false)
  const [toast, setToast] = useState<{ text: string; error: boolean } | null>(null)
  const [viewer, setViewer] = useState<ViewerState>(noView)
  const [pending, setPending] = useState<Pending | null>(null)
  const [tab, setTab] = useState('actividad')
  const [comparison, setComparison] = useState<FileData | null>(null)
  const [sourceComparison, setSourceComparison] = useState<SourceComparison | null>(null)
  const [compareId, setCompareId] = useState('')
  const [query, setQuery] = useState('')
  const [infraHost, setInfraHost] = useState('')
  const [clock, setClock] = useState(new Date())
  const work = useRef(0)
  const ticket = useRef(0)
  const fileTicket = useRef(0)
  const slot = useRef<HTMLDivElement>(null)

  const action: Action = async <K extends keyof Commands>(command: K, input: Commands[K][0], success?: string | ((result: Commands[K][1]) => string)) => {
    setBusy(true); work.current++
    try {
      const result = await invoke(command, input)
      const message = typeof success === 'function' ? success(result) : success
      if (message) setToast({ text: message, error: false })
      return result
    } catch (error) {
      const message = error instanceof Error ? error.message.replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '') : String(error)
      setToast({ text: message, error: true })
    } finally { if (--work.current === 0) setBusy(false) }
  }
  const refresh = useCallback(() => {
    const version = ++ticket.current
    void invoke('workspace', null).then((next) => { if (version === ticket.current) setData(next) }, (error: Error) => setToast({ text: error.message, error: true }))
  }, [])
  useEffect(() => { refresh(); const off = window.scope.change(refresh); const stop = window.scope.viewer(setViewer); return () => { off(); stop() } }, [refresh])
  useEffect(() => { const id = setInterval(() => setClock(new Date()), 30_000); return () => clearInterval(id) }, [])
  useEffect(() => {
    if (!toast) return
    const id = setTimeout(() => setToast(null), 7500)
    return () => clearTimeout(id)
  }, [toast])
  useEffect(() => {
    if (!modal) return
    const listener = (event: KeyboardEvent) => { if (event.key === 'Escape') setModal(null) }
    window.addEventListener('keydown', listener)
    return () => window.removeEventListener('keydown', listener)
  }, [modal])

  const next = data ? preferred(data.matches, clock) : undefined
  const match = data?.matches.find((item) => item.id === selectedId) ?? next
  const matchId = match?.id
  const catalog = catalogData?.id === matchId ? catalogData?.value ?? noCatalog : noCatalog
  const selectedSource = catalog.sources.find((item) => item.key === sourceSelection)
  const integrated = catalog.sources.filter((item) => item.playable && item.sourceId)
  const quality = (name: string) => Number(/\b(\d{3,4})p\b/i.exec(name)?.[1] ?? 0)
  const streams = catalog.sources.filter((item) => item.playlistPlayback || item.playable).sort((a, b) => Number(/premium/i.test(b.name)) - Number(/premium/i.test(a.name)) || quality(b.name) - quality(a.name))
  const researchSources = catalog.sources.filter((item) => item.sourceId && !item.playlistPlayback && !item.playable)
  const availableSources = [...streams, ...researchSources]
  const watchOption = watchSelection || streams[0]?.key || integrated[0]?.key || researchSources[0]?.key || ''
  const watchSource = [...streams, ...integrated, ...researchSources].find((source) => source.key === watchOption)
  const active = file.sessions.find((item) => !item.endedAt)
  useEffect(() => {
    const version = ++fileTicket.current
    if (!matchId) return
    void Promise.all([invoke('dossier', matchId), invoke('catalog', matchId)]).then(([nextFile, nextCatalog]) => {
      if (version === fileTicket.current) { setFile(nextFile); setCatalogData({ id: matchId, value: nextCatalog }) }
    }, () => setToast({ text: 'El catálogo del partido no se pudo leer.', error: true }))
  }, [data, matchId])
  useEffect(() => {
    let live = true
    if (compareId && matchId) void Promise.all([invoke('dossier', compareId), invoke('compareSources', { previous: compareId, current: matchId })]).then(([old, difference]) => { if (live) { setComparison(old); setSourceComparison(difference) } }, () => undefined)
    else { setComparison(null); setSourceComparison(null) }
    return () => { live = false }
  }, [compareId, data, matchId])
  useEffect(() => {
    setSourceSelection('')
    setWatchSelection('')
    if (viewer.mode) void invoke('closeView', null).catch(() => undefined)
  }, [matchId])

  function bounds(): Bounds {
    const rect = slot.current?.getBoundingClientRect()
    if (!rect || modal) return { x: 0, y: 0, width: 0, height: 0 }
    const top = Math.max(rect.top, 110)
    return { x: rect.left, y: top, width: rect.width, height: Math.max(0, Math.min(rect.bottom, window.innerHeight) - top) }
  }
  useEffect(() => {
    if (page !== 'inicio' || !slot.current) return
    const sync = () => { void invoke('bounds', bounds()).catch(() => undefined) }
    const resize = new ResizeObserver(sync)
    resize.observe(slot.current)
    window.addEventListener('scroll', sync, true)
    window.addEventListener('resize', sync)
    sync()
    return () => { resize.disconnect(); window.removeEventListener('scroll', sync, true); window.removeEventListener('resize', sync) }
  }, [page, modal, viewer.mode])
  useEffect(() => {
    if (!pending || !slot.current || page !== 'inicio') return
    void action('view', { ...pending, bounds: bounds() })
    setPending(null)
  }, [pending, page])

  function go(target: Page) {
    if (target !== 'inicio') void invoke('closeView', null).catch(() => undefined)
    setPage(target)
    setQuery('')
  }
  function choose(id: string, target: Page = 'files') {
    if (id !== matchId) {
      void invoke('closeView', null).catch(() => undefined)
      setFile(noFile)
      setComparison(null)
      setCompareId('')
    }
    setSelectedId(id)
    go(target)
  }
  function visit(sourceId: string, mode: Pending['mode']) {
    if (!matchId) return
    if (sourceId !== 'mdn') setSourceSelection(`source:${sourceId}`)
    if (mode === 'reproducción') setWatchSelection(sourceId === 'mdn' ? 'demo:mdn' : `source:${sourceId}`)
    setPage('inicio')
    setPending({ matchId, sourceId, mode })
  }
  function pickSource(key: string) {
    setSourceSelection(key)
    if ([...streams, ...integrated, ...researchSources].some((item) => item.key === key)) setWatchSelection(key)
  }
  function watch() {
    if (watchSource && !watchSource.playlistPlayback && !watchSource.playable) {
      if (watchSource.sourceId) visit(watchSource.sourceId, 'inspección')
      return
    }
    if (matchId && watchSource?.playlistPlayback && watchSource.snapshotId !== undefined && watchSource.entryId !== undefined) {
      setSourceSelection(watchSource.key)
      void action('playM3U', { matchId, snapshotId: watchSource.snapshotId, entryId: watchSource.entryId, bounds: bounds() })
    } else if (watchSource?.sourceId) visit(watchSource.sourceId, 'reproducción')
    else if (watchOption === 'demo:mdn') visit('mdn', 'reproducción')
  }
  function exportFile(format: ExportFormat) {
    if (matchId) void action('export', { matchId, format }, (path) => path ? 'Archivo guardado.' : '')
  }
  const showEvidence = (entry: Evidence) => setModal({ type: 'evidence', entry })
  const labels: Record<Page, string> = { inicio: 'Observatorio', calendar: 'Calendario', files: 'Expedientes', sources: 'Fuentes', playlists: 'Listas M3U', graph: 'Grafo de red', settings: 'Configuración' }
  const time = new Intl.DateTimeFormat('es-CL', { hour: '2-digit', minute: '2-digit', timeZone: 'America/Santiago' }).format(clock)
  const evidence = file.evidence.filter((entry) => (tab === 'actividad' || (tab === 'dominios' ? Boolean(entry.host) : entry.kind === 'referencia M3U')) && `${entry.host} ${entry.value} ${entry.kind}`.toLowerCase().includes(query.toLowerCase()))
  const observedHosts = [...new Set(file.evidence.flatMap(({ host, site }) => [host, site]).filter((item): item is string => Boolean(item && /^\S+(\.\S+)$/.test(item) && !item.startsWith('AS'))))]
  const recent = evidence.slice(0, page === 'inicio' ? 45 : 500)

  const inspector = <aside className="panel inspector"><div className="panel-title"><div className="inline-icon"><ScanLine size={19}/><h2>Inspector técnico</h2></div><span className={`indicator ${viewer.mode || active ? 'online' : ''}`}/></div>
    <div className="tabs">{[['actividad', 'Actividad'], ['dominios', 'Dominios'], ['m3u', 'M3U']].map(([id, label]) => <button key={id} className={tab === id ? 'current' : ''} onClick={() => setTab(id)}>{label}</button>)}</div>
    {file.evidence.length > 0 && <div className="table-tools"><label className="search"><Search size={14}/><input placeholder="Filtrar evidencias" aria-label="Filtrar evidencias" value={query} onChange={(event) => setQuery(event.target.value)}/></label></div>}
    <div className="inspector-body">{recent.length ? recent.map((entry) => <button className="record" key={entry.id} onClick={() => showEvidence(entry)}><span className="record-dot"/><span><strong>{entry.value}</strong><small>{entry.host || entry.kind} · {timeLabel(entry.at)}</small></span><ArrowUpRight size={14}/></button>) : <Empty title="Sin observaciones" detail="Las observaciones aparecerán al inspeccionar una fuente o vincular una versión M3U."/>}</div>
    <footer className="inspector-foot"><form onSubmit={(event) => { event.preventDefault(); if (matchId) void action('infra', { matchId, host: infraHost.trim().toLowerCase() }, 'Consulta de infraestructura guardada.') }}><label className="search"><Globe2 size={14}/><input value={infraHost} onChange={(event) => setInfraHost(event.target.value)} placeholder="Consultar dominio" list="observed-hosts" aria-label="Dominio de infraestructura" required/><datalist id="observed-hosts">{observedHosts.slice(0, 60).map((item) => <option key={item} value={item}/>)}</datalist></label><button title="Consultar DNS, TLS, RDAP y ASN" className="button" disabled={busy || !matchId}><ArrowRight size={16}/></button></form></footer>
  </aside>

  if (!data) return <div className="boot"><AudioLines size={32}/><strong>{appName}</strong><span>{toast?.text ?? 'Abriendo el observatorio local…'}</span></div>

  let body: ReactNode
  if (page === 'inicio') {
    const different = Boolean(next && match?.id !== next.id)
    body = <div className="dashboard"><div className="stack primary-col">
      <section className="match-card panel"><div className="spread"><span className="eyebrow"><span className="accent-dot"/>{different ? 'Partido seleccionado' : next?.kickoff && Date.parse(next.kickoff) > +clock ? 'Próximo partido · La U' : next?.date === clock.toLocaleDateString('sv-SE', { timeZone: 'America/Santiago' }) ? 'Día de partido · La U' : 'Calendario · La U'}</span>{match && <Mark tone={active ? 'alta' : ''}>{match.status}</Mark>}</div>
        {match ? <><h2>{match.home}<span>vs.</span>{match.away}</h2><div className="match-facts"><span><CalendarDays size={15}/>{dateLabel(match.date, true)}{match.time ? ` · ${match.time}` : ' · hora por confirmar'}</span><span><CircleDot size={15}/>{match.competition}{match.round ? ` · ${match.round}` : ''}</span>{match.venue && <span><MapPin size={15}/>{match.venue}</span>}</div><div className="match-actions"><button className="button primary" onClick={() => active ? go('files') : void action('session', { matchId: match.id, close: false }, 'Sesión de investigación iniciada.')}><Radar size={16}/>{active ? 'Ver sesión' : 'Iniciar sesión'}</button><button className="button" onClick={() => go('files')}>Abrir expediente <ArrowRight size={15}/></button>{different && next && <button className="text-button" onClick={() => choose(next.id, 'inicio')}>Volver al próximo partido</button>}</div></> : <Empty title="Calendario vacío"/>}
      </section>
      <section className="panel player"><div className="panel-title"><div className="inline-icon"><Play size={18}/><h2>Visor</h2></div><div className="inline-icon">{viewer.mode ? <Mark tone={viewer.phase === 'lista' ? 'alta' : viewer.phase === 'error' ? 'error' : ''}>{viewer.phase === 'lista' ? viewer.mode : viewer.phase}</Mark> : <Mark>En espera</Mark>}{viewer.mode === 'reproducción' && viewer.phase === 'lista' && <button className="icon-button" aria-label={viewer.fullscreen ? 'Salir de pantalla completa' : 'Pantalla completa'} title={viewer.fullscreen ? 'Salir de pantalla completa (Esc)' : 'Pantalla completa'} onClick={() => void action('fullscreenView', !viewer.fullscreen)}>{viewer.fullscreen ? <Minimize2 size={17}/> : <Maximize2 size={17}/>}</button>}{viewer.mode && <button className="icon-button" title="Cerrar visor" onClick={() => void action('closeView', null)}><X size={17}/></button>}</div></div>
        <div className="player-controls"><label className="field"><span>Señal del catálogo</span><select aria-label="Señal del catálogo" value={watchOption} onChange={(event) => { pickSource(event.target.value); setWatchSelection(event.target.value) }}>
          <option value="" disabled>Seleccionar opción de reproducción</option>
          {availableSources.length > 0 && <optgroup label="Fuentes disponibles">{availableSources.map((source) => <option key={source.key} value={source.key}>{source.name} · {source.host}</option>)}</optgroup>}
          {integrated.length > 0 && <optgroup label="Fuentes autorizadas">{integrated.map((source) => <option key={source.key} value={source.key}>{source.name}</option>)}</optgroup>}
          <optgroup label="Prueba de compatibilidad"><option value="demo:mdn">Video público de MDN</option></optgroup></select></label>
          <button className="button primary" disabled={!matchId || busy || !(watchSource || watchOption === 'demo:mdn')} onClick={watch}><Play size={15}/> {busy ? 'Comprobando…' : watchSource && !watchSource.playlistPlayback && !watchSource.playable ? 'Inspeccionar' : 'Reproducir'}</button></div>
        <div className="player-slot" ref={slot}>
          <div className="player-guide"><span className="play-ring"><Play size={24} strokeWidth={1.4}/></span><strong>{viewer.mode ? (viewer.phase === 'error' ? 'El visor no pudo abrir la señal' : 'Abriendo señal') : watchSource?.name || (watchOption === 'demo:mdn' ? 'Video público de MDN' : 'Selecciona una señal')}</strong><p>{viewer.mode ? viewer.message || viewer.name : watchSource?.reason || (watchOption === 'demo:mdn' ? 'Muestra pública para comprobar el visor.' : 'Consulta las fuentes del partido en el panel de investigación.')}</p></div>
        </div>
        <div className="player-bar"><span><ShieldCheck size={15}/>{viewer.host || watchSource?.host ? <span className="mono" title={viewer.name || watchSource?.name}>{viewer.host || watchSource?.host}</span> : 'Navegación aislada'}</span>{viewer.message && <small title={viewer.message}>{viewer.message}</small>}<small>{watchSource?.channel || catalog.channels.map((item) => item.name).join(' · ') || 'Canal por determinar'}</small></div>
      </section>
      <Calendar matches={data.matches} pick={choose} compact/>
    </div>{matchId && <ResearchPanel matchId={matchId} catalog={catalog} selected={selectedSource} evidence={file.evidence} pick={pickSource} visit={visit} showEvidence={showEvidence} addChannel={() => setModal({ type: 'channel' })} inspectPage={() => setModal({ type: 'url' })} action={action} busy={busy}/>}</div>
  } else if (page === 'calendar') {
    body = <div className="stack"><div className="toolbar"><span>{data.calendarAt ? `Sincronizado · ${timeLabel(data.calendarAt)}` : 'Temporada 2026 · Calendario oficial incorporado'}</span><External onClick={() => void action('official', 'calendar')}>Campeonato Chileno</External><button className="button" onClick={() => setModal({ type: 'match' })}><Plus size={16}/> Agregar partido</button><button className="button primary" disabled={busy} onClick={() => void action('calendar', null, (count) => `${count} partidos sincronizados.`)}><RefreshCw size={15}/> Sincronizar</button></div><Calendar matches={data.matches} pick={choose} edit={(item) => setModal({ type: 'match', match: item })}/></div>
  } else if (page === 'sources') {
    body = <Sources data={data} match={match} action={action} visit={visit} edit={(source) => setModal({ type: 'source', source })} create={() => setModal({ type: 'source' })} busy={busy}/>
  } else if (page === 'playlists') {
    body = <Playlists data={data} match={match} action={action} busy={busy} create={() => setModal({ type: 'list' })} edit={(id) => setModal({ type: 'list', id })}/>
  } else if (page === 'graph') {
    body = <div className="stack"><div className="toolbar"><span>{matchTitle(match)}</span><label className="field"><span>Superponer otro expediente</span><select value={compareId} onChange={(event) => setCompareId(event.target.value)}><option value="">Solo el partido seleccionado</option>{data.matches.filter((item) => item.id !== matchId && data.investigated.includes(item.id)).map((item) => <option key={item.id} value={item.id}>{item.date} · {matchTitle(item)}</option>)}</select></label></div><Graph key={`${matchId}/${compareId}`} evidence={comparison ? [...file.evidence, ...comparison.evidence] : file.evidence} pick={showEvidence}/></div>
  } else if (page === 'files') {
    body = match ? <div className="dashboard"><div className="stack primary-col"><section className="panel dossier"><div className="panel-title"><h2>{matchTitle(match)}</h2><button className="button" onClick={() => setModal({ type: 'match', match })}>Editar ficha</button></div><div className="dossier-body"><p>{dateLabel(match.date, true)} · {match.time ?? 'Hora por confirmar'} · {match.competition}{match.round ? ` · ${match.round}` : ''}</p><p>{[match.venue, match.broadcaster || 'Emisora por confirmar'].filter(Boolean).join(' · ')}</p><div className="inline-icon"><Mark tone={active ? 'alta' : ''}>{match.status}</Mark><span>{file.sessions.length} sesiones · {observedHosts.length} dominios · {file.playlistLinks.length} versiones M3U</span></div>
    <div className="channel-labels">{catalog.channels.map((item) => <span className="channel-tag" title={item.via} key={item.id}>{item.name}</span>)}<button className="text-button" onClick={() => setModal({ type: 'channel' })}>Vincular canal</button></div>
    {match.calendarRef && <p className="mono truncate" title={match.calendarRef}>{match.calendarRef}</p>}{match.broadcastRef && <p className="mono truncate" title={match.broadcastRef}>{match.broadcastRef}</p>}
    <div className="match-actions"><button className="button primary" disabled={busy} onClick={() => void action('session', { matchId: match.id, close: Boolean(active) }, active ? 'Sesión cerrada.' : 'Sesión iniciada.')}>{active ? 'Cerrar sesión' : 'Iniciar sesión'}</button><button className="button" disabled={busy || data.running} onClick={() => void action('scan', match.id, (count) => `${count} fuentes consultadas.`)}><Radar size={16}/> Analizar fuentes</button><button className="button" onClick={() => go('playlists')}><ListMusic size={16}/> Vincular lista M3U</button></div></div></section>
    <section className="panel"><div className="panel-title"><h2>Observaciones</h2></div><div className="dossier-body"><form className="notes" onSubmit={async (event) => { event.preventDefault(); const form = event.currentTarget; const result = await action('note', { matchId: match.id, value: String(new FormData(form).get('note')) }, 'Observación guardada.'); if (result === null) form.reset() }}><textarea name="note" rows={3} maxLength={8000} placeholder="Añadir una observación al expediente" aria-label="Observación" required/><button className="button" disabled={busy}>Guardar observación</button></form></div></section>
    <section className="panel"><div className="panel-title"><h2>Historial y comparación</h2></div><div className="dossier-body"><label className="field"><span>Comparar dominios y observaciones con</span><select value={compareId} onChange={(event) => setCompareId(event.target.value)}><option value="">Otro expediente</option>{data.matches.filter((item) => item.id !== match.id && data.investigated.includes(item.id)).map((item) => <option key={item.id} value={item.id}>{item.date} · {matchTitle(item)}</option>)}</select></label>{comparison && <div className="compare"><div><b>Dominios compartidos</b><p>{observedHosts.filter((host) => comparison.evidence.some((item) => item.host === host || item.site === host)).join(', ') || 'Ninguno'}</p></div><div><b>Solo en este expediente</b><p>{observedHosts.filter((host) => !comparison.evidence.some((item) => item.host === host || item.site === host)).join(', ') || 'Ninguno'}</p></div><div><b>Observaciones anteriores</b>{comparison.evidence.filter((item) => item.kind === 'nota').slice(0, 12).map((item) => <p key={item.id}>{item.value} <small>· {timeLabel(item.at)}</small></p>)}</div></div>}
    {sourceComparison && <div className="source-comparison">{([['Fuentes compartidas', sourceComparison.shared], ['Solo en este partido', sourceComparison.currentOnly], ['Solo en el partido anterior', sourceComparison.previousOnly]] as const).map(([label, rows]) => <details key={label} open><summary>{label} ({rows.length})</summary>{rows.slice(0, 25).map((item) => <div key={item.key}><span>{item.name}</span><small>{item.host} · {item.state}</small></div>)}</details>)}</div>}
    {file.playlistLinks.map((snapshot) => <p key={snapshot.id}><ListMusic size={15}/> M3U #{snapshot.id} · {timeLabel(snapshot.at)} · {snapshot.relevant} referencias</p>)}
    {file.sessions.map((item) => <p key={item.id}><Clock3 size={15}/> Sesión #{item.id} · {timeLabel(item.startedAt)} · {item.endedAt ? `Cierre ${timeLabel(item.endedAt)}` : 'Abierta'}</p>)}
    </div></section></div>{inspector}</div> : <Empty title="Selecciona un encuentro en el calendario"/>
  } else {
    body = <section className="panel settings"><div className="panel-title"><div className="inline-icon"><Radar size={19}/><h2>Seguimiento de días de partido</h2></div><Mark tone={data.config.enabled ? 'alta' : ''}>{data.config.enabled ? 'Activo' : 'En pausa'}</Mark></div><Form busy={busy} label="Guardar seguimiento" onSubmit={(values) => void action('config', { enabled: values.has('enabled'), interval: Number(values.get('interval')), hours: Number(values.get('hours')) }, 'Seguimiento actualizado.')}><label className="check"><input name="enabled" type="checkbox" defaultChecked={data.config.enabled}/> Consultar fuentes seleccionadas mientras la aplicación esté abierta</label><div className="form-grid"><Field label="Intervalo de consultas (minutos)"><input name="interval" type="number" min={15} max={180} defaultValue={data.config.interval} required/></Field><Field label="Horas de anticipación al partido"><input name="hours" type="number" min={1} max={24} defaultValue={data.config.hours} required/></Field></div><p className="muted">Hasta ocho dominios por ronda. Próxima consulta {data.nextScanAt ? timeLabel(data.nextScanAt) : 'sin programar'}.</p></Form></section>
  }

  return <div className="shell"><aside className="sidebar"><div className="brand"><span className="logo"><AudioLines size={23}/></span><div><strong>{appName}</strong><small>Observatorio privado</small></div></div><nav aria-label="Módulos">{navigation.map(([id, label, Icon]) => <button key={id} onClick={() => go(id)} className={id === page ? 'active' : ''}><Icon size={18}/>{label}{id === page && <span className="nav-dot"/>}</button>)}</nav><div className="sidebar-status"><span className="db-icon"><Database size={16}/></span><div><strong>Almacenamiento local</strong><small><span className="accent-dot"/> SQLite activo</small></div></div></aside>
    <main className="main"><header className="top"><div><div className="top-meta"><span className="accent-dot"/> Santiago <span className="mono">{time}</span></div><h1>{labels[page]}</h1></div><div className="top-actions">{match && <label className="match-select"><CalendarDays size={16}/><select title={matchTitle(match)} aria-label="Partido operativo" value={match.id} onChange={(event) => choose(event.target.value, page)}>{data.matches.filter((item) => item.isU || item.id === match.id).sort((a, b) => b.date.localeCompare(a.date)).map((item) => <option key={item.id} value={item.id}>{item.date} · {matchTitle(item)}</option>)}</select><ChevronDown size={14}/></label>}
      {page === 'inicio' && <button className="button top-scan" disabled={!match || busy || data.running} onClick={() => match && void action('scan', match.id, (count) => count ? `${count} fuentes consultadas.` : 'Activa el seguimiento de una fuente registrada para incluirla en el análisis.')}><Radar size={17}/>{data.running ? 'Analizando…' : 'Analizar fuentes'}</button>}
      {(page === 'inicio' || page === 'files') && <ExportMenu disabled={busy || !match} onExport={exportFile}/>}</div></header><div className="content">{body}</div></main>
    {toast && <div role={toast.error ? 'alert' : 'status'} className={`toast ${toast.error ? 'danger' : ''}`}>{toast.text}<button aria-label="Cerrar aviso" onClick={() => setToast(null)}><X size={16}/></button></div>}
    {modal?.type === 'url' && matchId && <Modal title="Inspeccionar otra página" onClose={() => setModal(null)}><Form busy={busy} label="Abrir página aislada" onSubmit={async (values) => { const id = await action('inspectUrl', { matchId, url: field(values, 'url') }); if (id) { setModal(null); visit(id, 'inspección') } }}><Field label="URL de la página pública"><input name="url" type="url" placeholder="https://" required autoFocus/></Field></Form></Modal>}
    {modal && modal.type !== 'url' && <Modal title={modal.type === 'evidence' ? 'Detalle de evidencia' : modal.type === 'match' ? (modal.match ? 'Editar partido' : 'Agregar partido') : modal.type === 'source' ? (modal.source ? 'Editar fuente' : 'Registrar fuente') : modal.type === 'channel' ? 'Vincular canal de referencia' : (modal.id ? 'Editar lista M3U' : 'Agregar lista M3U')} onClose={() => setModal(null)}>
      {modal.type === 'evidence' ? <EvidenceDetail item={modal.entry}/> : modal.type === 'match' ? <MatchForm input={modal.match} busy={busy} save={async (input) => { const id = await action('saveMatch', input, 'Ficha guardada.'); if (id) { setModal(null); choose(id, 'files') } }}/> : modal.type === 'source' ? <SourceForm input={modal.source} channels={catalog.availableChannels} match={match} busy={busy} save={async (input) => { if (await action('saveSource', input, 'Fuente guardada.')) setModal(null) }}/> : modal.type === 'channel' && matchId ? <Form busy={busy} onSubmit={async (values) => { if (await action('addChannel', { matchId, channelId: field(values, 'channelId') || undefined, name: field(values, 'name'), via: field(values, 'via') }, 'Canal vinculado al partido.')) setModal(null) }}><Field label="Canal del catálogo"><select name="channelId"><option value="">Crear o indicar canal nuevo</option>{catalog.availableChannels.map((item) => <option key={item.id} value={item.id}>{item.name}{item.region ? ` · ${item.region}` : ''}</option>)}</select></Field><Field label="Nombre del canal nuevo"><input name="name" maxLength={100}/></Field><Field label="Referencia pública (opcional)"><input type="url" name="via"/></Field></Form> : <ListForm list={data.lists.find((item) => item.id === (modal.type === 'list' ? modal.id : ''))} busy={busy} save={async (input) => { if (await action('saveList', input, 'Lista guardada.')) setModal(null) }}/>}
    </Modal>}
  </div>
}

const field = (values: FormData, key: string) => String(values.get(key) ?? '').trim()

function MatchForm({ input, busy, save }: { input?: Match; busy: boolean; save: (input: Commands['saveMatch'][0]) => void }) {
  return <Form busy={busy} onSubmit={(values) => save({ id: input?.id ?? '', home: field(values, 'home'), away: field(values, 'away'), date: field(values, 'date'), time: field(values, 'time') || null, competition: field(values, 'competition'), venue: field(values, 'venue'), broadcaster: field(values, 'broadcaster'), broadcastRef: field(values, 'broadcastRef'), status: field(values, 'status') as ResearchStatus })}>
    <div className="form-grid"><Field label="Equipo local"><input name="home" defaultValue={input?.home} required/></Field><Field label="Equipo visitante"><input name="away" defaultValue={input?.away} required/></Field><Field label="Fecha"><input type="date" name="date" defaultValue={input?.date} required/></Field><Field label="Hora de Santiago"><input type="time" name="time" defaultValue={input?.time ?? ''}/></Field><Field label="Competición"><input name="competition" defaultValue={input?.competition ?? 'Liga de Primera'} required/></Field><Field label="Estadio"><input name="venue" defaultValue={input?.venue}/></Field><Field label="Emisora"><input name="broadcaster" defaultValue={input?.broadcaster}/></Field><Field label="Estado"><select name="status" defaultValue={input?.status ?? 'pendiente'}><option>pendiente</option><option>en curso</option><option>cerrada</option></select></Field></div><Field label="Referencia pública de la emisora"><input name="broadcastRef" type="url" defaultValue={input?.broadcastRef}/></Field></Form>
}

function SourceForm({ input, match, channels, busy, save }: { input?: Source; match?: Match; channels: Channel[]; busy: boolean; save: (input: Commands['saveSource'][0]) => void }) {
  const [kind, setKind] = useState<SourceKind>(input?.kind ?? 'referencia')
  return <Form busy={busy} onSubmit={(values) => save({ id: input?.id ?? '', name: field(values, 'name'), url: field(values, 'url'), kind, permission: input?.permission ?? '', matchId: (values.has('match') || kind === 'integrada') ? match?.id ?? null : null, monitor: Number(values.has('monitor')), channelId: field(values, 'channelId') || null })}>
    <Field label="Nombre"><input name="name" defaultValue={input?.name} required/></Field><Field label="Tipo"><select value={kind} onChange={(event) => setKind(event.target.value as SourceKind)}><option value="referencia">Referencia pública</option><option value="candidato">Candidato de investigación</option><option value="integrada" disabled={!match}>Reproducción integrada con permiso</option></select></Field>
    <Field label="Canal de referencia (opcional)"><select name="channelId" defaultValue={input?.channelId ?? ''}><option value="">Sin canal asignado</option>{channels.map((channel) => <option key={channel.id} value={channel.id}>{channel.name}{channel.region ? ` · ${channel.region}` : ''}</option>)}</select></Field>
    <Field label="URL HTTPS pública"><input name="url" type="url" defaultValue={input?.url} required={kind !== 'candidato'} placeholder="https://"/></Field><label className="check"><input name="match" type="checkbox" disabled={!match || kind === 'integrada'} defaultChecked={Boolean(input?.matchId)}/> Vincular únicamente al partido seleccionado</label><label className="check"><input name="monitor" type="checkbox" defaultChecked={Boolean(input?.monitor)}/> Incluir en el análisis de fuentes</label>
  </Form>
}

function ListForm({ list, busy, save }: { list?: { id: string; name: string; url: string }; busy: boolean; save: (input: Commands['saveList'][0]) => void }) {
  return <Form busy={busy} onSubmit={(values) => save({ id: list?.id ?? '', name: field(values, 'name'), url: field(values, 'url') })}><Field label="Nombre del catálogo"><input name="name" defaultValue={list?.name} required/></Field><Field label="URL HTTPS del catálogo M3U (opcional)"><input name="url" type="url" defaultValue={list?.url} placeholder="Para importar desde un archivo, deja la URL en blanco"/></Field></Form>
}

createRoot(document.getElementById('root')!).render(<App/>)
