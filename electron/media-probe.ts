import { manifestMetadata } from './manifest'
import { fetchPublic } from './net'
import { playbackReference } from './playlist'
import { format } from './privacy'
import { isTransportStream } from './transport'

export type StreamFormat = 'HLS' | 'MPEG-TS' | 'MP4' | 'WebM' | 'Audio'

export async function inspectPlaylistMedia(address: string) {
  const url = new URL(playbackReference(address))
  const result = await fetchPublic(url.href, { allowPlainHttp: url.protocol === 'http:', limit: 16_384, redirects: 2, check: (target) => {
    if (target.protocol === 'http:' && target.origin !== url.origin) throw new Error('La redirección HTTP cambia de origen.')
    playbackReference(target.href)
  } })
  const headerFormat = format(new URL(result.url).pathname, result.type)
  const manifest = manifestMetadata(result.body, 'HLS')
  let resource: StreamFormat | null = null
  if (manifest && !manifest.protecciónDeclarada) resource = 'HLS'
  else if (isTransportStream(result.prefix)) resource = 'MPEG-TS'
  else if (['MP4', 'WebM', 'Audio'].includes(headerFormat) && /^(?:video|audio)\//.test(result.type)) resource = headerFormat as StreamFormat
  const reason = result.status >= 400 ? `La señal respondió HTTP ${result.status}.` : manifest?.protecciónDeclarada ? 'El manifiesto declara cifrado o protección.' : !resource ? 'La respuesta no contiene un formato compatible con el visor.' : ''
  return { status: result.status, mime: result.type, resource, reason, manifest, address: result.url }
}
