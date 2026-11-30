import { z } from 'zod'
import { makeEvent, startsAt } from '../events.ts'

const root = z.object({ data: z.array(z.unknown()).max(5000) })
const row = z.object({
  title: z.string(), time_raw: z.string(), date_raw: z.string(), country: z.string().optional().catch(undefined),
})

// Contrato de agenda comprobado contra la especificación suministrada el 2026-11-29.
export function parsePirlo(body: string) {
  return root.parse(JSON.parse(body)).data.flatMap((item) => {
    const parsed = row.safeParse(item)
    if (!parsed.success) return []
    const v = parsed.data
    const event = makeEvent({ source: 'pirlo', title: v.title, league: v.country, startsAt: startsAt(v.date_raw, v.time_raw, -300), logos: {} })
    return event ? [event] : []
  })
}
