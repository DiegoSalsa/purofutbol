import { z } from 'zod'
import calendar from '../../electron/calendar-2026.json' with { type: 'json' }
import { makeEvent } from '../events.ts'
import type { Event, Source } from '../guide-model.ts'

const row = z.tuple([
  z.string(), z.string(), z.string(), z.string(), z.string().nullable(), z.iso.datetime().nullable(),
  z.string(), z.string(), z.string(), z.string(), z.string(), z.number(),
])

export function parseBundledCalendar(input: unknown): Event[] {
  return z.array(z.unknown()).parse(input).flatMap((item) => {
    const parsed = row.safeParse(item)
    if (!parsed.success) return []
    const [, home, away, , , kickoff] = parsed.data
    const event = makeEvent({ source: 'campeonato-chileno', title: `${home} vs. ${away}`, home, away,
      league: 'Liga de Primera', startsAt: kickoff ?? undefined, logos: {} })
    return event ? [event] : []
  })
}

export const calendarSource: Source = {
  id: 'campeonato-chileno', async load() { return parseBundledCalendar(calendar) },
}
