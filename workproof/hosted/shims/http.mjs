import {Buffer} from 'buffer'
export const PORT = 4271
const noop = () => {}
export function createServer(options, handler) {
  return {handler, listen: noop, once: noop, on: noop, close: noop, address: () => ({port: PORT})}
}
// A request as the handler sees it from Node: lower-case headers, async iterable body.
export function makeRequest({method, url, headers, body}) {
  const chunks = body && body.length ? [Buffer.from(body)] : []
  const iterate = async function* () { yield* chunks }
  return {method, url, headers, socket: {}, resume: noop,
    [Symbol.asyncIterator]: iterate, iterator: () => iterate()}
}
export function makeResponse() {
  const headers = new Map(), body = []
  let resolve, reject
  const done = new Promise((a, b) => { resolve = a; reject = b })
  const res = {statusCode: 200, headersSent: false, destroyed: false, writableEnded: false,
    setHeader: (k, v) => { headers.set(k.toLowerCase(), String(v)) },
    getHeader: k => headers.get(k.toLowerCase()),
    writeHead(code, h = {}) {
      res.statusCode = code
      for (const [k, v] of Object.entries(h)) headers.set(k.toLowerCase(), String(v))
      res.headersSent = true
      return res
    },
    write(chunk) { res.headersSent = true; body.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk); return true },
    end(chunk) {
      if (chunk) res.write(chunk)
      res.headersSent = true; res.writableEnded = true
      resolve({status: res.statusCode, headers, body: Buffer.concat(body)})
    },
    destroy(error) { res.destroyed = true; reject(error || Error('Response destroyed')) },
    on: noop, once: noop, emit: noop}
  return {res, done}
}
export default {createServer, PORT}
