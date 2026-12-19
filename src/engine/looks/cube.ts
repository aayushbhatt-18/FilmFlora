import { LUT_SIZE, type Lut3D } from './grade'

/** Reads and writes the .cube LUT format (3D and 1D tables, DOMAIN_MIN/MAX). */

export interface CubeFile extends Lut3D {
  title?: string
}

const MAX_SIZE = 65

export function parseCube(text: string): CubeFile {
  let title: string | undefined
  let size3 = 0
  let size1 = 0
  let min = [0, 0, 0]
  let max = [1, 1, 1]
  const values: number[] = []
  const lines = text.replace(/^\uFEFF/, '').split(/\r\n|\r|\n/)
  for (let n = 0; n < lines.length; n++) {
    const line = lines[n].replace(/#.*/, '').trim()
    if (!line) continue
    const fail = (why: string): never => {
      throw new Error(`Line ${n + 1}: ${why}`)
    }
    const parts = line.split(/\s+/)
    const key = parts[0].toUpperCase()
    if (key === 'TITLE') title = line.slice(5).trim().replace(/^"|"$/g, '')
    else if (key === 'LUT_3D_SIZE') size3 = Number(parts[1])
    else if (key === 'LUT_1D_SIZE') size1 = Number(parts[1])
    else if (key === 'DOMAIN_MIN') min = parts.slice(1, 4).map(Number)
    else if (key === 'DOMAIN_MAX') max = parts.slice(1, 4).map(Number)
    else if (key === 'LUT_3D_INPUT_RANGE' || key === 'LUT_1D_INPUT_RANGE') {
      min = [Number(parts[1]), Number(parts[1]), Number(parts[1])]
      max = [Number(parts[2]), Number(parts[2]), Number(parts[2])]
    } else if (/^[-+.\d]/.test(parts[0])) {
      if (parts.length < 3) fail('expected three numbers')
      for (let i = 0; i < 3; i++) {
        const v = Number(parts[i])
        if (!Number.isFinite(v)) fail(`"${parts[i]}" is not a number`)
        values.push(v)
      }
    }
    // Any other keyword is vendor metadata: ignored.
  }
  if (![...min, ...max].every(Number.isFinite) || min.length !== 3 || max.length !== 3 || max.some((v, i) => v <= min[i])) throw new Error('The LUT has an invalid input domain')
  const plain = min.every((v) => v === 0) && max.every((v) => v === 1)

  if (size3) {
    if (!Number.isInteger(size3) || size3 < 2 || size3 > 256) throw new Error(`Unsupported LUT size ${size3}`)
    if (values.length !== size3 ** 3 * 3) throw new Error(`Expected ${size3 ** 3} colours, found ${Math.floor(values.length / 3)}`)
    const lut: Lut3D = { size: size3, data: Float32Array.from(values) }
    // Very fine grids and unusual domains are resampled to what the GPU path expects.
    return { title, ...(plain && size3 <= MAX_SIZE ? lut : resample(lut, Math.min(size3, MAX_SIZE), min, max)) }
  }
  if (size1) {
    if (!Number.isInteger(size1) || size1 < 2 || size1 > 65536) throw new Error(`Unsupported LUT size ${size1}`)
    if (values.length !== size1 * 3) throw new Error(`Expected ${size1} colours, found ${Math.floor(values.length / 3)}`)
    const curve = (v: number, ch: number) => {
      const x = Math.min(1, Math.max(0, (v - min[ch]) / (max[ch] - min[ch]))) * (size1 - 1)
      const i = Math.min(size1 - 2, Math.floor(x))
      return values[i * 3 + ch] + (values[(i + 1) * 3 + ch] - values[i * 3 + ch]) * (x - i)
    }
    const n = LUT_SIZE
    const data = new Float32Array(n ** 3 * 3)
    let o = 0
    for (let b = 0; b < n; b++)
      for (let g = 0; g < n; g++)
        for (let r = 0; r < n; r++) {
          data[o++] = curve(r / (n - 1), 0)
          data[o++] = curve(g / (n - 1), 1)
          data[o++] = curve(b / (n - 1), 2)
        }
    return { title, size: n, data }
  }
  throw new Error('This is not a .cube LUT (no LUT_3D_SIZE or LUT_1D_SIZE)')
}

function resample(lut: Lut3D, size: number, min: number[], max: number[]): Lut3D {
  const n = lut.size
  const data = new Float32Array(size ** 3 * 3)
  const pos = (i: number, ch: number) => Math.min(1, Math.max(0, (i / (size - 1) - min[ch]) / (max[ch] - min[ch]))) * (n - 1)
  let o = 0
  for (let b = 0; b < size; b++)
    for (let g = 0; g < size; g++)
      for (let r = 0; r < size; r++) {
        const p = [pos(r, 0), pos(g, 1), pos(b, 2)]
        const i = p.map((v) => Math.min(n - 2, Math.floor(v)))
        const f = p.map((v, k) => v - i[k])
        for (let ch = 0; ch < 3; ch++) {
          let sum = 0
          for (let k = 0; k < 8; k++) {
            const d = [k & 1, (k >> 1) & 1, k >> 2]
            const w = d.reduce((acc, on, a) => acc * (on ? f[a] : 1 - f[a]), 1)
            sum += w * lut.data[((i[2] + d[2]) * n * n + (i[1] + d[1]) * n + i[0] + d[0]) * 3 + ch]
          }
          data[o++] = sum
        }
      }
  return { size, data }
}

export function writeCube(lut: Lut3D, title: string): string {
  const rows = [`TITLE "${title.replace(/"/g, "'")}"`, `LUT_3D_SIZE ${lut.size}`]
  for (let i = 0; i < lut.data.length; i += 3) rows.push(`${lut.data[i].toFixed(6)} ${lut.data[i + 1].toFixed(6)} ${lut.data[i + 2].toFixed(6)}`)
  return rows.join('\n') + '\n'
}
