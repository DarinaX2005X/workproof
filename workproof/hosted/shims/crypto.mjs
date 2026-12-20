import {Buffer} from 'buffer'
import {sha256} from '@noble/hashes/sha256'
import {scryptAsync} from '@noble/hashes/scrypt'
export const randomBytes = n => Buffer.from(crypto.getRandomValues(new Uint8Array(n)))
export const randomUUID = () => crypto.randomUUID()
export const createHash = name => {
  if (name !== 'sha256') throw Error('Unsupported hash')
  const h = sha256.create()
  return {update(v) { h.update(typeof v === 'string' ? new TextEncoder().encode(v) : v); return this },
    digest: enc => { const out = Buffer.from(h.digest()); return enc ? out.toString(enc) : out }}
}
export function scrypt(password, salt, keylen, options, cb) {
  scryptAsync(password, salt, {N: options.N, r: options.r, p: options.p, dkLen: keylen})
    .then(key => cb(null, Buffer.from(key)), cb)
}
export function timingSafeEqual(a, b) {
  if (a.length !== b.length) throw new RangeError('Input buffers must have the same byte length')
  let diff = 0
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i]
  return diff === 0
}
export default {randomBytes, randomUUID, createHash, scrypt, timingSafeEqual}
