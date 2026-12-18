// Draws the Klavoz toolbar icons (the mark on yellow: one lit spot, and the note that points at it) and writes them as PNGs with raw
// encoding (zlib + CRC32), so no image dependency is needed. Run: node scripts/make-icons.mjs
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { deflateSync } from 'node:zlib'

const out = join(dirname(fileURLToPath(import.meta.url)), '..', 'public', 'icons')
const YELLOW = [0xff, 0xc2, 0x1a]
const INK = [0x15, 0x17, 0x1c]

const CRC_TABLE = new Uint32Array(256).map((_, n) => {
  let c = n
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  return c >>> 0
})
function crc32(buf) {
  let c = 0xffffffff
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}
function chunk(type, data) {
  const len = Buffer.alloc(4)
  len.writeUInt32BE(data.length)
  const td = Buffer.concat([Buffer.from(type, 'ascii'), data])
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(td))
  return Buffer.concat([len, td, crc])
}
function png(size, rgba) {
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(size, 0)
  ihdr.writeUInt32BE(size, 4)
  ihdr[8] = 8 // bit depth
  ihdr[9] = 6 // RGBA
  const raw = Buffer.alloc((size * 4 + 1) * size)
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0 // filter: none
    rgba.copy(raw, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4)
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0))
  ])
}

// Shapes in unit coordinates (0..1).
function inRoundedSquare(x, y, r) {
  const cx = Math.min(Math.max(x, r), 1 - r)
  const cy = Math.min(Math.max(y, r), 1 - r)
  return (x - cx) ** 2 + (y - cy) ** 2 <= r * r
}
// The mark, in the 256 grid of docs/assets/klavoz-icon.svg. The note's top left corner is sharp.
function inMark(x, y) {
  const u = x * 256, v = y * 256
  if ((u - 78.88) ** 2 + (v - 78.88) ** 2 <= 28.12 ** 2) return true
  if (u < 107 || v < 107 || u > 204.68 || v > 204.68) return false
  if (u <= 142.52 && v <= 142.52) return true
  const cx = Math.min(Math.max(u, 142.52), 169.16), cy = Math.min(Math.max(v, 142.52), 169.16)
  return (u - cx) ** 2 + (v - cy) ** 2 <= 35.52 ** 2
}

function draw(size) {
  const S = 6 // supersampling per axis
  const rgba = Buffer.alloc(size * size * 4)
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let bg = 0, fg = 0
      for (let sy = 0; sy < S; sy++) {
        for (let sx = 0; sx < S; sx++) {
          const ux = (x + (sx + 0.5) / S) / size
          const uy = (y + (sy + 0.5) / S) / size
          if (!inRoundedSquare(ux, uy, 0.22)) continue
          bg++
          if (inMark(ux, uy)) fg++
        }
      }
      const n = S * S
      const a = bg / n
      const ink = bg ? fg / bg : 0
      const i = (y * size + x) * 4
      for (let c = 0; c < 3; c++) rgba[i + c] = Math.round(YELLOW[c] * (1 - ink) + INK[c] * ink)
      rgba[i + 3] = Math.round(a * 255)
    }
  }
  return png(size, rgba)
}

mkdirSync(out, { recursive: true })
for (const size of [16, 32, 48, 128]) {
  writeFileSync(join(out, `icon${size}.png`), draw(size))
  console.log(`icons/icon${size}.png`)
}
