import { endpoints, guide } from '../config/sources.ts'
import { fetchPublic } from '../electron/net.ts'
import { configuredDays, dayIn, mergeEvents } from '../lib/events.ts'
import type { Agenda, Event, Source } from '../lib/guide-model.ts'
import { parseAgenda18 } from '../lib/sources/agenda18.ts'
import { parseAdstrim } from '../lib/sources/adstrim.ts'
import { parseAngulo } from '../lib/sources/angulo.ts'
import { calendarSource } from '../lib/sources/calendar.ts'
import { parsePirlo } from '../lib/sources/pirlo.ts'
import { operatorSource } from '../lib/sources/operator.ts'
import { safeHttps } from '../lib/signals.ts'

function remote(id: string, addresses: readonly string[], parse: (text: string) => Event[]): Source {
  return { id, async load(signal) {
    let empty: Event[] | undefined
    const results = await Promise.allSettled(addresses.map(async (address) => {
      const origin = new URL(address).origin
      const response = await fetchPublic(address, {
        signal, limit: 1_000_000, redirects: guide.redirectLimit,
        check(url) { if (url.origin !== origin) throw new Error('Redirección fuera del origen configurado') },
      })
      if (response.status !== 200 || response.truncated) throw new Error(`Respuesta inválida de ${id}`)
      return parse(response.body)
    }))
    for (const result of results) if (result.status === 'fulfilled') {
      if (result.value.length) return result.value
      empty = result.value
    }
    if (empty) return empty
    throw new Error(`Fuente no disponible: ${id}`)
  } }
}

export function productionSources(now: number, operatorPath?: string) {
  return [
    remote('agenda18', endpoints.agenda18, parseAgenda18),
    remote('pirlo', endpoints.pirlo, parsePirlo),
    remote('angulotv', endpoints.angulotv.scripts, (text) => parseAngulo(text, now)),
    remote('adstrim', endpoints.adstrim, parseAdstrim),
    calendarSource,
    ...(operatorPath ? [operatorSource(operatorPath)] : []),
  ]
}

export async function aggregate(sources: Source[], now: number): Promise<Agenda> {
  const result = await Promise.allSettled(sources.map(async (source) => source.load(AbortSignal.timeout(guide.timeout.source))))
  const days = new Set(configuredDays(now))
  return {
    events: mergeEvents(result.flatMap((row) => row.status === 'fulfilled' ? row.value : []))
      .filter((event) => days.has(dayIn(event.startsAt)))
      .map((event) => ({ ...event, logos: {
        home: event.logos.home && safeHttps(event.logos.home) ? event.logos.home : undefined,
        away: event.logos.away && safeHttps(event.logos.away) ? event.logos.away : undefined,
        league: event.logos.league && safeHttps(event.logos.league) ? event.logos.league : undefined,
      } })),
    unavailable: result.flatMap((row, index) => row.status === 'rejected' ? [sources[index].id] : []),
    updatedAt: new Date(now).toISOString(),
  }
}

export function createAgendaCache(load = (now: number) => aggregate(productionSources(now, process.env.PUROFUTBOL_AGENDA_FILE), now), time = Date.now) {
  let current: Agenda | undefined
  let pending: Promise<Agenda> | undefined
  return async function agenda(day: string, live = false) {
    const now = time()
    const today = dayIn(now)
    const ttl = day === today ? (live ? 20_000 : guide.ttl.today) : guide.ttl.future
    if (!current || dayIn(current.updatedAt) !== today || now - Date.parse(current.updatedAt) >= ttl) {
      pending ??= load(now).then((data) => { current = data; return data }).finally(() => { pending = undefined })
      await pending
    }
    if (!current) throw new Error('Agenda no disponible')
    return { ...current, events: current.events.filter((event) => dayIn(event.startsAt) === day) }
  }
}
