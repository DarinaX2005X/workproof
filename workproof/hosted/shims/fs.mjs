import {Buffer} from 'buffer'
import {join, resolve} from './path.mjs'
// Uploaded media lives in memory. The worker copies changed files to IndexedDB.
export const files = new Map()
export const dirty = new Set()
const key = p => resolve(p)
const missing = () => Object.assign(Error('No such file'), {code: 'ENOENT'})
export const mkdir = async () => {}
export const readFile = async p => { const f = files.get(key(p)); if (!f) throw missing(); return Buffer.from(f) }
export async function writeFile(p, data, o) {
  if (o?.flag === 'wx' && files.has(key(p))) throw Object.assign(Error('File exists'), {code: 'EEXIST'})
  files.set(key(p), new Uint8Array(data)); dirty.add(key(p))
}
export const unlink = async p => { if (!files.delete(key(p))) throw missing(); dirty.add(key(p)) }
export const stat = async p => { const f = files.get(key(p)); if (!f) throw missing(); return {size: f.length, isFile: () => true} }
export function createReadStream(p, {start = 0, end} = {}) {
  const f = files.get(key(p)); if (!f) throw missing()
  const part = Buffer.from(f.subarray(start, end === undefined ? undefined : end + 1))
  return {async *[Symbol.asyncIterator]() { if (part.length) yield part }}
}
export const readFileSync = () => { throw missing() }
export const existsSync = () => false
export default {mkdir, readFile, writeFile, unlink, stat, createReadStream, readFileSync, existsSync}
