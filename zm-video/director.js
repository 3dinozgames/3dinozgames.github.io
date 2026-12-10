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
- Claims: only use claims from the verified list, each at most once, on the shot that best shows that feature; leave others empty.
- If people are in the ad, each person keeps the same face, outfit and shoes in every shot; describe them consistently.
- Frame prompts describe a single photoreal still (the opening frame) in the requested aspect ratio. Motion prompts describe what moves during the shot and the camera move; keep them short and concrete.
- Write prompts in English. Write titles and notes for the user in Turkish.`;

/* ---------- durum ---------- */
let wzBusy = false;
function W() { P.wz ||= { stage: "brief", shots: [], log: [] }; return P.wz; }
function wlog(msg) { const w = W(); w.log.unshift({ t: Date.now(), msg }); w.log = w.log.slice(0, 60); save(); const el = document.getElementById("wzlog"); if (el) el.innerHTML = logHTML(); }
const logHTML = () => W().log.slice(0, 8).map(l => `<div>${new Date(l.t).toLocaleTimeString("tr", { hour: "2-digit", minute: "2-digit", second: "2-digit" })} · ${esc(l.msg)}</div>`).join("");
const verifiedClaims = () => P.products.flatMap(p => (p.claims || []).filter(c => c.verified && c.text.trim()).map(c => c.text.trim()));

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
Verified claims you may use: ${JSON.stringify(verifiedClaims())}
Return ONLY JSON:
{"setting":"EN one line","end_text":"TR short slogan for the end card (max 6 words)","shots":[{"title":"TR short title","dur":3.5,"move":"one of ${Object.keys(MOVE_EN).join("|")}","product":0,"people":[],"claim":"","frame_prompt":"EN","motion_prompt":"EN"}]}` });
  wlog("AI yönetmen planı yazıyor…");
  const plan = parseJSON(await claude(content, { system: DIRECTOR_RULES, maxTokens: 4000 }));
  P.setting = plan.setting || P.setting; if (!P.endText && plan.end_text) P.endText = plan.end_text;
  const target = P.duration - 2; let sum = plan.shots.reduce((a, s) => a + (+s.dur || 3), 0);
  w.shots = plan.shots.map(s => ({ id: uid(), title: s.title, dur: +((+s.dur || 3) * target / sum).toFixed(1), move: MOVE_EN[s.move] ? s.move : "push",
    productId: (prods[s.product] || prods[0]).id, people: (s.people || []).filter(i => P.models[i]).map(i => P.models[i].id),
    claim: verifiedClaims().includes(s.claim) ? s.claim : "", framePrompt: s.frame_prompt, motionPrompt: s.motion_prompt, frame: null, status: "bekliyor", tries: 0, note: "" }));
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

/* ---------- görünümler ---------- */
const est = () => { const w = W(); const n = w.shots.length || 4; const vm = MODELS.video[P.videoModel] || MODELS.video.seedance_2_5; return { video: n * 5 * vm.final, worst: n * 5 * vm.final * MAX_VIDEO_TRIES, min: Math.max(4, Math.round(n * 1.5 + 2)) }; };
const EX_BRIEFS = [
  ["Kışlık bot", "15 saniyelik Reels. Karlı çam ormanı, altın saat ışığı. Botun su geçirmezliği ve sağlamlığı öne çıksın; sakin, premium bir hava."],
  ["Spor ayakkabı", "İstanbul sokaklarında, akşamüstü. Ayakkabı yakın planlarla, enerjik ve şehirli; genç bir kitleye hitap etsin."],
  ["Kozmetik", "Beyaz mermer zemin, yumuşak sabah ışığı. Ürünün dokusu ve ambalajı net görünsün; temiz, zarif ve sakin bir his."],
];
const scoreTag = s => s.frameScore == null ? (s.frame && /yüklendi|Higgsfield/.test(s.frameSource || "") ? `<span class="tag">Sizin kareniz</span>` : "")
  : s.frameScore >= 7 ? `<span class="tag ok">Onaya hazır</span>` : s.frameScore >= 5 ? `<span class="tag warn">Kontrol edin</span>` : `<span class="tag bad">Sorunlu</span>`;
const fileName = (fmt) => [P.brand, P.products.find(p => p.img)?.name, fmt.replace(":", "x")].filter(Boolean).join("_").replace(/[^\p{L}\p{N}_-]+/gu, "-").replace(/-+/g, "-") + ".mp4";

function modelsInner() {
  if (!P.models.length) { P.models.push({ id: uid(), name: "", desc: "", photo: null, sheet: null }); save(); }
  const prodOpts = p => `<option value="">— ürün seç —</option>` + P.products.filter(x => x.img).map(x => `<option value="${x.id}" ${p === x.id ? "selected" : ""}>${esc(x.name || "ürün")}</option>`).join("");
  for (const m of P.models) if (!outfitFor(m.id)) P.outfits.push({ id: uid(), modelId: m.id, desc: "", img: null, productId: P.products.find(x => x.img)?.id || "" });
  return `<p class="muted small">Her manken için fotoğraf yükleyin ya da tarif edin. Fotoğraf yoksa tariften baştan ayağa bir manken ve kombin görseli üretilir; manken her sahnede aynı yüz ve kıyafetle kalır.</p>
    <div class="grid" style="grid-template-columns:repeat(auto-fill,minmax(300px,1fr))">${P.models.map((m, i) => { const o = outfitFor(m.id); const oi = P.outfits.indexOf(o);
      return `<div class="card" style="margin:0"><div class="row" style="flex-wrap:nowrap"><b>Manken ${i + 1}</b><div class="grow"></div><button class="sm danger" data-act="delItem" data-list="models" data-i="${i}">Sil</button></div>
      <div class="row" style="align-items:stretch;flex-wrap:nowrap;margin-top:8px">
        <label class="logobox" style="width:120px;height:170px">${m.sheet || m.photo ? `<img data-blob="${m.sheet || m.photo}">` : `<span class="small">+ Manken<br>fotoğrafı</span>`}<input type="file" hidden accept="image/*" data-file="modelPhoto" data-i="${i}"></label>
        <label class="logobox" style="width:120px;height:170px">${o?.img ? `<img data-blob="${o.img}">` : `<span class="small">+ Kombin<br>fotoğrafı</span>`}<input type="file" hidden accept="image/*" data-file="outfitPhoto" data-id="${m.id}"></label></div>
      <label>Manken (isim ve tarif)</label>${inp(`models.${i}.name`, m.name, "İsim, ör. Kerem")}
      <textarea data-bind="models.${i}.desc" style="min-height:60px;margin-top:6px" placeholder="ör. 28 yaşında, kısa koyu saçlı, hafif sakallı, atletik erkek">${esc(m.desc)}</textarea>
      <label>Kıyafeti</label>${o ? `<textarea data-bind="outfits.${oi}.desc" style="min-height:50px" placeholder="ör. haki parka, koyu gri kargo pantolon, bere">${esc(o.desc)}</textarea>
        <label>Ayağında / üzerinde hangi ürün?</label><select data-bind="outfits.${oi}.productId">${prodOpts(o.productId)}</select>` : ""}</div>`; }).join("")}</div>
    <button class="sm" data-act="addModel" style="margin-top:10px">+ Manken ekle</button>`;
}
/* fotoğrafı olmayan mankenler ve kombinler için görsel hazırla */
async function prepModels() {
  if (!P.useModels) return;
  for (const m of P.models) {
    if (!m.sheet && !m.photo && m.desc) { wlog(`${m.name || "Manken"}: tariften görsel üretiliyor`);
      m.sheet = await genImage(`Full-body fashion photo of ${m.desc}: one person standing, entire body visible head to toe including shoes, neutral light-grey studio background, soft even light, photoreal, vertical. Plain neutral clothing. No text.`, [], "9:16", `${m.name || "manken"} görseli`); save(); }
    const o = outfitFor(m.id);
    if (o && !o.img && (o.desc || o.productId)) { const p = byId(P.products, o.productId); wlog(`${m.name || "Manken"}: kombin görseli üretiliyor`);
      o.img = await genImage(`Full-body fashion photo of the same person as the reference, wearing ${o.desc || "a casual outfit"}${p ? ` and ${p.name} exactly as in the product reference` : ""}. Standing, head to toe visible, neutral studio background, photoreal. No text.`, [m.sheet || m.photo, p?.img], "9:16", `${m.name || "manken"} kombin`); save(); }
  }
}
function missingList() { const m = []; if (!P.products.some(p => p.img)) m.push("ürün fotoğrafı"); if (!(W().brief || "").trim()) m.push("reklamın tarifi (2. bölüm)"); return m; }
function checkHTML() { const m = missingList(); return m.length ? `<span style="color:#ffb38a">Eksik: ${m.join(", ")}</span>` : `<span class="okline">✓ Hazır</span>`; }
const optCard = (no, title, hint, open, body) => `<details class="card optcard" ${open ? "open" : ""}><summary><h2 class="ct"><span class="no">${no}</span>${title}<span class="muted" style="font-weight:400;font-size:14px">${hint}</span></h2></summary><div style="margin-top:10px">${body}</div></details>`;

VIEWS.w1 = () => { const w = W(); if (!P.products.length) { P.products.push({ id: uid(), name: "", desc: "", img: null, imgs: [], cutout: null, claims: [{ text: "", verified: false }] }); save(); }
  const logoOpen = !!(P.logo || P.logo2 || P.endText || P.legal); const st = P.editStyle || "campaign";
  return `<h1>1 · Brief</h1><p class="sub">Ürünü ve istediğiniz reklamı anlatın; yalnızca ilk iki bölüm zorunlu. Gerisini yapay zekâ yönetmen planlar, üretir ve kontrol eder.</p>
  <div class="card"><h2 class="ct"><span class="no">1</span>Ürün</h2>
    <p class="muted small" style="margin-top:0">Kutuya tıklayıp ürün fotoğrafını yükleyin. Aynı ürünün birkaç açısını aynı kutuya ekleyebilirsiniz; farklı bir ürün için "+ Ürün ekle".</p>
    <div class="grid">${P.products.map((p, i) => { const n = (p.imgs?.length || (p.img ? 1 : 0)); return `<div class="prodbox">
      <label class="logobox" style="width:100%;height:180px">${p.img ? `<img data-blob="${p.img}">` : `<span><b style="font-size:30px;color:var(--or)">+</b><br>Ürün fotoğrafı</span>`}<input type="file" hidden multiple accept="image/*" data-file="slotProduct" data-i="${i}"></label>
      <div class="row small muted" style="margin-top:4px">${n > 1 ? `${n} açı yüklendi` : n ? "1 fotoğraf · başka açı eklemek için kutuya tıklayın" : ""}<div class="grow"></div>${P.products.length > 1 ? `<button class="sm danger" data-act="wzDelProd" data-i="${i}">Kaldır</button>` : ""}</div>
      ${inp(`products.${i}.name`, p.name, "Ürün adı, ör. Flake Hi bot")}
      <div class="claimbox"><b class="small">Videoda rozet olarak çıkacak iddialar</b> <span class="small muted">(isteğe bağlı)</span>
        <div class="small muted">Yalnızca kanıtlayabildiğiniz özellikleri yazın ve kutucuğu işaretleyin; işaretsiz iddialar videoya konmaz.</div>
        ${(p.claims?.length ? p.claims : (p.claims = [{ text: "", verified: false }])).map((c, j) => `<div class="claimrow"><input type="text" data-bind="products.${i}.claims.${j}.text" value="${esc(c.text)}" placeholder="${["ör. Su geçirmez", "ör. %100 pamuk", "ör. 2 yıl garanti"][j % 3]}"><label class="row small" style="margin:4px 0 0;color:var(--tx)"><input type="checkbox" data-check="products.${i}.claims.${j}.verified" ${c.verified ? "checked" : ""}> Kanıtlayabilirim</label></div>`).join("")}
        <button class="sm ghost" data-act="addClaim" data-i="${i}" style="margin-top:6px">+ iddia ekle</button></div></div>`; }).join("")}</div>
    <button class="ghost" data-act="wzAddProd" style="margin-top:12px">+ Ürün ekle</button></div>
  <div class="card"><h2 class="ct"><span class="no">2</span>Reklamı anlatın</h2>
    <textarea id="wzBrief" style="min-height:110px" placeholder="Nerede geçsin, nasıl bir hava olsun, ürünün hangi özelliği öne çıksın? Birkaç cümle yeterli.">${esc(w.brief || "")}</textarea>
    <div class="row small" style="margin-top:6px"><span class="muted">Örnek:</span>${EX_BRIEFS.map(([t], k) => `<button class="sm ghost" data-act="wzEx" data-i="${k}">${t}</button>`).join("")}</div>
    <div class="grid" style="margin-top:6px">
      <div><label>Proje adı</label>${inp("name", P.name)}</div>
      <div><label>Marka</label>${inp("brand", P.brand, "ör. Lumberjack")}</div>
      <div><label>Nerede yayınlanacak?</label><select data-wzplace>${Object.entries(PLATFORMS).flatMap(([k, pl]) => pl.items.map(([ik, t, f]) => `<option value="${k}|${ik}" ${P.platform === k && P.placement === ik ? "selected" : ""}>${pl.name} · ${t} (${f})</option>`)).join("")}</select></div>
      <div><label>Süre (saniye)</label>${inp("duration", P.duration, "", "number")}</div>
    </div></div>
  <h2 class="optsec">İsteğe bağlı</h2>
  ${optCard(3, "Manken", P.useModels ? " · mankenli" : " · mankensiz (yalnızca ürün)", P.useModels, `<div class="choice"><button data-act="useModels" data-v="false" class="${!P.useModels ? "on" : ""}"><b>Mankensiz</b><small>Sadece ürün çekimleri</small></button><button data-act="useModels" data-v="true" class="${P.useModels ? "on" : ""}"><b>Mankenli</b><small>Ürünü bir kişi kullansın / giysin</small></button></div>${P.useModels ? `<div style="margin-top:14px">${modelsInner()}</div>` : ""}`)}
  ${optCard(4, "Marka ve kapanış", logoOpen ? " · eklendi" : " · logo, slogan, alt bilgi", logoOpen, `<div class="logogrid"><div>
      <div class="row" style="align-items:stretch">
        <div><div class="small muted">Marka logosu</div><label class="logobox">${P.logo ? `<img data-blob="${P.logo}">` : `<span>+ Logo</span>`}<input type="file" hidden accept="image/*" data-file="logo"></label>${P.logo ? `<button class="sm danger" data-act="rmLogo" data-k="logo" style="margin-top:6px">Kaldır</button>` : ""}${P.logoInfo && !P.logoInfo.transparent ? `<button class="sm" data-act="clearBg" data-k="logo" style="margin-top:6px">Arka planı temizle</button>` : ""}</div>
        <div><div class="small muted">Mağaza logosu <span class="muted">(köşede ve kapanışta)</span></div><label class="logobox">${P.logo2 ? `<img data-blob="${P.logo2}">` : `<span>+ Logo</span>`}<input type="file" hidden accept="image/*" data-file="logo2"></label>${P.logo2 ? `<button class="sm danger" data-act="rmLogo" data-k="logo2" style="margin-top:6px">Kaldır</button>` : ""}</div></div>
      <label>Kapanış sloganı</label>${inp("endText", P.endText, "Boş bırakırsanız yapay zekâ önerir")}
      <label>Alt bilgi</label>${inp("legal", P.legal, "ör. Yapay zeka ile üretilmiştir.")}
      <label>Kurgu stili</label><div class="choice">${[["campaign", "Kampanya", "Köşede mağaza logosu, rozet iddialar, kapanış kartı"], ["simple", "Sade", "Tek logo köşede, iddialar yazı bandı"]].map(([v, t, d]) => `<button data-act="setStyle" data-v="${v}" class="${st === v ? "on" : ""}"><b>${t}</b><small>${d}</small></button>`).join("")}</div>
      ${st === "campaign" ? `<label>Rozet rengi</label><div class="row">${["#1f5a3d", "#0f2f6b", "#8a1c1c", "#111111", "#f44c04"].map(c => `<button data-act="lset" data-k="badgeColor" data-v="${c}" class="swatch ${(P.badgeColor || "#1f5a3d") === c ? "on" : ""}" style="background:${c}"></button>`).join("")}</div>` : ""}
      ${st === "simple" ? `<label>Logo nerede dursun?</label><div class="corners">${[["tl", "↖ Sol üst"], ["tr", "Sağ üst ↗"], ["bl", "↙ Sol alt"], ["br", "Sağ alt ↘"]].map(([v, t]) => `<button data-act="lset" data-k="logoPos" data-v="${v}" class="${(P.logoPos || "tr") === v ? "on" : ""}">${t}</button>`).join("")}</div>` : ""}
      <label>Logo büyüklüğü</label><div class="choice">${[[15, "Küçük"], [22, "Orta"], [30, "Büyük"]].map(([v, t]) => `<button data-act="lset" data-k="logoSize" data-v="${v}" class="${(P.logoSize || 22) == v ? "on" : ""}">${t}</button>`).join("")}</div>
    </div>
    <div><label style="margin-top:0">Önizleme</label><div class="frameprev"><canvas id="logoPrev"></canvas></div>
      <div class="choice" style="margin-top:8px"><button data-act="prevScene" class="${prevMode === "scene" ? "on" : ""}">Sahne</button><button data-act="prevEnd" class="${prevMode === "end" ? "on" : ""}">Kapanış</button></div>
      <label class="row" style="margin-top:8px;font-size:14px"><input type="checkbox" id="safeGuide" checked> Telefon arayüzünün kapattığı alanları göster</label></div></div>`)}
  <div class="card"><h2 class="ct"><span class="no">5</span>Müzik<span class="muted" style="font-weight:400;font-size:14px"> · isteğe bağlı</span></h2>
    <div class="row">${P.music ? `<audio controls data-blob="${P.music}" style="flex:1;min-width:240px"></audio>${fileBtn("music", "Değiştir", "audio/*")}<button class="ghost" data-act="wzNoMusic">Müziksiz yap</button>` : `<span class="muted">Müzik yok — video sessiz çıkar.</span>${fileBtn("music", "+ Müzik yükle", "audio/*")}`}</div>
    <div class="small muted" style="margin-top:6px">Müzik videonun süresine kırpılır, sonunda yavaşça kısılır ve ses seviyesi otomatik ayarlanır.</div></div>
  ${optCard(6, "Örnek reklam", w.refFrames?.length ? ` · yüklendi (${w.refFrames.length} kare)` : " · beğendiğiniz bir reklamın temposu", !!w.refFrames?.length, `<div class="small muted" style="margin-bottom:8px">Yükleyin; yapay zekâ yönetmen temposunu ve kamera dilini örnek alır (markasını ve kişilerini değil).</div>${fileBtn("wzRef", w.refFrames?.length ? "Örneği değiştir" : "Örnek video yükle", "video/*")}`)}
  ${optCard(7, "Yapay zekâ modelleri", " · otomatik seçili, değiştirmeniz gerekmez", false, `<div class="grid" style="grid-template-columns:repeat(auto-fit,minmax(340px,1fr))">${["image", "video"].map(k => `<div><label style="margin-top:0">${k === "image" ? "Kareler için" : "Videolar için"}</label><select data-mpick="${k}">${Object.entries(MODELS[k]).filter(([id]) => modelState[id] !== "off" && id !== "nano_banana_pro").map(([id, m]) => `<option value="${id}" ${P[k + "Model"] === id ? "selected" : ""}>${m.name} — ${m.note}</option>`).join("")}</select></div>`).join("")}</div>`)}
  <div class="card row gobar"><div><div id="wzCheck">${checkHTML()}</div><div class="small muted">Sonraki adımda ${Math.max(1, P.duration - 2)} saniyelik plan yazılır ve her sahnenin karesi üretilip kontrol edilir (~1–2 dk, kare başı birkaç sent).</div></div><div class="grow"></div>
    <button id="wzPlanBtn" data-act="wzPlan" ${missingList().length ? "disabled" : ""} class="big">Storyboard'u hazırla →</button></div>`; };

/* ilerleme çubuğu */
function progressHTML() { const w = W(); if (!w.running && !wzBusy) return ""; const n = w.shots.length, fr = w.shots.filter(s => s.frame).length, vd = w.shots.filter(s => s.video).length;
  const steps = [["plan", "Plan yazılıyor", "~30 sn"], ["frames", `Kareler çiziliyor ve kontrol ediliyor${n ? ` (${fr}/${n})` : ""}`, "~1–2 dk"], ["videos", `Videolar üretiliyor${n ? ` (${vd}/${n})` : ""}`, "~4–6 dk"], ["edit", "Montaj", "~1–2 dk"]];
  const order = steps.map(s => s[0]); const cur = order.indexOf(w.phase);
  const el = Math.round((Date.now() - (w.startedAt || Date.now())) / 1000);
  return `<div class="card progcard"><div class="prog">${steps.map(([k, t, d], i) => `<div class="pst ${i < cur ? "done" : i === cur ? "now" : ""}"><b>${i < cur ? "✓" : i + 1}</b><div>${t}<div class="small muted">${d}</div></div></div>`).join("")}</div>
    <div class="small muted" style="margin-top:10px">Geçen süre: ${Math.floor(el / 60)} dk ${el % 60} sn · Bu sekmeyi açık bırakın; başka sekmede çalışabilirsiniz, bitince sesli ve bildirimle haber verilir.</div></div>`; }
const logDetails = () => `<details class="wzdet"><summary>Ayrıntılar</summary><div class="wzlog" id="wzlog">${logHTML()}</div></details>`;
setInterval(() => { const c = document.querySelector(".progcard"); if (c && (wzBusy || W().running)) c.outerHTML = progressHTML(); }, 3000);

let hfWz = null;
VIEWS.w2 = () => { const w = W();
  if (!w.shots.length) return `<h1>2 · Storyboard</h1>${progressHTML()}<div class="card">${wzBusy ? `Plan yazılıyor…` : (w.log[0]?.msg.startsWith("Hata") ? `<div style="color:var(--bad);margin-bottom:8px">${esc(w.log[0].msg)}</div><button class="sm" data-act="wzReplan">Tekrar dene</button> <button class="sm ghost" data-step="w1">Brief'e dön</button>` : `Önce Brief adımını doldurup "Storyboard'u hazırla"ya basın. <button class="sm" data-step="w1">Brief'e git</button>`)}</div>${logDetails()}`;
  const ready = w.shots.every(s => s.frame) && !wzBusy; const e = est(); const weak = w.shots.filter(s => s.frame && s.frameScore != null && s.frameScore < 7).length;
  return `<h1>2 · Storyboard</h1><p class="sub">Videonun planı ve her sahnenin açılış karesi. Beğenmediğiniz sahneyi yeniden üretin ya da bir cümleyle değiştirin; her şey tamamsa onaylayın.</p>
  ${progressHTML()}
  <div class="sbgrid">${w.shots.map((s, i) => `<div class="card sbcard ${s.frameScore != null && s.frameScore < 7 ? "weak" : ""}">
    <div class="sbimg" ${hfWz === i ? `data-wzdrop="${i}"` : ""}>${hfWz === i ? `<div class="hfmini">🍌 Higgsfield'da üretilen görseli<br><b>buraya sürükleyin</b><br>veya Cmd+V ile yapıştırın<br><label class="btn sm" style="margin-top:10px">Dosya seç<input type="file" hidden accept="image/*" data-file="wzFrame" data-i="${i}"></label><br><button class="sm ghost" data-act="wzHFclose" style="margin-top:8px">Vazgeç</button></div>`
      : s.frame ? `<img data-blob="${s.frame}">` : `<div class="muted small" style="padding:20px;text-align:center">${esc(s.status)}${wzBusy ? " …" : ""}</div>`}</div>
    ${s.prevFrame && s.frame ? `<div class="row small prevrow"><img data-blob="${s.prevFrame}" class="prevthumb"><span class="muted">Önceki kare</span><div class="grow"></div><button class="sm ghost" data-act="wzUndo" data-i="${i}">Öncekine dön</button></div>` : ""}
    <div class="row" style="flex-wrap:nowrap;margin-top:8px"><b>${i + 1}. ${esc(s.title)}</b><div class="grow"></div><span class="tag">${s.dur} sn</span></div>
    <div class="row" style="gap:4px">${scoreTag(s)}<span class="small muted">${MOVES[s.move] || ""}${s.claim ? ` · rozet: <b style="color:var(--tx)">${esc(s.claim)}</b>` : ""}</span></div>
    ${s.frameIssues ? `<div class="small" style="color:#ffb38a;margin-top:4px">Neden: ${esc(s.frameIssues)}</div>` : ""}${s.error ? `<div class="small" style="color:var(--bad)">${esc(s.error)}</div>` : ""}
    <div class="row" style="margin-top:8px;flex-wrap:nowrap"><input type="text" placeholder="Değiştir: ör. daha yakın çek" data-wznote="${i}" value="${esc(s.note || "")}"><button class="sm" data-act="wzRevise" data-i="${i}" ${wzBusy ? "disabled" : ""}>Değiştir</button></div>
    <div class="row" style="margin-top:6px"><button class="sm ghost" data-act="wzRegen" data-i="${i}" ${wzBusy ? "disabled" : ""}>↻ Yeniden üret</button><label class="btn sm ghostbtn">Kendi karemi yükle<input type="file" hidden accept="image/*" data-file="wzFrame" data-i="${i}"></label></div>
    ${s.frameScore != null && s.frameScore < 7 && hfWz !== i ? `<button class="sm hfbtn" data-act="wzHF" data-i="${i}" ${wzBusy ? "disabled" : ""}>🍌 Daha iyi kalite için Higgsfield'da üret<small>Nano Banana Pro · logo ve yazılar daha net</small></button>` : ""}
  </div>`).join("")}</div>
  ${logDetails()}
  <div class="card row gobar"><div>${weak ? `<div style="color:#ffb38a;font-weight:600">${weak} kare zayıf görünüyor — onaylamadan önce bakmanızı öneririz.</div>` : `<div class="okline">Tüm kareler onaya hazır</div>`}
    <div class="small muted">Onaylayınca her sahnenin videosu üretilir, kontrol edilir ve montajlanır.</div></div><div class="grow"></div>
    <button class="ghost" data-act="wzReplan" ${wzBusy ? "disabled" : ""}>Baştan planla</button>
    <button data-act="wzGo" ${ready ? "" : "disabled"} class="big">Onayla ve videoyu üret<small>tahmini $${e.video.toFixed(2)} · ~${e.min} dk</small></button></div>`; };

VIEWS.w3 = () => { const w = W(); const fin = w.final || (P.isDemo ? P.exports?.[0]?.blob : null);
  const unchecked = P.isDemo && !w.final ? [] : w.shots.filter(s => s.video && s.videoChecked === false); const okAll = !unchecked.length || w.userOK;
  const others = Object.keys(FORMATS).filter(f => f !== P.format);
  return `<h1>3 · Video</h1>${progressHTML()}
  ${fin && !wzBusy ? `<div class="finalwrap"><video data-blob="${fin}" data-poster="${w.shots[0]?.frame || ""}" controls playsinline class="finalvid"></video>
      <div>${okAll ? `<h2 style="margin-top:0">Reklam hazır ✓</h2><p class="muted">${P.isDemo && !w.final ? "Örnek proje: gerçek girdilerle bu panelde üretildi." : unchecked.length ? "Kontrol edilemeyen sahneleri izleyip onayladınız." : "Kareler ve videolar otomatik kontrol edildi, en iyi kesimler seçildi ve Kampanya şablonuyla montajlandı."}</p>`
        : `<h2 style="margin-top:0;color:#ffd27a">Reklam hazır — izleyip onaylayın</h2><div class="warnbox">${unchecked.length} sahnenin videosu otomatik kontrol edilemedi (aşağıda sarı işaretli). Ürün ve logonun doğru göründüğünü kendiniz kontrol edin.</div><button class="ghost" data-act="wzUserOK">İzledim, onaylıyorum</button>`}
      <div class="card dlcard"><h2 style="margin-top:0">İndir</h2>
        <div class="row"><span><b>${P.format}</b> · ana video</span><div class="grow"></div><button data-act="download" data-b="${fin}" data-n="${esc(fileName(P.format))}">İndir</button></div>
        ${(P.exports || []).filter(e => e.blob !== fin && e.fmt !== P.format).map(e => `<div class="row" style="margin-top:8px"><span><b>${e.fmt}</b> · ${e.W}×${e.H}</span><div class="grow"></div><button class="ghost" data-act="download" data-b="${e.blob}" data-n="${esc(fileName(e.fmt))}">İndir</button></div>`).join("")}
        <label>Aynı reklamı başka boyutta çıkar</label><div class="row">${others.map(f => `<button class="sm ghost" data-act="wzFmt" data-f="${f}">${f}</button>`).join("")}</div></div></div></div>` : ""}
  ${w.shots.length ? `<h2>Sahneler</h2><div class="sbgrid">${w.shots.map((s, i) => `<div class="card sbcard ${s.video && s.videoChecked === false && !w.userOK ? "unchk" : ""}"><div class="sbimg">${s.video ? `<video data-blob="${s.video}" data-poster="${s.frame || ""}" muted loop playsinline controls></video>` : s.frame ? `<img data-blob="${s.frame}">` : ""}</div>
    <div class="row" style="flex-wrap:nowrap;margin-top:8px"><b>${i + 1}. ${esc(s.title)}</b><div class="grow"></div>${s.video ? (s.videoChecked === false && !(P.isDemo && !w.final) ? `<span class="tag warn">kontrol edilemedi</span>` : `<span class="tag ok">hazır</span>`) : `<span class="tag">${esc(s.status || "bekliyor")}</span>`}</div>
    ${s.videoIssues ? `<div class="small" style="color:#ffb38a">${esc(s.videoIssues)}</div>` : ""}${s.error ? `<div class="small" style="color:var(--bad)">${esc(s.error)} <button class="sm" data-act="wzRetry" data-i="${i}">Tekrar dene</button></div>` : ""}</div>`).join("")}</div>` : `<div class="card">Önce storyboard'u onaylayın. <button class="sm" data-step="w2">Storyboard'a git</button></div>`}
  ${wzBusy ? `<div class="small muted" id="wzstat">${esc(w.status || "")}</div>` : ""}${logDetails()}`; };

/* ---------- eylemler ---------- */
async function regenFrame(i, note) { const w = W(); const s = w.shots[i]; wzBusy = true; s.prevFrame = s.frame || s.prevFrame; s.frame = null; s.tries = 0; s.error = null; s.video = null; s.vtries = 0; render();
  try { if (note) { s.note = note; s.status = "sahne düzenleniyor"; render();
      const out = parseJSON(await claude([{ type: "text", text: `Shot to revise: ${JSON.stringify({ title: s.title, move: s.move, frame_prompt: s.framePrompt, motion_prompt: s.motionPrompt })}\nClient request (Turkish): ${note}\nReturn ONLY JSON {"title":"TR","move":"${Object.keys(MOVE_EN).join("|")}","frame_prompt":"EN","motion_prompt":"EN"}` }], { system: DIRECTOR_RULES, maxTokens: 900 }));
      Object.assign(s, { title: out.title || s.title, move: MOVE_EN[out.move] ? out.move : s.move, framePrompt: out.frame_prompt || s.framePrompt, motionPrompt: out.motion_prompt || s.motionPrompt }); }
    await makeFrame(s, wzRender); s.note = ""; } catch (e) { s.error = e.message; if (!s.frame && s.prevFrame) { s.frame = s.prevFrame; s.prevFrame = null; } toast(e.message, 7000); } finally { wzBusy = false; save(); render(); } }
async function wzSetFrame(i, file) { if (!file || !file.type.startsWith("image/")) { toast("Lütfen bir görsel dosyası seçin."); return; } const s = W().shots[i];
  s.prevFrame = s.frame || s.prevFrame; s.frame = await putBlob(file); s.frameScore = null; s.frameIssues = ""; s.video = null; s.vtries = 0; s.frameSource = hfWz === i ? "Higgsfield · Nano Banana" : "yüklendi"; hfWz = null; save(); render(); toast(`Sahne ${i + 1} karesi değiştirildi`); }
Object.assign(ACTS, {
  wzPlan: async () => { const w = W(); w.brief = $("#wzBrief").value; save(); if (missingList().length) return; if (!S.token) return askKey(); askNotify(); step = "w2"; if (w.shots.length && !confirm("Mevcut storyboard silinip yeniden planlansın mı?")) { render(); return; } w.shots = []; w.final = null; render(); runBoard(); },
  wzReplan: () => { if (W().shots.length && !confirm("Storyboard baştan planlansın mı? Mevcut kareler silinir.")) return; W().shots = []; W().final = null; save(); render(); runBoard(); },
  wzRevise: el => { const i = +el.dataset.i; const note = document.querySelector(`[data-wznote="${i}"]`).value.trim(); if (!note) { toast("Önce ne değişsin yazın, ör. 'daha yakın çek'."); return; } regenFrame(i, note); },
  wzRegen: el => regenFrame(+el.dataset.i, ""),
  wzUndo: el => { const s = W().shots[+el.dataset.i]; [s.frame, s.prevFrame] = [s.prevFrame, s.frame]; s.frameScore = null; s.frameIssues = ""; s.video = null; s.vtries = 0; save(); render(); },
  wzHF: el => { const i = +el.dataset.i; const s = W().shots[i];
    window.open(HF_PAGES[P.hfModel || "pro"][1], "_blank", "noopener");
    const prompt = `${ASPECT_EN[P.format]} opening frame of a video ad. ${s.framePrompt}${fidelity}`;
    navigator.clipboard?.writeText(prompt).then(() => toast("İstem panoya kopyalandı — Higgsfield'da yapıştırın (Cmd+V)"), () => {});
    (async () => { for (const [k, b] of shotRefs(s).entries()) { const a = document.createElement("a"); a.href = await blobURL(b); a.download = `sahne${i + 1}_ref${k + 1}.jpg`; document.body.appendChild(a); a.click(); a.remove(); await sleep(350); } toast("Referans görseller indirildi — Higgsfield'a ekleyin"); })();
    hfWz = i; render(); },
  wzHFclose: () => { hfWz = null; render(); },
  wzGo: () => { const weak = W().shots.filter(s => s.frameScore != null && s.frameScore < 7).length; if (weak && !confirm(`${weak} kare zayıf görünüyor. Yine de video üretimine geçilsin mi?`)) return; askNotify(); W().shots.forEach(s => { s.video = null; s.vtries = 0; s.error = null; s.videoChecked = undefined; }); runVideos(); },
  wzRetry: el => { const s = W().shots[+el.dataset.i]; s.error = null; s.vtries = 0; runVideos(); },
  wzFmt: el => busy(el, async () => { const id = await exportVideo(el.dataset.f, 1, m => toast(m, 2500)); toast("Hazır: " + el.dataset.f); render(); }),
  wzUserOK: () => { W().userOK = true; save(); render(); },
  wzAddProd: () => { P.products.push({ id: uid(), name: "", desc: "", img: null, imgs: [], cutout: null, claims: [{ text: "", verified: false }] }); save(); render(); },
  wzDelProd: el => { const i = +el.dataset.i; const p = P.products[i]; if (p.img && !confirm(`"${p.name || "Ürün " + (i + 1)}" kaldırılsın mı?`)) return; P.products.splice(i, 1); save(); render(); },
  wzEx: el => { const t = $("#wzBrief"); const ex = EX_BRIEFS[+el.dataset.i][1]; if (t.value.trim() && !confirm("Yazdığınız tarif örnekle değiştirilsin mi?")) return; t.value = ex; W().brief = ex; save(); const c = $("#wzCheck"); if (c) c.innerHTML = checkHTML(); $("#wzPlanBtn").disabled = !!missingList().length; t.focus(); },
  wzNoMusic: () => { P.music = null; save(); render(); },
  fromDemo: async el => { const src = projects.find(p => p.id === el.dataset.id); const c = structuredClone(src); Object.assign(c, { id: "p_" + uid(), name: "Yeni reklam", isDemo: false, demoVersion: undefined, created: Date.now(), updated: Date.now(), shots: [], exports: [], costs: [], boardApproved: false,
      wz: { stage: "brief", brief: src.wz?.brief || "", shots: [], log: [] } }); await DB.put("projects", c.id, c); projects.unshift(c); P = c; localStorage.setItem("zm-last", c.id); step = "w1"; render(); toast("Yeni proje örnekten oluşturuldu — ürün, logo ve tarifi kendi reklamınıza göre değiştirin."); },
});
Object.assign(FILES, {
  wzRef: async f => { const id = await putBlob(f); const v = document.createElement("video"); v.muted = true; v.src = await blobURL(id); await new Promise(r => v.onloadedmetadata = r);
    const n = 8; const times = Array.from({ length: n }, (_, k) => (k + 0.5) * v.duration / n); W().refFrames = (await videoFrames(id, times, 512)).frames; },
  wzFrame: async (f, el) => { await wzSetFrame(+el.dataset.i, f); },
});
afterRender.w1 = () => drawLogoPrev();
document.addEventListener("change", e => {
  const t = e.target;
  if (t.dataset.wzplace !== undefined) { const [pk, ik] = t.value.split("|"); const it = PLATFORMS[pk].items.find(x => x[0] === ik); P.platform = pk; P.placement = ik; P.format = it[2]; save(); drawLogoPrev(); }
  if (t.id === "wzBrief") { W().brief = t.value; save(); }
  if (t.dataset.wznote !== undefined) { W().shots[+t.dataset.wznote].note = t.value; }
});
document.addEventListener("input", e => { const t = e.target; if (t.id === "wzBrief") { W().brief = t.value; const c = $("#wzCheck"); if (c) c.innerHTML = checkHTML(); const b = $("#wzPlanBtn"); if (b) b.disabled = !!missingList().length; } });
document.addEventListener("dragover", e => { const z = e.target.closest?.("[data-wzdrop]"); if (z) { e.preventDefault(); z.classList.add("over"); } });
document.addEventListener("dragleave", e => { const z = e.target.closest?.("[data-wzdrop]"); if (z) z.classList.remove("over"); });
document.addEventListener("drop", e => { const z = e.target.closest?.("[data-wzdrop]"); if (!z) return; e.preventDefault(); wzSetFrame(+z.dataset.wzdrop, e.dataTransfer.files[0]); });
document.addEventListener("paste", e => { if (hfWz === null || step !== "w2") return; const it = [...(e.clipboardData?.items || [])].find(x => x.type.startsWith("image/")); if (!it) return; e.preventDefault(); wzSetFrame(hfWz, it.getAsFile()); });
/* video açılamazsa gri kutu yerine açıklama */
document.addEventListener("error", e => { const v = e.target; if (v.tagName !== "VIDEO" || v.dataset.errShown) return; v.dataset.errShown = 1;
  const n = document.createElement("div"); n.className = "small muted"; n.style.cssText = "padding:6px 2px"; n.textContent = "Önizleme bu tarayıcıda açılamadı — indirip izleyin."; v.after(n); }, true);

/* demo: sihirbaz görünümü için mevcut demo sahnelerinden doldur; yarım kalan "üretiliyor" işaretlerini temizle */
(function patchDemo() {
  const fill = () => { for (const p of projects) { let ch = false;
      if (p.wz?.running) { p.wz.running = false; p.wz.phase = ""; ch = true; }
      if (p.isDemo && !p.wz?.shots?.length && p.shots?.length) { ch = true;
        p.wz = { stage: "video", brief: "Lumberjack Flake Hi kış botu için 15 saniyelik Instagram Reels reklamı. Karlı çam ormanı, altın saat ışığı. Su geçirmezlik ve soft shell kumaş öne çıksın; premium ve sakin bir hava.", log: [],
          shots: p.shots.map((s, i) => ({ id: s.id, title: ["Karlı kütükte bot", "Etrafında dönüş", "Bağcık ve logo detayı", "Kara basış"][i] || `Sahne ${i + 1}`, dur: s.dur, move: s.move, productId: s.productId, people: [], claim: s.claim,
            framePrompt: s.action, motionPrompt: s.action, frame: s.startFrame, video: s.takes?.[0]?.blob, videoLen: s.takes?.[0]?.len, trimIn: s.trimIn, videoChecked: true, status: "video hazır" })) }; }
      if (ch) DB.put("projects", p.id, p); } };
  const iv = setInterval(() => { if (typeof projects !== "undefined" && projects.length) { fill(); clearInterval(iv); render(); } }, 400);
})();

/* ilk açılışta kısa tur */
function tour() { if (localStorage.getItem("zm-tour") || !["w1", "w2", "w3"].includes(step)) return;
  const tips = [["w1", "1 · Brief", "Ürün fotoğrafını yükleyip reklamı birkaç cümleyle anlatın. Logo, manken ve müzik isteğe bağlı."], ["w2", "2 · Storyboard", "Yapay zekâ yönetmen sahneleri planlar ve karelerini üretir. Beğenmediğinizi değiştirin, sonra onaylayın."], ["w3", "3 · Video", "Onaydan sonra videolar üretilir ve montajlanır. Buradan indirir, başka boyutlarını çıkarırsınız."]];
  let k = 0; const b = document.createElement("div"); b.className = "tourtip"; document.body.appendChild(b);
  const show = () => { const [s, t, d] = tips[k]; const a = document.querySelector(`nav [data-step="${s}"]`); const r = a?.getBoundingClientRect() || { right: 230, top: 120, height: 40 };
    b.style.left = (r.right + 14) + "px"; b.style.top = (r.top + r.height / 2 - 30) + "px";
    b.innerHTML = `<b>${t}</b><div>${d}</div><div class="row" style="margin-top:10px"><span class="small muted">${k + 1}/3</span><div class="grow"></div><button class="sm ghost" data-tour="skip">Geç</button><button class="sm" data-tour="next">${k < 2 ? "İleri" : "Anladım"}</button></div>`; };
  b.addEventListener("click", e => { const x = e.target.dataset.tour; if (!x) return; if (x === "next" && k < 2) { k++; show(); } else { localStorage.setItem("zm-tour", "1"); b.remove(); } });
  show(); }
const _render = render; render = function () { _render(); setTimeout(tour, 300); };

Object.assign(DEMO_HELP, {
  w1: ["Brief", "Reklamı anlatmak için tek sayfa: ürün fotoğrafı, rozet iddiaları, birkaç cümlelik tarif ve platform. Logo, manken ve müzik isteğe bağlı. 'Storyboard'u hazırla'ya basınca yapay zekâ yönetmen planı yazar, kareleri üretip kontrol eder."],
  w2: ["Storyboard", "Videonun planı: her sahnenin karesi, süresi, kamera hareketi ve rozet iddiası. Yeşil etiket onaya hazır demek. Beğenmediğiniz sahneyi yeniden üretin ya da bir cümleyle değiştirin; tamamsa onaylayın."],
  w3: ["Video", "Onaydan sonra her sahnenin videosu üretilir, kontrol edilir, en iyi kesim seçilir ve Kampanya şablonuyla montajlanır. Buradan indirip diğer boyutları da çıkarabilirsiniz."],
});
