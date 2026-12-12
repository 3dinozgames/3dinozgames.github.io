/* ZM Video — Claude modu.
   Panel üretim yapmaz; işi buluta (zm_jobs) yazar. Claude sohbette işi okuyup Higgsfield web hesabından
   (web kredisi, Nano Banana + Seedance) üretir ve sonuçları zm_results'a yazar; panel bunları çekip sahnelere koyar.
   Her şey önce TASLAK üretilir; onaylanan sahneler sonra yüksek çözünürlüğe geçirilir. */
"use strict";
const CMODE = true;
const CRED = { frames_draft: 0.5, frames_final: 2, videos_draft: 15, videos_final: 80 };
const CM_IMG = [
  ["nano_banana_3", "Nano Banana 3", 0.5, "önerilen"],
  ["nano_banana_pro", "Nano Banana Pro", 2],
  ["nano_banana_2_1", "Nano Banana 2.1", 1.5],
  ["gpt_image_2_6", "GPT Image 2.6", 1],
  ["seedream_5_5", "Seedream 5.5", 1],
  ["flux_3_1_image", "FLUX 3.1", 1],
  ["kling_image_4_0", "Kling Image 4.0", 2],
  ["grok_image_2_0", "Grok Image 2.0", 2],
  ["cinematic_studio_2_5", "Cinema Studio 2.5", 2],
  ["soul_cinematic", "Soul Cinema", 0.12, "tek referans"],
  ["soul_2", "Higgsfield Soul 2.0", 0.12, "tek referans"]
];
const CM_MODELS = { image: Object.fromEntries(CM_IMG.map(([id, n, cr, t]) => [id, `${n}${t ? " (" + t + ")" : ""} · ~${String(cr).replace(".", ",")} kr`])), video: { seedance_2_5: "Seedance 2.5 (taslak → 1080p)" } };
const imgCred = () => (CM_IMG.find(m => m[0] === (P?.cimageModel || "nano_banana_3")) || CM_IMG[0])[2];
document.addEventListener("change", e => { const k = e.target.dataset?.cmpick; if (!k || !P) return; P["c" + k + "Model"] = e.target.value; save(); render(); });
const JOB_LABEL = { frames_draft: "Taslak kareler", frames_final: "Yüksek çözünürlüklü kareler", videos_draft: "Taslak videolar (480p)", videos_final: "Son videolar (1080p)" };
let cJobs = [], cPollBusy = false, cNoteOpen = null;

/* ---------- yardımcılar ---------- */
const openJob = () => cJobs.find(j => j.project_id === P?.id && (j.status === "bekliyor" || j.status === "üretiliyor"));
const lastJob = () => cJobs.find(j => j.project_id === P?.id);
async function signedUrl(id) { if (!id) return null; if (/^https?:\/\//.test(id)) return id;
  if (!Cloud.uploaded.has(id)) await Cloud.putBlob(id);
  const { data, error } = await Cloud.sb.storage.from("zm").createSignedUrl(`${Cloud.uid()}/${id}`, 14 * 86400); if (error) throw error; return data.signedUrl; }
async function signAll(ids, max) { const out = []; let miss = 0; const bad = [];
  for (const id of (ids || []).filter(Boolean).slice(0, max)) { let ok = null;
    for (let k = 0; k < 3 && !ok; k++) { try { ok = await signedUrl(id); } catch (e) { console.warn("imza", id, e); if (/exists|Duplicate/i.test(e?.message || "")) Cloud.uploaded.add(id); await new Promise(r => setTimeout(r, 700 * (k + 1))); } }
    if (ok) out.push(ok); else { miss++; bad.push(id); } }
  if (miss) { const e = new Error(`${miss} referans görsel buluta gönderilemedi (tarayıcı dosyayı okuyamadı). Oyun adımında bu görselleri silip yeniden yükleyin, sonra işi tekrar gönderin.`); e.refMiss = miss; e.badIds = bad; if (typeof isGame === "function" && isGame()) { G().bad = bad; save(); } throw e; }
  return out; }
function shotsFor(kind) { const w = W();
  if (kind === "frames_draft") return w.shots.filter(s => !s.frameDraft || s.cnote);
  if (kind === "frames_final") return w.shots.filter(s => s.frameOK && !s.frame);
  if (kind === "videos_draft") return w.shots.filter(s => s.frame && (!s.videoDraft || s.cnoteV));
  if (kind === "videos_final") return w.shots.filter(s => s.videoOK && s.videoDraftJob && !s.video);
  return []; }
const credOf = (kind, n) => Math.round(n * (kind === "frames_draft" ? imgCred() : CRED[kind]) * 10) / 10;

async function buildPayload(kind, shots) { const w = W();
  const prodIds = new Set(shots.map(s => s.productId)); const prods = P.products.filter(p => p.img);
  const products = []; for (const [i, p] of prods.entries()) products.push({ id: p.id, name: p.name || "", desc: p.desc || "", link: p.link || "", main: isMainProd(p, P.products.indexOf(p)), usedInThisJob: prodIds.has(p.id), images: await signAll(p.imgs?.length ? p.imgs : [p.img], 4) });
  const people = []; if (P.useModels) for (const m of P.models) { const o = outfitFor(m.id); people.push({ id: m.id, name: m.name || "", desc: m.desc || "", image: (await signAll([m.sheet || m.photo], 1))[0] || null, outfit: o ? { text: outfitText(o) || o.desc || "", image: (await signAll([o.img], 1))[0] || null } : null }); }
  const out = { kind, imageModel: P.cimageModel || "nano_banana_3", videoModel: P.cvideoModel || "seedance_2_5", format: P.format, duration: P.duration, platform: P.platform, placement: P.placement, brand: P.brand || "", name: P.name,
    brief: w.brief || "", direction: w.interp ? { label: w.interp.label, text: w.interp.text, prompt: w.interp.rich || w.interp.brief_en || "" } : null,
    products, people, mood: await signAll(w.mood || [], 6), logo: P.logo ? (await signAll([P.logo], 1))[0] : null,
    shots: shots.map(s => ({ id: s.id, n: w.shots.indexOf(s) + 1, title: s.title, desc: s.desc || "", move: s.move, dur: s.dur, claim: s.claim || "",
      productId: s.productId, people: s.people || [], framePrompt: s.framePrompt, motionPrompt: s.motionPrompt,
      note: (kind.startsWith("frames") ? s.cnote : s.cnoteV) || "", frameDraft: s.frameDraft || null, frame: s.frame || null,
      videoDraft: s.videoDraft || null, videoDraftJob: s.videoDraftJob || null })) };
  return out; }

async function sendJob(kind) { const w = W(); const shots = shotsFor(kind); if (!shots.length) return;
  if (openJob()) return toast("Bu projede bekleyen bir iş var; önce o bitsin.");
  const cr = credOf(kind, shots.length);
  if (!confirm(`${JOB_LABEL[kind]} — ${shots.length} sahne, yaklaşık ${cr} Higgsfield kredisi.\nİş Claude'a gönderilsin mi?`)) return;
  toast("İş hazırlanıyor…"); try {
    await Cloud.flush(); const payload = await buildPayload(kind, shots);
    const { data, error } = await Cloud.sb.from("zm_jobs").insert({ project_id: P.id, project_name: P.name, kind, payload, credits: cr }).select().single(); if (error) throw error;
    cJobs.unshift(data); shots.forEach(s => { s.cwait = kind; }); wlog(`Claude'a iş gönderildi: ${JOB_LABEL[kind]} (${shots.length} sahne, ~${cr} kredi)`); save(); render();
  } catch (e) { toast("İş gönderilemedi: " + (e.message || e), 7000); } }

async function cancelJob() { const j = openJob(); if (!j || j.status !== "bekliyor") return; if (!confirm("Bekleyen iş iptal edilsin mi?")) return;
  const { error } = await Cloud.sb.from("zm_jobs").update({ status: "iptal" }).eq("id", j.id); if (error) return toast(error.message); j.status = "iptal"; W().shots.forEach(s => delete s.cwait); save(); render(); }

/* ---------- sonuçları çek ---------- */
async function cPoll(force) { if (cPollBusy || !P || !Cloud.user || P.isDemo) return; cPollBusy = true;
  try { const w = W();
    const { data: jobs } = await Cloud.sb.from("zm_jobs").select("id,project_id,kind,status,message,credits,created_at,updated_at").eq("project_id", P.id).order("created_at", { ascending: false }).limit(10);
    const before = JSON.stringify(cJobs.map(j => [j.id, j.status, j.message])); cJobs = jobs || []; let ch = before !== JSON.stringify(cJobs.map(j => [j.id, j.status, j.message]));
    const since = w.resAt || "1970-01-01T00:00:00Z";
    const { data: res } = await Cloud.sb.from("zm_results").select("*").eq("project_id", P.id).gt("created_at", since).order("created_at");
    for (const r of res || []) { const s = w.shots.find(x => x.id === r.shot_id) || (w.series || []).flatMap(x => x.shots || []).find(x => x.id === r.shot_id); w.resAt = r.created_at; if (!s) continue; ch = true;
      if (r.field === "frameDraft") { s.frameDraft = r.url; s.frameOK = false; s.cnote = ""; s.frame = null; s.videoDraft = null; s.videoOK = false; s.video = null; }
      if (r.field === "frame") s.frame = r.url;
      if (r.field === "videoDraft") { s.videoDraft = r.url; s.videoDraftJob = r.meta?.job_id || null; s.videoOK = false; s.cnoteV = ""; s.video = null; w.final = null; }
      if (r.field === "video") { s.video = r.url; s.videoChecked = true; }
      if (r.meta?.note) s.cmsg = r.meta.note; }
    if (!openJob()) w.shots.forEach(s => delete s.cwait);
    if (ch) { save(); if (["w2", "w3"].includes(step)) render(); }
  } catch (e) { console.warn("Claude işleri", e); } finally { cPollBusy = false; } }
setInterval(() => { if (document.visibilityState === "visible") cPoll(); }, 12000);
addEventListener("focus", () => cPoll());

/* ---------- görünümler ---------- */
function jobCard() { const j = openJob(); const last = lastJob();
  if (j) { const msg = `ZM Video işi: "${P.name}" — ${JOB_LABEL[j.kind]} (iş ${j.id.slice(0, 8)})`;
    return `<div class="card cjob"><div class="row" style="gap:12px;align-items:flex-start"><div class="cjob-ic">${drawLoader("", j.status === "üretiliyor" ? "camera" : "")}</div><div class="grow">
      <b>${j.status === "üretiliyor" ? "Claude üretiyor…" : "İş Claude'u bekliyor"}</b> · ${JOB_LABEL[j.kind]} · ~${j.credits} kredi
      ${j.message ? `<div class="small" style="margin-top:4px">${esc(j.message)}</div>` : ""}
      ${j.status === "bekliyor" ? `<div class="small muted" style="margin-top:8px">Claude sohbetine şunu yazın; iş oradan yürütülür ve sonuçlar buraya kendiliğinden gelir:</div>
      <div class="cjob-msg"><code>${esc(msg)}</code><button class="sm" data-act="cCopy" data-msg="${esc(msg)}">Kopyala</button></div>` : `<div class="small muted" style="margin-top:6px">Sonuçlar hazır oldukça sahnelere gelir. Sayfayı kapatmanız işi durdurmaz.</div>`}
    </div>${j.status === "bekliyor" ? `<button class="sm ghost" data-act="cCancel">İptal</button>` : ""}</div></div>`; }
  if (last && (last.status === "hata") && Date.now() - Date.parse(last.updated_at) < 86400e3) return `<div class="card warnbox">Son iş tamamlanamadı: ${esc(last.message || "")}</div>`;
  if (last && last.status === "tamam" && last.message && Date.now() - Date.parse(last.updated_at) < 3600e3) return `<div class="card okbox"><b>✓ ${JOB_LABEL[last.kind]} hazır</b><div>${esc(last.message)}</div></div>`;
  return ""; }
function stageTag(s, kind) { if (s.cwait === kind) return `<span class="tag">Claude'da</span>`; return ""; }

function cShotCard(s, i, phase) { const w = W(); const busy = !!openJob(); const ar = (P.format || "9:16").replace(":", " / ");
  const isV = phase === "video"; const media = isV ? (s.video || s.videoDraft) : (s.frame || s.frameDraft);
  const hi = isV ? !!s.video : !!s.frame; const ok = isV ? s.videoOK : s.frameOK; const noteKey = isV ? "cnoteV" : "cnote";
  const mediaHTML = !media ? `<div class="stuck"><div class="small muted">${s.cwait ? "Claude üretiyor…" : isV ? (s.frame ? "Taslak video bekleniyor" : "Önce kare onaylanmalı") : "Taslak kare bekleniyor"}</div></div>`
    : isV ? `<video data-blob="${media}" data-poster="${s.frame || ""}" muted loop playsinline controls></video>` : `<img data-blob="${media}" data-act="cView" data-i="${i}" style="cursor:zoom-in">`;
  const badge = media ? `<span class="tag ${hi ? "ok" : ""}">${hi ? (isV ? "1080p" : "yüksek çözünürlük") : (isV ? "taslak 480p" : "taslak")}</span>` : "";
  const acts = !media || busy ? "" : hi ? `<span class="small" style="color:var(--or)">✓ Son hali</span>`
    : `<button class="sm ${ok ? "" : "ghost"}" data-act="cOK" data-i="${i}" data-v="${isV ? 1 : 0}">${ok ? "✓ Onaylandı" : "Onayla"}</button><button class="sm ghost" data-act="cNote" data-i="${i}" data-v="${isV ? 1 : 0}">Not ile yeniden</button>`;
  const noteOpen = cNoteOpen === `${phase}:${i}`;
  return `<div class="card sbcard ${ok || hi ? "cok" : ""}"><div class="sbimg" style="aspect-ratio:${ar}">${mediaHTML}</div>
    <div class="row" style="margin-top:8px;gap:6px"><b>${i + 1}. ${esc(s.title)}</b><div class="grow"></div><span class="tag">${s.dur} sn</span>${badge}${stageTag(s, isV ? (hi ? "videos_final" : "videos_draft") : (hi ? "frames_final" : "frames_draft"))}</div>
    ${s.desc ? `<div class="small muted sbdesc">${esc(s.desc)}</div>` : ""}
    ${s[noteKey] ? `<div class="small" style="color:#ffd27a">Notunuz: ${esc(s[noteKey])}</div>` : ""}
    ${s.cmsg ? `<div class="small muted">Claude: ${esc(s.cmsg)}</div>` : ""}
    ${noteOpen ? `<div class="redobox"><textarea id="cNoteTxt" rows="2" placeholder="Neyi değiştirelim? ör. ayakkabı daha yakından, kadın gülümsesin…">${esc(s[noteKey] || "")}</textarea><div class="row" style="margin-top:6px;gap:6px"><button class="sm" data-act="cNoteSave" data-i="${i}" data-v="${isV ? 1 : 0}">Notu kaydet</button><button class="sm ghost" data-act="cNoteX">Vazgeç</button></div></div>` : `<div class="row" style="margin-top:8px;gap:6px;flex-wrap:wrap">${acts}</div>`}
  </div>`; }

function cAction(kind, label, sub) { const n = shotsFor(kind).length; if (!n) return "";
  return `<button class="big" data-act="cSend" data-kind="${kind}" ${openJob() ? "disabled" : ""}>${label} →<small>${n} sahne · ~${credOf(kind, n)} kredi${sub ? " · " + sub : ""}</small></button>`; }

function cBoard() { const w = W(); const sh = w.shots; const busy = !!openJob();
  const allOK = sh.length && sh.every(s => s.frameOK || s.frame); const allFinal = sh.length && sh.every(s => s.frame);
  const noted = sh.filter(s => s.cnote).length; const missing = sh.filter(s => !s.frameDraft).length;
  let bar = "";
  if (missing || noted) bar = cAction("frames_draft", missing === sh.length ? "Taslak kareleri iste" : `Taslakları iste (${missing ? missing + " eksik" : ""}${missing && noted ? ", " : ""}${noted ? noted + " notlu" : ""})`, "seçili kare modeliyle");
  else if (!allOK) bar = `<span class="muted">Her kareyi <b>Onayla</b> ya da <b>Not ile yeniden</b> deyin. Hepsi onaylanınca yüksek çözünürlüğe geçilir.</span>`;
  else if (!allFinal) bar = cAction("frames_final", "Onaylı kareleri yüksek çözünürlükte üret", "3 kredi/kare");
  else bar = `<button class="big" data-step="w3">Videoya geç →<small>taslak videolarla başlayacağız</small></button>`;
  return `${jobCard()}<div class="small muted" style="margin:-4px 0 10px">Akış: <b>taslak kareler</b> → onay → <b>yüksek çözünürlük</b> → taslak videolar → onay → 1080p → montaj. Her adımda kredi tutarı onayınıza sunulur.</div>
    <div class="sbgrid">${sh.map((s, i) => cShotCard(s, i, "frame")).join("")}</div>
    <div class="card row gobar"><button class="ghost" data-step="${nextStep("w2", -1)}">← Geri</button><div class="grow"></div>${busy ? `<span class="muted">Claude çalışırken düğmeler kilitli.</span>` : bar}</div>
    ${sh.length && !busy ? `<div class="row" style="margin-top:6px;gap:8px"><button class="sm" data-act="sbRebuild">↻ Yeni prompt ile storyboard'u baştan planla</button><button class="sm ghost danger" data-act="sbClear">Kareleri sil</button></div>` : ""}`; }

function cVideo() { const w = W(); const sh = w.shots; const busy = !!openJob();
  if (!sh.length || !sh.every(s => s.frame)) return `<div class="card">Önce storyboard karelerini onaylayıp yüksek çözünürlüğe geçirin. <button class="sm" data-step="w2">Storyboard'a git</button></div>`;
  const noted = sh.filter(s => s.cnoteV).length, missing = sh.filter(s => !s.videoDraft).length;
  const allOK = sh.every(s => s.videoOK || s.video), allFinal = sh.every(s => s.video);
  let bar = "";
  if (missing || noted) bar = cAction("videos_draft", missing === sh.length ? "Taslak videoları iste" : "Taslak videoları iste", "15 kredi/sahne, 480p");
  else if (!allOK) bar = `<span class="muted">Her taslak videoyu <b>Onayla</b> ya da <b>Not ile yeniden</b> deyin. Onaylananlar aynı hareketle 1080p'ye geçirilir.</span>`;
  else if (!allFinal) bar = cAction("videos_final", "Onaylı videoları 1080p'ye geçir", "aynı hareket korunur");
  else bar = w.final ? `<a class="btn big" href="#" data-act="cDl">İndir ↓</a>` : `<button class="big" data-act="cEdit" ${wzBusy ? "disabled" : ""}>Montajı yap →<small>tarayıcıda, kredi harcamaz</small></button>`;
  const fin = w.final ? `<div class="card finalwrap"><video data-blob="${w.final}" controls playsinline class="finalvid" style="aspect-ratio:${(P.format || "9:16").replace(":", " / ")}"></video><div><h3 style="margin-top:0">Reklam hazır</h3><p class="muted small">Montaj tarayıcıda yapıldı. Beğenmediğiniz sahneyi aşağıdan notla yeniden isteyebilirsiniz.</p><button class="sm" data-act="cDl">İndir</button> <button class="sm ghost" data-act="cEdit">Montajı yenile</button></div></div>` : "";
  return `${jobCard()}${wzBusy ? progressHTML() : ""}${fin}<div class="sbgrid">${sh.map((s, i) => cShotCard(s, i, "video")).join("")}</div>
    <div class="card row gobar"><button class="ghost" data-step="w2">← Storyboard</button><button class="ghost" data-step="s_cost">Maliyet</button><div class="grow"></div>${busy ? `<span class="muted">Claude çalışırken düğmeler kilitli.</span>` : bar}</div>`; }

/* ---------- planlama: yalnızca metin (Claude yönetmen); kare üretimi yok ---------- */
async function planOnly() { if (wzBusy) return; wzBusy = true; const w = W(); w.running = true; w.phase = "plan"; w.startedAt = Date.now(); save(); render();
  try { if (!w.shots.length) await planStoryboard(); w.stage = "board"; wlog("Sahne planı hazır — taslak kareleri isteyebilirsiniz"); }
  catch (e) { wlog("Hata: " + e.message); toast(e.message, 8000); } finally { wzBusy = false; w.running = false; w.phase = ""; save(); render(); } }

if (CMODE) {
  const _w2 = VIEWS.w2;
  VIEWS.w2 = () => { const w = W(); if (!w.shots.length || wzBusy) return _w2(); return stepHead("Storyboard", "Kareleri önce taslak olarak görün; onayladıklarınız yüksek çözünürlükte üretilir.") + staleBanner() + cBoard(); };
  VIEWS.w3 = () => stepHead("Video", "Videolar önce 480p taslak; onaylananlar aynı hareketle 1080p'ye geçirilir.") + cVideo();
  ACTS.wzPlan2 = () => { const w = W(); if (!prodDone()) return; if (!AUTH()) return askKey(); if (!(w.interp && w.interp.for === w.brief)) { step = "s_brief"; render(); return toast("Önce tarifinizi onaylayın"); } planOnly(); };
  ACTS.sbRebuild = () => { const w = W(); if (!(w.interp && w.interp.for === w.brief)) { step = "s_brief"; render(); return toast("Önce yeni tarifinizi onaylayın"); } if (w.shots.length && !confirm("Mevcut sahneler ve kareler silinip yeniden planlansın mı?")) return; clearBoard(); step = "w2"; planOnly(); };
  /* API ile otomatik devam ve otomatik üretim kapalı */
  setInterval(() => { if (P?.wz?.autoResume === "board") { P.wz.autoResume = false; save(); } }, 1000);
}
Object.assign(ACTS, {
  cSend: el => sendJob(el.dataset.kind),
  cCancel: () => cancelJob(),
  cCopy: el => { navigator.clipboard?.writeText(el.dataset.msg).then(() => toast("Kopyalandı — Claude sohbetine yapıştırın"), () => toast(el.dataset.msg, 8000)); },
  cOK: el => { const s = W().shots[+el.dataset.i]; const k = el.dataset.v === "1" ? "videoOK" : "frameOK"; s[k] = !s[k]; save(); render(); },
  cNote: el => { cNoteOpen = `${el.dataset.v === "1" ? "video" : "frame"}:${el.dataset.i}`; render(); setTimeout(() => $("#cNoteTxt")?.focus(), 50); },
  cNoteX: () => { cNoteOpen = null; render(); },
  cNoteSave: el => { const s = W().shots[+el.dataset.i]; const v = el.dataset.v === "1"; const t = ($("#cNoteTxt")?.value || "").trim(); s[v ? "cnoteV" : "cnote"] = t; if (t) s[v ? "videoOK" : "frameOK"] = false; cNoteOpen = null; save(); render(); },
  cView: el => lbOpen(+el.dataset.i),
  cEdit: () => { const w = W(); w.forceEdit = true; w.final = null; runVideos(); },
  cDl: async e => { const w = W(); if (!w.final) return; const u = await blobURL(w.final); const a = document.createElement("a"); a.href = u; a.download = `${(P.name || "reklam").replace(/[^\p{L}\p{N}_-]+/gu, "-")}_${(P.format || "").replace(":", "x")}.mp4`; a.click(); },
});
/* ---------- Maliyet: projede harcanan Higgsfield kredileri ---------- */
let cCost = { pid: null, jobs: null, at: 0, err: "" };
async function loadCost() { const pid = P.id; cCost = { pid, jobs: cCost.pid === pid ? cCost.jobs : null, at: Date.now(), err: "" };
  try { const { data, error } = await Cloud.sb.from("zm_jobs").select("id,kind,status,credits,message,created_at,updated_at,payload->shots").eq("project_id", pid).order("created_at", { ascending: true }); if (error) throw error; cCost.jobs = data || []; }
  catch (e) { cCost.err = e.message || String(e); cCost.jobs = cCost.jobs || []; }
  if (P?.id === pid && step === "s_cost") render(); }
const fmtKr = n => (Math.round(n * 100) / 100).toLocaleString("tr-TR", { maximumFractionDigits: 2 });
const fmtDt = s => new Date(s).toLocaleString("tr-TR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
VIEWS.s_cost = () => {
  if (cCost.pid !== P.id || Date.now() - cCost.at > 20000) loadCost();
  const head = stepHead("Maliyet", "Bu projede Higgsfield web hesabınızdan harcanan krediler, kalem kalem. Tamamlanan işlerde gerçek harcama, bekleyenlerde tahmin gösterilir.");
  const J = cCost.pid === P.id ? cCost.jobs : null;
  if (!J) return head + `<div class="card">${drawLoader("Harcamalar yükleniyor…")}</div>`;
  if (!J.length) return head + `<div class="card"><p class="muted" style="margin:0">Bu projede henüz Claude'a gönderilmiş bir üretim işi yok. Harcama, taslak kareler istendiğinde başlar.</p></div>`;
  const done = J.filter(j => j.status === "tamam"), open = J.filter(j => j.status === "bekliyor" || j.status === "üretiliyor");
  const num = j => +j.credits || 0, sum = a => a.reduce((t, j) => t + num(j), 0);
  const order = ["frames_draft", "frames_final", "videos_draft", "videos_final"];
  const rows = J.map((j, i) => { const n = Array.isArray(j.shots) ? j.shots.length : null; const st = j.status === "tamam" ? "" : j.status === "iptal" ? `<span class="ctag off">iptal</span>` : `<span class="ctag wait">${j.status === "üretiliyor" ? "üretiliyor" : "bekliyor"}</span>`;
    const kr = j.status === "iptal" ? `<s class="muted">${fmtKr(num(j))}</s>` : j.status === "tamam" ? `<b>${fmtKr(num(j))}</b>` : `<span class="muted">~${fmtKr(num(j))}</span>`;
    return `<tr class="${j.status === "iptal" ? "dim" : ""}"><td class="muted">${i + 1}</td><td class="muted nowrap">${fmtDt(j.created_at)}</td><td><b>${JOB_LABEL[j.kind] || j.kind}</b>${n ? ` <span class="muted">· ${n} sahne</span>` : ""} ${st}<div class="small muted">${esc(j.message || "")}</div></td><td class="num">${kr}</td></tr>`; }).join("");
  const byKind = order.map(k => [k, sum(done.filter(j => j.kind === k)), done.filter(j => j.kind === k).length]).filter(x => x[2]);
  const total = sum(done), pend = sum(open);
  return head + `<div class="costsum"><div class="card ctot"><div class="small muted">Toplam harcanan</div><div class="big">${fmtKr(total)} <small>kredi</small></div>${pend ? `<div class="small muted">+ ~${fmtKr(pend)} kredi bekleyen işlerde</div>` : ""}</div>
    ${byKind.map(([k, t, c]) => `<div class="card cpart"><div class="small muted">${JOB_LABEL[k]}</div><div class="mid">${fmtKr(t)} <small>kredi</small></div><div class="small muted">${c} iş</div></div>`).join("")}</div>
    <div class="card" style="padding:0;overflow:auto"><table class="costtbl"><thead><tr><th>#</th><th>Tarih</th><th>Kalem</th><th class="num">Kredi</th></tr></thead><tbody>${rows}</tbody>
    <tfoot><tr><td></td><td></td><td><b>Toplam</b></td><td class="num"><b>${fmtKr(total)}</b></td></tr></tfoot></table></div>
    ${cCost.err ? `<div class="card errbox small">Liste yenilenemedi: ${esc(cCost.err)}</div>` : ""}
    <p class="small muted">Sahne planlama ve tarif yorumlama Higgsfield kredisi harcamaz. İptal edilen işler toplama dahil değildir.</p>
    <div class="card row gobar"><button class="ghost" data-step="w3">← Video</button><div class="grow"></div><button class="ghost" data-act="cCostRefresh">Yenile</button></div>`; };
ACTS.cCostRefresh = () => { cCost.at = 0; render(); };

// Mobil: üst barın yüksekliğini adım şeridine bildir
(() => { const t = document.querySelector(".top"); if (!t || !window.ResizeObserver) return; new ResizeObserver(() => document.documentElement.style.setProperty("--toph", t.offsetHeight + "px")).observe(t); })();
(() => { const n = document.getElementById("steps"); if (!n) return; new MutationObserver(() => { if (innerWidth > 760) return; const a = n.querySelector("a.on"); if (a) n.scrollLeft = a.offsetLeft - 12; }).observe(n, { childList: true }); })();
// Claude modunda dolar sayacı anlamsız: harcamalar Maliyet sekmesinde kredi olarak
document.head.insertAdjacentHTML("beforeend", "<style>#costBadge{display:none !important}</style>");
