(() => {
  "use strict";
  const presets = ["ari","linn","roan","mika","tai","noa"];
  const picker = () => `<div class="id-portraits">
    <div class="id-faces" role="group" aria-label="Drawings">
      ${presets.map(id=>`<button type="button" data-face="${id}" aria-label="${id[0].toUpperCase()+id.slice(1)}">${UI.avatar(id)}</button>`).join("")}
    </div>
    <input type="file" accept="image/png,image/jpeg,image/webp" hidden>
    <div class="id-upload">
      <button type="button" class="secondary" data-upload>${UI.icon("plus")}Choose photo</button>
      <button type="button" class="plain" data-restore>Restore original</button>
    </div>
    <p>PNG, JPEG or WebP up to 10 MB. A square from the middle is saved, without location or camera details. The colour of your page follows the picture.</p>
    <p role="status"></p>
  </div>`;

  async function crop(file) {
    const header = new Uint8Array(await file.slice(0,12).arrayBuffer());
    const matches = (offset,...bytes) => bytes.every((v,i)=>header[offset+i]===v);
    if (!(matches(0,255,216,255) || matches(0,137,80,78,71,13,10,26,10) ||
        (matches(0,82,73,70,70) && matches(8,87,69,66,80)))) throw Error("format");
    const image = new Image();
    const src = URL.createObjectURL(file);
    try {
      image.src = src;
      await image.decode();
      const w = image.naturalWidth, h = image.naturalHeight, side = Math.min(w,h);
      if (!side) throw Error("size");
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = 512;
      const ctx = canvas.getContext("2d");
      ctx.fillStyle = "#f8f4e9";
      ctx.fillRect(0,0,512,512);
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(image,(w-side)/2,(h-side)/2,side,side,0,0,512,512);
      const url = [0.86,0.7,0.5].map(q => canvas.toDataURL("image/jpeg",q)).find(v => v.length <= 260000) ?? "";
      if ( !url.startsWith("data:image/jpeg;base64,")) throw Error("encode");
      return url;
    } finally { URL.revokeObjectURL(src); }
  }
  function bindPicker(form, original) {
    let value = original, version = 0;
    const find = selector=>form.querySelector(selector);
    const file = find("[type=file]"), status = find(".id-portraits [role=status]");
    const submit = find("[type=submit]"), restore = find("[data-restore]");
    const buttons = form.querySelectorAll("[data-face]");
    function select(next, message="") {
      version++;
      value = next;
      form.dispatchEvent(new Event("avatar-change"));
      submit.disabled = false;
      restore.disabled = next === original;
      status.textContent = message;
      find("[data-portrait]").innerHTML = UI.avatar(next,UI.me.profile?.alias);
      for (const button of buttons) button.setAttribute("aria-pressed", String(button.dataset.face === next));
    }
    for (const button of buttons) button.onclick = ()=>select(button.dataset.face);
    restore.onclick = ()=>select(original);
    find("[data-upload]").onclick = ()=>file.click();
    file.onchange = async ()=>{
      const photo = file.files[0];
      if (!photo) return;
      file.value = "";
      if (photo.size > 10 * 1024 * 1024) { select(value,"Choose a photo up to 10 MB."); return; }
      const job = ++version;
      submit.disabled = true;
      restore.disabled = false;
      status.textContent = "Preparing photo…";
      try {
        const result = await crop(photo);
        if (job === version) select(result,"Photo ready. Check the crop before saving.");
      } catch {
        if (job === version) select(value,"Couldn’t read that photo. Choose a PNG, JPEG or WebP file.");
      }
    };
    select(original);
    return ()=>value;
  }

  function bindSave(form, build, message) {
    const cancel = form.querySelector("[data-cancel]");
    const submit = form.querySelector("[type=submit]");
    const error = form.querySelector("[role=alert]");
    cancel.onclick = () => UI.close();
    const owner = UI.user.id;
    form.onsubmit = async event => {
      event.preventDefault();
      if (submit.disabled || owner !== UI.user?.id) return;
      const body = build();
      if (!body) return;
      const label = submit.textContent;
      error.textContent = "";
      submit.textContent = "Saving…";
      form.inert = true;
      submit.disabled = true;
      try {
        await UI.api("/api/me", {method:"PUT",body});
      } catch (err) {
        form.inert = false;
        submit.disabled = false;
        submit.textContent = label;
        error.textContent = err.message || "Couldn’t save your profile. Try again.";
        error.focus();
        return;
      }
      if (owner !== UI.user?.id) return;
      const dialog = form.closest("dialog");
      const stillOpen = dialog?.open && form.isConnected;
      if (stillOpen) UI.close();
      try {
        await UI.refreshMe();
        if (owner !== UI.user?.id) return;
        if (stillOpen) {
          if (/^\/(profile|post|jobs\/.+)$/.test(location.pathname)) await UI.render();
          else await UI.go("/profile");
        }
        UI.toast(message);
      } catch {
        UI.toast("Saved. Reload to see the latest profile.");
      }
    };
  }

  const actions = label => `
    <p role="alert" tabindex="-1" data-error></p>
    <footer><button type="button" class="plain" data-cancel>Cancel</button>
      <button type="submit" class="primary">${label}</button></footer>`;

  function portrait() {
    const p = UI.me.profile;
    if (!p) return edit();
    UI.modal("Change picture",`<form class="id-portrait-form">
      <div data-portrait></div>${picker()}
      ${actions("Save picture")}
    </form>`);
    const form = document.querySelector(".id-portrait-form");
    const chosen = bindPicker(form,p.avatar);
    bindSave(form,()=>({...p,avatar:chosen()}),"Picture updated");
  }

  function edit() {
    const p = UI.me.profile;
    const listed = UI.me.projects.filter(item=>item.visible);
    const checked = yes=>yes?" checked":"";
    UI.modal(p?"Edit profile":"Create profile", `
      <form class="id-studio" autocomplete="off">
        <div class="id-columns">
          <div>
            <div class="id-byline">
              <button type="button" class="id-change" aria-expanded="false" aria-controls="id-choices" aria-label="Change picture"><span data-portrait></span>Change</button>
              <label>Pseudonym<input name="alias" required maxlength="32" placeholder="Your alias" spellcheck="false"${p?.nameFixed?" readonly":""}></label>
            </div>
            <p>${p?.nameFixed?"This name is fixed because your jobs and confirmations carry it. Use a separate account for another name.":"You can change this name until you first post a job or apply for one."}</p>
            <div id="id-choices" hidden>${picker()}</div>
            <label>Your Zcash name (optional)<input name="zns" maxlength="100" placeholder="name.zcash" autocapitalize="none" spellcheck="false" aria-describedby="id-zns-hint"></label>
            <div class="id-names"><p role="status"></p><ul></ul>
              <button type="button" class="plain" data-name-file>Use the name file from Zingo</button><input type="file" accept="application/json,.json" hidden></div>
            <p id="id-zns-hint">Clients pay you at this name. Start typing to find it in the public list. Workproof cannot tell whether it is yours, and Zingo checks its address before every payment.</p>
            <label>Profession<input name="role" maxlength="80" placeholder="What you do"></label>
            <label>About you<textarea name="bio" rows="6" maxlength="800" placeholder="Describe the work you offer."></textarea></label>
            <label>Skills<input required name="skills" maxlength="622" placeholder="Separate skills with commas" aria-describedby="id-skill-hint"></label>
            <p id="id-skill-hint">Add up to 12 skills, each up to 50 characters.</p>
          </div>
          <div>
            <h3>Profile preview</h3>
            <div data-preview></div>
            <label class="id-option"><input type="checkbox" name="visible"${checked(p?.visible)}>
              <span>List my profile<small>Other members can find you and see your listed projects. When private, you can still share your profile by applying.</small></span>
            </label>
            <label class="id-option"><input type="checkbox" name="showName"${checked(p?.showName && p?.zns)}>
              <span>Show my Zcash name<small>Include this name on your profile and in new applications. It may connect your activity across services.</small></span>
            </label>
          </div>
        </div>
        ${actions(p?"Save changes":"Create profile")}
      </form>`);
    const form = document.querySelector(".id-studio");
    const f = form.elements;
    const change = form.querySelector(".id-change");
    const choices = form.querySelector("#id-choices");
    change.onclick = () => {
      choices.hidden = !choices.hidden;
      change.setAttribute("aria-expanded",String(!choices.hidden));
    };
    if (p) {
      for (const key of ["alias","role","bio","zns"]) f[key].value = p[key] || "";
      f.skills.value = p.skills.join(", ");
    }
    const chosen = bindPicker(form,p?.avatar || "noa");
    function values(){
      const typed = Names.label(f.zns.value), zns = typed && typed + ".zcash";
      return {
        avatar:chosen(), alias:f.alias.value.trim(), role:f.role.value.trim(),
        bio:f.bio.value.trim(), skills:f.skills.value.split(",").map(x=>x.trim()).filter(Boolean),
        visible:f.visible.checked, showName:Boolean(zns && f.showName.checked), zns
      };
    }
    function preview(){
      const d = values();
      const e = UI.esc;
      f.showName.disabled = !d.zns;
      if(!d.zns) f.showName.checked = false;
      form.querySelector("[data-preview]").innerHTML = `
        <div class="id-proof field hue-${Look.hue({avatar:d.avatar,name:d.alias})}">
          <div class="id-byline">${UI.avatar(d.avatar,d.alias)}<div><strong dir="auto">${e(d.alias || "Your alias")}</strong><span dir="auto">${e(d.role)}</span>
            ${d.showName?"<span>"+e(d.zns)+"</span>":""}</div></div>
          ${d.bio?`<p dir="auto">${e(Look.brief(d.bio,220))}</p>`:""}
          ${d.skills.length?`<ul class="skills">${d.skills.map(x=>"<li>"+e(x)+"</li>").join("")}</ul>`:""}
          <p>${d.visible ? "Listed in search" : "Private profile"}${d.visible && listed.length ? ", with " + (listed.length === 1 ? "1 project" : listed.length + " projects") : ""}</p></div>`;
    }
    form.oninput = event=>{
      event.target.setCustomValidity("");
      form.querySelector("[role=alert]").textContent = "";
      preview();
    };
    form.addEventListener("avatar-change",preview);
    preview();
    Names.bind(form);
    bindSave(form,()=>{
      const d = values();
      const invalid = (field,message)=>{
        field.setCustomValidity(message);
        field.reportValidity();
      };
      if(!d.alias) return invalid(f.alias,"Enter a pseudonym.");
      if(!d.skills.length || d.skills.length>12 || d.skills.some(x=>x.length>50))
        return invalid(f.skills,"Enter 1 to 12 skills, each up to 50 characters.");
      if(new Set(d.skills.map(x=>x.toLowerCase())).size!==d.skills.length)
        return invalid(f.skills,"Enter each skill only once.");
      if(d.zns && !/^[a-z0-9]{1,62}\.zcash$/.test(d.zns))
        return invalid(f.zns,"Use lowercase letters and digits only, as Zingo does.");
      return d;
    },p?"Profile updated":"Profile created");
  }
  window.Identity = {edit,portrait};
})();

