// Runs the unchanged Workproof server inside a service worker. Only /api/* is
// answered here. Everything else is the static site.
import {Buffer} from 'buffer'
import {createServer} from '../server/main.mjs'
import {load, databases} from './shims/sqlite.mjs'
import {files, dirty} from './shims/fs.mjs'
import {PORT, makeRequest, makeResponse} from './shims/http.mjs'

const DIR = '/data', DB = DIR + '/workproof.sqlite'
const authority = '127.0.0.1:' + PORT, origin = 'http://' + authority
let server, cookie = '', ready, queue = Promise.resolve()

const idb = new Promise((resolve, reject) => {
  const open = indexedDB.open('workproof-demo', 1)
  open.onupgradeneeded = () => open.result.createObjectStore('kv')
  open.onsuccess = () => resolve(open.result)
  open.onerror = () => reject(open.error)
})
const store = async (mode, work) => {
  const db = await idb
  return new Promise((resolve, reject) => {
    const tx = db.transaction('kv', mode), result = work(tx.objectStore('kv'))
    tx.oncomplete = () => resolve(result.result)
    tx.onerror = tx.onabort = () => reject(tx.error)
  })
}
const unb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0))

async function start() {
  await load()
  files.clear(); dirty.clear(); databases.clear()
  const saved = await store('readonly', s => s.getAllKeys()).then(async keys => {
    if (!keys.includes('db')) return null
    const read = key => store('readonly', s => s.get(key))
    for (const key of keys) if (key.startsWith('file:')) files.set(key.slice(5), await read(key))
    cookie = (await read('cookie')) || ''
    return {db: await read('db'), demo: await read('demo')}
  })
  let demo
  if (saved) { files.set(DB, saved.db); demo = saved.demo }
  else {
    const fixture = await (await fetch('/fixture.json', {cache: 'no-store'})).json()
    files.set(DB, unb64(fixture.db))
    for (const [name, data] of Object.entries(fixture.media)) files.set(DIR + '/' + name, unb64(data))
    demo = fixture.demo; cookie = ''
    demoData = demo
    await persist(true)
  }
  server = await createServer({dir: DIR, demo})
  demoData = demo
}
let demoData
async function persist(all) {
  const db = [...databases][0]
  const bytes = db ? db.save() : files.get(DB)
  const paths = all ? [...files.keys()] : [...dirty]
  dirty.clear()
  await store('readwrite', s => {
    s.put(bytes, 'db'); s.put(cookie, 'cookie'); s.put(demoData ?? null, 'demo')
    for (const p of paths) {
      if (p === DB) continue
      if (files.has(p)) s.put(files.get(p), 'file:' + p); else s.delete('file:' + p)
    }
    return s.put(true, 'saved')
  })
}

const json = (status, data) => new Response(JSON.stringify(data), {status, headers: {'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store'}})

async function handle(request) {
  try {
    await (ready ??= start())
    const url = new URL(request.url)
    const headers = {}
    request.headers.forEach((v, k) => { headers[k.toLowerCase()] = v })
    delete headers.cookie
    headers.host = authority
    if (request.method !== 'GET') headers.origin = origin
    if (cookie && request.credentials !== 'omit') headers.cookie = 'wp_session=' + cookie
    const body = request.method === 'GET' || request.method === 'HEAD' ? null : new Uint8Array(await request.arrayBuffer())
    if (body) headers['content-length'] = String(body.length)
    const req = makeRequest({method: request.method, url: url.pathname + url.search, headers, body})
    const {res, done} = makeResponse()
    server.handler(req, res)
    const out = await done
    const before = cookie
    const set = out.headers.get('set-cookie')
    if (set) {
      const value = /^wp_session=([^;]*)/.exec(set)?.[1] ?? ''
      cookie = /Max-Age=0/i.test(set) ? '' : value
    }
    if (request.method !== 'GET' || cookie !== before) await persist(false)
    out.headers.delete('set-cookie')
    const nobody = [101, 204, 205, 304].includes(out.status) || request.method === 'HEAD'
    return new Response(nobody ? null : out.body, {status: out.status, headers: Object.fromEntries(out.headers)})
  } catch (error) {
    console.error('Demo server error', error?.message)
    return json(500, {error: 'The request could not be completed.'})
  }
}

self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()))
self.addEventListener('fetch', event => {
  const url = new URL(event.request.url)
  if (url.origin !== location.origin) return
  // Another site can post a form here, but it cannot add this header.
  if (url.pathname === '/__reset' && event.request.method === 'POST' && event.request.headers.get('x-workproof') === '1') {
    event.respondWith(queue = queue.then(async () => {
      await store('readwrite', s => s.clear())
      cookie = ''; ready = undefined; server = undefined
      await (ready = start())
      return json(200, {ok: true})
    }).catch(() => json(500, {error: 'Reset failed'})))
    return
  }
  if (!url.pathname.startsWith('/api/')) return
  const result = queue.then(() => handle(event.request))
  queue = result.catch(() => {})
  event.respondWith(result)
})
