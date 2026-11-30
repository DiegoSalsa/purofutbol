import { appName, type Evidence, type ExportFormat, type FileData, type Match, type Source } from '../src/model'

const html = (value: unknown) => String(value ?? '').replace(/[&<>"']/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]!)
const displayTime = (date: string) => new Intl.DateTimeFormat('es-CL', { dateStyle: 'medium', timeStyle: 'medium', timeZone: 'America/Santiago' }).format(new Date(date))

function csv(rows: unknown[][]) {
  return '\uFEFF' + rows.map((row) => row.map((cell) => {
    let value = String(cell ?? '')
    if (/^\s*[=+\-@]|^[\r\n\t]/.test(value)) value = `'${value}`
    return `"${value.replace(/"/g, '""')}"`
  }).join(',')).join('\r\n') + '\r\n'
}

export function report(format: ExportFormat, match: Match, dossier: FileData, sources: Source[]) {
  const technical = dossier.evidence.filter((item) => item.host)
  const rows = [...dossier.evidence].reverse()
  const header = ['Fecha UTC', 'Tipo', 'Dominio', 'Hallazgo', 'Procedencia', 'Confianza', 'Sesión']
  const itemRow = (item: Evidence) => [item.at, item.kind, item.host, item.value, item.via, item.confidence, item.sessionId]
  if (format === 'csv') return csv([header, ...[...technical].reverse().map(itemRow)])
  if (format === 'timeline') return csv([header, ...rows.map(itemRow)])
  if (format === 'json') return JSON.stringify({ schemaVersion: 1, exportedAt: new Date().toISOString(), match, ...dossier,
    sources: sources.filter((source) => source.matchId === match.id || dossier.evidence.some((item) => item.sourceId === source.id)).map((source) => ({ ...source, url: source.url ? new URL(source.url).origin : '' })) }, null, 2)
  const title = `${match.home} vs. ${match.away}`
  const table = rows.map((item) => `<tr>${[displayTime(item.at), item.kind, item.host, item.value, item.via, item.confidence].map((value) => `<td>${html(value)}</td>`).join('')}<td><pre>${html(JSON.stringify(item.meta, null, 2))}</pre></td></tr>`).join('')
  return `<!doctype html><html lang="es-CL"><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'"><title>${html(title)} · ${appName}</title>
<style>body{margin:3rem auto;max-width:1150px;padding:0 1.5rem;color:#101825;font:15px/1.5 system-ui}table{border-collapse:collapse;width:100%}td,th{border:1px solid #d5dce5;text-align:left;padding:.55rem;vertical-align:top}th{background:#edf2f7}pre{white-space:pre-wrap;overflow-wrap:anywhere;margin:0}td{overflow-wrap:anywhere}small{color:#475569}@media print{body{margin:.25in;padding:0}tr{break-inside:avoid}}</style>
<body><main><small>${appName} / Expediente de investigación</small><h1>${html(title)}</h1><p>${html(match.competition)} ${html(match.round)} · ${html(match.date)} · ${html(match.time || 'Hora por confirmar')} · America/Santiago</p>
<p>${html(match.venue)} · Emisora: ${html(match.broadcaster || 'Por confirmar')}</p><p>Calendario: ${html(match.calendarRef || 'Registro manual')}<br>Emisión: ${html(match.broadcastRef || 'Sin referencia')}</p>
<p>${dossier.sessions.length} sesiones · ${dossier.playlistLinks.length} versiones M3U vinculadas · ${rows.length} registros</p>
<table><thead><tr>${['Fecha (Chile)', 'Tipo', 'Dominio', 'Hallazgo', 'Procedencia', 'Confianza', 'Metadatos'].map((column) => `<th>${column}</th>`).join('')}</tr></thead><tbody>${table}</tbody></table></main></body></html>`
}
