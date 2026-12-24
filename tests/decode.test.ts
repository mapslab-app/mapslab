import decodeWebp from '@jsquash/webp/decode.js'
import sharp from 'sharp'
import { expect, it } from 'vitest'
import { cached } from './helpers'

it('reads terrain pixels exactly as another decoder does', async () => {
  const webp = (await cached('https://tiles.mapterhorn.com/12/1206/1539.webp'))!
  const ours = (await decodeWebp(webp.slice().buffer)).data
  const theirs = await sharp(webp).ensureAlpha().raw().toBuffer()
  expect(Buffer.compare(Buffer.from(ours.buffer, ours.byteOffset, ours.byteLength), theirs)).toBe(0)
})
