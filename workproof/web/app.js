(() => {
  'use strict';
  const $ = selector => document.querySelector(selector);
  const icons = {
    arrow:'M4 12h16m-7-7 7 7-7 7',back:'M20 12H4m7-7-7 7 7 7',check:'m4 12 5 5L20 6',
    close:'m6 6 12 12M6 18 18 6',plus:'M12 5v14M5 12h14',
    lock:'M6 10h12a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2ZM8 10V7a4 4 0 0 1 8 0v3m-4 5v2',
    chevron:'m9 6 6 6-6 6',refresh:'M4 5v6h6M4 11a8 8 0 1 1 1 6',
    search:'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0m-2 5 6 6',
    download:'M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5',
    info:'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M12 11v5m0-9v.4',
    file:'M5 3h9l5 5v13H5zM14 3v6h5M9 13h6M9 17h4',
    alert:'M12 3 2 20h20ZM12 9v4m0 3v.3'
  };
  const icon = name=>'<svg class="ico" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round"><path d="'+icons[name]+'"/></svg>';
  const esc = value=>String(value??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'",'&#39;');
  const avatar = id=>{
    const personal=/^data:image\/jpeg;base64,\/9j\/[a-zA-Z0-9+/=]+$/.test(id);
    const src=personal?id:'/art/'+(['linn','mika','roan','ari','tai','noa'].includes(id)?id:'noa')+'.svg';
    return '<img class="avatar" alt="" src="'+esc(src)+'">';
  };
  const sheet=$('#sheet');
  const close=()=>sheet.close();
  function modal(title,body){
    sheet.innerHTML=`<button class="dismiss" aria-label="Close" data-close>${icon('close')}</button><h2 id="dialog-heading">${esc(title)}</h2>${body}`;
    if(!sheet.open)sheet.showModal();
    sheet.scrollTop=0;
  }
  sheet.addEventListener('close',()=>{if(!sheet.open)sheet.replaceChildren();});
  let timer, revision=0, fileBundle, kept=null;
  function toast(text){
    clearTimeout(timer);
    $('#feedback').textContent=text;
    timer=setTimeout(()=>$('#feedback').textContent='',3500);
  }
  async function api(url,{method='GET',body,keepalive=false}={}){
    const headers={'X-Workproof':'1'};
    // Lets the server refuse if another tab has signed in as someone else since.
    if(UI.user)headers['X-Workproof-Account']=UI.user.id;
    if(body!==undefined && !(body instanceof File)){
      body=JSON.stringify(body);
      headers['Content-Type']='application/json';
    }
    const response=await fetch(url,{method,headers,body,keepalive,credentials:'same-origin',cache:'no-store'})
      .catch(()=>{throw Error('Workproof is not responding. Check that it is running, then try again.');});
    const data=await response.json();
    if(!response.ok){
      if(response.status===401 && UI.user){
        // Typed text stays in this tab's memory until the same person is back.
        kept={uid:UI.user.id,path:location.pathname,drafts:Jobs.drafts()};
        UI.user=null;UI.me=null;close();void render();
      }
      throw Error(data.error||'Could not complete request.');
    }
    return data;
  }
  async function refreshMe(){
    const user=UI.user;
    const result=await api('/api/me');
    if(UI.user===user)UI.me=result;
  }
  function auth(mode='register'){
    const fresh=mode==='register';
    return `<div class="start">
      <section><h1>Take your work history with you</h1>
        <p>Find freelance work under a pseudonym. Give your next client a way to check completed jobs without seeing your invoices.</p>
        <div class="portraits" aria-hidden="true">${['ari','noa','mika','roan','linn','tai'].map(avatar).join('')}</div>
        <a href="/proof/check/">Check a work record without signing in</a>
      </section>
      <form id="access" data-mode="${mode}">
        <h2>${fresh?'Create an account':'Sign in'}</h2>
        ${kept?'<p role="status">Your session ended. Sign in again to continue where you were.'+(kept.drafts.length?' The text you typed is still here for your account.':'')+'</p>':''}
        <label>Private username<input name="handle" required maxlength="32" autocomplete="username" placeholder="3–32 letters, digits, _ or -"></label>
        <label>Password<input name="password" type="password" required minlength="12" maxlength="128" autocomplete="${fresh?'new-password':'current-password'}" placeholder="At least 12 characters"></label>
        <p class="fine">This local development server stores accounts on this computer. Use a unique test password.</p>
        <p role="alert"></p>
        <button class="primary">${fresh?'Create account':'Sign in'}</button>
        <button type="button" class="plain" data-mode="${fresh?'login':'register'}">${fresh?'Already registered? Sign in':'Create a new account'}</button>
      </form>
      ${UI.demo?`<section class="jb-stack demo-accounts"><h2>Demo accounts</h2>
        <p>These people and jobs are fictional. Choose one to look around. Nothing here is kept after the demo stops.</p>
        ${UI.demo.accounts.map(a=>`<button type="button" class="people-row" data-demo="${esc(a.handle)}">${avatar(a.avatar)}
          <span class="people-summary"><strong>${esc(a.alias)}</strong><span class="people-role">${esc(a.role)}</span></span></button>`).join('')}
      </section>`:''}
    </div>`;
  }
  async function signIn(mode,body){
    UI.user=await api('/api/'+mode,{method:'POST',body});
    const back=kept;
    kept=null;
    await refreshMe();
    if(back && back.uid!==UI.user.id)history.replaceState({},'','/profile');
    await render();
    if(back?.uid===UI.user.id && back.path===location.pathname)Jobs.restore(back.drafts);
    void Confirmations.remind().catch(()=>{});
  }
  function settlement(job,room){
    const name=String(room.paymentName||'').replace(/\.zcash$/,'');
    const [whole,fraction='']=room.amount.split('.');
    // Zingo refuses titles with invisible characters, such as the joiner inside some
    // emoji. They are left out of the file. The title on the job does not change.
    const title=job.title.replace(/[\p{Cc}\p{Cf}\p{Cs}]/gu,'').trim()||'Workproof job';
    const terms={chain:'test',title,amountZat:BigInt(whole+fraction.padEnd(8,'0')).toString(),memo:'WP1:'+room.locator};
    const client=UI.user.id===room.client;
    const canRequest=client && !room.paymentNext && /^[a-z0-9]{1,62}$/.test(name);
    if(BigInt(terms.amountZat)>2100000000000000n){
      return '<p role="alert">This fee is larger than all ZEC in existence, so Zingo cannot open it. No payment file was created.</p>';
    }
    fileBundle={id:job.id,claim:{...terms,kind:'workproof.acceptance.v1',accepted:true},request:canRequest?{...terms,kind:'workproof.request.v1',name}:null};
    return `<section class="payment">
      <h3>Zingo PC · Testnet</h3>
      <p>${client?'Review the recipient in Zingo before sending any test funds.':'Match the incoming shielded payment in Zingo with the accepted terms.'}</p>
      ${canRequest?`<p>Payment name <b>${esc(room.paymentName)}</b></p><button class="primary" data-export="request">Save payment request</button>`:client?'<p>'+(room.paymentNext?'Answer the new payment name above first. Then you can save a payment request.':'You can save a payment request once the freelancer adds a payment name above and you agree to it.')+'</p>':''}
      <button class="secondary" data-export="claim">Save accepted terms</button>
      <p class="fine">${client?'In Zingo testnet History, review the request against your independently agreed destination.':'Open the incoming transfer in Zingo testnet History and compare the accepted terms.'} These private files contain the fee and job reference. No payment is automatic.</p>
      <p class="fine">Payment and the client’s confirmation are separate. One does not prove the other.</p>
    </section>`;
  }
  const mount=html=>{$('#work').innerHTML=html;};
  function go(to){
    if(to.startsWith('/proof/')){location.assign(to);return;}
    close();
    clearTimeout(timer);$('#feedback').textContent='';
    if(location.pathname+location.hash!==to) history.pushState({},'',to);
    window.scrollTo(0,0);
    return render();
  }
  // beforeMount runs in the same moment the page is replaced, so nothing typed
  // while the new page was loading is lost.
  async function render(beforeMount){
    const ref=++revision;
    fileBundle=null;
    const [section,id]=location.pathname.split('/').slice(1);
    $('.mast nav').hidden=$('#logout').hidden=!UI.user;
    for(const button of document.querySelectorAll('nav [data-go]')){
      if(button.dataset.go==='/'+(!section||section==='portfolio'?'profile':section))button.setAttribute('aria-current','page');
      else button.removeAttribute('aria-current');
    }
    if(!UI.user){document.querySelector('.cw-renew')?.remove();mount(auth(kept||location.search==='?login'?'login':'register'));return;}
    try{
      let html;
      if(section==='jobs')html=id?await Jobs.detail(id):await Jobs.view();
      else if(section==='post')html=await Jobs.post();
      else if(section==='people')html=id?await People.detail(id):await People.view();
      else html=section==='portfolio'&&id?Gallery.detail(id):await Gallery.view();
      if(ref===revision){
        beforeMount?.();
        mount(html);
        if(location.hash==='#my-postings' && section==='post'){
          const list=document.getElementById('my-postings');
          list?.focus({preventScroll:true});
          list?.scrollIntoView({block:'start'});
        }
        document.title=($('#work h1')?.textContent||'My profile')+' · Workproof';
      }
    }catch(error){
      if(ref===revision)mount('<section class="g-empty"><h1>Couldn’t open this page</h1><p>'+esc(error.message)+'</p><button class="secondary" data-go="/profile">My profile</button></section>');
    }
  }
  window.UI={icon,avatar,esc,modal,close,toast,api,go,render,mount,refreshMe,settlement,
    editAvatar:()=>Identity.portrait(),editProfile:()=>Identity.edit(),user:null,me:null};
  document.addEventListener('click',async event=>{
    const btn=event.target.closest('button');
    if(!btn)return;
    if(btn.dataset.go)go(btn.dataset.go);
    if(btn.hasAttribute('data-close'))close();
    if(btn.dataset.demo){
      btn.disabled=true;
      try{await signIn('login',{handle:btn.dataset.demo,password:UI.demo.password});}
      catch(err){toast(err.message);btn.disabled=false;}
    }
    if(btn.dataset.mode)mount(auth(btn.dataset.mode));
    if(btn.id==='logout'){
      try{await api('/api/logout',{method:'POST'});location.replace('/');}catch(err){toast(err.message);}
    }
    if(btn.dataset.export && fileBundle?.[btn.dataset.export] && btn.closest('[data-jb-id]')?.dataset.jbId===fileBundle.id){
      const link=document.createElement('a');
      link.href=URL.createObjectURL(new Blob([JSON.stringify(fileBundle[btn.dataset.export],null,2)],{type:'application/json'}));
      link.download='workproof-'+btn.dataset.export+'.json';link.click();
      setTimeout(()=>URL.revokeObjectURL(link.href),1000);
    }
  });
  document.addEventListener('submit',async event=>{
    const form=event.target;
    if(form.id!=='access')return;
    event.preventDefault();
    const submit=form.querySelector('.primary');submit.disabled=true;
    try{
      await signIn(form.dataset.mode,Object.fromEntries(new FormData(form)));
    }catch(err){form.querySelector('[role=alert]').textContent=err.message;}
    finally{submit.disabled=false;}
  });
  window.addEventListener('popstate',()=>{close();void render();});
  (async()=>{
    try{
      UI.demo=(await api('/api/demo')).demo;
      UI.user=(await api('/api/session')).user;
      if(UI.user)await refreshMe();
      await render();
      if(UI.user)void Confirmations.remind().catch(()=>{});
    }catch(error){mount('<p class="fine">'+esc(error.message)+'</p>');}
  })();
})();
