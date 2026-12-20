import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startDemo } from '../demo.mjs';
import { explain, reviewShare } from '../proof/share.mjs';
import { jobs, open, projects } from '../demo/content.mjs';

test('the demo starts with real signatures, long texts and one case of each kind',async t => {
  const dir = await mkdtemp(join(tmpdir(),'wp-demo-'));
  const {server,origin,demo} = await startDemo({dir});
  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    await rm(dir,{recursive:true,force:true});
  });
  const ask = async file => {
    const clients = await Promise.all([...new Set(file.presentation.records.map(r => r.payload.issuer))]
      .map(async id => (await (await fetch(origin + '/api/clients/' + id)).json()).client));
    return explain(await reviewShare(file,{listed:clients.map(c => c.pin),statuses:clients.map(c => c.status)}));
  };
  assert.equal((await ask(demo.files.good)).headline,'3 jobs confirmed by 2 clients');
  assert.equal((await ask(demo.files.changed)).headline,'Do not rely on this file');
  assert.equal((await ask(demo.files.old)).headline,'Withdrawn by the client');
  assert.equal(demo.accounts.length,6);
  assert.ok(demo.accounts.some(a => a.avatar.startsWith('data:image/jpeg')));
  const words = value => value.split(/\s+/).length;
  for (const {description} of Object.values(projects).flat()) assert.ok(words(description) >= 280 && description.includes('\n\n'));
  for (const {brief,title} of [...open,...jobs.slice(0,2)]) assert.ok(words(brief) >= 290,title + ' ' + words(brief));
});

test('an ordinary server offers no demo accounts',async t => {
  const { createServer } = await import('../server/main.mjs');
  const dir = await mkdtemp(join(tmpdir(),'wp-plain-'));
  const server = await createServer({dir});
  await new Promise(resolve => server.listen(0,'127.0.0.1',resolve));
  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    await rm(dir,{recursive:true,force:true});
  });
  assert.deepEqual(await (await fetch('http://127.0.0.1:' + server.address().port + '/api/demo')).json(),{demo:null});
});
