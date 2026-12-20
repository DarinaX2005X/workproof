(() => {
  "use strict";
  const esc = text => UI.esc(text);
  const action = (key, label, style = "plain", id = "") =>
    `<button type="button" class="${style}" data-gallery="${key}" data-project-id="${esc(id)}">${label}</button>`;
  const back = () => action("profile", UI.icon("back") + " Portfolio");
  function visibility(project) {
    return !project.visible ? "Private project" : UI.me.profile.visible ? "Shown on profile" : "On private profile";
  }
  function card(p) {
    const preview = p.image ? `<img loading="lazy" src="${esc(p.image)}" alt="">`
      : p.video ? `<video preload="metadata" muted playsinline src="${esc(p.video)}"></video>`
      : `<span class="g-excerpt"><span>${esc(p.description)}</span></span>`;
    const play = '<span class="g-play"><svg viewBox="0 0 24 24"><path fill="currentColor" d="M6 3v18l14-9Z"/></svg></span>';
    return `<button type="button" class="g-project" data-gallery="detail" data-project-id="${esc(p.id)}"
      aria-label="Open ${esc(p.title)}, ${visibility(p)}${p.video ? ", includes video" : ""}">
      <span class="g-media" aria-hidden="true">${preview}${p.video ? play : ""}</span>
      <span class="g-caption"><strong>${esc(p.title)}</strong>${p.visible && UI.me.profile.visible ? "" : UI.icon("lock")}</span>
      <span class="g-client">${visibility(p)}</span></button>`;
  }

  async function view() {
    const {profile:p, projects} = UI.me;
    if (!p) return `<section class="g-empty"><h1>Create your profile</h1>
      <p>Choose a pseudonym and tell clients what you do.</p>
      ${action("editProfile","Create profile","primary")}</section>`;
    const [{jobs},confirmed]=await Promise.all([UI.api('/api/jobs'),Confirmations.own()]);
    const accepted=jobs.filter(job=>(job.applied || job.owner===UI.user.id) && job.stage==='accepted');
    const active=jobs.filter(job=>(job.applied || job.owner===UI.user.id) && !['open','closed','accepted'].includes(job.stage));
    const activity=[...active,...accepted];
    const camera = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">
      <path d="M4 7h4l2-3h4l2 3h4a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2Z"/>
      <circle cx="12" cy="13" r="4"/></svg>`;
    const hidden = !p.showName || !p.visible;
    const name = p.zns ? `<span>${hidden ? UI.icon("lock") + '<span class="sr">Hidden from search</span>' : ""} ${esc(p.zns)}</span>` : "";
    return `<div class="gallery">
      <section class="g-profile">
        <button type="button" class="g-photo" data-gallery="avatar" aria-label="Change avatar" title="Change avatar">
          ${UI.avatar(p.avatar)}<span>${camera}</span>
        </button>
        <div class="g-person">
          <div class="g-name"><h1>${esc(p.alias)}</h1>${name}</div>
          <h2>${esc(p.role)}</h2>
          <p>${esc(p.bio)}</p>
          <div class="g-skills">${p.skills.map(v=>"<span>"+esc(v)+"</span>").join("")}</div>
        </div>
        <div class="g-tools">${action("jobs","Find work","primary")}
          ${action("editProfile","Edit profile","secondary")}
          <span>${p.visible ? "Listed in search" : "Private profile"}</span></div>
      </section>
      ${confirmed}
      <div class="g-tabs"><div><h2>Portfolio</h2>${activity.length?action("history","My contracts"):""}</div>
        ${action("add",UI.icon("plus")+" Add project")}</div>
      ${projects.length ? `<div class="g-grid">${projects.map(card).join("")}</div>`
        : `<section class="g-empty"><h2>What have you made?</h2>
          <p>Add a project with text, an image or a video. You decide when to show it on your profile.</p></section>`}
      ${activity.length ? `<section class="g-history" tabindex="-1">
        <h2>Your contracts</h2>
        <p>Private to your account. Client acceptance records delivery. Check payment separately in Zingo.</p>
        ${activity.map(job=>`<button class="g-contract" data-go="/jobs/${esc(job.id)}">
          <span><b>${esc(job.title)}</b><small>${job.owner===UI.user.id?'Your posting':esc(job.client)}</small></span>
          <span>${({hired:"Agree terms",agreed:"In progress",submitted:"Delivery in review",revision:"Changes requested",accepted:"Delivery accepted",ended:"Ended"})[job.stage]}</span>
          ${UI.icon('chevron')}</button>`).join('')}
      </section>` : ''}
    </div>`;
  }

  function detail(id) {
    const p = UI.me.projects.find(item => item.id === id);
    if (!p || !UI.me.profile) return `<article class="g-detail">${back()}<h1>Project unavailable</h1></article>`;
    return `<article class="g-detail">
      <div class="g-toolbar">${back()}${action("edit","Edit project","secondary",id)}</div>
      <h1>${esc(p.title)}</h1>
      <p class="g-credit">${UI.avatar(UI.me.profile.avatar)}<span>${esc(UI.me.profile.alias)} · ${visibility(p)}</span></p>
      ${p.image ? `<img class="g-image" src="${esc(p.image)}" alt="Cover for ${esc(p.title)}">` : ""}
      ${p.description ? `<p class="g-description">${esc(p.description)}</p>` : ""}
      ${p.video ? `<video class="g-video" aria-label="${esc(p.title)}" controls playsinline preload="metadata" src="${esc(p.video)}"></video>` : ""}
      ${action("remove","Delete project","plain g-delete",id)}
    </article>`;
  }

  function confirmDelete(id) {
    const p = UI.me.projects.find(item => item.id === id);
    if (!p) return;
    UI.modal("Delete this project?",`<p class="g-warning">“${esc(p.title)}” will be removed from your portfolio. This cannot be undone.</p>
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
      case "history": return document.querySelector(".g-history")?.focus();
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
    if (!node.matches?.(".g-detail .g-image,.g-detail .g-video")) return;
    const notice=document.createElement("p");
    notice.className="g-warning";
    notice.setAttribute("role","alert");
    notice.textContent="This "+(node.tagName==="VIDEO"?"video":"image")+" could not be loaded.";
    node.replaceWith(notice);
  },true);
  window.Gallery = {view,detail};
})();
