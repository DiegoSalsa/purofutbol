import { z } from 'zod'

export const sports = ['futbol', 'nba', 'nfl', 'nhl', 'f1', 'tenis', 'ufc', 'otros'] as const
const text = z.string().trim().min(1).max(240)
const url = z.url({ protocol: /^https$/ }).max(2048)

export const signalSchema = z.object({
  id: text, host: text, embedUrl: url, label: text,
  kind: z.enum(['direct', 'proxy', 'iframe', 'dead', 'unsupported']),
  weight: z.number().finite().nonnegative(), referer: url.optional(),
})
export const eventSchema = z.object({
  key: text, title: text, league: text.optional(), home: text.optional(), away: text.optional(),
  startsAt: z.iso.datetime(), sport: z.enum(sports),
  logos: z.object({ home: url.optional(), away: url.optional(), league: url.optional() }),
  sources: z.array(text), signals: z.array(signalSchema), liveHint: z.boolean().optional(),
})
export const agendaSchema = z.object({
  events: z.array(eventSchema), updatedAt: z.iso.datetime(), unavailable: z.array(text),
})
export type Signal = z.infer<typeof signalSchema>
export type Event = z.infer<typeof eventSchema>
export type Sport = Event['sport']
export type Agenda = z.infer<typeof agendaSchema>

export interface Source {
  id: string
  load(signal: AbortSignal): Promise<Event[]>
}
