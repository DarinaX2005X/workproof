// The two screens a visitor sees before they have an account, and the page below the first one.
(() => {
  'use strict';
  const {esc,portrait,hue,client} = Look;
  const row = (title, work, when) => `<li><strong>${title}</strong><span>${work} <time>${when}</time></span></li>`;
  const alpine = [row('Winter campaign','Art direction','Dec 2026'),row('Autumn field guide','Book design','Oct 2026')];
  const offers = [
    {avatar:'noa',name:'Noa',role:'Brand designer',fee:'0.23',work:client({name:'Alpine Press',count:2,rows:alpine,size:'is-small'}) +
      client({name:'Harbour Radio',count:1,rows:[row('Record sleeve','Cover design','Aug 2026')],size:'is-small'})},
    {avatar:'mika',name:'Mika',role:'Illustrator',fee:'0.25',work:client({name:'Otter Books',count:2,size:'is-small',
      rows:[row('Tide tables cover','Illustration','Nov 2026'),row('Night ferry drawings','Illustration','Apr 2026')]})},
    {avatar:'tai',name:'Tai',role:'Photographer',fee:'0.19',work:'<p>No confirmed work yet</p>'}
  ];
  const offer = o => `<div class="offer field hue-${hue(o)}"><div class="offer-top">${portrait(o,'stand')}<strong>${o.name}</strong><span>${o.role}</span><b class="number">${o.fee} ZEC</b></div>
    <div class="offer-work">${o.work}</div></div>`;

  const view = () => `<div class="opening">
    <section class="hero field hue-amber">
      <div class="hero-text"><h1>Freelance under any name</h1>
        <p>Workproof is a freelance marketplace. Clients post jobs and choose people by work that earlier clients confirmed. Freelancers use a pseudonym and get paid in shielded Zcash.</p>
        <div class="step"><button type="button" class="primary" data-go="/?register">Create account</button><button type="button" class="secondary" data-go="/jobs">Find work</button><button type="button" class="secondary" data-go="/post">Post a job</button></div></div>
      <img class="hero-figure" src="/art/noa-figure.svg" alt="">
    </section>
    <section class="for-clients field hue-green" id="for-clients">
      <div class="for-clients-text"><h2>Hire people other clients hired again</h2>
        <div><p>Post a job with a budget and a date. Applications arrive side by side, and each one shows the jobs that past clients signed for.</p>
        <p>You agree the terms in a private room, review every version and ask for changes there. When you accept the work, you pay from your own Zingo wallet.</p>
        <button type="button" class="primary" data-go="/post">Post a job</button></div></div>
      <p class="page example">Example with invented people, showing three applicants for one job</p>
      <div class="scene-applicants" role="img" aria-label="Example of three applicants for one job, with their offers and the jobs their clients confirmed" inert>${offers.map(offer).join('')}</div>
    </section>
    <section class="for-freelancers" id="for-freelancers">
      <div><h2>Take your confirmed work to the next client</h2>
        <p>Find work under a pseudonym or your Zcash name. When a client accepts a job, they can confirm it with their signature, and you decide who sees it.</p>
        <p>Show it on your profile, or put the jobs you choose in a file. The next client can check that file without an account. Your fees and the jobs you leave out are not described in it.</p>
        <button type="button" class="primary" data-go="/jobs">Find work</button></div>
      <figure><div class="scene-carry" role="img" aria-label="Example of a freelancer sharing two of four jobs, and what the next client sees" inert>
        <div class="carry-from hue-amber"><header>${portrait({avatar:'noa',name:'Noa'})}<strong>Noa’s work for Alpine Press</strong></header>
          <ul><li class="is-on">Winter campaign</li><li class="is-on">Autumn field guide</li><li>Trail map set</li><li>Spring catalogue</li></ul></div>
        <div class="carry-to"><strong>What the next client sees</strong>${client({name:'Alpine Press',count:2,rows:alpine})}</div></div>
        <figcaption class="example">Example with an invented freelancer and client</figcaption></figure>
    </section>
    <section class="pay" id="payment">
      <div><dl class="pay-request"><dt>To</dt><dd>noa.zcash</dd><dt>Amount</dt><dd class="number">0.2 ZEC</dd><dt>For</dt><dd>Winter campaign</dd></dl><p class="example">Example of a payment request</p></div>
      <div><h2>Payment stays between two wallets</h2>
        <p>Workproof writes the payment request. The client opens it in Zingo, checks the name and approves it there. The transfer is shielded, so the amount and the address stay private.</p>
        <p class="soft">This version works on the Zcash test network. Workproof never holds money, and it does not offer escrow or guarantee payment.</p></div>
    </section>
    <section class="faces"><h2>Start earning under your Zcash name</h2>
      <button type="button" class="primary" data-go="/?register">Create account</button>
      <div class="faces-row" aria-hidden="true">${['ari','linn','mika','roan','tai','noa'].map(a => `<i class="hue-${hue({avatar:a})}"><img src="/art/${a}-figure.svg" alt=""></i>`).join('')}</div>
    </section>
    <footer class="foot"><button type="button" class="plain" data-go="/jobs">Find work</button><button type="button" class="plain" data-go="/post">Post a job</button><a class="plain" href="/proof/check/">Check a work history</a></footer>
  </div>`;

  // mode is register or login. back says what a person returns to after their session ended.
  function access(mode, back) {
    const fresh = mode === 'register', demo = UI.demo;
    const tab = (id, label) => `<button type="button" class="tab" data-mode="${id}" aria-pressed="${mode === id}">${label}</button>`;
    return `<div class="door ${demo ? 'has-demo' : ''}">
      <section class="door-field field hue-amber">
        ${demo ? `<div class="demo-accounts"><h2>Look around as someone else</h2>
          <p>These people and their jobs are invented for this demo. Nothing you do is kept after it stops.</p>
          <ul>${demo.accounts.map(a => `<li><button type="button" class="demo-account" data-demo="${esc(a.handle)}">${portrait({avatar:a.avatar,name:a.alias})}
            <span><strong dir="auto">${esc(a.alias)}</strong><span dir="auto">${esc(a.role)}</span></span></button></li>`).join('')}</ul></div>`
          : '<h2>One account lets you hire and take jobs</h2>'}
        <img class="door-figure" src="/art/noa-figure.svg" alt="">
      </section>
      <section class="door-form">
        <h1 class="sr">${fresh ? 'Create an account' : 'Sign in'}</h1>
        <form id="access" data-mode="${mode}">
          <div class="tabs" role="group" aria-label="Account">${tab('register','Create account')}${tab('login','Sign in')}</div>
          ${back ? `<p role="status">Your session ended. Sign in again to continue where you were.${back.drafts.length ? ' The text you typed is still here for your account.' : ''}</p>` : ''}
          <label>Private username<input name="handle" required maxlength="32" autocomplete="username" ${fresh ? 'minlength="3" pattern="[A-Za-z0-9_\\-]+" title="Letters, digits, _ or -"' : ''}>${fresh ? '<small>Only for signing in, nobody else sees it. Use 3 to 32 letters, digits, _ or -. You add your public name and Zcash name next.</small>' : ''}</label>
          <label>Password<input name="password" type="password" required minlength="12" maxlength="128" autocomplete="${fresh ? 'new-password' : 'current-password'}">${fresh ? '<small>At least 12 characters. Accounts are stored on the computer that runs this server, so use a password you have nowhere else.</small>' : ''}</label>
          <p role="alert"></p>
          <button class="primary is-wide">${fresh ? 'Create account' : 'Sign in'}</button>
        </form>
      </section></div>`;
  }
  window.Landing = {view,access};
})();
