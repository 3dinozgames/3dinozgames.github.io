/* ZM Video — hesaplar ve bulut kaydı (Supabase).
   Giriş: kullanıcı adı + şifre (yönetici hesap açar). Projeler "projects" tablosuna,
   görseller/videolar "zm" deposuna (kullanıcı klasörü) kaydedilir; tarayıcı yerel önbellek olarak kalır. */
"use strict";
const SB_URL = "https://qpyojavkynsrjdsfldje.supabase.co";
const SB_KEY = "sb_publishable_mC3Hj6ty8faP30kdGeNGsQ_ab6OQoeD";
const toEmail = u => `3dinozgames+zm.${u}@gmail.com`; /* iç e-posta: kullanıcı adını Supabase hesabına bağlar, posta gönderilmez */

const Cloud = {
  sb: null, jwt: null, user: null, me: null, uploaded: new Set(), q: new Map(), busy: false, state: "", failed: 0,
  init() {
    if (!window.supabase?.createClient) return false;
    this.sb = window.supabase.createClient(SB_URL, SB_KEY, { auth: { persistSession: true, autoRefreshToken: true, storageKey: "zm-auth" } });
    this.sb.auth.onAuthStateChange((_e, s) => { this.jwt = s?.access_token || null; this.user = s?.user || null; });
    return true;
  },
  uid() { return this.user?.id || ""; },
  loadUploaded() { try { this.uploaded = new Set(JSON.parse(localStorage.getItem("zm-up-" + this.uid()) || "[]")); } catch { this.uploaded = new Set(); } },
  saveUploaded() { try { localStorage.setItem("zm-up-" + this.uid(), JSON.stringify([...this.uploaded])); } catch { } },

  /* açılışta: oturum yoksa giriş ekranı; varsa profili doğrula */
  async boot() {
    if (!this.init()) { toast("Bulut bağlantısı yüklenemedi; sayfayı yenileyin.", 8000); return; }
    const { data } = await this.sb.auth.getSession(); this.jwt = data.session?.access_token || null; this.user = data.session?.user || null;
    if (this.user && !(await this.fetchMe())) { await this.sb.auth.signOut(); this.user = null; this.jwt = null; }
    if (!this.user) await this.loginScreen();
    this.loadUploaded();
    addEventListener("focus", () => { if (step === "home" && !(typeof wzBusy !== "undefined" && wzBusy)) this.pull().then(ch => ch && render()); });
    addEventListener("online", () => this.flush());
    setInterval(() => this.flush(), 20000);
  },
  async fetchMe() { try { const r = await fetch(S.proxy + "/auth/me", { headers: AH() }); if (!r.ok) return null; this.me = await r.json(); return this.me; } catch { return null; } },

  loginScreen() {
    return new Promise(async resolve => {
      let setup = false; try { setup = !!(await (await fetch(S.proxy + "/auth/status")).json()).needsSetup; } catch { }
      const ov = document.createElement("div"); ov.id = "loginOv";
      ov.innerHTML = `<form class="logincard" autocomplete="on"><img src="logo-trim.png" alt="ZM" class="loginlogo">
        <h2>${setup ? "İlk kurulum" : "Giriş yap"}</h2>
        <p class="muted small">${setup ? "Paneli yönetecek ilk hesabı oluşturun. Diğer kullanıcıları bu hesapla siz açacaksınız." : "Projeleriniz bu hesapla her cihazda görünür."}</p>
        <label>Kullanıcı adı</label><input type="text" name="username" autocomplete="username" autocapitalize="none" spellcheck="false" required>
        <label>Şifre${setup ? " (en az 8 karakter)" : ""}</label><input name="password" type="password" autocomplete="${setup ? "new-password" : "current-password"}" required>
        <button type="submit" style="margin-top:14px;width:100%">${setup ? "Hesabı oluştur ve gir" : "Giriş yap"}</button><div class="small" id="loginMsg" style="margin-top:10px;color:#ffb38a"></div></form>`;
      document.body.appendChild(ov); setTimeout(() => ov.querySelector("input").focus(), 50);
      ov.querySelector("form").onsubmit = async e => { e.preventDefault(); const f = e.target; const msg = ov.querySelector("#loginMsg"); const btn = f.querySelector("button");
        const u = f.username.value.trim().toLowerCase(), pw = f.password.value; msg.textContent = ""; btn.disabled = true;
        try {
          if (setup) { const r = await fetch(S.proxy + "/auth/bootstrap", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ username: u, password: pw }) });
            const j = await r.json(); if (!r.ok) throw new Error(j.error || "Oluşturulamadı"); }
          const { data, error } = await this.sb.auth.signInWithPassword({ email: toEmail(u), password: pw });
          if (error) throw new Error(/invalid/i.test(error.message) ? "Kullanıcı adı ya da şifre yanlış." : error.message);
          this.jwt = data.session.access_token; this.user = data.user;
          if (!(await this.fetchMe())) { await this.sb.auth.signOut(); throw new Error("Bu hesap panele tanımlı değil."); }
          ov.remove(); resolve();
        } catch (er) { msg.textContent = er.message; btn.disabled = false; }
      };
    });
  },
  async logout() { await this.flush(); await this.sb.auth.signOut(); localStorage.removeItem("zm-last"); location.reload(); },

  /* ---- projeler ---- */
  mine(p) { return p.isDemo || !p.owner || p.owner === this.uid(); },
  async pull() {
    if (!this.user) return false; let ch = false;
    const { data, error } = await this.sb.from("projects").select("id,data,updated_at").eq("deleted", false);
    if (error) { this.setState("err"); return false; }
    const ids = new Set();
    for (const row of data || []) { if (this.deleted.has(row.id)) continue; ids.add(row.id); const cp = row.data; cp.owner = this.uid(); const lp = projects.find(x => x.id === row.id);
      if (!lp || (cp.updated || 0) > (lp.updated || 0)) { if ((typeof wzBusy !== "undefined" && wzBusy) && P?.id === row.id) continue; await DB.put("projects", cp.id, cp);
        projects = lp ? projects.map(x => x.id === cp.id ? cp : x) : [...projects, cp]; if (P?.id === cp.id) P = cp; ch = true; } }
    /* bu tarayıcıda olup bulutta olmayan, sahibi belli olmayan (eski) projeleri bu hesaba aktar */
    for (const p of projects) if (!p.isDemo && !ids.has(p.id) && (!p.owner || p.owner === this.uid())) { p.owner = this.uid(); await DB.put("projects", p.id, p); this.queue(p); }
    if (ch) projects.sort((a, b) => (b.isDemo - a.isDemo) || (b.updated || b.created) - (a.updated || a.created));
    this.flush(); return ch;
  },
  queue(p) { if (!this.user || !p || p.isDemo || this.deleted.has(p.id)) return; p.owner ||= this.uid(); this.q.set(p.id, p); this.setState("pending"); clearTimeout(this.qt); this.qt = setTimeout(() => this.flush(), 1500); },
  blobIds(p) { const s = new Set(); JSON.stringify(p).replace(/"(b_[a-z0-9]{4,})"/g, (_, id) => (s.add(id), "")); return [...s]; },
  async flush() {
    if (this.busy || !this.user || !this.q.size || !navigator.onLine) return; this.busy = true; this.setState("saving");
    const tmo = (pr, ms, what) => Promise.race([pr, new Promise((_, j) => setTimeout(() => j(new Error(what + " zaman aşımı")), ms))]);
    try { for (const [id, p] of [...this.q]) {
        for (const b of this.blobIds(p)) if (!this.uploaded.has(b) && !this.skip?.has(b)) {
          try { await tmo(this.putBlob(b), 120000, "dosya yükleme"); } catch (e) { console.warn("bulut dosya", b, e); (this.skip ||= new Set()).add(b); this.lastErr = "Bazı dosyalar yüklenemedi: " + (e.message || e); } }
        const clean = JSON.parse(JSON.stringify(p, (k, v) => k.startsWith("_") ? undefined : v));
        const { error } = await tmo(this.sb.from("projects").upsert({ id, user_id: this.uid(), name: p.name, data: clean, updated_at: new Date(p.updated || Date.now()).toISOString(), deleted: false }), 45000, "proje kaydı");
        if (error) throw error; if (this.q.get(id) === p) this.q.delete(id); }
      this.failed = 0; this.setState(this.q.size ? "pending" : "ok");
    } catch (e) { console.warn("bulut kaydı", e); this.failed++; this.lastErr = e.message || String(e); this.setState("err"); }
    finally { this.busy = false; if (this.q.size && !this.failed) setTimeout(() => this.flush(), 500); }
  },
  async putBlob(id) {
    const b = await DB.get("blobs", id); if (!b) { this.uploaded.add(id); return; }
    if (b.size > 48e6) throw new Error(`dosya çok büyük (${Math.round(b.size / 1e6)} MB, sınır 50 MB)`);
    let buf = null; try { buf = await b.arrayBuffer(); } catch { }
    if (!buf || !buf.byteLength) throw new Error("Görsel tarayıcıda okunamadı (Safari). Lütfen bu görseli yeniden yükleyin.");
    const { error } = await this.sb.storage.from("zm").upload(`${this.uid()}/${id}`, new Blob([buf], { type: b.type || "application/octet-stream" }), { upsert: true, contentType: b.type || "application/octet-stream" });
    if (error && !/exists|Duplicate/i.test(error.message)) throw error; this.uploaded.add(id); this.saveUploaded();
  },
  async getBlob(id) {
    if (!this.user || !/^b_/.test(id)) return null;
    const { data, error } = await this.sb.storage.from("zm").download(`${this.uid()}/${id}`); if (error || !data) return null;
    await DB.put("blobs", id, data); this.uploaded.add(id); return data;
  },
  deleted: new Set(JSON.parse(localStorage.getItem("zm-deleted") || "[]")),
  async remove(id) { this.q.delete(id); this.deleted.add(id); try { localStorage.setItem("zm-deleted", JSON.stringify([...this.deleted].slice(-200))); } catch { }
    if (this.user) { const { error } = await this.sb.from("projects").delete().eq("id", id); if (error) { console.warn("silme", error); toast("Proje buluttan silinemedi: " + error.message, 6000); } } },
  setState(s) { this.state = s; const el = document.getElementById("cloudState"); if (!el) return;
    const t = { ok: ["☁ Kaydedildi", "on"], saving: ["☁ Kaydediliyor…", ""], pending: ["☁ Kaydedilecek", ""], err: ["☁ Kaydedilemedi", "err"] }[s] || ["", ""];
    el.textContent = t[0]; el.className = "pill " + t[1]; el.title = s === "err" ? `${this.lastErr || ""} — 20 sn'de bir tekrar denenecek` : this.lastErr || ""; },

  /* ---- kullanıcı menüsü ve yönetim ---- */
  topbar() { const c = document.getElementById("connState"); if (!c || document.getElementById("userBtn")) return;
    c.insertAdjacentHTML("beforebegin", `<span id="cloudState" class="pill"></span><button id="userBtn" class="ghost sm">👤 ${esc(this.me?.username || "")}</button>`);
    document.getElementById("userBtn").onclick = e => this.menu(e.currentTarget); this.setState(this.state || "ok"); },
  menu(anchor) { document.getElementById("userMenu")?.remove(); const m = document.createElement("div"); m.id = "userMenu"; const r = anchor.getBoundingClientRect();
    m.style.cssText = `position:fixed;top:${r.bottom + 6}px;right:${innerWidth - r.right}px;z-index:70`;
    m.innerHTML = `<div class="muted small" style="padding:6px 10px">${esc(this.me?.username)}${this.me?.is_admin ? " · yönetici" : ""}</div>${this.me?.is_admin ? `<button class="ghost sm" data-um="users">Kullanıcılar</button>` : ""}<button class="ghost sm" data-um="out">Çıkış yap</button>`;
    document.body.appendChild(m); m.onclick = e => { const a = e.target.dataset.um; m.remove(); if (a === "users") this.usersPanel(); if (a === "out") this.logout(); };
    setTimeout(() => addEventListener("click", function h(ev) { if (!m.contains(ev.target)) { m.remove(); removeEventListener("click", h); } }), 0); },
  async adminCall(path, body) { const r = await fetch(S.proxy + path, { method: body ? "POST" : "GET", headers: { ...AH(), ...(body ? { "content-type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error || "Hata " + r.status); return j; },
  async usersPanel() {
    let ov = document.getElementById("usersOv"); if (!ov) { ov = document.createElement("div"); ov.id = "usersOv"; document.body.appendChild(ov); }
    const draw = async (msg = "") => { let users = []; try { users = (await this.adminCall("/admin/users")).users; } catch (e) { msg = e.message; }
      ov.innerHTML = `<div class="logincard" style="width:min(560px,94vw)"><div class="row"><h2 style="margin:0">Kullanıcılar</h2><div class="grow"></div><button class="ghost sm" data-ua="close">✕</button></div>
        <p class="muted small">Her kullanıcı yalnızca kendi projelerini görür.</p>
        <div class="ulist">${users.map(u => `<div class="row urow"><b>${esc(u.username)}</b>${u.is_admin ? `<span class="tag">yönetici</span>` : ""}<div class="grow"></div>
          <button class="ghost sm" data-ua="pw" data-id="${u.id}" data-n="${esc(u.username)}">Şifre değiştir</button>${u.id === this.uid() ? "" : `<button class="ghost sm" data-ua="del" data-id="${u.id}" data-n="${esc(u.username)}">Sil</button>`}</div>`).join("")}</div>
        <h3 style="margin:18px 0 6px">Yeni kullanıcı</h3><form class="row" style="gap:8px;flex-wrap:wrap" id="uNew"><input type="text" name="username" placeholder="kullanıcı adı" autocapitalize="none" style="flex:1;min-width:140px" required><input name="password" type="password" placeholder="şifre (en az 8)" autocomplete="new-password" style="flex:1;min-width:140px" required><label class="small row" style="gap:4px"><input type="checkbox" name="admin" style="width:auto"> yönetici</label><button>Ekle</button></form>
        <div class="small" style="margin-top:10px;color:#ffb38a">${esc(msg)}</div></div>`;
      ov.querySelector("#uNew").onsubmit = async e => { e.preventDefault(); const f = e.target;
        try { await this.adminCall("/admin/users", { username: f.username.value.trim().toLowerCase(), password: f.password.value, is_admin: f.admin.checked }); toast(`${f.username.value} eklendi`); draw(); } catch (er) { draw(er.message); } }; };
    ov.onclick = async e => { const b = e.target.closest("[data-ua]"); if (!b) { if (e.target === ov) ov.remove(); return; } const a = b.dataset.ua;
      if (a === "close") return ov.remove();
      if (a === "pw") { const pw = prompt(`${b.dataset.n} için yeni şifre (en az 8 karakter):`); if (!pw) return; try { await this.adminCall("/admin/password", { id: b.dataset.id, password: pw }); toast("Şifre değiştirildi"); } catch (er) { draw(er.message); } }
      if (a === "del") { if (!confirm(`${b.dataset.n} kullanıcısı ve tüm projeleri silinsin mi? Geri alınamaz.`)) return; try { await this.adminCall("/admin/delete", { id: b.dataset.id }); draw(); } catch (er) { draw(er.message); } } };
    draw();
  },
};
/* proxy istekleri için kimlik başlığı: giriş yapılmışsa oturum, değilse eski uygulama anahtarı */
function AH() { return Cloud.jwt ? { authorization: "Bearer " + Cloud.jwt } : (typeof S !== "undefined" && S.token ? { "x-app-token": S.token } : {}); }
function AUTH() { return !!(Cloud.jwt || (typeof S !== "undefined" && S.token)); }
