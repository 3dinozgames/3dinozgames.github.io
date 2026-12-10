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
  wlog("Claude storyboard'u planlıyor…");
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
    ws.status = "Claude kareyi kontrol ediyor"; save(); render();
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
    ws.status = "Claude videoyu izliyor"; save(); rerender();
    const times = [0.2, gen * 0.25, gen * 0.5, gen * 0.75, gen - 0.2]; let frames, duration;
    try { ({ frames, duration } = await videoFrames(blob, times)); } catch (e) { wlog(`${ws.title}: video önizlenemedi, kontrol atlandı`); best = { blob, duration: gen, score: 0, start: 0.3, issues: "" }; break; }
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
  Object.assign(ws, { video: best.blob, videoLen: best.duration, trimIn: best.start, videoScore: best.score, videoIssues: best.score >= 7 ? "" : best.issues, status: "video hazır" }); save(); rerender();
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
  if (wzBusy) return; wzBusy = true;
  try { const w = W(); await prepModels(); if (!w.shots.length) await planStoryboard(); wzRender();
    await pool(w.shots.filter(s => !s.frame), 3, ws => makeFrame(ws, wzRender)); w.stage = "board"; wlog("Storyboard hazır — kontrol edip onaylayın"); }
  catch (e) { wlog("Hata: " + e.message); toast(e.message, 8000); } finally { wzBusy = false; save(); wzRender(); }
}
async function runVideos() {
  if (wzBusy) return; wzBusy = true; const w = W();
  try { w.stage = "video"; save(); step = "w3"; render();
    await pool(w.shots.filter(s => !s.video), 4, ws => makeVideo(ws, wzRender));
    if (w.shots.some(s => !s.video)) throw new Error("Bazı sahnelerin videosu üretilemedi; sahnenin yanındaki 'Tekrar dene' ile yeniden deneyin.");
    syncShots(); wlog("Montaj yapılıyor (Kampanya şablonu)…"); w.status = "montaj"; wzRender();
    P.editStyle ||= "campaign"; const id = await exportVideo(P.format, 1, m => { w.status = m; const el = document.getElementById("wzstat"); if (el) el.textContent = m; });
    w.final = id; w.status = ""; wlog("Reklam hazır ✓"); }
  catch (e) { wlog("Hata: " + e.message); toast(e.message, 8000); } finally { wzBusy = false; save(); wzRender(); }
}
function wzRender() { if (["w1", "w2", "w3"].includes(step)) render(); }

/* ---------- görünümler ---------- */
const est = () => { const w = W(); const n = w.shots.length || 4; const vm = MODELS.video[P.videoModel] || MODELS.video.seedance_2_5; return { video: n * 5 * vm.final, worst: n * 5 * vm.final * MAX_VIDEO_TRIES }; };
function modelsCard() {
  if (!P.models.length) { P.models.push({ id: uid(), name: "", desc: "", photo: null, sheet: null }); save(); }
  const prodOpts = p => `<option value="">— ürün seç —</option>` + P.products.filter(x => x.img).map(x => `<option value="${x.id}" ${p === x.id ? "selected" : ""}>${esc(x.name || "ürün")}</option>`).join("");
  for (const m of P.models) if (!outfitFor(m.id)) P.outfits.push({ id: uid(), modelId: m.id, desc: "", img: null, productId: P.products.find(x => x.img)?.id || "" });
  return `<div class="card"><h2 class="ct"><span class="no">D</span>Mankenler</h2>
    <p class="muted small" style="margin-top:0">Her manken için fotoğraf yükleyin ya da tarif edin; kıyafetini fotoğrafla ya da tarifle verin. Fotoğraf yoksa Claude tariften baştan ayağa bir manken ve kombin görseli üretir; manken her sahnede aynı yüz, kıyafet ve ayakkabıyla kalır.</p>
    <div class="grid" style="grid-template-columns:repeat(auto-fill,minmax(300px,1fr))">${P.models.map((m, i) => { const o = outfitFor(m.id); const oi = P.outfits.indexOf(o);
      return `<div class="card" style="margin:0"><div class="row" style="flex-wrap:nowrap"><b>Manken ${i + 1}</b><div class="grow"></div><button class="sm danger" data-act="delItem" data-list="models" data-i="${i}">Sil</button></div>
      <div class="row" style="align-items:stretch;flex-wrap:nowrap;margin-top:8px">
        <label class="logobox" style="width:120px;height:170px">${m.sheet || m.photo ? `<img data-blob="${m.sheet || m.photo}">` : `<span class="small">+ Manken<br>fotoğrafı</span>`}<input type="file" hidden accept="image/*" data-file="modelPhoto" data-i="${i}"></label>
        <label class="logobox" style="width:120px;height:170px">${o?.img ? `<img data-blob="${o.img}">` : `<span class="small">+ Kombin<br>fotoğrafı</span>`}<input type="file" hidden accept="image/*" data-file="outfitPhoto" data-id="${m.id}"></label></div>
      <label>Manken (isim ve tarif)</label>${inp(`models.${i}.name`, m.name, "İsim, ör. Kerem")}
      <textarea data-bind="models.${i}.desc" style="min-height:60px;margin-top:6px" placeholder="ör. 28 yaşında, kısa koyu saçlı, hafif sakallı, atletik erkek">${esc(m.desc)}</textarea>
      <label>Kıyafeti</label>${o ? `<textarea data-bind="outfits.${oi}.desc" style="min-height:50px" placeholder="ör. haki parka, koyu gri kargo pantolon, bere">${esc(o.desc)}</textarea>
        <label>Ayağında / üzerinde hangi ürün?</label><select data-bind="outfits.${oi}.productId">${prodOpts(o.productId)}</select>`
        : `<button class="sm" data-act="addOutfit" data-id="${m.id}">+ Kıyafet tarif et</button>`}</div>`; }).join("")}</div>
    <button class="sm" data-act="addModel" style="margin-top:10px">+ Manken ekle</button></div>`;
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
    else if (!o && P.products.some(x => x.img)) { /* kıyafet verilmediyse ürünle basit kombin */ }
  }
}
VIEWS.w1 = () => { const w = W(); if (!P.products.length) { P.products.push({ id: uid(), name: "", desc: "", img: null, imgs: [], cutout: null, claims: [{ text: "", verified: false }] }); save(); } const hasProd = P.products.some(p => p.img);
  return `<h1>1 · Brief</h1><p class="sub">Ürünü, markayı ve istediğiniz reklamı anlatın. Gerisini Claude planlar, üretir ve kontrol eder.</p>
  <div class="card"><h2 class="ct"><span class="no">A</span>Ürün fotoğrafları</h2>
    <div class="row"><label style="margin:0">Kaç ürün?</label><input type="number" id="pCount" min="1" max="6" value="${P.products.length || 1}" style="width:80px"><button class="sm" data-act="setCount">Kutucukları oluştur</button></div>
    <div class="grid" style="margin-top:10px">${P.products.map((p, i) => `<div>
      <label class="logobox" style="width:100%;height:180px">${p.img ? `<img data-blob="${p.img}">` : `<span><b style="font-size:30px;color:var(--or)">+</b><br>Ürün ${i + 1} fotoğrafı</span>`}<input type="file" hidden multiple accept="image/*" data-file="slotProduct" data-i="${i}"></label>
      ${inp(`products.${i}.name`, p.name, "Ürün adı, ör. Flake Hi bot")}
      <div class="small muted" style="margin-top:6px">Doğrulanmış iddialar (videoda rozet olur):</div>
      ${(p.claims || []).map((c, j) => `<div class="row" style="flex-wrap:nowrap"><input type="text" data-bind="products.${i}.claims.${j}.text" value="${esc(c.text)}"><label class="row small" style="margin:0"><input type="checkbox" data-check="products.${i}.claims.${j}.verified" ${c.verified ? "checked" : ""}>doğru</label></div>`).join("")}
      <button class="sm ghost" data-act="addClaim" data-i="${i}" style="margin-top:4px">+ iddia</button></div>`).join("")}</div></div>
  <div class="card"><h2 class="ct"><span class="no">B</span>Reklamı anlatın</h2>
    <textarea id="wzBrief" style="min-height:110px" placeholder="ör. Lumberjack kış botu için 15 saniyelik Reels. Karlı çam ormanı, altın saat. Botun su geçirmezliği ve sağlamlığı öne çıksın. Ciddi ve premium bir hava olsun.">${esc(w.brief || "")}</textarea>
    <div class="grid" style="margin-top:10px">
      <div><label>Marka</label>${inp("brand", P.brand, "ör. Lumberjack")}</div>
      <div><label>Süre (sn)</label>${inp("duration", P.duration, "", "number")}</div>
      <div><label>Nerede yayınlanacak?</label><select data-wzplace>${Object.entries(PLATFORMS).flatMap(([k, pl]) => pl.items.map(([ik, t, f]) => `<option value="${k}|${ik}" ${P.platform === k && P.placement === ik ? "selected" : ""}>${pl.name} · ${t} (${f})</option>`)).join("")}</select></div>
    </div>
    <label class="row" style="margin-top:12px;font-size:15px;color:var(--tx)"><input type="checkbox" id="wzModels" ${P.useModels ? "checked" : ""}> Videoda manken olacak</label></div>
  ${P.useModels ? modelsCard() : ""}
  <div class="card"><h2 class="ct"><span class="no">C</span>Logo ve kapanış <span class="muted" style="font-weight:400;font-size:14px">(isteğe bağlı)</span></h2>
    <div class="row" style="align-items:stretch">
      <div><div class="small muted">Marka logosu</div><label class="logobox">${P.logo ? `<img data-blob="${P.logo}">` : `<span>+ Logo</span>`}<input type="file" hidden accept="image/*" data-file="logo"></label></div>
      <div><div class="small muted">Mağaza logosu</div><label class="logobox">${P.logo2 ? `<img data-blob="${P.logo2}">` : `<span>+ Logo</span>`}<input type="file" hidden accept="image/*" data-file="logo2"></label></div>
      <div style="flex:1;min-width:240px"><label style="margin-top:0">Kapanış sloganı</label>${inp("endText", P.endText, "Boş bırakırsanız Claude önerir")}
        <label>Alt bilgi</label>${inp("legal", P.legal, "ör. Yapay zeka ile üretilmiştir.")}
        <div style="margin-top:8px">${fileBtn("music", P.music ? "Müziği değiştir" : "+ Müzik", "audio/*")}</div></div></div>
    <details style="margin-top:10px"><summary>Beğendiğiniz bir örnek reklam var mı?</summary>
      <div class="small muted" style="margin:6px 0">Yükleyin; Claude temposunu ve kamera dilini örnek alır (markasını/kişilerini değil).</div>
      ${fileBtn("wzRef", w.refFrames?.length ? `Örnek yüklendi (${w.refFrames.length} kare) — değiştir` : "Örnek video yükle", "video/*")}</details></div>
  <div class="card row"><div class="muted">Sonraki adımda Claude ${P.duration - 2} saniyelik bir plan yazar ve her sahnenin karesini üretip kontrol eder (kare başı birkaç sent).</div><div class="grow"></div>
    <button data-act="wzPlan" ${hasProd ? "" : "disabled"} style="font-size:17px;padding:13px 22px">Storyboard'u hazırla →</button></div>`; };

VIEWS.w2 = () => { const w = W();
  if (!w.shots.length) return `<h1>2 · Storyboard</h1><div class="card">${wzBusy ? `Claude planlıyor…<div id="wzlog" class="wzlog">${logHTML()}</div>` : (w.log[0]?.msg.startsWith("Hata") ? `<div style="color:var(--bad);margin-bottom:8px">${esc(w.log[0].msg)}</div><button class="sm" data-act="wzReplan">Tekrar dene</button> <button class="sm ghost" data-step="w1">Brief'e dön</button>` : `Önce Brief adımını doldurup "Storyboard'u hazırla"ya basın. <button class="sm" data-step="w1">Brief'e git</button>`)}</div>`;
  const ready = w.shots.every(s => s.frame) && !wzBusy; const e = est();
  return `<h1>2 · Storyboard</h1><p class="sub">Claude'un planı ve kontrol ettiği kareler. Beğenmediğiniz sahneyi bir cümleyle değiştirin; her şey tamamsa onaylayın.</p>
  <div class="sbgrid">${w.shots.map((s, i) => `<div class="card sbcard">
    <div class="sbimg">${s.frame ? `<img data-blob="${s.frame}">` : `<div class="muted small" style="padding:20px;text-align:center">${esc(s.status)}${wzBusy ? " …" : ""}</div>`}</div>
    <div class="row" style="flex-wrap:nowrap;margin-top:8px"><b>${i + 1}. ${esc(s.title)}</b><div class="grow"></div><span class="tag">${s.dur} sn</span></div>
    <div class="small muted">${MOVES[s.move] || ""}${s.claim ? ` · rozet: <b style="color:var(--tx)">${esc(s.claim)}</b>` : ""}${s.frameScore ? ` · Claude puanı ${s.frameScore}/10` : ""}</div>
    ${s.frameIssues ? `<div class="small" style="color:#ffb38a">${esc(s.frameIssues)}</div>` : ""}${s.error ? `<div class="small" style="color:var(--bad)">${esc(s.error)}</div>` : ""}
    <div class="row" style="margin-top:8px;flex-wrap:nowrap"><input type="text" placeholder="Değişiklik iste: ör. daha yakın çek, bot kayanın üstünde olsun" data-wznote="${i}" value="${esc(s.note || "")}"><button class="sm" data-act="wzRevise" data-i="${i}" ${wzBusy ? "disabled" : ""}>Uygula</button></div>
  </div>`).join("")}</div>
  <div class="wzlog" id="wzlog">${logHTML()}</div>
  <div class="card row"><div class="muted">Onaylayınca Claude her sahnenin videosunu üretir, izler, kötüleri bir kez yeniden üretir ve kesimleri seçer; ardından montaj yapılır.<br><b style="color:var(--tx)">Tahmini maliyet: ~$${e.video.toFixed(2)}</b> <span class="small">(en fazla ~$${e.worst.toFixed(2)})</span></div><div class="grow"></div>
    <button class="ghost" data-act="wzReplan" ${wzBusy ? "disabled" : ""}>Baştan planla</button><button data-act="wzGo" ${ready ? "" : "disabled"} style="font-size:17px;padding:13px 22px">Onayla ve videoyu üret →</button></div>`; };

VIEWS.w3 = () => { const w = W(); const fin = w.final || (P.isDemo ? P.exports?.[0]?.blob : null);
  return `<h1>3 · Video</h1>
  ${fin && !wzBusy ? `<div class="finalwrap"><video data-blob="${fin}" controls playsinline class="finalvid"></video>
      <div><h2 style="margin-top:0">Reklam hazır ✓</h2><p class="muted">${P.isDemo && !w.final ? "Demo: gerçek girdilerle bu panelde üretilmiş örnek." : "Claude kareleri ve videoları kontrol etti, kesimleri seçti; Kampanya şablonuyla montajlandı."}</p>
      <button data-act="download" data-b="${fin}" data-n="${esc(P.name)}_${P.format.replace(":", "x")}.mp4" style="font-size:17px;padding:13px 22px">İndir</button>
      <h2>Diğer boyutlar</h2><div class="choice">${Object.keys(FORMATS).filter(f => f !== P.format).map(f => `<button data-act="wzFmt" data-f="${f}"><b>${f}</b><small>aynı reklamdan çıkar</small></button>`).join("")}</div>
      ${P.exports?.length > 1 ? `<h2>Çıkarılan dosyalar</h2>${P.exports.map(e => `<div class="row small"><span>${e.fmt} · ${e.W}×${e.H}</span><button class="sm ghost" data-act="download" data-b="${e.blob}" data-n="${esc(P.name)}_${e.fmt.replace(":", "x")}.mp4">İndir</button></div>`).join("")}` : ""}</div></div>` : ""}
  ${w.shots.length ? `<h2>Sahneler</h2><div class="sbgrid">${w.shots.map((s, i) => `<div class="card sbcard"><div class="sbimg">${s.video ? `<video data-blob="${s.video}" muted loop playsinline controls></video>` : s.frame ? `<img data-blob="${s.frame}">` : ""}</div>
    <div class="row" style="flex-wrap:nowrap;margin-top:8px"><b>${i + 1}. ${esc(s.title)}</b><div class="grow"></div><span class="tag ${s.video ? "ok" : ""}">${esc(s.video ? `hazır${s.videoScore ? " · " + s.videoScore + "/10" : ""}` : s.status || "bekliyor")}</span></div>
    ${s.videoIssues ? `<div class="small" style="color:#ffb38a">${esc(s.videoIssues)}</div>` : ""}${s.error ? `<div class="small" style="color:var(--bad)">${esc(s.error)} <button class="sm" data-act="wzRetry" data-i="${i}">Tekrar dene</button></div>` : ""}</div>`).join("")}</div>` : `<div class="card">Önce storyboard'u onaylayın. <button class="sm" data-step="w2">Storyboard'a git</button></div>`}
  <div class="wzlog" id="wzlog">${wzBusy ? `<b id="wzstat">${esc(w.status || "çalışıyor…")}</b>` : ""}${logHTML()}</div>`; };

/* ---------- eylemler ---------- */
Object.assign(ACTS, {
  wzPlan: async () => { const w = W(); w.brief = $("#wzBrief").value; save(); if (!S.token) return askKey(); step = "w2"; if (w.shots.length && !confirm("Mevcut storyboard silinip yeniden planlansın mı?")) { render(); return; } w.shots = []; w.final = null; render(); runBoard(); },
  wzReplan: () => { if (W().shots.length && !confirm("Storyboard baştan planlansın mı? Mevcut kareler silinir.")) return; W().shots = []; W().final = null; save(); render(); runBoard(); },
  wzRevise: async el => { const i = +el.dataset.i; const w = W(); const s = w.shots[i]; const note = document.querySelector(`[data-wznote="${i}"]`).value.trim(); if (!note) return;
    wzBusy = true; s.note = note; s.status = "Claude sahneyi düzenliyor"; s.frame = null; s.tries = 0; render();
    try { const out = parseJSON(await claude([{ type: "text", text: `Shot to revise: ${JSON.stringify({ title: s.title, move: s.move, frame_prompt: s.framePrompt, motion_prompt: s.motionPrompt })}\nClient request (Turkish): ${note}\nReturn ONLY JSON {"title":"TR","move":"${Object.keys(MOVE_EN).join("|")}","frame_prompt":"EN","motion_prompt":"EN"}` }], { system: DIRECTOR_RULES, maxTokens: 900 }));
      Object.assign(s, { title: out.title || s.title, move: MOVE_EN[out.move] ? out.move : s.move, framePrompt: out.frame_prompt || s.framePrompt, motionPrompt: out.motion_prompt || s.motionPrompt, video: null, vtries: 0 });
      await makeFrame(s, wzRender); s.note = ""; } catch (e) { s.error = e.message; toast(e.message, 7000); } finally { wzBusy = false; save(); render(); } },
  wzGo: () => { W().shots.forEach(s => { s.video = null; s.vtries = 0; s.error = null; }); runVideos(); },
  wzRetry: el => { const s = W().shots[+el.dataset.i]; s.error = null; s.vtries = 0; runVideos(); },
  wzFmt: el => busy(el, async () => { const id = await exportVideo(el.dataset.f, 1, m => toast(m, 2500)); toast("Hazır: " + el.dataset.f); render(); }),
});
Object.assign(FILES, {
  wzRef: async f => { const id = await putBlob(f); const v = document.createElement("video"); v.muted = true; v.src = await blobURL(id); await new Promise(r => v.onloadedmetadata = r);
    const n = 8; const times = Array.from({ length: n }, (_, k) => (k + 0.5) * v.duration / n); W().refFrames = (await videoFrames(id, times, 512)).frames; },
});
document.addEventListener("change", e => {
  const t = e.target;
  if (t.dataset.wzplace !== undefined) { const [pk, ik] = t.value.split("|"); const it = PLATFORMS[pk].items.find(x => x[0] === ik); P.platform = pk; P.placement = ik; P.format = it[2]; save(); }
  if (t.id === "wzModels") { P.useModels = t.checked; save(); render(); }
  if (t.id === "wzBrief") { W().brief = t.value; save(); }
  if (t.dataset.wznote !== undefined) { W().shots[+t.dataset.wznote].note = t.value; }
});
/* demo: sihirbaz görünümü için mevcut demo sahnelerinden doldur */
(function patchDemo() {
  const fill = () => { for (const p of projects) if (p.isDemo && !p.wz?.shots?.length && p.shots?.length) {
    p.wz = { stage: "video", brief: "Lumberjack Flake Hi kış botu için 15 saniyelik Instagram Reels reklamı. Karlı çam ormanı, altın saat ışığı. Su geçirmezlik ve soft shell kumaş öne çıksın; premium ve sakin bir hava.", log: [],
      shots: p.shots.map((s, i) => ({ id: s.id, title: ["Karlı kütükte bot", "Etrafında dönüş", "Bağcık ve logo detayı", "Kara basış"][i] || `Sahne ${i + 1}`, dur: s.dur, move: s.move, productId: s.productId, people: [], claim: s.claim,
        framePrompt: s.action, motionPrompt: s.action, frame: s.startFrame, video: s.takes?.[0]?.blob, videoLen: s.takes?.[0]?.len, trimIn: s.trimIn, status: "video hazır" })) }; DB.put("projects", p.id, p); } };
  const iv = setInterval(() => { if (typeof projects !== "undefined" && projects.some(p => p.isDemo)) { fill(); clearInterval(iv); if (["w1", "w2", "w3"].includes(step)) render(); } }, 500);
})();
if (["w1", "w2", "w3"].includes(step)) render();

Object.assign(DEMO_HELP, {
  w1: ["Brief", "Reklamı anlatmak için tek sayfa: ürün fotoğrafları, doğrulanmış iddialar, birkaç cümlelik tarif, marka ve platform. 'Storyboard'u hazırla'ya basınca Claude planı yazar ve kareleri üretip kontrol eder."],
  w2: ["Storyboard", "Claude'un planı: her sahnenin karesi, süresi, kamera hareketi ve rozet iddiası. Beğenmediğiniz sahneye bir cümle yazıp 'Uygula'ya basın; Claude düzeltip yeniden üretir. Tamamsa onaylayın."],
  w3: ["Video", "Onaydan sonra Claude her sahnenin videosunu üretir, izler, kötüleri yeniden üretir ve en iyi kesimi seçer; Kampanya şablonuyla montajlanır. Buradan indirip diğer boyutları da çıkarabilirsiniz."],
});
