import assert from 'node:assert/strict';
import {test} from 'node:test';
import {DatabaseSync} from 'node:sqlite';
import {init, identify, handle} from '../server/auth.mjs';

const password = 'a strong passphrase';

function setup(t) {
  const db = new DatabaseSync(':memory:');
  init(db);
  t.after(() => db.close());
  async function request(path, body, cookie, source = 'local') {
    let result = null;
    const req = { headers: {cookie}, socket: {remoteAddress: source} };
    const res = { setHeader(key, value) {
      if (key === 'Set-Cookie') result = {cookie: value};
    }};
    const ctx = {
      db, req, res, uid: identify({db, req}), path: '/api/' + path,
      method: path === 'session' ? 'GET' : 'POST',
      read: async () => body,
      send(status, data) { result = {...result, status, data}; },
      fail(status, message) { throw Object.assign(new Error(message), {status}); }
    };
    try {
      assert.equal(await handle(ctx), true);
      return result;
    } catch (err) {
      if (!err.status) throw err;
      return {status: err.status};
    }
  }
  return {db, request};
}

test('registration, independent sessions, logout and expiry', async t => {
  const {db, request} = setup(t);
  const a = await request('register', {handle: 'Alice', password});
  const b = await request('register', {handle: 'Bob', password});
  assert.equal(a.status, 201);
  assert.equal(a.data.handle, 'alice');
  assert.equal(b.status, 201);
  assert.notEqual(a.data.id, b.data.id);
  assert.match(a.cookie, /HttpOnly; SameSite=Strict; Path=\//);
  assert.equal((await request('session', null, a.cookie)).data.user.id, a.data.id);
  assert.equal((await request('session', null, b.cookie)).data.user.id, b.data.id);
  assert.equal((await request('session')).data.user, null);
  assert.equal((await request('session', null, 'wp_session=invalid')).data.user, null);
  const original = db.prepare('SELECT salt,password_hash FROM users').all();
  assert.notDeepEqual(original[0].salt, original[1].salt);
  assert.notDeepEqual(original[0].password_hash, original[1].password_hash);
  assert.ok(!db.prepare('SELECT token_hash FROM auth_sessions').all().some(item => a.cookie.includes(item.token_hash)));
  assert.equal((await request('logout', null, a.cookie)).status, 200);
  assert.equal((await request('session', null, a.cookie)).data.user, null);
  assert.equal((await request('session', null, b.cookie)).data.user.id, b.data.id);
  db.prepare('UPDATE auth_sessions SET expires = 0').run();
  assert.equal((await request('session', null, b.cookie)).data.user, null);
});

test('validation, duplicate usernames, failed login and rotation', async t => {
  const {request} = setup(t);
  assert.equal((await request('register', {handle: 'bad name', password})).status, 400);
  assert.equal((await request('register', {handle: 'alice', password:'short'})).status, 400);
  const a = await request('register', {handle: 'Alice', password});
  assert.equal((await request('register', {handle: 'ALICE', password})).status, 409);
  assert.equal((await request('login', {handle: 'Alice', password: 'incorrect password'})).status, 401);
  assert.equal((await request('login', {handle: 'unknown', password})).status, 401);
  const renewed = await request('login', {handle: 'ALICE', password}, a.cookie);
  assert.equal(renewed.status, 200);
  assert.deepEqual(renewed.data, a.data);
  assert.notEqual(renewed.cookie, a.cookie);
  assert.equal((await request('session', null, a.cookie)).data.user, null);
  assert.equal((await request('session', null, renewed.cookie)).data.user.id, a.data.id);
});

test('failed authentication is rate-limited across source addresses', async t => {
  const {request} = setup(t);
  for (let n = 0; n < 8; n++) {
    const result = await request('login', {handle: 'unknown', password}, null, String(n));
    assert.equal(result.status, 401);
  }
  assert.equal((await request('login', {handle: 'unknown', password}, null, 'other')).status, 429);
});
