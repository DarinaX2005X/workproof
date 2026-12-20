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
    alert:'M12 3 2 20h20ZM12 9v4m0 3v.3',
    keep:'M6 3h12v18l-6-5-6 5Z',person:'M12 12a4.5 4.5 0 1 0 0-9 4.5 4.5 0 0 0 0 9ZM3.5 21.5 6 15.5h12l2.5 6',
    work:'M3 8h18v12H3Zm5 0V4h8v4M3 13h18',pen:'M4 20l1-5L16 4l4 4L9 19Z',
    people:'M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8ZM2 20.5 4 14.5h10l2 6M16 4a4 4 0 0 1 0 7m2 3.5h2l2 6'
  };
  const icon = name=>'<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="'+icons[name]+'"/></svg>';
  const {esc} = Look;
  const avatar = (id,name,cls)=>Look.portrait({avatar:id,name},cls);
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
  async function signIn(mode,body){
    UI.user=await api('/api/'+mode,{method:'POST',body});
    const back=kept;
    kept=null;
    await refreshMe();
    if((back && back.uid!==UI.user.id) || location.search)history.replaceState({},'','/profile');
    await render();
    if(back?.uid===UI.user.id && back.path===location.pathname)Jobs.restore(back.drafts);
    void Confirmations.remind().catch(()=>{});
  }
  // Three facts, each known in a different place. This page never merges them.
  function facts(room){
    const row=(name,title,note,more='')=>'<li>'+icon(name)+'<div><strong>'+title+'</strong><p>'+note+'</p>'+more+'</div></li>';
    const {ok,title,note}=room.signed;
    return `<section class="facts step-card"><h2>Three separate checks</h2><ul>
      ${row('check','Client accepted the work','Version '+esc(room.versions?.at(-1)?.number??1)+' was accepted in this room.')}
      ${row('lock','Amount and payment label','Only your Zingo wallet can compare them with the terms. The answer stays there, and Workproof does not know it.',
        '<button type="button" class="plain" data-scroll="wallet">Go to the wallet steps</button>')}
      ${row(ok?'check':'info',title,note)}</ul></section>`;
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
    const choose='press “Choose a Workproof JSON file”';
    const steps=list=>'<ol class="path">'+list.map(([text,more=''])=>'<li><div><p>'+text+'</p>'+more+'</div></li>').join('')+'</ol>';
    const save=(what,label,cls)=>`<button type="button" class="${cls}" data-export="${what}">${icon('download')}${label}</button>`;
    const guide=canRequest?steps([
        ['Save the payment request for <b>'+esc(room.paymentName)+'</b> on this computer.',save('request','Save payment request','primary')],
        ['In Zingo PC, open <b>History</b> and then <b>Workproof · Review a testnet request</b>.'],
        ['There, '+choose+' and pick <b>workproof-request.json</b>.'],
        ['Compare the name and address with the freelancer, then <b>Continue to Send</b>. Zingo looks the name up again when you send, and stops if it now leads to another address.']
      ]):client?'<p>'+(room.paymentNext?'Answer the new payment name further down first. Then you can save a payment request.':'You can save a payment request once the freelancer adds a payment name further down and you agree to it.')+'</p>'
      :steps([
        ['Save the accepted terms on this computer.',save('claim','Save accepted terms','primary')],
        ['In Zingo PC, open <b>History</b> and then the incoming transfer for this job.'],
        ['Open <b>Workproof · Compare accepted work</b>, '+choose+' and pick <b>workproof-accepted-terms.json</b>.'],
        ['Read the answer. Zingo says <b>Amount and payment label match the terms</b>, or shows what it expected and what arrived.']
      ]);
    return `<section class="payment step-card" id="wallet" tabindex="-1">
      <h2>${client?'Pay in Zingo':'Check the payment in Zingo'}</h2>
      ${guide}
      <p class="soft">This version uses the Zcash test network, where Zingo writes amounts in TAZ. The file holds the fee and the payment label, so keep it private.</p>
      ${client?`<details><summary>Keep a copy of the accepted terms</summary><p>The freelancer compares this file with the payment that arrives.</p>${save('claim','Save accepted terms','secondary')}</details>`
        :`<details><summary>See Zingo refuse a wrong amount</summary><p>After you choose the file, its text appears in the box below the button. Raise <b>amountZat</b> by one, and Zingo shows both amounts. Choose the file again and the check passes.</p></details>`}
    </section>`;
  }
  // A page that opens with someone's colour carries it up into the header.
  function mount(html){
    const work=$('#work');
    work.innerHTML=html;
    const top=work.querySelector(':scope>:is(.person,.opening,.door)');
    const hue=top?.matches('.person')?[...top.classList].find(c=>c.startsWith('hue-')):top?.matches('.opening')?'hue-amber':'';
    $('.mast').className='mast'+(hue?' field '+hue:'')+(top?.matches('.door')?' is-door':'');
    Look.fit(work);
  }
  const places=[['/profile','Profile','person'],['/jobs','Find work','work'],['/people','Find people','people'],['/post','Post a job','pen']];
  function frame(section){
    const p=UI.me?.profile, me={avatar:p?.avatar,name:p?.alias||'?'}, out=!UI.user;
    for(const el of [$('#market'),$('.dock'),$('.me')])el.hidden=out;
    document.body.classList.toggle('has-dock',!out);
    if(out)return;
    $('.me').innerHTML=Look.portrait(me);
    $('#account strong').textContent=p?.alias||'No profile yet';
    $('[data-account=picture]').hidden=!p;
    $('[data-account=edit]').textContent=p?'Edit profile':'Create profile';
    $('.dock').className='dock hue-'+Look.hue(me);
    $('.dock').innerHTML=places.map(([to,label,name])=>'<button type="button" data-go="'+to+'">'+icon(name)+label+'</button>').join('');
    mark('/'+(!section||section==='portfolio'?'profile':section));
  }
  function mark(place){
    for(const button of document.querySelectorAll(':is(#market,.dock) [data-go]')){
      if(button.dataset.go===place)button.setAttribute('aria-current','page');
      else button.removeAttribute('aria-current');
    }
  }
  function go(to){
    if(to.startsWith('/proof/')){location.assign(to);return;}
    close();
    clearTimeout(timer);$('#feedback').textContent='';
    if(location.pathname+location.search+location.hash!==to) history.pushState({},'',to);
    window.scrollTo(0,0);
    return render();
  }
  // beforeMount runs in the same moment the page is replaced, so nothing typed
  // while the new page was loading is lost.
  async function render(beforeMount){
    const ref=++revision;
    fileBundle=null;
    const [section,id]=location.pathname.split('/').slice(1);
    frame(section);
    if(!UI.user){
      document.querySelector('.cw-renew')?.remove();
      const door=kept||section||/^\?(login|register)$/.test(location.search);
      $('#tour').hidden=!!door;
      $('#signin').hidden=!!door;
      mount(door?Landing.access(kept||location.search==='?login'?'login':'register',kept):Landing.view());
      document.title=door?'Your account · Workproof':'Workproof, a freelance marketplace paid in shielded Zcash';
      return;
    }
    $('#tour').hidden=$('#signin').hidden=true;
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
        if(location.hash==='#wallet' && section==='jobs' && !beforeMount){
          const steps=document.getElementById('wallet');
          steps?.focus({preventScroll:true});
          steps?.scrollIntoView({block:'start'});
        }
        document.title=($('#work h1')?.textContent||'My profile')+' · Workproof';
      }
    }catch(error){
      if(ref===revision)mount('<section class="page empty"><h1>Couldn’t open this page</h1><p>'+esc(error.message)+'</p><button class="secondary" data-go="/profile">My profile</button></section>');
    }
  }
  window.UI={icon,avatar,esc,modal,close,toast,api,go,render,mount,mark,refreshMe,settlement,facts,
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
    if(btn.dataset.mode){mount(Landing.access(btn.dataset.mode,kept));$('#access [aria-pressed=true]').focus();}
    if(btn.dataset.scroll)document.getElementById(btn.dataset.scroll).scrollIntoView({behavior:'smooth'});
    if(btn.dataset.account){$('#account').hidePopover();btn.dataset.account==='edit'?Identity.edit():Identity.portrait();}
    if(btn.id==='logout'){
      try{await api('/api/logout',{method:'POST'});location.replace('/');}catch(err){toast(err.message);}
    }
    if(btn.dataset.export && fileBundle?.[btn.dataset.export] && btn.closest('[data-jb-id]')?.dataset.jbId===fileBundle.id){
      const link=document.createElement('a');
      link.href=URL.createObjectURL(new Blob([JSON.stringify(fileBundle[btn.dataset.export],null,2)],{type:'application/json'}));
      link.download='workproof-'+(btn.dataset.export==='claim'?'accepted-terms':'request')+'.json';link.click();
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
    }catch(error){mount('<p class="page empty" role="alert">'+esc(error.message)+'</p>');}
  })();
})();
