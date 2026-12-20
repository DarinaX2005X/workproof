// How people and their work look. Pictures and colours, typed text, confirmed work and project grids.
// Functions return markup for the string templates and escape every value.
(() => {
  'use strict';
  const esc = v => String(v ?? '').replace(/[&<>"']/g,c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const hues = ['amber','cobalt','orange','green','mint','plum'];
  const drawn = {noa:'amber',linn:'cobalt',ari:'orange',roan:'green',tai:'mint',mika:'plum'};
  const photo = /^data:image\/jpeg;base64,\/9j\/[a-zA-Z0-9+/=]+$/;

  // A drawing has its own colour. Everyone else gets one from their name, the same on every device.
  function hue({avatar,name} = {}) {
    if (Object.hasOwn(drawn,avatar ?? '')) return drawn[avatar];
    let h = 2166136261;
    for (const c of String(name ?? '').trim().toLowerCase()) h = Math.imul(h ^ c.codePointAt(0),16777619);
    h = Math.imul(h ^ h >>> 15,2246822519);
    return hues[((h ^ h >>> 13) >>> 0) % hues.length];
  }
  // avatar is the name of a drawing, an uploaded photo, or empty. Then the first letter stands in.
  function portrait(person, cls = '') {
    const {avatar = '',name = ''} = person;
    const first = [...String(name).trim()][0] || '?';
    const kind = Object.hasOwn(drawn,avatar) ? 'is-drawn' : photo.test(avatar) ? 'is-photo' : 'is-blank';
    const inner = kind === 'is-blank' ? esc(first) : `<img src="${kind === 'is-drawn' ? `/art/${avatar}-figure.svg` : esc(avatar)}" alt="">`;
    return `<span class="portrait ${kind} hue-${hue(person)} ${cls}" aria-hidden="true">${inner}</span>`;
  }
  // Headings step down by length, so long names and titles keep their place.
  const size = (text, long, longest) => {
    const n = String(text).length;
    return n > longest ? 'is-longest' : n > long ? 'is-long' : '';
  };

  const link = text => esc(text).replace(/\bhttps?:\/\/[^\s<]+[^\s<.,;:!?)\]»”']/g,url =>
    `<a class="web-link" href="${url}" target="_blank" rel="noopener noreferrer nofollow">${url.replace(/^https?:\/\//,'')}</a>`);
  // Plain text becomes paragraphs, lists and links.
  function prose(text) {
    const out = [];
    for (const block of String(text ?? '').replace(/\r/g,'').split(/\n\s*\n/)) {
      let list = null, lines = [];
      const flush = () => { if (lines.length) out.push(`<p dir="auto">${lines.map(link).join('<br>')}</p>`); lines = []; };
      const close = () => {
        if (list) out.push(`<${list.tag} dir="auto"${list.start > 1 ? ` start="${list.start}"` : ''}>${list.items.map(i => `<li>${link(i)}</li>`).join('')}</${list.tag}>`);
        list = null;
      };
      for (const raw of block.split('\n')) {
        const line = raw.trim();
        if (!line) continue;
        const dot = line.match(/^[-*•–]\s+(.+)/), number = line.match(/^(\d{1,2})[.)]\s+(.+)/);
        if (dot || number) {
          flush();
          const tag = dot ? 'ul' : 'ol';
          if (list?.tag !== tag) { close(); list = {tag,items:[],start:number ? Number(number[1]) : 1}; }
          list.items.push(dot ? dot[1] : number[2]);
        } else { close(); lines.push(line); }
      }
      flush(); close();
    }
    return out.join('');
  }
  // One line for previews. Cuts at a word.
  function brief(text, limit = 160) {
    const flat = String(text ?? '').replace(/\s+/g,' ').replace(/(^| )[-*•–] /g,'$1').trim();
    if (flat.length <= limit) return flat;
    return flat.slice(0,limit + 1).replace(/\s+\S*$/,'').replace(/[.,;:–-]+$/,'') + '…';
  }
  const clamp = (text, more, cls = '') => `<div class="clamp ${cls}"><div class="prose clamp-text">${prose(text)}</div>
    <button class="plain" type="button" data-more="${more}" aria-expanded="false" hidden>${more}</button></div>`;
  // Offers the rest only where text is really cut.
  function fit(root = document) {
    for (const box of root.querySelectorAll('.clamp:not(.is-open)')) {
      const text = box.querySelector('.clamp-text');
      box.classList.remove('is-whole');
      if (!text.clientHeight) continue;
      const cut = text.scrollHeight > text.clientHeight + 4;
      box.querySelector('[data-more]').hidden = !cut;
      box.classList.toggle('is-whole',!cut);
    }
  }

  const hired = n => n === 0 ? 'No current confirmation' : n === 1 ? 'Hired once' : n === 2 ? 'Hired twice' : `Hired ${n} times`;
  // One client is one block. rows are finished list items, newest first.
  function client({name, count = 0, rows = [], note = '', foot = '', size:cls = '', show = 3, attributes = ''}) {
    const first = rows.length === show + 1 ? rows : rows.slice(0,show), rest = rows.slice(first.length);
    return `<section class="client field hue-${note ? 'none is-unknown' : hue({name})} ${cls}" ${attributes}>
      <header>${portrait({name:note ? '?' : name})}<div><h3 dir="auto">${esc(name)}</h3><p${count ? '' : ' class="is-none"'}>${note || hired(count)}</p></div></header>
      <ol class="cw-list">${first.join('')}${rest.length ? `<li class="is-rest"><details><summary>${rest.length} earlier jobs</summary><ul>${rest.join('')}</ul></details></li>` : ''}</ol>
      ${foot ? `<footer>${foot}</footer>` : ''}</section>`;
  }

  // Projects arrive twelve at a time.
  const step = 12, waiting = new Map();
  function project(p, {attributes, note = ''}) {
    const media = p.image ? `<img loading="lazy" src="${esc(p.image)}" alt="">`
      : p.video ? `<video preload="metadata" muted playsinline src="${esc(p.video)}"></video>`
      : `<span dir="auto"${p.description.length < 140 ? ' class="is-short"' : ''}>${esc(brief(p.description,420))}</span>`;
    return `<li><button type="button" class="project" ${attributes} aria-label="Open ${esc(p.title)}${note ? ', ' + note : ''}${p.video ? ', includes video' : ''}">
      <span class="project-media${p.image || p.video ? '' : ' is-text'}${p.video ? ' is-video' : ''}" aria-hidden="true">${media}</span>
      <strong dir="auto">${esc(p.title)}</strong>${note ? `<em>${UI.icon('lock')}${note}</em>` : ''}</button></li>`;
  }
  function grid(id, cards) {
    waiting.set(id,cards.slice(step));
    return `<ul class="projects" id="${id}">${cards.slice(0,step).join('')}</ul>${more(id)}`;
  }
  const more = id => waiting.get(id)?.length ? `<button class="secondary gallery-more" type="button" data-grid="${id}">Show ${Math.min(step,waiting.get(id).length)} more</button>` : '';

  document.addEventListener('click',event => {
    const open = event.target.closest('[data-more]');
    if (open) {
      const box = open.closest('.clamp'), whole = box.classList.toggle('is-open');
      open.textContent = whole ? 'Show less' : open.dataset.more;
      open.setAttribute('aria-expanded',whole);
      if (!whole) box.scrollIntoView({block:'nearest'});
    }
    const next = event.target.closest('[data-grid]');
    if (next) {
      const id = next.dataset.grid, list = document.getElementById(id), seen = list.children.length;
      list.insertAdjacentHTML('beforeend',waiting.get(id).splice(0,step).join(''));
      next.outerHTML = more(id);
      list.children[seen]?.querySelector('button').focus();
    }
    const tab = event.target.closest('[role=tab]');
    if (tab) pick(tab);
  });
  function pick(tab) {
    for (const t of tab.closest('[role=tablist]').querySelectorAll('[role=tab]')) {
      const on = t === tab;
      t.setAttribute('aria-selected',on);
      t.tabIndex = on ? 0 : -1;
      document.getElementById(t.getAttribute('aria-controls')).hidden = !on;
    }
  }
  document.addEventListener('keydown',event => {
    const tab = event.target.closest?.('[role=tab]'), by = {ArrowRight:1,ArrowLeft:-1}[event.key];
    if (!tab || !by) return;
    const all = [...tab.closest('[role=tablist]').querySelectorAll('[role=tab]')];
    const next = all[(all.indexOf(tab) + by + all.length) % all.length];
    next.focus(); pick(next); event.preventDefault();
  });
  addEventListener('resize',() => fit());
  document.fonts?.ready.then(() => fit());

  window.Look = {esc,hue,portrait,size,prose,brief,clamp,fit,client,hired,project,grid};
})();
