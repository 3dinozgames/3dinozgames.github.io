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
  P.game ||= { title: "", ios: "", android: "", desc: "", logo: null, icon: null, shots: [], own: [], off: {}, lang: "tr", sizes: ["4:5", "9:16"], hooks: ["challenge", "satisfy"], headline: "", cta: "", count: 4, useLogo: true, note: "" };
  const g = P.game; if (g.useLogo === undefined) g.useLogo = true;
  if (!g.stores) g.stores = [g.ios && "ios", g.android && "android"].filter(Boolean);
  if (!g.langs) { g.langs = [g.lang || "tr"]; g.hl = { tr: "", en: "" }; g.ctaL = { tr: "", en: "" }; g.hl[g.langs[0]] = g.headline || ""; g.ctaL[g.langs[0]] = g.cta || ""; }
  g.hl ||= { tr: "", en: "" }; g.ctaL ||= { tr: "", en: "" };
  return g; }
const G_LANGS = { tr: ["Türkçe", "TR", "Turkish"], en: ["English", "EN", "English"] };
const gLangs = () => { const l = (G().langs || []).filter(x => G_LANGS[x]); return l.length ? ["tr", "en"].filter(x => l.includes(x)) : ["tr"]; };
const gAll = () => { const g = G(); return [g.icon, ...(g.own || []), ...(g.shots || [])].filter(Boolean); };
const gUpd = () => { const g = G(); return g.purpose === "update"; };
const gRefs = () => { const g = G(); return [g.logo, ...(gUpd() ? (g.updImgs || []) : []), ...gPrevOn(), ...gAll().filter(id => !g.off?.[id])].filter(Boolean); };
const gPrevOn = () => G().prev || [];
const G_MAXREF = 20, G_MODEL_REF = 14;
const gKind = id => { const g = G(); return id === g.logo ? "OYUN LOGOSU (resmi logo, birebir kullanılmalı)" : (g.updImgs || []).includes(id) ? "YENİ GÜNCELLEME görseli — reklamın tanıttığı yeni içerik, sahnede öne çıkar" : (g.prev || []).includes(id) ? "ÖNCEKİ REKLAM — yalnızca stil referansı (renk, tipografi, kompozisyon dili); yazısını ve sahnesini kopyalama" : id === g.icon ? "oyun ikonu" : (g.own || []).includes(id) ? "kendi dosyanız" : "mağaza ekran görüntüsü"; };
const gOK = () => { const g = G(); return !!g.title.trim() && !!g.logo; };
const gCtaL = l => { const g = G(); return (g.ctaL?.[l] || "").trim() || (l === "en" ? "Play Now" : "Hemen Oyna"); };
const gCta = () => gCtaL(gLangs()[0]);
const gHl = l => (G().hl?.[l] || "").trim();
let gBusy = "";

/* ---------- adım listesi ---------- */
const _stepListBase = stepList;
stepList = function () {
  if (!P || P.isDemo) return _stepListBase();
  if (P.cat === null) return [{ k: "s_cat", t: "Kategori", on: true, done: false }];
  const cat = { k: "s_cat", t: "Kategori", on: true, done: true };
  if (!isGame()) return [cat, ..._stepListBase()];
  const g = G(), w = W(); const okGame = gOK();
  return [cat,
    { k: "g_game", t: "Oyun", on: true, done: okGame },
    { k: "g_msg", t: "Reklam", on: true, lock: !okGame, done: w.shots.length > 0 },
    { k: "w2", t: "Görseller", on: true, lock: !w.shots.length, done: !!w.shots.length && w.shots.every(s => s.frame) },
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
const badTag = id => (G().bad || []).includes(id) ? `<span class="gbad">okunamadı · silip yeniden yükleyin</span>` : "";
const thumb = (id, i) => { const g = G(); const off = !!g.off?.[id];
  return `<div class="gthumb ${off ? "off" : ""} ${id === g.icon ? "icon" : ""}"><img data-blob="${id}" data-act="gTog" data-id="${id}" title="${off ? "Referanslara ekle" : "Referanslardan çıkar"}">
    ${badTag(id)}<span class="gk">${id === g.icon ? "İkon" : (g.own || []).includes(id) ? "Sizin" : "Mağaza"}</span>${off ? `<span class="goff">kullanılmıyor</span>` : `<span class="gon">✓</span>`}
    <button class="gx" data-act="gDel" data-id="${id}" title="Sil" aria-label="Sil">✕</button></div>`; };
VIEWS.g_game = () => { const g = G(); const all = gAll(); const on = gRefs().length;
  return stepHead("Oyun", "Mağaza linkini yapıştırın; ikon, ekran görüntüleri ve açıklama otomatik gelsin. Oyunun logosunu ayrıca yükleyin (zorunlu); karakter ya da kendi ekran görüntülerinizi de ekleyebilirsiniz.") + `
  <div class="card"><div class="grid2">
    <div><label>Oyunun adı</label><input type="text" data-g="title" value="${esc(g.title)}" placeholder="ör. Royal Words: Puzzle"></div>
    <div></div>
    <div><label>App Store linki</label><input type="text" data-g="ios" value="${esc(g.ios)}" placeholder="https://apps.apple.com/tr/app/…/id…"></div>
    <div><label>Google Play linki</label><input type="text" data-g="android" value="${esc(g.android)}" placeholder="https://play.google.com/store/apps/details?id=…"></div>
  </div>
  <div class="row" style="margin-top:12px;gap:10px"><button data-act="gFetch" ${gBusy ? "disabled" : ""}>${gBusy === "fetch" ? "Mağazadan alınıyor…" : "Mağazadan bilgileri getir"}</button><span class="small muted">İki link de verilirse ekran görüntüleri ilk bulunan mağazadan alınır.</span></div>
  ${gBusy === "fetch" ? `<div style="margin-top:10px">${drawLoader("Mağaza sayfası okunuyor…")}</div>` : ""}
  <label style="margin-top:14px">Oyunu kısaca anlatın</label><textarea data-g="desc" rows="4" placeholder="Mağaza açıklaması buraya gelir; oyunun ne olduğunu, öne çıkan anını kendi cümlelerinizle de yazabilirsiniz.">${esc(g.desc)}</textarea></div>
  <div class="card"><div class="row" style="gap:8px;align-items:baseline"><b>Oyunun logosu</b><span class="tag ${g.logo ? "ok" : "warn"}">${g.logo ? "yüklendi" : "zorunlu"}</span></div>
    <div class="glogo-row">${g.logo ? `<div class="glogo"><img data-blob="${g.logo}"></div><div class="small muted">Reklamlarda bu logo kullanılır. Şeffaf arka planlı PNG en iyi sonucu verir.<div class="row" style="gap:6px;margin-top:8px"><label class="btn sm ghost">Değiştir<input type="file" accept="image/png,image/*" data-glogo="1" hidden></label><button class="sm ghost danger" data-act="gLogoDel">Kaldır</button></div></div>`
      : `<label class="gdrop glogo-drop" data-gdrop="logo"><input type="file" accept="image/png,image/*" data-glogo="1" hidden><b>+ Oyun logosunu yükleyin</b><span>Şeffaf arka planlı PNG önerilir · sürükleyip bırakabilirsiniz</span></label>`}</div></div>
  <div class="card"><div class="row" style="gap:8px;align-items:baseline"><b>Önceki reklamlar</b><span class="tag">isteğe bağlı</span><span class="small muted">Daha önce yayınladığınız reklamlar stil referansı olur (renk, yazı stili, düzen). Yazıları ve sahneleri kopyalanmaz. Yüklediğiniz reklamların hepsi değerlendirilir.</span></div>
    ${(g.prev || []).length ? `<div class="gassets">${g.prev.map((id, k) => { const on = true; return `<div class="gthumb">${badTag(id)}<img data-blob="${id}" ><span class="gk">Reklam ${k + 1}</span><span class="gon">✓</span><button class="gx" data-act="gPrevDel" data-id="${id}" title="Sil" aria-label="Sil">✕</button></div>`; }).join("")}</div>` : ""}
    <label class="gdrop" data-gdrop="prev"><input type="file" accept="image/*" multiple data-gprev="1" hidden><b>+ Önceki reklam görsellerini ekle</b><span>Sürükleyip bırakın ya da tıklayıp seçin</span></label></div>
  <div class="card"><div class="row" style="gap:8px;align-items:baseline"><b>Görseller</b><span class="small muted">${all.length ? `${on - (g.logo ? 1 : 0)} / ${all.length} görsel referans olarak kullanılacak · görsele tıklayınca açılır/kapanır` : "Henüz görsel yok"}</span></div>
    ${all.length ? `<div class="gassets">${all.map(thumb).join("")}</div>` : ""}
    <label class="gdrop" data-gdrop="1"><input type="file" accept="image/*" multiple data-gfile="1" hidden><b>+ Karakter ya da ekran görüntüsü ekle</b><span>Sürükleyip bırakın, tıklayıp seçin ya da yapıştırın (⌘V)</span></label>
    <div class="small muted" style="margin-top:8px">Toplam <b>${gRefs().length}</b> referans görsel (logo, güncelleme görselleri, önceki reklamlar, ekran görüntüleri)${gRefs().length > G_MAXREF ? ` · ilk ${G_MAXREF} tanesi kullanılır` : ""}. Yönetmen hepsine bakar; görsel modeli her görselde en fazla ${G_MODEL_REF} tanesini alır, önce logo, güncelleme görselleri ve önceki reklamlar.</div>
    <div class="small muted" style="margin-top:8px">İpucu: Reklam görselleri oyunun gerçek görünümünden yola çıkar. Oyunda olmayan bir oynanışı göstermek Meta'nın yanıltıcı reklam kuralına takılabilir.</div></div>
  ${!gOK() ? `<div class="small" style="color:#ffd27a;margin:-4px 0 8px">${!g.title.trim() ? "Oyunun adını yazın" : ""}${!g.title.trim() && !g.logo ? " ve " : ""}${!g.logo ? "oyunun logosunu yükleyin" : ""}; sonra reklama geçebilirsiniz.</div>` : ""}
  ${navBar("g_game", gOK(), "Reklama geç")}`; };

/* ---------- 2) reklam ---------- */
VIEWS.g_msg = () => { const g = G(), w = W(); const n = g.count * g.sizes.length * gLangs().length;
  const chip = (act, val, on, label, sub) => `<button class="gchip ${on ? "on" : ""}" data-act="${act}" data-v="${val}"><b>${label}</b>${sub ? `<span>${sub}</span>` : ""}</button>`;
  const upd = gUpd(); const updOK = !upd || !!(g.updDesc || "").trim();
  return stepHead("Reklam", "Boyutları, mesajı ve kaç farklı görsel istediğinizi seçin. Yazıları ve CTA'yı yapay zekâ görselin içine çizer.") + `
  <div class="card"><label style="margin-top:0">Reklam neyi tanıtacak?</label>
    <div class="gchips">${chip("gPurpose", "general", !upd, "Oyunu genel olarak", "Oynanış, karakterler, ana eğlence")}${chip("gPurpose", "update", upd, "Yeni güncellemeyi", "Yeni mod, karakter, harita, etkinlik…")}</div>
    ${upd ? `<div class="gupd">
      <div class="grid2"><div><label>Güncellemenin adı <span class="muted small">(isteğe bağlı)</span></label><input type="text" data-g="updName" value="${esc(g.updName || "")}" placeholder="ör. Kış Sezonu, v1.4, Buz Arenası"></div><div></div></div>
      <label>Güncellemede neler var? <span class="tag ${(g.updDesc || "").trim() ? "ok" : "warn"}">${(g.updDesc || "").trim() ? "yazıldı" : "zorunlu"}</span></label>
      <textarea data-g="updDesc" rows="4" placeholder="ör. Yeni Buz Arenası haritası, kayan zemin; yeni karakter Valkyrie; 4v4 takım modu; kış etkinliği ödülleri">${esc(g.updDesc || "")}</textarea>
      <label>Güncellemenin görselleri <span class="muted small">(yeni karakter, harita, mod ekran görüntüleri · hepsi değerlendirilir)</span></label>
      ${(g.updImgs || []).length ? `<div class="gassets">${g.updImgs.map((id, k) => `<div class="gthumb">${badTag(id)}<img data-blob="${id}"><span class="gk">Güncelleme ${k + 1}</span><span class="gon">✓</span><button class="gx" data-act="gUpdDel" data-id="${id}" title="Sil" aria-label="Sil">✕</button></div>`).join("")}</div>` : ""}
      <label class="gdrop" data-gdrop="upd"><input type="file" accept="image/*" multiple data-gupd="1" hidden><b>+ Güncellemenin görsellerini ekle</b><span>Sürükleyip bırakın ya da tıklayıp seçin</span></label>
    </div>` : ""}
    <label>Boyutlar <span class="muted small">(her konsept seçilen her boyutta üretilir)</span></label>
    <div class="gchips">${Object.entries(G_SIZES).map(([k, t]) => chip("gSize", k, g.sizes.includes(k), t, k === "4:5" ? "Feed için en iyisi" : k === "9:16" ? "Story ve Reels" : "Feed ve sağ sütun")).join("")}</div>
    <label>Görseldeki yazıların dili <span class="muted small">(ikisini birden seçerseniz her görsel hem Türkçe hem İngilizce üretilir)</span></label><div class="gchips">${chip("gLang", "tr", gLangs().includes("tr"), "Türkçe", "Türkiye kampanyası")}${chip("gLang", "en", gLangs().includes("en"), "English", "Global kampanya")}</div>
    <label>Mesaj açısı <span class="muted small">(birden fazla seçebilirsiniz; konseptler bunlara dağıtılır)</span></label>
    <div class="gchips">${G_HOOKS.map(([k, t, s]) => chip("gHook", k, g.hooks.includes(k), t, s)).join("")}</div>
    ${gLangs().map(l => { const two = gLangs().length > 1; return `<div class="grid2" style="margin-top:6px">
      <div><label>Başlık${two ? ` · ${G_LANGS[l][0]}` : ""} <span class="muted small">(boş bırakırsanız her konsepte AI yazar)</span></label><input type="text" data-ghl="${l}" value="${esc(g.hl[l] || "")}" placeholder="${l === "en" ? "ex. Only 1% can beat this!" : "ör. Sadece %1'i bunu geçebiliyor!"}"></div>
      <div><label>CTA düğmesi${two ? ` · ${G_LANGS[l][0]}` : ""}</label><input type="text" data-gcta="${l}" value="${esc(g.ctaL[l] || "")}" placeholder="${l === "en" ? "Play Now" : "Hemen Oyna"}"></div>
    </div>`; }).join("")}
    <div class="grid2"><div><label>Kaç farklı konsept?</label><div class="gchips">${[2, 3, 4, 5, 6].map(k => chip("gCount", k, g.count === k, String(k))).join("")}</div></div>
      <div><label>Logo</label><label class="gcheck"><input type="checkbox" data-gcheck="useLogo" ${g.useLogo ? "checked" : ""}> Logoyu reklamda kullan <span class="muted small">(en üstte, ortada)</span></label></div></div>
    <label>Oyun hangi mağazalarda? <span class="muted small">(seçilenlerin indirme rozeti reklama eklenir)</span></label>
    <div class="gchips">${chip("gStore", "ios", g.stores.includes("ios"), "App Store", "“Download on the App Store”")}${chip("gStore", "android", g.stores.includes("android"), "Google Play", "“GET IT ON Google Play”")}</div>
    <label>Ek not <span class="muted small">(isteğe bağlı)</span></label><textarea data-g="note" rows="2" placeholder="ör. Karakterimiz Kral Arthur mutlaka olsun, renkler mor-altın, kalabalık olmasın">${esc(g.note)}</textarea>
  </div>
  ${gBusy === "plan" ? `<div class="card planload">${drawLoader("Yönetmen reklam konseptlerini hazırlıyor…")}</div>` : ""}
  <div class="card row gobar"><button class="ghost" data-step="g_game">← Oyun</button><div class="grow"></div>
    <span class="muted small" style="margin-right:8px">${g.count} konsept × ${g.sizes.length} boyut${gLangs().length > 1 ? " × 2 dil" : ""} = <b>${n} görsel</b> · taslak ~${fmtKr(n * imgCred())} kredi</span>
    ${w.shots.length ? `<button class="ghost" data-step="w2">Mevcut görsellere git</button>` : ""}
    <button class="big" data-act="gPlan" ${gBusy || !g.sizes.length || !g.hooks.length || !updOK ? "disabled" : ""}>${w.shots.length ? "Konseptleri yeniden hazırla" : "Konseptleri hazırla"} →<small>yönetmen planlar, kredi harcamaz</small></button></div>`; };

/* ---------- yönetmen: oyun reklamı konseptleri ---------- */
const GAME_RULES = `You are the creative director of a mobile game studio's paid user acquisition team. You design static image ads for Meta (Facebook / Instagram) and write prompts for an image model (Nano Banana) that receives the game's real store screenshots, icon and character art as reference images.
Rules:
- If the brief says the ad promotes a NEW UPDATE, every concept must clearly be about that update: show the new content (from references labeled "YENİ GÜNCELLEME" and the update notes) as the hero of the scene, and headlines announce it (e.g. "YENİ: …", "… geldi!"). Only show features listed in the update notes; never invent others.
- References labeled "ÖNCEKİ REKLAM" are the studio's earlier ads. Match their overall visual language (color grading, typography style, button and badge treatment, layout feel) so the campaign looks consistent, and name those reference indices in your prompt, but never copy their headline, scene or exact composition.
- Every ad must look like THIS game: same art style, characters, colors, UI style and gameplay shown in the references. Never invent gameplay, modes, characters or rewards that the references and description don't support (Meta rejects misleading ads and players churn).
- Each concept has one clear focal point that stops the thumb in a fast feed: a big readable gameplay moment, a character in action, or a tense puzzle state taken from the screenshots — not a collage of everything.
- On-image text is ONLY: the headline (max 6 words, in the requested language, exact spelling and diacritics) and one CTA button with the exact CTA text, plus the official game logo and store badges, which are positioned by fixed layout rules added automatically. No other words, no fake system UI, no prices, no rankings like "#1", no invented numbers.
- Your "prompt" describes ONLY the scene/composition, art style and the headline/CTA typography style. Do NOT describe where the logo, headline, CTA or badges go and do not mention badges — that layout is appended automatically. Keep the upper part of the scene calm enough for the logo and headline, and the lower part calm for the CTA.
- Text must be large, bold, high-contrast and fully inside the safe zone given for the size; never let the image model add extra text.
- Vary the concepts: different hooks, compositions and backgrounds. Use the requested hook angles, spread across the concepts.
- Respect other companies' IP: no third-party brands or characters.
- Prompts: English, concrete, describing composition, which reference to follow (by index), camera/angle, lighting, where headline and CTA go, typography style matching the game's look. Titles and descriptions for the user: Turkish.`;
const G_LAYOUT_LOGO = {
  "4:5": "Vertical 4:5 feed ad. Layout from top to bottom: the official game logo at the top center (about 12-16% of the image height), the headline directly below it, the scene in the middle, the CTA button in the lower part with the store badge(s) right under it, all centered with comfortable side margins.",
  "1:1": "Square 1:1 feed ad. Layout from top to bottom: the official game logo at the top center (about 12-15% of the image height), the headline directly below it, the scene in the middle, the CTA button near the bottom with the store badge(s) right under it, centered with comfortable margins.",
  "9:16": "Vertical 9:16 Story/Reels ad. IMPORTANT safe zones: the top 14% and the bottom 22% of the image contain only background (Instagram/Facebook UI covers them). Layout: the official game logo at the top center starting just below 14% of the image height, the headline directly below the logo, the scene in the middle, the CTA button with the store badge(s) right under it ending above 78% of the image height.",
};
const G_LAYOUT = {
  "4:5": "Vertical 4:5 feed ad. Headline in the upper 22% of the image, CTA button in the lower 18%, both centered with comfortable side margins.",
  "1:1": "Square 1:1 feed ad. Headline across the top 20%, CTA button in the bottom 16%, centered, comfortable margins.",
  "9:16": "Vertical 9:16 Story/Reels ad. IMPORTANT safe zones: the top 14% and the bottom 22% of the image contain only background (Instagram/Facebook UI covers them). The headline starts below 14% of the image height; the CTA button and any store badges end above 78% of the image height.",
};
function gCompose(s) { const g = G(); const ar = s.ar || "4:5"; const base = s.basePrompt || s.framePrompt || "";
  if (!s.basePrompt) return base;
  const st = g.stores || []; const badges = st.length === 2 ? "the official \"Download on the App Store\" badge and the official \"GET IT ON Google Play\" badge side by side" : st[0] === "ios" ? "the official black \"Download on the App Store\" badge" : st[0] === "android" ? "the official black \"GET IT ON Google Play\" badge" : "";
  return `${g.useLogo ? G_LAYOUT_LOGO[ar] : G_LAYOUT[ar]} ${base} The headline reads exactly "${s.headline}" in large bold type; the CTA button reads exactly "${s.cta}".`
    + (g.useLogo ? ` Use the official game logo from reference image 0 exactly as it is — same letters, colors, outline and shape, not redrawn or restyled, not cropped — placed at the top center${ar === "9:16" ? " below the top safe zone" : ""}.` : " Do not show the game logo.")
    + (badges ? ` Directly under the CTA button place ${badges}, LARGE and clearly legible: each badge about 30% of the image width (two badges side by side together about 64% of the width), the same height as each other, standard black badge design with crisp white text.` : " No store badges.")
    + (() => { if (!gUpd()) return ""; const u = (g.updImgs || []); const off = g.logo ? 1 : 0; return ` This ad promotes the new update${g.updName ? ` "${g.updName}"` : ""}: make the new content the hero of the scene${u.length ? ` exactly as shown in reference image${u.length > 1 ? "s" : ""} ${u.map((_, k) => k + off).join(", ")}` : ""}.`; })()
    + (() => { const p = gPrevOn(); if (!p.length) return ""; const off = (g.logo ? 1 : 0) + (gUpd() ? (g.updImgs || []).length : 0); const ix = p.map((_, k) => k + off); return ` Match the overall visual style of the studio's previous ads (reference image${ix.length > 1 ? "s" : ""} ${ix.join(", ")}): color grading, typography and button treatment — without copying their text or scene.`; })()
    + " Keep the game's art style, characters and UI exactly as in the reference images. No other text anywhere."; }
async function planGame() { const g = G(), w = W(); if (gBusy) return; if (!AUTH()) return askKey();
  if (openJob()) return toast("Claude bir iş üzerinde çalışırken yeni seri hazırlanamaz; iş bitince tekrar deneyin.");
  if (w.shots.length && !confirm(`Yeni bir görsel serisi hazırlanacak. Mevcut seri (Seri ${gSerN(w)}) silinmez; Görseller sayfasında sekme olarak kalır. Devam edilsin mi?`)) return;
  gBusy = "plan"; render();
  try { const refs = gRefs().slice(0, G_MAXREF); const content = [];
    content.push({ type: "text", text: `Game: ${g.title}\nStore description / notes from the studio:\n${(g.desc || "-").slice(0, 1800)}` });
    for (const [i, id] of refs.entries()) { content.push({ type: "text", text: `Reference image ${i}: ${gKind(id)}` }); content.push(imgPart(await blobB64(id, 640))); }
    const hooks = g.hooks.map(k => G_HOOKS.find(h => h[0] === k)).filter(Boolean).map(h => `${h[0]} (${h[1]}: ${h[2]})`).join("; ");
    content.push({ type: "text", text: `Create ${g.count} distinct Meta static ad concepts for this game.
Hook angles to use (spread across concepts): ${hooks}
Languages of on-image text: ${gLangs().map(l => `${l} = ${G_LANGS[l][2]}`).join(", ")}${gLangs().length > 1 ? ". Every concept is rendered once per language with the same scene; write the headline for each language. The English headline must be a natural, native-sounding ad line with the same hook, not a word-for-word translation." : ""}
Headline per language: ${gLangs().map(l => `${l}: ${gHl(l) ? `use exactly "${gHl(l)}" on every concept` : "write a different punchy headline per concept, max 6 words"}`).join("; ")}
CTA button text per language, exactly: ${gLangs().map(l => `${l}: "${gCtaL(l)}"`).join("; ")}
Game logo on the ad: ${g.useLogo ? "yes, top center (reference 0 is the official logo)" : "no"}
Store badges: ${g.stores.length ? g.stores.map(x => x === "ios" ? "App Store" : "Google Play").join(" + ") : "none"}
Purpose of the ads: ${gUpd() ? `promote the NEW UPDATE${g.updName ? ` "${g.updName}"` : ""}. Update notes from the studio: ${(g.updDesc || "").slice(0, 1200)}` : "promote the game in general"}
Extra note from the studio: ${g.note || "-"}
The same concept will be rendered in these sizes: ${g.sizes.join(", ")} — write the prompt so it works in all of them (the size-specific layout is added later).
Return ONLY JSON:
{"concepts":[{"title":"short Turkish name","hook":"hook id","headline":{${gLangs().map(l => `"${l}":"exact on-image headline in ${G_LANGS[l][2]}"`).join(",")}},"desc":"one Turkish sentence: what the image shows","refs":[indices of the reference images to follow, most important first, max 6],"prompt":"English image prompt without the size/layout part"}]}` });
    const plan = await claudeJSON(content, { system: GAME_RULES, maxTokens: 7000 });
    const cs = (plan.concepts || []).slice(0, g.count); if (!cs.length) throw new Error("Yönetmen konsept üretemedi, tekrar deneyin.");
    const had = w.shots.length || (w.series || []).length; const nextN = had ? gArchive(w) + 1 : 1; clearBoard?.(); w.shots = []; w.seriesN = nextN; w.seriesAt = Date.now();
    for (const c of cs) { const cid = uid(); const hd = c.headline && typeof c.headline === "object" ? c.headline : { [gLangs()[0]]: c.headline };
      for (const l of gLangs()) { const head = gHl(l) || String(hd[l] || Object.values(hd)[0] || "").trim();
      for (const ar of g.sizes) w.shots.push({ id: uid(), cid, ar, lang: l, title: c.title || "Konsept", desc: c.desc || "", hook: c.hook || "", headline: head, cta: gCtaL(l), refIdx: (c.refs || []).map(Number).filter(i => i >= 0 && i < refs.length).slice(0, 6),
        basePrompt: String(c.prompt || ""), framePrompt: "",
        frame: null, frameDraft: null, status: "bekliyor" }); } }
    w.stage = "board"; save(); wlog(`Oyun reklamı: ${cs.length} konsept × ${g.sizes.length} boyut${gLangs().length > 1 ? " × 2 dil" : ""} hazır`); step = "w2";
  } catch (e) { toast(e.message || String(e), 8000); }
  finally { gBusy = ""; render(); } }

/* ---------- görsel serileri ---------- */
const gSerN = w => w.seriesN || 1;
function gArchive(w) { const maxN = Math.max(gSerN(w), ...(w.series || []).map(x => x.n || 0));
  if (w.shots.length) { w.series ||= []; w.series.push({ id: uid(), n: gSerN(w), at: w.seriesAt || Date.now(), shots: w.shots }); }
  return maxN; }
function gSeriesTabs(w) { const all = [{ n: gSerN(w), at: w.seriesAt, shots: w.shots, cur: true }, ...(w.series || [])].sort((a, b) => b.n - a.n);
  if (all.length < 2 && !(w.series || []).length) return "";
  const busy = !!openJob(); const info = x => { const c = new Set(x.shots.map(s => s.cid)).size; const ok = x.shots.filter(s => s.frame).length; return `${c} konsept · ${x.shots.length} görsel${ok ? ` · ${ok} hazır` : ""}`; };
  return `<div class="gseries">${all.map(x => `<div class="gser ${x.cur ? "on" : ""}" ${x.cur || busy ? "" : `data-act="gSerOpen" data-id="${x.id}"`} title="${x.cur ? "Açık seri" : busy ? "Claude çalışırken seri değiştirilemez" : "Bu seriyi aç"}">
      <b>Seri ${x.n}${x.cur ? " · açık" : ""}</b><span>${x.at ? new Date(x.at).toLocaleString("tr-TR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }) + " · " : ""}${info(x)}</span>
      ${busy ? "" : `<button class="gserx" data-act="gSerDel" data-id="${x.cur ? "cur" : x.id}" title="Seriyi sil" aria-label="Seriyi sil">✕</button>`}</div>`).join("")}</div>`; }

/* ---------- 3) görseller ---------- */
const _cShotCardBase = cShotCard;
cShotCard = function (s, i, phase) {
  if (!isGame()) return _cShotCardBase(s, i, phase);
  const f = P.format; P.format = s.ar || f; let h; try { h = _cShotCardBase(s, i, phase); } finally { P.format = f; }
  return h.replace(/<span class="tag">[^<]*sn<\/span>/, "").replace(/<b>\d+\. [^<]*<\/b>/, `<b>${esc(G_SIZES[s.ar] || s.ar)}</b>${s.lang ? `<span class="glang">${G_LANGS[s.lang]?.[1] || s.lang}</span>` : ""}`)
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
  return stepHead("Görseller", "Önce taslaklar gelir; onayladıklarınız yüksek çözünürlüğe çıkarılır. Her konsept seçtiğiniz her boyutta ve dilde üretilir. Yeni seri hazırladığınızda eskiler üstte sekme olarak kalır.") + gSeriesTabs(w) + jobCard()
    + groups.map((gr, k) => { const a = gr.s[0]; return `<div class="card gconcept"><div class="row" style="gap:10px;align-items:baseline;flex-wrap:wrap"><b>${k + 1}. ${esc(a.title)}</b><span class="tag">${esc((G_HOOKS.find(h => h[0] === a.hook) || [, a.hook])[1] || "")}</span>${(() => { const by = []; for (const s of gr.s) if (!by.find(x => x.lang === s.lang)) by.push(s); const two = by.length > 1;
        return by.map(s => `<span class="small">${two ? `<span class="glang">${G_LANGS[s.lang]?.[1] || ""}</span> ` : ""}“${esc(s.headline)}” · <span class="muted">CTA:</span> ${esc(s.cta)}</span>`).join(""); })()}</div>
      ${a.desc ? `<div class="small muted" style="margin-top:4px">${esc(a.desc)}</div>` : ""}
      <div class="ggrid">${gr.s.map(s => cShotCard(s, sh.indexOf(s), "frame")).join("")}</div></div>`; }).join("")
    + `<div class="card row gobar"><button class="ghost" data-step="g_msg">← Reklam</button><div class="grow"></div>${busy ? `<span class="muted">Claude çalışırken düğmeler kilitli.</span>` : bar}</div>`; };

/* ---------- iş yükü: oyun bilgisi ve her görselin boyutu ---------- */
const _buildPayloadBase = buildPayload;
buildPayload = async function (kind, shots) { const out = await _buildPayloadBase(kind, shots); if (!isGame()) return out;
  const g = G(); const signed = await signAll(gRefs(), G_MAXREF); if (g.bad?.length) { g.bad = []; }
  out.category = "game"; out.format = "mixed"; out.duration = null;
  out.game = { title: g.title, ios: g.ios, android: g.android, desc: (g.desc || "").slice(0, 800), lang: gLangs().length > 1 ? "tr+en" : gLangs()[0], langs: gLangs(), useLogo: !!g.useLogo, stores: g.stores, purpose: gUpd() ? "update" : "general", update: gUpd() ? { name: g.updName || "", notes: (g.updDesc || "").slice(0, 1200) } : null, logoIndex: g.logo ? 0 : null, refKinds: gRefs().slice(0, G_MAXREF).map(gKind) };
  out.products = [{ id: "game", name: g.title, desc: (g.desc || "").slice(0, 300), main: true, usedInThisJob: true, images: signed }];
  out.shots = out.shots.map(o => { const s = shots.find(x => x.id === o.id) || {}; return { ...o, framePrompt: gCompose(s), ar: s.ar, headline: s.headline, cta: s.cta, lang: s.lang || gLangs()[0], conceptTitle: s.title, refs: [...new Set([...(g.useLogo && g.logo ? [0] : []), ...(s.refIdx || [])])].filter(i => i < signed.length) }; });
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
async function gSetLogo(f) { if (!f?.type?.startsWith("image/")) return toast("Logo bir görsel dosyası olmalı"); G().logo = await putBlob(f); save(); render(); toast("Logo yüklendi"); }
async function gAddUpd(files) { const g = G(); g.updImgs ||= []; let n = 0; for (const f of files) { if (!f.type?.startsWith("image/")) continue; g.updImgs.push(await putBlob(await toJpeg(f))); n++; } if (n) { save(); render(); toast(`${n} güncelleme görseli eklendi`); } }
async function gAddPrev(files) { const g = G(); g.prev ||= []; let n = 0; for (const f of files) { if (!f.type?.startsWith("image/")) continue; const id = await putBlob(await toJpeg(f)); g.prev.push(id); if (g.prevOn && g.prevOn.length < 3) g.prevOn.push(id); n++; } if (n) { save(); render(); toast(`${n} önceki reklam eklendi`); } }
async function gAddFiles(files) { const g = G(); let n = 0; for (const f of files) { if (!f.type?.startsWith("image/")) continue; g.own.push(await putBlob(await toJpeg(f))); n++; } if (n) { save(); render(); toast(`${n} görsel eklendi`); } }

/* ---------- indirme ---------- */
async function gDownload(s, k) { const id = s.frame || s.frameDraft; if (!id) return; const blob = await getBlob(id); const ext = /png/.test(blob?.type || "") ? "png" : "jpg";
  const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = `${(G().title || P.name || "reklam").replace(/[^\p{L}\p{N}_-]+/gu, "-")}_${k + 1}_${(s.ar || "").replace(":", "x")}${s.lang ? "_" + s.lang.toUpperCase() : ""}.${ext}`; a.click(); }

/* ---------- eylemler ---------- */
Object.assign(ACTS, {
  gCat: el => { const c = el.dataset.c; const w = W();
    if (P.cat && P.cat !== c && w.shots.length && !confirm("Kategori değişirse bu projedeki sahneler/görseller silinir. Devam edilsin mi?")) return;
    if (P.cat !== c && w.shots.length) { w.shots = []; w.stage = "brief"; }
    P.cat = c; save(); step = c === "game" ? "g_game" : "w1"; render(); },
  gFetch: () => gFetch(),
  gTog: el => { const g = G(); g.off ||= {}; const id = el.dataset.id; if (g.off[id]) delete g.off[id]; else g.off[id] = true; save(); render(); },
  gDel: el => { const g = G(); const id = el.dataset.id; g.bad = (g.bad || []).filter(x => x !== id); if (g.icon === id) g.icon = null; g.shots = g.shots.filter(x => x !== id); g.own = g.own.filter(x => x !== id); delete g.off?.[id]; save(); render(); },
  gSize: el => { const g = G(); const v = el.dataset.v; g.sizes = g.sizes.includes(v) ? g.sizes.filter(x => x !== v) : [...g.sizes, v].sort((a, b) => Object.keys(G_SIZES).indexOf(a) - Object.keys(G_SIZES).indexOf(b)); save(); render(); },
  gLang: el => { const g = G(); const v = el.dataset.v; const on = gLangs(); if (on.includes(v)) { if (on.length < 2) return toast("En az bir dil seçili olmalı"); g.langs = on.filter(x => x !== v); } else g.langs = [...on, v]; g.lang = gLangs()[0]; save(); render(); },
  gHook: el => { const g = G(); const v = el.dataset.v; g.hooks = g.hooks.includes(v) ? g.hooks.filter(x => x !== v) : [...g.hooks, v]; save(); render(); },
  gCount: el => { G().count = +el.dataset.v; save(); render(); },
  gStore: el => { const g = G(); const v = el.dataset.v; g.stores = g.stores.includes(v) ? g.stores.filter(x => x !== v) : ["ios", "android"].filter(x => x === v || g.stores.includes(x)); save(); render(); },
  gSerOpen: el => { const w = W(); if (openJob()) return; const i = (w.series || []).findIndex(x => x.id === el.dataset.id); if (i < 0) return;
    const sel = w.series.splice(i, 1)[0]; if (w.shots.length) w.series.push({ id: uid(), n: gSerN(w), at: w.seriesAt || Date.now(), shots: w.shots });
    w.shots = sel.shots; w.seriesN = sel.n; w.seriesAt = sel.at; w.stage = "board"; save(); render(); },
  gSerDel: el => { const w = W(); if (openJob()) return; const id = el.dataset.id;
    if (id === "cur") { if (!confirm(`Açık seri (Seri ${gSerN(w)}) ve görselleri silinsin mi? Bu geri alınamaz.`)) return;
      const rest = (w.series || []).sort((a, b) => b.n - a.n); const nx = rest.shift(); w.series = rest;
      if (nx) { w.shots = nx.shots; w.seriesN = nx.n; w.seriesAt = nx.at; } else { w.shots = []; w.seriesN = 1; w.seriesAt = null; step = "g_msg"; }
    } else { const x = (w.series || []).find(s => s.id === id); if (!x || !confirm(`Seri ${x.n} ve görselleri silinsin mi? Bu geri alınamaz.`)) return; w.series = w.series.filter(s => s.id !== id); }
    save(); render(); toast("Seri silindi"); },
  gPurpose: el => { G().purpose = el.dataset.v; save(); render(); },
  gUpdDel: el => { const g = G(); g.bad = (g.bad || []).filter(x => x !== el.dataset.id); g.updImgs = (g.updImgs || []).filter(x => x !== el.dataset.id); save(); render(); },
  gPrevDel: el => { const g = G(); const id = el.dataset.id; g.bad = (g.bad || []).filter(x => x !== id); g.prev = (g.prev || []).filter(x => x !== id); if (g.prevOn) g.prevOn = g.prevOn.filter(x => x !== id); save(); render(); },
  gPrevTog: el => { const g = G(); const id = el.dataset.id; const on = gPrevOn(); if (on.includes(id)) g.prevOn = on.filter(x => x !== id); else { if (on.length >= 3) return toast("En fazla 3 reklam seçebilirsiniz; önce birini kaldırın"); g.prevOn = [...on, id]; } save(); render(); },
  gLogoDel: () => { G().logo = null; save(); render(); },
  gPlan: () => planGame(),
  gDl: el => { const i = +el.dataset.i; gDownload(W().shots[i], i); },
  gDlAll: async () => { const sh = W().shots.filter(s => s.frame); for (const [k, s] of sh.entries()) { await gDownload(s, k); await new Promise(r => setTimeout(r, 400)); } },
  createProj: async () => { const n = ($("#newName").value || "").trim() || "Yeni reklam"; const p = newProject(n); p.cat = null; p.updated = Date.now(); await DB.put("projects", p.id, p); Cloud.queue(p); projects.unshift(p); P = p; localStorage.setItem("zm-last", p.id); step = "s_cat"; render(); },
});
document.addEventListener("input", e => { const d0 = e.target.dataset || {}; if (P && (d0.ghl || d0.gcta)) { const g = G(); if (d0.ghl) g.hl[d0.ghl] = e.target.value; else g.ctaL[d0.gcta] = e.target.value; save(); return; }
  const k = d0.g; if (!k || !P) return; const g = G(); g[k] = e.target.value;
  if ((k === "ios" || k === "android") && e.target.value.trim() && !g.stores.includes(k)) g.stores = ["ios", "android"].filter(x => x === k || g.stores.includes(x)); save();
  if (k === "updDesc") { const b = document.querySelector('[data-act="gPlan"]'); if (b) b.disabled = !!gBusy || !g.sizes.length || !g.hooks.length || !e.target.value.trim(); }
  if (k === "title") { const ok = gOK(); const b = document.querySelector('.gobar button.big[data-step]'); if (b) b.disabled = !ok; } });
document.addEventListener("change", e => { const d = e.target.dataset || {};
  if (d.gfile) { gAddFiles([...e.target.files]); e.target.value = ""; }
  if (d.gupd) { gAddUpd([...e.target.files]); e.target.value = ""; }
  if (d.gprev) { gAddPrev([...e.target.files]); e.target.value = ""; }
  if (d.glogo && e.target.files?.[0]) { gSetLogo(e.target.files[0]); e.target.value = ""; }
  if (d.gcheck && P) { G()[d.gcheck] = e.target.checked; save(); render(); } });
document.addEventListener("dragover", e => { if (e.target.closest?.("[data-gdrop]")) { e.preventDefault(); e.target.closest("[data-gdrop]").classList.add("over"); } });
document.addEventListener("dragleave", e => { e.target.closest?.("[data-gdrop]")?.classList.remove("over"); });
document.addEventListener("drop", e => { const z = e.target.closest?.("[data-gdrop]"); if (!z) return; e.preventDefault(); z.classList.remove("over"); const f = [...e.dataTransfer.files]; if (z.dataset.gdrop === "upd") gAddUpd(f); else if (z.dataset.gdrop === "prev") gAddPrev(f); else if (z.dataset.gdrop === "logo") { if (f[0]) gSetLogo(f[0]); } else gAddFiles(f); });
document.addEventListener("paste", e => { if (step !== "g_game" || !P) return; const it = [...(e.clipboardData?.items || [])].filter(x => x.type.startsWith("image/")); if (!it.length) return; e.preventDefault(); gAddFiles(it.map(x => x.getAsFile())); });
const _lbOpenBase = lbOpen;
lbOpen = async function (i) { await _lbOpenBase(i); if (!isGame()) return; const s = W().shots[i]; const t = document.querySelector("#lightbox .lb-cap .tag"); if (t && s) t.textContent = G_SIZES[s.ar] || s.ar || ""; };
