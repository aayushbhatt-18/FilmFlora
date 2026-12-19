/**
 * Reduces a densely sampled movement to the samples that matter: straight
 * lines between the kept ones stay within `tolerance` (per value) everywhere.
 * Ramer–Douglas–Peucker over time. Returns the indices to keep.
 */
export function simplifyPath(times: readonly number[], values: readonly (readonly number[])[], tolerance: readonly number[]): number[] {
  const n = times.length
  if (n <= 2) return times.map((_, i) => i)
  const keep = new Set([0, n - 1])
  const stack: [number, number][] = [[0, n - 1]]
  while (stack.length) {
    const [a, b] = stack.pop()!
    if (b - a < 2) continue
    let worst = 1
    let at = -1
    const span = times[b] - times[a]
    for (let i = a + 1; i < b; i++) {
      const p = span > 0 ? (times[i] - times[a]) / span : 0
      let e = 0
      for (let k = 0; k < tolerance.length; k++) e = Math.max(e, Math.abs(values[i][k] - (values[a][k] + (values[b][k] - values[a][k]) * p)) / tolerance[k])
      if (e > worst) {
        worst = e
        at = i
      }
    }
    if (at < 0) continue
    keep.add(at)
    stack.push([a, at], [at, b])
  }
  return [...keep].sort((x, y) => x - y)
}
