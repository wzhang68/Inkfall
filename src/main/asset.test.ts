import { mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { assetUrl } from '@shared/types'
import { pathFromAssetUrl, serveAsset } from './asset'

let dir: string
const data = Buffer.from(Array.from({ length: 700_000 }, (_, i) => i % 251))
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'mdv-asset-'))
  await writeFile(join(dir, '图 #1?%.png'), data)
  await writeFile(join(dir, 'secret.txt'), 'secret')
  await writeFile(join(dir, 'empty.gif'), '')
  await symlink(join(dir, 'secret.txt'), join(dir, 'fake.png'))
})
afterAll(() => rm(dir, { recursive: true, force: true }))

const get = (name: string, init?: RequestInit) => serveAsset(new Request(assetUrl(join(dir, name)), init))

it('serves media with type, length and CORS header', async () => {
  const response = await get('图 #1?%.png')
  expect(response.status).toBe(200)
  expect(response.headers.get('content-type')).toBe('image/png')
  expect(response.headers.get('access-control-allow-origin')).toBe('*')
  expect(Buffer.from(await response.arrayBuffer()).equals(data)).toBe(true)
  expect((await (await get('empty.gif')).arrayBuffer()).byteLength).toBe(0)
})

it('answers ranges for seeking', async () => {
  const response = await get('图 #1?%.png', { headers: { range: 'bytes=10-19' } })
  expect(response.status).toBe(206)
  expect(response.headers.get('content-range')).toBe('bytes 10-19/700000')
  expect(Buffer.from(await response.arrayBuffer()).equals(data.subarray(10, 20))).toBe(true)
  expect((await get('图 #1?%.png', { headers: { range: 'bytes=-5' } })).headers.get('content-length')).toBe('5')
  expect((await get('图 #1?%.png', { headers: { range: 'bytes=700000-' } })).status).toBe(416)
})

it('serves nothing but media', async () => {
  expect((await get('secret.txt')).status).toBe(403)
  expect((await get('fake.png')).status).toBe(403)
  expect((await get('missing.png')).status).toBe(404)
  expect((await get('图 #1?%.png', { method: 'POST' })).status).toBe(405)
  expect(pathFromAssetUrl('md-asset://other/a.png')).toBeNull()
  expect(pathFromAssetUrl('md-asset://local/a%2Fb.png')).toBeNull()
  expect(pathFromAssetUrl('md-asset://local/%zz.png')).toBeNull()
})

it('understands Windows paths', () => {
  expect(pathFromAssetUrl(assetUrl('C:\\图\\a.png'), true)).toBe('C:/图/a.png')
  expect(pathFromAssetUrl(assetUrl('\\\\nas\\docs\\a.png'), true)).toBe('//nas/docs/a.png')
  expect(pathFromAssetUrl('md-asset://local/%5C%5Cevil%5Cshare%5Ca.png', true)).toBeNull()
})
