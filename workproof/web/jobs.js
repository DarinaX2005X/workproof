(() => {
  'use strict';

  const e = value => UI.esc(String(value ?? ''));
  const when = iso => new Date(iso + 'T00:00Z').toLocaleDateString('en-US', {
    month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC'
  });
  const path = id => '/jobs/' + encodeURIComponent(id);
  const phases = {
    open: 'Open', closed: 'Closed', hired: 'Negotiating', agreed: 'In progress',
    submitted: 'Ready for review', revision: 'Changes requested', accepted: 'Work accepted', ended: 'Ended'
  };
  const today = () => { const d = new Date(); return new Date(d - d.getTimezoneOffset() * 60000).toISOString().slice(0,10); };
  const status = job => job.stage === 'open' && job.applied ? 'Applied' : phases[job.stage];
  const link = (url, label, cls = 'plain') =>
    `<button class="${cls}" type="button" data-jb-go="${e(url)}">${label}</button>`;
  const hint = text => `<p class="jb-hint">${text}</p>`;
  const copy = text => `<p class="jb-body" dir="auto">${e(text)}</p>`;
  const refresh = '<button class="plain" type="button" data-jb-refresh>Refresh</button>';
  const submit = (label, cls = 'primary') => `<button type="submit" class="${cls}">${label}</button>`;
  const form = (action, body) =>
    `<form class="jb-form" data-jb-action="${action}">${body}<p role="alert"></p></form>`;
  const input = (name, title, max, value = '') =>
    `<label>${title}<input name="${name}" maxlength="${max}" value="${e(value)}" required></label>`;
  const area = (name, title, max, value = '', rows = 3) =>
    `<label>${title}<textarea name="${name}" maxlength="${max}" rows="${rows}" required>${e(value)}</textarea></label>`;
  const price = (label, amount = '') =>
    `<label>${label}<input name="amount" inputmode="decimal" maxlength="24" required value="${e(amount)}"></label>`;
  const termsFields = (terms = {}) => `<div class="jb-pair">
    ${price(terms.amount ? 'Amount (ZEC)' : 'Budget (ZEC)', terms.amount)}
    <label>Due date<input type="date" name="due" min="${today()}" required value="${e(terms.due)}"></label>
  </div>`;
  const needProfile = purpose => `<div class="jb-stack">
    ${hint('Create a professional profile to ' + purpose + '.')}
    <button type="button" class="primary" data-jb-edit>Create profile</button>
  </div>`;

  // The posting editor retains its compact list of the client's own jobs.
  function row(job) {
    return `<div class="posting-actions"><button type="button" class="jb-row" data-jb-go="${e(path(job.id))}">
      <span><strong>${e(job.title)}</strong><small>${e(job.skill)} · Posted by you</small></span>
      <span>${e(job.amount)} ZEC<small>Due ${e(when(job.due))}</small></span>
      <span class="jb-status">${e(status(job))}</span>${UI.icon('chevron')}
    </button><button class="plain" data-read-brief="${e(job.id)}" type="button" aria-label="View brief for ${e(job.title)}">View brief</button></div>`;
  }

  const groups = {open:'Open jobs', saved:'Saved', applied:'My applications', mine:'My postings'};
  const sortLabels = {newest:'Newest first', high:'Highest budget', low:'Lowest budget', due:'Due soonest'};
  const defaults = {query:'', skill:'', minimum:'', sort:'newest'};
  const key = uid => 'workproof.saved.' + uid;
  let board;

  function loadSaved(uid) {
    try {
      const ids = JSON.parse(localStorage.getItem(key(uid)));
      return new Set(Array.isArray(ids) ? ids.filter(id => typeof id === 'string') : []);
    } catch {
      return new Set();
    }
  }

  function inGroup(job, group) {
    if (group === 'mine') return job.owner === board.uid;
    if (group === 'applied') return job.applied;
    if (group === 'saved') return board.saved.has(job.id);
    return job.stage === 'open';
  }

  function briefRow(job, words) {
    const mine = job.owner === board.uid;
    const saved = board.saved.has(job.id);
    const action = saved ? 'Unsave ' : 'Save ';
    const text = job.brief.replace(/\s+/g,' ');
    const lower = text.toLowerCase();
    const hits = words.map(w => lower.indexOf(w)).filter(i => i >= 0);
    const start = hits.length ? Math.max(0, Math.min(...hits) - 42) : 0;
    const excerpt = (start ? '…' : '') + text.slice(start, start + 215) + (text.length > start + 215 ? '…' : '');
    return `<article class="jd-entry">
      <button type="button" class="jd-brief" data-jb-go="${e(path(job.id))}">
        <span class="jd-headline">${e(job.title)}</span>
        <span class="jd-by"><b>${e(job.skill)}</b> · ${mine ? 'Posted by you' : e(job.client)}</span>
        <span class="jd-excerpt">${e(excerpt)}</span>
        <span class="jd-terms">
          <span class="jd-amount">${e(job.amount)} <span>ZEC</span></span>
          <span>Due ${e(when(job.due))}</span>
          ${job.applied || job.stage !== 'open' ? `<b>${e(status(job))}</b>` : ''}
        </span>
      </button>
      ${mine ? '' : `<button type="button" class="jd-save" data-jd-save="${e(job.id)}"
          aria-pressed="${saved}" aria-label="${action}${e(job.title)}" title="${action}job">
          <svg viewBox="0 0 24 30" aria-hidden="true" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round">
            <path d="M3 3H21V27L12 20 3 27Z"/>
            <path class="jd-sign" fill="none" d="${saved ? 'M8 11L11 14 16 8' : 'M8 11H16M12 7V15'}"/>
          </svg>
        </button>`}
    </article>`;
  }

  function emptyBoard(filtered) {
    const browse = '<button type="button" class="secondary" data-jd-browse>Browse open jobs</button>';
    const publish = link('/post','Post a job','primary');
    const [title, message, action] = filtered ?
      ['No matching jobs', 'Try fewer keywords or a lower minimum budget.',
        ''] : {
      open:['No open jobs yet', 'Have a project in mind? Share your brief and invite applications.', publish],
      mine:['You haven’t posted a job yet', 'Publish a brief to start comparing applicants.', publish],
      applied:['No applications yet', 'Open a brief to send your offer and a message to the client.', browse],
      saved:['No saved jobs available', 'Use the bookmark on a brief to keep it here on this device while you have access.', browse]
    }[board.group];
    return `<div class="jd-empty"><h2>${title}</h2>${hint(message)}${action}</div>`;
  }

  function results() {
    const {jobs,group,query,skill,minimum,sort} = board;
    const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const list = jobs.filter(job => inGroup(job, group));
    const matches = list.filter(j => {
      if ((skill && j.skill.toLowerCase() !== skill) || Number(j.amount) < Number(minimum)) return false;
      const text = [j.title,j.client,j.skill,j.brief].join(' ').toLowerCase();
      return words.every(w => text.includes(w));
    });
    if (sort === 'high') matches.sort((a,b) => Number(b.amount) - Number(a.amount));
    if (sort === 'low') matches.sort((a,b) => Number(a.amount) - Number(b.amount));
    if (sort === 'due') matches.sort((a,b) => a.due.localeCompare(b.due));
    const count = matches.length;
    const body = count ? matches.map(j => briefRow(j, words)).join('') : emptyBoard(!!list.length);
    return `<div class="jd-total" role="status">${count === list.length ? count : count + ' of ' + list.length}
      ${list.length === 1 ? 'job' : 'jobs'}${group === 'saved' && count ? ' saved on this device' : ''}</div>${body}`;
  }

  async function view() {
    const uid = UI.user.id;
    const {jobs} = await UI.api('/api/jobs');
    if (UI.user?.id !== uid) return '';
    const skills = new Map(jobs.map(j => [j.skill.toLowerCase(), j.skill]));
    if (board?.uid !== uid) board = {uid, group:'open', ...defaults};
    Object.assign(board, {jobs, saved:loadSaved(uid)});
    if (!skills.has(board.skill)) board.skill = '';
    const option = (value, label, current) =>
      `<option value="${e(value)}" ${value === current ? 'selected' : ''}>${e(label)}</option>`;
    return `<section class="jb-page jd-board">
      <div class="jd-tools">
        <h1>Find work</h1>
        <label class="find">${UI.icon('search')}<input type="search" placeholder="Search titles, briefs or clients"
          aria-label="Search jobs" data-jb-search value="${e(board.query)}" maxlength="120"></label>
        <div class="jd-options">
          <label>Skill<select data-jd-filter="skill">
            <option value="">All skills</option>
            ${[...skills].sort(([a],[b]) => a.localeCompare(b)).map(([k,v]) => option(k,v,board.skill)).join('')}
          </select></label>
          <label>Minimum budget (ZEC)<input type="number" data-jd-min step="any" min="0" placeholder="Any budget" value="${e(board.minimum)}"></label>
          <label>Sort jobs<select data-jd-filter="sort">
            ${Object.entries(sortLabels).map(([k,v]) => option(k,v,board.sort)).join('')}
          </select></label>
        </div>
        <button type="button" class="plain" data-jd-reset ${board.query || board.minimum || board.skill || board.sort !== 'newest' ? '' : 'hidden'}>Clear filters</button>
      </div>
      <div class="jd-feed">
        <div class="jd-tabs" role="group" aria-label="Show jobs">
          ${Object.entries(groups).map(([k,label]) =>
            `<button type="button" data-jd-group="${k}" aria-pressed="${board.group === k}">${label}</button>`).join('')}
        </div>
        <div class="jd-results">${results()}</div>
      </div>
    </section>`;
  }

  function filterJobs(page) {
    if (!page || board?.uid !== UI.user?.id) return;
    board.query = page.querySelector('[data-jb-search]').value;
    board.minimum = page.querySelector('[data-jd-min]').value;
    for (const select of page.querySelectorAll('[data-jd-filter]')) board[select.dataset.jdFilter] = select.value;
    for (const tab of page.querySelectorAll('[data-jd-group]')) tab.setAttribute('aria-pressed', tab.dataset.jdGroup === board.group);
    page.querySelector('.jd-tools [data-jd-reset]').hidden = !(board.query || board.skill || board.minimum || board.sort !== 'newest');
    page.querySelector('.jd-results').innerHTML = results();
  }

  async function post() {
    const {jobs} = await UI.api('/api/jobs');
    const mine = jobs.filter(j => j.owner === UI.user.id);
    const p = UI.me.profile;
    return `<div class="jb-page hire-new">
      <div class="jb-bar"><h1>Post a job</h1>
        ${mine.length ? '<button class="plain" type="button" data-hi-postings>My postings ('+mine.length+')</button>' : ''}
      </div>
      ${p ? `<div class="jb-columns">
        ${form('publish', input('title','Title',100) + input('skill','Skill',80) +
          `<label>Brief<textarea name="brief" rows="5" maxlength="4000" required placeholder="What should the freelancer deliver? Include scope, format and how you’ll review the work."></textarea></label>` +
          termsFields() + hint('Members will see your pseudonym, brief, budget and deadline. Keep contact and payment details private.') +
          submit('Publish job'))}
        <aside class="hire-sheet" aria-label="Listing preview">
          <div class="hire-sign">${UI.avatar(p.avatar)} <span>Posted by ${e(p.alias)}</span></div>
          <h2 data-hi-title>Your job title</h2>
          <p class="jb-credit" data-hi-skill>Skill needed</p>
          <p class="jb-body" data-hi-brief dir="auto">Your brief will appear here as you write.</p>
          <dl class="jb-terms">
            <div><dt>Budget</dt><dd data-hi-amount>— ZEC</dd></div>
            <div><dt>Due date</dt><dd data-hi-due>—</dd></div>
          </dl>
        </aside>
      </div>` : needProfile('publish a job')}
      <section class="jb-stack hire-postings" id="my-postings" tabindex="-1"><h2>My postings</h2>
        ${mine.length ? '<div class="jb-list">' + mine.map(j => row(j)).join('') + '</div>' :
          hint('Once you publish, open a posting here to review applications.')}
      </section>
    </div>`;
  }

  document.addEventListener('input', event => {
    const f = event.target.closest('[data-jb-action="publish"]');
    if (!f) return;
    const preview = f.closest('.hire-new').querySelector('.hire-sheet');
    const value = key => f.elements.namedItem(key).value.trim();
    const set = (key, text) => { preview.querySelector('[data-hi-'+key+']').textContent = text; };
    set('title', value('title') || 'Your job title');
    set('skill', value('skill') || 'Skill needed');
    set('brief', value('brief') || 'Your brief will appear here as you write.');
    set('amount', (value('amount') || '—') + ' ZEC');
    set('due', value('due') ? when(value('due')) : '—');
  });

  function terms(data) {
    return `<dl class="jb-terms">
      <div><dt>${data.scope ? 'Amount' : 'Budget'}</dt><dd>${e(data.amount)} ZEC</dd></div>
      <div><dt>Due date</dt><dd>${e(when(data.due))}</dd></div>
    </dl>`;
  }

  function skills(p) {
    return `<ul class="hire-skills" aria-label="Skills">${p.skills.map(s=>`<li>${e(s)}</li>`).join('')}</ul>`;
  }

  function application(job) {
    const p = UI.me.profile;
    if (!p) return needProfile('apply');
    return `<section class="hire-sheet jb-stack">
      <div class="jb-person">${UI.avatar(p.avatar)}<div><h2>Apply as ${e(p.alias)}</h2>${hint(e(p.role))}</div></div>
      ${form('apply', price('Your offer (ZEC)', job.amount) +
        '<label>Message to client<textarea name="message" required rows="5" maxlength="2000" placeholder="Describe your approach, relevant experience and what you can deliver by the deadline."></textarea></label>' +
        `<details><summary>What ${e(job.client)} will see</summary>
          ${copy(p.bio)}${skills(p)}
          ${hint(p.visible ? 'Your listed portfolio is accessible separately.' : 'Your portfolio stays out of search.')}
        </details>` +
        hint('This client keeps a copy of your profile and proposal, even if your profile is private. ' +
          (p.zns && p.showName ? 'It includes '+e(p.zns)+'. ' : '') +
          'If hired, you also share your current ZNS name privately with this client, even if hidden on your profile.') +
        submit('Apply'))}</section>`;
  }

  function hireDecision(a, job) {
    const name = e(a.profile.alias);
    return `<button type="button" class="primary" data-hire-open>Hire ${name}</button>
      <dialog class="hire-decision" aria-label="Confirm hire">
        <h2>Hire ${name}?</h2>
        <p>Choose ${name} for <strong>${e(job.title)}</strong> at their proposed fee of <strong>${e(a.amount)} ZEC</strong>.</p>
        <p>This closes applications. Only you and ${name} can enter the project room to agree on scope, milestones, price and deadline.</p>
        <p>No funds move when you hire.</p>
        ${form('hire', `<input type="hidden" name="applicationId" value="${e(a.id)}">
          <div class="jb-bar"><button class="plain" data-hire-close type="button" autofocus>Cancel</button>
          ${submit('Confirm hire')}</div>`)}
      </dialog>`;
  }

  document.addEventListener('click', event => {
    if (event.target.closest('[data-hi-postings]')) document.getElementById('my-postings').focus();
    const brief=event.target.closest('[data-read-brief]');
    if (brief) {
      const id=brief.dataset.readBrief;
      brief.disabled=true;
      UI.api('/api'+path(id)).then(({job})=>{
        if (brief.isConnected && job.owner===UI.user.id) UI.modal(job.title,
          '<div class="jb-page posted-brief">'+terms(job)+copy(job.brief)+link(path(id),'View project','primary')+'</div>');
      }).catch(error=>UI.toast(error.message)).finally(()=>{brief.disabled=false;});
    }
    const open = event.target.closest('[data-hire-open]');
    if (open) open.closest('.hire-candidate').querySelector('.hire-decision').showModal();
    const cancel = event.target.closest('[data-hire-close]');
    if (cancel) cancel.closest('dialog').close();
  });

  function applicant(a, job, canHire) {
    const p = a.profile;
    return `<article class="hire-candidate">
      <div class="jb-person">${UI.avatar(p.avatar)}
        <div><h3>${e(p.alias)}</h3>${p.role ? hint(e(p.role)) : ''}</div>
      </div>
      <div class="hire-fee"><strong>${e(a.amount)} ZEC</strong><span>${Number(a.amount) > Number(job.amount) ? 'Above budget' : Number(a.amount) === Number(job.amount) ? 'At budget' : 'Below budget'}</span></div>
      ${skills(p)}
      ${copy(a.message)}
      ${a.confirmedWork}
      <details><summary>Application profile</summary>
        ${p.bio ? copy(p.bio) : hint('No bio provided.')}
        ${p.showName && p.zns ? hint('Payment name · '+e(p.zns)+' · not checked') : ''}
        ${hint('Saved when the proposal was submitted.')}
      </details>
      <div class="hire-choice">
        ${p.visible ? link('/people/' + encodeURIComponent(a.applicant), 'View current portfolio') : hint('Unlisted profile')}
        ${canHire ? hireDecision(a, job) : ''}
      </div>
    </article>`;
  }

  function applications({job, applications:items}) {
    if (job.owner === UI.user.id) {
      return `<section class="jb-stack hire-review">
        ${job.stage === 'closed' ? hint('You closed this job. It no longer takes applications, and applicants see that it is closed.') : ''}
        <h2>Applications (${items.length})</h2>
        ${items.length ? `<div class="hire-compare">${items.map(a => applicant(a, job, job.stage === 'open')).join('')}</div>` :
          job.stage === 'open' ? hint('Your job is open. Proposals appear here. Only you can compare applicants.') : ''}
        ${job.stage === 'open' ? `<details><summary>Close this job</summary>${form('close',
          hint('It leaves the job board and nobody can apply or be hired. You cannot open it again, but you can post a new one.') + submit('Close job','secondary'))}</details>` : ''}
      </section>`;
    }
    if (items.length) return `<section class="jb-stack"><h2>Your application</h2>
      ${hint(job.stage === 'open' ? 'Sent. The decision will appear here.' : 'This job is closed. You were not hired.')}
      ${applicant(items[0], job, false)}
      ${job.stage === 'open' ? `<details><summary>Withdraw my application</summary>${form('withdraw',
        hint('The client will no longer see your proposal. You can apply again while the job is open.') + submit('Withdraw application','secondary'))}</details>` : ''}</section>`;
    return job.stage === 'open' ? application(job) : hint('Applications have closed.');
  }

  function negotiation(room, client) {
    const agreed = client ? room.clientAgreed : room.freelancerAgreed;
    return `<div class="rm-negotiate">
      ${agreed ? '' : form('agree', submit('Agree to terms'))}
      <details><summary>Propose terms</summary>
        ${form('propose', area('scope','Scope',4000,room.scope,4) +
          area('milestones','Milestones',2010,room.milestones.join('\n')) +
          hint('One per line. Up to ten milestones of 200 characters each.') +
          termsFields(room) +
          hint('You agree to the new terms when you send them. The other participant must review and agree again.') +
          submit('Send proposal'))}
      </details>
    </div>`;
  }

  function payName(room, client, partner) {
    const {paymentName:now, paymentNext:next, stage} = room;
    if (stage === 'ended' && !now) return '';
    const who = e(partner), hidden = `<input type="hidden" name="name" value="${e(next)}">`;
    const current = now ? `<p>${client ? who + ' is paid' : 'You are paid'} at <b>${e(now)}</b>. Nobody has checked who owns this name.</p>` :
      next ? '' : `<p>${client ? who + ' has not given a payment name yet.' : 'You have not given a payment name yet, so the client cannot prepare a payment in Zingo.'}</p>`;
    let action = '';
    if (next && client) action = `<p><b>${who} asks to be paid at ${e(next)}${now ? ' instead' : ''}.</b> If you are not sure it is really them, ask in a way you already trust before you agree.</p>
      <div class="jb-bar">${form('agreeName', hidden + submit('Agree to ' + e(next)))}${form('declineName', hidden + submit('Decline','secondary'))}</div>`;
    else if (next) action = `<p>Waiting for ${who} to agree to <b>${e(next)}</b>. Until then nothing changes.</p>`;
    if (!client && stage !== 'ended') action += form('offerName', input('name', now || next ? 'Another payment name' : 'Your payment name', 68) +
      hint('Lowercase letters and digits, ending in .zcash. ' + who + ' has to agree before it is used.') + submit('Ask ' + who + ' to use it','secondary'));
    return `<details class="rm-payname" ${next || !now ? 'open' : ''}><summary>Payment name</summary>${current}${action}</details>`;
  }

  function ending(room, partner) {
    if (!['hired','agreed','submitted','revision'].includes(room.stage)) return '';
    return `<details class="rm-end"><summary>End this contract</summary>${form('end', area('text','Tell ' + e(partner) + ' why',1000) +
      hint('The contract stops for both of you and cannot be reopened. No work counts as accepted, so it cannot be confirmed. Both of you can still read this room and write here. Workproof holds no money, so settle anything you owe each other directly.') +
      submit('End contract','secondary'))}</details>`;
  }

  function delivery(job, room, client) {
    if (room.stage === 'hired') return negotiation(room, client);
    const versions = room.versions || [];
    const latest = versions.at(-1);
    const revision = room.stage === 'revision';
    const accepted = room.stage === 'accepted';
    const split = versions.length > 1 || versions.some(v => v.feedback);
    const history = versions.slice().reverse().map(v => {
      const current = v === latest;
      const label = {submitted:'Awaiting review',revision:'Changes requested',accepted:'Accepted'}[v.decision];
      const submitted = v.submittedAt ? new Date(v.submittedAt).toLocaleString('en-US',{
        month:'short',day:'numeric',hour:'numeric',minute:'2-digit'
      }) : '';
      return `<details class="rm-version" ${current ? 'open' : ''}>
        <summary>Version ${e(v.number)}${current ? ' · Current' : ''}<span>${e(label)}</span></summary>
        <div class="rm-review ${split ? 'rm-split' : ''}">
          <div><strong>Delivery${submitted ? ' · '+e(submitted) : ''}</strong>
            <div class="rm-scroll" tabindex="0" aria-label="Version ${e(v.number)} delivery">${copy(v.delivery)}</div></div>
          ${split ? `<div><strong>Client feedback</strong>${v.feedback ?
            `<div class="rm-scroll" tabindex="0" aria-label="Version ${e(v.number)} feedback">${copy(v.feedback)}</div>` :
            hint(v.decision === 'accepted' ? 'Accepted without further changes.' : 'Review pending.')}</div>` : ''}
        </div>
      </details>`;
    }).join('');
    let actions = '';
    if (accepted) actions = room.panel + UI.settlement(job,room);
    else if (room.stage === 'submitted' && client) {
      actions = `<details class="rm-accept"><summary>Accept work</summary>
        ${form('accept', hint('Accepting version ' + e(latest?.number) + ' closes review and opens the payment step. No funds move here.') +
          submit('Confirm acceptance'))}</details>
        ${form('revise',area('text','Feedback',2000,'',3) + submit('Request revision','secondary'))}`;
    } else if (!client && (revision || room.stage === 'agreed')) {
      actions = form('submit', area('text','Delivery',12000,revision ? room.delivery : '',6) + room.fields +
        hint(revision ? 'Edit your last delivery above. Earlier versions stay available for comparison.' :
          'Submit all milestones together. The client can accept this delivery or request changes.') +
        submit(revision ? 'Submit revision' : 'Submit work'));
    } else actions = room.panel;
    return `<div class="rm-delivery jb-stack">${history ? '<div>'+history+'</div>' : ''}${actions}</div>`;
  }

  function log(room, client, partner) {
    const self = client ? 'client' : 'freelancer';
    const messages = room.messages.map(m => `<li class="${m.role === self ? 'jb-own' : 'rm-them'}">
      <strong>${m.role === self ? 'You' : e(partner)}</strong>${copy(m.text)}</li>`).join('');
    return messages ? `<div class="jb-log" tabindex="0" role="region" aria-label="Conversation with ${e(partner)}"><ol>${messages}</ol></div>` :
      hint('Discuss the brief here. Changes to terms need a proposal.');
  }

  function chat(room, client, partner) {
    return `<section class="rm-chat jb-stack" aria-label="Private room">
      <h2>${UI.icon('lock')} Private room</h2>
      ${hint('Visible to you and '+e(partner)+' in Workproof. Messages are stored on the local server.')}
      <div data-rm-log aria-live="polite">${log(room,client,partner)}</div>
      ${form('chat',area('text','Private message',2000,'',2)+submit('Send','secondary'))}
      ${hint('New messages and changes appear here by themselves.')}
    </section>`;
  }

  const partnerName = ({applications,room}) =>
    applications.find(a => a.applicant === room.freelancer)?.profile.alias || 'Freelancer';
  function workroom({job, applications, room}) {
    const client = room.client === UI.user.id;
    const freelancer = partnerName({applications,room});
    const partner = client ? freelancer : job.client;
    const mine = client ? room.clientAgreed : room.freelancerAgreed;
    const theirs = client ? room.freelancerAgreed : room.clientAgreed;
    const negotiating = room.stage === 'hired';
    const version = room.versions?.at(-1)?.number;
    const next = {
      hired: mine ? 'Waiting for '+partner+' to agree' : theirs ? 'Review '+partner+'’s proposal' : 'Review the proposed terms',
      agreed: client ? 'Waiting for delivery from '+partner : 'Submit your work',
      submitted: client ? 'Review version '+version : 'Waiting for '+partner+' to review version '+version,
      revision: client ? 'Waiting for a revision from '+partner : 'Revise your delivery',
      accepted:'Version '+version+' accepted',
      ended:(room.endedBy === (client ? 'client' : 'freelancer') ? 'You' : partner)+' ended this contract'
    }[room.stage];
    const status = {hired:'Proposed',agreed:'In progress',submitted:'In review',revision:'In revision',accepted:'Accepted',ended:'Ended'}[room.stage];
    const assent = (who,yes) => `<span>${yes ? UI.icon('check') : ''}${e(who)} · ${yes ? 'Agreed' : 'Pending'}</span>`;
    return `<div class="rm-layout">
      <section class="rm-main jb-stack">
        <h2>${e(next)}</h2>
        ${room.stage === 'ended' ? copy(room.endNote) + hint('No work was accepted in this contract. The room stays readable for both of you.') : ''}
        <dl class="rm-facts">
          <div><dt>${negotiating ? 'Proposed' : 'Agreed'} fee</dt><dd>${e(room.amount)} ZEC</dd></div>
          <div><dt>Due date</dt><dd>${e(when(room.due))}</dd></div>
          <div><dt>${client ? 'Freelancer' : 'Client'}</dt><dd>${e(partner)}</dd></div>
        </dl>
        <details class="rm-terms" ${negotiating || room.stage === 'agreed' ? 'open' : ''}>
          <summary>Scope and milestones <span>Terms v${e(room.termsVersion)}</span></summary>
          <div class="rm-scroll" tabindex="0" aria-label="Project scope">${copy(room.scope)}</div>
          <div class="rm-plan"><strong>${status}</strong> · All milestones reviewed together</div>
          <ol>${room.milestones.map(m => '<li>'+e(m)+'</li>').join('')}</ol>
          <div class="rm-assent">${assent('You',mine)}${assent(partner,theirs)}</div>
        </details>
        ${payName(room,client,partner)}
        ${delivery(job,room,client)}
        ${ending(room,partner)}
      </section>
      ${chat(room,client,partner)}
    </div>`;
  }

  const applicationsCount = ({job,applications,room}) => {
    const c = room?.confirmation;
    return [job.stage,applications.length,c?.state,c?.record?.signature,c?.contact].join(':');
  };
  async function detail(id) {
    const data = await UI.api('/api' + path(id));
    const {job,room} = data;
    const owner = job.owner === UI.user.id;
    for (const a of room ? [] : data.applications) a.confirmedWork = await Confirmations.applicant(a.confirmed);
    if (room) {
      room.panel = await Confirmations.room(data,owner ? partnerName(data) : job.client);
      room.fields = await Confirmations.deliveryFields(data);
    }
    if(location.pathname===path(id) && owner){
      document.querySelectorAll('.mast nav [data-go]').forEach(b=>{
        if(b.dataset.go==='/post')b.setAttribute('aria-current','page');
        else b.removeAttribute('aria-current');
      });
    }
    const heading = `<div><h1>${e(job.title)}</h1>
      <p class="jb-credit">${e(job.skill)} · ${e(job.client)}</p></div>`;
    const brief = `<section class="jb-stack hire-brief">
      ${heading}${terms(job)}
      ${owner ? '' : copy(job.brief)}
    </section>`;
    return `<div class="jb-page jb-stack" data-jb-id="${e(job.id)}" data-jb-revision="${e(room?.revision)}" data-count="${applicationsCount(data)}" data-messages="${room?.messages.length ?? 0}">
      <div class="jb-bar">${link(owner ? '/post#my-postings' : '/jobs', UI.icon('back') +
        (owner ? ' My postings' : ' Find work'))}${refresh}</div>
      ${room ? heading + workroom(data) :
        `<div class="${owner ? 'hire-client' : 'jb-columns hire-pitch'}">${brief}${applications(data)}</div>`}
    </div>`;
  }

  document.addEventListener('input', event => {
    if (event.target.matches('[data-jb-search],[data-jd-min]')) filterJobs(event.target.closest('.jd-board'));
  });
  document.addEventListener('change', event => {
    if (event.target.matches('[data-jd-filter]')) filterJobs(event.target.closest('.jd-board'));
  });
  document.addEventListener('click', event => {
    const btn = event.target.closest('.jd-board button');
    if (!btn || board?.uid !== UI.user?.id) return;
    const page = btn.closest('.jd-board');
    const {jdGroup, jdSave} = btn.dataset;
    if (jdSave) {
      const saved = loadSaved(board.uid);
      if (btn.getAttribute('aria-pressed') === 'true') saved.delete(jdSave);
      else saved.add(jdSave);
      try {
        localStorage.setItem(key(board.uid),JSON.stringify([...saved]));
      } catch {
        UI.toast('Could not save this change. Check browser storage permissions.');
        return;
      }
      board.saved = saved;
      filterJobs(page);
      const same = [...page.querySelectorAll('.jd-save')].find(b => b.dataset.jdSave === jdSave);
      (same || page.querySelector('[data-jd-group="saved"]')).focus({preventScroll:true});
      UI.toast(saved.has(jdSave) ? 'Saved on this device.' : 'Removed from saved jobs.');
      return;
    }
    if (jdGroup) board.group = jdGroup;
    else if (btn.matches('[data-jd-reset],[data-jd-browse]')) {
      if (btn.hasAttribute('data-jd-browse')) board.group = 'open';
      page.querySelector('[data-jb-search]').value = '';
      page.querySelector('[data-jd-min]').value = '';
      page.querySelectorAll('[data-jd-filter]').forEach(select => select.selectedIndex = 0);
      page.querySelector('[data-jb-search]').focus();
    } else return;
    filterJobs(page);
  });
  document.addEventListener('click', event => {
    const btn = event.target.closest('button');
    if (!btn) return;
    if (btn.hasAttribute('data-jb-go')) UI.go(btn.dataset.jbGo);
    if (btn.hasAttribute('data-jb-edit')) UI.editProfile();
    if (btn.hasAttribute('data-jb-refresh')) {
      const page = btn.closest('.jb-page');
      if (!page.hasAttribute('aria-busy')) refreshPage(page);
    }
  });

  // Observe while visible. Never replace an active draft or a review in progress.
  let observing = false;
  async function observe() {
    const page = document.querySelector('.jb-page[data-jb-id]');
    if (!page || observing || document.hidden || page.hasAttribute('aria-busy') ||
        document.querySelector('dialog[open]') || !UI.user) return;
    observing = true;
    try {
      const data = await UI.api('/api/jobs/' + encodeURIComponent(page.dataset.jbId));
      if (!page.isConnected || page.hasAttribute('aria-busy')) return;
      const {room,job} = data;
      const thread = page.querySelector('[data-rm-log]'); // Missing until the room itself opens.
      if (room && thread && String(room.messages.length) !== page.dataset.messages) {
        const client = room.client === UI.user.id;
        thread.innerHTML = log(room,client,client ? partnerName(data) : job.client);
        page.dataset.messages = room.messages.length;
      }
      if (applicationsCount(data) === page.dataset.count && String(room?.revision ?? '') === page.dataset.jbRevision) return;
      // A passphrase is never copied, so a page where one is being typed waits.
      if ([...page.querySelectorAll('[data-cw-pass]')].some(field => field.value)) {
        const button = page.querySelector('[data-jb-refresh]');
        button.textContent = 'Show updates';
        button.className = 'secondary';
        return;
      }
      await refreshPage(page);
    } catch {
      const button=page.querySelector('[data-jb-refresh]');
      if(button)button.textContent='Retry refresh';
    } finally { observing=false; }
  }
  setInterval(observe, 6000);
  document.addEventListener('visibilitychange', observe);

  // Unsent text survives refreshes and a new sign-in by the same person. It is
  // kept in memory only. Passphrase fields have no name and are never included.
  function collect(page = document.querySelector('.jb-page'), submitted) {
    const drafts = [];
    for (const f of page?.querySelectorAll('.jb-form') ?? []) {
      if (f === submitted) continue;
      for (const field of f.querySelectorAll('textarea[name], input[name]:not([type=hidden])')) {
        const focus = field === document.activeElement;
        if (field.value === field.defaultValue && !focus) continue;
        const caret = focus && /^(text|textarea)$/.test(field.type) ? [field.selectionStart,field.selectionEnd] : null;
        drafts.push({action:f.dataset.jbAction || f.dataset.cwForm, name:field.name, value:field.value, focus, caret});
      }
    }
    return drafts;
  }
  const foldName = details => details.querySelector('summary')?.firstChild?.textContent.trim();
  async function refreshPage(page, submitted) {
    const user = UI.user.id, top = window.scrollY;
    let drafts = [], folds = new Map();
    await UI.render(() => {
      drafts = collect(page,submitted);
      folds = new Map([...page.querySelectorAll('details')].map(d => [foldName(d),d.open]));
    });
    const next = document.querySelector('.jb-page[data-jb-id]');
    if (user !== UI.user?.id || next?.dataset.jbId !== page.dataset.jbId) return;
    if (!submitted) {
      for (const d of next.querySelectorAll('details')) if (folds.has(foldName(d))) d.open = folds.get(foldName(d));
      window.scrollTo(0,top);
    }
    restore(drafts);
  }
  function restore(drafts) {
    const next = document.querySelector('.jb-page');
    for (const {action,name,value,focus,caret} of next ? drafts : []) {
      const f = next.querySelector(`[data-jb-action="${action}"],[data-cw-form="${action}"]`);
      const field = f?.elements.namedItem(name);
      if (!field) continue;
      field.value = value;
      if (focus) {
        field.focus({preventScroll:true});
        if (caret) field.setSelectionRange(...caret);
      }
      const panel = f.closest('details');
      if (panel) panel.open = true;
      if (action === 'propose') {
        f.querySelector('[role="alert"]').textContent =
          'Draft restored. Compare it with the current terms above before sending.';
      }
    }
  }

  function formValues(form) {
    const body = Object.fromEntries(new FormData(form));
    for (const field in body) {
      body[field] = body[field].trim();
      if (!body[field]) throw Error('Complete each field before continuing.');
    }
    if (body.amount && (!/^\d{1,8}(\.\d{1,8})?$/.test(body.amount) || !/[1-9]/.test(body.amount))) {
      throw Error('Enter a positive ZEC amount with up to eight decimal places, such as 0.05.');
    }
    if (body.milestones) {
      body.milestones = body.milestones.split('\n').map(s => s.trim()).filter(Boolean);
      if (body.milestones.length > 10 || body.milestones.some(s => s.length > 200)) {
        throw Error('Use up to ten milestones, each no longer than 200 characters.');
      }
    }
    return body;
  }

  document.addEventListener('submit', async event => {
    const f = event.target;
    if (!f.matches('form[data-jb-action]')) return;
    event.preventDefault();
    const page = f.closest('.jb-page');
    if (page.hasAttribute('aria-busy')) return;
    const error = f.querySelector('[role="alert"]');
    const button = f.querySelector('[type="submit"]');
    error.textContent = '';
    try {
      const action = f.dataset.jbAction;
      const body = formValues(f);
      let url = '/api/jobs';
      if (action !== 'publish') {
        url = '/api' + path(page.dataset.jbId);
        if (['apply','hire','close','withdraw'].includes(action)) url += '/' + action;
        else {
          url += '/room';
          body.revision = Number(page.dataset.jbRevision);
          body.action = action;
        }
      }
      page.setAttribute('aria-busy', 'true');
      button.disabled = true;
      if (action === 'submit') await Confirmations.beforeDelivery(f, page.dataset.jbId);
      const response = await UI.api(url, {method:'POST', body});
      if (!page.isConnected) return;
      if (action === 'publish') UI.go(path(response.job.id));
      else await refreshPage(page, f);
    } catch (err) {
      error.textContent = err.message;
    } finally {
      page.removeAttribute('aria-busy');
      button.disabled = false;
    }
  });

  window.Jobs = {view, post, detail, refresh:refreshPage, drafts:() => collect(), restore};
})();
