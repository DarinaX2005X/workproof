// Builds the static site into a staging folder outside the repository.
// Usage: node prepare.mjs <empty-folder>
import {build} from 'esbuild'
import {mkdtemp, rm, readFile, writeFile, mkdir, cp, readdir} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {resolve, join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {DatabaseSync} from 'node:sqlite'

const here = fileURLToPath(new URL('./', import.meta.url))
const product = resolve(here, '..')
const dest = resolve(process.argv[2] || '')
if (!process.argv[2]) throw Error('Pass an empty staging folder outside the repository.')
if (dest.startsWith(resolve(product, '..'))) throw Error('The staging folder must be outside the repository.')
if ((await readdir(dest).catch(() => [])).some(n => !['.vercel'].includes(n))) throw Error('Choose an empty staging folder.')
const pub = join(dest, 'public')
await mkdir(pub, {recursive: true})

// 1. Fixture: the project's own demo seed, run into a temporary folder.
const {startDemo} = await import(new URL('../demo.mjs', import.meta.url))
const tmp = await mkdtemp(join(tmpdir(), 'workproof-fixture-'))
let fixture
try {
  const {server, demo} = await startDemo({dir: join(tmp, 'seed')})
  await new Promise(done => { server.close(done); server.closeAllConnections() })
  const file = join(tmp, 'seed', 'workproof.sqlite')
  const db = new DatabaseSync(file)
  db.exec('DELETE FROM auth_sessions; DELETE FROM auth_attempts; PRAGMA journal_mode=DELETE; VACUUM')
  db.close()
  const media = {}
  const mediaDir = join(tmp, 'seed', 'portfolio-media')
  for (const name of await readdir(mediaDir).catch(() => [])) media['portfolio-media/' + name] = (await readFile(join(mediaDir, name))).toString('base64')
  fixture = {db: (await readFile(file)).toString('base64'), media, demo}
} finally { await rm(tmp, {recursive: true, force: true}) }
await writeFile(join(pub, 'fixture.json'), JSON.stringify(fixture))

// 2. The worker: the product's server, with Node modules swapped for browser shims.
const shim = n => join(here, 'shims', n)
const alias = {}
for (const [names, file] of [[['http'], 'http.mjs'], [['sqlite'], 'sqlite.mjs'], [['crypto'], 'crypto.mjs'], [['fs'], 'fs.mjs'],
  [['fs/promises'], 'fspromises.mjs'], [['path'], 'path.mjs'], [['url'], 'url.mjs'], [['util'], 'util.mjs'], [['stream/promises'], 'stream.mjs']]) {
  for (const n of names) { alias['node:' + n] = shim(file); alias[n] = shim(file) }
}
alias.os = alias.net = alias.events = alias['node:fs']
// main.mjs ends with a command-line launcher that uses top-level await. Drop only that tail.
const withoutLauncher = {name: 'no-launcher', setup(b) {
  b.onLoad({filter: /server[\\/]main\.mjs$/}, async ({path}) => {
    const text = await readFile(path, 'utf8'), at = text.indexOf('if(process.argv[1]')
    if (at < 0) throw Error('The launcher block in main.mjs moved')
    return {contents: text.slice(0, at), loader: 'js'}
  })
}}
await build({
  plugins: [withoutLauncher], entryPoints: [join(here, 'sw.mjs')], outfile: join(pub, 'sw.js'), bundle: true, minify: true, format: 'iife',
  platform: 'browser', target: 'es2022', alias, inject: [shim('globals.mjs')], loader: {'.wasm': 'binary'},
  define: {'import.meta.url': JSON.stringify('file:///app/server/main.mjs')}, legalComments: 'none', logLevel: 'warning'
})
for (const f of ['boot.js', 'hosted.js']) {
  await build({entryPoints: [join(here, f)], outfile: join(pub, f), minify: true, bundle: false, logLevel: 'warning'})
}
await cp(join(here, 'hosted.css'), join(pub, 'hosted.css'))

// 3. Static pages, exactly the files serve() in main.mjs would answer.
await cp(join(product, 'web'), pub, {recursive: true})
const proof = ['core.mjs', 'share.mjs', 'check/index.html', 'check/check.mjs', 'studio/index.html', 'studio/studio.css', 'studio/issuer.css', 'studio/holder.css',
  'studio/studio.mjs', 'studio/issuer.mjs', 'studio/holder.mjs', 'studio/vault.mjs', 'reader/index.html', 'reader/reader.css', 'reader/reader.mjs', 'reader/exchange.mjs']
for (const f of proof) {
  await mkdir(join(pub, 'proof', f, '..'), {recursive: true})
  await cp(join(product, 'proof', f), join(pub, 'proof', f)).catch(e => { if (e.code !== 'ENOENT') throw e })
}
let html = await readFile(join(pub, 'index.html'), 'utf8')
html = html.replace(/<script[^>]*src="\/[^"]+"[^>]*><\/script>\n?/g, '')
  .replace('</head>', ['look', 'landing', 'names', 'identity', 'projecteditor', 'gallery', 'people', 'jobs', 'app', 'hosted']
    .map(n => `<link rel="preload" as="script" href="/${n}.js">\n`).join('') +
    ['/confirmations.mjs', '/proof/core.mjs', '/proof/share.mjs', '/proof/studio/vault.mjs'].map(n => `<link rel="modulepreload" href="${n}">\n`).join('') +
    '<link rel="stylesheet" href="/hosted.css">\n<script src="/boot.js"></script>\n</head>')
await writeFile(join(pub, 'index.html'), html)

// 4. Hosting: the product's own policy, plus what the worker and SQLite need.
const csp = "default-src 'self'; object-src 'none'; frame-ancestors 'none'; form-action 'self'; base-uri 'none'; img-src 'self' data: blob:; media-src 'self' blob:; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self'; style-src 'self'; connect-src 'self' https://light.zcash.me"
const page = '/index.html'
const rewrites = ['/profile', '/post', '/jobs', '/jobs/:id', '/people', '/people/:id', '/portfolio', '/portfolio/:id'].map(source => ({source, destination: page}))
await writeFile(join(dest, 'vercel.json'), JSON.stringify({
  framework: null, installCommand: '', buildCommand: '', outputDirectory: 'public', cleanUrls: false,
  rewrites,
  headers: [
    {source: '/(.*)', headers: [
      {key: 'Content-Security-Policy', value: csp}, {key: 'X-Content-Type-Options', value: 'nosniff'},
      {key: 'Referrer-Policy', value: 'no-referrer'}, {key: 'X-Frame-Options', value: 'DENY'}]},
    {source: '/sw.js', headers: [{key: 'Cache-Control', value: 'no-cache'}, {key: 'Service-Worker-Allowed', value: '/'}]}
  ]
}, null, 2))
console.log('Static demo staged at', dest)
