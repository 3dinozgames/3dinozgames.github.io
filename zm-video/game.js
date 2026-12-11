/* ZM Video — Kategori seçimi ve Mobil oyun reklamı (Meta reklam görselleri)
   Akış: Kategori → Oyun (mağaza linki + kendi dosyalarınız) → Reklam (boyut, mesaj, adet) → Görseller (taslak → onay → yüksek çözünürlük) → Maliyet
   Üretim yine Claude'a iş olarak gider (zm_jobs); her görselin kendi en-boy oranı vardır (shot.ar). */

const G_SIZES = { "4:5": "Feed 4:5", "1:1": "Kare 1:1", "9:16": "Story / Reels 9:16" };
const G_HOOKS = [
  ["challenge", "Meydan okuma", "“Sadece %1 geçebilir” tarzı zor bölüm"],
  ["fail", "Yanlış hamle", "Neredeyse kaybedilen an, “sen yapabilir misin?”"],
  ["satisfy", "Tatmin edici an", "Combo, patlama, dolan bar, büyük kazanç"],
  ["hero", "Karakter", "Oyunun kahramanı/karakterleri öne çıkar"],
  ["feature", "Oyun özelliği", "Mod, ödül, yeni güncelleme"],
  ["social", "Arkadaşınla oyna", "1v1, düello, arkadaşına meydan oku"],
];
const isGame = () => !!P && P.cat === "game";
function G() {
  P.game ||= { title: "", ios: "", android: "", desc: "", icon: null, shots: [], own: [], off: {}, lang: "tr", sizes: ["4:5", "9:16"], hooks: ["challenge", "satisfy"], headline: "", cta: "", count: 4, badges: true, note: "" };
  return P.game; }
const gAll = () => { const g = G(); return [g.icon, ...(g.own || []), ...(g.shots || [])].filter(Boolean); };
const gRefs = () => gAll().filter(id => !G().off?.[id]);
const gKind = id => { const g = G(); return id === g.icon ? "oyun ikonu" : (g.own || []).includes(id) ? "kendi dosyanız" : "mağaza ekran görüntüsü"; };
const gCta = () => { const g = G(); return (g.cta || "").trim() || (g.lang === "en" ? "Play Now" : "Hemen Oyna"); };
let gBusy = "";

/* ---------- adım listesi ---------- */
const _stepListBase = stepList;
stepList = function () {
  if (!P || P.isDemo) return _stepListBase();
  if (P.cat === null) return [{ k: "s_cat", t: "Kategori", on: true, done: false }];
  const cat = { k: "s_cat", t: "Kategori", on: true, done: true };
  if (!isGame()) return [cat, ..._stepListBase()];
  const g = G(), w = W(); const okGame = !!g.title.trim() && gRefs().length > 0;
  return [cat,
    { k: "g_game", t: "Oyun", on: true, done: okGame },
    { k: "g_msg", t: "Reklam", on: true, lock: !okGame, done: w.shots.length > 0 },
    { k: "w2", t: "Görseller", on: true, lock: !okGame || !w.shots.length, done: !!w.shots.length && w.shots.every(s => s.frame) },
    { k: "s_cost", t: "Maliyet", on: true, done: false }];
};
const _renderBase = render;
render = function () {
  if (P && step !== "home" && !P.isDemo) {
    if (P.cat === null) step = "s_cat";
    else if (isGame()) { const s = stepList().find(x => x.k === step); if (!s || s.lock) step = s?.lock && step === "w2" && G().title ? "g_msg" : "g_game"; }
  }
  return _renderBase();
};

/* ---------- 0) kategori ---------- */
VIEWS.s_cat = () => stepHead("Ne hazırlıyoruz?", "Seçtiğiniz kategoriye göre adımlar değişir. Sonradan değiştirebilirsiniz.") + `<div class="catgrid">
  <button class="catcard ${P.cat === "product" || (P.cat === undefined) ? "on" : ""}" data-act="gCat" data-c="product"><span class="cat-ic">👟</span><b>Ürün reklamı</b><span>Ürün fotoğraflarından storyboard ve video reklam. Ayakkabı, giyim, kozmetik, aksesuar…</span><small>Video · 9:16 / 1:1 / 16:9</small></button>
  <button class="catcard ${P.cat === "game" ? "on" : ""}" data-act="gCat" data-c="game"><span class="cat-ic">🎮</span><b>Mobil oyun reklamı</b><span>Meta (Facebook / Instagram) reklam görselleri. Mağaza linkinden oyunun görselleri otomatik gelir.</span><small>Görsel · Feed 4:5 · Kare 1:1 · Story/Reels 9:16</small></button>
</div>`;

/* ---------- 1) oyun ---------- */
const thumb = (id, i) => { const g = G(); const off = !!g.off?.[id];
  return `<div class="gthumb ${off ? "off" : ""} ${id === g.icon ? "icon" : ""}"><img data-blob="${id}" data-act="gTog" data-id="${id}" title="${off ? "Referanslara ekle" : "Referanslardan çıkar"}">
    <span class="gk">${id === g.icon ? "İkon" : (g.own || []).includes(id) ? "Sizin" : "Mağaza"}</span>${off ? `<span class="goff">kullanılmıyor</span>` : `<span class="gon">✓</span>`}
    <button class="gx" data-act="gDel" data-id="${id}" title="Sil" aria-label="Sil">✕</button></div>`; };
VIEWS.g_game = () => { const g = G(); const all = gAll(); const on = gRefs().length;
  return stepHead("Oyun", "Mağaza linkini yapıştırın; ikon, ekran görüntüleri ve açıklama otomatik gelsin. Logo, karakter ya da kendi ekran görüntülerinizi de ekleyebilirsiniz.") + `
  <div class="card"><div class="grid2">
    <div><label>Oyunun adı</label><input type="text" data-g="title" value="${esc(g.title)}" placeholder="ör. Royal Words: Puzzle"></div>
    <div></div>
    <div><label>App Store linki</label><input type="text" data-g="ios" value="${esc(g.ios)}" placeholder="https://apps.apple.com/tr/app/…/id…"></div>
    <div><label>Google Play linki</label><input type="text" data-g="android" value="${esc(g.android)}" placeholder="https://play.google.com/store/apps/details?id=…"></div>
  </div>
  <div class="row" style="margin-top:12px;gap:10px"><button data-act="gFetch" ${gBusy ? "disabled" : ""}>${gBusy === "fetch" ? "Mağazadan alınıyor…" : "Mağazadan bilgileri getir"}</button><span class="small muted">İki link de verilirse ekran görüntüleri ilk bulunan mağazadan alınır.</span></div>
  ${gBusy === "fetch" ? `<div style="margin-top:10px">${drawLoader("Mağaza sayfası okunuyor…")}</div>` : ""}
  <label style="margin-top:14px">Oyunu kısaca anlatın</label><textarea data-g="desc" rows="4" placeholder="Mağaza açıklaması buraya gelir; oyunun ne olduğunu, öne çıkan anını kendi cümlelerinizle de yazabilirsiniz.">${esc(g.desc)}</textarea></div>
  <div class="card"><div class="row" style="gap:8px;align-items:baseline"><b>Görseller</b><span class="small muted">${all.length ? `${on} / ${all.length} görsel referans olarak kullanılacak · görsele tıklayınca açılır/kapanır` : "Henüz görsel yok"}</span></div>
    ${all.length ? `<div class="gassets">${all.map(thumb).join("")}</div>` : ""}
    <label class="gdrop" data-gdrop="1"><input type="file" accept="image/*" multiple data-gfile="1" hidden><b>+ Logo, karakter ya da ekran görüntüsü ekle</b><span>Sürükleyip bırakın, tıklayıp seçin ya da yapıştırın (⌘V)</span></label>
    <div class="small muted" style="margin-top:8px">İpucu: Reklam görselleri oyunun gerçek görünümünden yola çıkar. Oyunda olmayan bir oynanışı göstermek Meta'nın yanıltıcı reklam kuralına takılabilir.</div></div>
  ${navBar("g_game", !!g.title.trim() && on > 0, "Reklama geç")}`; };

/* ---------- 2) reklam ---------- */
VIEWS.g_msg = () => { const g = G(), w = W(); const n = g.count * g.sizes.length;
  const chip = (act, val, on, label, sub) => `<button class="gchip ${on ? "on" : ""}" data-act="${act}" data-v="${val}"><b>${label}</b>${sub ? `<span>${sub}</span>` : ""}</button>`;
  return stepHead("Reklam", "Boyutları, mesajı ve kaç farklı görsel istediğinizi seçin. Yazıları ve CTA'yı yapay zekâ görselin içine çizer.") + `
  <div class="card"><label style="margin-top:0">Boyutlar <span class="muted small">(her konsept seçilen her boyutta üretilir)</span></label>
    <div class="gchips">${Object.entries(G_SIZES).map(([k, t]) => chip("gSize", k, g.sizes.includes(k), t, k === "4:5" ? "Feed için en iyisi" : k === "9:16" ? "Story ve Reels" : "Feed ve sağ sütun")).join("")}</div>
    <label>Görseldeki yazıların dili</label><div class="gchips">${chip("gLang", "tr", g.lang === "tr", "Türkçe")}${chip("gLang", "en", g.lang === "en", "English")}</div>
    <label>Mesaj açısı <span class="muted small">(birden fazla seçebilirsiniz; konseptler bunlara dağıtılır)</span></label>
    <div class="gchips">${G_HOOKS.map(([k, t, s]) => chip("gHook", k, g.hooks.includes(k), t, s)).join("")}</div>
    <div class="grid2" style="margin-top:6px">
      <div><label>Başlık <span class="muted small">(boş bırakırsanız her konsepte AI yazar)</span></label><input type="text" data-g="headline" value="${esc(g.headline)}" placeholder="${g.lang === "en" ? "ex. Only 1% can solve this!" : "ör. Sadece %1'i bunu çözebiliyor!"}"></div>
      <div><label>CTA düğmesi</label><input type="text" data-g="cta" value="${esc(g.cta)}" placeholder="${g.lang === "en" ? "Play Now" : "Hemen Oyna"}"></div>
    </div>
    <div class="grid2"><div><label>Kaç farklı konsept?</label><div class="gchips">${[2, 3, 4, 5, 6].map(k => chip("gCount", k, g.count === k, String(k))).join("")}</div></div>
      <div><label>Mağaza rozetleri</label><div class="gchips">${chip("gBadge", "1", g.badges, "App Store + Google Play")}${chip("gBadge", "0", !g.badges, "Rozet yok")}</div></div></div>
    <label>Ek not <span class="muted small">(isteğe bağlı)</span></label><textarea data-g="note" rows="2" placeholder="ör. Karakterimiz Kral Arthur mutlaka olsun, renkler mor-altın, kalabalık olmasın">${esc(g.note)}</textarea>
  </div>
  ${gBusy === "plan" ? `<div class="card planload">${drawLoader("Yönetmen reklam konseptlerini hazırlıyor…")}</div>` : ""}
  <div class="card row gobar"><button class="ghost" data-step="g_game">← Oyun</button><div class="grow"></div>
    <span class="muted small" style="margin-right:8px">${g.count} konsept × ${g.sizes.length} boyut = <b>${n} görsel</b> · taslak ~${fmtKr(n * imgCred())} kredi</span>
    ${w.shots.length ? `<button class="ghost" data-step="w2">Mevcut görsellere git</button>` : ""}
    <button class="big" data-act="gPlan" ${gBusy || !g.sizes.length || !g.hooks.length ? "disabled" : ""}>${w.shots.length ? "Konseptleri yeniden hazırla" : "Konseptleri hazırla"} →<small>yönetmen planlar, kredi harcamaz</small></button></div>`; };

/* ---------- yönetmen: oyun reklamı konseptleri ---------- */
const GAME_RULES = `You are the creative director of a mobile game studio's paid user acquisition team. You design static image ads for Meta (Facebook / Instagram) and write prompts for an image model (Nano Banana) that receives the game's real store screenshots, icon and character art as reference images.
Rules:
- Every ad must look like THIS game: same art style, characters, colors, UI style and gameplay shown in the references. Never invent gameplay, modes, characters or rewards that the references and description don't support (Meta rejects misleading ads and players churn).
- Each concept has one clear focal point that stops the thumb in a fast feed: a big readable gameplay moment, a character in action, or a tense puzzle state taken from the screenshots — not a collage of everything.
- On-image text is ONLY: the headline (max 6 words, in the requested language, exact spelling and diacritics) and one CTA button with the exact CTA text. Optionally the game icon/logo small in a corner, and the official-looking "App Store" and "Google Play" download badges if requested. No other words, no fake system UI, no prices, no rankings like "#1", no invented numbers.
- Text must be large, bold, high-contrast and fully inside the safe zone given for the size; never let the image model add extra text.
- Vary the concepts: different hooks, compositions and backgrounds. Use the requested hook angles, spread across the concepts.
- Respect other companies' IP: no third-party brands or characters.
- Prompts: English, concrete, describing composition, which reference to follow (by index), camera/angle, lighting, where headline and CTA go, typography style matching the game's look. Titles and descriptions for the user: Turkish.`;
const G_LAYOUT = {
  "4:5": "Vertical 4:5 feed ad. Headline in the upper 22% of the image, CTA button in the lower 18%, both centered with comfortable side margins.",
  "1:1": "Square 1:1 feed ad. Headline across the top 20%, CTA button in the bottom 16%, centered, comfortable margins.",
  "9:16": "Vertical 9:16 Story/Reels ad. IMPORTANT safe zones: the top 14% and the bottom 22% of the image contain only background (Instagram/Facebook UI covers them). The headline starts below 14% of the image height; the CTA button and any store badges end above 78% of the image height.",
};
async function planGame() { const g = G(), w = W(); if (gBusy) return; if (!AUTH()) return askKey();
  if (w.shots.length && !confirm("Mevcut konseptler ve görseller silinip yeniden hazırlansın mı?")) return;
  gBusy = "plan"; render();
  try { const refs = gRefs().slice(0, 8); const content = [];
    content.push({ type: "text", text: `Game: ${g.title}\nStore description / notes from the studio:\n${(g.desc || "-").slice(0, 1800)}` });
    for (const [i, id] of refs.entries()) { content.push({ type: "text", text: `Reference image ${i}: ${gKind(id)}` }); content.push(imgPart(await blobB64(id, 640))); }
    const hooks = g.hooks.map(k => G_HOOKS.find(h => h[0] === k)).filter(Boolean).map(h => `${h[0]} (${h[1]}: ${h[2]})`).join("; ");
    content.push({ type: "text", text: `Create ${g.count} distinct Meta static ad concepts for this game.
Hook angles to use (spread across concepts): ${hooks}
Language of on-image text: ${g.lang === "en" ? "English" : "Turkish"}
Headline: ${g.headline.trim() ? `use exactly "${g.headline.trim()}" on every concept` : "write a different punchy headline per concept, max 6 words"}
CTA button text, exactly: "${gCta()}"
Store download badges: ${g.badges ? "yes — small App Store and Google Play badges near the CTA" : "no"}
Extra note from the studio: ${g.note || "-"}
The same concept will be rendered in these sizes: ${g.sizes.join(", ")} — write the prompt so it works in all of them (the size-specific layout is added later).
Return ONLY JSON:
{"concepts":[{"title":"short Turkish name","hook":"hook id","headline":"exact on-image headline","desc":"one Turkish sentence: what the image shows","refs":[indices of the reference images to follow, most important first, max 4],"prompt":"English image prompt without the size/layout part"}]}` });
    const plan = await claudeJSON(content, { system: GAME_RULES, maxTokens: 7000 });
    const cs = (plan.concepts || []).slice(0, g.count); if (!cs.length) throw new Error("Yönetmen konsept üretemedi, tekrar deneyin.");
    clearBoard?.(); w.shots = [];
    for (const c of cs) { const cid = uid(); const head = g.headline.trim() || String(c.headline || "").trim();
      for (const ar of g.sizes) w.shots.push({ id: uid(), cid, ar, title: c.title || "Konsept", desc: c.desc || "", hook: c.hook || "", headline: head, cta: gCta(), refIdx: (c.refs || []).map(Number).filter(i => i >= 0 && i < refs.length).slice(0, 4),
        framePrompt: `${G_LAYOUT[ar]} ${c.prompt} The headline reads exactly "${head}" in large bold type; the CTA button reads exactly "${gCta()}".${g.badges ? " Small App Store and Google Play download badges near the CTA." : ""} Keep the game's art style, characters and UI exactly as in the reference images. No other text anywhere.`,
        frame: null, frameDraft: null, status: "bekliyor" }); }
    w.stage = "board"; save(); wlog(`Oyun reklamı: ${cs.length} konsept × ${g.sizes.length} boyut hazır`); step = "w2";
  } catch (e) { toast(e.message || String(e), 8000); }
  finally { gBusy = ""; render(); } }

/* ---------- 3) görseller ---------- */
const _cShotCardBase = cShotCard;
cShotCard = function (s, i, phase) {
  if (!isGame()) return _cShotCardBase(s, i, phase);
  const f = P.format; P.format = s.ar || f; let h; try { h = _cShotCardBase(s, i, phase); } finally { P.format = f; }
  return h.replace(/<span class="tag">[^<]*sn<\/span>/, "").replace(/<b>\d+\. [^<]*<\/b>/, `<b>${esc(G_SIZES[s.ar] || s.ar)}</b>`)
    .replace('<span class="small" style="color:var(--or)">✓ Son hali</span>', `<span class="small" style="color:var(--or)">✓ Son hali</span><button class="sm ghost" data-act="gDl" data-i="${i}">İndir</button>`); };
const _w2Game = VIEWS.w2;
VIEWS.w2 = () => { if (!isGame()) return _w2Game(); const w = W(), g = G(); const sh = w.shots; const busy = !!openJob();
  const groups = []; for (const s of sh) { let gr = groups.find(x => x.cid === s.cid); if (!gr) groups.push(gr = { cid: s.cid, s: [] }); gr.s.push(s); }
  const allOK = sh.length && sh.every(s => s.frameOK || s.frame), allFinal = sh.length && sh.every(s => s.frame);
  const noted = sh.filter(s => s.cnote).length, missing = sh.filter(s => !s.frameDraft).length;
  let bar = "";
  if (missing || noted) bar = cAction("frames_draft", missing === sh.length ? "Taslak görselleri iste" : `Taslakları iste (${missing ? missing + " eksik" : ""}${missing && noted ? ", " : ""}${noted ? noted + " notlu" : ""})`, "seçili kare modeliyle");
  else if (!allOK) bar = `<span class="muted">Her görseli <b>Onayla</b> ya da <b>Not ile yeniden</b> deyin. Onaylananlar yüksek çözünürlüğe çıkarılır.</span>`;
  else if (!allFinal) bar = cAction("frames_final", "Onaylı görselleri yüksek çözünürlüğe çıkar", "2 kredi/görsel");
  else bar = `<button class="big" data-act="gDlAll">Tümünü indir ↓<small>${sh.length} görsel</small></button>`;
  return stepHead("Görseller", "Önce taslaklar gelir; onayladıklarınız yüksek çözünürlüğe çıkarılır. Her konsept seçtiğiniz her boyutta üretilir.") + jobCard()
    + groups.map((gr, k) => { const a = gr.s[0]; return `<div class="card gconcept"><div class="row" style="gap:10px;align-items:baseline;flex-wrap:wrap"><b>${k + 1}. ${esc(a.title)}</b><span class="tag">${esc((G_HOOKS.find(h => h[0] === a.hook) || [, a.hook])[1] || "")}</span><span class="small">“${esc(a.headline)}” · <span class="muted">CTA:</span> ${esc(a.cta)}</span></div>
      ${a.desc ? `<div class="small muted" style="margin-top:4px">${esc(a.desc)}</div>` : ""}
      <div class="ggrid">${gr.s.map(s => cShotCard(s, sh.indexOf(s), "frame")).join("")}</div></div>`; }).join("")
    + `<div class="card row gobar"><button class="ghost" data-step="g_msg">← Reklam</button><div class="grow"></div>${busy ? `<span class="muted">Claude çalışırken düğmeler kilitli.</span>` : bar}</div>`; };

/* ---------- iş yükü: oyun bilgisi ve her görselin boyutu ---------- */
const _buildPayloadBase = buildPayload;
buildPayload = async function (kind, shots) { const out = await _buildPayloadBase(kind, shots); if (!isGame()) return out;
  const g = G(); const signed = await signAll(gRefs(), 8);
  out.category = "game"; out.format = "mixed"; out.duration = null;
  out.game = { title: g.title, ios: g.ios, android: g.android, desc: (g.desc || "").slice(0, 800), lang: g.lang, badges: g.badges, refKinds: gRefs().slice(0, 8).map(gKind) };
  out.products = [{ id: "game", name: g.title, desc: (g.desc || "").slice(0, 300), main: true, usedInThisJob: true, images: signed }];
  out.shots = out.shots.map(o => { const s = shots.find(x => x.id === o.id) || {}; return { ...o, ar: s.ar, headline: s.headline, cta: s.cta, conceptTitle: s.title, refs: (s.refIdx || []).filter(i => i < signed.length) }; });
  return out; };

/* ---------- mağazadan alma ---------- */
async function gFetch() { const g = G(); if (gBusy) return; if (!AUTH()) return askKey();
  const urls = [g.ios, g.android].map(x => ((x || "").match(/https?:\/\/\S+/) || [""])[0]).filter(Boolean);
  if (!urls.length) return toast("App Store ya da Google Play linkini yapıştırın");
  gBusy = "fetch"; render(); let got = 0, err = "";
  try { for (const u of urls) { let j; try { j = await grab(u); } catch (e) { err = e.message; continue; } if (!j || j.blob) continue;
      if (!g.title && j.title) g.title = j.title; if ((!g.desc || g.desc.length < 40) && j.description) g.desc = j.description;
      if (!g.icon && j.icon) { try { const r = await grab(j.icon); if (r.blob) { g.icon = await putBlob(r.blob); got++; } } catch { } }
      if (!g.shots.length) for (const s of (j.screenshots || []).slice(0, 8)) { try { const r = await grab(s); if (r.blob) { g.shots.push(await putBlob(r.blob)); got++; save(); render(); } } catch { } } }
    if (got) toast(`${got} görsel ve oyun bilgileri alındı`); else toast(err ? "Mağaza okunamadı: " + err : "Yeni görsel bulunamadı", 6000);
  } finally { gBusy = ""; save(); render(); } }
async function gAddFiles(files) { const g = G(); let n = 0; for (const f of files) { if (!f.type?.startsWith("image/")) continue; g.own.push(await putBlob(await toJpeg(f))); n++; } if (n) { save(); render(); toast(`${n} görsel eklendi`); } }

/* ---------- indirme ---------- */
async function gDownload(s, k) { const id = s.frame || s.frameDraft; if (!id) return; const blob = await getBlob(id); const ext = /png/.test(blob?.type || "") ? "png" : "jpg";
  const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = `${(G().title || P.name || "reklam").replace(/[^\p{L}\p{N}_-]+/gu, "-")}_${k + 1}_${(s.ar || "").replace(":", "x")}.${ext}`; a.click(); }

/* ---------- eylemler ---------- */
Object.assign(ACTS, {
  gCat: el => { const c = el.dataset.c; const w = W();
    if (P.cat && P.cat !== c && w.shots.length && !confirm("Kategori değişirse bu projedeki sahneler/görseller silinir. Devam edilsin mi?")) return;
    if (P.cat !== c && w.shots.length) { w.shots = []; w.stage = "brief"; }
    P.cat = c; save(); step = c === "game" ? "g_game" : "w1"; render(); },
  gFetch: () => gFetch(),
  gTog: el => { const g = G(); g.off ||= {}; const id = el.dataset.id; if (g.off[id]) delete g.off[id]; else g.off[id] = true; save(); render(); },
  gDel: el => { const g = G(); const id = el.dataset.id; if (g.icon === id) g.icon = null; g.shots = g.shots.filter(x => x !== id); g.own = g.own.filter(x => x !== id); delete g.off?.[id]; save(); render(); },
  gSize: el => { const g = G(); const v = el.dataset.v; g.sizes = g.sizes.includes(v) ? g.sizes.filter(x => x !== v) : [...g.sizes, v].sort((a, b) => Object.keys(G_SIZES).indexOf(a) - Object.keys(G_SIZES).indexOf(b)); save(); render(); },
  gLang: el => { G().lang = el.dataset.v; save(); render(); },
  gHook: el => { const g = G(); const v = el.dataset.v; g.hooks = g.hooks.includes(v) ? g.hooks.filter(x => x !== v) : [...g.hooks, v]; save(); render(); },
  gCount: el => { G().count = +el.dataset.v; save(); render(); },
  gBadge: el => { G().badges = el.dataset.v === "1"; save(); render(); },
  gPlan: () => planGame(),
  gDl: el => { const i = +el.dataset.i; gDownload(W().shots[i], i); },
  gDlAll: async () => { const sh = W().shots.filter(s => s.frame); for (const [k, s] of sh.entries()) { await gDownload(s, k); await new Promise(r => setTimeout(r, 400)); } },
  createProj: async () => { const n = ($("#newName").value || "").trim() || "Yeni reklam"; const p = newProject(n); p.cat = null; p.updated = Date.now(); await DB.put("projects", p.id, p); Cloud.queue(p); projects.unshift(p); P = p; localStorage.setItem("zm-last", p.id); step = "s_cat"; render(); },
});
document.addEventListener("input", e => { const k = e.target.dataset?.g; if (!k || !P) return; G()[k] = e.target.value; save();
  if (k === "title") { const ok = !!G().title.trim() && gRefs().length > 0; const b = document.querySelector('.gobar button.big[data-step]'); if (b) b.disabled = !ok; } });
document.addEventListener("change", e => { if (e.target.dataset?.gfile) { gAddFiles([...e.target.files]); e.target.value = ""; } });
document.addEventListener("dragover", e => { if (e.target.closest?.("[data-gdrop]")) { e.preventDefault(); e.target.closest("[data-gdrop]").classList.add("over"); } });
document.addEventListener("dragleave", e => { e.target.closest?.("[data-gdrop]")?.classList.remove("over"); });
document.addEventListener("drop", e => { const z = e.target.closest?.("[data-gdrop]"); if (!z) return; e.preventDefault(); z.classList.remove("over"); gAddFiles([...e.dataTransfer.files]); });
document.addEventListener("paste", e => { if (step !== "g_game" || !P) return; const it = [...(e.clipboardData?.items || [])].filter(x => x.type.startsWith("image/")); if (!it.length) return; e.preventDefault(); gAddFiles(it.map(x => x.getAsFile())); });
const _lbOpenBase = lbOpen;
lbOpen = async function (i) { await _lbOpenBase(i); if (!isGame()) return; const s = W().shots[i]; const t = document.querySelector("#lightbox .lb-cap .tag"); if (t && s) t.textContent = G_SIZES[s.ar] || s.ar || ""; };
