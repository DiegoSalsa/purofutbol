import { appName } from '../src/model'
import { load } from 'cheerio'
import { allowProbe, fetchPublic, resourceFormat, responseStatus } from './net'
import { observed, safeText } from './privacy'
import { Store } from './store'
import { manifestMetadata } from './manifest'
import type { EvidenceInput, Source } from '../src/model'

export function scopedSource(store: Store, matchId: string, sourceId: string) {
  store.match(matchId)
  const source = store.source(sourceId)
  if (!source.url || (source.matchId && source.matchId !== matchId)) throw new Error('Registra primero una URL pública para este partido.')
  return source
}

export class Research {
  private busy = new Set<string>()
  constructor(private store: Store, private changed: () => void) {}

  async probe(matchId: string, source: Source) {
    const root = observed(source.url)!
    if (this.busy.has(source.id) || [...this.busy].some((id) => observed(this.store.source(id).url)?.host === root.host)) {
      throw new Error('Ya hay una consulta en ese dominio.')
    }
    if (source.checkedAt && Date.now() - Date.parse(source.checkedAt) < (source.availability === 'aplazada' ? 30 * 60_000 : 60_000)) {
      throw new Error('Ya existe una comprobación reciente. Consulta su resultado en Fuentes.')
    }
    this.busy.add(source.id)
    const write = (item: EvidenceInput) => this.store.add(matchId, { ...item, sourceId: source.id })
    const media = Boolean(root.format)
    const canReadManifest = (source.kind === 'integrada' || source.kind === 'demo') && (root.format === 'HLS' || root.format === 'DASH')
    try {
      const redirect = (from: URL, to: URL, status: number) => {
        const origin = observed(from.href)
        const dest = observed(to.href)
        if (origin && dest) write({ kind: 'redirección', host: dest.host, site: origin.host, value: `HTTP ${status}`, via: 'Sondeo HTTPS público', confidence: 'alta', role: 'portal', viaRole: 'portal' })
      }
      const response = await fetchPublic(source.url, { check: async (url) => {
        if ((!media && resourceFormat(url.href, '')) || (canReadManifest && url.search)) throw new Error('Redirección fuera del alcance público de la consulta.')
        await allowProbe(url)
      }, redirected: redirect, head: media && !canReadManifest, htmlOnly: !canReadManifest, manifestOnly: canReadManifest, limit: 300_000 })
      const destination = observed(response.url)!
      const state = responseStatus(response.status)
      const observedFormat = resourceFormat(response.url, response.type)
      const manifest = canReadManifest && !response.truncated ? manifestMetadata(response.body, root.format as 'HLS' | 'DASH') : null
      const unsupported = state === 'responde' && media && (canReadManifest ? !manifest || manifest.protecciónDeclarada : !/^(?:video|audio)\//i.test(response.type))
      const reason = manifest?.protecciónDeclarada ? 'Protección declarada en el manifiesto' : 'Formato de reproducción no corroborado'
      this.store.setAvailability(source, unsupported ? 'restringida' : state, `HTTP ${response.status} · ${destination.host}${unsupported ? ` · ${reason}` : ''}`)
      if (manifest) write({ kind: 'multimedia', host: destination.host, value: `${manifest.formato} · metadatos públicos`, via: 'Sondeo de manifiesto autorizado', confidence: 'alta',
        meta: { ...manifest, origen: destination.origin, status: response.status } })
      if (media) {
        write({ kind: 'página', host: destination.host, value: `HTTP ${response.status}`, via: 'Sondeo HTTPS público', confidence: 'alta',
          meta: { origen: destination.origin, status: response.status, tipo: response.type, formato: observedFormat } })
        return
      }
      const $ = load(response.body)
      const title = safeText($('title').first().text(), 200)
      const description = safeText($('meta[name=description]').first().attr('content'), 240)
      write({ kind: 'página', host: destination.host, value: title || `HTTP ${response.status}`, via: 'Sondeo HTTPS público', confidence: 'alta',
        meta: { origen: destination.origin, status: response.status, tipo: response.type, descripción: description, htmlParcial: response.truncated } })
      if (!response.body) return
      const seen = new Set<string>()
      $('iframe[src], iframe[data-src], video[src], audio[src], video source[src], audio source[src], embed[src], script[src], link[href]').slice(0, 350).each((_, element) => {
        const item = $(element)
        const src = item.attr('src') ?? item.attr('data-src') ?? item.attr('href')
        if (!src) return
        let child: ReturnType<typeof observed>
        try { child = observed(new URL(src, response.url).href) } catch { return }
        if (!child) return
        const kind = element.tagName === 'iframe' ? 'iframe' : child.format || ['video', 'audio', 'source'].includes(element.tagName) ? 'multimedia' : 'recurso'
        const content = child.format || element.tagName
        const key = `${kind}:${child.host}:${content}`
        if (seen.has(key) || seen.size >= 60) return
        seen.add(key)
        write({ kind, host: child.host, site: destination.host, value: content, via: 'Referencia declarada en HTML', confidence: 'media',
          role: kind === 'iframe' ? 'reproductor' : 'recursos', viaRole: 'portal', meta: { cargaComprobada: false, origen: child.origin } })
      })
    } catch (error) {
      const errorMessage = error instanceof Error && /^(La página|Redirección|Consulta|DNS|El destino)/.test(error.message)
        ? error.message : 'La conexión HTTPS no se pudo completar.'
      this.store.setAvailability(source, /robots|límites/.test(errorMessage) ? 'aplazada' : 'sin respuesta', errorMessage)
      write({ kind: 'página', host: root.host, value: errorMessage, via: 'Sondeo HTTPS público', confidence: 'alta' })
    } finally {
      this.busy.delete(source.id)
      this.changed()
    }
  }

  async scan(matchId: string) {
    this.store.match(matchId)
    const unique = new Map<string, Source>()
    for (const source of this.store.sources()) {
      if (source.monitor && source.url && (!source.matchId || source.matchId === matchId)) {
        const host = new URL(source.url).hostname
        if (!unique.has(host)) unique.set(host, source)
      }
    }
    let count = 0
    for (const source of [...unique.values()].slice(0, 8)) {
      if (count) await new Promise((resolve) => setTimeout(resolve, 1600))
      try { await this.probe(matchId, this.store.source(source.id)); count++ } catch { /* Existing recent observation. */ }
    }
    this.store.add(matchId, { kind: 'actividad', host: '', value: `Seguimiento · ${count} fuentes consultadas`, via: appName, confidence: 'alta' })
    this.changed()
    return count
  }
}
