(() => {
  "use strict";
  const e = value => UI.esc(String(value ?? ""));
  const post = '<button type="button" class="primary" data-people-go="/post">Post a job</button>';
  const back = () => `<button type="button" class="plain" data-people-go="/people">${UI.icon("back")} ${query && owner === UI.user.id ? "Search results" : "All freelancers"}</button>`;
  const skills = p => `<span class="g-skills">${p.skills.map(skill => `<span dir="auto">${e(skill)}</span>`).join("")}</span>`;
  // Nobody has checked that the owner of a profile also owns the name.
  const name = p => p.showName && p.zns ? `<span>${e(p.zns)} · not checked${p.nameShared ? ", also shown on another profile" : ""}</span>` : "";
  let owner, query = "", opening = 0;

  function listing({id, profile:p}) {
    return `<button type="button" class="people-row" data-people-go="/people/${e(encodeURIComponent(id))}">
      ${UI.avatar(p.avatar)}
      <span class="people-summary">
        <span class="people-name"><strong dir="auto">${e(p.alias)}</strong>${id === UI.user.id ? "<span>You</span>" : name(p)}</span>
        ${p.role ? `<span class="people-role" dir="auto">${e(p.role)}</span>` : ""}
        ${p.bio ? `<span class="people-bio" dir="auto">${e(p.bio)}</span>` : ""}
        ${skills(p)}
      </span>
      ${UI.icon("chevron")}
    </button>`;
  }

  async function results(q) {
    const {people} = await UI.api("/api/people?q=" + encodeURIComponent(q));
    if (people.length === 0) {
      return q ? `<section class="g-empty"><h2>No matching profiles</h2><p>Try a different skill or alias.</p>
        <button type="button" data-people-clear class="secondary">Show everyone</button></section>` :
        `<section class="g-empty"><h2>No profiles listed yet</h2><p>Freelancers will appear here when they list their profiles.</p></section>`;
    }
    return `${people.length === 100 ? "<p>Showing the first 100 profiles. Narrow your search to see closer matches.</p>" : ""}
      <div class="people-list">${people.map(listing).join("")}</div>`;
  }

  async function view() {
    if (owner !== UI.user.id) {
      owner = UI.user.id;
      query = "";
    }
    const q = query;
    const list = await results(q);
    return `<section class="gallery people-directory">
      <div class="people-head"><h1>Find freelancers</h1>${post}</div>
      <form role="search" id="people-search">
        <input type="search" name="query" maxlength="100" autocomplete="off" value="${e(q)}" aria-label="Search by skill, role or alias" placeholder="Skill, role or alias">
        <button type="submit" class="secondary">${UI.icon("search")} Search</button>
        <button type="button" data-people-clear class="plain" ${q ? "" : "hidden"}>Clear search</button>
      </form>
      <div id="people-results" aria-live="polite">${list}</div>
    </section>`;
  }

  async function search(form, clear) {
    const field = form.elements.namedItem("query");
    const list = document.getElementById("people-results");
    const q = clear ? "" : field.value.trim();
    field.value = q;
    const actor = UI.user.id;
    const version = String(Number(form.dataset.search || 0) + 1);
    form.dataset.search = version;
    const current = () => list.isConnected && actor === UI.user?.id && form.dataset.search === version;
    list.setAttribute("aria-busy","true");
    list.textContent = "Searching…";
    form.querySelector("[data-people-clear]").hidden = !q;
    if (clear) field.focus();
    try {
      const html = await results(q);
      if (!current()) return;
      query = q;
      list.innerHTML = html;
    } catch (err) {
      if (current()) list.textContent = err.message;
    } finally {
      if (current()) list.removeAttribute("aria-busy");
    }
  }

  function projectCard(project) {
    const {id, image, video, title, description} = project;
    const preview = image ? `<img loading="lazy" src="${e(image)}" alt="">`
      : video ? `<video muted playsinline preload="metadata" src="${e(video)}"></video>`
      : `<span class="g-excerpt"><span dir="auto">${e(description)}</span></span>`;
    return `<button type="button" class="g-project" data-people-project="${e(id)}"
      aria-label="Open ${e(title)}${video ? ", includes video" : ""}">
      <span class="g-media" aria-hidden="true">${preview}
        ${video ? '<span class="g-play"><svg viewBox="0 0 24 24"><path fill="currentColor" d="M6 3v18l14-9Z"/></svg></span>' : ""}
      </span>
      <span class="g-caption"><strong dir="auto">${e(title)}</strong></span>
    </button>`;
  }

  async function getPerson(id) {
    const person = await UI.api("/api/people/" + encodeURIComponent(id));
    // The owner endpoint can include private data. This view always shows the public projection.
    if (!person.profile?.visible) throw new Error("This profile is not listed.");
    return {profile:person.profile, projects:person.projects.filter(p => p.visible)};
  }

  async function detail(id) {
    const toolbar = `<div class="g-toolbar">${back()}${post}</div>`;
    let person;
    try { person = await getPerson(id); }
    catch (err) {
      return `<section class="people-detail">${toolbar}<h1>Profile unavailable</h1><p>${e(err.message)}</p></section>`;
    }
    const {profile:p,projects} = person;
    const confirmed = await Confirmations.person(id);
    return `<article class="people-detail" data-person="${e(id)}">
      ${toolbar}
      <div class="g-profile">
        <div class="g-photo">${UI.avatar(p.avatar)}</div>
        <div class="g-person">
          <div class="g-name"><h1 dir="auto">${e(p.alias)}</h1>${name(p)}</div>
          ${p.role ? `<h2 dir="auto">${e(p.role)}</h2>` : ""}
          ${p.bio ? `<p dir="auto">${e(p.bio)}</p>` : ""}
          ${skills(p)}
        </div>
      </div>
      ${confirmed}
      <div class="g-tabs"><h2>Portfolio</h2></div>
      <p class="jb-hint">Uploaded by ${e(p.alias)}. Clients have not confirmed these.</p>
      ${projects.length ? `<div class="g-grid">${projects.map(projectCard).join("")}</div>` : "<p>No public projects yet.</p>"}
    </article>`;
  }

  async function openProject(button) {
    const actor = UI.user.id;
    const version = ++opening;
    const id = button.closest("[data-person]").dataset.person;
    button.disabled = true;
    button.setAttribute("aria-busy","true");
    try {
      const {profile,projects} = await getPerson(id);
      if (!button.isConnected || UI.user?.id !== actor || version !== opening) return;
      const p = projects.find(item => item.id === button.dataset.peopleProject);
      if (!p) throw new Error("This project is no longer public.");
      button.disabled = false;
      button.focus({preventScroll:true});
      UI.modal(p.title, `<div class="people-project">
        <p class="g-credit">${UI.avatar(profile.avatar)}<span>Shared by <bdi>${e(profile.alias)}</bdi></span></p>
        ${p.image ? `<img class="g-image" src="${e(p.image)}" alt="${e(p.title)}">` : ""}
        ${p.description ? `<p class="g-description" dir="auto">${e(p.description)}</p>` : ""}
        ${p.video ? `<video class="g-video" controls playsinline preload="metadata" aria-label="${e(p.title)}" src="${e(p.video)}"></video>` : ""}
      </div>`);
      const video = document.querySelector("#sheet .people-project video");
      if (video) video.closest("dialog").addEventListener("close", () => video.pause(), {once:true});
    } catch (err) {
      if (button.isConnected && UI.user?.id === actor && version === opening) UI.toast(err.message);
    } finally {
      button.disabled = false;
      button.removeAttribute("aria-busy");
    }
  }

  document.addEventListener("submit", event => {
    if (event.target.id !== "people-search") return;
    event.preventDefault();
    search(event.target,false);
  });
  document.addEventListener("click", event => {
    const button = event.target.closest("button");
    if (!button) return;
    if (button.hasAttribute("data-people-clear")) return search(document.getElementById("people-search"),true);
    if (button.dataset.peopleGo) return UI.go(button.dataset.peopleGo);
    if (button.dataset.peopleProject) return openProject(button);
  });
  document.addEventListener("error", event => {
    const item = event.target;
    if (!item.matches?.(".people-project img.g-image,.people-project video,.people-detail .g-media img,.people-detail .g-media video")) return;
    const notice = document.createElement("span");
    notice.className = "people-missing";
    notice.textContent = item.tagName === "VIDEO" ? "Video unavailable" : "Image unavailable";
    item.replaceWith(notice);
  },true);
  window.People = {view,detail};
})();
