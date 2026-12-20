import init from 'sql.js/dist/sql-wasm-browser.js'
import wasm from 'sql.js/dist/sql-wasm-browser.wasm'
import {files} from './fs.mjs'
import {resolve} from './path.mjs'

export const ready = init({wasmBinary: wasm})
let SQL
export const load = async () => { SQL = await ready }
export const databases = new Set()

// Wraps sql.js with the part of node:sqlite that Workproof uses.
const bind = values => {
  if (values.length === 1 && values[0] && typeof values[0] === 'object' && !(values[0] instanceof Uint8Array)) {
    return Object.fromEntries(Object.entries(values[0]).map(([k, v]) => [/^[:$@]/.test(k) ? k : ':' + k, v]))
  }
  return values.map(v => v === undefined ? null : v)
}
export class DatabaseSync {
  constructor(path) {
    this.path = resolve(path)
    this.raw = new SQL.Database(files.get(this.path))
    this.raw.exec('PRAGMA foreign_keys=ON')
    databases.add(this)
  }
  exec(sql) { this.raw.exec(sql) }
  close() { databases.delete(this); this.raw.close() }
  // export() closes and reopens the connection in sql.js, which resets pragmas.
  save() {
    const bytes = this.raw.export()
    this.raw.exec('PRAGMA foreign_keys=ON')
    return bytes
  }
  prepare(sql) {
    const raw = this.raw
    const query = (values, one) => {
      const st = raw.prepare(sql), rows = []
      try {
        st.bind(bind(values))
        while (st.step()) {
          const row = st.getAsObject()
          if (one) return row
          rows.push(row)
        }
        return one ? undefined : rows
      } finally { st.free() }
    }
    return {get: (...a) => query(a, true), all: (...a) => query(a, false),
      run: (...a) => { raw.run(sql, bind(a)); return {changes: raw.getRowsModified(), lastInsertRowid: 0} }}
  }
}
