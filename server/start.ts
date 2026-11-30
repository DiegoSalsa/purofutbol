import { createServer } from 'node:http'
import { createReadStream } from 'node:fs'
import { stat } from 'node:fs/promises'
import { dirname, extname, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { guideRequest } from './http.ts'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../dist')
const contentTypes: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'application/javascript; charset=utf-8',
  '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml', '.png': 'image/png',
}

const server = createServer((req, res) => {
  guideRequest(req, res, () => {
    if (!['GET', 'HEAD'].includes(req.method ?? '')) { res.writeHead(405, { Allow: 'GET, HEAD' }).end(); return }
    const path = (req.url ?? '/').split('?', 1)[0]
    if (!/^\/(?:guide\.html|guide\.webmanifest|guide-sw\.js|guide-icons\.svg|guide-\d+\.png|assets\/[\w.-]+)$/.test(path)) {
      res.writeHead(404).end()
      return
    }
    const file = resolve(root, '.' + path)
    if (!file.startsWith(root + sep)) { res.writeHead(404).end(); return }
    void stat(file).then((info) => {
      if (!info.isFile()) { res.writeHead(404).end(); return }
      res.writeHead(200, {
        'Content-Type': contentTypes[extname(file)] ?? 'application/octet-stream', 'Content-Length': info.size,
        'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer',
        'Cache-Control': path.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache',
      })
      if (req.method === 'HEAD') { res.end(); return }
      const stream = createReadStream(file)
      stream.on('error', () => res.destroy())
      res.on('close', () => stream.destroy())
      stream.pipe(res)
    }, () => res.writeHead(404).end())
  })
})
const port = Number(process.env.PORT ?? 4173)
const host = process.env.HOST ?? '0.0.0.0'
server.listen(port, host, () => process.stdout.write(`PuroFutbol web · puerto ${port}\n`))
