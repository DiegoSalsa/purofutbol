import { guide } from '../config/sources.ts'
import { eventSchema, type Event, type Sport } from './guide-model.ts'

const folded = (value: string) => value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
export const slug = (value: string) => folded(value)
  .replace(/(?:\s+(?:cf|fc|sc|club))+\s*$/, '').trim()
  .replace(/[^\p{L}\d]+/gu, '-').replace(/^-|-$/g, '')

export const dayIn = (value: string | number | Date, timeZone: string = guide.timeZone) => {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en', {
    timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(new Date(value)).map(({ type, value }) => [type, value]))
  return `${parts.year}-${parts.month}-${parts.day}`
}
export const addDay = (day: string, days: number) => new Date(Date.parse(day) + days * 86_400_000).toISOString().slice(0, 10)
export const configuredDays = (now: number) => Array.from({ length: 7 }, (_, index) => addDay(dayIn(now), index))

const rules: ReadonlyArray<readonly [Sport, RegExp]> = [
  ['nba', /\bnba\b|basketball|baloncesto|basquet/], ['nfl', /\bnfl\b|super bowl/],
  ['nhl', /\bnhl\b|hockey/], ['f1', /\bf1\b|formula 1/], ['tenis', /\b(?:tenis|tennis|atp|wta)\b/],
  ['ufc', /\b(?:ufc|mma)\b/], ['futbol', /futbol|soccer|liga|copa|cup|brasileirao|premier league|champions|libertadores|\bmls\b|^(?:ar|bra|mex|chi|col)\s/],
]
export const classify = (title: string): Sport => rules.find(([, pattern]) => pattern.test(folded(title)))?.[0] ?? 'otros'

export function startsAt(date: string, time: string, offsetMinutes: number) {
  const day = date.trim()
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day)
  const local = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(day)
  const clock = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(time.trim())
  if ((!iso && !local) || !clock) return
  const [year, month, dateNumber] = iso ? iso.slice(1).map(Number) : [Number(local![3]), Number(local![2]), Number(local![1])]
  const hour = Number(clock[1]), minute = Number(clock[2]), second = Number(clock[3] ?? 0)
  if (hour > 23 || minute > 59 || second > 59) return
  const value = new Date(Date.UTC(year, month - 1, dateNumber, hour, minute, second))
  if (value.getUTCFullYear() !== year || value.getUTCMonth() !== month - 1 || value.getUTCDate() !== dateNumber) return
  return new Date(+value - offsetMinutes * 60_000).toISOString()
}

const naturalKey = (event: Pick<Event, 'home' | 'away' | 'startsAt' | 'title'>) =>
  event.home && event.away
    ? `${slug(event.home)}|${slug(event.away)}|${dayIn(event.startsAt)}`
    : `${slug(event.title)}|${dayIn(event.startsAt)}`

type Input = Pick<Event, 'title' | 'league' | 'home' | 'away' | 'logos' | 'liveHint'> & {
  startsAt?: string; source: string; espnId?: string
}
export function makeEvent({ source, espnId, startsAt, ...input }: Input) {
  if (!startsAt) return
  const [, prefix, matchup] = /^(.*?):\s+(.+\s+(?:vs\.?|v\.)\s+.+)$/i.exec(input.title.replace(/\s+/g, ' ')) ?? []
  const teams = (matchup ?? input.title).split(/\s+(?:vs\.?|v\.)\s+/i)
  const home = input.home ?? (teams.length === 2 ? teams[0] : undefined)
  const away = input.away ?? (teams.length === 2 ? teams[1] : undefined)
  const event = { ...input, title: input.title.replace(/\s+/g, ' '), league: prefix ?? input.league, home, away, startsAt,
    sport: classify(`${input.league ?? ''} ${input.title}`), sources: [source], signals: [] }
  const parsed = eventSchema.safeParse({ ...event, key: espnId ? `espn:${espnId}` : naturalKey(event) })
  return parsed.success ? parsed.data : undefined
}

export function mergeEvents(events: Event[]) {
  const aliases = new Map<string, Set<string>>()
  for (const event of events) if (event.key.startsWith('espn:') && event.home && event.away) {
    const alias = naturalKey(event)
    const keys = aliases.get(alias) ?? new Set<string>()
    keys.add(event.key)
    aliases.set(alias, keys)
  }
  const merged = new Map<string, Event>()
  for (const event of events) {
    const alias = naturalKey(event)
    const keys = aliases.get(alias)
    const key = event.key.startsWith('espn:') ? event.key : keys?.size === 1 ? [...keys][0] : alias
    const old = merged.get(key)
    if (!old) { merged.set(key, { ...event, key }); continue }
    const canonical = event.key.startsWith('espn:') ? event : old
    merged.set(key, {
      ...old, ...canonical, key, league: canonical.league ?? old.league ?? event.league,
      sport: canonical.sport !== 'otros' ? canonical.sport : old.sport !== 'otros' ? old.sport : event.sport,
      liveHint: old.liveHint || event.liveHint,
      logos: { ...old.logos, ...event.logos },
      sources: [...new Set([...old.sources, ...event.sources])],
      signals: [...old.signals, ...event.signals],
    })
  }
  return [...merged.values()].sort((a, b) => a.startsAt.localeCompare(b.startsAt) || a.key.localeCompare(b.key))
}

const durations: Record<Sport, number> = { futbol: 120, nba: 150, nfl: 210, nhl: 165, f1: 135, tenis: 150, ufc: 180, otros: 120 }
export function eventStatus(event: Event, now: number) {
  const elapsed = (now - Date.parse(event.startsAt)) / 60_000
  if (elapsed < 0) return 'próximo'
  if (elapsed >= durations[event.sport] * 1.5) return 'finalizado'
  return event.liveHint ? 'en vivo' : 'en horario'
}
