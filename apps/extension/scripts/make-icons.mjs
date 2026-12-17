// Draws the Klavoz toolbar icons (a #3D45AA rounded square with a white K) and writes them as PNGs with raw
// encoding (zlib + CRC32), so no image dependency is needed. Run: node scripts/make-icons.mjs
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { deflateSync } from 'node:zlib'

const out = join(dirname(fileURLToPath(import.meta.url)), '..', 'public', 'icons')
const ACCENT = [0x3d, 0x45, 0xaa]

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
function distToSegment(px, py, ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)))
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy))
}
// The K: a stem and two arms (same geometry as the side panel logo).
const STROKES = [
  [0.345, 0.25, 0.345, 0.75],
  [0.655, 0.25, 0.41, 0.515],
  [0.47, 0.455, 0.685, 0.75]
]
function inK(x, y, half) {
  return STROKES.some(([ax, ay, bx, by]) => distToSegment(x, y, ax, ay, bx, by) <= half)
}

function draw(size) {
  const S = 6 // supersampling per axis
  const rgba = Buffer.alloc(size * size * 4)
  const half = size <= 16 ? 0.085 : 0.068
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let bg = 0, fg = 0
      for (let sy = 0; sy < S; sy++) {
        for (let sx = 0; sx < S; sx++) {
          const ux = (x + (sx + 0.5) / S) / size
          const uy = (y + (sy + 0.5) / S) / size
          if (!inRoundedSquare(ux, uy, 0.22)) continue
          bg++
          if (inK(ux, uy, half)) fg++
        }
      }
      const n = S * S
      const a = bg / n
      const white = bg ? fg / bg : 0
      const i = (y * size + x) * 4
      for (let c = 0; c < 3; c++) rgba[i + c] = Math.round(ACCENT[c] * (1 - white) + 255 * white)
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
