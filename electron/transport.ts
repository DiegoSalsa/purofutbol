export function isTransportStream(bytes: Uint8Array) {
  return bytes.subarray(0, 188).some((byte, i) => byte === 0x47 && bytes[i + 188] === 0x47 && bytes[i + 376] === 0x47)
}

export function hasLayerTwoAudio(bytes: Uint8Array) {
  const first = bytes.subarray(0, 188).findIndex((byte, i) => byte === 0x47 && bytes[i + 188] === 0x47 && bytes[i + 376] === 0x47)
  if (first < 0) return false
  for (let offset = first; offset + 188 <= bytes.length; offset += 188) {
    if (bytes[offset] !== 0x47 || !(bytes[offset + 1] & 0x40)) continue
    const flags = (bytes[offset + 3] >> 4) & 3
    if (!(flags & 1)) continue
    const data = offset + 4 + ((flags & 2) ? 1 + bytes[offset + 4] : 0)
    const table = data + 1 + bytes[data]
    if (table + 12 >= offset + 188 || bytes[table] !== 2) continue
    const end = Math.min(offset + 188, table + 3 + (((bytes[table + 1] & 15) << 8) | bytes[table + 2]) - 4)
    for (let stream = table + 12 + (((bytes[table + 10] & 15) << 8) | bytes[table + 11]); stream + 5 <= end;) {
      if (bytes[stream] === 3 || bytes[stream] === 4) return true
      stream += 5 + (((bytes[stream + 3] & 15) << 8) | bytes[stream + 4])
    }
  }
  return false
}
