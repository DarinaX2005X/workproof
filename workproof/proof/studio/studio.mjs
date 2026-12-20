import {mount as holder} from './holder.mjs';
import {mount as issuer} from './issuer.mjs';

const root=document.querySelector('#studio');
const tools={holder,issuer};
const embedded=location.protocol==='workproof:';
const home=document.querySelector('#home');
if(embedded)home.removeAttribute('href');
const dialog=document.querySelector('#discard');
let active,dispose,next;
function open(name) {
  if(active===name)return;
  dispose?.();
  root.replaceChildren();
  active=name;
  history.replaceState(null,'','#'+name);
  for(const el of document.querySelectorAll('button[data-tool]')){
    if(name===el.dataset.tool)el.setAttribute('aria-current','page');
    else el.removeAttribute('aria-current');
  }
  document.title='Workproof · '+(name==='issuer'?'Confirm work':'My records');
  dispose=tools[name](root);
  root.focus({preventScroll:true});
  window.scrollTo(0,0);
}
function change(fn){
  if(!dispose?.dirty?.()){fn();return;}
  next=fn;
  dialog.showModal();
}
dialog.querySelector('#stay').onclick=()=>dialog.close();
dialog.querySelector('#leave').onclick=()=>{
  dialog.close();
  dispose?.();
  dispose=undefined;
  active=undefined;
  next?.();
};
document.addEventListener('click',event=>{
  const el=event.target.closest('[data-tool], a[href]');
  if(!el)return;
  if(el.dataset.tool){
    if(el.dataset.tool!==active)change(()=>open(el.dataset.tool));
  }else if(el.closest('header')){
    event.preventDefault();
    change(()=>location.assign(el.href));
  }
});
window.addEventListener('beforeunload',event=>{
  if(dispose?.dirty?.()){event.preventDefault();event.returnValue=true;}
});
window.addEventListener('pagehide',()=>{dispose?.();dispose=undefined;active=undefined;});
window.addEventListener('pageshow',event=>{if(event.persisted)open(location.hash==='#issuer'?'issuer':'holder');});
if(!globalThis.crypto?.subtle)root.textContent='Use the local desktop app or a trusted secure browser to work with encrypted files.';
else open(location.hash==='#issuer'?'issuer':'holder');
