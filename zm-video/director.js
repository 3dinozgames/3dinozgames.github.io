/* ZM Video — "Claude yönetmen" sihirbazı (3 adım: Brief → Storyboard → Video).
   Claude storyboard'u yazar, üretilen kareleri ve videoları görerek kontrol eder, kötü olanları yeniden ürettirir,
   en iyi kesim noktasını seçer; sonra Kampanya şablonuyla montaj yapılır. */
"use strict";

const CLAUDE_MODEL = "claude-sonnet-5-5";
const MAX_FRAME_TRIES = 3, MAX_VIDEO_TRIES = 2;

/* ---------- Claude çağrısı ---------- */
async function claude(content, { system, maxTokens = 3000 } = {}) {
  const r = await fetch(S.proxy + "/claude", { method: "POST", headers: { ...AH(), "content-type": "application/json" },
    body: JSON.stringify({ model: CLAUDE_MODEL, max_tokens: maxTokens, system, messages: [{ role: "user", content }] }) });
  const t = await r.text(); let j; try { j = JSON.parse(t); } catch { j = {}; }
  if (!r.ok) { const m = j?.error?.message || j?.error || t; if (/ANTHROPIC_API_KEY/.test(m)) throw new Error("Claude API anahtarı henüz eklenmemiş (Supabase → ANTHROPIC_API_KEY)."); throw new Error("Claude: " + String(m).slice(0, 200)); }
  const u = j.usage || {}; logCost("claude", "Claude yönetmen", (u.input_tokens || 0) * 3e-6 + (u.output_tokens || 0) * 15e-6);
  return (j.content || []).filter(c => c.type === "text").map(c => c.text).join("\n");
}
/* JSON isteyen yönetmen çağrısı: cevap yarım kalırsa (token sınırı) daha yüksek sınırla bir kez daha dener */
async function claudeJSON(content, opts = {}) { let mt = opts.maxTokens || 2000;
  for (let k = 0; k < 2; k++) { const t = await claude(content, { ...opts, maxTokens: mt }); try { return parseJSON(t); } catch (e) { if (k) throw new Error("Yönetmenin cevabı okunamadı, lütfen tekrar deneyin."); mt = Math.min(8000, mt * 2); } } }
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
- Motion must be physically plausible. Things that normally move only because a body moves them (shoes walking or running, clothes, bags, gloves) must never float, hop, slide or move on their own by default. The reliable way is a real person cropped to the product (e.g. shins-down framing, plain dark clothing) so the motion is a natural human gait.
- Only if the confirmed direction explicitly asks for an invisible wearer: the opening frame must already be a real mid-stride contact pose — one shoe planted flat on the ground carrying weight, the other behind it with the heel lifted and the toe just pushing off, staggered front/back (never side by side at the same height), shoes shaped as if feet are inside, with contact shadows. The motion prompt must spell out a natural running gait cycle: alternating left/right steps, heel strike, roll, toe-off, about 2-3 steps per second, never both shoes in the air at the same height, no hopping, bouncing, sliding or spinning.
- When a confirmed creative direction is given, it overrides your own interpretation of the brief.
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
  for (const [i, p] of prods.entries()) { const pi = P.products.indexOf(p); content.push({ type: "text", text: `Product ${i}${prods.length > 1 ? (isMainProd(p, pi) ? " (MAIN product — hero; most shots focus on it)" : " (secondary product — may appear alongside, never the focus of a shot)") : ""}: ${p.name || "product"}${p.desc ? ` — client description: ${p.desc}` : ""} (${Math.min(4, p.imgs?.length || 1)} photos of the same product)` }); for (const b of (p.imgs?.length ? p.imgs : [p.img]).slice(0, 4)) content.push(imgPart(await blobB64(b))); }
  if (P.useModels) for (const [i, m] of P.models.entries()) { const o = outfitFor(m.id); const op = o && byId(P.products, o.productId);
    content.push({ type: "text", text: `Person ${i}: ${m.name || ""} ${m.desc || ""}. Outfit (locked for every shot): ${outfitText(o) || (o?.desc || "as in outfit photo") + (op ? `, wearing product \"${op.name}\"` : "")}` });
    if (m.sheet || m.photo) content.push(imgPart(await blobB64(m.sheet || m.photo))); if (o?.img) content.push(imgPart(await blobB64(o.img))); }
  refsToContent(content); await moodToContent(content);
  content.push({ type: "text", text: `Brief (Turkish, from the client): ${w.brief}${w.interp ? `\nCONFIRMED CREATIVE DIRECTION (the client approved exactly this; follow every detail): ${w.interp.text}\n${w.interp.richEdited ? `Detailed prompt, edited by the client (authoritative):\n${w.interp.rich}` : w.interp.brief_en || w.interp.rich || ""}` : ""}
Brand: ${P.brand || "-"} · Platform/format: ${P.platform ? PLATFORMS[P.platform].name + " " + (P.placement || "") : ""} ${P.format} · Total duration: ${P.duration} s (end card 2 s included)
People in the ad: ${P.useModels && P.models.length ? `yes — use the listed people (by index in "people") in most shots, wearing their locked outfit and the product; mix full-body, mid and product close-up shots` : "no — product only, no people or hands"}
Claims the client already confirmed (use these if relevant): ${JSON.stringify(verifiedClaims())}
Brand name if known: ${P.brand || "unknown — read it from the product photo/logo if visible, else leave empty"}
Return ONLY JSON:
{"brand":"brand name as printed on product or in brief, else empty","product_names":["TR short product name per product, in order"],"claims":["TR badge text, max 3 words each, max 3 items, ONLY features stated in the brief or printed on the product"],"setting":"EN one line","end_text":"TR short slogan for the end card (max 6 words)","shots":[{"title":"TR short title","desc":"TR one sentence for the client describing what we see and what happens in the shot","dur":3.5,"move":"one of ${Object.keys(MOVE_EN).join("|")}","product":0,"people":[],"claim":"","frame_prompt":"EN","motion_prompt":"EN"}]}` });
  wlog("AI yönetmen planı yazıyor…");
  const plan = await claudeJSON(content, { system: DIRECTOR_RULES, maxTokens: 6000 });
  P.setting = plan.setting || P.setting; if (!P.brand && plan.brand) P.brand = plan.brand; (plan.product_names || []).forEach((n, k) => { if (prods[k] && !prods[k].name && n) prods[k].name = n; }); P.aiClaims = (plan.claims || []).map(c => String(c).trim()).filter(Boolean).slice(0, 3); if (!P.endText && plan.end_text) P.endText = plan.end_text;
  const target = P.duration - 2; let sum = plan.shots.reduce((a, s) => a + (+s.dur || 3), 0);
  w.shots = plan.shots.map(s => ({ id: uid(), title: s.title, dur: +((+s.dur || 3) * target / sum).toFixed(1), move: MOVE_EN[s.move] ? s.move : "push",
    productId: (prods[s.product] || prods[0]).id, people: (s.people || []).filter(i => P.models[i]).map(i => P.models[i].id),
    claim: verifiedClaims().includes((s.claim || "").trim()) ? s.claim.trim() : "", desc: s.desc || "", framePrompt: s.frame_prompt, motionPrompt: s.motion_prompt, frame: null, status: "bekliyor", tries: 0, note: "" }));
  w.stage = "board"; w.planSig = planSig(); save(); wlog(`Plan hazır: ${w.shots.length} sahne`);
}

/* ---------- 2) kareler: üret → Claude kontrol → gerekirse yeniden ---------- */
function shotRefs(ws) { const p = byId(P.products, ws.productId); const r = (p?.imgs?.length ? p.imgs : [p?.img]).slice(0, 2);
  for (const mid of ws.people || []) { const m = byId(P.models, mid); const o = outfitFor(mid); if (m?.sheet || m?.photo) r.push(m.sheet || m.photo); if (o?.img) r.push(o.img); } return r.filter(Boolean); }
const fidelity = " Keep the product's shape, materials, colors, stitching, logo and all printed text exactly identical to the reference photos, sharp and legible. Photoreal, natural light. No added text, captions, watermarks or extra logos.";
async function makeFrame(ws, render) {
  const refs = shotRefs(ws); let prompt = ws.framePrompt; let best = null;
  for (let k = ws.tries; k < MAX_FRAME_TRIES; k++) {
    ws.tries = k + 1; ws.fStart = Date.now(); ws.status = k ? `kare yeniden üretiliyor (${k + 1}/${MAX_FRAME_TRIES})` : "kare üretiliyor"; save(); render();
    const ppl = (ws.people || []).map(mid => { const m = byId(P.models, mid); const o = outfitFor(mid); return m ? `${m.name || "person"} (${m.desc || "as in reference"}) wearing ${outfitText(o) || o?.desc || "the outfit in the reference"}` : ""; }).filter(Boolean).join("; ");
    const fid = await genImage(`${ASPECT_EN[P.format]} opening frame of a video ad. ${prompt}${ppl ? ` People: ${ppl}; same face, body and outfit as their reference images.` : ""}${fidelity}`, refs, P.format, `Sahne: ${ws.title} kare`);
    ws.status = "kare kontrol ediliyor"; save(); render();
    const content = [{ type: "text", text: "Product reference photo(s):" }]; for (const b of refs.slice(0, 2)) content.push(imgPart(await blobB64(b)));
    content.push({ type: "text", text: `Generated opening frame for shot "${ws.title}" (intended: ${prompt}):` }, imgPart(await blobB64(fid, 900)));
    content.push({ type: "text", text: `Review it like a strict ad director. Check: product identical to reference (shape, colors, logo, printed text legible and correct), composition fits ${P.format}, product large and clear, photoreal, no added text or artifacts, nothing glowing. The opening pose must be physically plausible for the motion that follows${W().interp ? ` (client direction: ${W().interp.text})` : ""}: e.g. shoes meant to walk or run must be in a real mid-stride contact pose, not floating or side by side in the air — score at most 4 if not. Return ONLY JSON {"score":0-10,"ok":true|false,"issues":"TR short","better_prompt":"EN improved frame prompt if not ok"}` });
    let rv; try { rv = await claudeJSON(content, { system: DIRECTOR_RULES, maxTokens: 1800 }); } catch { rv = { score: 6, ok: true, issues: "" }; }
    if (!best || rv.score > best.score) best = { fid, score: rv.score, issues: rv.issues };
    recordDur("f", Date.now() - ws.fStart);
    wlog(`${ws.title}: kare puanı ${rv.score}/10${rv.ok ? "" : " — " + (rv.issues || "")}`);
    if (rv.ok && rv.score >= 7) break;
    if (rv.better_prompt) prompt = rv.better_prompt;
  }
  ws.frame = best.fid; ws.frameScore = best.score; ws.frameIssues = best.score >= 7 ? "" : best.issues; ws.framePrompt = prompt; ws.status = "kare hazır"; save(); render();
}
async function pool(items, n, fn) { const q = [...items]; await Promise.all(Array.from({ length: n }, async () => { while (q.length) { const it = q.shift(); try { await fn(it); } catch (e) { it.status = "hata: " + e.message; it.error = e.message; save(); wzRender(); } } })); }

/* ---------- 3) videolar: üret → Claude kontrol + en iyi kesim → gerekirse yeniden ---------- */
async function makeVideo(ws, rerender) {
  let motion = ws.motionPrompt; const gen = Math.max(5, Math.ceil(ws.dur + 1.5)); let best = null; const note = ws.userNote;
  if (note) { ws.status = "notunuz işleniyor"; rerender();
    try { const r = await claudeJSON([{ type: "text", text: `Shot: "${ws.title}". Current motion prompt (EN): ${motion}\nThe client watched the previous video and wrote (TR): "${note}"\nRewrite the motion prompt so the new video fixes exactly these points while keeping the shot's intent and product fidelity. Return ONLY JSON {"motion":"EN motion prompt"}` }], { system: DIRECTOR_RULES, maxTokens: 1500 }); if (r.motion) motion = r.motion; }
    catch { motion += ` Client feedback to fix: ${note}.`; } wlog(`${ws.title}: notunuzla yeniden üretiliyor — "${note}"`); }
  for (let k = ws.resume && ws.jobId ? Math.max(0, (ws.vtries || 1) - 1) : ws.vtries || 0; k < MAX_VIDEO_TRIES; k++) {
    ws.vtries = k + 1; ws.vStart = Date.now(); ws.status = k ? "video yeniden üretiliyor" : "video üretiliyor"; save(); rerender();
    const vm = MODELS.video[P.videoModel] || MODELS.video.seedance_2_5;
    const prompt = `${ASPECT_EN[P.format]} commercial shot. Camera: ${MOVE_EN[ws.move]}. ${motion} Setting: ${P.setting}.${fidelity} Realistic physics, smooth natural motion.`;
    let id = k === (ws.vtries - 1) && ws.jobId && ws.resume ? ws.jobId : null; ws.resume = false;
    if (!id) { const startUrl = await uploadBlob(ws.frame); id = await submit("video", buildVideo(vm, { prompt, startUrl, refUrls: [], videoUrls: [], dur: gen, mode: "final" }), `Sahne: ${ws.title} video`, gen * vm.final); ws.jobId = id; ws.jobAt = Date.now(); save(); }
    let j; try { j = await waitResult(id, st => { ws.status = "video: " + ({ queued: "sırada", in_progress: "üretiliyor", processing: "üretiliyor" }[st] || st); rerender(); }, 15 * 60e3); }
    catch (e) { ws.jobId = null; save(); if (e.message === LOW_CREDIT_MSG) throw e; if (k + 1 < MAX_VIDEO_TRIES) { wlog(`${ws.title}: ${e.message} — yeniden deneniyor`); continue; } throw e; }
    ws.jobId = null; const blob = await fetchToBlob(resultURL(j));
    ws.status = "video kontrol ediliyor"; save(); rerender();
    const times = [0.2, gen * 0.25, gen * 0.5, gen * 0.75, gen - 0.2]; let frames, duration;
    try { ({ frames, duration } = await videoFrames(blob, times)); } catch (e) { wlog(`${ws.title}: video otomatik kontrol edilemedi — lütfen izleyin`); best = { blob, duration: gen, score: 0, start: 0.3, issues: "", unchecked: true }; break; }
    const content = [{ type: "text", text: "Product reference:" }, imgPart(await blobB64(shotRefs(ws)[0]))];
    content.push({ type: "text", text: `Frames of the generated ${duration.toFixed(1)} s clip for shot "${ws.title}", sampled at ${times.map(t => t.toFixed(1)).join(", ")} s. Planned camera: ${MOVE_EN[ws.move]}. The edit uses ${ws.dur} s of it.${note ? ` The client rejected the previous version because (TR): "${note}" — fail the clip if these problems are still visible.` : ""}` });
    frames.forEach(f => content.push(imgPart(f)));
    content.push({ type: "text", text: `Review strictly: product stays identical (logo/text legible, no morphing), motion looks natural and physically plausible, no glowing parts, no warped hands/faces, no added text.${W().interp ? ` The client approved this direction: "${W().interp.text}" — if the motion does not match it (e.g. shoes hop, bounce, float or slide instead of a natural running/walking gait), score at most 4.` : ""} Always write "issues" in Turkish when score < 8. Choose the best start second for a ${ws.dur} s cut (0 to ${(duration - ws.dur).toFixed(1)}). Return ONLY JSON {"score":0-10,"ok":true|false,"start":0.0,"issues":"TR short","better_motion":"EN improved motion prompt if not ok"}` });
    let rv; try { rv = await claudeJSON(content, { system: DIRECTOR_RULES, maxTokens: 1800 }); } catch { rv = { score: 6, ok: true, start: 0.3 }; }
    const start = clamp(+rv.start || 0, 0, Math.max(0, duration - ws.dur - 0.05));
    if (!best || rv.score > best.score) best = { blob, duration, score: rv.score, start, issues: rv.issues };
    wlog(`${ws.title}: video puanı ${rv.score}/10${rv.ok ? "" : " — " + (rv.issues || "")}`);
    recordDur("v", Date.now() - ws.vStart);
    if (rv.ok && rv.score >= 7) break;
    if (rv.better_motion) motion = rv.better_motion;
  }
  Object.assign(ws, { video: best.blob, videoLen: best.duration, trimIn: best.start, videoScore: best.score, videoIssues: best.score >= 7 ? "" : best.issues, videoChecked: !best.unchecked, status: "video hazır" }); if (note) { ws.motionPrompt = motion; ws.lastNote = note; ws.userNote = null; } save(); rerender();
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
  if (wzBusy) return; wzBusy = true; const w = W(); w.running = true; w.autoResume = "board"; w.phase = "plan"; w.startedAt = Date.now(); save(); let ok = false;
  try { await prepModels(); if (!w.shots.length) await planStoryboard(); w.phase = "frames"; wzRender();
    await pool(w.shots.filter(s => !s.frame), 3, ws => makeFrame(ws, wzRender)); w.stage = "board"; wlog("Storyboard hazır — kontrol edip onaylayın"); ok = true; }
  catch (e) { wlog("Hata: " + e.message); toast(e.message, 8000); } finally { wzBusy = false; w.running = false; w.autoResume = false; w.phase = ""; save(); wzRender(); if (ok) notifyDone("Storyboard hazır", "Kareleri kontrol edip onaylayın."); }
}
async function runVideos() {
  if (wzBusy) return; wzBusy = true; const w = W(); w.running = true; w.autoResume = "videos"; w.phase = "videos"; w.startedAt ||= Date.now(); if (!w.resuming) w.startedAt = Date.now(); w.resuming = false; w.userOK = false; let ok = false;
  try { w.stage = "video"; save(); step = "w3"; render();
    await pool(w.shots.filter(s => !s.video), 4, ws => makeVideo(ws, wzRender));
    if (w.shots.some(s => !s.video)) throw new Error("Bazı sahnelerin videosu üretilemedi; sahnenin yanındaki 'Tekrar dene' ile yeniden deneyin.");
    const weak = w.shots.filter(s => s.videoChecked === false || (s.videoScore ?? 10) < 7);
    if (weak.length && !w.forceEdit) { w.gate = weak.map(s => s.id); wlog(`${weak.length} sahne beklenen kaliteye ulaşmadı — montaj sizin kararınızı bekliyor`); ok = "gate"; return; }
    w.gate = null; w.forceEdit = false;
    syncShots(); wlog("Montaj yapılıyor (Kampanya şablonu)…"); w.status = "montaj"; w.phase = "edit"; w.editStart = Date.now(); wzRender();
    P.editStyle ||= "campaign"; const id = await exportVideo(P.format, 1, m => { w.status = m; const el = document.getElementById("wzstat"); if (el) el.textContent = m; });
    w.final = id; w.status = ""; recordDur("edit", Date.now() - w.editStart); wlog(w.shots.every(s => s.videoChecked) ? "Reklam hazır ✓" : "Reklam hazır — kontrol edilemeyen sahneler var, lütfen izleyin"); ok = true; }
  catch (e) { wlog("Hata: " + e.message); toast(e.message, 8000); } finally { wzBusy = false; w.running = false; w.autoResume = false; w.phase = ""; save(); wzRender(); if (ok === "gate") notifyDone("Videolara bakmanız gerekiyor", "Bazı sahneler beklenen kaliteye ulaşmadı."); else if (ok) notifyDone("Reklam videosu hazır", "İzleyip indirebilirsiniz."); }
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
fetch("models/library.json?v=4").then(r => r.ok ? r.json() : []).then(j => { MODEL_LIB = j.filter(x => x.url); if (step === "w1") render(); }).catch(() => {});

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
    if (o && !o.img && hasSlots(o)) { await makeOutfit(m, o); continue; }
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
function panelModels(noToggle) {
  const picked = new Set(P.models.map(m => m.libId).filter(Boolean)); const custom = P.models.map((m, i) => [m, i]).filter(([m]) => !m.libId);
  const libCard = x => `<button class="libcard ${picked.has(x.id) ? "on" : ""}" data-act="libPick" data-id="${x.id}"><img src="${x.url}" loading="lazy"><span>${esc(x.name)}</span>${picked.has(x.id) ? "<i>✓</i>" : ""}</button>`;
  return `${noToggle ? "" : `<div class="choice"><button data-act="useModels" data-v="false" class="${!P.useModels ? "on" : ""}"><b>Mankensiz</b><small>Sadece ürün çekimleri</small></button><button data-act="useModels" data-v="true" class="${P.useModels ? "on" : ""}"><b>Mankenli</b><small>Ürünü bir kişi kullansın / giysin</small></button></div>`}
  ${P.useModels ? `<label>Hazır mankenlerden seçin <span class="muted">(birden fazla seçebilirsiniz)</span></label>
    ${MODEL_LIB.length ? [["kadın", "Kadın"], ["erkek", "Erkek"]].map(([g, t]) => `<div class="libhead">${t} <span class="muted">(${MODEL_LIB.filter(x => x.gender === g).length})</span></div><div class="libgrid">${MODEL_LIB.filter(x => x.gender === g).map(libCard).join("")}</div>`).join("") : `<div class="muted small">Hazır mankenler yükleniyor…</div>`}
    <details style="margin-top:12px" ${custom.length ? "open" : ""}><summary>Kendi mankeninizi ekleyin (fotoğraf ya da tarif)</summary><div style="margin-top:10px">
      ${custom.length ? `<div class="grid" style="grid-template-columns:repeat(auto-fill,minmax(280px,1fr))">${custom.map(([m, i]) => `<div class="card" style="margin:0"><div class="row" style="flex-wrap:nowrap"><b>${esc(m.name || "Manken")}</b><div class="grow"></div><button class="sm danger" data-act="delItem" data-list="models" data-i="${i}">Sil</button></div>
        <div class="row" style="align-items:stretch;flex-wrap:nowrap;margin-top:8px"><label class="logobox" style="width:110px;height:160px">${m.sheet || m.photo ? `<img data-blob="${m.sheet || m.photo}">` : `<span class="small">+ Fotoğraf</span>`}<input type="file" hidden accept="image/*" data-file="modelPhoto" data-i="${i}"></label>
        <div style="flex:1">${inp(`models.${i}.name`, m.name, "İsim")}<textarea data-bind="models.${i}.desc" style="min-height:90px;margin-top:6px" placeholder="Fotoğraf yoksa tarif edin: ör. 28 yaşında, kısa koyu saçlı, atletik erkek">${esc(m.desc)}</textarea></div></div></div>`).join("")}</div>` : ""}
      <button class="sm" data-act="addModel" style="margin-top:8px">+ Manken ekle</button></div></details>
    ${P.models.length ? `<label>Kıyafetler <span class="muted">(mankenin yanındaki kutucuklara basın)</span></label>${P.models.map(dresser).join("")}` : ""}` : ""}`; }
function panelRef() { return refPanel(); }
function panelAdv() { return `<div class="grid" style="grid-template-columns:repeat(auto-fit,minmax(300px,1fr))"><div><label style="margin-top:0">Süre</label><div class="choice">${[10, 15, 20, 30].map(d => `<button data-act="setDur" data-v="${d}" class="${P.duration == d ? "on" : ""}"><b>${d} sn</b></button>`).join("")}</div></div>
  ${["image", "video"].map(k => typeof CMODE !== "undefined" && CMODE ? `<div><label style="margin-top:0">${k === "image" ? "Kare modeli" : "Video modeli"}</label><select data-cmpick="${k}">${Object.entries(CM_MODELS[k]).map(([id, n]) => `<option value="${id}" ${(P["c" + k + "Model"] || Object.keys(CM_MODELS[k])[0]) === id ? "selected" : ""}>${n}</option>`).join("")}</select></div>` : `<div><label style="margin-top:0">${k === "image" ? "Kare modeli" : "Video modeli"}</label><select data-mpick="${k}">${Object.entries(MODELS[k]).filter(([id]) => modelState[id] !== "off" && id !== "nano_banana_pro").map(([id, m]) => `<option value="${id}" ${P[k + "Model"] === id ? "selected" : ""}>${m.name}</option>`).join("")}</select></div>`).join("")}
  <div><label style="margin-top:0">Proje adı</label>${inp("name", P.name)}</div><div><label style="margin-top:0">Marka adı</label>${inp("brand", P.brand, "Boşsa yapay zekâ üründen okur")}</div></div>`; }
const ADDS = [["logo", "Logo ve kapanış", () => !!(P.logo || P.logo2 || P.endText), panelLogo], ["music", "Müzik", () => !!P.music, panelMusic], ["models", "Manken", () => !!P.useModels, panelModels], ["ref", "Örnek reklam", () => refList().length > 0, panelRef], ["adv", "Ayarlar", () => false, panelAdv]];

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

function progressHTML() { const w = W(); if (!w.running && !wzBusy) return ""; const n = w.shots.length || 1, fr = w.shots.filter(s => s.frame).length, vd = w.shots.filter(s => s.video).length;
  const phases = [["plan", "Plan", 10], ["frames", "Kareler", 30], ["videos", "Videolar", 45], ["edit", "Montaj", 15]];
  const cur = Math.max(0, phases.map(p => p[0]).indexOf(w.phase)); const inner = { plan: 0.5, frames: fr / n, videos: vd / n, edit: 0.5 }[phases[cur][0]] || 0;
  const pct = Math.min(99, Math.round(phases.slice(0, cur).reduce((a, p) => a + p[2], 0) + phases[cur][2] * inner));
  const label = { plan: "Yönetmen planı yazıyor", frames: `Kareler çiziliyor · ${fr}/${w.shots.length}`, videos: `Videolar üretiliyor · ${vd}/${w.shots.length}`, edit: "Montaj yapılıyor" }[phases[cur][0]];
  const el = Math.round((Date.now() - (w.startedAt || Date.now())) / 1000); const eta = etaSec();
  return `<div class="progcard"><div class="pg-top"><span class="pg-dot"></span><b>${label}</b><span class="pg-pct">%${pct}</span><span class="pg-eta">${fmtEta(eta)}</span><div class="grow"></div><span class="pg-time" title="Sekmeyi açık bırakın; bitince sesli ve bildirimle haber verilir.">geçen ${Math.floor(el / 60)}:${String(el % 60).padStart(2, "0")} · bitince haber verilir</span></div>
    <div class="pg-bar"><i style="width:${pct}%"></i></div>
    <div class="pg-steps">${phases.map(([k, t], i) => `<span class="${i < cur ? "done" : i === cur ? "now" : ""}">${i < cur ? "✓" : "●"} ${t}</span>`).join("")}</div></div>`; }
/* yükleniyor animasyonu: beyaz kalemle çizilen yeşil çöp adam */
/* çizim yükleyicisi: kalem sırayla çöp adam → uçak → araba → kaykay → gemi çizer, her çizim silinir;
   yan yana yükleyiciler farklı çizimden ve farklı anda başlar */
const DRAWINGS = [
  ["M61,24 A11,11 0 1,1 39,24 A11,11 0 1,1 61,24", "M50,35 L50,72", "M50,41 L37,63", "M50,41 L63,63", "M50,72 L39,100", "M50,72 L61,100"],
  ["M12,58 Q50,50 86,53 Q95,56 86,60 Q50,64 12,62 Z", "M15,59 L9,42 L18,42 L27,57", "M46,59 L32,82 L42,82 L60,60", "M64,55 L82,55"],
  ["M10,74 L10,62 Q12,56 22,55 L33,43 Q37,39 45,39 L64,39 Q71,39 75,45 L83,55 Q91,57 91,64 L91,74 Z", "M38,55 L45,45 L60,45 L66,55 Z", "M20,76 a8,8 0 1,0 16,0 a8,8 0 1,0 -16,0", "M64,76 a8,8 0 1,0 16,0 a8,8 0 1,0 -16,0"],
  ["M10,60 Q12,68 22,68 L78,68 Q88,68 90,60", "M30,68 L30,74", "M70,68 L70,74", "M25,79 a5,5 0 1,0 10,0 a5,5 0 1,0 -10,0", "M65,79 a5,5 0 1,0 10,0 a5,5 0 1,0 -10,0"],
  ["M10,64 L90,64 L80,82 L22,82 Z", "M30,64 L30,50 L62,50 L62,64", "M44,50 L44,38 L54,38 L54,50", "M8,92 Q18,86 28,92 Q38,98 48,92 Q58,86 68,92 Q78,98 90,92"],
];
const CAMERA = [["M22,52 L70,52 L70,80 L22,80 Z", "M22,38 a12,12 0 1,0 24,0 a12,12 0 1,0 -24,0", "M48,38 a12,12 0 1,0 24,0 a12,12 0 1,0 -24,0", "M70,60 L86,53 L86,79 L70,72", "M46,80 L34,104", "M46,80 L58,104", "M46,80 L46,104"]];
const DL = { draw: 4.6, hold: 0.9, erase: 0.8 }; DL.cycle = DL.draw + DL.hold + DL.erase;
const DRAW_LEN = (() => { const ns = "http://www.w3.org/2000/svg"; const sv = document.createElementNS(ns, "svg"); sv.style.cssText = "position:absolute;width:0;height:0;visibility:hidden"; document.documentElement.appendChild(sv);
  const out = [...DRAWINGS, ...CAMERA].map(d => d.map(p => { const el = document.createElementNS(ns, "path"); el.setAttribute("d", p); sv.appendChild(el); return el.getTotalLength(); })); sv.remove(); return out; })();
(function () { const st = document.createElement("style"); st.textContent = `.dl-seg{fill:none;stroke:var(--or);stroke-width:3.2;stroke-linecap:round;stroke-linejoin:round}.drawload .dl-pen{animation:none!important;offset-path:none!important;left:0;top:0;will-change:transform}`; document.head.appendChild(st);
  function tick(now) { const els = document.querySelectorAll(".drawload"); const t0 = now / 1000;
    els.forEach((el, i) => { const T = t0 + i * 2.3; const n = Math.floor(T / DL.cycle); const cam = el.dataset.set === "camera"; const di = cam ? DRAWINGS.length : (n + i * 2) % DRAWINGS.length; const local = T - n * DL.cycle; const SET = [...DRAWINGS, ...CAMERA];
      const g = el.querySelector(".dl-g"), pen = el.querySelector(".dl-pen"); if (!g || !pen) return;
      if (g.dataset.k !== di + ":" + n) { g.dataset.k = di + ":" + n; g.innerHTML = SET[di].map((d, k) => `<path class="dl-seg" d="${d}" stroke-dasharray="${DRAW_LEN[di][k] + 1} ${DRAW_LEN[di][k] + 1}" stroke-dashoffset="${DRAW_LEN[di][k] + 1}" style="visibility:hidden"/>`).join(""); }
      const paths = g.children, lens = DRAW_LEN[di], total = lens.reduce((a, b) => a + b, 0);
      let L = Math.min(1, local / DL.draw) * total; let pt = null;
      for (let k = 0; k < paths.length; k++) { const len = lens[k]; const d = Math.max(0, Math.min(len, L)); paths[k].setAttribute("stroke-dashoffset", (len + 1 - d).toFixed(2)); paths[k].style.visibility = d > 0.3 ? "visible" : "hidden";
        if (!pt && L <= len) pt = paths[k].getPointAtLength(Math.max(0, d)); L -= len; }
      if (!pt) pt = paths[paths.length - 1].getPointAtLength(lens[lens.length - 1]);
      const erase = local > DL.draw + DL.hold ? (local - DL.draw - DL.hold) / DL.erase : 0;
      g.style.opacity = (1 - erase).toFixed(3);
      pen.style.transform = `translate(${pt.x.toFixed(1)}px,${pt.y.toFixed(1)}px)`; pen.style.opacity = local < DL.draw ? 1 : Math.max(0, 1 - (local - DL.draw) / 0.4); });
    requestAnimationFrame(tick); }
  requestAnimationFrame(tick); })();
const drawLoader = (txt = "", set = "") => `<div class="drawload"${set ? ` data-set="${set}"` : ""}><div class="dl-box"><svg viewBox="0 0 100 112" width="100" height="112" aria-hidden="true"><g class="dl-g"></g></svg><span class="dl-pen"><svg viewBox="0 0 10 28" aria-hidden="true"><path d="M5 28 L1.5 20 L1.5 3 Q1.5 0 5 0 Q8.5 0 8.5 3 L8.5 20 Z" fill="#fff"/><path d="M5 28 L3.3 24 L6.7 24 Z" fill="#D1FE17"/></svg></span></div>${txt ? `<div class="dl-txt">${txt}</div>` : ""}</div>`;
const logDetails = () => `<details class="wzdet" ${step === "w2" || step === "w1" ? "open" : ""}><summary>Ayrıntılar</summary><div class="wzlog" id="wzlog">${logHTML()}</div></details>`;
setInterval(() => { const c = document.querySelector(".progcard"); if (c && P && (wzBusy || W().running)) c.outerHTML = progressHTML(); }, 3000);

let hfWz = null;
function secBoard() { const w = W(); if (!w.shots.length && !(wzBusy && w.phase === "plan") && !w.log[0]?.msg.startsWith("Hata")) return "";
  const head = `<section id="sec-w2" class="stsec"><h2 class="sech">Storyboard</h2>`;
  if (!w.shots.length) return head + progressHTML() + (wzBusy ? `<div class="card planload">${drawLoader("Yönetmen sahneleri planlıyor…")}</div>` : `<div class="card"><div style="color:var(--bad);margin-bottom:8px">${esc(w.log[0].msg)}</div><button class="sm" data-act="wzReplan">Tekrar dene</button></div>`) + logDetails() + `</section>`;
  const ready = w.shots.every(s => s.frame) && !wzBusy; const e = est(); const weak = w.shots.filter(s => s.frame && s.frameScore != null && s.frameScore < 7).length; const videoPhase = !!w.final || (w.stage === "video" && (wzBusy || w.shots.some(s => s.video)));
  return head + (w.phase === "frames" || w.phase === "plan" ? progressHTML() : "") + `<div class="row sbhead"><p class="sub sbsub" style="margin:0">Beğenmediğiniz sahneyi yeniden üretin ya da bir cümleyle değiştirin. Büyütmek için kareye tıklayın.</p><div class="grow"></div>${w.shots.some(x => x.frame) ? `<button class="sm ghost" data-act="sbPrint">Görsel olarak al</button>` : ""}</div>
  <div class="sbgrid" style="--ar:${(P.format || "9:16").replace(":", " / ")}">${w.shots.map((s, i) => `<div class="card sbcard ${s.frameScore != null && s.frameScore < 7 ? "weak" : ""}">
    <div class="sbimg" ${hfWz === i ? `data-wzdrop="${i}"` : ""}>${s.frame && hfWz !== i ? `<div class="sbacts"><button class="sbico" data-act="wzRegen" data-i="${i}" title="Yeniden üret" aria-label="Yeniden üret" ${wzBusy ? "disabled" : ""}>↻</button><label class="sbico" title="Kendi karemi yükle" aria-label="Kendi karemi yükle">⤒<input type="file" hidden accept="image/*" data-file="wzFrame" data-i="${i}"></label></div>` : ""}${hfWz === i ? `<div class="hfmini">🍌 Higgsfield'da üretilen görseli<br><b>buraya sürükleyin</b><br>veya Cmd+V ile yapıştırın<br><label class="btn sm" style="margin-top:10px">Dosya seç<input type="file" hidden accept="image/*" data-file="wzFrame" data-i="${i}"></label><br><button class="sm ghost" data-act="wzHFclose" style="margin-top:8px">Vazgeç</button></div>`
      : s.frame ? `<img data-blob="${s.frame}" data-act="sbView" data-i="${i}" class="zoomable" title="Büyüt">` : wzBusy ? drawLoader(esc(s.status || "çiziliyor")) : `<div class="stuck"><div class="small" style="color:#ffd27a">${s.status && s.status !== "bekliyor" ? "Bu kare yarıda kaldı" : "Kare henüz üretilmedi"}</div><div class="small muted">Sayfa yenilenmiş ya da bağlantı kopmuş olabilir.</div><button class="sm" data-act="wzRegen" data-i="${i}">↻ Kareyi üret</button>${s.prevFrame ? `<button class="sm ghost" data-act="wzUndo" data-i="${i}">Önceki kareye dön</button>` : ""}</div>`}</div>
    ${s.prevFrame && s.frame ? `<div class="row small prevrow"><img data-blob="${s.prevFrame}" class="prevthumb"><span class="muted">Önceki kare</span><div class="grow"></div><button class="sm ghost" data-act="wzUndo" data-i="${i}">Öncekine dön</button></div>` : ""}
    <div class="row" style="flex-wrap:nowrap;margin-top:8px"><b>${i + 1}. ${esc(s.title)}</b><div class="grow"></div><span class="tag">${s.dur} sn</span></div>
    <div class="row" style="gap:4px">${scoreTag(s)}<span class="small muted">${MOVES[s.move] || ""}</span></div>${s.desc ? `<div class="sbdesc">${esc(s.desc)}</div>` : ""}
    ${s.frameIssues ? `<div class="small" style="color:#ffb38a;margin-top:4px">Neden: ${esc(s.frameIssues)}</div>` : ""}${s.error ? `<div class="small" style="color:var(--bad)">${esc(s.error)}</div>` : ""}
    <div class="row small" style="flex-wrap:nowrap;margin-top:8px"><span class="muted" style="white-space:nowrap">Rozet:</span><input type="text" class="badgein" data-bind="wz.shots.${i}.claim" value="${esc(s.claim || "")}" placeholder="yok"></div>
    <div class="row" style="margin-top:6px;flex-wrap:nowrap"><input type="text" placeholder="Değiştir: ör. daha yakın çek" data-wznote="${i}" value="${esc(s.note || "")}"><button class="sm" data-act="wzRevise" data-i="${i}" ${wzBusy ? "disabled" : ""}>Değiştir</button></div>
  </div>`).join("")}</div>
  ${videoPhase ? "" : `<div class="card row gobar"><div>${!ready ? `<div style="color:var(--mut);font-weight:600">Kareler hazırlanıyor… bitince onaylayabilirsiniz.</div>` : weak ? `<div style="color:#ffb38a;font-weight:600">${weak} kare zayıf görünüyor — onaylamadan önce bakın.</div>` : `<div class="okline">Kareler onaya hazır</div>`}<div class="small muted">Onaylayınca videolar üretilir, kontrol edilir ve montajlanır.</div></div><div class="grow"></div>
    <button data-act="wzGo" ${ready ? "" : "disabled"} class="big">Onayla ve videoyu üret<small>tahmini $${e.video.toFixed(2)} · ~${e.min} dk</small></button></div>`}
  ${logDetails()}</section>`; }

let vRedo = null, vDetOpen = false;
document.addEventListener("toggle", e => { if (e.target.id === "vdet") vDetOpen = e.target.open; }, true);
function secVideo() { const w = W(); const fin = w.final || (P.isDemo ? P.exports?.[0]?.blob : null); if (!fin && !(w.stage === "video" && w.shots.some(s => s.video || /video|yarıda/.test(s.status || "")))) return "";
  const demo = P.isDemo && !w.final; const unchecked = demo ? [] : w.shots.filter(s => s.video && s.videoChecked === false); const okAll = !unchecked.length || w.userOK; const others = Object.keys(FORMATS).filter(f => f !== P.format);
  return `<section id="sec-w3" class="stsec"><h2 class="sech">Video</h2>${["videos", "edit"].includes(w.phase) ? progressHTML() : ""}
  ${fin && !wzBusy ? `<div class="finalwrap"><video data-blob="${fin}" data-poster="${w.shots[0]?.frame || ""}" controls playsinline class="finalvid" style="aspect-ratio:${(P.format || "9:16").replace(":", " / ")}"></video>
    <div>${okAll ? `<h2 style="margin-top:0">Reklam hazır ✓</h2><p class="muted">${demo ? "Örnek proje: gerçek girdilerle bu panelde üretildi." : unchecked.length ? "Kontrol edilemeyen sahneleri izleyip onayladınız." : "Kareler ve videolar otomatik kontrol edildi, en iyi kesimler seçildi ve montajlandı."}</p>`
      : `<h2 style="margin-top:0;color:#ffd27a">Reklam hazır — izleyip onaylayın</h2><div class="warnbox">${unchecked.length} sahne otomatik kontrol edilemedi (sarı işaretli). Ürün ve logonun doğru göründüğünü kendiniz kontrol edin.</div><button class="ghost" data-act="wzUserOK">İzledim, onaylıyorum</button>`}
    <div class="card dlcard"><div class="row"><b>${P.format}</b><span class="muted small">ana video</span><div class="grow"></div><button data-act="download" data-b="${fin}" data-n="${esc(fileName(P.format))}">İndir</button></div>
      ${(P.exports || []).filter(x => x.blob !== fin && x.fmt !== P.format).map(x => `<div class="row" style="margin-top:8px"><b>${x.fmt}</b><span class="muted small">${x.W}×${x.H}</span><div class="grow"></div><button class="ghost" data-act="download" data-b="${x.blob}" data-n="${esc(fileName(x.fmt))}">İndir</button></div>`).join("")}
      <label>Başka boyutta çıkar</label><div class="row">${others.map(f => `<button class="sm ghost" data-act="wzFmt" data-f="${f}">${f}</button>`).join("")}</div></div>
    ${demo ? "" : `<button class="ghost sm" data-act="wzBackBoard" style="margin-top:12px">Storyboard'a dön ve sahneleri değiştir</button>`}</div></div>` : ""}
  ${w.gate?.length && !wzBusy && !fin ? `<div class="card gatecard"><h3 style="margin:0 0 6px;color:#ffd27a">${w.gate.length} sahne onayınızı bekliyor</h3><p class="muted small" style="margin:0 0 10px">Bu yüzden montajı otomatik yapmadım. Aşağıda sorunlu sahneleri izleyin: beğenmediğinizi notla yeniden üretin ya da yine de montajlayın.</p>
    ${w.shots.map((s, i) => w.gate.includes(s.id) ? `<div class="small" style="margin:4px 0"><b>${i + 1}. ${esc(s.title)}</b> — ${s.videoChecked === false ? "otomatik kontrol edilemedi, lütfen izleyin" : `${s.videoScore}/10${s.videoIssues ? ": " + esc(s.videoIssues) : ""}`}</div>` : "").join("")}
    <div class="row" style="margin-top:10px"><button class="ghost" data-act="wzForceEdit">Yine de montajla</button></div></div>` : ""}
  <details class="wzdet" id="vdet" ${!fin || vDetOpen || vRedo != null || W().gate?.length ? "open" : ""}><summary>Sahne videoları</summary><div class="sbgrid" style="margin-top:10px;--ar:${(P.format || "9:16").replace(":", " / ")}">${w.shots.map((s, i) => `<div class="card sbcard ${(s.video && s.videoChecked === false && !w.userOK && !demo) || w.gate?.includes(s.id) ? "unchk" : ""}"><div class="sbimg">${s.video ? `<video data-blob="${s.video}" data-poster="${s.frame || ""}" muted loop playsinline controls></video>` : wzBusy && !s.error ? drawLoader(esc(s.status || "video üretiliyor") + (shotEta(s) ? ` · ${fmtEta(shotEta(s)).replace("kaldı", "")}` : ""), "camera") : s.frame ? `<img data-blob="${s.frame}">` : ""}</div>
    <div class="row" style="flex-wrap:nowrap;margin-top:8px"><b>${i + 1}. ${esc(s.title)}</b><div class="grow"></div>${s.video ? (s.videoChecked === false && !demo ? `<span class="tag warn">kontrol edilemedi</span>` : `<span class="tag ok">hazır</span>`) : `<span class="tag">${esc(s.status || "bekliyor")}</span>`}</div>
    ${s.videoIssues ? `<div class="small" style="color:#ffb38a">${esc(s.videoIssues)}</div>` : ""}${s.lastNote && s.video ? `<div class="small muted">Son notunuz: ${esc(s.lastNote)}</div>` : ""}
    ${s.video && !wzBusy && !demo ? (vRedo === i ? `<div class="redobox"><textarea id="redoNote" rows="3" placeholder="Beğenmediğiniz yerleri yazın (isteğe bağlı): ör. ayakkabının logosu bozuluyor, kamera çok hızlı, sondaki el garip duruyor…"></textarea><div class="row" style="margin-top:6px"><button class="sm" data-act="wzRedoGo" data-i="${i}">Bu notla yeniden üret</button><button class="sm ghost" data-act="wzRedoX">Vazgeç</button></div></div>` : `<button class="sm ghost" data-act="wzRedo" data-i="${i}" style="margin-top:6px">↻ Yeniden üret</button>`) : ""}
    ${s.error ? `<div class="small" style="color:var(--bad)">${esc(s.error)} <button class="sm" data-act="wzRetry" data-i="${i}">Tekrar dene</button></div>`
      : !s.video && !wzBusy && !demo ? `<div class="small" style="color:#ffd27a;margin-top:4px">Üretim yarıda kaldı (sayfa yenilenmiş ya da bağlantı kopmuş olabilir).</div><div class="row" style="margin-top:6px;gap:6px">${s.jobId ? `<button class="sm" data-act="wzResume" data-i="${i}">Kaldığı yerden devam et</button>` : ""}<button class="sm ${s.jobId ? "ghost" : ""}" data-act="wzRetry" data-i="${i}">↻ Yeniden üret</button></div>` : ""}</div>`).join("")}</div></details></section>`; }

VIEWS.w1 = () => secBrief() + secBoard() + secVideo();
VIEWS.w2 = VIEWS.w1; VIEWS.w3 = VIEWS.w1;

/* ---------- eylemler ---------- */
async function regenFrame(i, note) { const w = W(); const s = w.shots[i]; wzBusy = true; s.prevFrame = s.frame || s.prevFrame; s.frame = null; s.tries = 0; s.error = null; s.video = null; s.vtries = 0; w.stage = "board"; w.final = null; render();
  try { if (note) { s.note = note; s.status = "sahne düzenleniyor"; render();
      const out = await claudeJSON([{ type: "text", text: `${w.interp ? `Confirmed creative direction for the whole ad: ${w.interp.text} — ${w.interp.brief_en || ""}\n` : ""}Shot to revise: ${JSON.stringify({ title: s.title, desc: s.desc, move: s.move, frame_prompt: s.framePrompt, motion_prompt: s.motionPrompt })}\nClient request (any language): ${note}\nApply the client's request precisely, keep everything else. Return ONLY JSON {"title":"TR","desc":"TR one sentence","move":"${Object.keys(MOVE_EN).join("|")}","frame_prompt":"EN","motion_prompt":"EN"}` }], { system: DIRECTOR_RULES, maxTokens: 2500 });
      Object.assign(s, { title: out.title || s.title, desc: out.desc || s.desc, move: MOVE_EN[out.move] ? out.move : s.move, framePrompt: out.frame_prompt || s.framePrompt, motionPrompt: out.motion_prompt || s.motionPrompt }); }
    await makeFrame(s, wzRender); s.note = ""; } catch (e) { s.error = e.message; if (!s.frame && s.prevFrame) { s.frame = s.prevFrame; s.prevFrame = null; } toast(e.message, 7000); } finally { wzBusy = false; save(); render(); } }
async function wzSetFrame(i, file) { if (!file || !file.type.startsWith("image/")) { toast("Lütfen bir görsel dosyası seçin."); return; } const w = W(); const s = w.shots[i];
  s.prevFrame = s.frame || s.prevFrame; s.frame = await putBlob(file); s.frameScore = null; s.frameIssues = ""; s.video = null; s.vtries = 0; s.frameSource = hfWz === i ? "Higgsfield · Nano Banana" : "yüklendi"; hfWz = null; w.stage = "board"; w.final = null; save(); render(); toast(`Sahne ${i + 1} karesi değiştirildi`); }
const scrollTo = id => setTimeout(() => document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" }), 80);
Object.assign(ACTS, {
  wzPlan: async () => { const w = W(); w.brief = $("#wzBrief").value; save(); if (missingList().length) return; if (!AUTH()) return askKey(); askNotify();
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
  wzRedo: el => { vRedo = +el.dataset.i; render(); setTimeout(() => document.getElementById("redoNote")?.focus(), 50); },
  wzRedoX: () => { vRedo = null; render(); },
  wzRedoGo: el => { const i = +el.dataset.i, s = W().shots[i]; const note = (document.getElementById("redoNote")?.value || "").trim(); vRedo = null;
    Object.assign(s, { userNote: note || null, video: null, vtries: 0, error: null, videoChecked: undefined, videoIssues: "", status: "sırada" }); save(); runVideos(); },
  wzResume: el => { const s = W().shots[+el.dataset.i]; Object.assign(s, { resume: true, error: null, interrupted: false, status: "devam ediyor" }); runVideos(); },
  wzRetry: el => { const s = W().shots[+el.dataset.i]; Object.assign(s, { error: null, vtries: 0, jobId: null, resume: false, interrupted: false, status: "sırada" }); runVideos(); },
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
      wz: { stage: "brief", brief: src.wz?.brief || "", shots: [], log: [] } }); c.owner = Cloud.uid() || undefined; await DB.put("projects", c.id, c); Cloud.queue(c); projects.unshift(c); P = c; localStorage.setItem("zm-last", c.id); step = "w1"; render(); toast("Örnekten yeni proje oluşturuldu — ürünü ve tarifi kendi reklamınıza göre değiştirin."); },
});
Object.assign(FILES, {
  wzRef: async f => { await addRef(f); },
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
      for (const ws of p.wz?.shots || []) if (!ws.video && /video|sırada|notunuz/.test(ws.status || "")) { ws.status = "yarıda kaldı"; ws.interrupted = true; ch = true; }
      for (const ws of p.wz?.shots || []) if (!ws.frame && /kare|çizil|düzenleniyor/.test(ws.status || "")) { ws.status = "yarıda kaldı"; ch = true; }
      if (p.isDemo && !p.wz?.shots?.length && p.shots?.length) { ch = true;
        p.wz = { stage: "video", brief: "Lumberjack Flake Hi kış botu için Instagram Reels reklamı. Karlı çam ormanı, altın saat ışığı. Su geçirmezlik ve soft shell kumaş öne çıksın; premium ve sakin bir hava.", log: [],
          shots: p.shots.map((s, i) => ({ id: s.id, title: ["Karlı kütükte bot", "Etrafında dönüş", "Bağcık ve logo detayı", "Kara basış"][i] || `Sahne ${i + 1}`, dur: s.dur, move: s.move, productId: s.productId, people: [], claim: s.claim,
            framePrompt: s.action, motionPrompt: s.action, frame: s.startFrame, video: s.takes?.[0]?.blob, videoLen: s.takes?.[0]?.len, trimIn: s.trimIn, videoChecked: true, status: "video hazır" })) }; }
      if (ch) { DB.put("projects", p.id, p); if (!p.isDemo && p.owner) Cloud.queue(p); } } };
  const iv = setInterval(() => { if (typeof projects !== "undefined" && projects.length) { fill(); clearInterval(iv); render(); } }, 400);
})();
/* eski adım adları tek sayfaya yönlenir; menüdeki adımlar sayfadaki bölüme kaydırır */
const _render = render;
localStorage.setItem("zm-tour", "1"); document.querySelectorAll(".tourtip").forEach(x => x.remove());

DEMO_HELP.w1 = ["Örnek proje", "Gerçek girdilerle bu panelde üretilmiş bir reklam. Yukarıda ürün fotoğrafı, tarif ve platform; altında storyboard ve video. Kendi reklamınız için \"Bu örnekten kendi projemi başlat\"a basın."];
delete DEMO_HELP.w2; delete DEMO_HELP.w3;

/* ---------- kıyafet giydirme: üst / dış giyim / alt / ayakkabı / aksesuar ---------- */
const SLOTS = [["ust", "Üst", "top"], ["dis", "Dış giyim", "outerwear"], ["alt", "Alt", "bottom"], ["ayak", "Ayakkabı", "shoes"], ["aks", "Aksesuar", "accessory"]];
let openSlot = null; let slotBusy = null;
function ensureOutfit(m) { let o = outfitFor(m.id); if (!o) { o = { id: uid(), modelId: m.id, desc: "", img: null, productId: P.products.find(x => x.img)?.id || "" }; P.outfits.push(o); } o.slots ||= {}; return o; }
const slotOf = (o, k) => (o.slots ||= {})[k] ||= { imgs: [], desc: "", productId: "", title: "" };
const slotFilled = sl => !!(sl && (sl.imgs?.length || sl.productId || sl.desc?.trim()));
function hasSlots(o) { return !!o?.slots && SLOTS.some(([k]) => slotFilled(o.slots[k])); }
function slotThumb(sl) { return sl.imgs?.[0] || byId(P.products, sl.productId)?.img || null; }
function outfitText(o) { if (!hasSlots(o)) return ""; return SLOTS.filter(([k]) => slotFilled(o.slots[k])).map(([k, , en]) => { const sl = o.slots[k]; const p = byId(P.products, sl.productId);
  return `${en}: ${p ? `the advertised product "${p.name || "product"}"` : ""}${sl.title || sl.desc ? `${p ? ", " : ""}${[sl.title, (sl.desc || "").slice(0, 220)].filter(Boolean).join(" — ")}` : ""}${sl.imgs?.length ? `${p || sl.desc || sl.title ? " " : ""}(the garment exactly as in its reference photo)` : ""}`; }).join("; "); }
function outfitChanged(o) { o.img = null; const w = W(); if (w.shots.length) toast("Kıyafet değişti — storyboard'u yeniden planlayınca yeni kombin kullanılır.", 4000); }
async function makeOutfit(m, o) {
  const refs = [m.sheet || m.photo]; const parts = [];
  for (const [k, , en] of SLOTS) { const sl = o.slots?.[k]; if (!slotFilled(sl)) continue; const p = byId(P.products, sl.productId); let txt = `${en}: `;
    const add = (b, what) => { if (b && refs.length < 10) { refs.push(b); return `reference image ${refs.length}`; } return ""; };
    if (p) { const r = add(p.img); txt += `the advertised product "${p.name || "product"}"${r ? ` (${r}, keep its logo, colors and details exactly)` : ""}`; }
    for (const b of (sl.imgs || []).slice(0, 2)) { const r = add(b); if (r) txt += `${p ? " / " : ""}the garment in ${r}`; }
    if (sl.title || sl.desc) txt += ` — ${[sl.title, (sl.desc || "").slice(0, 220)].filter(Boolean).join(": ")}`;
    parts.push(txt); }
  wlog(`${m.name || "Manken"}: kombin giydiriliyor`);
  o.img = await genImage(`Full-body fashion catalog photo. Reference image 1 is the person: keep the same face, hair, body and skin tone. Dress this person in exactly these items, matching each reference's color, material, pattern and logos: ${parts.join("; ")}. Any clothing item not listed stays as in reference 1. Standing relaxed, entire body visible head to toe including shoes, seamless light grey studio background, soft even light, photoreal, vertical. No text, no watermark.`, refs.filter(Boolean), "9:16", `${m.name || "manken"} kombin`);
  save();
}
function dresser(m, mi) { const o = ensureOutfit(m);
  const box = ([k, t]) => { const sl = slotOf(o, k); const th = slotThumb(sl); const on = openSlot === `${m.id}:${k}`;
    return `<button class="slotbox ${slotFilled(sl) ? "has" : ""} ${on ? "on" : ""}" data-act="slotOpen" data-m="${m.id}" data-k="${k}">${th ? `<img data-blob="${th}">` : `<b>+</b>`}<span>${t}</span></button>`; };
  const cur = openSlot?.startsWith(m.id + ":") ? openSlot.split(":")[1] : null;
  return `<div class="dresser"><div class="dmodel">${m.sheet || m.photo ? `<img data-blob="${m.sheet || m.photo}">` : m.libUrl ? `<img src="${m.libUrl}">` : `<div class="muted small" style="padding:20px">Fotoğraf yok — tariften üretilecek</div>`}<div class="dname">${esc(m.name || "Manken " + (mi + 1))}</div></div>
    <div class="dslots">${SLOTS.map(box).join("")}</div>
    <div class="dout">${o.img ? `<img data-blob="${o.img}"><div class="small muted">Giydirilmiş hali</div>` : `<div class="small muted" style="padding:10px">${hasSlots(o) ? "Kıyafetleri seçtiniz. Önizleyebilir ya da doğrudan reklamı oluşturabilirsiniz." : "Kutucuklar boşsa manken kendi kıyafetiyle, reklamdaki ürünle görünür."}</div>`}
      ${hasSlots(o) ? `<button class="sm ${o.img ? "ghost" : ""}" data-act="dressNow" data-m="${m.id}" ${slotBusy ? "disabled" : ""}>${slotBusy === m.id ? "Giydiriliyor…" : o.img ? "↻ Yeniden giydir" : "Giydirip önizle"}<small style="display:block;font-weight:400;opacity:.8">~$0.03</small></button>` : ""}</div>
    ${cur ? slotEditor(m, o, cur) : ""}</div>`; }
function slotEditor(m, o, k) { const sl = slotOf(o, k); const t = SLOTS.find(x => x[0] === k)[1]; const prods = P.products.filter(p => p.img); const oi = P.outfits.indexOf(o); const hero = byId(P.products, sl.productId);
  return `<div class="sloted" data-sdrop="${m.id}:${k}"><div class="row"><b style="font-size:17px">${esc(m.name || "Manken")} · ${t}</b><div class="grow"></div>${slotFilled(sl) ? `<button class="sm danger" data-act="slotClear" data-m="${m.id}" data-k="${k}">Temizle</button>` : ""}<button class="sm" data-act="slotOpen" data-m="${m.id}" data-k="${k}">Tamam</button></div>
    ${hero ? `<div class="okline" style="margin-top:10px">Reklamdaki ürün giydirilecek: ${esc(hero.name || "ürün")} <button class="sm ghost" data-act="slotProd" data-m="${m.id}" data-k="${k}" data-p="${hero.id}">Kaldır</button></div>` : `
    <div class="plink" style="margin-top:12px"><input type="text" id="slotUrl" placeholder="Ürün sayfasının linkini yapıştırın — fotoğraflar, ad ve açıklama gelsin"><button class="sm" data-act="slotUrl" data-m="${m.id}" data-k="${k}" ${slotBusy ? "disabled" : ""}>${slotBusy === "url" ? "Alınıyor…" : "Linkten doldur"}</button></div>
    ${sl._blocked ? bmBox() : `<details class="bmdet"><summary>Link çalışmıyorsa (korumalı mağazalar)</summary>${bmBox()}</details>`}
    <div class="pbody2 slotbody"><div><div class="pthumbs">${(sl.imgs || []).map((b, j) => `<div class="sthumb"><img data-blob="${b}"><a data-act="slotRm" data-m="${m.id}" data-k="${k}" data-j="${j}">×</a></div>`).join("")}
        <label class="addph ${sl.imgs?.length ? "" : "big"}">${sl.imgs?.length ? "+" : `<b style="font-size:28px;color:var(--or)">+</b><br>Fotoğrafları seçin<br><span class="small muted">sürükleyin ya da Cmd+V</span>`}<input type="file" hidden multiple accept="image/*" data-file="slotImg" data-m="${m.id}" data-k="${k}"></label></div>
        ${sl.imgs?.length ? `<div class="small muted">${sl.imgs.length} fotoğraf</div>` : ""}</div>
      <div><label style="margin-top:0">Ürün adı</label><input type="text" data-bind="outfits.${oi}.slots.${k}.title" value="${esc(sl.title || "")}" placeholder="ör. Siyah deri ceket">
        <label>Açıklama <span class="muted">(isteğe bağlı)</span></label><textarea data-bind="outfits.${oi}.slots.${k}.desc" style="min-height:80px" placeholder="Renk, malzeme, kesim… ör. dar kesim, gümüş fermuarlı">${esc(sl.desc || "")}</textarea></div></div>`}
    ${prods.length && !hero ? `<div class="small muted" style="margin-top:12px">ya da reklamın ana ürünü bu parçaysa:</div><div class="chips">${prods.map(p => `<button class="chip" data-act="slotProd" data-m="${m.id}" data-k="${k}" data-p="${p.id}"><img data-blob="${p.img}" class="chipimg">${esc(p.name || "Ürün")}</button>`).join("")}</div>` : ""}
  </div>`; }
async function slotAddBlob(mid, k, blobId, title) { const o = ensureOutfit(byId(P.models, mid)); const sl = slotOf(o, k); sl.imgs.push(blobId); if (title && !sl.title) sl.title = title; outfitChanged(o); save(); render(); }
async function toJpeg(blob) { if (/jpeg|png/.test(blob.type)) return blob;
  try { const bm = await createImageBitmap(blob); const c = document.createElement("canvas"); c.width = bm.width; c.height = bm.height; c.getContext("2d").drawImage(bm, 0, 0); return await new Promise(r => c.toBlob(r, "image/jpeg", 0.92)); } catch { return blob; } }
async function grab(url, referer) { const r = await fetch(S.proxy + "/grab", { method: "POST", headers: { ...AH(), "content-type": "application/json" }, body: JSON.stringify({ url, referer: referer || "" }) });
  const ct = r.headers.get("content-type") || ""; if (ct.startsWith("image/")) return { blob: await toJpeg(await r.blob()) };
  const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error || "Link açılamadı"); return j; }
async function slotFromUrl(mid, k, url) {
  url = (url || "").trim(); if (!/^https?:\/\//i.test(url)) { toast("Geçerli bir link yapıştırın (https://…)"); return; } if (!AUTH()) return askKey();
  slotBusy = "url"; render(); const o = ensureOutfit(byId(P.models, mid)); const sl = slotOf(o, k);
  try { const r = await fetchFromLink(url); for (const bl of r.blobs) sl.imgs.push(await putBlob(await toJpeg(bl)));
    if (r.title && !sl.title) sl.title = r.title; if (r.description && !sl.desc) sl.desc = r.description; sl.link = url; outfitChanged(o); save();
    toast(r.blobs.length ? `${r.blobs.length} fotoğraf${r.title ? ", ad" : ""}${r.description ? " ve açıklama" : ""} eklendi` : "Ad/açıklama alındı ama fotoğraf indirilemedi — fotoğrafı kopyalayıp Cmd+V yapın.", 6000); }
  catch (e) { sl._blocked = true; toast(e.message + " 'ZM'ye gönder' düğmesini kullanın ya da fotoğrafı kopyalayıp Cmd+V yapın.", 9000); }
  finally { slotBusy = null; render(); } }
Object.assign(ACTS, {
  slotOpen: el => { const key = `${el.dataset.m}:${el.dataset.k}`; openSlot = openSlot === key ? null : key; render(); },
  slotProd: el => { const o = ensureOutfit(byId(P.models, el.dataset.m)); const sl = slotOf(o, el.dataset.k); sl.productId = sl.productId === el.dataset.p ? "" : el.dataset.p;
    if (sl.productId) for (const [k] of SLOTS) if (k !== el.dataset.k && o.slots[k]?.productId === sl.productId) o.slots[k].productId = "";
    outfitChanged(o); save(); render(); },
  slotRm: el => { const o = ensureOutfit(byId(P.models, el.dataset.m)); slotOf(o, el.dataset.k).imgs.splice(+el.dataset.j, 1); outfitChanged(o); save(); render(); },
  slotClear: el => { const o = ensureOutfit(byId(P.models, el.dataset.m)); o.slots[el.dataset.k] = { imgs: [], desc: "", productId: "", title: "" }; outfitChanged(o); save(); render(); },
  slotUrl: el => slotFromUrl(el.dataset.m, el.dataset.k, $("#slotUrl")?.value),
  dressNow: async el => { const m = byId(P.models, el.dataset.m); const o = ensureOutfit(m); if (!AUTH()) return askKey(); slotBusy = m.id; render();
    try { if (!m.sheet && !m.photo && m.libUrl) m.sheet = await fetchToBlob(m.libUrl); if (!m.sheet && !m.photo) throw new Error("Önce mankenin fotoğrafı olmalı (ya da hazır manken seçin)."); await makeOutfit(m, o); }
    catch (e) { toast(e.message, 7000); } finally { slotBusy = null; save(); render(); } },
});
Object.assign(FILES, { slotImg: async (f, el) => { const o = ensureOutfit(byId(P.models, el.dataset.m)); slotOf(o, el.dataset.k).imgs.push(await putBlob(f)); outfitChanged(o); } });
/* kıyafet kutusuna yapıştırma ve sürükleme (dosya ya da başka sekmeden görsel) */
document.addEventListener("paste", e => { if (!openSlot || step !== "w1" || e.target.id === "slotUrl" && (e.clipboardData?.getData("text") || "").startsWith("http")) return;
  const it = [...(e.clipboardData?.items || [])].find(x => x.type.startsWith("image/")); const [mid, k] = openSlot.split(":");
  if (it) { e.preventDefault(); putBlob(it.getAsFile()).then(b => slotAddBlob(mid, k, b)); return; }
  const t = (e.clipboardData?.getData("text") || "").trim(); if (/^https?:\/\//.test(t) && e.target.tagName !== "INPUT") { e.preventDefault(); slotFromUrl(mid, k, t); } });
document.addEventListener("dragover", e => { const z = e.target.closest?.("[data-sdrop]"); if (z) { e.preventDefault(); z.classList.add("over"); } });
document.addEventListener("dragleave", e => { const z = e.target.closest?.("[data-sdrop]"); if (z) z.classList.remove("over"); });
document.addEventListener("drop", async e => { const z = e.target.closest?.("[data-sdrop]"); if (!z) return; e.preventDefault(); e.stopPropagation(); const [mid, k] = z.dataset.sdrop.split(":");
  const files = [...e.dataTransfer.files].filter(f => f.type.startsWith("image/"));
  if (files.length) { for (const f of files) await slotAddBlob(mid, k, await putBlob(f)); return; }
  const u = (e.dataTransfer.getData("text/uri-list") || e.dataTransfer.getData("text/plain") || "").split("\n")[0].trim(); if (u) slotFromUrl(mid, k, u); }, true);
document.addEventListener("change", e => { const t = e.target; if (/^outfits\.\d+\.slots\./.test(t.dataset.bind || "")) { const o = P.outfits[+t.dataset.bind.split(".")[1]]; if (o) { o.img = null; save(); } } });

/* =====================================================================
   Soru yönlendirmeli sihirbaz: her adım ayrı sayfa, sol menüden yönetilir.
   Yanıtlar hangi adımların açık olacağını belirler.
   ===================================================================== */
const Q = () => (P.q ||= { models: null, logo: null, music: null, ref: null });
const QUESTIONS = [
  ["models", "Videoda insan / manken olacak mı?", ["Evet, mankenli", "Ürünü bir kişi kullansın ya da giysin"], ["Hayır", "Sadece ürün çekimleri"]],
  ["logo", "Logo, slogan ya da kapanış kartı eklensin mi?", ["Evet", "Marka logosu, slogan, alt bilgi"], ["Hayır", "Logosuz, sade video"]],
  ["music", "Müzik eklemek istiyor musunuz?", ["Evet, dosyam var", "MP3 / WAV yükleyeceğim"], ["Hayır", "Video sessiz olsun"]],
  ["ref", "Örnek aldığınız reklam videoları var mı?", ["Evet", "Bir ya da birkaç video yükleyeceğim"], ["Hayır", "Yapay zekâ kendisi kurgulasın"]],
];
const qDone = () => !!P.platform && QUESTIONS.every(([k]) => Q()[k] !== null && Q()[k] !== undefined);
const prodDone = () => P.products.some(p => p.img) && !!(W().brief || "").trim();
const prodsOK = () => P.products.some(p => p.img);
const briefOK = () => { const w = W(); return !!(w.brief || "").trim() && (!!(w.interp && w.interp.for === w.brief) || w.shots.length > 0 || !!P.isDemo); };
const isMainProd = (p, i) => P.products.some(x => x.main === true) ? p.main === true : i === 0;
function stepList() { const q = Q(), w = W(); const qd = qDone(), pd = prodDone(); const boardOK = w.stage === "video" || !!w.final || (w.shots.length > 0 && w.shots.every(s => s.frame)) || (P.isDemo && P.exports?.length);
  return [
    { k: "w1", t: "Sorular", on: true, done: qd },
    { k: "s_prod", t: "Ürünler", on: true, lock: !qd, done: prodsOK() },
    { k: "s_brief", t: "Reklamı anlatın", on: true, lock: !qd || !prodsOK(), done: briefOK() },
    { k: "s_models", t: "Manken", on: q.models === true, lock: !qd, done: P.models.length > 0 },
    { k: "s_logo", t: "Logo ve kapanış", on: q.logo === true, lock: !qd, done: !!(P.logo || P.logo2) },
    { k: "s_music", t: "Müzik", on: q.music === true, lock: !qd, done: !!P.music },
    { k: "s_ref", t: "Örnek reklam", on: q.ref === true, lock: !qd, done: refList().length > 0 },
    { k: "w2", t: "Storyboard", on: true, lock: !qd || !prodsOK() || !briefOK(), done: !!w.shots.length && w.shots.every(s => s.frame) },
    { k: "w3", t: "Video", on: true, lock: !boardOK, done: !!(w.final || (P.isDemo && P.exports?.length)) },
    { k: "s_cost", t: "Maliyet", on: typeof CMODE !== "undefined" && CMODE && !P.isDemo, done: false },
  ]; }
const openSteps = () => stepList().filter(s => s.on);
function nextStep(cur, dir = 1) { const l = openSteps(); const i = l.findIndex(s => s.k === cur); return l[i + dir]?.k || null; }
renderTop = function () {
  $("#curProj").innerHTML = P && step !== "home" ? `<span class="muted">Açık proje:</span> <b>${esc(P.name)}</b>` : "";
  $("#myProj").classList.toggle("on", step === "home");
  let n = 0;
  $("#steps").innerHTML = `<a data-step="home" class="${step === "home" ? "on" : ""}"><b>📁</b>Projelerim</a>` + (P && step !== "home" ? `<div class="navproj">${esc(P.name)}</div>`
    + stepList().map(s => { if (!s.on) return `<a class="off" title="Sorulara göre kapalı"><b>–</b>${s.t}<span class="navoff">kapalı</span></a>`; n++;
        if (s.lock) return `<a class="off lock" title="Önceki adımları tamamlayın"><b>${n}</b>${s.t} <span>🔒</span></a>`;
        return `<a data-step="${s.k}" class="${s.k === step ? "on" : ""} ${s.done ? "done" : ""}"><b>${s.done && s.k !== step ? "✓" : n}</b>${s.t}</a>`; }).join("") : "");
  updateCost();
};
const navBar = (cur, okNext = true, nextLabel) => { const pv = nextStep(cur, -1), nx = nextStep(cur, 1);
  return `<div class="card row gobar">${pv ? `<button class="ghost" data-step="${pv}">← Geri</button>` : ""}<div class="grow"></div>
    ${nx ? `<button class="big" data-step="${nx}" ${okNext ? "" : "disabled"}>${nextLabel || "Devam"} →<small>${stepList().find(s => s.k === nx).t}</small></button>` : ""}</div>`; };
const stepHead = (t, sub) => { const w = String(t).trim().split(/\s+/); const last = w.pop(); return `<div class="kicker">+ ADIM ${String(openSteps().findIndex(x => x.k === step) + 1).padStart(2, "0")} / ${String(openSteps().length).padStart(2, "0")}</div><h1>${w.length ? w.join(" ") + " " : ""}<span class="hl">${last}</span></h1>${sub ? `<p class="sub">${sub}</p>` : ""}`; };
const RATIO_ICON = { "9:16": [9, 15], "4:5": [11, 14], "16:9": [17, 10], "1:1": [13, 13] };
const ratioIcon = f => { const [w, h] = RATIO_ICON[f] || [13, 13]; return `<svg aria-hidden="true" width="20" height="18" viewBox="0 0 20 18" style="flex:none"><rect x="${(20 - w) / 2}" y="${(18 - h) / 2}" width="${w}" height="${h}" rx="1.5" fill="none" stroke="currentColor" stroke-width="1.6"/></svg>`; };

VIEWS.w1 = () => { const q = Q(); const curQ = QUICK.find(([pk, ik]) => P.platform === pk && P.placement === ik);
  return stepHead("Birkaç soru", "Yanıtlarınıza göre sadece gereken adımlar açılır; diğerleri soldaki menüde kapalı görünür. Yanıtları istediğiniz zaman değiştirebilirsiniz.")
  + `<div class="card qcard"><div class="qt"><span class="qn">1</span>Reklam nerede yayınlanacak?</div><div class="chips">${QUICK.map(([pk, ik, t]) => { const f = PLATFORMS[pk].items.find(x => x[0] === ik)[2]; return `<button class="chip ${curQ && curQ[0] === pk && curQ[1] === ik ? "on" : ""}" data-act="setPlace" data-p="${pk}" data-i="${ik}">${PLAT_ICONS[pk] ? `<span class="plico" style="--ico:url(platform-icons/${pk}.png)"></span>` : ""}${t}<small>${ratioIcon(f)}${f}</small></button>`; }).join("")}</div>
    <div class="qt" style="margin-top:16px;font-size:15px">Video kaç saniye olsun?</div><div class="chips">${[10, 15, 20, 30].map(d => `<button class="chip ${P.duration == d ? "on" : ""}" data-act="setDur" data-v="${d}">${d} sn</button>`).join("")}</div></div>`
  + `<div class="qgrid">` + QUESTIONS.map(([k, t, yes, no], i) => `<div class="card qcard"><div class="qt"><span class="qn">${i + 2}</span>${t}</div><div class="choice">
      <button data-act="qset" data-k="${k}" data-v="1" class="${q[k] === true ? "on" : ""}"><b>${yes[0]}</b><small>${yes[1]}</small></button>
      <button data-act="qset" data-k="${k}" data-v="0" class="${q[k] === false ? "on" : ""}"><b>${no[0]}</b><small>${no[1]}</small></button></div></div>`).join("") + `</div>`
  + (qDone() ? "" : `<div class="small muted" style="margin:-4px 0 12px">Devam etmek için tüm soruları yanıtlayın.</div>`) + navBar("w1", qDone()); };

VIEWS.s_prod = () => { const w = W(); if (!P.products.length) { P.products.push({ id: uid(), name: "", desc: "", img: null, imgs: [], cutout: null, claims: [] }); save(); }
  return stepHead("Ürün ve tarif", "Reklamı yapılacak ürünün fotoğrafını yükleyin ve reklamı birkaç cümleyle anlatın.")
  + `<div class="card"><div class="qt">Ürün fotoğrafı</div><div class="small muted" style="margin-bottom:10px">Aynı ürünün birkaç açısını aynı kutuya ekleyebilirsiniz. Farklı bir ürün için "+ Başka ürün".</div>
    <div class="prodrow">${P.products.map((p, i) => `<div class="prodtile"><label class="logobox drop" data-pdrop="${i}">${p.img ? `<img data-blob="${p.img}">` : `<span><b style="font-size:34px;color:var(--or)">+</b><br>Fotoğrafı bırakın<br>ya da seçin</span>`}<input type="file" hidden multiple accept="image/*" data-file="slotProduct" data-i="${i}"></label>
      <div class="small muted ptitle">${p.img ? `${esc(p.name || "Ürün " + (i + 1))}${(p.imgs?.length || 1) > 1 ? ` · ${p.imgs.length} açı` : ""}` : ""}${P.products.length > 1 ? ` <a class="rm" data-act="wzDelProd" data-i="${i}">kaldır</a>` : ""}</div></div>`).join("")}
      ${P.products.some(p => p.img) ? `<button class="addtile" data-act="wzAddProd">+ Başka ürün</button>` : ""}</div></div>
  <div class="card"><div class="qt">Reklamı anlatın</div>
    <textarea id="wzBrief" style="min-height:110px" placeholder="Nerede geçsin, nasıl bir hava olsun, ürünün hangi özelliği öne çıksın? Birkaç cümle yeterli.">${esc(w.brief || "")}</textarea>
    <div class="row small" style="margin-top:6px"><span class="muted">Örnek:</span>${EX_BRIEFS.map(([t], k) => `<button class="sm ghost" data-act="wzEx" data-i="${k}">${t}</button>`).join("")}</div>
    <div class="grid" style="margin-top:6px"><div><label>Marka <span class="muted">(boşsa yapay zekâ üründen okur)</span></label>${inp("brand", P.brand, "ör. Lumberjack")}</div><div><label>Proje adı</label>${inp("name", P.name)}</div></div>
    <div class="small muted" style="margin-top:10px">Videodaki rozet yazıları (ör. "Su geçirmez") tarifinizden otomatik çıkarılır; storyboard'da düzeltebilirsiniz.</div></div>
  <div id="wzCheck" class="small" style="margin:-4px 0 10px">${checkHTML()}</div></div></div>` + navBar("s_prod", prodDone()); };

VIEWS.s_models = () => stepHead("Manken", "Hazır mankenlerden seçin ya da kendi mankeninizi ekleyin. Kıyafetleri mankenin yanındaki kutucuklardan verin.")
  + `<div class="card">${panelModels(true)}</div>` + navBar("s_models");
VIEWS.s_logo = () => stepHead("Logo ve kapanış", "Logoyu yükleyin, yerini ve büyüklüğünü önizlemede görün.") + `<div class="card">${panelLogo()}</div>` + navBar("s_logo");
VIEWS.s_music = () => stepHead("Müzik", "") + `<div class="card">${panelMusic()}</div>` + navBar("s_music");
VIEWS.s_ref = () => stepHead("Örnek reklam", "") + `<div class="card">${panelRef()}</div>` + navBar("s_ref");

function summaryCard() { const q = Q(); const plc = QUICK.find(([pk, ik]) => P.platform === pk && P.placement === ik);
  const row = (t, v, k) => `<div class="row sumrow"><span class="muted">${t}</span><div class="grow"></div><b>${v}</b>${k ? `<button class="sm ghost" data-step="${k}">Değiştir</button>` : ""}</div>`;
  return `<div class="card"><div class="qt">Özet</div>
    ${row("Yayın yeri", `${plc ? plc[2] : "-"} · ${P.format} · ${P.duration} sn`, "w1")}
    ${row("Ürün", P.products.filter(p => p.img).map(p => esc(p.name || "ürün")).join(", ") || "-", "s_prod")}
    ${row("Manken", q.models ? (P.models.map(m => esc(m.name || "manken")).join(", ") || "seçilmedi") : "yok", q.models ? "s_models" : "w1")}
    ${row("Logo", q.logo ? (P.logo || P.logo2 ? "eklendi" : "eklenmedi") : "yok", q.logo ? "s_logo" : "w1")}
    ${row("Müzik", q.music ? (P.music ? "eklendi" : "eklenmedi") : "yok", q.music ? "s_music" : "w1")}
    ${row("Örnek reklam", q.ref ? (refList().length ? `${refList().length} video` : "eklenmedi") : "yok", q.ref ? "s_ref" : "w1")}
    <details style="margin-top:12px"><summary>Gelişmiş: yapay zekâ modelleri</summary><div style="margin-top:10px">${panelAdv()}</div></details></div>`; }
VIEWS.w2 = () => { const w = W();
  if (!w.shots.length && !wzBusy && !w.log[0]?.msg.startsWith("Hata")) return stepHead("Storyboard", "Her şey hazırsa yapay zekâ yönetmen sahneleri planlar, her sahnenin karesini üretir ve kontrol eder (~1–2 dk, kare başı birkaç sent).")
    + summaryCard() + `<div class="card row gobar"><button class="ghost" data-step="${nextStep("w2", -1)}">← Geri</button><div class="grow"></div>${Q().models && !P.models.length ? `<span style="color:#ffb38a">Manken adımında en az bir manken seçin.</span>` : ""}<button class="big" data-act="wzPlan2" ${prodDone() && !(Q().models && !P.models.length) ? "" : "disabled"}>Storyboard'u hazırla →<small>önce kareleri görüp onaylayacaksınız</small></button></div>`;
  return stepHead("Storyboard", "") + staleBanner() + secBoard().replace('<h2 class="sech">Storyboard</h2>', "") + (w.shots.length && !wzBusy ? `<div class="row" style="margin-top:6px;gap:8px"><button class="sm" data-act="sbRebuild">↻ Yeni prompt ile storyboard'u baştan oluştur</button><button class="sm ghost danger" data-act="sbClear">Kareleri sil</button></div>` : ""); };
VIEWS.w3 = () => { const v = secVideo(); return stepHead("Video", "") + (v ? v.replace('<h2 class="sech">Video</h2>', "") : `<div class="card">Önce storyboard'u onaylayın. <button class="sm" data-step="w2">Storyboard'a git</button></div>`); };

Object.assign(ACTS, {
  qset: el => { const q = Q(); q[el.dataset.k] = el.dataset.v === "1"; if (el.dataset.k === "models") { P.useModels = q.models; if (!q.models) unapprove(); } save(); render(); },
  wzPlan2: () => { const w = W(); if (!prodDone()) return; if (!AUTH()) return askKey(); askNotify(); if (w.shots.length && !confirm("Mevcut storyboard ve video silinip yeniden planlansın mı?")) return; w.shots = []; w.final = null; w.stage = "brief"; runBoard(); render(); },
  wzReplan2: () => { if (!confirm("Storyboard baştan planlansın mı? Mevcut kareler silinir.")) return; const w = W(); w.shots = []; w.final = null; w.stage = "brief"; save(); runBoard(); render(); },
  wzEx: el => { const t = $("#wzBrief"); const ex = EX_BRIEFS[+el.dataset.i][1]; if (t.value.trim() && !confirm("Yazdığınız tarif örnekle değiştirilsin mi?")) return; t.value = ex; W().brief = ex; save(); render(); },
  setPlace: el => { const it = PLATFORMS[el.dataset.p].items.find(x => x[0] === el.dataset.i); P.platform = el.dataset.p; P.placement = it[0]; P.format = it[2]; if (!P.q?.durSet) P.duration = it[3]; save(); render(); },
  setDur: el => { P.duration = +el.dataset.v; Q().durSet = true; save(); render(); },
});
document.addEventListener("input", e => { if (e.target.id !== "wzBrief") return; const ok = prodDone(); const b = document.querySelector(".gobar .big[data-step]"); if (b) b.disabled = !ok; const c = $("#wzCheck"); if (c) c.innerHTML = checkHTML(); renderTop(); });

/* eski projeler için soruları mevcut içerikten doldur; demo için de */
function inferQ(p) { if (p.q) return false; const has = p.wz?.shots?.length || p.isDemo; p.q = has ? { models: !!p.useModels, logo: !!(p.logo || p.logo2), music: !!p.music, ref: !!(p.wz?.refs?.length || p.wz?.refFrames?.length) } : { models: null, logo: null, music: null, ref: null };
  if (has && !p.platform) { p.platform = "instagram"; p.placement = p.format === "9:16" ? "reels" : "post"; } return true; }
let lastStep = null;
render = function () { if (P) { inferQ(P); const s = stepList().find(x => x.k === step); if (s && (!s.on || s.lock)) step = s.on ? "w1" : (nextStep(step, -1) || "w1"); }
  _render(); if (step !== lastStep) { window.scrollTo(0, 0); lastStep = step; } };
(function () { const iv = setInterval(() => { if (typeof projects !== "undefined" && projects.length) { clearInterval(iv); for (const p of projects) if (inferQ(p)) DB.put("projects", p.id, p); render(); } }, 450); })();
DEMO_HELP.w1 = ["Örnek proje", "Gerçek girdilerle bu panelde üretilmiş bir reklam. Soldaki menüden adımları gezebilirsiniz; video adımında sonucu görürsünüz. Kendi reklamınız için \"Bu örnekten kendi projemi başlat\"a basın."];
DEMO_HELP.w3 = ["Sonuç", "Bu örnek projenin bitmiş reklamı. Soldaki menüden diğer adımlara bakabilirsiniz."];

/* ---------- ürün kartları: çoklu fotoğraf, ad, açıklama, linkten doldurma ---------- */
let prodBusy = null, activeProd = 0;
const newProd = () => ({ id: uid(), name: "", desc: "", img: null, imgs: [], cutout: null, claims: [] });
function prodCard(p, i) { const imgs = p.imgs?.length ? p.imgs : (p.img ? [p.img] : []);
  return `<div class="card pcard2" data-pdrop="${i}" data-pfocus="${i}">
    <div class="row" style="flex-wrap:nowrap"><div class="qt" style="margin:0"><span class="qn">${i + 1}</span>${esc(p.name || "Ürün " + (i + 1))}</div><div class="grow"></div>${P.products.length > 1 ? `<button class="sm ${isMainProd(p, i) ? "mainon" : "ghost"}" data-act="prodRole" data-i="${i}" title="Ana ürünler reklamın odağıdır; diğerleri yan ürün olarak görünür">${isMainProd(p, i) ? "★ Ana ürün" : "☆ Yan ürün"}</button>` : ""}${P.products.length > 1 ? `<button class="sm danger" data-act="wzDelProd" data-i="${i}">Ürünü kaldır</button>` : ""}</div>
    <div class="plink"><input type="text" id="plink${i}" placeholder="Ürün sayfasının linkini yapıştırın — fotoğraflar ve ad otomatik gelsin"><button class="sm" data-act="prodLink" data-i="${i}" ${prodBusy !== null ? "disabled" : ""}>${prodBusy === i ? "Alınıyor…" : "Linkten doldur"}</button></div>
    ${p._blocked ? bmBox() : `<details class="bmdet"><summary>Link çalışmıyorsa (korumalı mağazalar)</summary>${bmBox()}</details>`}
    <div class="pbody2">
      <div class="pgal">${imgs.length ? `<div class="pmain"><img data-blob="${imgs[0]}"></div>` : ""}
        <div class="pthumbs">${imgs.map((b, j) => `<div class="sthumb ${j === 0 ? "main" : ""}"><img data-blob="${b}" data-act="prodMain" data-i="${i}" data-j="${j}" title="Ana fotoğraf yap"><a data-act="rmAngle" data-i="${i}" data-j="${j}">×</a></div>`).join("")}
          <label class="addph ${imgs.length ? "" : "big"}">${imgs.length ? "+" : `<b style="font-size:30px;color:var(--or)">+</b><br>Fotoğrafları seçin<br><span class="small muted">ya da buraya sürükleyin · Cmd+V</span>`}<input type="file" hidden multiple accept="image/*" data-file="slotProduct" data-i="${i}"></label></div>
        ${imgs.length ? `<div class="small muted">${imgs.length} fotoğraf · ilki ana fotoğraf (başka birine tıklayıp ana yapabilirsiniz)</div>` : ""}</div>
      <div class="pfields"><label style="margin-top:0">Ürün adı</label>${inp(`products.${i}.name`, p.name, "ör. Lumberjack Flake Hi bot")}
        <label>Açıklama <span class="muted">(isteğe bağlı)</span></label><textarea data-bind="products.${i}.desc" style="min-height:96px" placeholder="Malzeme, renk, öne çıkan özellikler… ör. su geçirmez soft shell kumaş, kaymaz taban">${esc(p.desc || "")}</textarea></div>
    </div></div>`; }
VIEWS.s_prod = () => { if (!P.products.length) { P.products.push(newProd()); save(); }
  return stepHead("Ürünler", "Ürünü fotoğraflarıyla ekleyin ya da ürün sayfasının linkini yapıştırın. Birden fazla ürün eklerseniz reklamın odağı olacakları ★ Ana ürün yapın; diğerleri yan ürün olarak görünür.")
  + `<div class="prodgrid">` + P.products.map(prodCard).join("") + `<button class="addprod" data-act="wzAddProd"><b>+</b>Başka ürün ekle</button></div>`
  + navBar("s_prod", prodsOK()); };
async function fetchFromLink(url) {
  let j = await grab(url); if (j.blob) return { title: "", description: "", blobs: [j.blob], found: 1, failed: 0 };
  if (isBlockedTitle(j.title)) throw Object.assign(new Error("Bu mağaza otomatik okumayı engelliyor."), { blocked: true });
  const blobs = []; let failed = 0;
  for (const u of (j.images || []).slice(0, 10)) { if (blobs.length >= 6) break; try { const g = await grab(u, url); if (g.blob && g.blob.size > 3000) blobs.push(g.blob); else failed++; } catch { failed++; } }
  return { title: (j.title || "").replace(/\s*[|\-–]\s*[^|\-–]*$/, "").trim() || j.title || "", description: j.description || "", blobs, found: (j.images || []).length, failed };
}
async function prodFromLink(i, url) { url = (url || "").trim(); if (!/^https?:\/\//i.test(url)) { toast("Geçerli bir link yapıştırın (https://…)"); return; } if (!AUTH()) return askKey();
  prodBusy = i; render(); const p = P.products[i];
  try { let j = await grab(url); let added = 0;
    if (j.blob) { p.imgs ||= []; p.imgs.push(await putBlob(j.blob)); added = 1; }
    else { if (isBlockedTitle(j.title)) throw Object.assign(new Error("Bu mağaza otomatik okumayı engelliyor."), { blocked: true });
      if (j.description && !p.desc) p.desc = j.description;
      if (j.title && !p.name) p.name = j.title.replace(/\s*[|\-–].*$/, "").trim() || j.title; p.link = url;
      let failed = 0; for (const u of (j.images || []).slice(0, 10)) { if (added >= 6) break; try { const g = await grab(u, url); if (g.blob && g.blob.size > 3000) { p.imgs ||= []; p.imgs.push(await putBlob(g.blob)); added++; } else failed++; } catch { failed++; } }
      p._grabInfo = { found: (j.images || []).length, failed };
      if (!added && !j.title) throw new Error("Bu sayfadan ürün bilgisi alınamadı."); if (!added) p._blocked = true; }
    p.img = p.imgs?.[0] || null; p.cutout = null; save();
    toast(added ? `${added} fotoğraf${j.title ? " ve ürün adı" : ""} eklendi` : (p._grabInfo?.found ? `Ürün adı alındı; sayfada ${p._grabInfo.found} görsel bulundu ama site indirilmesine izin vermedi.` : "Ürün adı alındı ama sayfada ürün fotoğrafı bulunamadı (site fotoğrafları sonradan yüklüyor olabilir).") + " Fotoğrafa sağ tıklayıp 'Resmi Kopyala' deyin ve burada Cmd+V yapın.", 6000); }
  catch (e) { p._blocked = true; toast(e.message + " Aşağıdaki 'ZM'ye gönder' düğmesini kullanın ya da fotoğrafı kopyalayıp Cmd+V yapın.", 9000); }
  finally { prodBusy = null; render(); } }
Object.assign(ACTS, {
  prodLink: el => prodFromLink(+el.dataset.i, $(`#plink${el.dataset.i}`)?.value),
  prodMain: el => { const p = P.products[+el.dataset.i]; const j = +el.dataset.j; if (!p.imgs?.length || !j) return; const [b] = p.imgs.splice(j, 1); p.imgs.unshift(b); p.img = b; p.cutout = null; save(); render(); },
  wzAddProd: () => { P.products.push(newProd()); activeProd = P.products.length - 1; save(); render(); },
});
document.addEventListener("click", e => { const c = e.target.closest?.("[data-pfocus]"); if (c) activeProd = +c.dataset.pfocus; }, true);
document.addEventListener("paste", e => { if (step !== "s_prod" || !P) return; const t = e.target;
  const it = [...(e.clipboardData?.items || [])].filter(x => x.type.startsWith("image/"));
  if (it.length) { e.preventDefault(); const i = Math.min(activeProd, P.products.length - 1); (async () => { const p = P.products[i]; p.imgs ||= p.img ? [p.img] : []; for (const x of it) p.imgs.push(await putBlob(x.getAsFile())); p.img = p.imgs[0]; save(); render(); })(); return; }
  const txt = (e.clipboardData?.getData("text") || "").trim();
  if (/^https?:\/\//.test(txt) && !(t.tagName === "TEXTAREA" || (t.tagName === "INPUT" && !/^plink/.test(t.id)))) { e.preventDefault(); const i = /^plink/.test(t.id) ? +t.id.slice(5) : Math.min(activeProd, P.products.length - 1); prodFromLink(i, txt); } });
document.addEventListener("drop", e => { const z = e.target.closest?.("[data-pdrop]"); if (!z || step !== "s_prod") return; if ([...e.dataTransfer.files].some(f => f.type.startsWith("image/"))) return;
  const u = (e.dataTransfer.getData("text/uri-list") || e.dataTransfer.getData("text/plain") || "").split("\n")[0].trim(); if (/^https?:\/\//.test(u)) { e.preventDefault(); e.stopImmediatePropagation(); prodFromLink(+z.dataset.pdrop, u); } }, true);

/* ---------- korumalı siteler için: tarayıcı düğmesi (yer imi) ile üründen gönderme ---------- */
window.name = "zmvideo";
let BM_HREF = "#"; fetch("bm.js?v=2").then(r => r.text()).then(t => { BM_HREF = "javascript:" + encodeURIComponent(t.replace(/\n/g, "")); document.querySelectorAll("a.bmlink").forEach(a => a.href = BM_HREF); });
const isBlockedTitle = t => /captcha|kontrol ediliyor|just a moment|attention required|access denied|erişim engellendi|robot|security check|güvenlik kontrolü|cloudflare/i.test(t || "");
const bmBox = () => `<div class="bmbox"><div><b>Bazı mağazalar (ör. Instreet) otomatik okumayı engeller.</b> Onlar için tarayıcı düğmesini bir kez kurun:</div>
  <ol><li>Bu turuncu düğmeyi tarayıcınızın yer imleri çubuğuna sürükleyin <span class="muted">(çubuk görünmüyorsa Cmd+Shift+B)</span>: <a class="bmlink" href="${BM_HREF}" onclick="event.preventDefault();toast('Bu düğmeye burada değil, yer imleri çubuğuna sürükleyip ürün sayfasında tıklayın.')">⭐ ZM'ye gönder</a></li>
  <li>Mağazada ürün sayfasını açın ve yer imlerindeki <b>ZM'ye gönder</b>'e tıklayın.</li><li>Ürünün adı ve fotoğrafları bu sekmeye gelir.</li></ol></div>`;
async function importProduct(d) {
  if (P && openSlot && step === "s_models") { const [mid, k] = openSlot.split(":"); const o = ensureOutfit(byId(P.models, mid)); const sl = slotOf(o, k); slotBusy = "url"; render(); let n = 0;
    for (const it of d.items.slice(0, 10)) { if (n >= 6) break; try { let blob = null; if (typeof it.data === "string" && it.data.startsWith("data:image/")) blob = await (await fetch(it.data)).blob(); else if (it.url) blob = (await grab(it.url, d.page)).blob; if (blob && blob.size > 3000) { sl.imgs.push(await putBlob(await toJpeg(blob))); n++; } } catch { } }
    if (d.title && !sl.title) sl.title = String(d.title).replace(/\s*[|\-–].*$/, "").trim() || d.title; if (d.description && !sl.desc) sl.desc = d.description; sl.link = d.page; sl._blocked = false; outfitChanged(o); slotBusy = null; save(); render(); window.focus();
    toast(`Kıyafet eklendi: ${n} fotoğraf${d.description ? " ve açıklama" : ""}.`, 5000); return; }
  if (!P) { toast("Önce bir proje açın, sonra ZM'ye gönder'e tekrar basın.", 6000); return; }
  let i = Math.min(activeProd, P.products.length - 1); if (i < 0 || P.products[i].img) { P.products.push(newProd()); i = P.products.length - 1; }
  const p = P.products[i]; if (d.description && !p.desc) p.desc = d.description; if (d.title && !p.name) p.name = String(d.title).replace(/\s*[|\-–].*$/, "").trim() || d.title; p.link = d.page; p.imgs ||= [];
  step = "s_prod"; prodBusy = i; render(); let added = 0;
  for (const it of d.items.slice(0, 10)) { if (added >= 8) break;
    try { let blob = null; if (typeof it.data === "string" && it.data.startsWith("data:image/")) blob = await (await fetch(it.data)).blob(); else if (it.url) { const g = await grab(it.url, d.page); blob = g.blob; }
      if (blob && blob.size > 3000) { p.imgs.push(await putBlob(await toJpeg(blob))); added++; } } catch { } }
  p.img = p.imgs[0] || null; p.cutout = null; prodBusy = null; activeProd = i; save(); render(); window.focus();
  toast(added ? `${esc(p.name || "Ürün")}: ${added} fotoğraf eklendi. Fazlaları × ile silebilirsiniz.` : "Ürün adı geldi ama fotoğraflar indirilemedi; fotoğrafa sağ tıklayıp Kopyala → burada Cmd+V yapın.", 7000); }
/* yer iminden gelen veri: panel zaten başka bir sekmede açıksa oraya aktar, bu sekmeyi kapat */
const TAB_ID = uid(); const zbc = "BroadcastChannel" in window ? new BroadcastChannel("zm-video") : null;
if (zbc) zbc.onmessage = ev => { const m = ev.data || {};
  if (m.type === "relay" && m.from !== TAB_ID) zbc.postMessage({ type: "relay-ack", to: m.from, from: TAB_ID, nonce: m.nonce });
  if (m.type === "relay-go" && m.to === TAB_ID) { importProduct(m.msg); toast("Ürün mağazadan geldi.", 3000); } };
addEventListener("message", async e => { const d = e.data; if (!d || d.type !== "zm-product" || !Array.isArray(d.items)) return;
  try { e.source?.postMessage({ type: "zm-ack" }, "*"); } catch { }
  const key = d.page + d.items.length; if (window._zmLast === key) return; window._zmLast = key;
  if (zbc && performance.now() < 15000) { const nonce = uid(); let target = null;
    const on = ev => { const m = ev.data || {}; if (m.type === "relay-ack" && m.to === TAB_ID && m.nonce === nonce && !target) target = m.from; };
    zbc.addEventListener("message", on); zbc.postMessage({ type: "relay", from: TAB_ID, nonce }); await sleep(800); zbc.removeEventListener("message", on);
    if (target) { zbc.postMessage({ type: "relay-go", to: target, msg: d }); document.body.innerHTML = `<div style="display:grid;place-items:center;height:100vh;font:18px sans-serif;color:#fff;background:#000;text-align:center">Ürün, açık olan ZM Video sekmesine gönderildi.<br><span style="color:#9aa3c7;font-size:14px">Bu sekmeyi kapatabilirsiniz.</span></div>`; setTimeout(() => window.close(), 600); return; } }
  importProduct(d); });

/* ---------- çoklu örnek reklam: sahne bulma, roller, yönetmene aktarma ---------- */
const REF_ROLES = [["pace", "Tempo ve kurgu", "pacing, number of shots, shot lengths and cut rhythm"], ["camera", "Kamera hareketleri", "camera moves and angles"], ["look", "Renk ve ışık", "color grading, light and contrast"], ["place", "Mekân ve atmosfer", "locations, set dressing and mood"], ["product", "Ürün çekimleri", "how the product is framed, placed and revealed"]];
const MAX_REFS = 4;
function refList() { const w = W(); if (!w.refs && w.refFrames?.length) { w.refs = [{ id: uid(), name: "Örnek 1", frames: w.refFrames, roles: [], shots: [], dur: 0 }]; delete w.refFrames; } return w.refs ||= []; }
async function detectCuts(v) { /* küçük gri karelerin farkından sahne geçişlerini bulur */
  const W0 = 64, H0 = 36, c = document.createElement("canvas"); c.width = W0; c.height = H0; const x = c.getContext("2d", { willReadFrequently: true });
  const dur = Math.min(v.duration, 90), step = 1 / 6; let prev = null; const diffs = [];
  for (let t = 0; t < dur; t += step) { await new Promise(r => { v.onseeked = r; v.currentTime = t; }); x.drawImage(v, 0, 0, W0, H0); const d = x.getImageData(0, 0, W0, H0).data; const g = new Uint8Array(W0 * H0);
    for (let i = 0; i < g.length; i++) g[i] = (d[i * 4] * 3 + d[i * 4 + 1] * 6 + d[i * 4 + 2]) / 10;
    if (prev) { let s = 0; for (let i = 0; i < g.length; i++) s += Math.abs(g[i] - prev[i]); diffs.push([t, s / g.length]); } prev = g; }
  const vals = diffs.map(d => d[1]).sort((a, b) => a - b); const med = vals[Math.floor(vals.length / 2)] || 0; const thr = Math.max(18, med * 4);
  const cuts = [0]; for (const [t, s] of diffs) if (s > thr && t - cuts[cuts.length - 1] > 0.5) cuts.push(t);
  const shots = cuts.map((t, i) => ({ start: +t.toFixed(2), end: +((cuts[i + 1] ?? dur)).toFixed(2) })).filter(s => s.end - s.start > 0.25);
  return { shots, dur: +dur.toFixed(2) }; }
async function addRef(f) { const refs = refList(); if (refs.length >= MAX_REFS) { toast(`En fazla ${MAX_REFS} örnek reklam eklenebilir.`); return; }
  toast(`${f.name}: sahneler inceleniyor…`, 3000);
  const id = await putBlob(f); const v = document.createElement("video"); v.muted = true; v.playsInline = true; v.src = await blobURL(id);
  await new Promise((r, j) => { v.onloadeddata = r; v.onerror = () => j(new Error("Video açılamadı")); setTimeout(() => j(new Error("Video tarayıcıda açılamadı")), 20000); });
  let shots = [], dur = v.duration; try { ({ shots, dur } = await detectCuts(v)); } catch { }
  let times = shots.slice(0, 10).map(s => (s.start + s.end) / 2); for (let k = 0; times.length < 6 && k < 6; k++) { const t = (k + 0.5) * dur / 6; if (times.every(x => Math.abs(x - t) > 0.6)) times.push(t); } times.sort((a, b) => a - b); times = times.map(t => +t.toFixed(1));
  const frames = (await videoFrames(id, times, 512)).frames;
  refs.push({ id: uid(), name: f.name.replace(/\.\w+$/, "").slice(0, 40) || `Örnek ${refs.length + 1}`, frames, times, roles: [], shots, dur: +(+dur).toFixed(1) });
  save(); }
function refPanel() { const refs = refList();
  return `<div class="small muted" style="margin-bottom:10px">Müşterinin beğendiği reklamları yükleyin (en fazla ${MAX_REFS}). Her birinden neyi beğendiğinizi seçin; yönetmen bunları birleştirir. Markaları, kişileri ve yazıları asla kopyalanmaz.</div>
  ${refs.map((r, i) => { const n = r.shots?.length || 0; const avg = n ? (r.dur / n).toFixed(1) : null;
    return `<div class="refcard"><div class="row" style="flex-wrap:nowrap"><span class="qn">${i + 1}</span><input type="text" data-bind="wz.refs.${i}.name" value="${esc(r.name)}" style="max-width:320px"><div class="grow"></div><span class="small muted">${r.dur ? `${r.dur} sn` : ""}${n >= 2 ? ` · ${n} sahne · ort. ${avg} sn` : ""}</span><button class="sm danger" data-act="refDel" data-i="${i}">Sil</button></div>
      <div class="refstrip">${r.frames.map(f => `<img src="data:image/jpeg;base64,${f}">`).join("")}</div>
      <div class="small muted" style="margin:8px 0 4px">Bu reklamdan neyi alalım? <span class="muted">(seçmezseniz genel olarak örnek alınır)</span></div>
      <div class="chips">${REF_ROLES.map(([k, t]) => `<button class="chip ${r.roles?.includes(k) ? "on" : ""}" data-act="refRole" data-i="${i}" data-k="${k}">${r.roles?.includes(k) ? "✓ " : ""}${t}</button>`).join("")}</div></div>`; }).join("")}
  ${refs.length < MAX_REFS ? `<label class="addph big" style="height:120px;margin-top:10px"><b style="font-size:26px;color:var(--or)">+</b> ${refs.length ? "Başka örnek reklam ekle" : "Örnek reklam videolarını seçin"}<span class="small muted">birden fazla seçebilirsiniz</span><input type="file" hidden multiple accept="video/*" data-file="wzRef"></label>` : ""}
  ${refs.length > 1 ? `<div class="small muted" style="margin-top:10px">Videolar birbiriyle çelişirse (ör. biri hızlı, biri yavaş kurgulu) seçtiğiniz rollere göre karar verilir.</div>` : ""}`; }
function refsToContent(content) { const refs = refList(); if (!refs.length) return;
  content.push({ type: "text", text: `The client shared ${refs.length} reference ad${refs.length > 1 ? "s" : ""}. Borrow ONLY the aspects listed for each; never copy their brands, logos, people, products or on-screen text. If references conflict, follow each one's assigned aspects; for unassigned aspects, use what they have in common.` });
  refs.forEach((r, i) => { const roles = (r.roles || []).map(k => REF_ROLES.find(x => x[0] === k)?.[2]).filter(Boolean);
    const shots = r.shots?.length >= 2 ? ` It has ${r.shots.length} shots with lengths ${r.shots.map(s => (s.end - s.start).toFixed(1)).join(", ")} s (total ${r.dur} s).` : r.dur ? ` Length ${r.dur} s.` : "";
    content.push({ type: "text", text: `Reference ${i + 1} "${r.name}": borrow ${roles.length ? roles.join("; ") : "its overall style (pacing, framing, camera language, mood)"}.${shots} Frames in time order${r.times?.length === r.frames.length ? ` at ${r.times.join(", ")} s` : ""}:` });
    r.frames.forEach(f => content.push(imgPart(f))); }); }
Object.assign(ACTS, {
  refRole: el => { const r = refList()[+el.dataset.i]; r.roles ||= []; const k = el.dataset.k; r.roles = r.roles.includes(k) ? r.roles.filter(x => x !== k) : [...r.roles, k]; save(); render(); },
  refDel: el => { const refs = refList(); const r = refs[+el.dataset.i]; if (!confirm(`"${r.name}" kaldırılsın mı?`)) return; refs.splice(+el.dataset.i, 1); save(); render(); },
});
afterRender.s_logo = () => { if (document.getElementById("logoPrev")) drawLogoPrev(); };

/* platform logoları: platform-icons/<platform>.svg varsa beyaz olarak gösterilir (CSS maske) */
const PLAT_ICONS = {};
["instagram", "tiktok", "youtube", "linkedin", "facebook", "x"].forEach(k => fetch(`platform-icons/${k}.png`, { method: "HEAD" }).then(r => { if (r.ok) { PLAT_ICONS[k] = 1; if (step === "w1") render(); } }).catch(() => {}));

/* ---------- storyboard: büyük görüntüleme (lightbox) ---------- */
let lbIdx = null;
async function lbOpen(i) { const all = W().shots; if (!(all[i]?.frame || all[i]?.frameDraft)) return; lbIdx = i;
  let ov = document.getElementById("lightbox"); if (!ov) { ov = document.createElement("div"); ov.id = "lightbox"; document.body.appendChild(ov); }
  const s = all[i]; const url = await blobURL(s.frame || s.frameDraft); const idxs = all.map((x, k) => (x.frame || x.frameDraft) ? k : -1).filter(k => k >= 0); const pos = idxs.indexOf(i);
  ov.innerHTML = `<div class="lb-top"><span class="lb-count">${pos + 1} / ${idxs.length}</span><b>${i + 1}. ${esc(s.title)}</b><div class="grow"></div><button class="sm ghost" data-lb="print">Görsel olarak al</button><button class="sm ghost lb-x" data-lb="close" aria-label="Kapat">✕</button></div>
    <div class="lb-main"><button class="lb-nav" data-lb="prev" aria-label="Önceki" ${pos <= 0 ? "disabled" : ""}>‹</button><img src="${url}" alt="${esc(s.title)}"><button class="lb-nav" data-lb="next" aria-label="Sonraki" ${pos >= idxs.length - 1 ? "disabled" : ""}>›</button></div>
    <div class="lb-cap"><span class="tag">${s.dur} sn</span><span>${MOVES[s.move] || ""}</span>${s.claim ? `<span class="tag ok">${esc(s.claim)}</span>` : ""}${s.desc ? `<span class="lb-desc">${esc(s.desc)}</span>` : ""}</div>
    <div class="lb-strip">${(await Promise.all(idxs.map(async k => `<img data-lb="go" data-k="${k}" class="${k === i ? "on" : ""}" src="${await blobURL(all[k].frame || all[k].frameDraft)}">`))).join("")}</div>`;
  ov.classList.add("on"); }
function lbStep(d) { const all = W().shots; const idxs = all.map((x, k) => (x.frame || x.frameDraft) ? k : -1).filter(k => k >= 0); const pos = idxs.indexOf(lbIdx); const n = idxs[pos + d]; if (n != null) lbOpen(n); }
function lbClose() { const ov = document.getElementById("lightbox"); if (ov) ov.classList.remove("on"); lbIdx = null; }
document.addEventListener("click", e => { const ov = document.getElementById("lightbox"); if (!ov || !ov.classList.contains("on")) return; const t = e.target.closest("[data-lb]");
  if (!t) { if (e.target === ov || e.target.classList.contains("lb-main")) lbClose(); return; }
  const a = t.dataset.lb; if (a === "close") lbClose(); else if (a === "prev") lbStep(-1); else if (a === "next") lbStep(1); else if (a === "go") lbOpen(+t.dataset.k); else if (a === "print") { lbClose(); printBoard(); } });
document.addEventListener("keydown", e => { if (lbIdx == null) return; if (e.key === "Escape") lbClose(); else if (e.key === "ArrowRight") lbStep(1); else if (e.key === "ArrowLeft") lbStep(-1); });
let lbTouch = null; document.addEventListener("touchstart", e => { if (lbIdx != null) lbTouch = e.touches[0].clientX; }, { passive: true });
document.addEventListener("touchend", e => { if (lbIdx == null || lbTouch == null) return; const dx = e.changedTouches[0].clientX - lbTouch; if (Math.abs(dx) > 50) lbStep(dx < 0 ? 1 : -1); lbTouch = null; });

/* ---------- storyboard çıktısı: sayfa başına en çok 10 kare (5 + 5), açıklamalı ---------- */
Object.assign(ACTS, { sbView: el => lbOpen(+el.dataset.i), sbPrint: () => printBoard() });

/* ---------- storyboard görseli: siyah zemin, sayfa başına 5+5 kare; ekranda gösterilir, sağ tıkla kaydedilir ---------- */
function wrapText(x, text, maxW, maxLines) { const words = String(text || "").split(/\s+/).filter(Boolean); const lines = []; let cur = "";
  for (const w of words) { const t = cur ? cur + " " + w : w; if (x.measureText(t).width > maxW && cur) { lines.push(cur); cur = w; if (lines.length === maxLines) break; } else cur = t; }
  if (lines.length < maxLines && cur) lines.push(cur); else if (lines.length === maxLines && cur && words.join(" ") !== lines.join(" ")) lines[maxLines - 1] = lines[maxLines - 1].replace(/\s*\S*$/, "") + "…"; return lines; }
async function renderSheet(items, pageNo, pages) {
  try { await document.fonts.load('700 30px "Space Grotesk"'); await document.fonts.load('400 22px Inter'); await document.fonts.load('600 22px Inter'); } catch { }
  const [fw, fh] = FORMATS[P.format] || [1080, 1920]; const W0 = 2400, pad = 70, gap = 34, cols = 5; const cw = (W0 - pad * 2 - gap * (cols - 1)) / cols; const ih = cw * fh / fw;
  const textH = 250, rows = Math.ceil(items.length / cols), head = 190; const H0 = Math.round(head + rows * (ih + textH) + (rows - 1) * gap + pad);
  const c = document.createElement("canvas"); c.width = W0; c.height = H0; const x = c.getContext("2d");
  x.fillStyle = "#0B0B0B"; x.fillRect(0, 0, W0, H0);
  const logo = await new Promise(r => { const im = new Image(); im.onload = () => r(im); im.onerror = () => r(null); im.src = "logo-trim.png"; });
  if (logo) x.drawImage(logo, pad, 52, 74 * logo.width / logo.height, 74);
  const lx = pad + (logo ? 74 * logo.width / logo.height + 30 : 0);
  x.fillStyle = "#F7F7F8"; x.font = '700 44px "Space Grotesk", Inter, sans-serif'; x.textBaseline = "alphabetic"; x.fillText((P.name || "Storyboard").toUpperCase(), lx, 96);
  const total = W().shots.reduce((a, s) => a + (+s.dur || 0), 0).toFixed(1);
  x.fillStyle = "rgba(255,255,255,.55)"; x.font = '400 24px Inter, sans-serif';
  x.fillText([P.brand, P.platform ? PLATFORMS[P.platform]?.name : "", P.format, `${W().shots.length} sahne · ${total} sn`, new Date().toLocaleDateString("tr", { day: "numeric", month: "long", year: "numeric" })].filter(Boolean).join("  ·  "), lx, 134);
  if (pages > 1) { x.textAlign = "right"; x.fillText(`${pageNo} / ${pages}`, W0 - pad, 96); x.textAlign = "left"; }
  x.fillStyle = "#D1FE17"; x.fillRect(pad, head - 26, W0 - pad * 2, 3);
  for (const [k, s] of items.entries()) { const col = k % cols, row = Math.floor(k / cols); const cx = pad + col * (cw + gap), cy = head + row * (ih + textH + gap);
    const im = await loadImg(s.frame); x.save(); const r = 16; x.beginPath(); x.roundRect ? x.roundRect(cx, cy, cw, ih, r) : x.rect(cx, cy, cw, ih); x.clip();
    x.fillStyle = "#1A1A1A"; x.fillRect(cx, cy, cw, ih);
    if (im) { const sc = Math.min(cw / im.width, ih / im.height); const dw = im.width * sc, dh = im.height * sc; x.drawImage(im, cx + (cw - dw) / 2, cy + (ih - dh) / 2, dw, dh); }
    x.restore();
    let ty = cy + ih + 44; x.fillStyle = "#D1FE17"; x.font = '700 30px "Space Grotesk", Inter, sans-serif'; x.fillText(`${s.n}. PLAN`, cx, ty);
    x.textAlign = "right"; x.font = '600 22px Inter, sans-serif'; x.fillText(`${s.dur} sn`, cx + cw, ty); x.textAlign = "left";
    ty += 38; x.fillStyle = "#F7F7F8"; x.font = '600 25px Inter, sans-serif'; for (const l of wrapText(x, s.title, cw, 2)) { x.fillText(l, cx, ty); ty += 32; }
    x.font = '400 21px Inter, sans-serif'; x.fillStyle = "#F7F7F8";
    const meta = [MOVES[s.move] || "", s.claim ? `Rozet: ${s.claim}` : ""].filter(Boolean).join(" · "); if (meta) { for (const l of wrapText(x, meta, cw, 1)) { x.fillText(l, cx, ty); ty += 30; } }
    if (s.desc) for (const l of wrapText(x, s.desc, cw, 3)) { x.fillText(l, cx, ty); ty += 28; } }
  return await new Promise(r => c.toBlob(r, "image/png")); }
async function printBoard() { const shots = W().shots.map((s, i) => ({ ...s, n: i + 1, frame: s.frame || s.frameDraft })).filter(s => s.frame); if (!shots.length) return;
  let ov = document.getElementById("sheetView"); if (!ov) { ov = document.createElement("div"); ov.id = "sheetView"; document.body.appendChild(ov); }
  ov.innerHTML = `<div class="lb-top"><b>Storyboard görseli</b><div class="grow"></div><button class="sm ghost" data-sv="close" aria-label="Kapat">✕</button></div><div class="sv-body"><div class="drawload">${drawLoader("Görsel hazırlanıyor…")}</div></div>`; ov.classList.add("on");
  const pages = []; for (let k = 0; k < shots.length; k += 10) pages.push(shots.slice(k, k + 10));
  const urls = []; for (const [i, pg] of pages.entries()) urls.push(URL.createObjectURL(await renderSheet(pg, i + 1, pages.length)));
  const base = (P.name || "storyboard").replace(/[^\p{L}\p{N}_-]+/gu, "-");
  ov.querySelector(".sv-body").innerHTML = `<div class="small muted" style="margin-bottom:10px">Görsele sağ tıklayıp "Resmi farklı kaydet" ile kaydedebilir ya da İndir'e basabilirsiniz.</div>` + urls.map((u, i) => `<div class="sv-page"><img src="${u}" alt="Storyboard ${i + 1}"><a class="btn sm" href="${u}" download="${base}_storyboard${pages.length > 1 ? "_" + (i + 1) : ""}.png">İndir${pages.length > 1 ? ` (${i + 1}/${pages.length})` : ""}</a></div>`).join(""); }
document.addEventListener("click", e => { const t = e.target.closest("[data-sv]"); if (t?.dataset.sv === "close") document.getElementById("sheetView")?.classList.remove("on"); });
document.addEventListener("keydown", e => { if (e.key === "Escape") document.getElementById("sheetView")?.classList.remove("on"); });

/* ---------- "Bunu mu demek istediniz?" — tarifi üretimden önce teyit ettir ---------- */
async function interpretBrief() {
  const w = W(); const prods = P.products.filter(p => p.img); const content = [];
  for (const p of prods) { const i = P.products.indexOf(p); content.push({ type: "text", text: `Product ${i}${prods.length > 1 ? (isMainProd(p, i) ? " (MAIN product — the hero of the ad)" : " (secondary product — supporting, never the focus)") : ""}: ${p.name || "product"}${p.desc ? " — " + p.desc : ""}` }); content.push(imgPart(await blobB64(p.img, 700))); }
  await moodToContent(content);
  content.push({ type: "text", text: `Client brief: ${w.brief}
People/models in the ad: ${P.useModels && P.models.length ? "yes" : "no"} · Format ${P.format} · ${P.duration} s
Before anything is generated, confirm with the client what they mean, like a search engine's "Did you mean…?". Be short and concrete.
Also judge feasibility with today's image-to-video models. If the literal brief is likely to fail (e.g. objects moving with no body, readable text in motion, complex hand interaction, liquids, crowds), say so in one short Turkish sentence in "risk" and put the safest version that still delivers the same feeling FIRST, marked recommended. If the brief is clear and safe, give just one option.
For EVERY option also write "rich": a full, professional, richly detailed ad prompt that expands the client's short brief so nothing important is left to chance — the kind a senior commercial director would hand to a production team. Fill every gap the client left with concrete, physically plausible choices that steer AWAY from the known failure modes. Use these headed sections, each 1-3 full sentences:
Konu ve ürün (what exactly is on screen, product details that must be exact, main vs secondary products) · Hareket ve fizik (how things move frame to frame, weight, contact with the ground, speed/rhythm — be very specific) · Kamera (height, lens feel, angle, movement per moment) · Mekân (place, surfaces, background, time of day) · Işık ve renk (light direction/quality, palette, mood) · Tempo ve kurgu (pacing, rough beat structure for ${P.duration} s) · Kaçınılacaklar (concrete negatives: e.g. floating, hopping, sliding, extra shoes, wrong left/right, warped logo, glowing parts, text).
Translate the section titles into the brief's language. 150-260 words per option. If the client added mood images/videos, describe what you take from them.
IMPORTANT: write "risk", "label", "text" and "rich" in the SAME LANGUAGE the client's brief is written in (Turkish brief → Turkish, English brief → English, etc.).
Return ONLY JSON {"risk":"one short sentence or empty","options":[{"label":"2-4 words","text":"one or two short sentences: what the viewer will see","recommended":true,"rich":"the detailed sectioned prompt, sections separated by \\n","brief_en":"the same detailed prompt in English for the director (all sections, 150-260 words)"}]} (max 3 options)` });
  const r = await claudeJSON(content, { system: DIRECTOR_RULES, maxTokens: 7000 });
  w.interpAsk = { risk: r.risk || "", options: (r.options || []).slice(0, 3), for: w.brief }; save();
}
function interpCard() { const w = W(), a = w.interpAsk; if (!a) return "";
  return `<div class="card interp"><div class="qt" style="margin-bottom:4px">${step === "s_brief" ? "Prompt hazır, lütfen kontrol ediniz" : "Bunu mu demek istediniz?"}</div>${step === "s_brief" ? `<div class="small muted" style="margin:-2px 0 6px">Bunu mu demek istediniz? Doğru olanı seçin.</div>` : ""}
    <div class="small muted" style="margin-bottom:12px">Tarifiniz: “${esc(w.brief)}”</div>
    ${a.risk ? `<div class="warnbox" style="margin-bottom:12px">⚠ ${esc(a.risk)}</div>` : ""}
    <div class="iopts">${a.options.map((o, i) => `<button class="iopt" data-act="${step === "s_brief" ? "wzInterpOK" : "wzInterp"}" data-i="${i}"><b>${esc(o.label)}${o.recommended && a.options.length > 1 ? ` <span class="tag ok">önerilen</span>` : ""}</b><span>${esc(o.text)}</span>${o.rich ? `<div class="richprev">${esc(o.rich).replace(/\n/g, "<br>")}</div>` : ""}<em>Evet, bunu kastettim →</em></button>`).join("")}</div>
    <div class="row" style="margin-top:12px"><span class="small muted">Hiçbiri değil mi?</span><button class="sm ghost" data-act="briefEdit">Tarifi düzelt</button></div></div>`; }
let interpBusy = false;
async function askInterp() { const w = W(); interpBusy = true; render();
  try { await interpretBrief(); } catch (e) { toast("Tarif yorumlanamadı: " + e.message, 6000); } finally { interpBusy = false; render(); } }
{ const _v = VIEWS.w2;
  VIEWS.w2 = () => { const w = W();
    if (!w.shots.length && !wzBusy && (interpBusy || (w.interpAsk && w.interpAsk.for === w.brief && !(w.interp && w.interp.for === w.brief))))
      return stepHead("Storyboard", "Üretime başlamadan önce tarifinizi doğru anladığımızı teyit edelim.") + (interpBusy ? `<div class="card planload">${drawLoader("Tarifiniz okunuyor…")}</div>` : interpCard());
    return _v(); }; }
{ const _p = ACTS.wzPlan2;
  ACTS.wzPlan2 = el => { const w = W(); if (!prodDone()) return; if (!AUTH()) return askKey();
    if (!(w.interp && w.interp.for === w.brief)) { if (w.shots.length && !confirm("Mevcut storyboard ve video silinip yeniden planlansın mı?")) return; w.shots = []; w.final = null; w.stage = "brief"; save(); askInterp(); return; }
    _p(el); }; }
Object.assign(ACTS, {
  wzInterp: el => { const w = W(); const o = w.interpAsk.options[+el.dataset.i]; w.interp = { ...o, for: w.brief }; wlog(`Onaylanan yön: ${o.label} — ${o.text}`); save(); askNotify(); w.shots = []; w.final = null; w.stage = "brief"; runBoard(); render(); },
  wzForceEdit: () => { const w = W(); w.forceEdit = true; runVideos(); },
});
{ const _r = ACTS.wzReplan2; ACTS.wzReplan2 = el => { const w = W(); if (!(w.interp && w.interp.for === w.brief)) { if (!confirm("Storyboard baştan planlansın mı? Mevcut kareler silinir.")) return; w.shots = []; w.final = null; w.stage = "brief"; save(); askInterp(); return; } _r(el); }; }

/* ---------- Reklamı anlatın: ayrı adım, "Hazırım" → prompt hazırlanıyor → kontrol ---------- */
let briefBusy = false, briefEditing = false;
VIEWS.s_brief = () => { const w = W(); const a = w.interpAsk; const confirmed = w.interp && w.interp.for === w.brief && (w.brief || "").trim();
  const asked = a && a.for === w.brief && (w.brief || "").trim() && !briefEditing;
  let body;
  if (briefBusy) body = `<div class="card planload">${drawLoader("Prompt hazırlanıyor…")}</div>`;
  else if (confirmed && !briefEditing) body = `<div class="card"><div class="qt" style="margin-bottom:6px">Tarifiniz</div><div class="muted">“${esc(w.brief)}”</div>
      <div class="okbox" style="margin-top:14px"><b>✓ ${esc(w.interp.label)}</b><div>${esc(w.interp.text)}</div></div>
      ${w.interp.rich ? `<label style="margin-top:14px">Zenginleştirilmiş prompt <span class="muted">— storyboard ve videolar buna göre üretilir; isterseniz düzenleyin</span></label><textarea id="richEdit" class="richedit">${esc(w.interp.rich)}</textarea>` : ""}
      ${staleBanner()}<div class="row" style="margin-top:12px"><button class="sm ghost" data-act="briefEdit">Tarifi değiştir</button>${a?.options?.length > 1 ? `<button class="sm ghost" data-act="briefReask">Diğer seçenekleri gör</button>` : ""}</div></div>` + navBar("s_brief", true);
  else if (asked) body = interpCard();
  else body = `<div class="card"><textarea id="wzBrief" style="min-height:150px" placeholder="Nerede geçsin, nasıl bir hava olsun, ürün nasıl görünsün, ne olsun? Birkaç cümle yeterli. Hangi dilde yazarsanız öneriler de o dilde gelir.">${esc(w.brief || "")}</textarea>
      <div class="row small" style="margin-top:6px"><span class="muted">Örnek:</span>${EX_BRIEFS.map(([t], k) => `<button class="sm ghost" data-act="wzEx" data-i="${k}">${t}</button>`).join("")}</div>
      ${moodHTML()}
      <div class="grid" style="margin-top:6px"><div><label>Marka <span class="muted">(boşsa yapay zekâ üründen okur)</span></label>${inp("brand", P.brand, "ör. Lumberjack")}</div><div><label>Proje adı</label>${inp("name", P.name)}</div></div></div>
    <div class="card row gobar"><button class="ghost" data-step="${nextStep("s_brief", -1)}">← Geri</button><div class="grow"></div><button class="big" id="briefReady" data-act="briefReady" ${(w.brief || "").trim() ? "" : "disabled"}>Hazırım →<small>tarifinizi kontrol edip prompta çevireceğiz</small></button></div>`;
  return stepHead("Reklamı anlatın", briefBusy ? "" : confirmed && !briefEditing ? "Onayladığınız yön storyboard ve videolarda esas alınacak." : asked ? "" : "Reklamda ne görmek istediğinizi kendi cümlelerinizle yazın.") + body; };
async function briefReady() { const w = W(); const t = $("#wzBrief"); if (t) w.brief = t.value; if (!(w.brief || "").trim()) return; if (!AUTH()) return askKey();
  briefEditing = false; briefBusy = true; save(); render(); const t0 = Date.now();
  try { await interpretBrief(); } catch (e) { toast("Prompt hazırlanamadı: " + e.message, 7000); }
  const wait = 3200 - (Date.now() - t0); if (wait > 0) await sleep(wait);
  briefBusy = false; render(); if (W().interpAsk?.for === w.brief) toast("Prompt hazır, lütfen kontrol ediniz"); }
Object.assign(ACTS, {
  briefReady: () => briefReady(),
  briefEdit: () => { briefEditing = true; render(); setTimeout(() => $("#wzBrief")?.focus(), 50); },
  briefReask: () => { const w = W(); w.interp = null; save(); render(); },
  wzInterpOK: el => { const w = W(); const o = w.interpAsk.options[+el.dataset.i]; w.interp = { ...o, for: w.brief }; wlog(`Onaylanan yön: ${o.label} — ${o.text}`); save(); render(); },
  prodRole: el => { const i = +el.dataset.i; P.products.forEach((p, k) => { p.main = isMainProd(p, k); }); const p = P.products[i];
    if (p.main && P.products.filter(x => x.main).length === 1) { toast("En az bir ana ürün olmalı"); return; } p.main = !p.main; save(); render(); },
});
document.addEventListener("input", e => { if (e.target.id !== "wzBrief" || step !== "s_brief") return; const b = $("#briefReady"); if (b) b.disabled = !e.target.value.trim(); });
/* storyboard: tarif onaylanmadıysa önce "Reklamı anlatın" adımına */
{ const _p = ACTS.wzPlan2; ACTS.wzPlan2 = el => { const w = W(); if (!(w.interp && w.interp.for === w.brief)) { step = "s_brief"; render(); toast("Önce tarifinizi onaylayın"); return; } _p(el); }; }
{ const _r = ACTS.wzReplan2; ACTS.wzReplan2 = el => { const w = W(); if (!(w.interp && w.interp.for === w.brief)) { step = "s_brief"; briefEditing = false; render(); toast("Baştan planlamadan önce tarifinizi onaylayın"); return; } _r(el); }; }

/* ---------- fikri görsellerle destekleme (moodboard) ---------- */
let moodOpen = false;
function moodHTML() { const w = W(); const m = w.mood || []; const mv = w.moodVids || [];
  if (!moodOpen && !m.length && !mv.length) return `<button class="moodbtn" data-act="moodOpen"><span class="mbi">🖼</span>Fikrimi görsellerle desteklemek istiyorum<small>Görsel ya da video · dosya veya link · sürükle-bırak · Cmd+V</small></button>`;
  return `<div class="moodbox" data-mooddrop="1"><div class="row" style="margin-bottom:8px"><b style="font-size:14px">Fikrinizi anlatan görseller ve videolar</b><span class="small muted">— renk, ışık, mekân, kadraj, hareket, hava… (ürünün kendisi değil)</span><div class="grow"></div>${m.length || mv.length ? "" : `<button class="sm ghost" data-act="moodClose">Kapat</button>`}</div>
    <div class="moodgrid">${m.map((b, j) => `<div class="sthumb"><img data-blob="${b}"><a data-act="moodRm" data-j="${j}" title="Kaldır">×</a></div>`).join("")}
${mv.map((v, j) => `<div class="sthumb mvid" title="${esc(v.title || v.name || v.url || "")}">${v.frames?.[0] ? `<img src="data:image/jpeg;base64,${v.frames[0]}">` : `<div class="mvnone">🔗</div>`}<span class="mvbadge">${v.url && !v.frames?.length ? "link" : v.url ? "🔗 " + (v.dur ? v.dur + " sn" : "video") : "▶ " + (v.dur ? v.dur + " sn" : "")}</span><a data-act="moodVidRm" data-j="${j}" title="Kaldır">×</a></div>`).join("")}
      ${moodBusy ? `<div class="sthumb mvid"><div class="mvnone small">işleniyor…</div></div>` : ""}
      <label class="addph moodadd"><b>+</b><span>Görsel / video</span><input type="file" hidden multiple accept="image/*,video/*" data-file="moodImg"></label></div>
    <div class="row moodlink"><input type="text" id="moodUrl" placeholder="ya da video linki yapıştırın (YouTube, Instagram, TikTok, Vimeo, .mp4…)"><button class="sm" data-act="moodLink" ${moodBusy ? "disabled" : ""}>Linki ekle</button></div>
    ${mv.filter(v => v.note).map(v => `<div class="small" style="color:#ffb38a;margin-top:4px">${esc(v.note)}</div>`).join("")}
    <div class="small muted" style="margin-top:6px">Sürükleyip bırakın, tek tek ya da birden çok seçin veya Cmd+V ile yapıştırın.${m.length ? ` · ${m.length} görsel` : ""}${mv.length ? ` · ${mv.length} video` : ""}</div></div>`; }
async function addMood(f) { if (f?.type?.startsWith("video/")) return addMoodVideo(f, f.name); if (!f?.type?.startsWith("image/")) return; const w = W(); w.mood ||= []; w.mood.push(await putBlob(f)); }
let moodBusy = false;
/* videodan 6 kare: sadece kareler saklanır (büyük video dosyası buluta yüklenmez) */
async function framesFromBlob(b) { const u = URL.createObjectURL(b); const v = document.createElement("video"); v.muted = true; v.playsInline = true; v.preload = "auto"; v.src = u;
  try { await new Promise((r, j) => { v.onloadeddata = r; v.onerror = () => j(new Error("Video açılamadı")); setTimeout(() => j(new Error("Video tarayıcıda açılamadı")), 20000); });
    const dur = v.duration || 1, n = 6, times = Array.from({ length: n }, (_, k) => +((k + 0.5) * dur / n).toFixed(1));
    const c = document.createElement("canvas"); const sc = Math.min(1, 384 / Math.max(v.videoWidth, v.videoHeight)); c.width = Math.round(v.videoWidth * sc); c.height = Math.round(v.videoHeight * sc);
    const frames = []; for (const t of times) { await new Promise(r => { v.onseeked = r; v.currentTime = Math.min(t, dur - 0.05); }); c.getContext("2d").drawImage(v, 0, 0, c.width, c.height); frames.push(c.toDataURL("image/jpeg", 0.78).split(",")[1]); }
    return { frames, times, dur: +dur.toFixed(1) }; } finally { URL.revokeObjectURL(u); } }
async function addMoodVideo(b, name, url) { const w = W(); moodBusy = true; render();
  try { const r = await framesFromBlob(b); (w.moodVids ||= []).push({ id: uid(), name: (name || "video").replace(/\.\w+$/, "").slice(0, 60), url: url || "", ...r }); }
  catch (e) { toast((name || "Video") + ": " + e.message, 6000); } finally { moodBusy = false; save(); render(); } }
async function addMoodLink(url) { url = (url || "").trim(); if (!/^https?:\/\//i.test(url)) { toast("Geçerli bir link yapıştırın (https://…)"); return; } if (!AUTH()) return askKey();
  const w = W(); moodBusy = true; render();
  try {
    if (/\.(mp4|mov|webm|m4v)(\?|#|$)/i.test(url)) { try { const r = await fetch(url); if (r.ok && (r.headers.get("content-type") || "").startsWith("video/")) { const b = await r.blob(); moodBusy = false; return await addMoodVideo(b, url.split("/").pop().split("?")[0], url); } } catch { } }
    let j = {}; try { j = await grab(url); } catch { }
    const item = { id: uid(), url, title: (j.title || "").slice(0, 120), desc: (j.description || "").slice(0, 400), frames: [] };
    for (const im of (j.images || []).slice(0, 2)) { try { const g = await grab(im, url); if (g.blob) { item.frames.push(await new Promise(res => { const fr = new FileReader(); fr.onload = () => res(String(fr.result).split(",")[1]); fr.readAsDataURL(g.blob); })); break; } } catch { } }
    if (!item.title && !item.frames.length) item.note = "Bu linkten bilgi alınamadı (site engelliyor olabilir). Videonun hareketini görebilmemiz için dosyasını indirip buraya sürükleyin.";
    else item.note = "Linkten videonun kendisi değil, yalnızca başlığı ve kapak görseli alınabildi. Hareketi ve kurguyu görmemiz için video dosyasını yüklemek daha iyi sonuç verir.";
    (w.moodVids ||= []).push(item); const inp = $("#moodUrl"); if (inp) inp.value = "";
  } finally { moodBusy = false; save(); render(); } }
async function moodToContent(content) { const m = (W().mood || []).slice(0, 8); const mv = (W().moodVids || []).slice(0, 4);
  for (const v of mv) { content.push({ type: "text", text: v.frames?.length > 1 ? `Mood/reference VIDEO the client added${v.url ? ` (${v.url})` : ""}: ${v.dur || "?"} s, frames in time order at ${(v.times || []).join(", ")} s. Use it for motion, pacing, camera, light and mood only — never copy brands, people or text:` : `Mood/reference video LINK the client added: ${v.url}${v.title ? ` — title: "${v.title}"` : ""}${v.desc ? ` — description: ${v.desc}` : ""}. Only its cover image is available${v.frames?.length ? ":" : " (none)."}` });
    for (const f of v.frames || []) content.push(imgPart(f)); }
  if (!m.length) return;
  content.push({ type: "text", text: `Mood/reference images the client added to explain the idea (${m.length}). Use them for look, light, place, framing, mood and action only — the product itself must always come from the product photos:` });
  for (const b of m) { try { content.push(imgPart(await blobB64(b, 700))); } catch { } } }
FILES.moodImg = async f => { await addMood(f); };
Object.assign(ACTS, {
  moodOpen: () => { moodOpen = true; render(); },
  moodClose: () => { moodOpen = false; render(); },
  moodRm: el => { const w = W(); w.mood.splice(+el.dataset.j, 1); save(); render(); },
});
document.addEventListener("dragover", e => { const z = e.target.closest?.("[data-mooddrop]"); if (z) { e.preventDefault(); z.classList.add("over"); } });
document.addEventListener("dragleave", e => { const z = e.target.closest?.("[data-mooddrop]"); if (z && !z.contains(e.relatedTarget)) z.classList.remove("over"); });
document.addEventListener("drop", async e => { const z = e.target.closest?.("[data-mooddrop]"); if (!z) return; e.preventDefault(); e.stopPropagation();
  for (const f of [...e.dataTransfer.files]) await addMood(f); save(); render(); });
document.addEventListener("paste", async e => { if (step !== "s_brief" || !document.querySelector("[data-mooddrop]")) return;
  const fs = [...(e.clipboardData?.items || [])].filter(x => x.type.startsWith("image/")).map(x => x.getAsFile()); if (!fs.length) return; e.preventDefault();
  for (const f of fs) await addMood(f); save(); render(); });

Object.assign(ACTS, {
  moodVidRm: el => { const w = W(); w.moodVids.splice(+el.dataset.j, 1); save(); render(); },
  moodLink: () => addMoodLink($("#moodUrl")?.value),
});
document.addEventListener("keydown", e => { if (e.key === "Enter" && e.target.id === "moodUrl") { e.preventDefault(); addMoodLink(e.target.value); } });

document.addEventListener("input", e => { if (e.target.id !== "richEdit") return; const w = W(); if (!w.interp) return; w.interp.rich = e.target.value; w.interp.richEdited = true; save(); });

/* ---------- tarif değişince eski storyboard: sil / yeni promptla baştan oluştur ---------- */
function planSig() { const w = W(); return JSON.stringify([w.brief || "", w.interp?.label || "", w.interp?.rich || "", (w.mood || []).length, (w.moodVids || []).length]); }
const isStale = () => { const w = W(); return w.shots.length > 0 && !wzBusy && !!w.interp && w.planSig !== planSig(); };
function staleBanner() { if (!isStale()) return "";
  return `<div class="card stale"><div><b>Storyboard eski tarifle hazırlanmış</b><div class="small muted">Tarifi ya da promptu değiştirdiniz; mevcut ${W().shots.length} kare${W().final || W().shots.some(s => s.video) ? " ve videolar" : ""} eski prompta göre.</div></div><div class="grow"></div>
    <button class="ghost danger sm" data-act="sbClear">Eski kareleri sil</button><button class="sm" data-act="sbRebuild">Yeni prompt ile storyboard'u baştan oluştur →</button></div>`; }
function clearBoard() { const w = W(); w.shots = []; w.final = null; w.gate = null; w.stage = "brief"; w.planSig = null; P.exports = (P.exports || []).filter(x => P.isDemo); save(); }
Object.assign(ACTS, {
  sbClear: () => { const w = W(); if (!confirm(`Mevcut ${w.shots.length} storyboard karesi${w.shots.some(s => s.video) || w.final ? " ve videolar" : ""} silinsin mi? Bu geri alınamaz.`)) return; clearBoard(); toast("Eski kareler silindi"); render(); },
  sbRebuild: () => { const w = W(); if (!(w.interp && w.interp.for === w.brief)) { step = "s_brief"; render(); toast("Önce yeni tarifinizi onaylayın"); return; }
    if (w.shots.length && !confirm("Mevcut storyboard silinip yeni promptla baştan oluşturulsun mu?")) return; if (!AUTH()) return askKey();
    clearBoard(); askNotify(); step = "w2"; runBoard(); render(); },
});

/* ---------- kalan süre tahmini: gerçek sürelerden öğrenir ---------- */
const DUR_DEF = { v: 200, f: 45, plan: 35, edit: 45 };
function avgDur(k) { try { const v = JSON.parse(localStorage.getItem("zm-dur") || "{}")[k]; return v > 0 ? v : DUR_DEF[k]; } catch { return DUR_DEF[k]; } }
function recordDur(k, ms) { const sec = ms / 1000; if (!(sec > 3 && sec < 1800)) return; try { const o = JSON.parse(localStorage.getItem("zm-dur") || "{}"); o[k] = o[k] ? o[k] * 0.7 + sec * 0.3 : sec; localStorage.setItem("zm-dur", JSON.stringify(o)); } catch { } }
function shotEta(s) { if (s.video) return 0; const d = avgDur("v"); if (!s.vStart || !/video/.test(s.status || "") || /sırada|queued/.test(s.status || "")) return null; return Math.max(15, d - (Date.now() - s.vStart) / 1000); }
function etaSec() { const w = W(), now = Date.now(); const ph = w.phase;
  const left = (items, d, par, startKey, done) => { const run = items.filter(s => !done(s) && s[startKey] && (now - s[startKey]) / 1000 < d * 3); const queued = items.filter(s => !done(s)).length - run.length;
    const runLeft = run.length ? Math.max(...run.map(s => Math.max(10, d - (now - s[startKey]) / 1000))) : 0; return runLeft + Math.ceil(Math.max(0, queued) / par) * d; };
  if (ph === "plan") return Math.max(10, avgDur("plan") - (now - (w.startedAt || now)) / 1000) + Math.ceil(3 / 3) * avgDur("f");
  if (ph === "frames") return left(w.shots, avgDur("f"), 3, "fStart", s => !!s.frame);
  if (ph === "videos") return left(w.shots, avgDur("v"), 4, "vStart", s => !!s.video) + avgDur("edit");
  if (ph === "edit") return Math.max(10, avgDur("edit") - (now - (w.editStart || now)) / 1000);
  return null; }
function fmtEta(sec) { if (sec == null) return ""; if (sec < 60) return "≈ 1 dk'dan az kaldı"; const m = Math.round(sec / 60); return `≈ ${m} dk kaldı`; }

/* ---------- sayfa yenilenince üretim kaldığı yerden devam eder ----------
   Higgsfield işleri sunucuda sürer; iş numaraları projede saklıdır. Açık proje yarıda kalmış bir
   üretim içeriyorsa beklemeye ve kalan adımlara (kontrol, montaj) otomatik devam edilir. */
const resumedFor = new Set();
setInterval(() => { if (typeof P === "undefined" || !P || wzBusy || !AUTH()) return; const w = P.wz; if (!w?.autoResume || resumedFor.has(P.id)) return; resumedFor.add(P.id);
  if (w.autoResume === "videos") { w.shots.forEach(s => { if (!s.video) { s.error = null; s.interrupted = false; if (s.jobId) { s.resume = true; s.status = "video: devam ediyor"; } else { s.vtries = 0; s.status = "video: sırada"; } } });
    w.resuming = true; toast("Video üretimi kaldığı yerden devam ediyor", 5000); runVideos(); }
  else if (w.autoResume === "board") { w.shots.forEach(s => { if (!s.frame) { s.tries = 0; s.error = null; s.status = "sırada"; } }); toast("Storyboard kaldığı yerden devam ediyor", 5000); runBoard(); } }, 1500);
