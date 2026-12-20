(() => {
  "use strict";
  const esc = text => UI.esc(text);
  const action = (key, label, style = "plain", id = "") =>
    `<button type="button" class="${style}" data-gallery="${key}" data-project-id="${esc(id)}">${label}</button>`;
  function visibility(project) {
    return !project.visible ? "Only you can see this" : UI.me.profile.visible ? "Shown on profile" : "On private profile";
  }
  const card = p => Look.project(p,{attributes:`data-gallery="detail" data-project-id="${esc(p.id)}"`,
    note:p.visible && UI.me.profile.visible ? "" : visibility(p)});
  const stages = {hired:"Agree terms",agreed:"In progress",submitted:"Delivery in review",revision:"Changes requested",accepted:"Work accepted",ended:"Ended"};

  // The person in their colour, then a deeper band with the work clients confirmed.
  // Other people's profiles use the same head, with nothing to edit.
  function person(p, {confirmed, actions = "", name = "", attributes = ""}) {
    const longest = Math.max(...p.alias.split(/[\s-]+/).map(w => [...w].length)), n = [...p.alias].length;
    const size = longest > 11 ? "is-long is-longest" : n > 14 ? "is-long" : n > 7 ? "is-mid" : "";
    const few = 6, skills = p.skills.map(v => `<li dir="auto">${esc(v)}</li>`);
    return `<div class="person field hue-${Look.hue({avatar:p.avatar,name:p.alias})}" ${attributes}>
      <section class="person-top">${UI.avatar(p.avatar,p.alias,"stand" + (longest > 11 ? " is-above" : ""))}
        <div class="person-text"><h1 dir="auto" class="${size}">${esc(p.alias)}</h1>
          ${p.role ? `<p class="person-role" dir="auto">${esc(p.role)}</p>` : ""}
          ${name}
          ${p.bio ? Look.clamp(p.bio,"Read more","person-bio") : ""}
          ${skills.length ? `<ul class="skills" aria-label="Skills">${skills.slice(0,few).join("")}</ul>${skills.length > few ?
            `<details class="skills-rest"><summary>${skills.length - few} more</summary><ul class="skills">${skills.slice(few).join("")}</ul></details>` : ""}` : ""}
        </div>
        ${actions ? `<div class="person-actions">${actions}</div>` : ""}
      </section>
      ${confirmed ? `<div class="person-work"><div class="page">${confirmed}</div></div>` : ""}
    </div>`;
  }

  async function view() {
    const {profile:p, projects} = UI.me;
    if (!p) return `<div class="person field hue-amber"><section class="person-top">${UI.avatar("noa","","stand")}
      <div class="person-text"><h1 class="is-mid">Create your profile</h1>
        <p class="person-bio">Choose a pseudonym and tell clients what you do. You need a profile to apply for jobs and to post them.</p>
        ${action("editProfile","Create profile","primary")}</div></section></div>`;
    const [{jobs},{work,given}] = await Promise.all([UI.api('/api/jobs'),Confirmations.own()]);
    const mine = jobs.filter(job => (job.applied || job.owner === UI.user.id) && !['open','closed'].includes(job.stage));
    const contracts = [...mine.filter(job => job.stage !== 'accepted'),...mine.filter(job => job.stage === 'accepted')];
    const hidden = !p.showName || !p.visible;
    const name = p.zns ? `<p class="person-name">${hidden ? UI.icon("lock") : ""}<span>${esc(p.zns)}${hidden ? " · hidden from others" : ""}</span></p>` : "";
    return person(p,{confirmed:work,name,attributes:"data-profile",actions:`${action("jobs","Find work","primary")}
        ${action("editProfile","Edit profile","secondary")}
        ${action("avatar","Change picture")}
        <p>${p.visible ? "Listed in search" : "Private profile"}</p>`}) + `
      <section class="page gallery">
        <div class="gallery-bar"><div class="tabs" role="tablist" aria-label="Your profile">
            <button class="tab" type="button" role="tab" aria-selected="true" aria-controls="g-projects">Projects</button>
            <button class="tab" type="button" role="tab" aria-selected="false" tabindex="-1" aria-controls="g-contracts">Contracts${contracts.length ? ` <span class="number">${contracts.length}</span>` : ""}</button></div>
          ${projects.length ? action("add",UI.icon("plus") + "Add project","secondary") : ""}</div>
        <div id="g-projects" role="tabpanel" aria-label="Projects">${projects.length ? Look.grid("my-projects",projects.map(card))
          : `<div class="empty"><h2>Show what you have made</h2>
            <p>Add a project with a picture, a video or only text. You choose when other people can see it.</p>${action("add","Add your first project","primary")}</div>`}</div>
        <div id="g-contracts" role="tabpanel" aria-label="Contracts" hidden>${contracts.length ? `<ul class="contracts">${contracts.map(job => {
            const own = job.owner === UI.user.id;
            return `<li><button type="button" class="contract" data-go="/jobs/${esc(job.id)}">${own ? UI.avatar(p.avatar,p.alias) : UI.avatar("",job.client)}
              <strong dir="auto">${esc(job.title)}</strong><span dir="auto">${own ? "You are the client" : esc(job.client)}</span><b>${stages[job.stage]}</b></button>${job.stage === "accepted" ?
                `<button type="button" class="plain" data-go="/jobs/${esc(job.id)}#wallet">${own ? "Pay in Zingo" : "Check payment in Zingo"}</button>` : ""}</li>`;
          }).join("")}</ul><p class="soft">Only you and the other person see these. Accepted work says nothing about payment. Check that in Zingo.</p>`
          : `<div class="empty"><h2>No contracts yet</h2><p>Jobs you are hired for, and jobs you hired someone for, appear here.</p>${action("jobs","Find work","secondary")}</div>`}</div>
        ${given}
      </section>`;
  }

  // One project. The text and media lead, and the person stays beside them.
  function project(p, owner, aside, title = `<h1 class="${Look.size(p.title,28,60)}" dir="auto">${esc(p.title)}</h1>`) {
    return `${title}
      <div class="open-body">
        ${p.image ? `<figure class="open-media"><img class="g-image" src="${esc(p.image)}" alt="${esc(p.title)}"></figure>` : ""}
        ${p.video ? `<figure class="open-media"><video class="g-video" aria-label="${esc(p.title)}" controls playsinline preload="metadata" src="${esc(p.video)}"></video></figure>` : ""}
        ${p.description ? `<div class="prose">${Look.prose(p.description)}</div>` : ""}
      </div>
      <aside class="open-by"><div class="open-person field hue-${Look.hue({avatar:owner.avatar,name:owner.alias})}">${UI.avatar(owner.avatar,owner.alias,"stand")}
        <span><strong dir="auto">${esc(owner.alias)}</strong><span dir="auto">${esc(owner.role)}</span></span></div>${aside}</aside>`;
  }
  function detail(id) {
    const {profile,projects} = UI.me, p = projects.find(item => item.id === id);
    const back = `<button type="button" class="plain open-back" data-gallery="profile">${UI.icon("back")}My profile</button>`;
    if (!p || !profile) return `<section class="page empty">${back}<h1>Project unavailable</h1></section>`;
    const rest = projects.filter(x => x.id !== id).slice(0,3);
    return `<article class="page open">${back}${project(p,profile,`<p>${visibility(p)}</p>${action("edit","Edit project","primary is-wide",id)}
        ${action("remove","Delete project","plain g-delete",id)}`)}</article>
      ${rest.length ? `<section class="page open-next"><h2>Your other projects</h2><ul>${rest.map(card).join("")}</ul></section>` : ""}`;
  }

  function confirmDelete(id) {
    const p = UI.me.projects.find(item => item.id === id);
    if (!p) return;
    UI.modal("Delete this project?",`<p>“${esc(p.title)}” will be removed from your profile. This cannot be undone.</p>
      <p role="alert"></p><div class="d-actions">${action("cancel","Cancel","secondary")}
        ${action("confirm","Delete project","primary",id)}</div>`);
  }
  async function remove(button,id) {
    const actor = UI.user.id;
    const dialog = button.closest("dialog");
    const error = dialog.querySelector("[role=alert]");
    button.disabled = true;
    button.textContent = "Deleting…";
    try {
      await UI.api("/api/projects/"+encodeURIComponent(id),{method:"DELETE"});
    } catch (e) {
      error.textContent = e.message;
      button.disabled = false;
      button.textContent = "Delete project";
      return;
    }
    if (UI.user?.id !== actor) return;
    if (button.isConnected && dialog.open) UI.close();
    try { await UI.refreshMe(); }
    catch {
      if (UI.user?.id !== actor) return;
      UI.me.projects = UI.me.projects.filter(item=>item.id!==id);
    }
    if (UI.user?.id !== actor) return;
    if (location.pathname === "/portfolio/"+id) UI.go("/profile");
    else UI.render();
    UI.toast("Project deleted");
  }

  document.addEventListener("click", event=>{
    const button = event.target.closest("button[data-gallery]");
    if (!button) return;
    const id = button.dataset.projectId;
    switch (button.dataset.gallery) {
      case "jobs": return UI.go("/jobs");
      case "profile": return UI.go("/profile");
      case "avatar": return UI.editAvatar();
      case "editProfile": return UI.editProfile();
      case "detail": return UI.go("/portfolio/"+encodeURIComponent(id));
      case "add": return ProjectEditor.open();
      case "edit": return ProjectEditor.open(id);
      case "remove": return confirmDelete(id);
      case "confirm": return remove(button,id);
      case "cancel": return UI.close();
    }
  });
  document.addEventListener("error",event=>{
    const node=event.target;
    if (!node.matches?.(".open .g-image,.open .g-video")) return;
    const notice=document.createElement("p");
    notice.setAttribute("role","alert");
    notice.textContent="This "+(node.tagName==="VIDEO"?"video":"image")+" could not be loaded.";
    node.closest("figure").replaceWith(notice);
  },true);
  window.Gallery = {view,detail,person,project};
})();
