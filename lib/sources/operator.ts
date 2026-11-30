import { readFile } from 'node:fs/promises'
import { z } from 'zod'
import { eventSchema, type Source } from '../guide-model.ts'
import { normalizeSignal } from '../signals.ts'

const rows = z.array(z.unknown()).max(4000)

// Contrato de agenda propia verificado el 2026-11-29 con manifiestos de demostración de Hls.js.
export function parseOperatorAgenda(raw: string) {
  if (Buffer.byteLength(raw) > 1_000_000) throw new Error('Agenda de operador demasiado grande')
  return rows.parse(JSON.parse(raw)).flatMap((row) => {
    const parsed = eventSchema.safeParse(row)
    if (!parsed.success) return []
    const event = parsed.data
    return [{
      ...event, sources: [...new Set([...event.sources, 'operador'])],
      signals: event.signals.flatMap((signal) => normalizeSignal(signal) ?? []),
    }]
  })
}

export function operatorSource(path: string): Source {
  return { id: 'operador', async load(signal) {
    return parseOperatorAgenda(await readFile(path, { signal, encoding: 'utf8' }))
  } }
}
