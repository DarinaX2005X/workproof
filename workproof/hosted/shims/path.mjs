function normalize(p) {
  const out = []
  for (const part of p.split('/')) {
    if (!part || part === '.') continue
    if (part === '..') out.pop(); else out.push(part)
  }
  return '/' + out.join('/')
}
export const join = (...parts) => normalize(parts.join('/'))
export const resolve = (...parts) => normalize(parts.join('/'))
export const extname = p => { const m = /\.[^./]*$/.exec(p); return m ? m[0] : '' }
export default {join, resolve, extname}
