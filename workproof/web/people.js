(() => {
  "use strict";
  const e = value => UI.esc(String(value ?? ""));
  const post = '<button type="button" class="primary" data-people-go="/post">Post a job</button>';
  const back = () => `<button type="button" class="plain" data-people-go="/people">${UI.icon("back")} ${query && owner === UI.user.id ? "Search results" : "All freelancers"}</button>`;
  // Nobody has checked that the owner of a profile also owns the name.
  const name = p => p.showName && p.zns ? `<span class="person-name">${e(p.zns)} · not checked${p.nameShared ? ", also shown on another profile" : ""}</span>` : "";
  let owner, query = "", opening = 0;

  function listing({id, profile:p}) {
    return `<li><button type="button" class="found" data-people-go="/people/${e(encodeURIComponent(id))}">
      ${UI.avatar(p.avatar,p.alias)}
      <span class="found-text"><strong dir="auto">${e(p.alias)}</strong>
        ${p.role ? `<b dir="auto">${e(p.role)}</b>` : ""}
        ${p.bio ? `<span class="found-bio" dir="auto">${e(Look.brief(p.bio,190))}</span>` : ""}
        <span class="skills">${p.skills.slice(0,4).map(skill => `<span dir="auto">${e(skill)}</span>`).join("")}</span>
        ${id === UI.user.id ? "<span>This is you</span>" : name(p)}</span></button></li>`;
  }

  async function results(q) {
    const {people} = await UI.api("/api/people?q=" + encodeURIComponent(q));
    if (people.length === 0) {
      return q ? `<section class="empty"><h2>No matching profiles</h2><p>Try a different skill or alias.</p>
        <button type="button" data-people-clear class="secondary">Show everyone</button></section>` :
        `<section class="empty"><h2>No profiles listed yet</h2><p>Freelancers will appear here when they list their profiles.</p></section>`;
    }
    return `${people.length === 100 ? "<p>Showing the first 100 profiles. Narrow your search to see closer matches.</p>" : ""}
      <ul class="people-list">${people.map(listing).join("")}</ul>`;
  }

  async function view() {
    if (owner !== UI.user.id) {
      owner = UI.user.id;
      query = "";
    }
    const q = query;
    const list = await results(q);
    return `<section class="page people-directory">
      <div class="page-head"><h1>Find people</h1>${post}</div>
      <form role="search" id="people-search">
        <label class="find">${UI.icon("search")}<input type="search" name="query" maxlength="100" autocomplete="off" value="${e(q)}" aria-label="Search by skill, role or alias" placeholder="Skill, role or alias"></label>
        <button type="submit" class="secondary">Search</button>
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

  const projectCard = p => Look.project(p,{attributes:`data-people-project="${e(p.id)}"`});

  async function getPerson(id) {
    const person = await UI.api("/api/people/" + encodeURIComponent(id));
    // The owner endpoint can include private data. This view always shows the public projection.
    if (!person.profile?.visible) throw new Error("This profile is not listed.");
    return {profile:person.profile, projects:person.projects.filter(p => p.visible)};
  }

  async function detail(id) {
    let person;
    try { person = await getPerson(id); }
    catch (err) {
      return `<section class="page empty people-detail">${back()}<h1>Profile unavailable</h1><p>${e(err.message)}</p></section>`;
    }
    const {profile:p,projects} = person;
    const confirmed = await Confirmations.person(id);
    return Gallery.person(p,{confirmed,name:name(p),attributes:`data-person="${e(id)}"`,actions:`${post.replace('primary','secondary')}${back()}`}) +
      `<section class="page gallery" data-person="${e(id)}"><div class="gallery-bar"><div><h2>Projects</h2>
        <p class="soft">Uploaded by <bdi>${e(p.alias)}</bdi>. Clients have not confirmed these.</p></div></div>
      ${projects.length ? Look.grid("their-projects",projects.map(projectCard)) : "<p>No public projects yet.</p>"}</section>`;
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
      UI.modal(p.title, `<div class="open people-project">${Gallery.project(p,profile,"","")}</div>`);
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
    if (!item.matches?.(".people-project :is(img,video),.person ~ .gallery .project-media :is(img,video)")) return;
    const notice = document.createElement("span");
    notice.textContent = item.tagName === "VIDEO" ? "Video unavailable" : "Image unavailable";
    item.replaceWith(notice);
  },true);
  window.People = {view,detail};
})();
