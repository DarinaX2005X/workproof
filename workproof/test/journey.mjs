// The whole confirmed-work journey in a real browser, with two accounts and a
// visitor who has none. It uses its own server, port and temporary data.
//   node workproof/test/journey.mjs [--headed] [--shots DIR]
// Needs Playwright, installed locally or globally, and any Chromium browser.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {execSync} from 'node:child_process';
import {mkdtemp, mkdir, readFile, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {once} from 'node:events';
import {parseArgs} from 'node:util';
import {createServer} from '../server/main.mjs';
import {startDemo} from '../demo.mjs';

const {values} = parseArgs({options:{headed:{type:'boolean'},shots:{type:'string'}}});
function playwright() {
  for (const base of [import.meta.url,() => execSync('npm root -g',{encoding:'utf8'}).trim() + path.sep]) {
    try { return createRequire(typeof base === 'function' ? base() : base)('playwright'); } catch { /* next place */ }
  }
  console.error('Install Playwright first with: npm install --global playwright');
  process.exit(2);
}
const {chromium} = playwright();
const launch = async () => {
  for (const channel of [undefined,'chrome','msedge']) {
    try { return await chromium.launch({headless:!values.headed,channel}); } catch { /* next browser */ }
  }
  throw Error('No Chromium browser found. Run: npx playwright install chromium');
};

const dir = await mkdtemp(path.join(tmpdir(),'workproof-journey-'));
const server = await createServer({dir});
server.listen(0,'127.0.0.1');
await once(server,'listening');
const origin = 'http://127.0.0.1:' + server.address().port;
const browser = await launch();
const problems = [];
let shot = 0, demo;

async function person() {
  const context = await browser.newContext({viewport:{width:1280,height:900}});
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  page.on('pageerror',error => problems.push(error.message));
  page.on('console',m => { if (m.type() === 'error' && !/status of (4\d\d)/.test(m.text())) problems.push(m.text()); });
  return page;
}
async function account(handle,alias) {
  const page = await person();
  await page.goto(origin);
  await page.click('.hero [data-go="/?register"]');
  await page.fill('[name=handle]',handle);
  await page.fill('[name=password]','local test only ' + handle);
  await page.click('#access .primary');
  await page.click('[data-gallery=editProfile]');
  await page.fill('.id-studio [name=alias]',alias);
  await page.fill('.id-studio [name=skills]','Illustration');
  await page.check('.id-studio [name=visible]');
  await page.click('.id-studio [type=submit]');
  await page.waitForSelector('.person[data-profile] h1');
  return page;
}
async function step(name,page,work) {
  await work();
  if (values.shots) {
    await mkdir(values.shots,{recursive:true});
    await page.screenshot({path:path.join(values.shots,`${String(++shot).padStart(2,'0')}-${name.replace(/[^a-z0-9]+/gi,'-')}.png`),fullPage:true});
  }
  console.log('ok  ' + name);
}
const action = (page,name) => page.locator(`form[data-jb-action=${name}]`);
const refresh = page => page.click('[data-jb-refresh]');
const text = (page,selector) => page.locator(selector).innerText();
async function saved(page,click) {
  const [file] = await Promise.all([page.waitForEvent('download'),click()]);
  return file.path();
}

try {
  const client = await account('client','Alpine Press'), artist = await account('artist','Mika');
  const phrase = 'correct horse battery staple', clientPhrase = 'a separate phrase for signing';
  const due = new Date(Date.now() + 20 * 86400000).toISOString().slice(0,10);

  async function acceptedJob(title,first) {
    await client.click('[data-go="/post"]');
    await client.waitForSelector('[data-jb-action=publish]');
    await client.fill('[name=title]',title);
    await client.fill('[name=skill]','Illustration');
    await client.fill('[name=brief]','Private brief.');
    await client.fill('[name=amount]','0.31');
    await client.fill('[name=due]',due);
    await action(client,'publish').locator('[type=submit]').click();
    await client.waitForSelector('.hire-client');
    const url = client.url();
    await artist.goto(url);
    await artist.fill('[data-jb-action=apply] [name=message]','I can do this.');
    await action(artist,'apply').locator('[type=submit]').click();
    await artist.waitForSelector('text=Your application');
    await refresh(client);
    await client.click('[data-hire-open]');
    await client.click('.hire-decision [type=submit]');
    await action(client,'agree').locator('[type=submit]').click();
    await client.waitForSelector('text=Waiting for Mika to agree');
    await artist.goto(url);
    await action(artist,'agree').locator('[type=submit]').click();
    await artist.fill('[data-jb-action=submit] [name=text]','Private delivery.');
    assert.equal(await artist.locator('[data-cw-receive]').count(),first ? 1 : 0);
    if (first) await artist.fill('[data-cw-receive] [data-cw-pass]',phrase);
    await action(artist,'submit').locator('[type=submit]').click();
    await artist.waitForSelector('text=Waiting for Alpine Press to review');
    await refresh(client);
    await client.click('.rm-accept summary');
    await action(client,'accept').locator('[type=submit]').click();
    await client.waitForSelector('[data-cw-form=compose]');
    return url;
  }
  async function confirm(title) {
    await client.fill('[data-cw-form=compose] [name=title]',title + ', paid in full');
    await client.click('[data-cw-form=compose] [type=submit]');
    await client.waitForSelector('text=Your words mention money');
    await client.click('[data-cw=edit]');
    await client.fill('[data-cw-form=compose] [name=title]',title);
    await client.click('[data-cw-form=compose] [type=submit]');
    await client.waitForSelector('[data-cw-form=sign]');
    const words = await text(client,'.cw-panel');
    assert.match(words,/Work accepted/);
    assert.match(words,/0\.31 ZEC/); // Named as staying out.
    await client.fill('[data-cw-form=sign] [data-cw-pass]',clientPhrase);
    await client.click('[data-cw-form=sign] [type=submit]');
    await client.waitForSelector('text=You confirmed this job');
  }

  const first = await acceptedJob('Secret launch one',true);
  await step('freelancer uploads a photo of their own and it stays after a reload',artist,async () => {
    await artist.goto(origin + '/profile');
    await artist.click('[data-gallery=editProfile]');
    const photo = await artist.screenshot({clip:{x:0,y:0,width:900,height:600}});
    await artist.click('.id-studio .id-change');
    await artist.setInputFiles('.id-studio [type=file]',{name:'photo.png',mimeType:'image/png',buffer:photo});
    await artist.locator('.id-studio [role=status]',{hasText:'Photo ready'}).waitFor();
    await artist.click('.id-studio [type=submit]');
    await artist.locator('.id-studio').waitFor({state:'detached'});
    await artist.reload();
    await artist.locator('.person .stand.is-photo').waitFor();
  });
  await step('client reads the exact words and signs in the room',client,() => confirm('Seed packet drawings'));
  await step('freelancer accepts and shows it',artist,async () => {
    await artist.goto(first);
    await artist.click('[data-cw=accept][data-shown]');
    await artist.waitForSelector('text=This is in your confirmed work');
  });
  await client.reload();
  await acceptedJob('Secret launch two',false);
  await step('second job after a reload uses the same signing key',client,() => confirm('Market poster'));
  await step('two jobs read as repeat work for one client',artist,async () => {
    await artist.goto(origin + '/profile');
    await artist.click('.cw-waiting button');
    await artist.click('[data-cw=accept][data-shown]');
    await artist.waitForSelector('text=This is in your confirmed work');
    await artist.goto(origin + '/profile');
    await artist.waitForSelector('#confirmed-work .cw-client');
    assert.equal(await artist.locator('#confirmed-work .cw-client').count(),1);
    assert.match(await text(artist,'#confirmed-work'),/2 separate jobs confirmed\. Repeat work/);
  });

  const buyer = await account('buyer','Juniper Row');
  await step('another member sees it on the profile, apart from the portfolio',buyer,async () => {
    await buyer.click('[data-go="/people"]');
    await buyer.click('.found:has-text("Mika")');
    await buyer.waitForSelector('.person[data-person] .cw-client');
    const page = await text(buyer,'.person[data-person]');
    assert.match(page,/2 separate jobs confirmed/);
    assert.doesNotMatch(page,/Secret launch|0\.31/);
  });
  let comparison;
  await step('a client comparing applicants sees it',buyer,async () => {
    await buyer.click('[data-go="/post"]');
    await buyer.waitForSelector('[data-jb-action=publish]');
    for (const [name,value] of Object.entries({title:'Labels',skill:'Illustration',brief:'Tea labels',amount:'1',due})) await buyer.fill(`[name=${name}]`,value);
    await action(buyer,'publish').locator('[type=submit]').click();
    await buyer.waitForSelector('.hire-client');
    comparison = buyer.url();
    await artist.goto(comparison);
    await artist.fill('[data-jb-action=apply] [name=message]','Hello.');
    await action(artist,'apply').locator('[type=submit]').click();
    await artist.waitForSelector('text=Your application');
    await buyer.goto(comparison);
    assert.match(await text(buyer,'.hire-candidate'),/Repeat work for the same client/);
  });

  const visitor = await person();
  await visitor.goto(origin + '/proof/check/');
  await visitor.fill('#audience','Kite Studio');
  await visitor.click('#request-form button');
  const request = await visitor.inputValue('#request');
  let file;
  await step('freelancer answers a request with one file',artist,async () => {
    await artist.goto(origin + '/profile');
    await artist.click('[data-cw=share]');
    for (const box of await artist.locator('[data-cw-pick]').all()) await box.check();
    await artist.fill('[data-cw-request]',request);
    assert.match(await text(artist,'[data-cw-audience]'),/Kite Studio/);
    await artist.fill('[data-cw-form=share] [data-cw-pass]',phrase);
    file = await saved(artist,() => artist.click('[data-cw-form=share] [type=submit]'));
    assert.doesNotMatch(await readFile(file,'utf8'),/Secret launch|0\.31|WP1:|ciphertext/);
  });
  const answer = () => text(visitor,'#answer');
  const open = async source => { await visitor.setInputFiles('#file',source); await visitor.waitForSelector('#answer:not([hidden]) h2'); };
  await step('a visitor without an account learns the client is unchecked',visitor,async () => {
    await open(file);
    assert.match(await answer(),/client is not checked.*repeat work for one client.*made for you/s);
  });
  await step('the marketplace confirms the key on request',visitor,async () => {
    await visitor.click('text=Ask Workproof');
    await visitor.waitForSelector('text=2 jobs confirmed by Alpine Press');
    assert.match(await answer(),/^2 jobs confirmed by Alpine Press\s+.*Nobody checked who is behind Alpine Press/s);
  });
  await step('a wrong client code is refused and the right one is remembered',visitor,async () => {
    await client.click('summary:has-text("Your client code")');
    const code = await text(client,'.cw-panel code');
    await visitor.click('summary:has-text("Make sure it is really")');
    await visitor.fill('#answer form input','AAAA-BBBB-CCCC-DDDD');
    await visitor.click('#answer form button');
    await visitor.waitForSelector('text=This code does not match');
    await visitor.fill('#answer form input',code.toLowerCase());
    await visitor.click('#answer form button');
    await visitor.waitForSelector('text=You checked this client');
  });
  await step('the same answer does not count twice',visitor,async () => {
    await open(file);
    assert.match(await answer(),/This is a copy/);
  });
  await step('a changed file is called out',visitor,async () => {
    const changed = JSON.parse(await readFile(file,'utf8'));
    changed.presentation.records[0].payload.title = 'Complete rebrand';
    const copy = path.join(dir,'changed.json');
    await writeFile(copy,JSON.stringify(changed));
    await open(copy);
    assert.match(await answer(),/^Do not rely on this file/);
  });
  await step('client withdraws the second confirmation',client,async () => {
    await client.click('summary:has-text("Withdraw this confirmation")');
    await client.fill('[data-cw-form=withdraw] [data-cw-pass]','the wrong phrase entirely');
    await client.click('[data-cw-form=withdraw] [type=submit]');
    await client.waitForSelector('text=does not open your confirmations');
    await client.fill('[data-cw-form=withdraw] [data-cw-pass]',clientPhrase);
    await client.click('[data-cw-form=withdraw] [type=submit]');
    await client.waitForSelector('text=You withdrew your confirmation');
  });
  await step('the withdrawal shows on the profile and in the comparison',buyer,async () => {
    await buyer.goto(comparison);
    const shown = await text(buyer,'.hire-candidate');
    assert.match(shown,/1 job confirmed/);
    assert.match(shown,/Withdrawn by client/);
    await buyer.click('[data-go="/people"]');
    await buyer.click('.found:has-text("Mika")');
    await buyer.waitForSelector('.person[data-person] .cw-client');
    assert.match(await text(buyer,'.person[data-person]'),/Withdrawn by client/);
  });
  await step('the old file shows the withdrawal once the newest list is fetched',visitor,async () => {
    await open(file);
    await visitor.click('text=Ask Workproof');
    await visitor.waitForSelector('text=1 job confirmed by Alpine Press');
    assert.match(await answer(),/taken back by the client/);
    // It stays known in this browser, also after closing the page.
    await visitor.reload();
    await open(file);
    assert.match(await answer(),/1 job confirmed by Alpine Press.*taken back by the client/s);
  });
  await step('both encrypted backups can be saved',artist,async () => {
    await client.goto(origin + '/profile');
    await client.click('summary:has-text("Your client code")');
    const key = JSON.parse(await readFile(await saved(client,() => client.click('[data-cw=backup-client]')),'utf8'));
    await artist.goto(origin + '/profile');
    await artist.click('[data-cw=backup-own]');
    await artist.fill('[data-cw-form=backup] [data-cw-pass]',phrase);
    const own = JSON.parse(await readFile(await saved(artist,() => artist.click('[data-cw-form=backup] [type=submit]')),'utf8'));
    for (const vault of [key,own]) assert.equal(vault.cipher,'AES-256-GCM');
  });
  await step('a room updates by itself and keeps what is being typed',client,async () => {
    await client.click('[data-go="/post"]');
    await client.waitForSelector('[data-jb-action=publish]');
    for (const [name,value] of Object.entries({title:'Рисунки 👩‍💻',skill:'Illustration',brief:'Three drawings',amount:'0.2',due})) await client.fill(`[name=${name}]`,value);
    await action(client,'publish').locator('[type=submit]').click();
    await client.waitForSelector('.hire-client');
    const url = client.url();
    await artist.goto(url);
    await artist.fill('[data-jb-action=apply] [name=message]','Yes.');
    await action(artist,'apply').locator('[type=submit]').click();
    await client.click('[data-hire-open]'); // Appears without a refresh.
    await client.click('.hire-decision [type=submit]');
    await action(client,'agree').locator('[type=submit]').click();
    await action(artist,'agree').locator('[type=submit]').click();
    const delivery = artist.locator('[data-jb-action=submit] [name=text]');
    await delivery.fill('A long delivery');
    await client.fill('[data-jb-action=chat] [name=text]','One more question.');
    await action(client,'chat').locator('[type=submit]').click();
    await artist.waitForSelector('text=One more question.');
    assert.equal(await delivery.inputValue(),'A long delivery');
  });
  await step('a payment name needs the client to agree, also after acceptance',client,async () => {
    await artist.fill('[data-jb-action=offerName] [name=name]','mikasol.zcash');
    await action(artist,'offerName').locator('[type=submit]').click();
    await client.waitForSelector('text=Mika asks to be paid at mikasol.zcash');
    assert.equal(await artist.locator('[data-jb-action=submit] [name=text]').inputValue(),'A long delivery');
  });
  await step('a delivery typed before the session ended is still there after signing in',artist,async () => {
    await artist.context().clearCookies();
    await action(artist,'submit').locator('[type=submit]').click();
    await artist.waitForSelector('text=Your session ended');
    await artist.fill('[name=handle]','artist');
    await artist.fill('[name=password]','local test only artist');
    await artist.click('#access .primary');
    const delivery = artist.locator('[data-jb-action=submit] [name=text]');
    await delivery.waitFor();
    await artist.waitForFunction(() => document.querySelector('[data-jb-action=submit] [name=text]').value === 'A long delivery');
    await action(artist,'submit').locator('[type=submit]').click();
    await client.waitForSelector('.rm-accept');
    await client.click('.rm-accept summary');
    await action(client,'accept').locator('[type=submit]').click();
    assert.equal(await client.locator('[data-export=request]').count(),0);
    await action(client,'agreeName').locator('[type=submit]').click();
    const payment = JSON.parse(await readFile(await saved(client,() => client.click('[data-export=request]')),'utf8'));
    assert.equal(payment.name,'mikasol');
    assert.doesNotMatch(payment.title,/\p{Cf}/u); // Zingo refuses the joiner inside some emoji.
  });
  await step('a page opened for one account refuses to act as another',buyer,async () => {
    await buyer.click('[data-go="/jobs"]');
    await buyer.click('[data-go="/post"]');
    await buyer.waitForSelector('[data-jb-action=publish]');
    for (const [name,value] of Object.entries({title:'Wrong person',skill:'Print',brief:'Text',amount:'1',due})) await buyer.fill(`[name=${name}]`,value);
    const other = await buyer.context().newPage();
    await other.goto(origin);
    await other.click('.me');
    await other.click('#logout');
    await other.click('.hero [data-go="/?register"]');
    await other.waitForSelector('#access[data-mode=register]');
    await other.fill('[name=handle]','second');
    await other.fill('[name=password]','local test only second');
    await other.click('#access .primary');
    await other.waitForSelector('.me:not([hidden])');
    await action(buyer,'publish').locator('[type=submit]').click();
    await buyer.waitForSelector('text=Another account is signed in');
    assert.equal(await buyer.inputValue('[name=title]'),'Wrong person');
    await other.close();
  });
  await step('a job can be closed and a contract ended',client,async () => {
    await client.click('[data-go="/post"]');
    await client.waitForSelector('[data-jb-action=publish]');
    for (const [name,value] of Object.entries({title:'Mistake',skill:'Print',brief:'Text',amount:'1',due})) await client.fill(`[name=${name}]`,value);
    await action(client,'publish').locator('[type=submit]').click();
    await client.click('summary:has-text("Close this job")');
    await action(client,'close').locator('[type=submit]').click();
    await client.waitForSelector('text=You closed this job');

    await client.click('[data-go="/post"]');
    await client.waitForSelector('[data-jb-action=publish]');
    for (const [name,value] of Object.entries({title:'Short contract',skill:'Print',brief:'Text',amount:'1',due})) await client.fill(`[name=${name}]`,value);
    await action(client,'publish').locator('[type=submit]').click();
    await client.waitForSelector('.hire-client');
    await artist.goto(client.url());
    for (const again of [false,true]) {
      await artist.fill('[data-jb-action=apply] [name=message]','Hello.');
      await action(artist,'apply').locator('[type=submit]').click();
      await artist.waitForSelector('text=Your application');
      if (again) break;
      await artist.click('summary:has-text("Withdraw my application")');
      await action(artist,'withdraw').locator('[type=submit]').click();
      await artist.waitForSelector('text=Apply as Mika');
    }
    await client.click('[data-hire-open]');
    await client.click('.hire-decision [type=submit]');
    await client.click('summary:has-text("End this contract")');
    await client.fill('[data-jb-action=end] [name=text]','The project was cancelled.');
    await action(client,'end').locator('[type=submit]').click();
    await client.waitForSelector('text=You ended this contract');
    await artist.waitForSelector('text=Alpine Press ended this contract');
    assert.match(await text(artist,'.rm-main'),/The project was cancelled/);
  });
  await step('three weeks later the client is reminded and renews with one form',client,async () => {
    await client.clock.setFixedTime(Date.now() + 23 * 86400000);
    await client.goto(origin + '/jobs');
    await client.click('.cw-renew [data-cw=renew]');
    await client.fill('[data-cw-form=renew] [data-cw-pass]',clientPhrase);
    await client.clock.setFixedTime(Date.now() + 60000); // The server still lives today.
    await client.click('[data-cw-form=renew] [type=submit]');
    await client.waitForSelector('text=Renewed until');
    assert.equal(await client.locator('.cw-renew').count(),0);
  });
  await step('two months later the comparison still counts the job and says since when',buyer,async () => {
    await buyer.context().clearCookies();
    await buyer.goto(origin + '/?login');
    await buyer.fill('[name=handle]','buyer');
    await buyer.fill('[name=password]','local test only buyer');
    await buyer.click('#access .primary');
    await buyer.waitForSelector('.person[data-profile]');
    await buyer.clock.setFixedTime(Date.now() + 60 * 86400000);
    await buyer.goto(comparison);
    const shown = await text(buyer,'.hire-candidate');
    assert.match(shown,/1 job confirmed/);
    assert.match(shown,/Confirmed by client\. No withdrawal known, last word on/);
  });
  await step('after a lost passphrase the client signs with a new key, shown apart',client,async () => {
    await acceptedJob('Secret launch three',false);
    await client.fill('[data-cw-form=compose] [name=title]','Autumn cover');
    await client.click('[data-cw-form=compose] [type=submit]');
    await client.click('[data-cw-form=sign] [data-cw=forgot]');
    await client.waitForSelector('text=This starts a new key');
    await client.fill('[data-cw-form=sign] [data-cw-pass]','another phrase for the new key');
    await client.click('[data-cw-form=sign] [type=submit]');
    await client.waitForSelector('text=You confirmed this job');
    await artist.goto(client.url());
    await artist.click('[data-cw=accept][data-shown]');
    await artist.waitForSelector('text=This is in your confirmed work');
    await artist.goto(origin + '/profile');
    await artist.waitForSelector('#confirmed-work .cw-client');
    assert.equal(await artist.locator('#confirmed-work .cw-client').count(),2);
    assert.match(await text(artist,'#confirmed-work'),/a newer key.*an earlier key/s);
  });
  demo = await startDemo({dir:await mkdtemp(path.join(dir,'demo-'))});
  const stranger = await person();
  const example = async (name,words) => {
    await stranger.click(`[data-example=${name}]`);
    await stranger.waitForSelector('#answer:not([hidden]) >> text=' + words);
    return text(stranger,'#answer');
  };
  await step('a stranger tells two jobs from two stages of one job',stranger,async () => {
    await stranger.goto(demo.origin + '/proof/check/');
    assert.match(await text(stranger,'#meaning'),/What the client signed.*What only the wallets can check.*What you cannot learn here/s);
    assert.match(await example('two','Someone using the name Fennel Press'),/2 separate jobs.*The key came inside this file/s);
    await stranger.click('text=Ask Workproof');
    await stranger.waitForSelector('text=2 jobs confirmed by Fennel Press');
    const two = await text(stranger,'#answer');
    assert.equal(two.match(/A separate job/g).length,2);
    assert.equal(two.match(/Signature valid, confirmation current/g).length,2);
    assert.match(two,/You trust this key because Workproof, not the file/);
    assert.doesNotMatch(await text(stranger,'body'),/WP1:|\.zcash|payment proven|\d ZEC/i);
    const stages = await example('stages','1 job in 2 stages');
    assert.equal(stages.match(/One of 2 stages of the same job/g).length,2);
    assert.doesNotMatch(stages,/separate job|repeat work/);
  });
  await step('a stranger sees a changed file and a withdrawal',stranger,async () => {
    await example('changed','Do not rely on this file');
    assert.equal(await stranger.locator('#meaning').isVisible(),false);
    assert.doesNotMatch(await example('old','The file is intact'),/withdrawn by the client/i);
    await stranger.click('text=Ask Workproof');
    await stranger.waitForSelector('h2:has-text("Withdrawn by the client")');
  });
  for (const [handle,link,file,kind] of [['mika','Check payment in Zingo','claim','acceptance'],['fennel','Pay in Zingo','request','request']]) {
    await step(`${handle} gets from the finished job to the wallet steps`,stranger,async () => {
      await stranger.context().clearCookies();
      await stranger.goto(demo.origin + '/?login');
      await stranger.click(`[data-demo=${handle}]`);
      await stranger.waitForSelector('.person[data-profile]');
      await stranger.click('[role=tab]:has-text("Contracts")');
      await stranger.click('#g-contracts li:has-text("Spring catalogue") >> text=' + link);
      await stranger.waitForSelector('#wallet');
      assert.match(await text(stranger,'.facts'),/Client accepted the work.*Workproof does not know it.*Signature valid, confirmation current/s);
      const terms = JSON.parse(await readFile(await saved(stranger,() => stranger.click(`.path [data-export=${file}]`)),'utf8'));
      assert.equal(terms.kind,`workproof.${kind}.v1`);
      assert.equal(terms.amountZat,'140000000');
    });
  }
  assert.deepEqual(problems,[],'the pages reported errors');
  console.log('The whole journey works.');
} catch (error) {
  console.error(error);
  if (problems.length) console.error('Page errors',problems);
  if (values.shots) for (const [i,context] of browser.contexts().entries()) for (const page of context.pages()) await page.screenshot({path:path.join(values.shots,`failed-${i}.png`),fullPage:true}).catch(() => {});
  process.exitCode = 1;
} finally {
  await browser.close();
  if (demo) {
    demo.server.closeAllConnections();
    await new Promise(resolve => demo.server.close(resolve));
  }
  server.closeAllConnections();
  await new Promise(resolve => server.close(resolve));
  await rm(dir,{recursive:true,force:true,maxRetries:5,retryDelay:100});
}
