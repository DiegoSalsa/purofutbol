import { z } from 'zod'
import { addDay, dayIn, makeEvent, startsAt } from '../events.ts'

const row = z.object({ titulo: z.string(), hora: z.string(), clase: z.string().optional().catch(undefined) })
const root = z.array(z.unknown()).max(5000)

// EVENTOS_DATA verificado el 2026-11-29. El proveedor publica literales JS con claves sin comillas.
export function parseAngulo(body: string, now: number) {
  const embedded = /\bconst\s+EVENTOS_DATA\s*=\s*(\[[\s\S]*?\])\s*(?:;|<\/script>|$)/.exec(body)?.[1]
  if (!embedded) throw new Error('EVENTOS_DATA ausente')
  const json = embedded.replace(/"(?:\\[\s\S]|[^"\\])*"|\b([A-Za-z_$][\w$]*)\s*(?=:)|,(?=\s*[}\]])/g, (token, key: string | undefined) => {
    if (key) return JSON.stringify(key)
    return token === ',' ? '' : token.replace(/(?<!\\)\\([_\[|])/g, '$1')
  })
  const events = JSON.parse(json)
  const day = dayIn(now, 'Etc/GMT-1')
  return root.parse(events).flatMap((item) => {
    const parsed = row.safeParse(item)
    if (!parsed.success) return []
    const v = parsed.data
    const today = startsAt(day, v.hora, 60)
    const distance = today ? Date.parse(today) - now : 0
    const sourceDay = Math.abs(distance) > 43_200_000 ? addDay(day, distance > 0 ? -1 : 1) : day
    const event = makeEvent({ source: 'angulotv', title: v.titulo, league: v.clase, startsAt: startsAt(sourceDay, v.hora, 60), logos: {} })
    return event ? [event] : []
  })
}
