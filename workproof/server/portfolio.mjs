import { randomUUID } from 'node:crypto';
import { mkdir, writeFile, unlink, stat } from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { readFile } from 'node:fs/promises';
import { withoutMetadata } from './images.mjs';
import { hiddenIn } from '../proof/core.mjs';

const avatars = new Set(['ari', 'roan', 'linn', 'mika', 'tai', 'noa']);
const mediaTypes = new Set(['image/png', 'image/jpeg', 'image/webp', 'video/mp4', 'video/webm']);
const pendingLifetime = 24 * 60 * 60 * 1000;
const uuid = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const mediaPattern = new RegExp('^/api/media/(' + uuid + ')$');
const peoplePattern = new RegExp('^/api/people/(' + uuid + ')$');
const projectPattern = new RegExp('^/api/projects/(' + uuid + ')$');

export function init(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS profiles (
      uid TEXT PRIMARY KEY,
      alias TEXT NOT NULL COLLATE NOCASE UNIQUE,
      role TEXT NOT NULL, bio TEXT NOT NULL, skills TEXT NOT NULL,
      avatar TEXT NOT NULL, visible INTEGER NOT NULL, showName INTEGER NOT NULL, zns TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS portfolio_media (
      id TEXT PRIMARY KEY, uid TEXT NOT NULL, type TEXT NOT NULL, bytes INTEGER NOT NULL,
      uploaded_at INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS portfolio_projects (
      id TEXT PRIMARY KEY, uid TEXT NOT NULL, title TEXT NOT NULL,
      description TEXT NOT NULL, image TEXT NOT NULL, video TEXT NOT NULL, visible INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS portfolio_projects_uid ON portfolio_projects(uid);
  `);
  if (!db.prepare('PRAGMA table_info(profiles)').all().some(column => column.name === 'nameFixed')) {
    db.exec('ALTER TABLE profiles ADD COLUMN nameFixed INTEGER NOT NULL DEFAULT 0');
  }
  if (!db.prepare('PRAGMA table_info(portfolio_media)').all().some(column => column.name === 'uploaded_at')) {
    db.exec('ALTER TABLE portfolio_media ADD COLUMN uploaded_at INTEGER NOT NULL DEFAULT 0');
    db.prepare('UPDATE portfolio_media SET uploaded_at=?').run(Date.now());
  }
  // Images stored before metadata was removed on upload stay 0 and are cleaned when read.
  if (!db.prepare('PRAGMA table_info(portfolio_media)').all().some(column => column.name === 'clean')) {
    db.exec('ALTER TABLE portfolio_media ADD COLUMN clean INTEGER NOT NULL DEFAULT 0');
  }
}

function transaction(db, work) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = work();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

// Exactly the names the wallet accepts, see isName in src/components/workproof.
export const payableName = name => /^[a-z0-9]{1,62}\.zcash$/.test(name);

// The only way two names are compared. Case, spacing, full-width letters and
// invisible characters make no difference.
export function nameKey(name) {
  return name.normalize('NFKC').replace(/[\p{Cf}\p{Cc}]/gu,'').toUpperCase().toLowerCase()
    .normalize('NFKC').replace(/\s+/gu,' ').trim();
}
// Jobs, applications and signed confirmations carry the name from here on.
export function fixName(db, uid) {
  db.prepare('UPDATE profiles SET nameFixed=1 WHERE uid=?').run(uid);
}

export function getProfile(db, uid, scope = 'public') {
  const row = db.prepare('SELECT alias,role,bio,skills,avatar,visible,showName,zns,nameFixed FROM profiles WHERE uid=?').get(uid);
  if (!row || (scope === 'public' && !row.visible)) return null;
  const {nameFixed,...profile} = row;
  return {
    ...profile,
    ...(scope === 'owner' ? {nameFixed:Boolean(nameFixed) && !hiddenIn(row.alias)} : {}),
    skills: JSON.parse(row.skills),
    visible: Boolean(row.visible),
    showName: Boolean(row.showName),
    zns: scope === 'owner' || row.showName ? row.zns : '',
  };
}

// Nobody checks who owns a payment name. When several profiles show the same one,
// at most one of them can be right, so each of them says so.
function publicProfile(db, uid) {
  const profile = getProfile(db,uid);
  if (profile?.zns) profile.nameShared = db.prepare(
    'SELECT COUNT(*) AS n FROM profiles WHERE visible=1 AND showName=1 AND zns=?').get(profile.zns).n > 1;
  return profile;
}

function projects(db, uid, owner = false) {
  return db.prepare('SELECT id,title,description,image,video,visible FROM portfolio_projects WHERE uid=? AND (visible=1 OR ?=1) ORDER BY rowid DESC').all(uid, Number(owner)).map(row => ({ ...row, visible: Boolean(row.visible) }));
}

function trimmed(ctx, value, name, max, minimum = 0) {
  if (typeof value !== 'string') ctx.fail(400, 'Invalid ' + name);
  const text = value.trim();
  if (text.length < minimum || text.length > max || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(text)) ctx.fail(400, 'Invalid ' + name);
  return text;
}

function bool(ctx, value, name) {
  if (typeof value !== 'boolean') ctx.fail(400, 'Invalid ' + name);
  return Number(value);
}

function jpegDimensions(bytes) {
  let offset = 2;
  while (offset + 4 <= bytes.length && bytes[offset] === 0xff) {
    const marker = bytes[offset + 1];
    offset += 2;
    if (marker === 0xd9 || marker === 0xda) return null;
    if (marker === 0xff) { offset--; continue; }
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
    const length = bytes.readUInt16BE(offset);
    if (length < 2 || offset + length > bytes.length) return null;
    if ([0xc0,0xc1,0xc2,0xc3,0xc5,0xc6,0xc7,0xc9,0xca,0xcb,0xcd,0xce,0xcf].includes(marker)) {
      return length >= 8 ? [bytes.readUInt16BE(offset + 5), bytes.readUInt16BE(offset + 3)] : null;
    }
    offset += length;
  }
  return null;
}

function signature(type, bytes) {
  if (type === 'image/jpeg') return bytes.length >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes.at(-2) === 0xff && bytes.at(-1) === 0xd9 && !!jpegDimensions(bytes);
  if (type === 'image/png') return bytes.length >= 24 && bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])) && bytes.toString('ascii',12,16) === 'IHDR';
  if (type === 'image/webp') return bytes.length >= 16 && bytes.toString('ascii',0,4) === 'RIFF' && bytes.toString('ascii',8,12) === 'WEBP' && ['VP8 ', 'VP8L', 'VP8X'].includes(bytes.toString('ascii',12,16));
  if (type === 'video/mp4') return bytes.length >= 16 && bytes.toString('ascii',4,8) === 'ftyp' && bytes.readUInt32BE(0) >= 16 && bytes.readUInt32BE(0) <= bytes.length;
  return type === 'video/webm' && bytes.length >= 8 && bytes.subarray(0,4).equals(Buffer.from([0x1a,0x45,0xdf,0xa3])) && bytes.subarray(0,256).includes(Buffer.from('webm'));
}

function validateAvatar(ctx, avatar) {
  if (avatars.has(avatar)) return avatar;
  if (typeof avatar !== 'string' || avatar.length > 260000 || !/^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/.test(avatar)) ctx.fail(400, 'Invalid avatar');
  const encoded = avatar.slice('data:image/jpeg;base64,'.length);
  const image = Buffer.from(encoded, 'base64');
  if (image.toString('base64') !== encoded || !signature('image/jpeg', image)) ctx.fail(400, 'Avatar must be a JPEG');
  // The page sends 512 pixels. Pictures saved earlier are 320.
  const [width, height] = jpegDimensions(image);
  if (width !== height || ![320, 512].includes(width)) ctx.fail(400, 'Avatar must be a 512 × 512 JPEG');
  return avatar;
}

function validateProfile(ctx, body) {
  const alias = trimmed(ctx, body.alias, 'alias', 32, 1);
  // A confirmation is signed with this name, so it has to meet the same rule.
  const joined = hiddenIn(alias);
  if (joined) ctx.fail(400, `Leave ${joined} out of the name. Confirmations cannot be signed with invisible characters, and some combined emoji contain one.`);
  const role = trimmed(ctx, body.role, 'role', 80);
  const bio = trimmed(ctx, body.bio, 'bio', 800);
  if (!Array.isArray(body.skills) || body.skills.length < 1 || body.skills.length > 12) ctx.fail(400, 'Enter 1–12 skills');
  const skills = body.skills.map(skill => trimmed(ctx, skill, 'skill', 50, 1));
  if (new Set(skills.map(skill => skill.toLowerCase())).size !== skills.length) ctx.fail(400, 'Duplicate skills');
  const zns = trimmed(ctx, body.zns ?? '', 'ZNS name', 100);
  if (zns && !payableName(zns)) ctx.fail(400, 'Enter a .zcash name with lowercase letters and digits only. Zingo does not accept others.');
  return { alias, role, bio, skills, avatar: validateAvatar(ctx, body.avatar), visible: bool(ctx, body.visible, 'visibility'), showName: bool(ctx, body.showName, 'name visibility'), zns };
}

function mediaReference(ctx, value, type) {
  if (value === '' || value === undefined) return '';
  if (typeof value !== 'string') ctx.fail(400, 'Invalid media reference');
  const id = mediaPattern.exec(value)?.[1];
  const media = id && ctx.db.prepare('SELECT uid,type FROM portfolio_media WHERE id=?').get(id);
  if (!media || media.uid !== ctx.uid || !media.type.startsWith(type + '/')) ctx.fail(400, 'Invalid media reference');
  return value;
}

function validateProject(ctx, body) {
  const title = trimmed(ctx, body.title, 'title', 100, 1);
  const description = trimmed(ctx, body.description ?? '', 'description', 4000);
  const image = mediaReference(ctx, body.image, 'image');
  const video = mediaReference(ctx, body.video, 'video');
  if (!description && !image && !video) ctx.fail(400, 'Add a description or media');
  return { title, description, image, video, visible: bool(ctx, body.visible, 'visibility') };
}

function mediaDir(ctx) { return join(ctx.dir, 'portfolio-media'); }

function unlinkIfUnused(ctx, url) {
  const id = mediaPattern.exec(url)?.[1];
  if (!id) return null;
  const referenced = ctx.db.prepare('SELECT 1 FROM portfolio_projects WHERE image=? OR video=? LIMIT 1').get(url,url);
  if (referenced) return null;
  const removed = ctx.db.prepare('DELETE FROM portfolio_media WHERE id=? AND uid=?').run(id,ctx.uid);
  return removed.changes ? id : null;
}

async function removeFiles(ctx, ids) {
  await Promise.all(ids.filter(Boolean).map(id => unlink(join(mediaDir(ctx), id)).catch(() => {})));
}

async function prunePending(ctx) {
  const ids = transaction(ctx.db, () => {
    const stale = ctx.db.prepare(`SELECT m.id FROM portfolio_media m
      WHERE m.uid=? AND m.uploaded_at<? AND NOT EXISTS (
        SELECT 1 FROM portfolio_projects p WHERE p.image='/api/media/' || m.id OR p.video='/api/media/' || m.id
      )`).all(ctx.uid, Date.now() - pendingLifetime);
    return stale.map(row => unlinkIfUnused(ctx, '/api/media/' + row.id));
  });
  await removeFiles(ctx, ids);
}

async function deletePending(ctx, id) {
  const removed = transaction(ctx.db, () => {
    if (!ctx.db.prepare('SELECT 1 FROM portfolio_media WHERE id=? AND uid=?').get(id, ctx.uid)) ctx.fail(404, 'Media not found');
    const deleted = unlinkIfUnused(ctx, '/api/media/' + id);
    if (!deleted) ctx.fail(409, 'Media is attached to a project');
    return deleted;
  });
  await removeFiles(ctx, [removed]);
  ctx.send(200, {ok:true});
}

async function upload(ctx) {
  const type = ctx.req.headers['content-type'];
  if (!mediaTypes.has(type)) ctx.fail(415, 'Unsupported media type');
  const limit = type.startsWith('image/') ? 10 * 1024 * 1024 : 50 * 1024 * 1024;
  const size = ctx.req.headers['content-length'];
  if (size !== undefined && (!/^\d+$/.test(size) || Number(size) > limit)) ctx.fail(413, 'Media too large');
  const chunks = [];
  let total = 0;
  for await (const chunk of ctx.req.iterator({ destroyOnReturn: false })) {
    total += chunk.length;
    if (total > limit) {
      ctx.req.resume();
      ctx.fail(413, 'Media too large');
    }
    chunks.push(chunk);
  }
  let bytes = Buffer.concat(chunks, total);
  if (!signature(type, bytes)) ctx.fail(400, 'Media content does not match its type');
  const still = type.startsWith('image/');
  if (still) bytes = withoutMetadata(type, bytes) ?? ctx.fail(400, 'This image is damaged. Save it again and retry.');
  total = bytes.length;
  await prunePending(ctx);
  const id = randomUUID();
  await mkdir(mediaDir(ctx), { recursive: true });
  const file = join(mediaDir(ctx), id);
  await writeFile(file, bytes, { flag: 'wx' });
  try {
    transaction(ctx.db, () => {
      const usage = ctx.db.prepare('SELECT count(*) AS count, coalesce(sum(bytes),0) AS bytes FROM portfolio_media WHERE uid=?').get(ctx.uid);
      if (usage.count >= 200 || usage.bytes + total > 250 * 1024 * 1024) ctx.fail(413, 'Portfolio storage limit reached');
      ctx.db.prepare('INSERT INTO portfolio_media(id,uid,type,bytes,uploaded_at,clean) VALUES(?,?,?,?,?,?)').run(id,ctx.uid,type,total,Date.now(),Number(still));
    });
  } catch (error) {
    await unlink(file);
    throw error;
  }
  ctx.send(201, {url:'/api/media/' + id});
}

async function serveMedia(ctx, id) {
  const url = '/api/media/' + id;
  const media = ctx.db.prepare(`
    SELECT m.* FROM portfolio_media m WHERE m.id=? AND (m.uid=? OR EXISTS (
      SELECT 1 FROM portfolio_projects p JOIN profiles u ON u.uid=p.uid
      WHERE p.uid=m.uid AND p.visible=1 AND u.visible=1 AND (p.image=? OR p.video=?)
    ))
  `).get(id,ctx.uid,url,url);
  if (!media) ctx.fail(404, 'Media not found');
  const file = join(mediaDir(ctx),id);
  const info = await stat(file).catch(() => null);
  if (!info || !info.isFile() || info.size !== media.bytes) ctx.fail(404, 'Media not found');
  const headers = { 'Content-Type': media.type, 'Cache-Control':'private, no-store', 'X-Content-Type-Options':'nosniff', 'Cross-Origin-Resource-Policy':'same-origin' };
  if (media.type.startsWith('image/') && !media.clean) {
    const image = withoutMetadata(media.type, await readFile(file));
    if (!image) ctx.fail(404, 'Media not found');
    ctx.res.writeHead(200,{...headers,'Content-Length':image.length});
    ctx.res.end(image);
    return;
  }
  let start = 0;
  let end = info.size - 1;
  let status = 200;
  if (media.type.startsWith('video/')) {
    headers['Accept-Ranges'] = 'bytes';
    if (ctx.req.headers.range) {
      const match = /^bytes=(\d*)-(\d*)$/.exec(ctx.req.headers.range);
      if (match && match[1]) { start = Number(match[1]); end = match[2] ? Math.min(Number(match[2]),end) : end; }
      else if (match && match[2]) start = Math.max(0,info.size - Number(match[2]));
      if (!match || (!match[1] && !match[2]) || !Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || start > end || start >= info.size) {
        ctx.res.writeHead(416,{...headers,'Content-Range':'bytes */'+info.size});
        ctx.res.end();
        return;
      }
      status = 206;
      headers['Content-Range'] = 'bytes '+start+'-'+end+'/'+info.size;
    }
  }
  headers['Content-Length'] = end - start + 1;
  ctx.res.writeHead(status,headers);
  await pipeline(createReadStream(file,{start,end}),ctx.res).catch(error => {
    if (!ctx.res.destroyed) ctx.res.destroy(error);
  });
}

export async function handle(ctx) {
  const { db, uid, path, method } = ctx;
  const projectId = projectPattern.exec(path)?.[1];
  const personId = peoplePattern.exec(path)?.[1];
  const mediaId = mediaPattern.exec(path)?.[1];
  if (!['/api/me','/api/people','/api/projects','/api/media'].includes(path) && !projectId && !personId && !mediaId) return false;
  if (!uid) ctx.fail(401, 'Sign in required');
  if (path === '/api/me' && method === 'GET') {
    ctx.send(200,{profile:getProfile(db,uid,'owner'),projects:projects(db,uid,true)});
  } else if (path === '/api/me' && method === 'PUT') {
    const profile = validateProfile(ctx,await ctx.read(300000));
    transaction(db,() => {
      const old = getProfile(db,uid,'owner');
      // Names from before the rule above could never sign. They may change once.
      if (old?.nameFixed && old.alias !== profile.alias && !hiddenIn(old.alias)) ctx.fail(409,'Your name is fixed because you already posted or applied with it. Use a separate account for another name.');
      const key = nameKey(profile.alias);
      if (!key) ctx.fail(400,'Invalid alias');
      if (db.prepare('SELECT alias FROM profiles WHERE uid<>?').all(uid).some(row => nameKey(row.alias) === key)) ctx.fail(409,'Alias already in use');
      db.prepare(`INSERT INTO profiles(uid,alias,role,bio,skills,avatar,visible,showName,zns) VALUES(?,?,?,?,?,?,?,?,?)
        ON CONFLICT(uid) DO UPDATE SET alias=excluded.alias,role=excluded.role,bio=excluded.bio,skills=excluded.skills,avatar=excluded.avatar,visible=excluded.visible,showName=excluded.showName,zns=excluded.zns`
      ).run(uid,profile.alias,profile.role,profile.bio,JSON.stringify(profile.skills),profile.avatar,profile.visible,profile.showName,profile.zns);
    });
    ctx.send(200,{profile:getProfile(db,uid,'owner')});
  } else if (path === '/api/people' && method === 'GET') {
    const q = new URL(ctx.req.url,'http://localhost').searchParams.get('q')?.trim() ?? '';
    if (q.length > 100) ctx.fail(400,'Search too long');
    const rows = db.prepare(`SELECT uid FROM profiles WHERE visible=1 AND
      (instr(lower(alias),lower(?)) OR instr(lower(role),lower(?)) OR instr(lower(skills),lower(?)) OR instr(lower(bio),lower(?)) OR (showName=1 AND instr(lower(zns),lower(?))))
      ORDER BY alias LIMIT 100`).all(q,q,q,q,q);
    ctx.send(200,{people:rows.map(row => ({id:row.uid,profile:publicProfile(db,row.uid)}))});
  } else if (personId && method === 'GET') {
    const owner = uid === personId;
    const profile = owner ? getProfile(db,personId,'owner') : publicProfile(db,personId);
    if (!profile) ctx.fail(404,'Profile not found');
    ctx.send(200,{profile,projects:projects(db,personId,owner)});
  } else if (path === '/api/media' && method === 'POST') {
    await upload(ctx);
  } else if (mediaId && method === 'GET') {
    await serveMedia(ctx,mediaId);
  } else if (mediaId && method === 'DELETE') {
    await deletePending(ctx,mediaId);
  } else if (path === '/api/projects' && method === 'POST') {
    const body = await ctx.read(18000);
    const id = randomUUID();
    transaction(db,() => {
      if (!getProfile(db,uid,'owner')) ctx.fail(409,'Create your profile first');
      if (db.prepare('SELECT count(*) AS n FROM portfolio_projects WHERE uid=?').get(uid).n >= 100) ctx.fail(413,'Portfolio project limit reached');
      const p = validateProject(ctx,body);
      db.prepare('INSERT INTO portfolio_projects(id,uid,title,description,image,video,visible) VALUES(?,?,?,?,?,?,?)').run(id,uid,p.title,p.description,p.image,p.video,p.visible);
    });
    ctx.send(201,{project:projects(db,uid,true).find(p => p.id === id)});
  } else if (projectId && ['PUT','DELETE'].includes(method)) {
    const body = method === 'PUT' ? await ctx.read(18000) : null;
    const removed = transaction(db,() => {
      const old = db.prepare('SELECT * FROM portfolio_projects WHERE id=? AND uid=?').get(projectId,uid);
      if (!old) ctx.fail(404,'Project not found');
      if (method === 'DELETE') db.prepare('DELETE FROM portfolio_projects WHERE id=? AND uid=?').run(projectId,uid);
      else {
        const p = validateProject(ctx,body);
        db.prepare('UPDATE portfolio_projects SET title=?,description=?,image=?,video=?,visible=? WHERE id=? AND uid=?').run(p.title,p.description,p.image,p.video,p.visible,projectId,uid);
      }
      return [unlinkIfUnused(ctx,old.image),unlinkIfUnused(ctx,old.video)];
    });
    await removeFiles(ctx,removed);
    ctx.send(200,method === 'DELETE' ? {ok:true} : {project:projects(db,uid,true).find(p => p.id === projectId)});
  } else ctx.fail(405,'Method not allowed');
  return true;
}
