import { useState } from 'react'
import { GitFork } from 'lucide-react'
import type { Evidence, Role } from './model'
import { Empty, EvidenceDetail, Mark } from './ui'

const columns: Role[] = ['portal', 'reproductor', 'recursos', 'infraestructura']
const labels = ['Portales', 'Iframes y reproductores', 'Dominios de recursos', 'Red anunciada']

export function Graph({ evidence, pick }: { evidence: Evidence[]; pick: (evidence: Evidence) => void }) {
  const [hypotheses, toggle] = useState(true)
  const [node, select] = useState<string | null>(null)
  const [selected, setSelected] = useState<number | null>(null)
  const nodes = new Map<string, { name: string; column: number; index: number }>()
  const edges = new Map<string, Evidence[]>()
  const stack = [0, 0, 0, 0]
  for (const entry of evidence) {
    if (!entry.role || !entry.viaRole || !entry.site || !entry.host || (!hypotheses && entry.confidence !== 'alta')) continue
    const a = `${entry.viaRole}/${entry.site}`
    const b = `${entry.role}/${entry.host}`
    if (a === b) continue
    for (const [key, role, name] of [[a, entry.viaRole, entry.site], [b, entry.role, entry.host]] as const) {
      const column = columns.indexOf(role)
      if (!nodes.has(key)) nodes.set(key, { name, column, index: stack[column]++ })
    }
    const list = edges.get(`${a}|${b}`) ?? []
    list.push(entry); edges.set(`${a}|${b}`, list)
  }
  const active = [...edges].filter(([key]) => !node || key.split('|').includes(node)).flatMap(([, items]) => items)
  const viewed = active.find((item) => item.id === selected)
  const height = Math.max(...stack, 3) * 52 + 36
  return <section className="panel"><div className="panel-title"><div className="inline-icon"><GitFork size={19}/><h2>Relaciones observadas</h2></div><label className="check"><input type="checkbox" checked={hypotheses} onChange={(event) => toggle(event.target.checked)}/> Incluir hipótesis</label></div>
    {!nodes.size ? <Empty title="Aún no hay relaciones para mostrar" detail="Inspecciona una página pública o consulta un dominio del expediente."/> : <><div className="graph-scroll"><div className="graph" style={{ height }}>
      {labels.map((label, col) => <b style={{ left: 18 + col * 220 }} key={label}>{label}</b>)}
      <svg viewBox={`0 0 885 ${height}`} width="885" height={height} aria-hidden="true">{[...edges].map(([key, items]) => {
        const [a, b] = key.split('|')
        const left = nodes.get(a)!, right = nodes.get(b)!
        const x = left.column * 220 + 197, y = left.index * 52 + 59
        const tx = right.column * 220 + 18, ty = right.index * 52 + 59
        const same = left.column === right.column
        const end = same ? x : tx
        const center = same ? x + 28 : (x + tx) / 2
        const solid = items.some((item) => item.confidence === 'alta')
        return <path key={key} d={`M${x} ${y} C${center} ${y} ${center} ${ty} ${end} ${ty}`} fill="none" stroke={solid ? '#5ce4d5' : '#687990'} strokeWidth={node && key.split('|').includes(node) ? 2.5 : 1.3} strokeDasharray={solid ? undefined : '5 4'} opacity={!node || key.split('|').includes(node) ? .8 : .18}/>
      })}</svg>
      {[...nodes].map(([key, item]) => <button className={`graph-node ${node === key ? 'selected' : ''}`} title={item.name} key={key} style={{ left: 18 + item.column * 220, top: 42 + item.index * 52 }} onClick={() => { select(node === key ? null : key); setSelected(null) }}>{item.name}</button>)}
    </div></div><div className="graph-legend"><Mark tone="alta">Vínculo observado</Mark><Mark>Hipótesis o atribución parcial</Mark><button className="text-button" onClick={() => { select(null); setSelected(null) }}>Ver todas las conexiones</button></div>
    <div className="graph-evidence">{active.slice(0, 60).map((entry) => <button key={entry.id} className={viewed?.id === entry.id ? 'selected' : ''} onClick={() => { setSelected(entry.id); pick(entry) }}><span>{entry.site} → {entry.host}</span><small>{entry.kind} · evidencia {entry.id}</small></button>)}</div>{viewed && <EvidenceDetail item={viewed}/>}</>}
  </section>
}
