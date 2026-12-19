/** Writes THIRD-PARTY-NOTICES.md from the installed packages. Run `npm run notices` after changing dependencies. */
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const root = join(import.meta.dirname, '..')
const lock = JSON.parse(readFileSync(join(root, 'package-lock.json'), 'utf8')).packages
/** Development dependencies whose code, fonts or styles end up inside the built interface. */
const BUNDLED = ['@fontsource-variable/inter', '@fontsource-variable/jetbrains-mono', '@jitsi/rnnoise-wasm', 'clsx', 'lottie-web', 'lucide-react', 'radix-ui', 'react', 'react-dom', 'react-resizable-panels', 'tailwindcss', 'zustand']
/** Packages that leave the licence out of their package.json. */
const KNOWN = { '@jitsi/rnnoise-wasm': 'Apache-2.0', 'parse-cache-control': 'BSD' }

/** Where Node would find `name` when it is asked for from `from`. */
const locate = (name, from) => {
  for (let at = from; ; at = at.slice(0, Math.max(0, at.lastIndexOf('node_modules') - 1))) {
    const path = `${at ? `${at}/` : ''}node_modules/${name}`
    if (lock[path]) return path
    if (!at) return null
  }
}

const found = new Set()
const queue = [...Object.keys(lock[''].dependencies), ...BUNDLED].map((n) => locate(n, ''))
while (queue.length) {
  const path = queue.pop()
  if (!path || found.has(path)) continue
  found.add(path)
  for (const n of Object.keys({ ...lock[path].dependencies, ...lock[path].optionalDependencies })) if (!n.startsWith('@types/')) queue.push(locate(n, path))
}

const nameOf = (path) => path.slice(path.lastIndexOf('node_modules/') + 13)
const packages = [...found].map((path) => {
  const name = nameOf(path)
  const dir = join(root, path)
  const file = existsSync(dir) && readdirSync(dir).find((f) => /^(licen[cs]e|copying)(\.(md|txt))?$/i.test(f))
  return { name, version: lock[path].version, license: lock[path].license ?? KNOWN[name] ?? 'see its page', text: file ? readFileSync(join(dir, file), 'utf8').replace(/\r\n/g, '\n').trim() : '' }
})
packages.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : a.version < b.version ? -1 : 1))

// One copy of each text, with everything it applies to.
const texts = new Map()
for (const p of packages) if (p.text) texts.set(p.text, [...(texts.get(p.text) ?? []), `${p.name} ${p.version}`])

writeFileSync(
  join(root, 'THIRD-PARTY-NOTICES.md'),
  `${readFileSync(join(root, 'scripts/notices-intro.md'), 'utf8').trim()}

## Packages

| Package | Version | Licence |
| --- | --- | --- |
${packages.map((p) => `| [${p.name}](https://www.npmjs.com/package/${p.name}) | ${p.version} | ${p.license} |`).join('\n')}

## Licence texts

${[...texts].map(([text, names]) => `### ${names.join(', ')}\n\n\`\`\`text\n${text}\n\`\`\``).join('\n\n')}
`
)
const without = packages.filter((p) => !p.text).map((p) => p.name)
console.log(`${packages.length} packages, ${texts.size} licence texts. No licence file in: ${without.join(', ') || 'none'}`)
