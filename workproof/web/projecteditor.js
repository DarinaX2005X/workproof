(() => {
  "use strict";
  const media = {
    image: {label:"cover", types:["image/jpeg","image/png","image/webp"], formats:"JPG, PNG, WebP", max:10,
      path:'M3 4h18v16H3zM3 17l6-6 4 4 3-3 5 5M16 8h.01'},
    video: {label:"video", types:["video/mp4","video/webm"], formats:"MP4, WebM", max:50,
      path:'M3 4h18v16H3zM10 9l5 3-5 3z'}
  };
  function slot(key) {
    const m = media[key];
    return `<div class="pe-slot" data-kind="${key}">
      <div class="pe-preview"></div>
      <input hidden type="file" accept="${m.types.join(",")}" aria-label="Choose ${m.label}">
      <div class="pe-buttons">
        <button type="button" data-add aria-describedby="pe-${key}">
          <svg class="ico" aria-hidden="true" viewBox="0 0 24 24"><path d="${m.path}"/></svg>
          <span>Add ${m.label}</span>
        </button>
        <button type="button" hidden data-remove aria-label="Remove ${m.label}">Remove</button>
      </div>
      <small id="pe-${key}">${m.formats} · Up to ${m.max} MB</small>
      <p role="status"></p>
    </div>`;
  }

  async function checkFile(key, file) {
    const m = media[key];
    if (file.size > m.max * 1024 * 1024) throw Error(`Choose a ${m.label} no larger than ${m.max} MB.`);
    const bytes = new Uint8Array(await file.slice(0,12).arrayBuffer());
    const is = (at,...signature)=>signature.every((v,i)=>bytes[at+i]===v);
    const valid = {
      "image/jpeg":is(0,255,216,255),
      "image/png":is(0,137,80,78,71,13,10,26,10),
      "image/webp":is(0,82,73,70,70) && is(8,87,69,66,80),
      "video/mp4":is(4,102,116,121,112),
      "video/webm":is(0,26,69,223,163)
    };
    if (!m.types.includes(file.type) || !valid[file.type]) throw Error("Choose a valid file. Supported formats include "+m.formats+".");
  }

  function preview(key,url) {
    const node = document.createElement(key==="video" ? "video" : "img");
    if (key==="video") {
      node.controls = node.playsInline = true;
      node.preload = url.startsWith("blob:") ? "auto" : "metadata";
      node.setAttribute("aria-label","Project video");
    } else node.alt = "Project cover";
    node.src = url;
    return node;
  }
  function decode(node,key) {
    if (key==="image") return node.decode().then(()=>{
      if (!node.naturalWidth || !node.naturalHeight) throw Error();
    });
    return new Promise((resolve,reject)=>{
      const timer = setTimeout(()=>finish(false),15000);
      function finish(ok) {
        clearTimeout(timer);
        node.onloadeddata = node.onerror = null;
        ok ? resolve() : reject(Error());
      }
      node.onloadeddata = ()=>finish(node.videoWidth && node.videoHeight && Number.isFinite(node.duration) && node.duration>0);
      node.onerror = ()=>finish(false);
      node.load();
    });
  }
  function dispose(node) {
    if (!node) return;
    if (node.tagName==="VIDEO") {
      node.pause();
      node.removeAttribute("src");
      node.load();
    }
    node.remove();
  }

  function open(id) {
    const project = id ? UI.me.projects.find(item => item.id === id) : {};
    if (!project) return UI.toast("Project unavailable");
    const {esc} = UI;
    UI.modal(id ? "Edit project" : "Add a project",`<form class="pe-form">
      <label>Project title<input name="projectTitle" required maxlength="100" placeholder="Name your project" value="${esc(project.title || "")}"></label>
      <label>Description, optional<textarea name="description" rows="9" maxlength="4000" placeholder="Describe your contribution" aria-describedby="pe-text">${esc(project.description || "")}</textarea></label>
      <small id="pe-text">Up to 4,000 characters. An empty line starts a new paragraph, and lines that begin with a dash become a list.</small>
      <div class="pe-media">${slot("image")}${slot("video")}</div>
      <label class="pe-show"><input type="checkbox" name="visible"${project.visible?" checked":""}><span>Show this project on my profile</span></label>
      <p aria-live="polite" data-visibility></p>
      <footer>
        <p role="alert"></p>
        <div><button type="button" class="plain" data-cancel>Cancel</button>
        <button type="submit" class="primary">${id?"Save changes":"Save project"}</button></div>
      </footer>
    </form>`);
    const form = document.querySelector(".pe-form");
    const dialog = form.closest("dialog");
    form.querySelector("[data-cancel]").onclick = ()=>UI.close();
    const fields = form.elements, submit = form.querySelector("[type=submit]");
    const error = form.querySelector("[role=alert]");
    const data = {image:project.image || "",video:project.video || ""};
    const urls = new Set(), pending = new Set();
    // Only uploads made by this form are disposable. The server also guards
    // references in case a project was saved but the response was lost.
    const uploads = new Set();
    let closed = false, saving = false;
    function discard(url) {
      if (!uploads.delete(url)) return;
      UI.api(url,{method:"DELETE",keepalive:true}).catch(()=>{
        UI.toast("Couldn’t clear an unused upload. It may still count toward your storage.");
      });
    }
    function discardUnused() {
      if (!saving) uploads.forEach(discard);
    }
    function release(url) {
      if (urls.delete(url)) URL.revokeObjectURL(url);
    }
    function cleanup() {
      closed = true;
      discardUnused();
      window.removeEventListener("pagehide",onLeave);
      form.querySelectorAll("video").forEach(dispose);
      urls.forEach(release);
      dialog.removeEventListener("close",onClose);
    }
    function onClose(){ if (!dialog.open || !form.isConnected) cleanup(); }
    function onLeave(event){ if (!event.persisted) cleanup(); }
    window.addEventListener("pagehide",onLeave);
    dialog.addEventListener("close",onClose);

    function explain() {
      form.querySelector("[data-visibility]").textContent = fields.visible.checked
        ? (UI.me.profile.visible ? "Clients can see the description and files. Location and camera details are removed from images. Videos keep theirs, so check where and how yours was recorded." : "Clients will see this project when you list your profile.")
        : "Only you can see this project.";
    }
    fields.visible.onchange = explain;
    explain();
    form.oninput = ()=>{error.textContent="";};

    for (const box of form.querySelectorAll("[data-kind]")) {
      const key = box.dataset.kind, m = media[key];
      const input = box.querySelector("input"), add = box.querySelector("[data-add]");
      const remove = box.querySelector("[data-remove]"), area = box.querySelector(".pe-preview");
      const status = box.querySelector("[role=status]");
      let previous = null;
      function show(node, url) {
        dispose(area.firstElementChild);
        release(previous);
        previous = url;
        if (node) {
          node.onerror = ()=>{status.textContent="Unable to display this "+m.label+". Replace or remove it.";};
          area.append(node);
        }
        remove.hidden = !node;
        add.querySelector("span").textContent = (node ? "Replace " : "Add ")+m.label;
      }
      if (data[key]) show(preview(key,data[key]),null);
      add.onclick = ()=>input.click();
      remove.onclick = ()=>{
        status.textContent = error.textContent = "";
        show(null,null);
        discard(data[key]);
        data[key]="";
        add.focus();
      };
      input.onchange = async ()=>{
        const file = input.files[0];
        if (!file || pending.has(key)) return;
        input.value = "";
        pending.add(key);
        submit.disabled = add.disabled = remove.disabled = true;
        status.textContent = "Checking "+m.label+"…";
        let url, node;
        try {
          await checkFile(key,file);
          if (closed) return;
          url = URL.createObjectURL(file);
          urls.add(url);
          node = preview(key,url);
          await decode(node,key);
          if (closed) return;
          show(node,url);
          discard(data[key]);
          data[key] = file;
          status.textContent = "";
        } catch (e) {
          dispose(node);
          release(url);
          status.textContent = (url ? "This browser couldn’t read the "+m.label+". Try another file." : e.message)
            + (data[key] ? " The previous "+m.label+" is unchanged." : "");
        } finally {
          pending.delete(key);
          submit.disabled = pending.size>0;
          add.disabled = remove.disabled = false;
        }
      };
    }
    form.onsubmit = async event=>{
      event.preventDefault();
      if (closed || pending.size || submit.disabled) return;
      const title = fields.projectTitle.value.trim(), description = fields.description.value.trim();
      if (!title) {
        error.textContent="Give this project a title.";
        fields.projectTitle.focus();
        return;
      }
      if (!description && !data.image && !data.video) {
        error.textContent="Add a description, cover or video to show your work.";
        return;
      }
      const changes = {title,description,visible:fields.visible.checked};
      const activeControls = [...form.elements].filter(field=>!field.disabled);
      const label = submit.textContent;
      const actor = UI.user.id;
      activeControls.forEach(field=>{field.disabled = true;});
      error.textContent = "";
      form.setAttribute("aria-busy","true");
      let saved;
      try {
        for (const key of ["image","video"]) {
          if (data[key] instanceof File) {
            submit.textContent = "Uploading "+media[key].label+"…";
            const result = await UI.api("/api/media",{method:"POST",body:data[key]});
            // Keep successful uploads for retries if a later step fails.
            if (!/^\/api\/media\/[a-f0-9-]{36}$/.test(result.url)) throw Error("Invalid upload response.");
            uploads.add(result.url);
            data[key] = result.url;
          }
          if (closed || !form.isConnected || !dialog.open || actor!==UI.user?.id) {
            cleanup();
            return;
          }
          changes[key]=data[key];
        }
        submit.textContent = "Saving…";
        const endpoint = id ? "/api/projects/"+encodeURIComponent(id) : "/api/projects";
        saving = true;
        const result = await UI.api(endpoint,{method:id?"PUT":"POST",body:changes});
        uploads.clear();
        saving = false;
        saved = result.project;
      } catch (e) {
        saving = false;
        if (closed || !dialog.open || !form.isConnected) {
          cleanup();
          return;
        }
        error.textContent = e.message;
        activeControls.forEach(field=>{field.disabled = false;});
        form.removeAttribute("aria-busy");
        submit.textContent = label;
        return;
      }
      if (UI.user?.id !== actor) return;
      const current = !closed && dialog.open && form.isConnected;
      cleanup();
      if (current) UI.close();
      try { await UI.refreshMe(); }
      catch {
        if (UI.user?.id !== actor) return;
        UI.me.projects = [saved,...UI.me.projects.filter(item=>item.id !== saved.id)];
      }
      if (UI.user?.id !== actor) return;
      if (current) UI.go("/portfolio/"+encodeURIComponent(saved.id));
      else UI.render();
      UI.toast("Project saved");
    };
    // Keep the text field above a mobile keyboard without zooming the page.
    const viewport=window.visualViewport;
    function fitEditor(){
      if(!dialog.open || !form.isConnected || !viewport)return;
      dialog.style.setProperty('--available-height', Math.floor(viewport.height)+'px');
      dialog.style.setProperty('--visible-top', Math.floor(viewport.offsetTop)+'px');
      requestAnimationFrame(()=>{
        const control=document.activeElement;
        if(!form.contains(control) || !control.matches('input,textarea,select'))return;
        const field=control.getBoundingClientRect();
        const box=dialog.getBoundingClientRect();
        const bottom=Math.min(box.bottom,form.querySelector('footer').getBoundingClientRect().top)-10;
        if(field.bottom>bottom)dialog.scrollTop+=field.bottom-bottom;
        else if(field.top<box.top+10)dialog.scrollTop+=field.top-box.top-10;
      });
    }
    viewport?.addEventListener('resize',fitEditor);
    viewport?.addEventListener('scroll',fitEditor);
    form.addEventListener('focusin',fitEditor);
    dialog.addEventListener('close',()=>{
      viewport?.removeEventListener('resize',fitEditor);
      viewport?.removeEventListener('scroll',fitEditor);
      dialog.style.removeProperty('--available-height');
      dialog.style.removeProperty('--visible-top');
    },{once:true});
    if(!matchMedia('(pointer:coarse)').matches)fields.projectTitle.focus({preventScroll:true});
    fitEditor();
  }
  window.ProjectEditor = {open};
})();
