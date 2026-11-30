import { z } from 'zod'
import { makeEvent, startsAt } from '../events.ts'

const root = z.object({ data: z.array(z.unknown()).max(5000) })
const row = z.object({ attributes: z.object({
  diary_description: z.string(), diary_hour: z.string(), date_diary: z.string(),
  country: z.object({ data: z.object({ attributes: z.object({ name: z.string() }) }).nullable() }).nullish().catch(null),
}) })

// Contrato de agenda comprobado contra la especificación suministrada el 2026-11-29.
export function parseAgenda18(body: string) {
  return root.parse(JSON.parse(body)).data.flatMap((item) => {
    const parsed = row.safeParse(item)
    if (!parsed.success) return []
    const v = parsed.data.attributes
    const event = makeEvent({ source: 'agenda18', title: v.diary_description, startsAt: startsAt(v.date_diary, v.diary_hour, -300),
      league: v.country?.data?.attributes.name, logos: {} })
    return event ? [event] : []
  })
}
