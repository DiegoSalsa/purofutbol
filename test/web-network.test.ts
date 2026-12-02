import assert from 'node:assert/strict'
import { test } from 'node:test'
import { manifestMetadata, protectedHls } from '../lib/manifest.ts'
import { publicHost, publicIp } from '../lib/public-url.ts'
import { fetchPublic, resolvePublic } from '../server/public-fetch.ts'

test('HTTPS transport rejects private and special destinations before making requests', async () => {
  for (const ip of ['127.0.0.1', '0.0.0.0', '10.0.0.1', '172.16.0.1', '192.168.0.1', '169.254.169.254', '::1', '::ffff:192.168.0.1', '100.64.0.1', '64:ff9b::7f00:1', '2001:db8::1']) assert.equal(publicIp(ip), false, ip)
  assert.equal(publicHost('server.lan'), '')
  assert.equal(publicIp('2606:4700::1111'), true)
  assert.equal(publicIp('8.8.8.8'), true)
  await assert.rejects(fetchPublic('https://2130706433'), /pública/)
  await assert.rejects(resolvePublic('localhost'), /no pública/)
})

test('manifest metadata keeps technical properties without segment or key URLs', () => {
  const master = '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=2300000,RESOLUTION=1280x720\nhttps://example.com/private.m3u8?sig=secret\n'
  assert.deepEqual(manifestMetadata(master, 'HLS')?.variantes, [{ bandwidth: 2300000, resolution: '1280x720' }])
  assert.doesNotMatch(JSON.stringify(manifestMetadata(master, 'HLS')), /https:|private|secret/)
  assert.equal(protectedHls('#EXT-X-KEY:  METHOD=NONE\n'), false)
  assert.equal(protectedHls('#EXT-X-SESSION-KEY:METHOD=AES-128,URI="https://example.com/key"'), true)
  assert.equal(protectedHls('#EXT-X-KEY:URI="https://example.com/key",METHOD=SAMPLE-AES'), true)
  assert.equal(manifestMetadata('<MPD type="dynamic"><ContentProtection/><Representation/><Representation/></MPD>', 'DASH')?.protecciónDeclarada, true)
})
