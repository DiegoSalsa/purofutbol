import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { request as httpRequest } from 'node:http'
import { request as httpsRequest } from 'node:https'
import { delimiter, isAbsolute, join } from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { setTimeout as wait } from 'node:timers/promises'
import { fetchPublic, resolvePublic } from './net'
import { publicHost, publicUrl, sensitiveRoute } from './privacy'
import { protectedHls } from './manifest'

const executable = [process.resourcesPath, ...(process.env.PATH ?? '').split(delimiter)].filter((path) => path && isAbsolute(path))
  .map((path) => join(path, 'ffmpeg.exe')).find(existsSync)

export const audioCompatibility = Boolean(executable)

function convert(input: Readable, signal: AbortSignal) {
  if (!executable) throw new Error('FFmpeg no está disponible.')
  const process = spawn(executable, ['-hide_banner', '-loglevel', 'error', '-nostdin', '-protocol_whitelist', 'pipe', '-fflags', '+genpts+discardcorrupt',
    '-probesize', '5000000', '-analyzeduration', '5000000', '-f', 'mpegts', '-i', 'pipe:0',
    '-map', '0:v:0', '-map', '0:a:0?', '-c:v', 'libx264', '-preset', 'ultrafast', '-tune', 'zerolatency', '-pix_fmt', 'yuv420p', '-g', '50', '-threads', '2',
    '-c:a', 'aac', '-b:a', '128k', '-flush_packets', '1', '-movflags', 'empty_moov+default_base_moof+frag_keyframe', '-frag_duration', '1000000', '-f', 'mp4', 'pipe:1'],
  { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'], signal })
  process.on('error', () => input.destroy())
  process.on('exit', () => input.destroy())
  void pipeline(input, process.stdin, { signal }).catch(() => { if (process.exitCode === null) process.kill() })
  return process.stdout
}

function sameMediaOrigin(origin: string, raw: string, base?: string) {
  const url = publicUrl(new URL(raw, base).href, false)
  if (url.origin !== origin || url.search || sensitiveRoute(url)) throw new Error('Un recurso multimedia sale del origen seleccionado.')
  return url
}

async function readTransport(url: URL, signal: AbortSignal) {
  const [ip] = await resolvePublic(publicHost(url.hostname))
  const transport = url.protocol === 'http:' ? httpRequest : httpsRequest
  return new Promise<Readable>((resolve, reject) => {
    const request = transport(url, { signal, agent: false, family: ip.family, lookup: (_name, _options, callback) => callback(null, ip.address, ip.family) }, (response) => {
      if (response.statusCode !== 200 || response.headers['access-control-allow-origin'] !== '*') { response.destroy(); reject(new Error('El servidor no permite leer la señal pública.')); return }
      resolve(response)
    })
    request.setTimeout(45000, () => request.destroy(new Error('La señal dejó de enviar datos.')))
    request.on('error', reject)
    request.end()
  })
}

async function readManifest(url: URL, signal: AbortSignal) {
  const result = await fetchPublic(url.href, { allowPlainHttp: url.protocol === 'http:', signal, redirects: 0, limit: 120_000, manifestOnly: true })
  if (result.status !== 200 || result.cors !== '*' || result.truncated || !result.body.startsWith('#EXTM3U') || protectedHls(result.body)) {
    throw new Error('El manifiesto no ofrece una señal pública sin cifrado.')
  }
  return result.body.split(/\r?\n/).map((line) => line.trim()).filter(Boolean)
}

export async function transportHls(address: string, signal: AbortSignal) {
  if (!audioCompatibility) return null
  const root = publicUrl(address, false)
  if (root.protocol !== 'http:') return null
  try {
    const lines = await readManifest(root, signal)
    const master = lines.findIndex((line) => line.startsWith('#EXT-X-STREAM-INF:'))
    const variant = master >= 0 ? sameMediaOrigin(root.origin, lines[master + 1], root.href) : root
    const media = master >= 0 ? await readManifest(variant, signal) : lines
    const sample = media.filter((line) => !line.startsWith('#'))
    if (!sample.length || media.some((line) => /^#EXT-X-(?:MAP|BYTERANGE|ENDLIST):?/.test(line))) return null
    if (sample.some((line) => !sameMediaOrigin(root.origin, line, variant.href).pathname.endsWith('.ts'))) return null
    return variant.href
  } catch { return null }
}

async function* liveSegments(url: URL, signal: AbortSignal) {
  let next: number | null = null
  let retryDelay = 750
  while (!signal.aborted) {
    let lines: string[]
    try {
      lines = await readManifest(url, signal)
      retryDelay = 750
    } catch (error) {
      if (signal.aborted) return
      await wait(retryDelay, undefined, { signal }).catch(() => undefined)
      retryDelay = Math.min(retryDelay * 2, 8000)
      continue
    }
    const sequence = Number(lines.find((line) => line.startsWith('#EXT-X-MEDIA-SEQUENCE:'))?.split(':')[1] ?? 0)
    const segments = lines.filter((line) => !line.startsWith('#'))
    const end = lines.includes('#EXT-X-ENDLIST')
    if (!segments.length || lines.some((line) => /^#EXT-X-(?:MAP|BYTERANGE):/.test(line))) throw new Error('La variante HLS cambió de formato.')
    const first: number = next === null ? Math.max(0, segments.length - 2) : Math.max(0, next - sequence)
    for (let index: number = first; index < segments.length && !signal.aborted; index++) {
      const address = sameMediaOrigin(url.origin, segments[index], url.href)
      if (!address.pathname.endsWith('.ts')) throw new Error('La variante HLS cambió de formato.')
      let stream: Readable
      try {
        stream = await readTransport(address, signal)
      } catch (error) {
        if (signal.aborted) return
        await wait(retryDelay, undefined, { signal }).catch(() => undefined)
        retryDelay = Math.min(retryDelay * 2, 8000)
        break
      }
      for await (const piece of stream) yield piece as Buffer
      next = sequence + index + 1
    }
    if (end) return
    await wait(750, undefined, { signal })
  }
}

export async function convertLive(address: string, signal: AbortSignal, isHls = false) {
  const root = publicUrl(address, false)
  const url = sameMediaOrigin(root.origin, root.href)
  const input = isHls ? Readable.from(liveSegments(url, signal), { objectMode: false }) : Readable.from(reconnectTransport(url, signal), { objectMode: false })
  return new Response(Readable.toWeb(convert(input, signal)) as ReadableStream<Uint8Array>, { headers: { 'Content-Type': 'video/mp4', 'Cache-Control': 'no-store' } })
}

async function* reconnectTransport(url: URL, signal: AbortSignal) {
  let retryDelay = 750
  while (!signal.aborted) {
    try {
      const stream = await readTransport(url, signal)
      retryDelay = 750
      for await (const piece of stream) {
        if (signal.aborted) return
        yield piece as Buffer
      }
    } catch {
      if (signal.aborted) return
    }
    await wait(retryDelay, undefined, { signal }).catch(() => undefined)
    retryDelay = Math.min(retryDelay * 2, 8000)
  }
}
