import {Buffer as B} from 'buffer'
// The buffer package has no base64url. The product uses it for session tokens.
const show = B.prototype.toString
B.prototype.toString = function (enc, a, b) {
  if (enc === 'base64url') return show.call(this, 'base64', a, b).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')
  return show.call(this, enc, a, b)
}
export const Buffer = B
export const process = {argv: [], env: {}}
