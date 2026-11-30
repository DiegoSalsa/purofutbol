import { load } from 'cheerio'
import { desktopSources } from '../config/sources'
import type { Match } from '../src/model'
import { cleanText, reference } from './privacy'

export const calendarUrl = desktopSources.calendar
export const broadcastUrl = desktopSources.broadcast
export const currentMatchReference = desktopSources.currentMatch.tnt
export const currentMatchAdnReference = desktopSources.currentMatch.adn
const chile = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Santiago', dateStyle: 'short', timeStyle: 'short' })

export function chileDateTime(date: string, time: string | null) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error('Fecha inválida.')
  const midnight = new Date(`${date}T00:00:00Z`)
  if (!Number.isFinite(+midnight) || midnight.toISOString().slice(0, 10) !== date) throw new Error('Fecha inválida.')
  if (!time) return null
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) throw new Error('Hora inválida.')
  const expected = `${date} ${time}`
  for (const offset of ['-04:00', '-03:00']) {
    const candidate = new Date(`${date}T${time}:00${offset}`)
    if (chile.format(candidate) === expected) return candidate.toISOString()
  }
  throw new Error('Esa hora no existe en Santiago por el cambio de hora.')
}

export function isUniversidad(home: string, away: string) {
  return [home, away].some((name) => /^(?:universidad|u\.) de chile$/i.test(name))
}

export function parseCalendar(html: string): Match[] {
  const $ = load(html)
  const matches = new Map<string, Match>()
  $('.anwp-fl-matchweek-slides__swiper-slide > .match-slim[data-anwp-match]').each((_, element) => {
    const row = $(element)
    const num = row.attr('data-anwp-match') ?? ''
    const round = row.parent().children('.competition__stage-title').text().trim()
    const raw = row.attr('data-fl-game-kickoff') ?? ''
    const date = raw.slice(0, 10)
    const time = row.find('.match-slim__time').text().trim() || null
    const home = cleanText(row.find('.match-slim__team-home-title').text(), 100)
    const away = cleanText(row.find('.match-slim__team-away-title').text(), 100)
    if (!/^Fecha \d{1,2}$/.test(round) || !/^\d+$/.test(num) || !date.startsWith('2026-') || !home || !away) return
    const candidate = row.find('a.anwp-link-cover').attr('href')
    let calendarRef: string = calendarUrl
    if (candidate) {
      try {
        const validated = reference(candidate)
        if (new URL(validated).origin === new URL(calendarUrl).origin) calendarRef = validated
      } catch { /* Keep the calendar as provenance. */ }
    }
    let kickoff: string | null
    try { kickoff = chileDateTime(date, time) } catch { return }
    const broadcaster = row.find('img[src*="TNT-Sports-Premium"]').length ? 'TNT Sports Premium · HBO Max' : ''
    const isReferenceMatch = date === '2026-11-21' && home === "O'Higgins" && isUniversidad(home, away)
    const isCurrentMatch = date === '2026-11-29' && home === 'Deportes Concepción' && isUniversidad(home, away)
    const id = `anfp-${num}`
    matches.set(id, {
      id, home, away, date, time, kickoff, round, competition: 'Liga de Primera',
      venue: cleanText(row.find('.match-slim__stadium').text(), 140),
      broadcaster: isReferenceMatch ? 'TNT Sports Premium · HBO Max' : broadcaster,
      broadcastRef: isReferenceMatch ? broadcastUrl : isCurrentMatch ? currentMatchReference : broadcaster ? calendarRef : '', calendarRef,
      status: 'pendiente', manual: 0, isU: Number(isUniversidad(home, away)),
    })
  })
  if (matches.size < 200 || ![...matches.values()].some((match) => match.isU)) {
    throw new Error('El calendario oficial cambió de estructura o está incompleto. Se conservó la última versión.')
  }
  return [...matches.values()]
}
