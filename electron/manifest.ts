export function protectedHls(text: string) {
  return [...text.matchAll(/^#EXT-X-(?:SESSION-)?KEY:([^\r\n]*)/gim)].some(([, attrs]) => !/^\s*METHOD=NONE(?:\s*,|\s*$)/i.test(attrs))
}

export function manifestMetadata(text: string, format: 'HLS' | 'DASH') {
  if (format === 'HLS') {
    if (!/^\uFEFF?#EXTM3U\s/.test(text) || !/^#EXT-X-/m.test(text)) return null
    const variants = [...text.matchAll(/^#EXT-X-STREAM-INF:([^\r\n]+)/gm)].slice(0, 50).map(([, attrs]) => ({
      bandwidth: Number(/(?:^|,)BANDWIDTH=(\d+)/.exec(attrs)?.[1]) || undefined,
      resolution: /(?:^|,)RESOLUTION=(\d+x\d+)/.exec(attrs)?.[1],
    }))
    return { formato: format, perfil: variants.length ? 'maestro' : 'multimedia', variantes: variants,
      duraciónObjetivo: Number(/^#EXT-X-TARGETDURATION:(\d+)/m.exec(text)?.[1]) || undefined,
      finDeLista: /^#EXT-X-ENDLIST\b/m.test(text), protecciónDeclarada: protectedHls(text) }
  }
  if (!/<(?:[\w.-]+:)?MPD(?:\s|>)/i.test(text)) return null
  return { formato: format, tipo: /\btype=["'](static|dynamic)["']/i.exec(text)?.[1],
    representaciones: [...text.matchAll(/<(?:[\w.-]+:)?Representation\b/gi)].length,
    protecciónDeclarada: /<(?:[\w.-]+:)?ContentProtection\b/i.test(text) }
}
