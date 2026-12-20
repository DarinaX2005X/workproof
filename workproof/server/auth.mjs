import { randomBytes, randomUUID, scrypt, timingSafeEqual, createHash } from 'node:crypto';
import { promisify } from 'node:util';

const derive = promisify(scrypt);
const cookieName = 'wp_session';
const sessionLifetime = 7 * 24 * 60 * 60;
const rateWindow = 10 * 60;
const maxSessions = 12;
const dummySalt = randomBytes(16);
const dummyHash = randomBytes(64);
let deriving = 0;

export function init(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY, handle TEXT UNIQUE NOT NULL,
      salt BLOB NOT NULL, password_hash BLOB NOT NULL
    );
    CREATE TABLE IF NOT EXISTS auth_sessions (
      token_hash TEXT PRIMARY KEY, uid TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      expires INTEGER NOT NULL, created INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS auth_sessions_uid ON auth_sessions(uid);
    CREATE TABLE IF NOT EXISTS auth_attempts (
      bucket TEXT PRIMARY KEY, count INTEGER NOT NULL, expires INTEGER NOT NULL
    );
  `);
}

function now() {
  return Math.floor(Date.now() / 1000);
}

function digest(token) {
  return createHash('sha256').update(token).digest('hex');
}

function getToken(req) {
  const matches = (req.headers.cookie || '').split(';').map(part => part.trim())
    .filter(part => part.startsWith(cookieName + '='));
  if (matches.length !== 1) return null;
  const token = matches[0].slice(cookieName.length + 1);
  return /^[A-Za-z0-9_-]{43}$/.test(token) ? token : null;
}

export function identify({req, db}) {
  const token = getToken(req);
  if (!token) return null;
  return db.prepare('SELECT uid FROM auth_sessions WHERE token_hash = ? AND expires > ?')
    .get(digest(token), now())?.uid ?? null;
}

function setCookie(res, token, lifetime) {
  res.setHeader('Set-Cookie', `${cookieName}=${token}; HttpOnly; SameSite=Strict; Path=/api/; Max-Age=${lifetime}`);
}

function transaction(db, fn) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

function createSession(ctx, user) {
  const {db, req, res} = ctx;
  const token = randomBytes(32).toString('base64url');
  const timestamp = now();
  const previous = getToken(req);
  db.prepare('DELETE FROM auth_sessions WHERE expires <= ?').run(timestamp);
  if (previous) db.prepare('DELETE FROM auth_sessions WHERE token_hash = ?').run(digest(previous));
  db.prepare(`
    DELETE FROM auth_sessions WHERE uid = ? AND token_hash NOT IN (
      SELECT token_hash FROM auth_sessions WHERE uid = ? ORDER BY created DESC, rowid DESC LIMIT ?
    )
  `).run(user.id, user.id, maxSessions - 1);
  db.prepare('INSERT INTO auth_sessions (token_hash,uid,expires,created) VALUES (?,?,?,?)')
    .run(digest(token), user.id, timestamp + sessionLifetime, timestamp);
  setCookie(res, token, sessionLifetime);
}

function credentials(body, fail) {
  if (typeof body?.handle !== 'string' || !/^[a-zA-Z0-9_-]{3,32}$/.test(body.handle)) {
    fail(400, 'Username must contain 3 to 32 letters, numbers, underscores or hyphens.');
  }
  if (typeof body.password !== 'string' || body.password.length < 12 || body.password.length > 256) {
    fail(400, 'Password must contain 12 to 256 characters.');
  }
  return {handle: body.handle.toLowerCase(), password: body.password};
}

function takeAttempt(ctx, handle) {
  const {db, req, fail} = ctx;
  const timestamp = now();
  const source = req.socket?.remoteAddress || 'local';
  const allowed = transaction(db, () => {
    db.prepare('DELETE FROM auth_attempts WHERE expires <= ?').run(timestamp);
    const buckets = [['source:' + source, 50], ['handle:' + handle, 8]];
    for (const [bucket, limit] of buckets) {
      const count = db.prepare('SELECT count FROM auth_attempts WHERE bucket = ?').get(bucket)?.count || 0;
      if (count >= limit) return false;
    }
    for (const [bucket] of buckets) {
      db.prepare(`
        INSERT INTO auth_attempts (bucket,count,expires) VALUES (?,1,?)
        ON CONFLICT(bucket) DO UPDATE SET count = count + 1
      `).run(bucket, timestamp + rateWindow);
    }
    return true;
  });
  if (!allowed) fail(429, 'Too many attempts. Try again in ten minutes.');
}

async function hashPassword(password, salt, fail) {
  if (deriving >= 4) fail(429, 'Sign-in is busy. Try again shortly.');
  deriving++;
  try {
    return await derive(password, salt, 64, {N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024});
  } finally {
    deriving--;
  }
}

export async function handle(ctx) {
  const {db, uid, req, res, path, method, read, send, fail} = ctx;
  if (method === 'GET' && path === '/api/session') {
    const user = uid ? db.prepare('SELECT id,handle FROM users WHERE id = ?').get(uid) ?? null : null;
    send(200, {user});
    return true;
  }
  if (method === 'POST' && path === '/api/logout') {
    const token = getToken(req);
    if (token) db.prepare('DELETE FROM auth_sessions WHERE token_hash = ?').run(digest(token));
    setCookie(res, '', 0);
    send(200, {ok: true});
    return true;
  }
  if (method !== 'POST' || !['/api/login', '/api/register'].includes(path)) return false;
  const {handle, password} = credentials(await read(8192), fail);
  takeAttempt(ctx, handle);
  let user;
  if (path === '/api/register') {
    const salt = randomBytes(16);
    const hash = await hashPassword(password, salt, fail);
    user = {id: randomUUID(), handle};
    transaction(db, () => {
      const inserted = db.prepare('INSERT INTO users (id,handle,salt,password_hash) VALUES (?,?,?,?) ON CONFLICT(handle) DO NOTHING')
        .run(user.id, handle, salt, hash);
      if (inserted.changes !== 1) fail(409, 'Username is unavailable.');
      createSession(ctx, user);
      db.prepare('DELETE FROM auth_attempts WHERE bucket = ?').run('handle:' + handle);
    });
  } else {
    const existing = db.prepare('SELECT id,handle,salt,password_hash FROM users WHERE handle = ?').get(handle);
    const actual = await hashPassword(password, existing?.salt ?? dummySalt, fail);
    const matches = timingSafeEqual(actual, existing?.password_hash ?? dummyHash);
    if (!matches || !existing) fail(401, 'Username or password is incorrect.');
    user = {id: existing.id, handle: existing.handle};
    transaction(db, () => {
      createSession(ctx, user);
      db.prepare('DELETE FROM auth_attempts WHERE bucket = ?').run('handle:' + handle);
    });
  }
  send(path === '/api/register' ? 201 : 200, user);
  return true;
}
