/* ZM Video — "Claude yönetmen" sihirbazı (3 adım: Brief → Storyboard → Video).
   Claude storyboard'u yazar, üretilen kareleri ve videoları görerek kontrol eder, kötü olanları yeniden ürettirir,
   en iyi kesim noktasını seçer; sonra Kampanya şablonuyla montaj yapılır. */
"use strict";

const CLAUDE_MODEL = "claude-sonnet-5-5";
const MAX_FRAME_TRIES = 3, MAX_VIDEO_TRIES = 2;

/* ---------- Claude çağrısı ---------- */
async function claude(content, { system, maxTokens = 3000 } = {}) {
  const r = await fetch(S.proxy + "/claude", { method: "POST", headers: { "x-app-token": S.token, "content-type": "application/json" },
    body: JSON.stringify({ model: CLAUDE_MODEL, max_tokens: maxTokens, system, messages: [{ role: "user", content }] }) });
  const t = await r.text(); let j; try { j = JSON.parse(t); } catch { j = {}; }
  if (!r.ok) { const m = j?.error?.message || j?.error || t; if (/ANTHROPIC_API_KEY/.test(m)) throw new Error("Claude API anahtarı henüz eklenmemiş (Supabase → ANTHROPIC_API_KEY)."); throw new Error("Claude: " + String(m).slice(0, 200)); }
  const u = j.usage || {}; logCost("claude", "Claude yönetmen", (u.input_tokens || 0) * 3e-6 + (u.output_tokens || 0) * 15e-6);
  return (j.content || []).filter(c => c.type === "text").map(c => c.text).join("\n");
}
function parseJSON(t) { const m = t.match(/```(?:json)?\s*([\s\S]*?)```/); const s = m ? m[1] : t.slice(t.indexOf("{"), t.lastIndexOf("}") + 1); return JSON.parse(s); }
async function blobB64(id, max = 768) {
  const im = await loadImg(id); const s = Math.min(1, max / Math.max(im.width, im.height)); const c = document.createElement("canvas");
  c.width = Math.round(im.width * s); c.height = Math.round(im.height * s); c.getContext("2d").drawImage(im, 0, 0, c.width, c.height);
  return c.toDataURL("image/jpeg", 0.85).split(",")[1];
}
const imgPart = data => ({ type: "image", source: { type: "base64", media_type: "image/jpeg", data } });
async function videoFrames(blobId, times, max = 640) {
  const v = document.createElement("video"); v.muted = true; v.playsInline = true; v.src = await blobURL(blobId);
  await new Promise((r, j) => { v.onloadeddata = r; v.onerror = () => j(new Error("Video açılamadı")); setTimeout(() => j(new Error("Video tarayıcıda açılamadı")), 15000); });
  const c = document.createElement("canvas"); const s = Math.min(1, max / Math.max(v.videoWidth, v.videoHeight)); c.width = Math.round(v.videoWidth * s); c.height = Math.round(v.videoHeight * s);
  const out = [];
  for (const t of times) { await new Promise(r => { v.onseeked = r; v.currentTime = Math.min(t, v.duration - 0.05); }); c.getContext("2d").drawImage(v, 0, 0, c.width, c.height); out.push(c.toDataURL("image/jpeg", 0.8).split(",")[1]); }
  return { frames: out, duration: v.duration };
}

/* ---------- yönetmen talimatları (Lumberjack/Instreet çalışmasından çıkan dersler) ---------- */
const DIRECTOR_RULES = `You are the creative director and editor of short AI-generated product video ads. You plan shots, write prompts for an image model (first frame) and a video model (Seedance image-to-video), and you review results critically.
Rules learned from real productions:
- Total length = brief duration minus a 2-second end card. Use 4-5 shots of 2.5-4 s each. Shot 1 is a strong hook.
- Every shot must show the product clearly and large enough; the product's shape, materials, colors, stitching, logo and printed text must stay exactly as in the product photos. Write this explicitly in every prompt.
- Vary camera moves across shots (ground-level low angle, slow push-in, orbit, macro detail, tracking, tilt). One simple, physically plausible motion per shot.
- Never ask for glowing, shining, sparkling or light-emitting details on the product (models turn that into glowing laces/parts). Use natural light only.
- Never add on-screen text, captions, watermarks or extra logos in prompts; claims and logos are added later by the editor.
- Claims (badges shown on screen): only product features the client explicitly states in the brief or that are clearly printed on the product (e.g. 'waterproof'). Never invent performance, health or price claims. Use each claim at most once, on the shot that best shows that feature; leave others empty.
- If people are in the ad, each person keeps the same face, outfit and shoes in every shot; describe them consistently.
- Frame prompts describe a single photoreal still (the opening frame) in the requested aspect ratio. Motion prompts describe what moves during the shot and the camera move; keep them short and concrete.
- Write prompts in English. Write titles and notes for the user in Turkish.`;

/* ---------- durum ---------- */
let wzBusy = false;
function W() { P.wz ||= { stage: "brief", shots: [], log: [] }; return P.wz; }
function wlog(msg) { const w = W(); w.log.unshift({ t: Date.now(), msg }); w.log = w.log.slice(0, 60); save(); const el = document.getElementById("wzlog"); if (el) el.innerHTML = logHTML(); }
const logHTML = () => W().log.slice(0, 8).map(l => `<div>${new Date(l.t).toLocaleTimeString("tr", { hour: "2-digit", minute: "2-digit", second: "2-digit" })} · ${esc(l.msg)}</div>`).join("");
const verifiedClaims = () => [...new Set([...(P.aiClaims || []), ...P.products.flatMap(p => (p.claims || []).map(c => (c.text || "").trim()))].filter(Boolean))];

/* ---------- 1) storyboard planı ---------- */
async function planStoryboard() {
  const w = W(); const prods = P.products.filter(p => p.img);
  if (!prods.length) throw new Error("En az bir ürün fotoğrafı yükleyin.");
  if (!(w.brief || "").trim()) throw new Error("Reklamı birkaç cümleyle tarif edin.");
  const content = [];
  for (const [i, p] of prods.entries()) { content.push({ type: "text", text: `Product ${i}: ${p.name || "product"}` }); for (const b of (p.imgs?.length ? p.imgs : [p.img]).slice(0, 2)) content.push(imgPart(await blobB64(b))); }
  if (P.useModels) for (const [i, m] of P.models.entries()) { const o = outfitFor(m.id); const op = o && byId(P.products, o.productId);
    content.push({ type: "text", text: `Person ${i}: ${m.name || ""} ${m.desc || ""}. Outfit (locked for every shot): ${o?.desc || "as in outfit photo"}${op ? `, wearing product "${op.name}"` : ""}` });
    if (m.sheet || m.photo) content.push(imgPart(await blobB64(m.sheet || m.photo))); if (o?.img) content.push(imgPart(await blobB64(o.img))); }
  if (w.refFrames?.length) { content.push({ type: "text", text: "Reference ad the client likes (sampled frames in order) — borrow its pacing, framing and camera language, never its brands, people or text:" }); w.refFrames.forEach(f => content.push(imgPart(f))); }
  content.push({ type: "text", text: `Brief (Turkish, from the client): ${w.brief}
Brand: ${P.brand || "-"} · Platform/format: ${P.platform ? PLATFORMS[P.platform].name + " " + (P.placement || "") : ""} ${P.format} · Total duration: ${P.duration} s (end card 2 s included)
People in the ad: ${P.useModels && P.models.length ? `yes — use the listed people (by index in "people") in most shots, wearing their locked outfit and the product; mix full-body, mid and product close-up shots` : "no — product only, no people or hands"}
Claims the client already confirmed (use these if relevant): ${JSON.stringify(verifiedClaims())}
Brand name if known: ${P.brand || "unknown — read it from the product photo/logo if visible, else leave empty"}
Return ONLY JSON:
{"brand":"brand name as printed on product or in brief, else empty","product_names":["TR short product name per product, in order"],"claims":["TR badge text, max 3 words each, max 3 items, ONLY features stated in the brief or printed on the product"],"setting":"EN one line","end_text":"TR short slogan for the end card (max 6 words)","shots":[{"title":"TR short title","dur":3.5,"move":"one of ${Object.keys(MOVE_EN).join("|")}","product":0,"people":[],"claim":"","frame_prompt":"EN","motion_prompt":"EN"}]}` });
  wlog("AI yönetmen planı yazıyor…");
  const plan = parseJSON(await claude(content, { system: DIRECTOR_RULES, maxTokens: 4000 }));
  P.setting = plan.setting || P.setting; if (!P.brand && plan.brand) P.brand = plan.brand; (plan.product_names || []).forEach((n, k) => { if (prods[k] && !prods[k].name && n) prods[k].name = n; }); P.aiClaims = (plan.claims || []).map(c => String(c).trim()).filter(Boolean).slice(0, 3); if (!P.endText && plan.end_text) P.endText = plan.end_text;
  const target = P.duration - 2; let sum = plan.shots.reduce((a, s) => a + (+s.dur || 3), 0);
  w.shots = plan.shots.map(s => ({ id: uid(), title: s.title, dur: +((+s.dur || 3) * target / sum).toFixed(1), move: MOVE_EN[s.move] ? s.move : "push",
    productId: (prods[s.product] || prods[0]).id, people: (s.people || []).filter(i => P.models[i]).map(i => P.models[i].id),
    claim: verifiedClaims().includes((s.claim || "").trim()) ? s.claim.trim() : "", framePrompt: s.frame_prompt, motionPrompt: s.motion_prompt, frame: null, status: "bekliyor", tries: 0, note: "" }));
  w.stage = "board"; save(); wlog(`Plan hazır: ${w.shots.length} sahne`);
}

/* ---------- 2) kareler: üret → Claude kontrol → gerekirse yeniden ---------- */
function shotRefs(ws) { const p = byId(P.products, ws.productId); const r = (p?.imgs?.length ? p.imgs : [p?.img]).slice(0, 2);
  for (const mid of ws.people || []) { const m = byId(P.models, mid); const o = outfitFor(mid); if (m?.sheet || m?.photo) r.push(m.sheet || m.photo); if (o?.img) r.push(o.img); } return r.filter(Boolean); }
const fidelity = " Keep the product's shape, materials, colors, stitching, logo and all printed text exactly identical to the reference photos, sharp and legible. Photoreal, natural light. No added text, captions, watermarks or extra logos.";
async function makeFrame(ws, render) {
  const refs = shotRefs(ws); let prompt = ws.framePrompt; let best = null;
  for (let k = ws.tries; k < MAX_FRAME_TRIES; k++) {
    ws.tries = k + 1; ws.status = k ? `kare yeniden üretiliyor (${k + 1}/${MAX_FRAME_TRIES})` : "kare üretiliyor"; save(); render();
    const ppl = (ws.people || []).map(mid => { const m = byId(P.models, mid); const o = outfitFor(mid); return m ? `${m.name || "person"} (${m.desc || "as in reference"}) wearing ${o?.desc || "the outfit in the reference"}` : ""; }).filter(Boolean).join("; ");
    const fid = await genImage(`${ASPECT_EN[P.format]} opening frame of a video ad. ${prompt}${ppl ? ` People: ${ppl}; same face, body and outfit as their reference images.` : ""}${fidelity}`, refs, P.format, `Sahne: ${ws.title} kare`);
    ws.status = "kare kontrol ediliyor"; save(); render();
    const content = [{ type: "text", text: "Product reference photo(s):" }]; for (const b of refs.slice(0, 2)) content.push(imgPart(await blobB64(b)));
    content.push({ type: "text", text: `Generated opening frame for shot "${ws.title}" (intended: ${prompt}):` }, imgPart(await blobB64(fid, 900)));
    content.push({ type: "text", text: `Review it like a strict ad director. Check: product identical to reference (shape, colors, logo, printed text legible and correct), composition fits ${P.format}, product large and clear, photoreal, no added text or artifacts, nothing glowing. Return ONLY JSON {"score":0-10,"ok":true|false,"issues":"TR short","better_prompt":"EN improved frame prompt if not ok"}` });
    let rv; try { rv = parseJSON(await claude(content, { system: DIRECTOR_RULES, maxTokens: 800 })); } catch { rv = { score: 6, ok: true, issues: "" }; }
    if (!best || rv.score > best.score) best = { fid, score: rv.score, issues: rv.issues };
    wlog(`${ws.title}: kare puanı ${rv.score}/10${rv.ok ? "" : " — " + (rv.issues || "")}`);
    if (rv.ok && rv.score >= 7) break;
    if (rv.better_prompt) prompt = rv.better_prompt;
  }
  ws.frame = best.fid; ws.frameScore = best.score; ws.frameIssues = best.score >= 7 ? "" : best.issues; ws.framePrompt = prompt; ws.status = "kare hazır"; save(); render();
}
async function pool(items, n, fn) { const q = [...items]; await Promise.all(Array.from({ length: n }, async () => { while (q.length) { const it = q.shift(); try { await fn(it); } catch (e) { it.status = "hata: " + e.message; it.error = e.message; save(); wzRender(); } } })); }

/* ---------- 3) videolar: üret → Claude kontrol + en iyi kesim → gerekirse yeniden ---------- */
async function makeVideo(ws, rerender) {
  let motion = ws.motionPrompt; const gen = Math.max(5, Math.ceil(ws.dur + 1.5)); let best = null;
  for (let k = ws.vtries || 0; k < MAX_VIDEO_TRIES; k++) {
    ws.vtries = k + 1; ws.status = k ? "video yeniden üretiliyor" : "video üretiliyor"; save(); rerender();
    const startUrl = await uploadBlob(ws.frame); const vm = MODELS.video[P.videoModel] || MODELS.video.seedance_2_5;
    const prompt = `${ASPECT_EN[P.format]} commercial shot. Camera: ${MOVE_EN[ws.move]}. ${motion} Setting: ${P.setting}.${fidelity} Realistic physics, smooth natural motion.`;
    const id = await submit("video", buildVideo(vm, { prompt, startUrl, refUrls: [], videoUrls: [], dur: gen, mode: "final" }), `Sahne: ${ws.title} video`, gen * vm.final);
    const j = await waitResult(id, st => { ws.status = "video: " + st; rerender(); });
    const blob = await fetchToBlob(resultURL(j));
    ws.status = "video kontrol ediliyor"; save(); rerender();
    const times = [0.2, gen * 0.25, gen * 0.5, gen * 0.75, gen - 0.2]; let frames, duration;
    try { ({ frames, duration } = await videoFrames(blob, times)); } catch (e) { wlog(`${ws.title}: video otomatik kontrol edilemedi — lütfen izleyin`); best = { blob, duration: gen, score: 0, start: 0.3, issues: "", unchecked: true }; break; }
    const content = [{ type: "text", text: "Product reference:" }, imgPart(await blobB64(shotRefs(ws)[0]))];
    content.push({ type: "text", text: `Frames of the generated ${duration.toFixed(1)} s clip for shot "${ws.title}", sampled at ${times.map(t => t.toFixed(1)).join(", ")} s. Planned camera: ${MOVE_EN[ws.move]}. The edit uses ${ws.dur} s of it.` });
    frames.forEach(f => content.push(imgPart(f)));
    content.push({ type: "text", text: `Review strictly: product stays identical (logo/text legible, no morphing), motion looks natural, no glowing parts, no warped hands/faces, no added text. Choose the best start second for a ${ws.dur} s cut (0 to ${(duration - ws.dur).toFixed(1)}). Return ONLY JSON {"score":0-10,"ok":true|false,"start":0.0,"issues":"TR short","better_motion":"EN improved motion prompt if not ok"}` });
    let rv; try { rv = parseJSON(await claude(content, { system: DIRECTOR_RULES, maxTokens: 700 })); } catch { rv = { score: 6, ok: true, start: 0.3 }; }
    const start = clamp(+rv.start || 0, 0, Math.max(0, duration - ws.dur - 0.05));
    if (!best || rv.score > best.score) best = { blob, duration, score: rv.score, start, issues: rv.issues };
    wlog(`${ws.title}: video puanı ${rv.score}/10${rv.ok ? "" : " — " + (rv.issues || "")}`);
    if (rv.ok && rv.score >= 7) break;
    if (rv.better_motion) motion = rv.better_motion;
  }
  Object.assign(ws, { video: best.blob, videoLen: best.duration, trimIn: best.start, videoScore: best.score, videoIssues: best.score >= 7 ? "" : best.issues, videoChecked: !best.unchecked, status: "video hazır" }); save(); rerender();
}
/* sihirbaz sahnelerini panelin klasik yapısına aktar (kurgu motoru ve gelişmiş adımlar bunu kullanır) */
function syncShots() {
  P.shots = W().shots.map(ws => { const t = ws.video ? { id: "t_" + ws.id, mode: "final", status: "hazır", blob: ws.video, len: ws.videoLen || 5, t: Date.now() } : null;
    return { id: ws.id, productId: ws.productId, modelIds: ws.people || [], move: ws.move, dur: ws.dur, action: ws.motionPrompt, claim: ws.claim, genDur: 5, trimIn: ws.trimIn || 0,
      startFrame: ws.frame, frameSource: "Claude yönetmen", takes: t ? [t] : [], chosen: t?.id || null, promptEdited: false }; });
  P.boardApproved = true;
}

/* ---------- akışlar ---------- */
async function runBoard() {
  if (wzBusy) return; wzBusy = true; const w = W(); w.running = true; w.phase = "plan"; w.startedAt = Date.now(); save(); let ok = false;
  try { await prepModels(); if (!w.shots.length) await planStoryboard(); w.phase = "frames"; wzRender();
    await pool(w.shots.filter(s => !s.frame), 3, ws => makeFrame(ws, wzRender)); w.stage = "board"; wlog("Storyboard hazır — kontrol edip onaylayın"); ok = true; }
  catch (e) { wlog("Hata: " + e.message); toast(e.message, 8000); } finally { wzBusy = false; w.running = false; w.phase = ""; save(); wzRender(); if (ok) notifyDone("Storyboard hazır", "Kareleri kontrol edip onaylayın."); }
}
async function runVideos() {
  if (wzBusy) return; wzBusy = true; const w = W(); w.running = true; w.phase = "videos"; w.startedAt = Date.now(); w.userOK = false; let ok = false;
  try { w.stage = "video"; save(); step = "w3"; render();
    await pool(w.shots.filter(s => !s.video), 4, ws => makeVideo(ws, wzRender));
    if (w.shots.some(s => !s.video)) throw new Error("Bazı sahnelerin videosu üretilemedi; sahnenin yanındaki 'Tekrar dene' ile yeniden deneyin.");
    syncShots(); wlog("Montaj yapılıyor (Kampanya şablonu)…"); w.status = "montaj"; w.phase = "edit"; wzRender();
    P.editStyle ||= "campaign"; const id = await exportVideo(P.format, 1, m => { w.status = m; const el = document.getElementById("wzstat"); if (el) el.textContent = m; });
    w.final = id; w.status = ""; wlog(w.shots.every(s => s.videoChecked) ? "Reklam hazır ✓" : "Reklam hazır — kontrol edilemeyen sahneler var, lütfen izleyin"); ok = true; }
  catch (e) { wlog("Hata: " + e.message); toast(e.message, 8000); } finally { wzBusy = false; w.running = false; w.phase = ""; save(); wzRender(); if (ok) notifyDone("Reklam videosu hazır", "İzleyip indirebilirsiniz."); }
}
function wzRender() { if (["w1", "w2", "w3"].includes(step)) render(); }


/* ---------- bildirim ---------- */
function notifyDone(title, body) {
  try { const a = new (window.AudioContext || window.webkitAudioContext)(); [0, 0.18].forEach((t, k) => { const o = a.createOscillator(), g = a.createGain(); o.frequency.value = k ? 880 : 660; g.gain.setValueAtTime(0.0001, a.currentTime + t); g.gain.exponentialRampToValueAtTime(0.2, a.currentTime + t + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, a.currentTime + t + 0.16); o.connect(g).connect(a.destination); o.start(a.currentTime + t); o.stop(a.currentTime + t + 0.2); }); } catch { }
  try { if ("Notification" in window && Notification.permission === "granted" && document.hidden) new Notification("ZM Video · " + title, { body, icon: "logo.png" }); } catch { }
  toast(title + " — " + body, 6000);
}
function askNotify() { try { if ("Notification" in window && Notification.permission === "default") Notification.requestPermission(); } catch { } }


/* ---------- hazır manken kütüphanesi ---------- */
let MODEL_LIB = [];
fetch("models/library.json?v=3").then(r => r.ok ? r.json() : []).then(j => { MODEL_LIB = j.filter(x => x.url); if (step === "w1") render(); }).catch(() => {});

/* ---------- tek sayfa stüdyo ---------- */
const est = () => { const w = W(); const n = w.shots.length || 4; const vm = MODELS.video[P.videoModel] || MODELS.video.seedance_2_5; return { video: n * 5 * vm.final, min: Math.max(4, Math.round(n * 1.5 + 2)) }; };
const EX_BRIEFS = [
  ["Kışlık bot", "Karlı çam ormanında, altın saat ışığında. Botun su geçirmez ve sağlam olduğu öne çıksın; sakin ve premium bir hava."],
  ["Spor ayakkabı", "İstanbul sokaklarında akşamüstü, yakın planlarla enerjik ve şehirli bir reklam; genç bir kitleye hitap etsin."],
  ["Kozmetik", "Beyaz mermer zeminde yumuşak sabah ışığı; ürünün dokusu ve ambalajı net görünsün, temiz ve zarif bir his."],
];
const QUICK = [["instagram", "reels", "Instagram Reels"], ["instagram", "post", "Instagram gönderi"], ["instagram", "story", "Story"], ["tiktok", "video", "TikTok"], ["youtube", "shorts", "YouTube Shorts"], ["youtube", "video", "YouTube"], ["linkedin", "post", "LinkedIn"], ["web", "banner", "Web / TV"]];
const scoreTag = s => s.frameScore == null ? (s.frame && /yüklendi|Higgsfield/.test(s.frameSource || "") ? `<span class="tag">Sizin kareniz</span>` : "")
  : s.frameScore >= 7 ? `<span class="tag ok">Onaya hazır</span>` : s.frameScore >= 5 ? `<span class="tag warn">Kontrol edin</span>` : `<span class="tag bad">Sorunlu</span>`;
const fileName = fmt => [P.brand, P.products.find(p => p.img)?.name, fmt.replace(":", "x")].filter(Boolean).join("_").replace(/[^\p{L}\p{N}_-]+/gu, "-").replace(/-+/g, "-") + ".mp4";
function missingList() { const m = []; if (!P.products.some(p => p.img)) m.push("ürün fotoğrafı"); if (!(W().brief || "").trim()) m.push("reklamın tarifi"); return m; }
function checkHTML() { const m = missingList(); return m.length ? `<span style="color:#ffb38a">Eksik: ${m.join(", ")}</span>` : `<span class="okline">✓ Hazır</span>`; }
const openSet = () => (P.ui ||= {}).open ||= {};

/* fotoğrafı olmayan mankenler ve kombinler için görsel hazırla */
async function prepModels() {
  if (!P.useModels) return;
  for (const m of P.models) {
    if (!m.sheet && !m.photo && m.libUrl) { m.sheet = await fetchToBlob(m.libUrl); save(); }
    if (!m.sheet && !m.photo && m.desc) { wlog(`${m.name || "Manken"}: tariften görsel üretiliyor`);
      m.sheet = await genImage(`Full-body fashion photo of ${m.desc}: one person standing, entire body visible head to toe including shoes, neutral light-grey studio background, soft even light, photoreal, vertical. Plain neutral clothing. No text.`, [], "9:16", `${m.name || "manken"} görseli`); save(); }
    const o = outfitFor(m.id);
    if (o && !o.img && (o.desc || o.productId)) { const p = byId(P.products, o.productId); wlog(`${m.name || "Manken"}: kombin görseli üretiliyor`);
      o.img = await genImage(`Full-body fashion photo of the same person as the reference, wearing ${o.desc || "the same outfit as in the reference"}${p ? ` and ${p.name || "the product"} exactly as in the product reference` : ""}. Standing, head to toe visible, neutral studio background, photoreal. No text.`, [m.sheet || m.photo, p?.img], "9:16", `${m.name || "manken"} kombin`); save(); }
  }
}

/* "+ Ekle" panelleri */
function panelLogo() { const st = P.editStyle || "campaign";
  return `<div class="logogrid"><div>
    <div class="row" style="align-items:stretch">
      <div><div class="small muted">Marka logosu</div><label class="logobox">${P.logo ? `<img data-blob="${P.logo}">` : `<span>+ Logo</span>`}<input type="file" hidden accept="image/*" data-file="logo"></label>${P.logo ? `<button class="sm danger" data-act="rmLogo" data-k="logo" style="margin-top:6px">Kaldır</button>` : ""}${P.logoInfo && !P.logoInfo.transparent ? ` <button class="sm" data-act="clearBg" data-k="logo" style="margin-top:6px">Arka planı temizle</button>` : ""}</div>
      <div><div class="small muted">Mağaza logosu (isteğe bağlı)</div><label class="logobox">${P.logo2 ? `<img data-blob="${P.logo2}">` : `<span>+ Logo</span>`}<input type="file" hidden accept="image/*" data-file="logo2"></label>${P.logo2 ? `<button class="sm danger" data-act="rmLogo" data-k="logo2" style="margin-top:6px">Kaldır</button>` : ""}</div></div>
    <label>Kapanış sloganı</label>${inp("endText", P.endText, "Boş bırakırsanız yapay zekâ önerir")}
    <label>Alt bilgi</label>${inp("legal", P.legal, "ör. Yapay zeka ile üretilmiştir.")}
    <label>Kurgu stili</label><div class="choice">${[["campaign", "Kampanya", "Rozetler ve kapanış kartı"], ["simple", "Sade", "Köşede logo, yazı bandı"]].map(([v, t, d]) => `<button data-act="setStyle" data-v="${v}" class="${st === v ? "on" : ""}"><b>${t}</b><small>${d}</small></button>`).join("")}</div>
    ${st === "campaign" ? `<label>Rozet rengi</label><div class="row">${["#1f5a3d", "#0f2f6b", "#8a1c1c", "#111111", "#f44c04"].map(c => `<button data-act="lset" data-k="badgeColor" data-v="${c}" class="swatch ${(P.badgeColor || "#1f5a3d") === c ? "on" : ""}" style="background:${c}"></button>`).join("")}</div>`
      : `<label>Logo nerede?</label><div class="corners">${[["tl", "↖ Sol üst"], ["tr", "Sağ üst ↗"], ["bl", "↙ Sol alt"], ["br", "Sağ alt ↘"]].map(([v, t]) => `<button data-act="lset" data-k="logoPos" data-v="${v}" class="${(P.logoPos || "tr") === v ? "on" : ""}">${t}</button>`).join("")}</div>`}
    <label>Logo büyüklüğü</label><div class="choice">${[[15, "Küçük"], [22, "Orta"], [30, "Büyük"]].map(([v, t]) => `<button data-act="lset" data-k="logoSize" data-v="${v}" class="${(P.logoSize || 22) == v ? "on" : ""}">${t}</button>`).join("")}</div>
  </div><div><div class="frameprev"><canvas id="logoPrev"></canvas></div>
    <div class="choice" style="margin-top:8px"><button data-act="prevScene" class="${prevMode === "scene" ? "on" : ""}">Sahne</button><button data-act="prevEnd" class="${prevMode === "end" ? "on" : ""}">Kapanış</button></div>
    <label class="row" style="margin-top:8px;font-size:14px"><input type="checkbox" id="safeGuide" checked> Telefon arayüzünün kapattığı alanlar</label></div></div>`; }
function panelMusic() { return `<div class="row">${P.music ? `<audio controls data-blob="${P.music}" style="flex:1;min-width:240px"></audio>${fileBtn("music", "Değiştir", "audio/*")}<button class="ghost" data-act="wzNoMusic">Müziği kaldır</button>` : `<span class="muted">Müzik yok — video sessiz çıkar.</span>${fileBtn("music", "Müzik yükle", "audio/*")}`}</div>
  <div class="small muted" style="margin-top:6px">Müzik videonun süresine kırpılır, sonda yavaşça kısılır, ses seviyesi otomatik ayarlanır.</div>`; }
function panelModels() {
  const picked = new Set(P.models.map(m => m.libId).filter(Boolean)); const custom = P.models.map((m, i) => [m, i]).filter(([m]) => !m.libId);
  const libCard = x => `<button class="libcard ${picked.has(x.id) ? "on" : ""}" data-act="libPick" data-id="${x.id}"><img src="${x.url}" loading="lazy"><span>${esc(x.name)}</span>${picked.has(x.id) ? "<i>✓</i>" : ""}</button>`;
  return `<div class="choice"><button data-act="useModels" data-v="false" class="${!P.useModels ? "on" : ""}"><b>Mankensiz</b><small>Sadece ürün çekimleri</small></button><button data-act="useModels" data-v="true" class="${P.useModels ? "on" : ""}"><b>Mankenli</b><small>Ürünü bir kişi kullansın / giysin</small></button></div>
  ${P.useModels ? `<label>Hazır mankenlerden seçin <span class="muted">(birden fazla seçebilirsiniz)</span></label>
    ${MODEL_LIB.length ? `<div class="libgrid">${MODEL_LIB.map(libCard).join("")}</div>` : `<div class="muted small">Hazır mankenler yükleniyor…</div>`}
    <details style="margin-top:12px" ${custom.length ? "open" : ""}><summary>Kendi mankeninizi ekleyin (fotoğraf ya da tarif)</summary><div style="margin-top:10px">
      ${custom.length ? `<div class="grid" style="grid-template-columns:repeat(auto-fill,minmax(280px,1fr))">${custom.map(([m, i]) => `<div class="card" style="margin:0"><div class="row" style="flex-wrap:nowrap"><b>${esc(m.name || "Manken")}</b><div class="grow"></div><button class="sm danger" data-act="delItem" data-list="models" data-i="${i}">Sil</button></div>
        <div class="row" style="align-items:stretch;flex-wrap:nowrap;margin-top:8px"><label class="logobox" style="width:110px;height:160px">${m.sheet || m.photo ? `<img data-blob="${m.sheet || m.photo}">` : `<span class="small">+ Fotoğraf</span>`}<input type="file" hidden accept="image/*" data-file="modelPhoto" data-i="${i}"></label>
        <div style="flex:1">${inp(`models.${i}.name`, m.name, "İsim")}<textarea data-bind="models.${i}.desc" style="min-height:90px;margin-top:6px" placeholder="Fotoğraf yoksa tarif edin: ör. 28 yaşında, kısa koyu saçlı, atletik erkek">${esc(m.desc)}</textarea></div></div></div>`).join("")}</div>` : ""}
      <button class="sm" data-act="addModel" style="margin-top:8px">+ Manken ekle</button></div></details>
    ${P.models.length ? `<label>Ne giysinler? <span class="muted">(boş bırakırsanız fotoğraftaki kıyafetle, ürünle birlikte)</span></label>${P.models.map((m, i) => { const o = outfitFor(m.id) || (P.outfits.push({ id: uid(), modelId: m.id, desc: "", img: null, productId: P.products.find(x => x.img)?.id || "" }), outfitFor(m.id)); const oi = P.outfits.indexOf(o);
      return `<div class="row" style="flex-wrap:nowrap;margin-top:6px"><b style="min-width:90px">${esc(m.name || "Manken " + (i + 1))}</b><input type="text" data-bind="outfits.${oi}.desc" value="${esc(o.desc)}" placeholder="ör. haki parka, koyu kargo pantolon"></div>`; }).join("")}` : ""}` : ""}`; }
function panelRef() { const w = W(); return `<div class="small muted" style="margin-bottom:8px">Beğendiğiniz bir reklamı yükleyin; temposu ve kamera dili örnek alınır (markası ve kişileri değil).</div>${fileBtn("wzRef", w.refFrames?.length ? `Yüklendi (${w.refFrames.length} kare) — değiştir` : "Örnek video yükle", "video/*")}`; }
function panelAdv() { return `<div class="grid" style="grid-template-columns:repeat(auto-fit,minmax(300px,1fr))"><div><label style="margin-top:0">Süre</label><div class="choice">${[10, 15, 20, 30].map(d => `<button data-act="setDur" data-v="${d}" class="${P.duration == d ? "on" : ""}"><b>${d} sn</b></button>`).join("")}</div></div>
  ${["image", "video"].map(k => `<div><label style="margin-top:0">${k === "image" ? "Kare modeli" : "Video modeli"}</label><select data-mpick="${k}">${Object.entries(MODELS[k]).filter(([id]) => modelState[id] !== "off" && id !== "nano_banana_pro").map(([id, m]) => `<option value="${id}" ${P[k + "Model"] === id ? "selected" : ""}>${m.name}</option>`).join("")}</select></div>`).join("")}
  <div><label style="margin-top:0">Proje adı</label>${inp("name", P.name)}</div><div><label style="margin-top:0">Marka adı</label>${inp("brand", P.brand, "Boşsa yapay zekâ üründen okur")}</div></div>`; }
const ADDS = [["logo", "Logo ve kapanış", () => !!(P.logo || P.logo2 || P.endText), panelLogo], ["music", "Müzik", () => !!P.music, panelMusic], ["models", "Manken", () => !!P.useModels, panelModels], ["ref", "Örnek reklam", () => !!W().refFrames?.length, panelRef], ["adv", "Ayarlar", () => false, panelAdv]];

/* bölümler */
function secBrief() { const w = W(); if (!P.products.length) { P.products.push({ id: uid(), name: "", desc: "", img: null, imgs: [], cutout: null, claims: [] }); save(); } const op = openSet();
  const curQ = QUICK.find(([pk, ik]) => P.platform === pk && P.placement === ik);
  return `<section id="sec-w1" class="stsec"><h1>Yeni reklam</h1>
  <div class="card">
    <div class="prodrow">${P.products.map((p, i) => `<div class="prodtile"><label class="logobox drop" data-pdrop="${i}">${p.img ? `<img data-blob="${p.img}">` : `<span><b style="font-size:34px;color:var(--or)">+</b><br>Ürün fotoğrafını<br>bırakın ya da seçin</span>`}<input type="file" hidden multiple accept="image/*" data-file="slotProduct" data-i="${i}"></label>
      <div class="small muted ptitle">${p.img ? `${esc(p.name || "Ürün " + (i + 1))}${(p.imgs?.length || 1) > 1 ? ` · ${p.imgs.length} açı` : ""}` : ""}${P.products.length > 1 ? ` <a class="rm" data-act="wzDelProd" data-i="${i}">kaldır</a>` : ""}</div></div>`).join("")}
      ${P.products.some(p => p.img) ? `<button class="addtile" data-act="wzAddProd">+ Başka ürün</button>` : ""}</div>
    <textarea id="wzBrief" style="min-height:90px;margin-top:14px" placeholder="Reklamı birkaç cümleyle anlatın: nerede geçsin, nasıl bir hava olsun, ürünün hangi özelliği öne çıksın?">${esc(w.brief || "")}</textarea>
    <div class="row small" style="margin-top:6px"><span class="muted">Örnek:</span>${EX_BRIEFS.map(([t], k) => `<button class="sm ghost" data-act="wzEx" data-i="${k}">${t}</button>`).join("")}</div>
    <label>Nerede yayınlanacak?</label><div class="chips">${QUICK.map(([pk, ik, t]) => { const f = PLATFORMS[pk].items.find(x => x[0] === ik)[2]; return `<button class="chip ${curQ && curQ[0] === pk && curQ[1] === ik ? "on" : ""}" data-act="setPlace" data-p="${pk}" data-i="${ik}">${t}<small>${f}</small></button>`; }).join("")}</div>
    <div class="chips adds">${ADDS.map(([k, t, has]) => `<button class="chip add ${op[k] ? "open" : ""} ${has() ? "has" : ""}" data-act="toggleAdd" data-k="${k}">${has() ? "✓" : "+"} ${t}</button>`).join("")}</div>
    ${ADDS.filter(([k]) => op[k]).map(([k, t, , fn]) => `<div class="addpanel"><div class="row"><b>${t}</b><div class="grow"></div><button class="sm ghost" data-act="toggleAdd" data-k="${k}">Kapat</button></div><div style="margin-top:10px">${fn()}</div></div>`).join("")}
    <div class="row gorow"><div id="wzCheck" class="small">${checkHTML()}</div><div class="grow"></div>
      <button id="wzPlanBtn" data-act="wzPlan" class="big" ${missingList().length || wzBusy ? "disabled" : ""}>${w.shots.length ? "Yeniden planla" : "Reklamı oluştur"} →<small>önce storyboard gelir · ~1–2 dk</small></button></div>
  </div></section>`; }

function progressHTML() { const w = W(); if (!w.running && !wzBusy) return ""; const n = w.shots.length, fr = w.shots.filter(s => s.frame).length, vd = w.shots.filter(s => s.video).length;
  const steps = [["plan", "Plan", "~30 sn"], ["frames", `Kareler${n ? ` ${fr}/${n}` : ""}`, "~1–2 dk"], ["videos", `Videolar${n ? ` ${vd}/${n}` : ""}`, "~4–6 dk"], ["edit", "Montaj", "~1–2 dk"]];
  const cur = steps.map(s => s[0]).indexOf(w.phase); const el = Math.round((Date.now() - (w.startedAt || Date.now())) / 1000);
  return `<div class="card progcard"><div class="prog">${steps.map(([k, t, d], i) => `<div class="pst ${i < cur ? "done" : i === cur ? "now" : ""}"><b>${i < cur ? "✓" : i + 1}</b><div>${t}<div class="small muted">${d}</div></div></div>`).join("")}</div>
    <div class="small muted" style="margin-top:10px">${Math.floor(el / 60)} dk ${el % 60} sn · Sekmeyi açık bırakın; bitince sesli ve bildirimle haber verilir.</div></div>`; }
const logDetails = () => `<details class="wzdet"><summary>Ayrıntılar</summary><div class="wzlog" id="wzlog">${logHTML()}</div></details>`;
setInterval(() => { const c = document.querySelector(".progcard"); if (c && P && (wzBusy || W().running)) c.outerHTML = progressHTML(); }, 3000);

let hfWz = null;
function secBoard() { const w = W(); if (!w.shots.length && !(wzBusy && w.phase === "plan") && !w.log[0]?.msg.startsWith("Hata")) return "";
  const head = `<section id="sec-w2" class="stsec"><h2 class="sech">Storyboard</h2>`;
  if (!w.shots.length) return head + progressHTML() + (wzBusy ? "" : `<div class="card"><div style="color:var(--bad);margin-bottom:8px">${esc(w.log[0].msg)}</div><button class="sm" data-act="wzReplan">Tekrar dene</button></div>`) + logDetails() + `</section>`;
  const ready = w.shots.every(s => s.frame) && !wzBusy; const e = est(); const weak = w.shots.filter(s => s.frame && s.frameScore != null && s.frameScore < 7).length; const videoPhase = w.stage === "video" || w.final;
  return head + (w.phase === "frames" || w.phase === "plan" ? progressHTML() : "") + `<p class="sub">Beğenmediğiniz sahneyi yeniden üretin ya da bir cümleyle değiştirin. Rozet yazılarını kartın altından düzeltebilirsiniz.</p>
  <div class="sbgrid">${w.shots.map((s, i) => `<div class="card sbcard ${s.frameScore != null && s.frameScore < 7 ? "weak" : ""}">
    <div class="sbimg" ${hfWz === i ? `data-wzdrop="${i}"` : ""}>${hfWz === i ? `<div class="hfmini">🍌 Higgsfield'da üretilen görseli<br><b>buraya sürükleyin</b><br>veya Cmd+V ile yapıştırın<br><label class="btn sm" style="margin-top:10px">Dosya seç<input type="file" hidden accept="image/*" data-file="wzFrame" data-i="${i}"></label><br><button class="sm ghost" data-act="wzHFclose" style="margin-top:8px">Vazgeç</button></div>`
      : s.frame ? `<img data-blob="${s.frame}">` : `<div class="muted small" style="padding:20px;text-align:center">${esc(s.status)}${wzBusy ? " …" : ""}</div>`}</div>
    ${s.prevFrame && s.frame ? `<div class="row small prevrow"><img data-blob="${s.prevFrame}" class="prevthumb"><span class="muted">Önceki kare</span><div class="grow"></div><button class="sm ghost" data-act="wzUndo" data-i="${i}">Öncekine dön</button></div>` : ""}
    <div class="row" style="flex-wrap:nowrap;margin-top:8px"><b>${i + 1}. ${esc(s.title)}</b><div class="grow"></div><span class="tag">${s.dur} sn</span></div>
    <div class="row" style="gap:4px">${scoreTag(s)}<span class="small muted">${MOVES[s.move] || ""}</span></div>
    ${s.frameIssues ? `<div class="small" style="color:#ffb38a;margin-top:4px">Neden: ${esc(s.frameIssues)}</div>` : ""}${s.error ? `<div class="small" style="color:var(--bad)">${esc(s.error)}</div>` : ""}
    <div class="row small" style="flex-wrap:nowrap;margin-top:8px"><span class="muted" style="white-space:nowrap">Rozet:</span><input type="text" class="badgein" data-bind="wz.shots.${i}.claim" value="${esc(s.claim || "")}" placeholder="yok"></div>
    <div class="row" style="margin-top:6px;flex-wrap:nowrap"><input type="text" placeholder="Değiştir: ör. daha yakın çek" data-wznote="${i}" value="${esc(s.note || "")}"><button class="sm" data-act="wzRevise" data-i="${i}" ${wzBusy ? "disabled" : ""}>Değiştir</button></div>
    <div class="row" style="margin-top:6px"><button class="sm ghost" data-act="wzRegen" data-i="${i}" ${wzBusy ? "disabled" : ""}>↻ Yeniden üret</button><label class="btn sm ghostbtn">Kendi karem<input type="file" hidden accept="image/*" data-file="wzFrame" data-i="${i}"></label></div>
    ${s.frameScore != null && s.frameScore < 7 && hfWz !== i ? `<button class="sm hfbtn" data-act="wzHF" data-i="${i}" ${wzBusy ? "disabled" : ""}>🍌 Higgsfield'da daha net üret<small>Nano Banana Pro · logo ve yazılar daha net</small></button>` : ""}
  </div>`).join("")}</div>
  ${videoPhase ? "" : `<div class="card row gobar"><div>${weak ? `<div style="color:#ffb38a;font-weight:600">${weak} kare zayıf görünüyor — onaylamadan önce bakın.</div>` : `<div class="okline">Kareler onaya hazır</div>`}<div class="small muted">Onaylayınca videolar üretilir, kontrol edilir ve montajlanır.</div></div><div class="grow"></div>
    <button data-act="wzGo" ${ready ? "" : "disabled"} class="big">Onayla ve videoyu üret<small>tahmini $${e.video.toFixed(2)} · ~${e.min} dk</small></button></div>`}
  ${logDetails()}</section>`; }

function secVideo() { const w = W(); const fin = w.final || (P.isDemo ? P.exports?.[0]?.blob : null); if (!fin && !(w.stage === "video" && w.shots.some(s => s.video || /video/.test(s.status || "")))) return "";
  const demo = P.isDemo && !w.final; const unchecked = demo ? [] : w.shots.filter(s => s.video && s.videoChecked === false); const okAll = !unchecked.length || w.userOK; const others = Object.keys(FORMATS).filter(f => f !== P.format);
  return `<section id="sec-w3" class="stsec"><h2 class="sech">Video</h2>${["videos", "edit"].includes(w.phase) ? progressHTML() : ""}
  ${fin && !wzBusy ? `<div class="finalwrap"><video data-blob="${fin}" data-poster="${w.shots[0]?.frame || ""}" controls playsinline class="finalvid"></video>
    <div>${okAll ? `<h2 style="margin-top:0">Reklam hazır ✓</h2><p class="muted">${demo ? "Örnek proje: gerçek girdilerle bu panelde üretildi." : unchecked.length ? "Kontrol edilemeyen sahneleri izleyip onayladınız." : "Kareler ve videolar otomatik kontrol edildi, en iyi kesimler seçildi ve montajlandı."}</p>`
      : `<h2 style="margin-top:0;color:#ffd27a">Reklam hazır — izleyip onaylayın</h2><div class="warnbox">${unchecked.length} sahne otomatik kontrol edilemedi (sarı işaretli). Ürün ve logonun doğru göründüğünü kendiniz kontrol edin.</div><button class="ghost" data-act="wzUserOK">İzledim, onaylıyorum</button>`}
    <div class="card dlcard"><div class="row"><b>${P.format}</b><span class="muted small">ana video</span><div class="grow"></div><button data-act="download" data-b="${fin}" data-n="${esc(fileName(P.format))}">İndir</button></div>
      ${(P.exports || []).filter(x => x.blob !== fin && x.fmt !== P.format).map(x => `<div class="row" style="margin-top:8px"><b>${x.fmt}</b><span class="muted small">${x.W}×${x.H}</span><div class="grow"></div><button class="ghost" data-act="download" data-b="${x.blob}" data-n="${esc(fileName(x.fmt))}">İndir</button></div>`).join("")}
      <label>Başka boyutta çıkar</label><div class="row">${others.map(f => `<button class="sm ghost" data-act="wzFmt" data-f="${f}">${f}</button>`).join("")}</div></div>
    ${demo ? "" : `<button class="ghost sm" data-act="wzBackBoard" style="margin-top:12px">Storyboard'a dön ve sahneleri değiştir</button>`}</div></div>` : ""}
  <details class="wzdet" ${fin ? "" : "open"}><summary>Sahne videoları</summary><div class="sbgrid" style="margin-top:10px">${w.shots.map((s, i) => `<div class="card sbcard ${s.video && s.videoChecked === false && !w.userOK && !demo ? "unchk" : ""}"><div class="sbimg">${s.video ? `<video data-blob="${s.video}" data-poster="${s.frame || ""}" muted loop playsinline controls></video>` : s.frame ? `<img data-blob="${s.frame}">` : ""}</div>
    <div class="row" style="flex-wrap:nowrap;margin-top:8px"><b>${i + 1}. ${esc(s.title)}</b><div class="grow"></div>${s.video ? (s.videoChecked === false && !demo ? `<span class="tag warn">kontrol edilemedi</span>` : `<span class="tag ok">hazır</span>`) : `<span class="tag">${esc(s.status || "bekliyor")}</span>`}</div>
    ${s.videoIssues ? `<div class="small" style="color:#ffb38a">${esc(s.videoIssues)}</div>` : ""}${s.error ? `<div class="small" style="color:var(--bad)">${esc(s.error)} <button class="sm" data-act="wzRetry" data-i="${i}">Tekrar dene</button></div>` : ""}</div>`).join("")}</div></details></section>`; }

VIEWS.w1 = () => secBrief() + secBoard() + secVideo();
VIEWS.w2 = VIEWS.w1; VIEWS.w3 = VIEWS.w1;

/* ---------- eylemler ---------- */
async function regenFrame(i, note) { const w = W(); const s = w.shots[i]; wzBusy = true; s.prevFrame = s.frame || s.prevFrame; s.frame = null; s.tries = 0; s.error = null; s.video = null; s.vtries = 0; w.stage = "board"; w.final = null; render();
  try { if (note) { s.note = note; s.status = "sahne düzenleniyor"; render();
      const out = parseJSON(await claude([{ type: "text", text: `Shot to revise: ${JSON.stringify({ title: s.title, move: s.move, frame_prompt: s.framePrompt, motion_prompt: s.motionPrompt })}\nClient request (Turkish): ${note}\nReturn ONLY JSON {"title":"TR","move":"${Object.keys(MOVE_EN).join("|")}","frame_prompt":"EN","motion_prompt":"EN"}` }], { system: DIRECTOR_RULES, maxTokens: 900 }));
      Object.assign(s, { title: out.title || s.title, move: MOVE_EN[out.move] ? out.move : s.move, framePrompt: out.frame_prompt || s.framePrompt, motionPrompt: out.motion_prompt || s.motionPrompt }); }
    await makeFrame(s, wzRender); s.note = ""; } catch (e) { s.error = e.message; if (!s.frame && s.prevFrame) { s.frame = s.prevFrame; s.prevFrame = null; } toast(e.message, 7000); } finally { wzBusy = false; save(); render(); } }
async function wzSetFrame(i, file) { if (!file || !file.type.startsWith("image/")) { toast("Lütfen bir görsel dosyası seçin."); return; } const w = W(); const s = w.shots[i];
  s.prevFrame = s.frame || s.prevFrame; s.frame = await putBlob(file); s.frameScore = null; s.frameIssues = ""; s.video = null; s.vtries = 0; s.frameSource = hfWz === i ? "Higgsfield · Nano Banana" : "yüklendi"; hfWz = null; w.stage = "board"; w.final = null; save(); render(); toast(`Sahne ${i + 1} karesi değiştirildi`); }
const scrollTo = id => setTimeout(() => document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" }), 80);
Object.assign(ACTS, {
  wzPlan: async () => { const w = W(); w.brief = $("#wzBrief").value; save(); if (missingList().length) return; if (!S.token) return askKey(); askNotify();
    if (w.shots.length && !confirm("Mevcut storyboard ve video silinip yeniden planlansın mı?")) return; w.shots = []; w.final = null; w.stage = "brief"; runBoard(); render(); scrollTo("sec-w2"); },
  wzReplan: () => { W().shots = []; W().final = null; save(); runBoard(); render(); scrollTo("sec-w2"); },
  wzRevise: el => { const i = +el.dataset.i; const note = document.querySelector(`[data-wznote="${i}"]`).value.trim(); if (!note) { toast("Önce ne değişsin yazın, ör. 'daha yakın çek'."); return; } regenFrame(i, note); },
  wzRegen: el => regenFrame(+el.dataset.i, ""),
  wzUndo: el => { const w = W(); const s = w.shots[+el.dataset.i]; [s.frame, s.prevFrame] = [s.prevFrame, s.frame]; s.frameScore = null; s.frameIssues = ""; s.video = null; s.vtries = 0; w.stage = "board"; w.final = null; save(); render(); },
  wzHF: el => { const i = +el.dataset.i; const s = W().shots[i];
    window.open(HF_PAGES[P.hfModel || "pro"][1], "_blank", "noopener");
    navigator.clipboard?.writeText(`${ASPECT_EN[P.format]} opening frame of a video ad. ${s.framePrompt}${fidelity}`).then(() => toast("İstem panoya kopyalandı — Higgsfield'da yapıştırın (Cmd+V)"), () => {});
    (async () => { for (const [k, b] of shotRefs(s).entries()) { const a = document.createElement("a"); a.href = await blobURL(b); a.download = `sahne${i + 1}_ref${k + 1}.jpg`; document.body.appendChild(a); a.click(); a.remove(); await sleep(350); } toast("Referans görseller indirildi — Higgsfield'a ekleyin"); })();
    hfWz = i; render(); },
  wzHFclose: () => { hfWz = null; render(); },
  wzGo: () => { const weak = W().shots.filter(s => s.frameScore != null && s.frameScore < 7).length; if (weak && !confirm(`${weak} kare zayıf görünüyor. Yine de video üretimine geçilsin mi?`)) return; askNotify(); W().shots.forEach(s => { if (!s.video) { s.vtries = 0; s.error = null; s.videoChecked = undefined; } }); runVideos().then(() => scrollTo("sec-w3")); setTimeout(() => scrollTo("sec-w3"), 200); },
  wzRetry: el => { const s = W().shots[+el.dataset.i]; s.error = null; s.vtries = 0; runVideos(); },
  wzFmt: el => busy(el, async () => { await exportVideo(el.dataset.f, 1, m => toast(m, 2500)); toast("Hazır: " + el.dataset.f); render(); }),
  wzUserOK: () => { W().userOK = true; save(); render(); },
  wzBackBoard: () => { scrollTo("sec-w2"); },
  wzAddProd: () => { P.products.push({ id: uid(), name: "", desc: "", img: null, imgs: [], cutout: null, claims: [] }); save(); render(); },
  wzDelProd: el => { const i = +el.dataset.i; const p = P.products[i]; if (p.img && !confirm(`"${p.name || "Ürün " + (i + 1)}" kaldırılsın mı?`)) return; P.products.splice(i, 1); save(); render(); },
  wzEx: el => { const t = $("#wzBrief"); const ex = EX_BRIEFS[+el.dataset.i][1]; if (t.value.trim() && !confirm("Yazdığınız tarif örnekle değiştirilsin mi?")) return; t.value = ex; W().brief = ex; save(); const c = $("#wzCheck"); if (c) c.innerHTML = checkHTML(); $("#wzPlanBtn").disabled = !!missingList().length; t.focus(); },
  wzNoMusic: () => { P.music = null; save(); render(); },
  setPlace: el => { const it = PLATFORMS[el.dataset.p].items.find(x => x[0] === el.dataset.i); P.platform = el.dataset.p; P.placement = it[0]; P.format = it[2]; P.duration = it[3]; save(); render(); },
  setDur: el => { P.duration = +el.dataset.v; save(); render(); },
  toggleAdd: el => { const o = openSet(); o[el.dataset.k] = !o[el.dataset.k]; save(); render(); },
  libPick: async el => { const x = MODEL_LIB.find(m => m.id === el.dataset.id); const i = P.models.findIndex(m => m.libId === x.id);
    if (i >= 0) { const m = P.models[i]; P.models.splice(i, 1); P.outfits = P.outfits.filter(o => o.modelId !== m.id); save(); render(); return; }
    const m = { id: uid(), libId: x.id, name: x.name, desc: x.desc, photo: null, sheet: null, libUrl: x.url }; P.models.push(m); P.useModels = true; save(); render();
    try { m.sheet = await fetchToBlob(x.url); save(); } catch { } },
  fromDemo: async el => { const src = projects.find(p => p.id === el.dataset.id); const c = structuredClone(src); Object.assign(c, { id: "p_" + uid(), name: "Yeni reklam", isDemo: false, demoVersion: undefined, created: Date.now(), updated: Date.now(), shots: [], exports: [], costs: [], boardApproved: false,
      wz: { stage: "brief", brief: src.wz?.brief || "", shots: [], log: [] } }); await DB.put("projects", c.id, c); projects.unshift(c); P = c; localStorage.setItem("zm-last", c.id); step = "w1"; render(); toast("Örnekten yeni proje oluşturuldu — ürünü ve tarifi kendi reklamınıza göre değiştirin."); },
});
Object.assign(FILES, {
  wzRef: async f => { const id = await putBlob(f); const v = document.createElement("video"); v.muted = true; v.src = await blobURL(id); await new Promise(r => v.onloadedmetadata = r);
    const n = 8; const times = Array.from({ length: n }, (_, k) => (k + 0.5) * v.duration / n); W().refFrames = (await videoFrames(id, times, 512)).frames; },
  wzFrame: async (f, el) => { await wzSetFrame(+el.dataset.i, f); },
});
afterRender.w1 = () => { if (document.getElementById("logoPrev")) drawLogoPrev(); };
document.addEventListener("change", e => { const t = e.target;
  if (t.id === "wzBrief") { W().brief = t.value; save(); }
  if (t.dataset.wznote !== undefined) { W().shots[+t.dataset.wznote].note = t.value; } });
document.addEventListener("input", e => { const t = e.target; if (t.id === "wzBrief") { W().brief = t.value; const c = $("#wzCheck"); if (c) c.innerHTML = checkHTML(); const b = $("#wzPlanBtn"); if (b) b.disabled = !!missingList().length || wzBusy; } });
document.addEventListener("dragover", e => { const z = e.target.closest?.("[data-wzdrop],[data-pdrop]"); if (z) { e.preventDefault(); z.classList.add("over"); } });
document.addEventListener("dragleave", e => { const z = e.target.closest?.("[data-wzdrop],[data-pdrop]"); if (z) z.classList.remove("over"); });
document.addEventListener("drop", async e => { const z = e.target.closest?.("[data-wzdrop],[data-pdrop]"); if (!z) return; e.preventDefault();
  if (z.dataset.wzdrop !== undefined) return wzSetFrame(+z.dataset.wzdrop, e.dataTransfer.files[0]);
  const el = { dataset: { i: z.dataset.pdrop } }; for (const f of [...e.dataTransfer.files].filter(f => f.type.startsWith("image/"))) await FILES.slotProduct(f, el); save(); render(); });
document.addEventListener("paste", e => { if (hfWz === null || step !== "w1") return; const it = [...(e.clipboardData?.items || [])].find(x => x.type.startsWith("image/")); if (!it) return; e.preventDefault(); wzSetFrame(hfWz, it.getAsFile()); });
document.addEventListener("error", e => { const v = e.target; if (v.tagName !== "VIDEO" || v.dataset.errShown) return; v.dataset.errShown = 1;
  const n = document.createElement("div"); n.className = "small muted"; n.style.cssText = "padding:6px 2px"; n.textContent = "Önizleme bu tarayıcıda açılamadı — indirip izleyin."; v.after(n); }, true);

/* demo doldurma, yarım kalan "üretiliyor" işaretlerini temizleme */
(function patchDemo() {
  const fill = () => { for (const p of projects) { let ch = false;
      if (p.wz?.running) { p.wz.running = false; p.wz.phase = ""; ch = true; }
      if (p.isDemo && !p.wz?.shots?.length && p.shots?.length) { ch = true;
        p.wz = { stage: "video", brief: "Lumberjack Flake Hi kış botu için Instagram Reels reklamı. Karlı çam ormanı, altın saat ışığı. Su geçirmezlik ve soft shell kumaş öne çıksın; premium ve sakin bir hava.", log: [],
          shots: p.shots.map((s, i) => ({ id: s.id, title: ["Karlı kütükte bot", "Etrafında dönüş", "Bağcık ve logo detayı", "Kara basış"][i] || `Sahne ${i + 1}`, dur: s.dur, move: s.move, productId: s.productId, people: [], claim: s.claim,
            framePrompt: s.action, motionPrompt: s.action, frame: s.startFrame, video: s.takes?.[0]?.blob, videoLen: s.takes?.[0]?.len, trimIn: s.trimIn, videoChecked: true, status: "video hazır" })) }; }
      if (ch) DB.put("projects", p.id, p); } };
  const iv = setInterval(() => { if (typeof projects !== "undefined" && projects.length) { fill(); clearInterval(iv); render(); } }, 400);
})();
/* eski adım adları tek sayfaya yönlenir; menüdeki adımlar sayfadaki bölüme kaydırır */
const _render = render; render = function () { let target = null; if (step === "w2" || step === "w3") { target = "sec-" + step; step = "w1"; } _render(); if (target) scrollTo(target); };
localStorage.setItem("zm-tour", "1"); document.querySelectorAll(".tourtip").forEach(x => x.remove());

DEMO_HELP.w1 = ["Örnek proje", "Gerçek girdilerle bu panelde üretilmiş bir reklam. Yukarıda ürün fotoğrafı, tarif ve platform; altında storyboard ve video. Kendi reklamınız için \"Bu örnekten kendi projemi başlat\"a basın."];
delete DEMO_HELP.w2; delete DEMO_HELP.w3;
