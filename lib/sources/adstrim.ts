import { z } from 'zod'
import { makeEvent, startsAt } from '../events.ts'

const root = z.array(z.unknown()).max(5000)
const logo = z.url({ protocol: /^https$/ }).max(2048).optional().catch(undefined)
const row = z.object({
  id: z.union([z.string(), z.number()]).pipe(z.coerce.string()).pipe(z.string().regex(/^\d{1,20}$/)),
  homeTeam: z.string(), awayTeam: z.string(), leagueName: z.string().optional().catch(undefined),
  date: z.string(), time: z.string(), status: z.string().optional().catch(undefined),
  homeTeamLogo: logo, awayTeamLogo: logo,
})

// Contrato de agenda comprobado contra la especificación suministrada el 2026-11-29.
export function parseAdstrim(body: string) {
  return root.parse(JSON.parse(body)).flatMap((item) => {
    const parsed = row.safeParse(item)
    if (!parsed.success) return []
    const v = parsed.data
    const event = makeEvent({ source: 'adstrim', title: `${v.homeTeam} vs. ${v.awayTeam}`, home: v.homeTeam, away: v.awayTeam,
      league: v.leagueName, startsAt: startsAt(v.date, v.time, 0), espnId: v.id, liveHint: v.status === 'on',
      logos: { home: v.homeTeamLogo, away: v.awayTeamLogo } })
    return event ? [event] : []
  })
}
