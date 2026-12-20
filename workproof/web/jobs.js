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
  const hint = text => `<p class="soft">${text}</p>`;
  const copy = text => `<div class="prose">${Look.prose(text)}</div>`;
  // A posting carries only the client's name. Your own side has your picture.
  const face = (job, cls) => job.owner && job.owner === UI.user.id ? UI.avatar(UI.me.profile?.avatar,job.client,cls) : UI.avatar('',job.client,cls);
  const hueOf = job => Look.hue(job.owner && job.owner === UI.user.id ? {avatar:UI.me.profile?.avatar,name:job.client} : {name:job.client});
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

  function posting(job) {
    return `<li><button type="button" class="contract" data-jb-go="${e(path(job.id))}">${face(job)}
      <strong dir="auto">${e(job.title)}</strong><span>${e(job.amount)} ZEC · due ${e(when(job.due))}</span><b>${e(status(job))}</b></button>
      <button class="plain" data-read-brief="${e(job.id)}" type="button" aria-label="View brief for ${e(job.title)}">View brief</button></li>`;
  }

  const groups = {open:'Open', saved:'Saved', applied:'Applied', mine:'Posted by me'};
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

  function jobRow(job) {
    return `<li><button type="button" class="job hue-${hueOf(job)}" data-job="${e(job.id)}" aria-current="${job.id === board.chosen}">
      ${face(job)}
      <span class="job-text"><strong dir="auto">${e(job.title)}</strong><span dir="auto">${e(job.client)}</span></span>
      <span class="job-terms"><b class="number">${e(job.amount)}<small> ZEC</small></b><span>${job.applied || job.stage !== 'open' ? e(status(job)) : 'Due ' + e(when(job.due).replace(/, \d+$/,''))}</span></span>
    </button></li>`;
  }
  // The job in full. It stands beside the list, and at the top of its own page.
  function briefTop(job, heading) {
    return `<header class="brief-top field hue-${hueOf(job)}"><div><${heading} dir="auto" class="${Look.size(job.title,36,60)}">${e(job.title)}</${heading}><p dir="auto">${e(job.client)}</p></div>${face(job,'stand')}</header>
      <dl class="brief-terms"><div><dt>Budget</dt><dd class="number">${e(job.amount)} ZEC</dd></div><div><dt>Due</dt><dd>${e(when(job.due))}</dd></div><div><dt>Skill</dt><dd dir="auto">${e(job.skill)}</dd></div></dl>`;
  }
  function brief(job) {
    if (!job) return '';
    const mine = job.owner === board.uid, saved = board.saved.has(job.id);
    const label = mine || job.applied || job.stage !== 'open' ? 'Open this job' : 'Apply for this job';
    return `<div class="brief-scroll" tabindex="0" role="region" aria-label="Job details">${briefTop(job,'h2')}
        <div class="brief-text">${copy(job.brief)}</div></div>
      <div class="brief-foot">${link(path(job.id),label,'primary')}
        ${mine ? '' : `<button type="button" class="secondary jd-save" data-jd-save="${e(job.id)}" aria-pressed="${saved}">${UI.icon('keep')}<span>${saved ? 'Saved' : 'Save'}</span></button>`}</div>`;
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
      saved:['No saved jobs available', 'Press Save on a job to keep it here on this device while you have access.', browse]
    }[board.group];
    return `<div class="empty"><h2>${title}</h2>${hint(message)}${action}</div>`;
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
    if (!matches.some(j => j.id === board.chosen)) board.chosen = matches[0]?.id;
    board.matches = matches;
    return `<p class="sr" role="status">${count === list.length ? count : count + ' of ' + list.length}
      ${list.length === 1 ? 'job' : 'jobs'}${group === 'saved' && count ? ' saved on this device' : ''}</p>
      ${count ? `<ul class="jobs">${matches.map(jobRow).join('')}</ul>` : emptyBoard(!!list.length)}`;
  }
  const chosen = () => board.matches.find(j => j.id === board.chosen);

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
    const list = results();
    return `<div class="board jd-board">
      <section class="board-list" aria-label="Jobs">
        <h1 class="sr">Find work</h1>
        <label class="find">${UI.icon('search')}<input type="search" placeholder="Search titles, briefs or clients"
          aria-label="Search jobs" data-jb-search value="${e(board.query)}" maxlength="120"></label>
        <div class="board-filters">
          <label>Skill<select data-jd-filter="skill">
            <option value="">All skills</option>
            ${[...skills].sort(([a],[b]) => a.localeCompare(b)).map(([k,v]) => option(k,v,board.skill)).join('')}
          </select></label>
          <label>From, ZEC<input type="number" data-jd-min step="any" min="0" placeholder="Any" value="${e(board.minimum)}"></label>
          <label>Order<select data-jd-filter="sort">
            ${Object.entries(sortLabels).map(([k,v]) => option(k,v,board.sort)).join('')}
          </select></label>
        </div>
        <div class="board-groups"><div class="tabs" role="group" aria-label="Show jobs">
          ${Object.entries(groups).map(([k,label]) =>
            `<button type="button" class="tab" data-jd-group="${k}" aria-pressed="${board.group === k}">${label}</button>`).join('')}</div>
          <button type="button" class="plain" data-jd-reset ${board.query || board.minimum || board.skill || board.sort !== 'newest' ? '' : 'hidden'}>Clear filters</button></div>
        <div class="jd-results">${list}</div>
      </section>
      <article class="brief" data-jd-brief ${chosen() ? '' : 'hidden'}>${brief(chosen())}</article>
    </div>`;
  }

  function filterJobs(page) {
    if (!page || board?.uid !== UI.user?.id) return;
    board.query = page.querySelector('[data-jb-search]').value;
    board.minimum = page.querySelector('[data-jd-min]').value;
    for (const select of page.querySelectorAll('[data-jd-filter]')) board[select.dataset.jdFilter] = select.value;
    for (const tab of page.querySelectorAll('[data-jd-group]')) tab.setAttribute('aria-pressed', tab.dataset.jdGroup === board.group);
    page.querySelector('.board-groups [data-jd-reset]').hidden = !(board.query || board.skill || board.minimum || board.sort !== 'newest');
    page.querySelector('.jd-results').innerHTML = results();
    showBrief(page);
  }
  function showBrief(page) {
    const pane = page.querySelector('[data-jd-brief]'), job = chosen();
    pane.hidden = !job;
    pane.innerHTML = brief(job);
  }

  async function post() {
    const {jobs} = await UI.api('/api/jobs');
    const mine = jobs.filter(j => j.owner === UI.user.id);
    const p = UI.me.profile;
    return `<div class="jb-page page post-page">
      <section><h1>Post a job</h1>
      ${p ? form('publish', input('title','Title',100) + input('skill','Skill',80) +
          `<label>Brief<textarea class="is-long" name="brief" rows="10" maxlength="4000" required aria-describedby="brief-help" placeholder="What should the freelancer deliver? Include scope, format and how you’ll review the work."></textarea></label>
          <p class="soft" id="brief-help">Up to 4,000 characters. An empty line starts a new paragraph, and lines that begin with a dash become a list.</p>` +
          termsFields() + hint('Members will see your pseudonym, brief, budget and deadline. Keep contact and payment details private.') +
          submit('Publish job')) : needProfile('publish a job')}</section>
      <section id="my-postings" tabindex="-1"><h2>My postings</h2>
        ${mine.length ? '<ul class="contracts postings">' + mine.map(posting).join('') + '</ul>' :
          hint('Once you publish, open a posting here to review applications.')}
      </section>
    </div>`;
  }

  function skills(p) {
    return `<ul class="skills" aria-label="Skills">${p.skills.map(s=>`<li dir="auto">${e(s)}</li>`).join('')}</ul>`;
  }

  function application(job) {
    const p = UI.me.profile;
    if (!p) return needProfile('apply');
    return `<section class="step-card">
      <div class="jb-person">${UI.avatar(p.avatar,p.alias)}<div><h2>Apply as ${e(p.alias)}</h2><p>${e(p.role)}</p></div></div>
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
    return `<button type="button" class="primary" data-hire-open aria-label="Hire ${name}">Hire</button>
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
    const brief=event.target.closest('[data-read-brief]');
    if (brief) {
      const id=brief.dataset.readBrief;
      brief.disabled=true;
      UI.api('/api'+path(id)).then(({job})=>{
        if (brief.isConnected && job.owner===UI.user.id) UI.modal(job.title,
          '<div class="posted-brief"><p><b>'+e(job.amount)+' ZEC</b>, due '+e(when(job.due))+'</p>'+copy(job.brief)+link(path(id),'Open this job','primary')+'</div>');
      }).catch(error=>UI.toast(error.message)).finally(()=>{brief.disabled=false;});
    }
    const open = event.target.closest('[data-hire-open]');
    if (open) open.closest('.hire-candidate').querySelector('.hire-decision').showModal();
    const cancel = event.target.closest('[data-hire-close]');
    if (cancel) cancel.closest('dialog').close();
  });

  function applicant(a, job, canHire) {
    const p = a.profile, apart = Math.round((Number(a.amount) - Number(job.amount)) * 1e8) / 1e8;
    return `<article id="a-${e(a.id)}" class="hire-candidate applicant field hue-${Look.hue({avatar:p.avatar,name:p.alias})}">
      <div class="applicant-top">${UI.avatar(p.avatar,p.alias,'stand')}<div><h3 dir="auto" class="${Look.size(p.alias,8,24)}">${e(p.alias)}</h3>${p.role ? `<p dir="auto">${e(p.role)}</p>` : ''}</div></div>
      <div class="applicant-fee"><b class="number">${e(a.amount)}<small> ZEC</small></b><span>${apart > 0 ? 'Above budget' : apart < 0 ? 'Below budget' : 'At budget'}</span>${canHire ? hireDecision(a, job) : ''}</div>
      <div class="applicant-work">${a.confirmedWork}</div>
      <div class="applicant-words">${Look.clamp(a.message,'Read the whole message')}</div>
      <div class="applicant-do">${skills(p)}
        <details><summary>Profile sent with this application</summary>
          ${p.bio ? copy(p.bio) : hint('No description provided.')}
          ${p.showName && p.zns ? hint('Payment name · '+e(p.zns)+' · not checked') : ''}
          ${hint('Saved when the proposal was submitted.')}
        </details>
        ${p.visible ? link('/people/' + encodeURIComponent(a.applicant), 'See the current profile','secondary is-wide') : hint('This profile is not listed')}
      </div>
    </article>`;
  }
  const lineUp = items => `<nav class="line-up" aria-label="Applicants">${items.map(({id,amount,profile:p}) =>
    `<button type="button" class="field hue-${Look.hue({avatar:p.avatar,name:p.alias})}" data-applicant="a-${e(id)}">${UI.avatar(p.avatar,p.alias)}<span><strong dir="auto">${e(p.alias)}</strong><span class="number">${e(amount)} ZEC</span></span></button>`).join('')}</nav>`;

  function applications({job, applications:items}) {
    if (job.owner === UI.user.id) {
      return `${items.length > 1 ? lineUp(items) : ''}
        ${items.length ? `<section class="applicants" aria-label="Applications">${items.map(a => applicant(a, job, job.stage === 'open')).join('')}</section>` : ''}
        <section class="page owner-brief">
        ${job.stage === 'closed' ? hint('You closed this job. It no longer takes applications, and applicants see that it is closed.') :
          items.length ? '' : '<div class="empty"><h2>No applications yet</h2><p>Your job is open. Offers appear here by themselves, and only you can compare them.</p></div>'}
        <details ${items.length ? '' : 'open'}><summary>Your brief</summary>${copy(job.brief)}</details>
        ${job.stage === 'open' ? `<details><summary>Close this job</summary>${form('close',
          hint('It leaves the job board and nobody can apply or be hired. You cannot open it again, but you can post a new one.') + submit('Close job','secondary'))}</details>` : ''}
      </section>`;
    }
    if (items.length) return `<section class="jb-stack own-application"><h2>Your application</h2>
      ${hint(job.stage === 'open' ? 'Sent. The decision will appear here.' : 'This job is closed. You were not hired.')}
      ${applicant(items[0], job, false)}
      ${job.stage === 'open' ? `<details><summary>Withdraw my application</summary>${form('withdraw',
        hint('The client will no longer see your proposal. You can apply again while the job is open.') + submit('Withdraw application','secondary'))}</details>` : ''}</section>`;
    return job.stage === 'open' ? application(job) : hint('Applications have closed.');
  }

  function negotiation(room, client) {
    const agreed = client ? room.clientAgreed : room.freelancerAgreed;
    return `<div class="step-card">
      <h2>${agreed ? 'You agreed to these terms' : 'Agree to the terms below'}</h2>
      ${agreed ? hint('Work starts when the other side agrees too.') : form('agree', submit('Agree to terms'))}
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

  function delivery(job, room, client, partner, maker) {
    if (room.stage === 'hired') return negotiation(room, client);
    const versions = room.versions || [];
    const latest = versions.at(-1);
    const revision = room.stage === 'revision';
    const accepted = room.stage === 'accepted';
    // The newest version stays open with everything in it. Earlier ones are folded.
    const history = versions.slice().reverse().map(v => {
      const current = v === latest;
      const label = {submitted:'Waiting for review',revision:'Changes requested',accepted:'Accepted'}[v.decision];
      const submitted = v.submittedAt ? new Date(v.submittedAt).toLocaleString('en-US',{
        month:'short',day:'numeric',hour:'numeric',minute:'2-digit'
      }) : '';
      const body = `<div class="version-text" aria-label="Version ${e(v.number)} delivery" role="group">${current ? Look.clamp(v.delivery,'Read the whole delivery','is-tall') : copy(v.delivery)}</div>
        ${v.feedback ? `<div class="version-reply"><h4>${client ? 'You asked for changes' : e(partner) + ' asked for changes'}</h4>${copy(v.feedback)}</div>` : ''}`;
      const head = `Version ${e(v.number)}`;
      return current && !accepted ? `<section class="version is-now"><header>${maker}<h2>${head}</h2><p>${e(label)}${submitted ? '<time>' + e(submitted) + '</time>' : ''}</p></header>${body}</section>`
        : `<details class="version"><summary>${head}<span class="soft">${e(label)}${submitted ? ' · ' + e(submitted) : ''}</span></summary>${body}</details>`;
    }).join('');
    let actions = '';
    if (accepted) actions = UI.facts(room) + room.panel + UI.settlement(job,room);
    else if (room.stage === 'submitted' && client) {
      actions = `<div class="step-card"><details class="rm-accept"><summary>Accept version ${e(latest?.number)}</summary>
        ${form('accept', hint('Accepting version ' + e(latest?.number) + ' closes review and opens the payment step. No funds move here.') +
          submit('Confirm acceptance'))}</details>
        <details class="rm-change"><summary>Ask for changes</summary>${form('revise',area('text','What should change?',2000,'',4) + submit('Send to ' + e(partner),'secondary'))}</details></div>`;
    } else if (!client && (revision || room.stage === 'agreed')) {
      actions = '<div class="step-card">' + form('submit', area('text','Delivery',12000,revision ? room.delivery : '',10) + room.fields +
        hint(revision ? 'Edit your last delivery above. Earlier versions stay available for comparison.' :
          'Submit all milestones together. The client can accept this delivery or request changes.') +
        submit(revision ? 'Submit revision' : 'Submit work')) + '</div>';
    } else actions = room.panel;
    const list = history ? '<div class="versions">' + history + '</div>' : '';
    return room.stage === 'submitted' ? list + actions : actions + list;
  }

  function log(room, client, partner) {
    const self = client ? 'client' : 'freelancer';
    const messages = room.messages.map(m => `<li class="${m.role === self ? 'is-mine' : ''}">
      ${m.role === self ? UI.avatar(UI.me.profile?.avatar,UI.me.profile?.alias) : room.partnerFace}
      <div><span class="sr">${m.role === self ? 'You' : e(partner)}</span>${copy(m.text)}</div></li>`).join('');
    return messages ? `<div class="jb-log" tabindex="0" role="region" aria-label="Conversation with ${e(partner)}"><ol>${messages}</ol></div>` :
      hint('Discuss the brief here. Changes to terms need a proposal.');
  }

  function chat(room, client, partner) {
    return `<section class="talk" aria-label="Private room">
      <h2>${UI.icon('lock')}Private messages</h2>
      <div data-rm-log aria-live="polite">${log(room,client,partner)}</div>
      ${form('chat',area('text','Message to ' + e(partner),2000,'',2)+submit('Send','secondary'))}
      ${hint('Only you and '+e(partner)+' see these in Workproof. They are stored on the server and arrive by themselves.')}
    </section>`;
  }

  const partnerName = ({applications,room}) =>
    applications.find(a => a.applicant === room.freelancer)?.profile.alias || 'Freelancer';
  // Their picture as you may see it. The client knows the freelancer's, and a posting has only the client's name.
  const faceOf = ({job,applications,room}, cls) => {
    const p = room.client === UI.user.id ? applications.find(a => a.applicant === room.freelancer)?.profile : null;
    return p ? UI.avatar(p.avatar,p.alias,cls) : room.client ? UI.avatar('','Freelancer',cls) : UI.avatar('',job.client,cls);
  };
  function workroom(data) {
    const {job,applications,room} = data;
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
    const status = {hired:'Proposed',agreed:'In progress',submitted:'In review',revision:'In revision',accepted:client ? 'Next, confirm the job and pay in Zingo' : 'Next, check the payment in Zingo',ended:'Nothing more can be delivered here'}[room.stage];
    const assent = (who,yes) => `<span>${yes ? UI.icon('check') : ''}${e(who)} · ${yes ? 'Agreed' : 'Pending'}</span>`;
    const me = {avatar:UI.me.profile?.avatar,name:UI.me.profile?.alias || 'You'};
    const worker = client ? {avatar:applications.find(a => a.applicant === room.freelancer)?.profile.avatar,name:freelancer} : me;
    const owner = client ? me : {name:job.client};
    const picture = (p,cls) => UI.avatar(p.avatar,p.name,cls);
    room.partnerFace = faceOf(data);
    return `<div class="meet">
        <section class="meet-work field hue-${Look.hue(worker)}" aria-label="Agreed work"><div><h1 dir="auto" class="${Look.size(job.title,28,60)}">${e(job.title)}</h1>
          <dl><div><dt>${client ? 'Freelancer' : 'Client'}</dt><dd dir="auto">${e(partner)}</dd></div>
          <div><dt>${negotiating ? 'Proposed' : 'Agreed'} fee</dt><dd class="number">${e(room.amount)} ZEC</dd></div>
          <div><dt>Due</dt><dd>${e(when(room.due))}</dd></div></dl></div>${picture(worker,'stand')}</section>
        <section class="meet-client field hue-${Look.hue(owner)}" aria-label="Where it stands"><div><h2 dir="auto">${e(next)}</h2><p>${status}</p></div>${picture(owner,'stand')}</section>
      </div>
      <div class="page room-body">
      <section class="rm-main jb-stack">
        ${room.stage === 'ended' ? `<div class="step-card"><h2>The last word on this contract</h2>${copy(room.endNote) + hint('No work was accepted in this contract. The room stays readable for both of you.')}</div>` : ''}
        ${delivery(job,room,client,partner,picture(worker))}
        ${payName(room,client,partner)}
        <details class="rm-terms" ${negotiating || room.stage === 'agreed' ? 'open' : ''}>
          <summary>Scope and milestones <span class="soft">Terms version ${e(room.termsVersion)}</span></summary>
          ${Look.clamp(room.scope,'Read the whole scope')}
          <h3>Milestones, all reviewed together</h3>
          <ol>${room.milestones.map(m => '<li dir="auto">'+e(m)+'</li>').join('')}</ol>
          <div class="rm-assent">${assent('You',mine)}${assent(partner,theirs)}</div>
        </details>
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
      UI.mark('/post');
    }
    const bar = `<div class="page jb-bar">${link(owner ? '/post#my-postings' : '/jobs', UI.icon('back') +
        (owner ? 'My postings' : 'Find work'))}${refresh}</div>`;
    const body = room ? workroom(data) : owner ? `<div class="hire-client">
        <header class="page choose-bar"><h1 dir="auto" class="${Look.size(job.title,36,60)}">${e(job.title)}</h1>
          <dl><div><dt>Applications</dt><dd class="number">${data.applications.length}</dd></div><div><dt>Budget</dt><dd class="number">${e(job.amount)} ZEC</dd></div><div><dt>Due</dt><dd>${e(when(job.due))}</dd></div></dl></header>
        ${applications(data)}</div>` :
      `<div class="page hire-pitch"><article>${briefTop(job,'h1')}<div class="brief-text">${copy(job.brief)}</div></article><div>${applications(data)}</div></div>`;
    return `<div class="jb-page" data-jb-id="${e(job.id)}" data-jb-revision="${e(room?.revision)}" data-count="${applicationsCount(data)}" data-messages="${room?.messages.length ?? 0}">
      ${bar}${body}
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
    const {jdGroup, jdSave, job} = btn.dataset;
    if (job) {
      // Beside the list on a wide window. On a phone the job has its own page.
      if (!matchMedia('(min-width:901px)').matches) return UI.go(path(job));
      board.chosen = job;
      for (const b of page.querySelectorAll('[data-job]')) b.setAttribute('aria-current',b === btn);
      return showBrief(page);
    }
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
    if (btn.dataset.applicant) document.getElementById(btn.dataset.applicant).scrollIntoView({behavior:'smooth',block:'start',inline:'start'});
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
        room.partnerFace = faceOf(data);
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
