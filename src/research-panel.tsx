import { useEffect, useState } from 'react'
import { ArrowUpRight, FilePlus2, Globe2, Network, Play, Radar, RefreshCw, Search } from 'lucide-react'
import type { CatalogSource, Evidence, MatchCatalog } from './model'
import type { Action, Visit } from './pages'
import { Empty, Mark, timeLabel } from './ui'

const tone = (item: CatalogSource) => item.state === 'reproducible' || item.state === 'reproducible y autorizada' ? 'alta' : item.state === 'inaccesible' ? 'error' : item.state === 'restringida' ? 'media' : ''

export function ScopeState({ item }: { item: CatalogSource }) { return <Mark tone={tone(item)}>{item.state}</Mark> }

export function ResearchPanel({ matchId, catalog, selected, evidence, pick, visit, showEvidence, addChannel, inspectPage, action, busy }: {
  matchId: string; catalog: MatchCatalog; selected?: CatalogSource; evidence: Evidence[]; pick: (key: string) => void; visit: Visit;
  showEvidence: (item: Evidence) => void; addChannel: () => void; inspectPage: () => void; action: Action; busy: boolean
}) {
  const [tab, setTab] = useState<'sources' | 'selected' | 'evidence'>('sources')
  const [filter, setFilter] = useState('all')
  const [text, setText] = useState('')
  useEffect(() => { if (selected) setTab('selected') }, [selected?.key])
  useEffect(() => { setTab('sources'); setText(''); setFilter('all') }, [matchId])
  const visible = catalog.sources.filter((item) => (filter === 'all' || (filter === 'históricas' ? item.state === 'histórica' : item.kind === filter)) &&
    `${item.name} ${item.host} ${item.channel}`.toLowerCase().includes(text.toLowerCase()))
  const related = selected && evidence.filter((item) => (selected.sourceId && item.sourceId === selected.sourceId) ||
    (selected.host && [item.host, item.site].includes(selected.host)) || (selected.evidenceId && selected.evidenceId === item.id))
  const records = (items: Evidence[]) => items.length ? items.slice(0, 60).map((item) => <button className="record" key={item.id} onClick={() => showEvidence(item)}>
    <span className="record-dot"/><span><strong>{item.value}</strong><small>{item.host || item.kind} · {timeLabel(item.at)}</small></span><ArrowUpRight size={14}/></button>) : <Empty title="Sin observaciones guardadas"/>

  return <aside className="panel inspector research-panel">
    <div className="panel-title"><div className="inline-icon"><Radar size={18}/><h2>Fuentes del partido</h2></div><span className="count">{catalog.sources.length}</span></div>
    <div className="research-channels">
      <div className="spread"><strong>Canales de referencia</strong><button className="text-button" onClick={addChannel}>Vincular canal</button></div>
      <div className="channel-labels">{catalog.channels.length ? catalog.channels.map((channel) => <span className="channel-tag" title={channel.via} key={channel.id}>{channel.name}{channel.region ? ` · ${channel.region}` : ''}</span>) : <small>Canal por determinar</small>}</div>
    </div>
    <div className="tabs"><button className={tab === 'sources' ? 'current' : ''} onClick={() => setTab('sources')}>Fuentes</button><button disabled={!selected} className={tab === 'selected' ? 'current' : ''} onClick={() => setTab('selected')}>Inspección</button><button className={tab === 'evidence' ? 'current' : ''} onClick={() => setTab('evidence')}>Historial</button></div>
    {tab === 'sources' && <div className="inspector-body"><div className="research-filters"><select aria-label="Tipo de referencia" value={filter} onChange={(event) => setFilter(event.target.value)}><option value="all">Todas las fuentes</option><option value="fuente">Registradas</option><option value="M3U">Catálogos M3U</option><option value="iframe">Iframes</option><option value="históricas">Históricas</option></select><label className="search"><Search size={14}/><input value={text} onChange={(event) => setText(event.target.value)} placeholder="Filtrar fuente o dominio" aria-label="Filtrar fuentes del partido"/></label></div>
    {visible.length ? visible.map((item) => <div className={`catalog-row ${selected?.key === item.key ? 'picked' : ''}`} key={item.key}><div><strong title={item.name}>{item.name}</strong><small className="mono">{item.host || 'Sin dominio'} · {item.resource}</small><ScopeState item={item}/><small>{item.checkedAt ? `Comprobada · ${timeLabel(item.checkedAt)}` : item.observedAt ? `Registrada · ${timeLabel(item.observedAt)} · sin comprobar` : 'Sin comprobación'}</small></div>
      <button className="text-button" aria-label={`Inspeccionar ${item.name}`} onClick={() => { pick(item.key); setTab('selected') }}>Inspeccionar</button></div>) : <Empty title="Sin fuentes con ese filtro" detail="Actualiza IPTV-org o registra una URL pública en el visor."/>}</div>}
    {tab === 'selected' && selected && <div className="inspector-body"><div className="research-detail"><ScopeState item={selected}/><h3>{selected.name}</h3><p>{selected.reason}</p><dl><dt>Dominio</dt><dd className="mono">{selected.host}</dd><dt>Recurso</dt><dd>{selected.kind} · {selected.resource}</dd>{selected.channel && <><dt>Canal</dt><dd>{selected.channel}</dd></>}{selected.group && <><dt>Grupo M3U</dt><dd>{selected.group}</dd></>}{selected.reference && <><dt>Referencia</dt><dd className="mono">{selected.reference}</dd></>}<dt>Comprobación</dt><dd>{selected.checkedAt ? timeLabel(selected.checkedAt) : 'Pendiente'}</dd>{selected.observedAt && <><dt>Observación</dt><dd>{timeLabel(selected.observedAt)}</dd></>}</dl>
    <div className="research-actions">
      {selected.sourceId && <><button className="button" disabled={busy} onClick={() => selected.sourceId && visit(selected.sourceId, 'inspección')}><Globe2 size={14}/> Página aislada</button><button className="button" disabled={busy} onClick={() => selected.sourceId && void action('probe', { matchId, sourceId: selected.sourceId }, 'Comprobación guardada.')}><RefreshCw size={14}/> HTTP</button></>}
      {selected.host && <button className="button" disabled={busy} onClick={() => void action('infra', { matchId, host: selected.host }, 'Consulta de infraestructura guardada.')}><Network size={14}/> DNS / TLS / ASN</button>}
      {selected.snapshotId !== undefined && <button className="button" disabled={busy} onClick={() => selected.snapshotId !== undefined && void action('dnsList', { snapshotId: selected.snapshotId, host: selected.host }, 'Comprobación DNS guardada para la versión M3U.')}><Globe2 size={14}/> DNS de la entrada</button>}
      <button className="button" disabled={busy} onClick={() => void action('captureCatalog', { matchId, key: selected.key }, 'Referencia guardada en el expediente.')}><FilePlus2 size={14}/> Guardar</button>
      {selected.playable && selected.sourceId && <button className="button primary" disabled={busy} onClick={() => selected.sourceId && visit(selected.sourceId, 'reproducción')}><Play size={14}/> Reproducir</button>}
    </div></div><div className="research-records"><strong>Observaciones de esta fuente</strong>{records(related ?? [])}</div></div>}
    {tab === 'evidence' && <div className="inspector-body">{records(evidence)}</div>}
    <div className="inspector-foot research-footer"><button className="button" disabled={busy} onClick={inspectPage}><Radar size={14}/> Inspeccionar otra página</button><button className="button" disabled={busy} onClick={() => void action('updateList', 'iptv-org-cl', (result) => `IPTV-org · ${result.count} entradas · ${result.relevant} coincidencias TNT/CDF.`)}><RefreshCw size={14}/> Actualizar IPTV-org</button></div>
  </aside>
}
