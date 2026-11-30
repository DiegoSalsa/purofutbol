import { useEffect, useMemo, useState } from 'react'
import { ArrowDownToLine, ArrowRight, ArrowUpRight, Clock3, FileText, Globe2, ListMusic, Network, Pencil, Play, Plus, Radar, RefreshCw, Search } from 'lucide-react'
import type { Commands, EntryView, Match, PlaylistDiff, Source, Workspace } from './model'
import { dateLabel, Empty, External, Field, Form, hostOf, Mark, matchTitle, Modal, timeLabel } from './ui'

export type Action = <K extends keyof Commands>(command: K, input: Commands[K][0], success?: string | ((result: Commands[K][1]) => string)) => Promise<Commands[K][1] | undefined>
export type Visit = (id: string, mode: 'inspección' | 'reproducción') => void
export const invoke = window.scope.invoke

export function Calendar({ matches, pick, edit, compact = false }: { matches: Match[]; pick: (id: string) => void; edit?: (match: Match) => void; compact?: boolean }) {
  const [filter, setFilter] = useState(compact ? 'próximos' : 'la-u')
  const [query, setQuery] = useState('')
  const [page, setPage] = useState(0)
  const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Santiago' })
  const normalize = (value: string) => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
  const shown = useMemo(() => matches.filter((match) => (filter !== 'la-u' || match.isU) && (filter !== 'próximos' || match.date >= today) &&
    (filter !== 'expedientes' || match.status !== 'pendiente') && normalize(`${matchTitle(match)} ${match.round} ${match.competition}`).includes(normalize(query)))
    .sort((a, b) => Number(a.date < today) - Number(b.date < today) || (a.date < today ? b.date.localeCompare(a.date) : a.date.localeCompare(b.date)) || (a.time ?? '99').localeCompare(b.time ?? '99')), [filter, matches, query, today])
  const size = compact ? 5 : 12
  const activePage = Math.min(page, Math.max(0, Math.ceil(shown.length / size) - 1))
  return <section className="panel"><div className="panel-title"><div className="inline-icon"><Clock3 size={18}/><h2>{compact ? 'Agenda de la liga' : 'Partidos'}</h2></div><span className="count">{shown.length}</span></div>
    <div className="table-tools"><select aria-label="Filtrar partidos" value={filter} onChange={(event) => { setFilter(event.target.value); setPage(0) }}><option value="la-u">Universidad de Chile</option><option value="próximos">Próximos</option><option value="expedientes">Con investigación</option><option value="todos">Todos los encuentros</option></select><label className="search"><Search size={15}/><input placeholder="Buscar equipo o fecha" value={query} onChange={(event) => { setQuery(event.target.value); setPage(0) }}/></label></div>
    {shown.length ? <><div className="table-scroll"><table><thead><tr><th>Partido</th><th>Fecha y hora</th><th>Investigación</th><th aria-label="Acciones"/></tr></thead><tbody>{shown.slice(activePage * size, (activePage + 1) * size).map((match) => <tr key={match.id}><td><button className="cell-title" onClick={() => pick(match.id)}>{match.home} <em>vs.</em> {match.away}</button><small>{match.round || match.competition}</small></td><td>{dateLabel(match.date)} <span className="muted">·</span> {match.time || 'Por confirmar'}</td><td><Mark tone={match.status === 'en curso' ? 'alta' : ''}>{match.status}</Mark></td><td className="row-actions">{edit && <button title="Editar partido" onClick={() => edit(match)}><Pencil size={14}/></button>}<button aria-label={`Abrir ${matchTitle(match)}`} onClick={() => pick(match.id)}><ArrowRight size={16}/></button></td></tr>)}</tbody></table></div>
    {shown.length > size && <div className="pagination"><button className="button" disabled={!activePage} onClick={() => setPage(activePage - 1)}>Anterior</button><small>{activePage + 1} de {Math.ceil(shown.length / size)}</small><button className="button" disabled={(activePage + 1) * size >= shown.length} onClick={() => setPage(activePage + 1)}>Siguiente</button></div>}</> : <Empty title="No hay partidos con ese filtro"/>}
  </section>
}

export function Sources({ data, match, action, visit, edit, create, busy }: { data: Workspace; match?: Match; action: Action; visit: Visit; edit: (source: Source) => void; create: () => void; busy: boolean }) {
  const [filter, setFilter] = useState('todas')
  const [query, setQuery] = useState('')
  const sources = data.sources.filter((source) => source.kind !== 'oficial' && (!source.matchId || source.matchId === match?.id) && (filter === 'todas' || filter === source.kind) && `${source.name} ${source.url}`.toLowerCase().includes(query.toLowerCase()))
  return <section className="panel"><div className="panel-title"><div className="inline-icon"><Globe2 size={18}/><h2>Directorio</h2></div><button className="button primary" onClick={create}><Plus size={16}/> Registrar fuente</button></div><div className="table-tools"><select aria-label="Tipo de fuente" value={filter} onChange={(event) => setFilter(event.target.value)}><option value="todas">Todos los tipos</option><option value="integrada">Reproducción autorizada</option><option value="referencia">Referencia pública</option><option value="candidato">Candidato</option><option value="demo">Prueba de reproducción</option></select><label className="search"><Search size={15}/><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Buscar fuente o dominio"/></label></div>
      {sources.length ? <div className="table-scroll"><table><thead><tr><th>Fuente y dominio</th><th>Disponibilidad</th><th>Autorización</th><th>Acciones</th></tr></thead><tbody>{sources.map((source) => <tr key={source.id}><td><strong>{source.name}</strong><small className="mono">{source.url ? hostOf(source.url) : 'Sin URL registrada'}</small></td><td><Mark tone={source.reproducible === 1 || source.availability === 'responde' ? 'alta' : ''}>{source.reproducible === 1 ? 'reproducible' : source.availability}</Mark>{source.checkedAt && <small title={source.detail}>{timeLabel(source.checkedAt)} · {source.detail}</small>}</td><td>{source.kind === 'candidato' || source.kind === 'referencia' ? 'Sin acreditar' : source.kind === 'oficial' ? 'Proveedor externo' : source.kind === 'demo' ? 'Demostración pública' : source.permission ? 'Permiso documentado' : 'Permiso pendiente'}{source.monitor === 1 && <small>Seguimiento activado</small>}</td><td className="row-actions">
      {source.url && match && <><button title="Comprobar página" disabled={busy} onClick={() => void action('probe', { matchId: match.id, sourceId: source.id })}><RefreshCw size={15}/></button>{source.kind !== 'demo' && <button title="Inspeccionar página" onClick={() => visit(source.id, 'inspección')}><Radar size={16}/></button>}
      {(source.kind === 'demo' || source.reproducible === 1 || (source.kind === 'integrada' && source.availability === 'responde' && Boolean(source.permission))) && <button title="Reproducir" onClick={() => visit(source.id, 'reproducción')}><Play size={15}/></button>}{source.kind === 'oficial' && <button title="Abrir proveedor" onClick={() => void action('external', { matchId: match.id, sourceId: source.id })}><ArrowUpRight size={16}/></button>}</>}
      {source.kind !== 'oficial' && source.kind !== 'demo' && <button title="Editar fuente" onClick={() => edit(source)}><Pencil size={15}/></button>}
    </td></tr>)}</tbody></table></div> : <Empty title="No hay fuentes con ese filtro"/>}
  </section>
}

export function Playlists({ data, match, action, busy, create, edit }: { data: Workspace; match?: Match; action: Action; busy: boolean; create: () => void; edit: (id: string) => void }) {
  const [listId, setListId] = useState('iptv-org-cl')
  const [activeId, setActiveId] = useState<number | null>(null)
  const [baseId, setBaseId] = useState<number | null>(null)
  const [entries, setEntries] = useState<EntryView[]>([])
  const [diff, setDiff] = useState<PlaylistDiff | null>(null)
  const [status, setStatus] = useState('')
  const [filter, setFilter] = useState('TNT')
  const [classification, setClassification] = useState('todas')
  const [review, setReview] = useState<EntryView | null>(null)
  const [query, setQuery] = useState('')
  const [page, setPage] = useState(0)
  const list = data.lists.find((item) => item.id === listId)
  const snapshots = data.snapshots.filter((item) => item.listId === listId)
  const selected = snapshots.find((item) => item.id === activeId) ?? snapshots[0]
  const baseline = snapshots.find((item) => item.id === baseId) ?? snapshots.find((item) => item.id !== selected?.id)
  useEffect(() => {
    let live = true
    if (selected) void invoke('entries', selected.id).then((rows) => { if (live) { setEntries(rows); setStatus('') } }, () => { if (live) setStatus('No se pudieron leer las entradas.') })
    else setEntries([])
    return () => { live = false }
  }, [selected, data])
  const filtered = entries.filter((row) => (filter === 'todos' || (filter === 'TNT' ? row.relevance !== 'otro' : row.relevance === 'Chile')) &&
    (classification === 'todas' || row.availability === classification || row.permission === classification) && `${row.name} ${row.channel} ${row.host}`.toLowerCase().includes(query.toLowerCase()))
  const actualPage = Math.min(page, Math.max(0, Math.ceil(filtered.length / 18) - 1))
  const update = async (mode: 'updateList' | 'importList') => {
    const result = mode === 'updateList' ? await action(mode, listId, (item) => `Versión ${item.id} registrada.`) : await action(mode, { listId }, (item) => item ? `Versión ${item.id} importada.` : '')
    if (result) { setActiveId(result.id); setDiff(null) }
  }
  return <div className="stack"><section className="panel"><div className="panel-title"><div className="inline-icon"><ListMusic size={18}/><h2>Catálogos públicos</h2></div><button className="button primary" onClick={create}><Plus size={16}/> Agregar lista</button></div>
    <div className="list-setup"><label className="field"><span>Lista</span><select value={listId} onChange={(event) => { setListId(event.target.value); setActiveId(null); setBaseId(null); setDiff(null); setPage(0) }}>{data.lists.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
      {list?.url && <button className="button" disabled={busy} onClick={() => void update('updateList')}><RefreshCw size={15}/> Actualizar desde Internet</button>}
      {listId !== 'iptv-org-cl' && <><button className="button" disabled={busy} onClick={() => void update('importList')}><ArrowDownToLine size={15}/> Importar archivo</button><button className="button" onClick={() => edit(listId)}><Pencil size={15}/> Editar</button></>}
      {listId === 'iptv-org-cl' && <External onClick={() => void action('official', 'iptv')}>Ver cl.m3u en GitHub</External>}
    </div><p className="section-note">Los nombres y dominios proceden del catálogo. El estado DNS solo describe el dominio. La disponibilidad de las señales y el permiso de reproducción requieren evidencia independiente.</p></section>
    {selected ? <section className="panel"><div className="panel-title"><div className="inline-icon"><FileText size={18}/><h2>Versiones y entradas</h2></div><span className="count">{selected.relevant} coincidencias TNT/CDF</span></div>
      <div className="list-setup"><label className="field"><span>Versión observada</span><select value={selected.id} onChange={(event) => { setActiveId(Number(event.target.value)); setDiff(null); setPage(0) }}>{snapshots.map((item) => <option key={item.id} value={item.id}>#{item.id} · {timeLabel(item.at)} · {item.count} entradas</option>)}</select></label>
      {baseline && <label className="field"><span>Comparar con</span><select value={baseline.id} onChange={(event) => { setBaseId(Number(event.target.value)); setDiff(null) }}>{snapshots.filter((item) => item.id !== selected.id).map((item) => <option key={item.id} value={item.id}>#{item.id} · {timeLabel(item.at)}</option>)}</select></label>}
      {baseline && <button className="button" disabled={busy} onClick={async () => { const result = await action('diff', { from: baseline.id, to: selected.id }); if (result) setDiff(result) }}>Comparar versiones</button>}
      {match && <button className="button" disabled={busy} title={matchTitle(match)} onClick={() => void action('linkList', { matchId: match.id, snapshotId: selected.id }, (count) => count ? `${count} referencias añadidas al expediente.` : 'La versión ya está en el expediente o carece de coincidencias.')}>Vincular al partido</button>}</div>
      {diff && <div className="diff"><strong>{diff.added.length} altas · {diff.removed.length} bajas · {diff.updated.length} cambios</strong><ol>{diff.added.slice(0, 30).map((item, i) => <li key={`a${i}`}>Añadida · {item.name} · {item.host}</li>)}{diff.removed.slice(0, 30).map((item, i) => <li key={`r${i}`}>Eliminada · {item.name} · {item.host}</li>)}{diff.updated.slice(0, 30).map(({before, after}, i) => <li key={`u${i}`}>Actualizada · {after.name} · {after.host} · {before.availability !== after.availability ? `${before.availability} → ${after.availability}` : before.permission !== after.permission ? `${before.permission} → ${after.permission}` : 'Cambió la referencia o su descripción'}</li>)}</ol></div>}
      <div className="table-tools"><select aria-label="Ámbito del canal" value={filter} onChange={(event) => { setFilter(event.target.value); setPage(0) }}><option value="TNT">Coincidencias TNT/CDF</option><option value="Chile">TNT Chile</option><option value="todos">Todas las entradas</option></select><label className="search"><Search size={15}/><input placeholder="Filtrar canal o dominio" value={query} onChange={(event) => { setQuery(event.target.value); setPage(0) }}/></label></div>
      <div className="table-tools"><select aria-label="Estado de las entradas" value={classification} onChange={(event) => { setClassification(event.target.value); setPage(0) }}><option value="todas">Cualquier estado</option><option>sin comprobar</option><option>disponibilidad corroborada</option><option>no disponible según referencia</option><option>sin autorización acreditada</option><option>autorización acreditada</option><option>solo proveedor oficial</option></select></div>
      {filtered.length ? <div className="table-scroll"><table><thead><tr><th>Canal publicado</th><th>Dominio o IP</th><th>Disponibilidad</th><th>Autorización</th><th>Acciones</th></tr></thead><tbody>{filtered.slice(actualPage * 18, (actualPage + 1) * 18).map((entry) => <tr key={entry.id}><td><strong>{entry.name}</strong><small className="mono">{entry.channel || 'sin tvg-id'} · {entry.relevance !== 'otro' ? entry.relevance : 'otro canal'}</small>{entry.group && <small>{entry.group}</small>}</td><td className="mono">{entry.host}<small>{entry.protocol} · {entry.format}</small></td><td>{entry.availability}<small title={timeLabel(entry.hostChecked)}>{entry.hostStatus ?? 'DNS sin comprobar'}</small>{entry.hint && <small>{entry.hint}</small>}</td><td>{entry.permission}{entry.reviewedAt && <small title={entry.reviewUrl ?? ''}>Revisión manual · {timeLabel(entry.reviewedAt)}</small>}</td><td className="row-actions"><button title="Consultar solo DNS" disabled={busy} onClick={() => void action('dnsList', { snapshotId: selected.id, host: entry.host })}><Network size={15}/></button>{match && <button title="Añadir esta señal al partido" disabled={busy} onClick={() => void action('attachM3U', { matchId: match.id, snapshotId: selected.id, entryId: entry.id }, 'Señal añadida al partido.')}><Plus size={15}/></button>}<button title="Documentar disponibilidad y autorización" onClick={() => setReview(entry)}><Pencil size={15}/></button></td></tr>)}</tbody></table></div> : <Empty title={status || 'No hay entradas con ese filtro'}/>}
      {filtered.length > 18 && <div className="pagination"><button className="button" disabled={!actualPage} onClick={() => setPage(actualPage - 1)}>Anterior</button><small>{actualPage + 1} de {Math.ceil(filtered.length / 18)}</small><button className="button" disabled={(actualPage + 1) * 18 >= filtered.length} onClick={() => setPage(actualPage + 1)}>Siguiente</button></div>}
    </section> : <section className="panel"><Empty title="Todavía no hay versiones" detail={list?.url ? 'Actualiza la lista para registrar la primera captura.' : 'Importa un archivo M3U para registrar la primera captura.'}/></section>}
    {review && selected && <Modal title={`Revisar ${review.name}`} onClose={() => setReview(null)}><Form busy={busy} label="Guardar revisión" onSubmit={async (values) => {
      const result = await action('reviewList', { snapshotId: selected.id, entryId: review.id, permission: values.get('permission') as EntryView['permission'], availability: values.get('availability') as EntryView['availability'], url: String(values.get('url') ?? '') }, 'Revisión documental guardada.')
      if (result === null) { setReview(null); setDiff(null) }
    }}><Field label="Disponibilidad de la señal"><select name="availability" defaultValue={review.availability}><option>sin comprobar</option><option>disponibilidad corroborada</option><option>no disponible según referencia</option></select></Field><Field label="Autorización"><select name="permission" defaultValue={review.permission}><option>sin autorización acreditada</option><option>autorización acreditada</option><option>solo proveedor oficial</option></select></Field><Field label="Referencia pública de la revisión"><input type="url" name="url" defaultValue={review.reviewUrl ?? ''} placeholder="https://" required/></Field></Form></Modal>}
  </div>
}
