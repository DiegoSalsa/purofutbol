import type { IncomingMessage, ServerResponse } from 'node:http'
import { guide } from '../config/sources.ts'
import { configuredDays, dayIn } from '../lib/events.ts'
import { createAgendaCache } from './agenda.ts'

const agenda = createAgendaCache()

export function guideRequest(req: IncomingMessage, res: ServerResponse, next: () => void) {
  const [path, query] = (req.url ?? '/').split('?', 2)
  if (path === '/') { req.url = '/guide.html'; next(); return }
  if (path !== guide.routes.agenda) { next(); return }

  res.setHeader('Content-Type', 'application/json; charset=utf-8')
  res.setHeader('X-Content-Type-Options', 'nosniff')
  if (req.method !== 'GET') {
    res.writeHead(405, { Allow: 'GET', 'Cache-Control': 'no-store' }).end()
    return
  }
  const params = new URLSearchParams(query)
  const today = dayIn(Date.now())
  const day = params.get('day') ?? today
  if (!configuredDays(Date.now()).includes(day)) {
    res.writeHead(400, { 'Cache-Control': 'no-store' }).end(JSON.stringify({ error: 'Día fuera de la guía' }))
    return
  }
  const live = params.get('live') === '1'
  void agenda(day, live).then((data) => {
    const ttl = day === today ? live ? 20 : 45 : 1800
    const age = Math.max(0, Math.ceil((Date.now() - Date.parse(data.updatedAt)) / 1000))
    res.setHeader('Cache-Control', `public, max-age=0, s-maxage=${Math.max(0, ttl - age)}`)
    res.end(JSON.stringify(data))
  }, () => {
    res.writeHead(503, { 'Cache-Control': 'no-store' }).end(JSON.stringify({ error: 'Agenda temporalmente no disponible' }))
  })
}
