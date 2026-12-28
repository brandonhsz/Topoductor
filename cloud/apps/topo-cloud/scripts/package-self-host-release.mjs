// Turns the standalone build into one folder that runs from any path on this platform (its native
// packages are the ones installed here). pnpm's links become
// absolute junctions on Windows, so every traced package is copied into one flat node_modules.
import { cpSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync } from 'node:fs'
import { join, resolve } from 'node:path'

const app = resolve(import.meta.dirname, '..')
const standalone = join(app, '.next/standalone')
const release = process.argv[2] ? resolve(process.argv[2]) : null
if (!release || existsSync(release)) {
  throw new Error('Usage: node scripts/package-self-host-release.mjs <new folder>')
}
if (!existsSync(join(standalone, 'apps/topo-cloud/server.js'))) {
  throw new Error('Run the build with TOPO_CLOUD_SELF_HOST_BUILD=1 first')
}

const isLink = (path) => lstatSync(path).isSymbolicLink()
const packagesIn = (folder) =>
  readdirSync(folder).flatMap((name) =>
    name.startsWith('@')
      ? readdirSync(join(folder, name)).map((scoped) => `${name}/${scoped}`)
      : name.startsWith('.')
        ? []
        : [name]
  )
const copy = (from, to) => cpSync(from, to, { recursive: true, dereference: true })

const versionOf = (folder) => {
  const manifest = join(folder, 'package.json')
  return existsSync(manifest) ? JSON.parse(readFileSync(manifest, 'utf8')).version : undefined
}

const releaseApp = join(release, 'apps/topo-cloud')
const flat = join(release, 'node_modules')
const store = join(standalone, 'node_modules/.pnpm')
const groups = readdirSync(store)
  .map((entry) => join(store, entry, 'node_modules'))
  .filter((folder) => existsSync(folder))
const versions = new Map()
for (const folder of groups) {
  for (const name of packagesIn(folder)) {
    const from = join(folder, name)
    if (!isLink(from) && !versions.has(name)) {
      versions.set(name, versionOf(from))
      copy(from, join(flat, name))
    }
  }
}
// A package that links to another version than the flat one keeps its own copy beside it.
for (const folder of groups) {
  const names = packagesIn(folder)
  for (const owner of names.filter((name) => !isLink(join(folder, name)))) {
    if (versionOf(join(folder, owner)) !== versions.get(owner)) {
      continue
    }
    for (const name of names.filter((name) => isLink(join(folder, name)))) {
      const target = join(folder, name)
      if (existsSync(target) && versionOf(target) !== versions.get(name)) {
        copy(realpathSync(target), join(flat, owner, 'node_modules', name))
        console.log(`${owner} keeps ${name} ${versionOf(target)} (shared: ${versions.get(name)})`)
      }
    }
  }
}

mkdirSync(releaseApp, { recursive: true })
for (const name of readdirSync(join(standalone, 'apps/topo-cloud'))) {
  // node_modules here only links into the store that was flattened above.
  if (name !== 'node_modules' && name !== '.next') {
    copy(join(standalone, 'apps/topo-cloud', name), join(releaseApp, name))
  }
}
const built = join(standalone, 'apps/topo-cloud/.next')
for (const name of readdirSync(built)) {
  if (name !== 'node_modules') {
    copy(join(built, name), join(releaseApp, '.next', name))
  }
}
// Turbopack's hashed names for external packages: real copies resolve their own imports upwards.
const externals = join(built, 'node_modules')
if (existsSync(externals)) {
  for (const name of packagesIn(externals)) {
    copy(realpathSync(join(externals, name)), join(releaseApp, '.next/node_modules', name))
  }
}
copy(join(app, '.next/static'), join(releaseApp, '.next/static'))
copy(join(app, 'public'), join(releaseApp, 'public'))
console.log(`Packaged ${versions.size} packages into ${release}`)
