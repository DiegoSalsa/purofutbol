import type { FormEvent, ReactNode } from 'react'
import { ArrowDownToLine, ArrowUpRight, Circle, Radio, X } from 'lucide-react'
import type { Evidence, Match } from './model'

export const dateLabel = (value: string, long = false) => new Intl.DateTimeFormat('es-CL', { day: 'numeric', month: long ? 'long' : 'short', weekday: long ? 'long' : undefined, timeZone: 'UTC' }).format(new Date(`${value}T12:00:00Z`))
export const timeLabel = (value: string | null) => value ? new Intl.DateTimeFormat('es-CL', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'America/Santiago' }).format(new Date(value)) : '—'
export const matchTitle = (match?: Match) => match ? `${match.home} vs. ${match.away}` : 'Selecciona un partido'
export const hostOf = (url: string) => url ? new URL(url).hostname : '—'

export function Mark({ children, tone = '' }: { children: ReactNode; tone?: string }) { return <span className={`mark ${tone}`}><Circle size={6} fill="currentColor" strokeWidth={0}/>{children}</span> }
export function Empty({ title, detail, children }: { title: string; detail?: string; children?: ReactNode }) {
  return <div className="empty"><span className="empty-icon"><Radio size={22}/></span><strong>{title}</strong>{detail && <p>{detail}</p>}{children}</div>
}
export function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  return <div className="backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose() }}><section className="modal" role="dialog" aria-modal="true" aria-label={title}><div className="panel-title"><h2>{title}</h2><button title="Cerrar" onClick={onClose}><X size={19}/></button></div>{children}</section></div>
}
export function Field({ label, children }: { label: string; children: ReactNode }) { return <label className="field"><span>{label}</span>{children}</label> }
export function Form({ children, onSubmit, busy, label = 'Guardar' }: { children: ReactNode; onSubmit: (data: FormData) => void; busy: boolean; label?: string }) {
  const submit = (event: FormEvent<HTMLFormElement>) => { event.preventDefault(); onSubmit(new FormData(event.currentTarget)) }
  return <form className="form" onSubmit={submit}>{children}<div className="form-actions"><button className="button primary" disabled={busy}>{label}</button></div></form>
}
export function ExportMenu({ disabled, onExport }: { disabled: boolean; onExport: (value: 'json' | 'csv' | 'html' | 'timeline') => void }) {
  return <details className="export"><summary className={`button ${disabled ? 'disabled' : ''}`}><ArrowDownToLine size={15}/> Exportar</summary><div className="export-options">{[['json', 'Resultados técnicos · JSON'], ['csv', 'Dominios · CSV'], ['html', 'Informe · HTML'], ['timeline', 'Cronología · CSV']].map(([value, label]) => <button key={value} disabled={disabled} onClick={(event) => { const menu = event.currentTarget.closest('details'); if (menu) menu.open = false; onExport(value as 'json' | 'csv' | 'html' | 'timeline') }}>{label}</button>)}</div></details>
}
export function EvidenceDetail({ item }: { item: Evidence }) {
  const pairs = Object.entries(item.meta).filter(([, value]) => value != null)
  return <div className="evidence-detail"><div className="spread gap-3"><Mark tone={item.confidence}>{`Confianza ${item.confidence}`}</Mark><time>{timeLabel(item.at)}</time></div><h3>{item.value}</h3><dl><dt>Tipo</dt><dd>{item.kind}</dd>{item.host && <><dt>Dominio o red</dt><dd>{item.host}</dd></>}<dt>Procedencia</dt><dd>{item.via}</dd>{item.site && <><dt>Observado desde</dt><dd>{item.site}</dd></>}<dt>Registro</dt><dd>{item.id}{item.sessionId ? ` · Sesión ${item.sessionId}` : ''}</dd></dl>{pairs.length > 0 && <pre>{JSON.stringify(Object.fromEntries(pairs), null, 2)}</pre>}</div>
}
export function External({ children, onClick }: { children: ReactNode; onClick: () => void }) { return <button className="text-button" onClick={onClick}>{children}<ArrowUpRight size={14}/></button> }
