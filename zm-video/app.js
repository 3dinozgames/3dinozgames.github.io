/* ZM Video — tarayıcıda çalışan reklam video stüdyosu.
   Veriler bu tarayıcıda (IndexedDB) durur; üretim Supabase proxy üzerinden Higgsfield API'ye gider. */
"use strict";

/* ---------- küçük yardımcılar ---------- */
const $ = (s, r = document) => r.querySelector(s);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const uid = () => Math.random().toString(36).slice(2, 10);
const sleep = ms => new Promise(r => setTimeout(r, ms));
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
function toast(msg, ms = 3500) { const d = document.createElement("div"); d.textContent = msg; $("#toast").appendChild(d); setTimeout(() => d.remove(), ms); }

/* ---------- IndexedDB ---------- */
const DB = (() => {
  let dbp;
  const open = () => dbp ||= new Promise((res, rej) => {
    const r = indexedDB.open("zm-video", 1);
    r.onupgradeneeded = () => { r.result.createObjectStore("projects"); r.result.createObjectStore("blobs"); };
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  });
  const tx = async (store, mode, fn) => { const db = await open(); return new Promise((res, rej) => { const t = db.transaction(store, mode); const q = fn(t.objectStore(store)); t.oncomplete = () => res(q?.result); t.onerror = () => rej(t.error); }); };
  return {
    get: (s, k) => tx(s, "readonly", o => o.get(k)),
    put: (s, k, v) => tx(s, "readwrite", o => o.put(v, k)),
    del: (s, k) => tx(s, "readwrite", o => o.delete(k)),
    keys: s => tx(s, "readonly", o => o.getAllKeys()),
  };
})();
const urlCache = new Map();
async function putBlob(blob) { const id = "b_" + uid();
  /* Safari: dosya seçiciden gelen File nesneleri IndexedDB'de "dosyaya bağlı" saklanır ve sonra boş okunabilir; baytları belleğe kopyalayıp öyle saklıyoruz */
  if (blob instanceof Blob) { const buf = await blob.arrayBuffer(); if (!buf.byteLength) throw new Error("Dosya boş ya da okunamadı"); blob = new Blob([buf], { type: blob.type || "application/octet-stream" }); }
  await DB.put("blobs", id, blob); return id; }
async function getBlob(id) { if (!id) return null; const loc = await DB.get("blobs", id); if (loc) return loc;
  if (/^https?:\/\//.test(id)) { try { const r = await fetch(id); if (!r.ok) return null; const b = await r.blob(); await DB.put("blobs", id, b); return b; } catch { return null; } }
  return await Cloud.getBlob(id); }
async function blobURL(id) { if (!id) return ""; if (urlCache.has(id)) return urlCache.get(id); const b = await getBlob(id); if (!b) return ""; const u = URL.createObjectURL(b); urlCache.set(id, u); return u; }
/* <img data-blob="id"> öğelerini doldurur */
async function hydrate(root = document) { for (const el of root.querySelectorAll("[data-blob]")) { const id = el.dataset.blob; if (!id) continue; const u = await blobURL(id); if (u && el.getAttribute("src") !== u) el.src = u; }
  for (const el of root.querySelectorAll("[data-poster]")) { const u = await blobURL(el.dataset.poster); if (u) el.poster = u; } }

/* ---------- ayarlar ---------- */
const DEFAULT_TEMPLATES = {
  image: { path: "/nano-banana-pro/edit", body: { prompt: "{{prompt}}", image_urls: "{{image_urls}}", aspect_ratio: "{{aspect}}" } },
  video: { path: "/bytedance/seedance-2.0/image-to-video", body: { prompt: "{{prompt}}", image_url: "{{start_image}}", reference_image_urls: "{{image_urls}}", reference_video_urls: "{{video_refs}}", duration: "{{duration}}", aspect_ratio: "{{aspect}}", resolution: "{{resolution}}" } },
  cutout: { path: "", body: { image_url: "{{image}}" } },
};
/* model kataloğu — Higgsfield API'de doğrulanmış yollar (Aralık 2026). Fiyatlar tahminidir. */
const AR_IMG = { "9:16": "9:16", "1:1": "1:1", "4:5": "3:4", "16:9": "16:9", "3:4": "3:4", "4:3": "4:3" };
const MODELS = {
  image: {
    auto: { name: "Otomatik (önerilen)", note: "Her görsel için en uygun modeli kendisi seçer", usd: 0.03,
      build: (prompt, urls, ar) => (urls.length && urls.length <= 3 ? MODELS.image.qwen_image_3 : MODELS.image.grok_image_2).build(prompt, urls, ar) },
    nano_banana_pro: { name: "Nano Banana Pro", note: "Google'ın görsel modeli; ürün ve yüz tutarlılığında çok güçlü", usd: 0.04, probe: "/nano-banana-pro/edit",
      build: (prompt, urls, ar) => ({ path: urls.length ? "/nano-banana-pro/edit" : "/nano-banana-pro", body: { prompt, aspect_ratio: AR_IMG[ar] || "1:1", ...(urls.length ? { image_urls: urls.slice(0, 10) } : {}) } }) },
    grok_image_2: { name: "Grok Image 2", note: "10'a kadar referans görsel; ürün + manken + kombini birlikte tutar, en yüksek çözünürlük", usd: 0.03,
      build: (prompt, urls, ar) => ({ path: "/xai/grok-imagine-image-2.0", body: { prompt, aspect_ratio: AR_IMG[ar] || "auto", resolution: "2k", quality: "medium", ...(urls.length ? { image_urls: urls.slice(0, 10) } : {}) } }) },
    qwen_image_3: { name: "Qwen Image 3", note: "Ürüne çok sadık, logo yazıları en net; en fazla 3 referans görsel", usd: 0.03,
      build: (prompt, urls, ar) => urls.length ? { path: "/alibaba/qwen-image-3/edit", body: { prompt, image_urls: urls.slice(0, 3), aspect_ratio: AR_IMG[ar] || "1:1", resolution: "2k" } }
        : { path: "/alibaba/qwen-image-3/text-to-image", body: { prompt, aspect_ratio: AR_IMG[ar] || "1:1", resolution: "2k" } } },
    soul_2: { name: "Higgsfield Soul 2", note: "Moda / editoryal fotoğraf havası; referans görsel kullanmaz", usd: 0.03,
      build: (prompt, urls, ar) => ({ path: "/higgsfield-ai/soul/v2/standard", body: { prompt, aspect_ratio: AR_IMG[ar] || "9:16" } }) },
  },
  video: {
    seedance_2_5: { name: "Seedance 2.5", note: "Referans videodan kamera hareketi kopyalar, ürün ve yüz tutarlılığı iyi (önerilen)", draft: 0.03, final: 0.1177, ver: "2.5" },
    seedance_2_0: { name: "Seedance 2.0", note: "Daha ucuz; kısa ve basit çekimler için yeterli", draft: 0.025, final: 0.09, ver: "2.0" },
    kling_3: { name: "Kling 3.0", note: "Güçlü insan hareketi ve fizik; başlangıç karesi gerekir, referans video kullanmaz", draft: 0.06, final: 0.14, kling: true },
  },
};
const AR_VID = { "9:16": "9:16", "1:1": "1:1", "4:5": "3:4", "16:9": "16:9" };
/* bazı modeller hesapta kapalı olabilir: boş istekle kontrol edilir (üretim başlatmaz) */
const modelState = {};
async function probeModels() {
  for (const [id, m] of Object.entries(MODELS.image)) {
    if (!m.probe || modelState[id]) continue; modelState[id] = "checking";
    try { const r = await fetch(S.proxy + "/api" + m.probe, { method: "POST", headers: { ...AH(), "content-type": "application/json" }, body: '{"prompt":0}' }); const t = await r.text();
      modelState[id] = /model_disabled|model_not_found|model_blocked/.test(t) ? "off" : "on"; } catch { modelState[id] = null; }
  }
  if (step === "proj") render();
}
/* sahne videosu isteğini seçili modele göre kurar */
function buildVideo(m, { prompt, startUrl, refUrls, videoUrls, dur, mode }) {
  if (m.kling) {
    if (!startUrl) throw new Error("Kling için önce başlangıç karesi gerekir.");
    return { path: mode === "final" ? "/kling-video/v3.0/pro/image-to-video" : "/kling-video/v3.0-turbo/image-to-video", body: { image_url: startUrl, prompt: prompt.slice(0, 2500), duration: clamp(dur, 3, 15), sound: "off" } };
  }
  const res = mode === "final" ? "1080p" : "480p"; const base = `/bytedance/seedance-${m.ver}`; const d = clamp(dur, 4, 30);
  if (videoUrls.length || !startUrl) {
    const imgs = [startUrl, ...refUrls].filter(Boolean).slice(0, 30);
    if (!imgs.length && !videoUrls.length) throw new Error("Bu sahne için ürün görseli ya da başlangıç karesi gerekli.");
    const lead = startUrl ? "The first reference image is the exact opening frame of the shot. " : "";
    const vlead = videoUrls.length ? "Copy only the camera movement, framing and timing of the reference video; do not copy its people, products, text or logos. " : "";
    return { path: `${base}/reference-to-video`, body: { prompt: lead + vlead + prompt, ...(imgs.length ? { image_urls: imgs } : {}), ...(videoUrls.length ? { video_urls: videoUrls } : {}), duration: d, resolution: res, aspect_ratio: AR_VID[P.format] || "9:16", generate_audio: false } };
  }
  return { path: `${base}/image-to-video`, body: { image_url: startUrl, prompt, duration: d, resolution: res, generate_audio: false } };
}
const DEFAULT_SETTINGS = {
  proxy: "https://qpyojavkynsrjdsfldje.supabase.co/functions/v1/zm-video-proxy",
  token: "",
  rates: { videoDraftSec: 0.03, videoFinalSec: 0.1177, image: 0.04 },
  statusPath: "/requests/{id}/status",
};
let S = Object.assign(structuredClone(DEFAULT_SETTINGS), JSON.parse(localStorage.getItem("zm-settings") || "{}"));
const saveSettings = () => localStorage.setItem("zm-settings", JSON.stringify(S));

/* ---------- proje modeli ---------- */
const FORMATS = { "9:16": [1080, 1920], "1:1": [1080, 1080], "4:5": [1080, 1350], "16:9": [1920, 1080] };
const MOVES = {
  "": "— seç —",
  static: "Sabit kamera", push: "Yavaş yaklaşma (push-in)", pull: "Uzaklaşma (pull-out)", panL: "Sola pan", panR: "Sağa pan",
  tiltU: "Yukarı tilt", tiltD: "Aşağı tilt", orbit: "Ürün etrafında dönüş (orbit)", track: "Takip (tracking)", handheld: "Omuz kamerası",
  low: "Yer seviyesi alçak açı", macro: "Makro detay", drone: "Drone / üstten", whip: "Hızlı geçiş (whip pan)",
};
const MOVE_EN = {
  static: "locked-off static camera", push: "slow dolly push-in", pull: "slow dolly pull-out", panL: "smooth pan to the left", panR: "smooth pan to the right",
  tiltU: "tilt up from the feet to the face", tiltD: "tilt down from the face to the feet", orbit: "camera orbits around the product", track: "tracking shot following the subject",
  handheld: "subtle handheld camera", low: "ground-level low-angle camera very close to the product", macro: "macro close-up on product details", drone: "aerial top-down drone shot", whip: "fast whip pan transition",
};
function newProject(name = "Yeni proje") {
  return {
    id: "p_" + uid(), owner: Cloud.uid() || undefined, name, created: Date.now(), format: "9:16", duration: 15, setting: "", style: "photoreal cinematic commercial, natural light",
    brand: "", imageModel: "auto", videoModel: "seedance_2_5", useModels: false, editStyle: "campaign", badgeColor: "#1f5a3d", boardApproved: false, logo: null, legal: "", endText: "", music: null, uploaded: {},
    products: [], models: [], outfits: [], refs: [], shots: [], costs: [], exports: [],
  };
}
let P = null, projects = [];
let saveT;
async function removeProject(p) { if (P?.id === p.id) clearTimeout(saveT); projects = projects.filter(x => x.id !== p.id); if (P?.id === p.id) P = projects[0] || null;
  if (localStorage.getItem("zm-last") === p.id) localStorage.removeItem("zm-last"); render(); await DB.del("projects", p.id); await Cloud.remove(p.id); toast(`"${p.name}" silindi`); }
function save() { if (!P) return; P.updated = Date.now(); clearTimeout(saveT); const p = P; saveT = setTimeout(() => { DB.put("projects", p.id, p); Cloud.queue(p); }, 300); }
/* ---------- Demo proje: paneli anlatmak ve denemek için her zaman listede ---------- */
/* demo/demo.json: gerçek girdilerle baştan sona üretilmiş örnek projenin dosyaları */
async function fetchBlobSafe(u) { if (!u) return null; try { const r = await fetch(u); if (!r.ok) return null; return await putBlob(await r.blob()); } catch { return null; } }
async function demoManifest() { try { const r = await fetch("demo/demo.json?t=" + Date.now()); return r.ok ? await r.json() : null; } catch { return null; } }
async function buildDemo(id, mf) {
  mf ||= await demoManifest(); if (!mf) throw new Error("Demo dosyası yüklenemedi");
  const A = mf.assets; const get = u => fetchBlobSafe(u);
  const [boot, logo, logo2, music, final] = await Promise.all([A.boot, A.logo, A.logo2, A.music, A.final].map(get));
  const frames = await Promise.all((A.frames || []).map(get)); const takes = await Promise.all((A.takes || []).map(get));
  const p = newProject(mf.name); if (id) p.id = id;
  Object.assign(p, { isDemo: true, demoVersion: mf.version, brand: mf.brand, platform: "instagram", placement: "reels", format: "9:16", duration: mf.duration, useModels: false,
    setting: mf.setting, logo, logoInfo: logo ? { transparent: true, w: 132, h: 95 } : null, logo2, logo2Info: logo2 ? { transparent: true, w: 292, h: 84 } : null,
    logoPos: "tr", logoSize: 22, editStyle: "campaign", badgeColor: "#1f5a3d", endDur: 2, music, endText: mf.endText, legal: mf.legal, boardApproved: !!mf.approved, approvedAt: Date.now() });
  const prodId = uid();
  p.products = [{ id: prodId, name: mf.product.name, desc: mf.product.desc, img: boot, imgs: boot ? [boot] : [], cutout: null, claims: mf.product.claims.map(c => ({ ...c })) }];
  p.shots = mf.shots.map((s, k) => { const t = takes[k] ? { id: uid(), mode: "final", status: "hazır", blob: takes[k], len: s.takeLen || 5, t: Date.now() } : null;
    return { id: uid(), productId: prodId, modelIds: [], move: s.move, dur: s.dur, action: s.action, claim: s.claim || "", genDur: 5, trimIn: s.trimIn || 0,
      startFrame: frames[k] || null, frameSource: frames[k] ? mf.frameSource : undefined, takes: t ? [t] : [], chosen: t?.id || null }; });
  p.exports = final ? [{ id: uid(), blob: final, fmt: "9:16", W: 1080, H: 1920, t: Date.now(), note: mf.finalNote }] : [];
  p.costs = (mf.costs || []).map(c => ({ ...c, t: Date.now() }));
  p.created = p.updated = Date.now() - 1000;
  await DB.put("projects", p.id, p); return p;
}
async function ensureDemo() {
  const mf = await demoManifest(); if (!mf) return;
  const old = projects.find(p => p.isDemo);
  if (old && old.demoVersion === mf.version) return;
  const p = await buildDemo(old?.id, mf);
  projects = old ? projects.map(x => x.id === p.id ? p : x) : [...projects, p]; if (!P || P.id === p.id) P = p;
}
async function loadProjects() {
  const keys = await DB.keys("projects");
  projects = (await Promise.all(keys.map(k => DB.get("projects", k)))).filter(Boolean).filter(p => Cloud.mine(p)).sort((a, b) => (b.isDemo - a.isDemo) || (b.updated || b.created) - (a.updated || a.created));
  const last = localStorage.getItem("zm-last");
  P = projects.find(p => p.id === last) || projects[0] || null;
  for (const p of projects) { if (!MODELS.image[p.imageModel] || p.imageModel === "nano_banana_pro") p.imageModel = "auto"; if (!MODELS.video[p.videoModel]) p.videoModel = "seedance_2_5"; p.boardApproved ??= false; p.useModels ??= p.models.length > 0; }
}
function setPath(obj, path, val) { const ks = path.split("."); let o = obj; for (let i = 0; i < ks.length - 1; i++) o = o[ks[i]]; o[ks.at(-1)] = val; }
const byId = (arr, id) => arr.find(x => x.id === id);

/* ---------- API (proxy) ---------- */
const LOW_CREDIT_MSG = "Higgsfield API bakiyesi yetersiz. Panel, Higgsfield'ın API hesabını kullanır (uygulama kredilerinden ayrıdır): cloud.higgsfield.ai → Billing'den bakiye ekleyip 'Tekrar dene'ye basın.";
const lowCredit = m => /credit balance is too low|insufficient (credit|balance|funds)|top up your balance|not enough credits/i.test(String(m || ""));
async function api(path, { method = "GET", body } = {}) {
  if (!S.proxy || !AUTH()) throw new Error("Önce Bağlantı adımında proxy adresi ve uygulama anahtarını girin.");
  const r = await fetch(S.proxy + "/api" + path, { method, headers: { ...AH(), ...(body ? { "content-type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const t = await r.text(); let j; try { j = JSON.parse(t); } catch { j = { raw: t }; }
  if (!r.ok) { const d = j?.detail || j?.error || t; const ds = typeof d === "string" ? d : JSON.stringify(d); if (lowCredit(ds) || r.status === 402) throw new Error(LOW_CREDIT_MSG); throw new Error(r.status === 401 ? "Erişim anahtarı yanlış." : `Higgsfield: ${ds}`.slice(0, 300)); }
  return j;
}
async function uploadBlob(id) {
  if (!id) return null;
  if (P.uploaded[id]) return P.uploaded[id];
  const b = await getBlob(id);
  const r = await fetch(S.proxy + "/upload", { method: "POST", headers: { ...AH(), "x-content-type": b.type || "application/octet-stream" }, body: b });
  const j = await r.json(); if (!r.ok || !j.public_url) throw new Error("Yükleme hatası: " + JSON.stringify(j).slice(0, 200));
  P.uploaded[id] = j.public_url; save(); return j.public_url;
}
function fill(tpl, vars) {
  if (typeof tpl === "string") { const m = tpl.match(/^\{\{(\w+)\}\}$/); if (m) return vars[m[1]]; return tpl.replace(/\{\{(\w+)\}\}/g, (_, k) => vars[k] ?? ""); }
  if (Array.isArray(tpl)) return tpl.map(x => fill(x, vars));
  if (tpl && typeof tpl === "object") { const o = {}; for (const [k, v] of Object.entries(tpl)) { const f = fill(v, vars); if (f === undefined || f === null || f === "" || (Array.isArray(f) && !f.length)) continue; o[k] = f; } return o; }
  return tpl;
}
function logCost(kind, label, usd) { P.costs.push({ t: Date.now(), kind, label, usd: +usd.toFixed(4) }); save(); updateCost(); }
async function submit(kind, req, label, usd) {
  const j = await api(req.path, { method: "POST", body: req.body });
  const id = j.request_id || j.id || j.requestId; if (!id) throw new Error("İstek kimliği dönmedi: " + JSON.stringify(j).slice(0, 200));
  logCost(kind, label, usd); return id;
}
const resultURL = j => j?.video?.url || j?.images?.[0]?.url || j?.image?.url || j?.output?.url || j?.result?.url || (typeof j?.output === "string" ? j.output : null);
async function waitResult(id, onTick, maxMs) { const t0 = Date.now();
  for (let i = 0; i < 400; i++) { if (maxMs && Date.now() - t0 > maxMs) throw new Error("Üretim " + Math.round(maxMs / 60e3) + " dakikadır bitmedi (Higgsfield takıldı)");
    const j = await api(S.statusPath.replace("{id}", id));
    onTick?.(j.status);
    if (j.status === "completed") return j;
    if (["failed", "nsfw", "canceled"].includes(j.status)) throw new Error(lowCredit(j.error) ? LOW_CREDIT_MSG : "Üretim durumu: " + j.status + (j.error ? " — " + j.error : ""));
    await sleep(i < 6 ? 3000 : 6000);
  }
  throw new Error("Zaman aşımı");
}
async function fetchToBlob(url) { const r = await fetch(url); if (!r.ok) throw new Error("İndirme " + r.status); return putBlob(await r.blob()); }
async function genImage(prompt, imageBlobIds, aspect, label) {
  const urls = []; for (const b of imageBlobIds.filter(Boolean)) urls.push(await uploadBlob(b));
  let m = MODELS.image[P.imageModel] || MODELS.image.grok_image_2;
  if (modelState[P.imageModel] === "off") { toast(`${m.name} şu an kapalı; bu görsel Grok Image 2 ile üretiliyor.`); m = MODELS.image.grok_image_2; }
  let id;
  try { id = await submit("image", m.build(prompt, urls, aspect), label, m.usd); }
  catch (e) { if (!/model_disabled|model_not_found|model_blocked/.test(e.message) || m === MODELS.image.grok_image_2) throw e;
    modelState[P.imageModel] = "off"; toast(`${m.name} şu an kapalı; Grok Image 2 ile üretiliyor.`); m = MODELS.image.grok_image_2; id = await submit("image", m.build(prompt, urls, aspect), label, m.usd); }
  const j = await waitResult(id, null, 6 * 60e3); const u = resultURL(j); if (!u) throw new Error("Sonuç görseli yok");
  return fetchToBlob(u);
}

/* ---------- prompt kurucu ---------- */
const ASPECT_EN = { "9:16": "Vertical 9:16", "1:1": "Square 1:1", "4:5": "Vertical 4:5", "16:9": "Horizontal 16:9" };
function outfitFor(modelId) { return P.outfits.find(o => o.modelId === modelId); }
function composePrompt(sh) {
  const prod = byId(P.products, sh.productId);
  const people = (P.useModels ? sh.modelIds || [] : []).map(mid => { const m = byId(P.models, mid); if (!m) return ""; const o = outfitFor(mid); const op = o && byId(P.products, o.productId);
    return `${m.name || "model"} (${m.desc || "as in the reference photo"})${o ? `, wearing ${o.desc || "the outfit in the reference image"}` : ""}${op ? ` and ${op.name}` : ""}`; }).filter(Boolean);
  if (!P.useModels) people.length = 0;
  const parts = [
    `${ASPECT_EN[P.format]} ${P.style}.`,
    sh.move ? `Camera: ${MOVE_EN[sh.move]}.` : "",
    sh.refNote ? `Camera reference: ${sh.refNote}.` : "",
    people.length ? `Cast: ${people.join("; ")}. Keep faces, outfits and colors identical to the reference images.` : (!P.useModels ? "Product-only shot, no people, no hands, no models." : ""),
    sh.action ? `Action: ${sh.action}.` : "",
    P.setting ? `Setting: ${P.setting}.` : "",
    prod ? `Hero product: ${prod.name}${prod.desc ? " — " + prod.desc : ""}, exact shape, color and details as in the product reference image, clearly visible.` : "",
    "Realistic physics and natural motion. Keep the product's own logo and printed text exactly as in the reference, sharp and legible. Do not add any other text, captions, watermarks or extra logos.",
  ];
  return parts.filter(Boolean).join(" ");
}

/* ---------- kural denetimi ---------- */
function checkRules() {
  const w = []; const sh = P.shots;
  const total = sh.reduce((a, s) => a + (+s.dur || 0), 0) + (P.endText || P.logo ? 2 : 0);
  if (Math.abs(total - P.duration) > 0.6) w.push(`Toplam süre ${total.toFixed(1)} sn, hedef ${P.duration} sn.`);
  sh.forEach((s, i) => {
    if (!s.productId) w.push(`Sahne ${i + 1}: ürün seçilmemiş.`);
    if (i && P.products.length > 1 && s.productId && s.productId === sh[i - 1].productId && s.claim) w.push(`Sahne ${i + 1}: aynı ürün arka arkaya.`);
    (P.useModels ? s.modelIds || [] : []).forEach(mid => { if (!outfitFor(mid)) w.push(`Sahne ${i + 1}: ${byId(P.models, mid)?.name || "manken"} için kilitli kombin yok.`); });
  });
  const claims = sh.map(s => (s.claim || "").trim().toLowerCase()).filter(Boolean);
  claims.forEach((c, i) => { if (claims.indexOf(c) !== i) w.push(`"${c}" iddiası birden fazla sahnede.`); });
  for (const s of sh) if (s.claim) { const p = byId(P.products, s.productId); const ok = p?.claims?.some(c => c.verified && c.text.trim().toLowerCase() === s.claim.trim().toLowerCase()); if (!ok) w.push(`"${s.claim}" iddiası ürün kartında doğrulanmış değil.`); }
  return w;
}

/* ---------- referans analizi (tarayıcıda sahne tespiti) ---------- */
async function analyzeRef(ref, onProg) {
  const v = document.createElement("video"); v.muted = true; v.playsInline = true; v.src = await blobURL(ref.blob);
  await new Promise((r, j) => { v.onloadeddata = r; v.onerror = () => j(new Error("Video açılamadı")); });
  const dur = v.duration; ref.duration = dur;
  const c = document.createElement("canvas"); c.width = 64; c.height = 36; const cx = c.getContext("2d", { willReadFrequently: true });
  const seek = t => new Promise(r => { v.onseeked = r; v.currentTime = t; });
  const step = 0.1; let prev = null; const diffs = [];
  for (let t = 0; t < dur; t += step) {
    await seek(t); cx.drawImage(v, 0, 0, 64, 36); const d = cx.getImageData(0, 0, 64, 36).data;
    const g = new Uint8Array(64 * 36); for (let i = 0; i < g.length; i++) g[i] = (d[i * 4] * 3 + d[i * 4 + 1] * 6 + d[i * 4 + 2]) / 10;
    let s = 0; if (prev) for (let i = 0; i < g.length; i++) s += Math.abs(g[i] - prev[i]); diffs.push({ t, d: prev ? s / g.length : 0 }); prev = g;
    onProg?.(t / dur);
  }
  const cuts = [0];
  for (let i = 1; i < diffs.length; i++) {
    const win = diffs.slice(Math.max(1, i - 8), i).map(x => x.d).sort((a, b) => a - b); const med = win[Math.floor(win.length / 2)] || 0;
    if (diffs[i].d > Math.max(22, med * 3.5) && diffs[i].t - cuts.at(-1) > 0.4) cuts.push(diffs[i].t);
  }
  cuts.push(dur);
  const tc = document.createElement("canvas"); tc.width = 320; tc.height = Math.round(320 * v.videoHeight / v.videoWidth); const tx = tc.getContext("2d");
  const shots = [];
  for (let i = 0; i < cuts.length - 1; i++) {
    const t0 = cuts[i], t1 = cuts[i + 1]; await seek(Math.min(dur - 0.05, (t0 + t1) / 2)); tx.drawImage(v, 0, 0, tc.width, tc.height);
    const thumb = await putBlob(await new Promise(r => tc.toBlob(r, "image/jpeg", 0.85)));
    // basit hareket ipucu: başlangıç ve bitiş karelerinin ölçek/kayma farkı
    shots.push({ id: uid(), t0: +t0.toFixed(2), t1: +t1.toFixed(2), thumb, move: "", note: "", blur: null, clip: null });
  }
  ref.w = v.videoWidth; ref.h = v.videoHeight; ref.shots = shots;
}

/* ---------- ffmpeg.wasm ---------- */
let ff = null, ffLog = [];
async function getFF(onMsg) {
  if (ff) return ff;
  onMsg?.("Video motoru yükleniyor (~32 MB, ilk sefer)…");
  const { FFmpeg } = FFmpegWASM; const toBlobURL = async (u, type) => URL.createObjectURL(new Blob([await (await fetch(u)).arrayBuffer()], { type }));
  const base = new URL("vendor/core", location.href).href;
  const f = new FFmpeg(); f.on("log", ({ message }) => { ffLog.push(message); if (ffLog.length > 400) ffLog.shift(); });
  await f.load({ coreURL: await toBlobURL(`${base}/ffmpeg-core.js`, "text/javascript"), wasmURL: await toBlobURL(`${base}/ffmpeg-core.wasm`, "application/wasm") });
  ff = f; return ff;
}
async function ffRun(args) { ffLog = []; const code = await ff.exec(args); if (code !== 0) throw new Error("ffmpeg hata: " + ffLog.slice(-6).join(" | ")); }
async function writeBlob(name, id) { await ff.writeFile(name, new Uint8Array(await (await getBlob(id)).arrayBuffer())); }
async function readOut(name, type = "video/mp4") { const d = await ff.readFile(name); await ff.deleteFile(name).catch(() => {}); return new Blob([d.buffer], { type }); }

/* referans sahnesinden ≥2 sn, isteğe bağlı logo bulanıklaştırılmış klip */
async function makeRefClip(ref, s) {
  await getFF(toast);
  await writeBlob("ref.mp4", ref.blob);
  const len = s.t1 - s.t0; const slow = len < 2.05 ? (2.1 / len) : 1;
  let vf = `setpts=${slow.toFixed(4)}*PTS,scale=720:-2`;
  if (s.blur) { const b = s.blur; vf = `split[a][b];[b]crop=iw*${b.w}:ih*${b.h}:iw*${b.x}:ih*${b.y},boxblur=12:2[bl];[a][bl]overlay=W*${b.x}:H*${b.y},` + vf; }
  await ffRun(["-ss", String(s.t0), "-t", String(len), "-i", "ref.mp4", "-filter_complex", vf, "-an", "-r", "24", "-c:v", "libx264", "-preset", "veryfast", "-crf", "22", "-pix_fmt", "yuv420p", "clip.mp4"]);
  s.clip = await putBlob(await readOut("clip.mp4")); save();
}

/* ---------- kaplama (overlay) çizimi ---------- */
async function loadImg(id) { if (!id) return null; const img = new Image(); img.src = await blobURL(id); await img.decode(); return img; }
function wrap(ctx, text, maxW) { const words = text.split(/\s+/); const lines = []; let l = ""; for (const w of words) { const t = l ? l + " " + w : w; if (ctx.measureText(t).width > maxW && l) { lines.push(l); l = w; } else l = t; } if (l) lines.push(l); return lines; }
/* ---------- kurgu şablonları ----------
   "campaign": onaylanan Lumberjack/Instreet reklamındaki yerleşim — mağaza logosu sağ üstte, iddia rozeti altında,
   marka logosu alt ortada, alt bilgi koyu bantta, kapanışta hareketli arka plan üstünde büyük logo + slogan + marka.
   Katmanlar: static (sahne boyunca sabit), fade (sahne başında yumuşakça belirir), end (kapanış kartı). */
const FONT = "Montserrat, Inter, Arial, sans-serif";
function paintOverlay(x, W, H, opts = {}, logo, logo2) {
  if ((P.editStyle || "campaign") === "simple") { if (opts.layer === "fade") return; return paintSimple(x, W, H, opts, logo, logo2); }
  return paintCampaign(x, W, H, opts, logo, logo2);
}
function fitImg(img, maxW, maxH) { let w = maxW, h = w * img.height / img.width; if (h > maxH) { h = maxH; w = h * img.width / img.height; } return [w, h]; }
function shadowed(x, fn, blur, alpha = 0.55) { x.save(); x.shadowColor = `rgba(0,0,0,${alpha})`; x.shadowBlur = blur; x.shadowOffsetY = blur / 4; fn(); x.restore(); }
function badgeIcon(claim) { const c = (claim || "").toLocaleLowerCase("tr"); if (/su |su$|geçirmez|water|yağmur|ıslan|nem/.test(c)) return "drops"; if (/kar|soğuk|kış|termal|ısı|sıcak/.test(c)) return "snow"; if (/hafif|light/.test(c)) return "feather"; return "check"; }
function drawIcon(x, kind, cx, cy, s) {
  x.save(); x.fillStyle = "#fff"; x.strokeStyle = "#fff"; x.lineCap = "round"; x.lineJoin = "round";
  const drop = (dx, dy, r) => { x.beginPath(); x.moveTo(dx, dy - r * 1.7); x.bezierCurveTo(dx + r * 0.2, dy - r * 1.1, dx + r, dy - r * 0.4, dx + r, dy + r * 0.15); x.arc(dx, dy + r * 0.15, r, 0, Math.PI); x.bezierCurveTo(dx - r, dy - r * 0.4, dx - r * 0.2, dy - r * 1.1, dx, dy - r * 1.7); x.fill(); };
  if (kind === "drops") { drop(cx - s * 0.42, cy, s * 0.42); drop(cx + s * 0.42, cy + s * 0.08, s * 0.36); }
  else if (kind === "snow") { x.lineWidth = s * 0.14; for (let k = 0; k < 6; k++) { const a = k * Math.PI / 3; x.beginPath(); x.moveTo(cx, cy); x.lineTo(cx + Math.cos(a) * s, cy + Math.sin(a) * s); x.stroke(); } }
  else if (kind === "feather") { x.lineWidth = s * 0.14; x.beginPath(); x.moveTo(cx - s * 0.7, cy + s * 0.7); x.quadraticCurveTo(cx + s * 0.9, cy + s * 0.2, cx + s * 0.6, cy - s * 0.9); x.quadraticCurveTo(cx - s * 0.3, cy - s * 0.4, cx - s * 0.7, cy + s * 0.7); x.stroke(); }
  else { x.lineWidth = s * 0.2; x.beginPath(); x.moveTo(cx - s * 0.6, cy); x.lineTo(cx - s * 0.15, cy + s * 0.45); x.lineTo(cx + s * 0.65, cy - s * 0.5); x.stroke(); }
  x.restore();
}
function legalBar(x, W, H, u) {
  if (!P.legal) return 0;
  const fs = Math.round(Math.max(15, (H > W ? 24 : 21) * u)); x.font = `700 ${fs}px ${FONT}`; const lines = wrap(x, P.legal, W * 0.92); const lh = fs * 1.35; const bh = lines.length * lh + fs * 0.9;
  x.fillStyle = "rgba(10,12,10,.78)"; x.fillRect(0, H - bh, W, bh); x.fillStyle = "#fff"; x.textAlign = "center"; x.textBaseline = "middle";
  lines.forEach((ln, i) => x.fillText(ln, W / 2, H - bh + fs * 0.45 + lh * (i + 0.5))); x.textBaseline = "alphabetic"; return bh;
}
function paintCampaign(x, W, H, { claim, end, layer = "all" } = {}, logo, logo2) {
  const u = Math.min(W, H) / 1080, vert = H > W;
  const store = logo2 || logo, brand = logo2 ? logo : null;   // ikinci logo varsa o mağaza (köşe), ana logo marka (alt orta)
  const top = vert ? H * 0.085 : H * 0.045, side = W * (vert ? 0.06 : 0.045);
  if (end) {
    const g = x.createLinearGradient(0, 0, 0, H); g.addColorStop(0, "rgba(20,28,20,.55)"); g.addColorStop(0.55, "rgba(20,28,20,.62)"); g.addColorStop(1, "rgba(8,10,8,.9)"); x.fillStyle = g; x.fillRect(0, 0, W, H);
    let y = vert ? H * 0.36 : H * 0.36;
    if (store) { const [w, h] = fitImg(store, W * (vert ? 0.72 : 0.5), H * (vert ? 0.14 : 0.26)); shadowed(x, () => x.drawImage(store, (W - w) / 2, y - h / 2, w, h), 30 * u); y += h / 2 + 34 * u; }
    if (P.endText) { const fs = Math.round(46 * u); x.font = `800 ${fs}px ${FONT}`; x.fillStyle = "#fff"; x.textAlign = "center"; shadowed(x, () => wrap(x, P.endText, W * 0.84).forEach((ln, i) => x.fillText(ln, W / 2, y + fs + i * fs * 1.2)), 16 * u, 0.6); }
    if (brand) { const [w, h] = fitImg(brand, W * 0.26, H * (vert ? 0.075 : 0.11)); const by = H * (vert ? 0.74 : 0.8) - h / 2; shadowed(x, () => x.drawImage(brand, (W - w) / 2, by, w, h), 12 * u); }
    legalBar(x, W, H, u); return;
  }
  if (layer === "all" || layer === "static") {
    if (store && (P.logoPos || "tr") !== "none") { const pos = P.logoPos || "tr"; const [w, h] = fitImg(store, W * (P.logoSize || 22) / 100 * (vert ? 1.45 : 0.9), H * (vert ? 0.06 : 0.08));
      const lx = pos[1] === "r" ? W - w - side : side, ly = pos[0] === "t" ? top : H * (vert ? 0.78 : 0.82) - h;
      x.globalAlpha = (P.logoOpacity ?? 100) / 100; shadowed(x, () => x.drawImage(store, lx, ly, w, h), 14 * u); x.globalAlpha = 1; }
    legalBar(x, W, H, u);
  }
  if (layer === "all" || layer === "fade") {
    const pos = P.logoPos || "tr"; const right = pos === "none" || pos[1] === "r";
    if (claim) { const r = (vert ? 100 : 80) * u; const cx = right ? W - side - r : side + r; const cy = top + (store ? H * 0.07 : 0) + r + 22 * u;
      shadowed(x, () => { x.beginPath(); x.arc(cx, cy, r, 0, Math.PI * 2); x.fillStyle = P.badgeColor || "#1f5a3d"; x.fill(); }, 18 * u, 0.45);
      x.beginPath(); x.arc(cx, cy, r - 3 * u, 0, Math.PI * 2); x.lineWidth = 5 * u; x.strokeStyle = "#fff"; x.stroke();
      drawIcon(x, badgeIcon(claim), cx, cy - r * 0.32, r * 0.3);
      const fs = Math.round(r * 0.24); x.font = `800 ${fs}px ${FONT}`; x.fillStyle = "#fff"; x.textAlign = "center";
      let lines = wrap(x, claim.toLocaleUpperCase("tr"), r * 1.45).slice(0, 3); lines.forEach((ln, i) => x.fillText(ln, cx, cy + r * 0.18 + i * fs * 1.15 + (lines.length === 1 ? fs * 0.5 : 0))); }
    if (brand) { const [w, h] = fitImg(brand, W * (vert ? 0.24 : 0.12), H * (vert ? 0.07 : 0.1)); const by = H * (vert ? 0.79 : 0.87) - h; shadowed(x, () => x.drawImage(brand, (W - w) / 2, by, w, h), 12 * u); }
  }
}
async function drawOverlay(W, H, opts = {}) {
  const c = document.createElement("canvas"); c.width = W; c.height = H;
  try { await document.fonts.load(`800 40px Montserrat`); await document.fonts.load(`700 20px Montserrat`); } catch { }
  paintOverlay(c.getContext("2d"), W, H, opts, await loadImg(P.logo), await loadImg(P.logo2));
  return new Promise(r => c.toBlob(r, "image/png"));
}
/* kaplamayı verilen bağlama eşzamanlı çizer (önizleme anında güncellenir) */
function paintSimple(x, W, H, { claim, end } = {}, logo, logo2) {
  const u = Math.min(W, H) / 1080;
  const top = Math.max(60 * u, H * (H > W ? 0.09 : 0.05)), side = Math.max(40 * u, W * 0.05), bottomSafe = H * (H > W ? 0.80 : 0.86);
  if (end) {
    x.fillStyle = "rgba(0,0,0,.55)"; x.fillRect(0, 0, W, H);
    let y = H * 0.36;
    if (logo) { let lw = W * 0.5, lh = lw * logo.height / logo.width; if (lh > H * 0.18) { lh = H * 0.18; lw = lh * logo.width / logo.height; } x.drawImage(logo, (W - lw) / 2, y - lh / 2, lw, lh); y += lh / 2 + 30 * u; }
    if (logo2) { let lw = W * 0.3, lh = lw * logo2.height / logo2.width; if (lh > H * 0.1) { lh = H * 0.1; lw = lh * logo2.width / logo2.height; } x.drawImage(logo2, (W - lw) / 2, y, lw, lh); y += lh + 20 * u; }
    if (P.endText) { x.fillStyle = "#fff"; x.font = `700 ${Math.round(52 * u)}px Inter, Arial, sans-serif`; x.textAlign = "center"; wrap(x, P.endText, W * 0.8).forEach((ln, i) => x.fillText(ln, W / 2, y + 60 * u + i * 64 * u)); }
  } else if (logo && (P.logoPos || "tr") !== "none") {
    const pos = P.logoPos || "tr"; let lw = W * (P.logoSize || 22) / 100, lh = lw * logo.height / logo.width; if (lh > H * 0.12) { lh = H * 0.12; lw = lh * logo.width / logo.height; }
    const lx = pos[1] === "r" ? W - lw - side : side, ly = pos[0] === "t" ? top : bottomSafe - lh;
    x.globalAlpha = (P.logoOpacity ?? 100) / 100; x.drawImage(logo, lx, ly, lw, lh); x.globalAlpha = 1; }
  if (claim) {
    x.font = `800 ${Math.round(58 * u)}px Inter, Arial, sans-serif`; x.textAlign = "center";
    const lines = wrap(x, claim.toLocaleUpperCase("tr"), W * 0.8); const y0 = H * 0.70;
    lines.forEach((ln, i) => { const tw = x.measureText(ln).width; x.fillStyle = "rgba(0,0,0,.55)"; x.fillRect(W / 2 - tw / 2 - 20 * u, y0 + i * 72 * u - 56 * u, tw + 40 * u, 72 * u); x.fillStyle = "#fff"; x.fillText(ln, W / 2, y0 + i * 72 * u); });
  }
  if (P.legal) {
    x.font = `400 ${Math.round(20 * u)}px Inter, Arial, sans-serif`; x.textAlign = "center"; const lines = wrap(x, P.legal, W * 0.86);
    const bottom = H - Math.max(60 * u, H * 0.05); lines.forEach((ln, i) => { x.fillStyle = "rgba(0,0,0,.6)"; x.fillText(ln, W / 2 + 1, bottom - (lines.length - 1 - i) * 26 * u + 1); x.fillStyle = "rgba(255,255,255,.9)"; x.fillText(ln, W / 2, bottom - (lines.length - 1 - i) * 26 * u); });
  }
}

/* ---------- dışa aktarma ---------- */
function frameFilter(W, H, mode, ox = 0.5, oy = 0.5) {
  if (mode === "blur") return `split[a][b];[a]scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H},boxblur=30:3,eq=brightness=-0.08[bg];[b]scale=${W}:${H}:force_original_aspect_ratio=decrease[fg];[bg][fg]overlay=(W-w)/2:(H-h)/2`;
  return `scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H}:(iw-${W})*${ox}:(ih-${H})*${oy}`;
}
async function exportVideo(fmt, scale, onProg) {
  const [W0, H0] = FORMATS[fmt]; const W = Math.round(W0 * scale / 2) * 2, H = Math.round(H0 * scale / 2) * 2;
  await getFF(onProg);
  const list = []; const shots = P.shots.filter(s => s.chosen);
  if (!shots.length) throw new Error("Seçili çekim yok. Üretim adımında her sahne için bir çekim seçin.");
  const png = async (name, opts) => ff.writeFile(name, new Uint8Array(await (await drawOverlay(W, H, opts)).arrayBuffer()));
  const enc = ["-an", "-r", "30", "-c:v", "libx264", "-preset", "veryfast", "-crf", "19", "-pix_fmt", "yuv420p"];
  for (let i = 0; i < shots.length; i++) {
    const s = shots[i]; const take = byId(s.takes, s.chosen); onProg(`Sahne ${i + 1}/${shots.length} işleniyor…`); const d = String(s.dur);
    await writeBlob("in.mp4", take.blob); await png("os.png", { claim: s.claim, layer: "static" }); await png("of.png", { claim: s.claim, layer: "fade" });
    const fr = s.frame?.[fmt] || {}; const fl = frameFilter(W, H, fr.mode || "cover", fr.ox ?? 0.5, fr.oy ?? 0.5);
    const first = i === 0 ? ",fade=t=in:st=0:d=0.25" : "";
    await ffRun(["-ss", String(s.trimIn || 0), "-t", d, "-i", "in.mp4", "-loop", "1", "-framerate", "30", "-t", d, "-i", "os.png", "-loop", "1", "-framerate", "30", "-t", d, "-i", "of.png",
      "-filter_complex", `[0:v]${fl},fps=30,setsar=1[v];[v][1:v]overlay=0:0[a];[2:v]format=rgba,fade=in:st=0.05:d=0.3:alpha=1[f];[a][f]overlay=0:0${first},format=yuv420p[o]`, "-map", "[o]", "-t", d, ...enc, `s${i}.mp4`]);
    list.push(`file 's${i}.mp4'`);
  }
  const endDur = P.logo || P.logo2 || P.endText ? (P.endDur || 2) : 0;
  if (endDur) {
    onProg("Kapanış kartı…"); const last = shots.at(-1); const take = byId(last.takes, last.chosen);
    await writeBlob("in.mp4", take.blob); await png("oe.png", { end: true });
    const fr = last.frame?.[fmt] || {}; const ss = Math.max(0, (take.len || 5) - endDur - 0.15);
    await ffRun(["-ss", String(ss), "-t", String(endDur + 0.1), "-i", "in.mp4", "-loop", "1", "-framerate", "30", "-t", String(endDur), "-i", "oe.png",
      "-filter_complex", `[0:v]${frameFilter(W, H, fr.mode || "cover", fr.ox ?? 0.5, fr.oy ?? 0.5)},fps=30,setsar=1,boxblur=6:1,eq=brightness=-0.06:saturation=0.85,tpad=stop_mode=clone:stop_duration=${endDur}[v];[1:v]format=rgba,fade=in:st=0:d=0.4:alpha=1[e];[v][e]overlay=0:0,fade=t=out:st=${endDur - 0.3}:d=0.3,format=yuv420p[o]`,
      "-map", "[o]", "-t", String(endDur), ...enc, "end.mp4"]);
    list.push("file 'end.mp4'");
  }
  await ff.writeFile("list.txt", list.join("\n"));
  onProg("Birleştiriliyor…");
  await ffRun(["-f", "concat", "-safe", "0", "-i", "list.txt", "-c", "copy", "cat.mp4"]);
  let out = "cat.mp4";
  if (P.music) {
    onProg("Müzik ekleniyor…"); await writeBlob("music", P.music);
    const total = shots.reduce((a, s) => a + +s.dur, 0) + endDur;
    await ffRun(["-i", "cat.mp4", "-i", "music", "-map", "0:v", "-map", "1:a", "-c:v", "copy", "-af", `atrim=0:${total},afade=t=out:st=${Math.max(0, total - 0.7)}:d=0.7,loudnorm=I=-14:TP=-1.5`, "-c:a", "aac", "-b:a", "192k", "-t", String(total), "final.mp4"]);
    out = "final.mp4";
  }
  const blob = await readOut(out);
  for (const f of ["in.mp4", "os.png", "of.png", "oe.png", "list.txt", "music", "cat.mp4", "end.mp4", ...shots.map((_, i) => `s${i}.mp4`)]) await ff.deleteFile(f).catch(() => {});
  const id = await putBlob(blob); P.exports.unshift({ id: uid(), blob: id, fmt, W, H, t: Date.now(), note: `${(P.editStyle || "campaign") === "simple" ? "Sade" : "Kampanya"} şablonu · ${fmt}` }); save();
  return id;
}

/* ---------- arayüz ---------- */
const STEPS = [
  ["proj", "Proje"], ["products", "Ürünler"], ["models", "Mankenler"], ["outfits", "Kombinler"],
  ["refs", "Referans videolar"], ["board", "Storyboard"], ["prod", "Üretim"], ["edit", "Kurgu & format"], ["cost", "Maliyet"],
];
let step = "home";
function updateCost() { if (!P) { $("#costBadge").textContent = ""; $("#costBadge").style.display = "none"; return; } $("#costBadge").style.display = ""; const t = P.costs.reduce((a, c) => a + c.usd, 0); $("#costBadge").textContent = "$" + t.toFixed(2); }
function renderTop() {
  $("#curProj").innerHTML = P && step !== "home" ? `<span class="muted">Açık proje:</span> <b>${esc(P.name)}</b>` : "";
  $("#myProj").classList.toggle("on", step === "home");
  const wz = [["w1", "Reklam"], ["w2", "Storyboard"], ["w3", "Video"]];
  $("#steps").innerHTML = `<a data-step="home" class="${step === "home" ? "on" : ""}"><b>📁</b>Projelerim</a>` + (P && step !== "home" ? `<div class="navproj">${esc(P.name)}</div>`
    + wz.map(([k, n], i) => `<a data-step="${k}"><b>${i + 1}</b>${n}</a>`).join("")
    : "");
  updateCost();
}
const DEMO_HELP = {
  proj: ["Proje", "Reklamın temel ayarları. Demo, Instagram Reels için dikey 9:16 ve 15 saniyelik bir Lumberjack reklamı olarak hazır. Platform seçerek boyutu, logo bölümünde de logonun yerini ve boyutunu deneyebilirsiniz; önizleme anında değişir."],
  products: ["Ürünler", "Reklamdaki ürünler. Demoda tek ürün var: Lumberjack Flake Hi bot. Kutucuğa tıklayıp başka açılardan fotoğraf ekleyebilirsiniz. Altındaki iddialar (Su geçirmez, Soft shell kumaş) doğrulandı olarak işaretli; videoda sadece doğrulanmış iddialar yazı olarak çıkabilir."],
  refs: ["Referans videolar", "Beğendiğiniz bir reklam videosunu yüklerseniz panel onu sahnelere ayırır. Her sahneye kamera hareketini seçip Storyboard'a gönderirsiniz; video modeli o kamera hareketini kopyalar. Demoda bu adım boş, kendi referansınızı yükleyerek deneyebilirsiniz."],
  board: ["Storyboard", "Videonun planı: 4 sahne, her birinde ürün, kamera hareketi, süre ve ekran yazısı. Dört başlangıç karesi de '🍌 Higgsfield'da üret' yoluyla Nano Banana Pro ile, gerçek bot fotoğrafından üretildi. Storyboard onaylı; bir şeyi değiştirirseniz onay kalkar ve yeniden onaylamanız gerekir."],
  prod: ["Üretim", "Her sahnenin videosu bu panelden, Seedance 2.5 ile başlangıç karesinden üretildi (1080p). Çekimin altındaki kaydırıcıyla sahnenin hangi saniyeden başlayacağını seçersiniz. Yeni çekim üretmek Higgsfield API bakiyenizden harcar; taslak (480p) ile başlamak ucuzdur."],
  edit: ["Kurgu & format", "Seçilen çekimler Lumberjack logosu, iddia yazıları, alt bilgi, müzik ve Instreet kapanış kartıyla birleştirilip tek video olarak çıkar. Alttaki video bu panelin kurgu motoruyla çıkarılan gerçek sonuç. Formatı 1:1 ya da 16:9 yapıp 'Videoyu oluştur'a basarak aynı reklamın diğer boyutlarını deneyebilirsiniz."],
  cost: ["Maliyet", "Bu projede yapılan üretimlerin tahmini maliyeti burada birikir."],
};
function demoBanner() {
  if (!P?.isDemo || !DEMO_HELP[step]) return "";
  const order = ["w1", "w2", "w3"].filter(k => DEMO_HELP[k]); const nx = order[order.indexOf(step) + 1];
  return `<div class="demobanner"><div class="row" style="flex-wrap:nowrap;align-items:flex-start"><span class="tag demo">DEMO REHBERİ</span><div style="flex:1"><b>${DEMO_HELP[step][0]}:</b> ${DEMO_HELP[step][1]}</div>
    ${nx ? `<button class="sm" data-step="${nx}">Sonraki: ${DEMO_HELP[nx][0]} →</button>` : ""}<button class="sm ghost" data-act="fromDemo" data-id="${P.id}">Bu örnekten kendi projemi başlat</button></div></div>`;
}
function render() { if (!P) step = "home"; if (STEPS.some(s => s[0] === step)) step = "w1"; renderTop(); const v = $("#view"); v.innerHTML = demoBanner() + VIEWS[step](); hydrate(v); afterRender[step]?.(); }

const fileBtn = (act, label, accept = "image/*", extra = "", multiple = false) => `<label class="row" style="display:inline-flex;margin:0"><span class="btn">${label}</span><input type="file" hidden accept="${accept}" data-file="${act}" ${extra} ${multiple ? "multiple" : ""}></label>`;
const img = (id, cls = "thumb") => id ? `<img class="${cls}" data-blob="${id}">` : `<div class="${cls}" style="display:grid;place-items:center;color:var(--mut)">görsel yok</div>`;
const inp = (path, val, ph = "", type = "text") => `<input type="${type}" data-bind="${path}" value="${esc(val)}" placeholder="${esc(ph)}">`;
const area = (path, val, ph = "") => `<textarea data-bind="${path}" placeholder="${esc(ph)}">${esc(val)}</textarea>`;
const selLive = (path, val, opts) => `<select data-live="${path}">${Object.entries(opts).map(([k, n]) => `<option value="${k}" ${k == val ? "selected" : ""}>${esc(n)}</option>`).join("")}</select>`;
const sel = (path, val, opts) => `<select data-bind="${path}">${Object.entries(opts).map(([k, n]) => `<option value="${k}" ${k == val ? "selected" : ""}>${esc(n)}</option>`).join("")}</select>`;

/* sosyal medya yerleşimleri → video boyutu ve önerilen süre */
const PLATFORMS = {
  instagram: { name: "Instagram", items: [["post", "Gönderi (akış)", "4:5", 15], ["reels", "Reels", "9:16", 15], ["story", "Story", "9:16", 15]] },
  tiktok: { name: "TikTok", items: [["video", "Video", "9:16", 15]] },
  youtube: { name: "YouTube", items: [["shorts", "Shorts", "9:16", 20], ["video", "Video / reklam", "16:9", 15]] },
  facebook: { name: "Facebook", items: [["post", "Gönderi (akış)", "4:5", 15], ["reels", "Reels", "9:16", 15], ["story", "Story", "9:16", 15]] },
  linkedin: { name: "LinkedIn", items: [["post", "Gönderi", "1:1", 15], ["video", "Video", "16:9", 20]] },
  x: { name: "X (Twitter)", items: [["post", "Gönderi", "16:9", 15]] },
  web: { name: "Web sitesi / TV", items: [["banner", "Yatay video", "16:9", 15]] },
};
const homeFilter = () => { try { return localStorage.getItem("zm-filter") || "all"; } catch { return "all"; } };
const fmtDate = t => t ? new Date(t).toLocaleString("tr", { day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "";
function projStatus(p) {
  if (p.wz?.running) return ["warn", "Üretiliyor…"];
  const ws = p.wz?.shots || []; const game = p.cat === "game";
  if (p.wz?.final) return ["ok", "Video hazır"];
  if (ws.length && ws.every(s => s.video)) return ["ok", "Videolar hazır"];
  if (ws.some(s => s.videoDraft && !s.videoOK && !s.video)) return ["warn", "Video onayı bekliyor"];
  if (ws.length && ws.every(s => s.frame)) return ["ok", game ? "Görseller hazır" : "Kareler hazır"];
  if (ws.some(s => s.frameDraft && !s.frameOK && !s.frame)) return ["warn", "Onay bekliyor"];
  if (ws.some(s => s.frameDraft)) return ["warn", "Yüksek çözünürlük bekliyor"];
  if (ws.length) return ["", game ? "Konseptler hazır" : "Plan hazır"];
  if (p.cat === null) return ["", "Kategori seçilmedi"];
  if (p.exports?.length) return ["ok", "Video hazır"];
  if (p.shots?.some(s => s.takes?.some(t => t.blob))) return ["warn", "Üretimde"];
  if (p.boardApproved) return ["ok", "Storyboard onaylı"];
  if (p.shots?.length) return ["warn", "Storyboard hazırlanıyor"];
  if (p.products?.some(x => x.img)) return ["", "Ürünler eklendi"];
  return ["", "Yeni"];
}
const VIEWS = {
  home: () => `<h1>Projelerim</h1><p class="sub">Oluşturduğunuz tüm reklam projeleri burada. Devam etmek için bir projeye tıklayın.</p>
    <div class="card row"><input type="text" id="newName" placeholder="Yeni proje adı, ör. Lumberjack kış reklamı" style="flex:1;min-width:240px"><button data-act="createProj">+ Yeni proje oluştur</button></div>
    ${projects.length ? (() => { const catOf = p => p.cat === "game" ? "game" : p.cat === null ? "none" : "product"; const f = homeFilter();
      const n = { all: projects.length, product: projects.filter(p => catOf(p) === "product").length, game: projects.filter(p => catOf(p) === "game").length };
      return `<div class="pfilter">${[["all", "Hepsi"], ["product", "👟 Ürün"], ["game", "🎮 Oyun"]].map(([k, t]) => `<button class="pf ${k} ${f === k ? "on" : ""}" data-act="homeFilter" data-f="${k}">${t} <span>${n[k]}</span></button>`).join("")}</div>`; })() : ""}
    ${projects.length && !projects.some(p => homeFilter() === "all" || (homeFilter() === "game" ? p.cat === "game" : p.cat !== "game" && p.cat !== null)) ? `<div class="card muted">Bu türde proje yok.</div>` : ""}
    ${projects.length ? `<div class="projgrid">${projects.filter(p => { const f = homeFilter(); return f === "all" || (f === "game" ? p.cat === "game" : p.cat !== "game" && p.cat !== null); }).map(p => { const [cls, st] = projStatus(p); const thumbs = (p.products || []).filter(x => x.img).slice(0, 3); const ex = p.exports?.[0];
      const cat = p.cat === "game" ? "game" : p.cat === null ? "" : "product";
      return `<div class="pcard ${p.isDemo ? "demo" : ""} ${cat ? "cat-" + cat : ""}" data-act="openProj" data-id="${p.id}">
        <div class="pthumb">${(() => { const frames = [...(p.wz?.shots || []).map(x => x.frame || x.frameDraft), ...(p.shots || []).map(x => x.startFrame)].filter(Boolean);
            const imgs = frames.length ? frames.slice(0, 3) : thumbs.map(x => x.cutout || x.img);
            return imgs.length ? imgs.map(b => `<img data-blob="${b}">`).join("") : ex ? `<video data-blob="${ex.blob}" muted playsinline preload="auto"></video>` : `<span class="muted">Görsel yok</span>`; })()}</div>
        <div class="pbody"><div class="pcat ${cat}">${cat === "game" ? "🎮 Mobil oyun reklamı" : cat === "product" ? "👟 Ürün reklamı" : "Kategori seçilmedi"}</div><div class="row" style="flex-wrap:nowrap">${p.isDemo ? `<span class="tag demo">ÖRNEK PROJE</span>` : ""}<b class="pname">${esc(p.name)}</b><div class="grow"></div><span class="tag ${cls}">${st}</span></div>
          ${p.cat === "game" ? (() => { const ws = p.wz?.shots || []; const cn = new Set(ws.map(x => x.cid)).size;
            return `<div class="muted small">${esc(p.game?.title || "Oyun adı girilmedi")} · Mobil oyun reklamı · ${(p.game?.sizes || []).join(" / ")}</div>
          <div class="muted small">${cn} konsept · ${ws.length} görsel · ${ws.filter(x => x.frameDraft || x.frame).length} taslak · ${ws.filter(x => x.frameOK || x.frame).length} onaylı</div>`; })()
          : `<div class="muted small">${esc(p.brand || "Marka girilmedi")} · ${p.format} · ${p.duration} sn</div>
          <div class="muted small">${(p.products || []).filter(x => x.img).length} ürün · ${(p.wz?.shots || []).length || (p.shots || []).length} sahne · ${(p.exports || []).length + (p.wz?.final ? 1 : 0)} video</div>`}
          <div class="muted small">Son değişiklik: ${fmtDate(p.updated || p.created)}</div>
          <div class="row" style="margin-top:10px"><button data-act="openProj" data-id="${p.id}">Aç</button><button class="ghost sm" data-act="dupProjId" data-id="${p.id}">Kopyala</button>${p.isDemo ? `<button class="ghost sm" data-act="resetDemo" data-id="${p.id}">Demoyu sıfırla</button>` : `<button class="danger sm" data-act="delProjId" data-id="${p.id}">Sil</button>`}</div>
          ${p.isDemo ? `<div class="small" style="margin-top:8px;color:var(--mut)">Paneli tanımak için hazır örnek. Kendi reklamınız için "Bu örnekten başla"ya basın; ürün, logo ve tarif yeni projenize kopyalanır.</div><button data-act="fromDemo" data-id="${p.id}" style="margin-top:10px;width:100%">Bu örnekten kendi projemi başlat →</button>` : ""}</div></div>`; }).join("")}</div>`
    : `<div class="card" style="text-align:center;padding:40px"><div style="font-size:18px;margin-bottom:6px">Henüz proje yok</div><div class="muted">Yukarıdan bir ad yazıp ilk projenizi oluşturun.</div></div>`}`,

  proj: () => `
    <h1>Proje</h1><p class="sub">Reklamın temel bilgileri. Yukarıdan aşağı doldurun.</p>
    <div class="card"><h2 class="ct"><span class="no">1</span>Temel bilgiler</h2><div class="grid">
      <div><label>Proje adı</label>${inp("name", P.name)}</div>
      <div><label>Marka</label>${inp("brand", P.brand, "ör. Lumberjack")}</div>
      <div><label>Video süresi (saniye)</label>${inp("duration", P.duration, "", "number")}</div></div>
      <label>Video nerede yayınlanacak? <span class="muted">(boyuttan emin değilseniz buradan seçin)</span></label>
      <div class="choice plat">${Object.entries(PLATFORMS).map(([k, pl]) => `<button data-act="platform" data-v="${k}" class="${P.platform === k ? "on" : ""}"><b>${pl.name}</b></button>`).join("")}</div>
      ${P.platform ? `<div class="choice" style="margin-top:10px">${PLATFORMS[P.platform].items.map(([k, t, f, d]) => `<button data-act="placement" data-v="${k}" class="${P.placement === k ? "on" : ""}"><b>${t}</b><small>${f} · önerilen ${d} sn</small></button>`).join("")}</div>` : ""}
      ${P.platform && P.placement ? `<div class="okline" style="margin-top:8px">✓ ${PLATFORMS[P.platform].name} ${PLATFORMS[P.platform].items.find(x => x[0] === P.placement)?.[1] || ""} için ${P.format} boyutu seçildi. Aynı videoyu sonra Kurgu adımında diğer boyutlarda da çıkarabilirsiniz.</div>` : ""}
      <label>Video boyutu</label><div class="choice">${[["9:16", "Dikey", "Reels · TikTok · Story"], ["1:1", "Kare", "Akış gönderisi"], ["4:5", "Dikey akış", "Instagram akış"], ["16:9", "Yatay", "YouTube · web"]].map(([f, t, d]) => `<button data-act="fmt" data-f="${f}" class="${P.format === f ? "on" : ""}"><span class="ratio" style="aspect-ratio:${f.replace(":", "/")}"></span><b>${t}</b><small>${f} · ${d}</small></button>`).join("")}</div>
      <label>Mekân / atmosfer <span class="muted">(İngilizce yazarsanız daha iyi sonuç verir)</span></label>${area("setting", P.setting, "ör. snowy pine forest at golden hour, light snowfall")}
    </div>
    <div class="card"><h2 class="ct"><span class="no">2</span>Videoda manken olacak mı?</h2>
      <div class="choice">${[[false, "Hayır, sadece ürün", "Masa üstü, doğa, stüdyo çekimi"], [true, "Evet, manken olacak", "Mankenler ve Kombinler adımları açılır"]].map(([v, t, d]) => `<button data-act="useModels" data-v="${v}" class="${P.useModels === v ? "on" : ""}"><b>${t}</b><small>${d}</small></button>`).join("")}</div></div>
    <div class="card"><details class="adv" ${P.showAdv ? "open" : ""}><summary><span class="ct" style="display:inline-flex"><span class="no">3</span>Yapay zeka modelleri</span>
        <span class="muted" style="font-weight:400;font-size:15px"> — otomatik ayarlı: görseller <b style="color:var(--tx)">${esc(MODELS.image[P.imageModel]?.name.replace(" (önerilen)", "") || "")}</b>, videolar <b style="color:var(--tx)">${esc(MODELS.video[P.videoModel]?.name || "")}</b>. Değiştirmeniz gerekmez.</span></summary>
      <div class="grid" style="grid-template-columns:repeat(auto-fit,minmax(320px,1fr));margin-top:10px">
      ${["image", "video"].map(k => `<div><label>${k === "image" ? "Görseller için" : "Videolar için"}</label><div class="choice col">
        ${Object.entries(MODELS[k]).filter(([id]) => modelState[id] !== "off").map(([id, m]) => `<button data-act="mpick" data-k="${k}" data-v="${id}" class="${P[k + "Model"] === id ? "on" : ""}"><b>${m.name}${modelState[id] === "checking" ? ` <span class="tag">kontrol ediliyor</span>` : ""}</b><small>${m.note} · ${k === "video" ? `~$${(m.final * 5).toFixed(2)} / 5 sn` : `~$${m.usd.toFixed(2)} / görsel`}</small></button>`).join("")}</div></div>`).join("")}
    </div></details></div>
    <div class="card"><h2 class="ct"><span class="no">4</span>Marka logosu</h2>
      <div class="logogrid"><div>
        <label>Logoyu yükleyin</label>
        <div class="row" style="align-items:stretch;flex-wrap:nowrap">
          <label class="logobox" title="Logo yüklemek için tıklayın">${P.logo ? `<img data-blob="${P.logo}">` : `<span><b style="font-size:30px;color:var(--or)">+</b><br>Logo yükle</span>`}<input type="file" hidden accept="image/*" data-file="logo"></label>
          <div style="flex:1;min-width:0">${P.logoInfo ? (P.logoInfo.transparent ? `<div class="okline">✓ Logo hazır</div>` : `<div class="badline">Logonun arka planı var</div><button data-act="clearBg" data-k="logo" style="margin-top:6px">Arka planı temizle</button>`) : `<div class="muted">Şeffaf PNG en iyisidir. Videolar genelde koyu olduğu için logonun beyaz versiyonu daha iyi okunur.</div>`}
            ${P.logoInfo && P.logoInfo.w < 800 ? `<div class="badline" style="margin-top:6px">Çözünürlük düşük, daha büyük dosya önerilir</div>` : ""}
            ${P.logo ? `<button class="danger sm" data-act="rmLogo" data-k="logo" style="margin-top:8px">Kaldır</button>` : ""}</div></div>
        <label>Kurgu stili</label>
        <div class="choice">${[["campaign", "Kampanya", "Mağaza logosu köşede, iddialar rozet, marka logosu altta, hareketli kapanış"], ["simple", "Sade", "Tek logo köşede, iddialar yazı bandı"]].map(([v, t, d]) => `<button data-act="setStyle" data-v="${v}" class="${(P.editStyle || "campaign") === v ? "on" : ""}"><b>${t}</b><small>${d}</small></button>`).join("")}</div>
        ${(P.editStyle || "campaign") === "campaign" ? `<label>Rozet rengi</label><div class="row">${["#1f5a3d", "#0f2f6b", "#8a1c1c", "#111111", "#f44c04"].map(c => `<button data-act="lset" data-k="badgeColor" data-v="${c}" class="swatch ${(P.badgeColor || "#1f5a3d") === c ? "on" : ""}" style="background:${c}"></button>`).join("")}</div>` : ""}
        <label>Logo nerede dursun?</label>
        <div class="corners">${[["tl", "↖ Sol üst"], ["tr", "Sağ üst ↗"], ["bl", "↙ Sol alt"], ["br", "Sağ alt ↘"]].map(([v, t]) => `<button data-act="lset" data-k="logoPos" data-v="${v}" class="${(P.logoPos || "tr") === v ? "on" : ""}">${t}</button>`).join("")}</div>
        <button data-act="lset" data-k="logoPos" data-v="none" class="wide ${P.logoPos === "none" ? "on" : ""}">Sahnelerde gösterme, sadece kapanışta</button>
        <label>Büyüklük</label>
        <div class="choice">${[[15, "Küçük"], [22, "Orta"], [30, "Büyük"]].map(([v, t]) => `<button data-act="lset" data-k="logoSize" data-v="${v}" class="${(P.logoSize || 22) == v ? "on" : ""}">${t}</button>`).join("")}</div>
        <label>Görünürlük</label>
        <div class="choice">${[[100, "Tam görünür"], [70, "Hafif saydam"]].map(([v, t]) => `<button data-act="lset" data-k="logoOpacity" data-v="${v}" class="${(P.logoOpacity ?? 100) == v ? "on" : ""}">${t}</button>`).join("")}</div>
        <details style="margin-top:14px" ${P.logo2 ? "open" : ""}><summary>İkinci logo ekle (ör. mağaza logosu, sadece kapanışta)</summary>
          <div class="row" style="margin-top:8px;align-items:stretch;flex-wrap:nowrap"><label class="logobox">${P.logo2 ? `<img data-blob="${P.logo2}">` : `<span><b style="font-size:30px;color:var(--or)">+</b><br>Logo yükle</span>`}<input type="file" hidden accept="image/*" data-file="logo2"></label>
          <div>${P.logo2Info && !P.logo2Info.transparent ? `<button data-act="clearBg" data-k="logo2">Arka planı temizle</button>` : ""}${P.logo2 ? `<button class="danger sm" data-act="rmLogo" data-k="logo2" style="margin-top:8px">Kaldır</button>` : ""}</div></div></details>
      </div>
      <div><label>Önizleme</label><div class="frameprev" style="background:#000"><canvas id="logoPrev"></canvas></div>
        <div class="choice" style="margin-top:8px"><button data-act="prevScene" class="${prevMode === "scene" ? "on" : ""}">Sahne</button><button data-act="prevEnd" class="${prevMode === "end" ? "on" : ""}">Kapanış</button></div>
        <label class="row" style="margin-top:8px;font-size:14px"><input type="checkbox" id="safeGuide" checked> Telefon arayüzünün kapattığı alanları göster</label></div>
      </div></div>
    <div class="card"><h2 class="ct"><span class="no">5</span>Metin ve müzik</h2><div class="grid" style="grid-template-columns:repeat(auto-fit,minmax(320px,1fr))">
      <div><label>Kapanış yazısı</label>${inp("endText", P.endText, "ör. Kış koleksiyonu Instreet'te")}
        <label>Alt bilgi yazısı <span class="muted">(her sahnenin altında küçük)</span></label>${area("legal", P.legal, "ör. Yapay zeka ile üretilmiştir.")}</div>
      <div><label>Müzik</label>${P.music ? `<audio controls data-blob="${P.music}" style="width:100%"></audio>` : `<p class="muted">Müzik eklenmedi</p>`}<div style="margin-top:8px">${fileBtn("music", P.music ? "Müziği değiştir" : "Müzik yükle", "audio/*")}</div></div></div></div>
    <div class="card row"><button data-act="dupProj">Projeyi kopyala</button><button class="danger" data-act="delProj">Projeyi sil</button></div>`,

  products: () => `
    <h1>Ürünler</h1><p class="sub">Kaç ürün olacağını yazın, kutucuklara tıklayıp fotoğraflarını yükleyin. Aynı ürünün birden fazla açısını ekleyebilirsiniz.</p>
    <div class="card row"><label style="margin:0;color:var(--tx);font-size:14px">Kaç ürün olacak?</label><input type="number" id="pCount" min="1" max="12" value="${P.products.length || 1}" style="width:90px"><button data-act="setCount">Kutucukları oluştur</button>
      <span class="muted small">${P.products.length ? `${P.products.filter(p => p.img).length}/${P.products.length} ürün yüklendi` : ""}</span></div>
    <div class="grid">${P.products.map((p, i) => `<div class="card">
      <div class="row" style="margin-bottom:6px"><b>Ürün ${i + 1}</b>${p.img ? `<span class="tag ok">${(p.imgs || [p.img]).length} fotoğraf</span>` : `<span class="tag warn">bekliyor</span>`}</div>
      <label style="display:block;margin:0;cursor:pointer" title="Fotoğraf yüklemek için tıklayın">
        ${p.img ? `<img class="thumb" data-blob="${p.cutout || p.img}">` : `<div class="thumb" style="display:grid;place-items:center;border-style:dashed;text-align:center;color:var(--mut)"><div><div style="font-size:34px;color:var(--or)">+</div>Ürün fotoğrafı yüklemek için tıklayın<br><span class="small">birden fazla açı seçebilirsiniz</span></div></div>`}
        <input type="file" hidden accept="image/*" multiple data-file="slotProduct" data-i="${i}"></label>
      ${(p.imgs || []).length > 1 ? `<div class="row" style="margin-top:6px">${p.imgs.map((b, j) => `<span style="position:relative"><img data-blob="${b}" style="width:46px;height:46px;object-fit:cover;border-radius:6px;border:1.5px solid ${j === 0 ? "var(--or)" : "var(--line)"}"><button class="sm ghost" style="position:absolute;top:-6px;right:-6px;padding:0 5px" data-act="rmAngle" data-i="${i}" data-j="${j}">×</button></span>`).join("")}</div>` : ""}
      <label>Ürün adı</label>${inp(`products.${i}.name`, p.name, "ör. STAR HI siyah bot")}
      <label>Kısa tarif (İngilizce)</label>${area(`products.${i}.desc`, p.desc, "black leather high-top winter boot, white sole, dial lacing")}
      <label>İddialar</label>${(p.claims || []).map((c, j) => `<div class="row"><input type="text" style="flex:1" data-bind="products.${i}.claims.${j}.text" value="${esc(c.text)}"><label class="row small" style="margin:0"><input type="checkbox" data-check="products.${i}.claims.${j}.verified" ${c.verified ? "checked" : ""}> doğrulandı</label><button class="sm ghost" data-act="delClaim" data-i="${i}" data-j="${j}">×</button></div>`).join("")}
      <div class="row" style="margin-top:6px"><button class="sm" data-act="addClaim" data-i="${i}">+ iddia</button>
      ${p.img ? `<button class="sm" data-act="cutout" data-i="${i}">Arka planı temizle</button>` : ""}
      <button class="sm danger" data-act="delItem" data-list="products" data-i="${i}">Sil</button></div></div>`).join("") || `<p class="muted">Ürün sayısını yazıp "Kutucukları oluştur"a basın.</p>`}</div>`,

  models: () => `
    <h1>Mankenler</h1><p class="sub">Fotoğraf yükleyin ya da mankeni tarif edin. "Full body look üret" baştan ayağa bir manken fotoğrafı hazırlar.</p>
    <div class="row" style="margin-bottom:12px">${fileBtn("addModelPhoto", "+ Fotoğrafla manken", "image/*")}<button data-act="addModel">+ Tarifle manken</button></div>
    <div class="grid">${P.models.map((m, i) => `<div class="card">
      ${m.sheet || m.photo ? `<img class="thumb" style="aspect-ratio:9/16;object-fit:contain" data-blob="${m.sheet || m.photo}">` : `<div class="thumb" style="aspect-ratio:9/16;display:grid;place-items:center;color:var(--mut)">görsel yok</div>`}
      ${m.sheet && m.photo ? `<div class="row small muted" style="margin-top:4px"><img data-blob="${m.photo}" style="width:40px;height:40px;object-fit:cover;border-radius:6px"> kaynak fotoğraf</div>` : ""}
      <label>İsim</label>${inp(`models.${i}.name`, m.name, "ör. Kerem")}
      <label>Tarif (İngilizce)</label>${area(`models.${i}.desc`, m.desc, "Turkish man, late 20s, short dark hair, light stubble, athletic build")}
      <div class="row" style="margin-top:6px"><button class="sm pri" data-act="sheet" data-i="${i}">${m.sheet ? "Yeniden üret" : "Full body look üret"}</button>
      ${fileBtn("modelPhoto", "Fotoğraf", "image/*", `data-i="${i}"`)}
      <button class="sm danger" data-act="delItem" data-list="models" data-i="${i}">Sil</button></div></div>`).join("") || `<p class="muted">Henüz manken yok.</p>`}</div>`,

  outfits: () => `
    <h1>Kombinler</h1><p class="sub">Her mankenin kıyafeti ve ayakkabısı sabitlenir; videonun başından sonuna aynı kalır.</p>
    ${P.models.length ? "" : `<div class="warnbox">Önce Mankenler adımında manken ekleyin.</div>`}
    <div class="grid">${P.models.map(m => { const o = outfitFor(m.id); const oi = P.outfits.indexOf(o); return `<div class="card">
      <b>${esc(m.name || "Manken")}</b> ${o ? `<span class="tag ok">kilitli</span>` : `<span class="tag warn">kombin yok</span>`}
      ${o ? `${img(o.img)}
        <label>Kombin tarifi (İngilizce)</label>${area(`outfits.${oi}.desc`, o.desc, "olive parka, dark grey cargo pants, beanie")}
        <label>Ayakkabı / ürün</label>${sel(`outfits.${oi}.productId`, o.productId, { "": "— seç —", ...Object.fromEntries(P.products.map(p => [p.id, p.name || "ürün"])) })}
        <div class="row" style="margin-top:6px"><button class="sm pri" data-act="outfitImg" data-id="${m.id}">Kombin görseli üret</button>${fileBtn("outfitPhoto", "Fotoğraf", "image/*", `data-id="${m.id}"`)}<button class="sm danger" data-act="delOutfit" data-id="${m.id}">Kaldır</button></div>`
      : `<div class="row" style="margin-top:8px"><button class="sm" data-act="addOutfit" data-id="${m.id}">Tarifle kombin</button>${fileBtn("outfitPhoto", "Fotoğrafla kombin", "image/*", `data-id="${m.id}"`)}</div>`}
    </div>`; }).join("")}</div>`,

  refs: () => `
    <h1>Referans videolar</h1><p class="sub">Beğendiğiniz reklam videolarını yükleyin. Sahneler otomatik ayrılır; her sahnenin kamera hareketini seçin.</p>
    <div class="row" style="margin-bottom:12px">${fileBtn("addRef", "+ Referans video yükle", "video/*", "", true)}</div>
    ${P.refs.map((r, i) => `<div class="card">
      <div class="row"><b>${esc(r.name)}</b><span class="muted small">${r.duration ? r.duration.toFixed(1) + " sn" : ""} ${r.w ? `${r.w}×${r.h}` : ""}</span><div class="grow"></div>
        <button class="sm" data-act="analyze" data-i="${i}">${r.shots?.length ? "Yeniden analiz et" : "Sahneleri ayır"}</button>
        <button class="sm danger" data-act="delItem" data-list="refs" data-i="${i}">Sil</button></div>
      <div class="bar" id="rbar${i}" style="margin:8px 0;${r.shots?.length ? "display:none" : ""}"><i></i></div>
      <div class="grid" style="grid-template-columns:repeat(auto-fill,minmax(200px,1fr))">${(r.shots || []).map((s, j) => `<div>
        <img class="thumb wide" data-blob="${s.thumb}">
        <div class="small muted">${s.t0.toFixed(1)}–${s.t1.toFixed(1)} sn · ${(s.t1 - s.t0).toFixed(1)} sn ${s.clip ? `<span class="tag ok">klip hazır</span>` : ""}</div>
        ${sel(`refs.${i}.shots.${j}.move`, s.move, MOVES)}
        <input type="text" data-bind="refs.${i}.shots.${j}.note" value="${esc(s.note)}" placeholder="not (ör. bot sudan çıkıyor, yere yakın)" style="margin-top:4px">
        <div class="row" style="margin-top:4px"><button class="sm" data-act="blurBox" data-i="${i}" data-j="${j}">${s.blur ? "Bulanık alanı değiştir" : "Logo bulanıklaştır"}</button><button class="sm" data-act="clip" data-i="${i}" data-j="${j}">Klip hazırla</button><button class="sm pri" data-act="toBoard" data-i="${i}" data-j="${j}">→ Storyboard</button></div>
      </div>`).join("")}</div></div>`).join("") || `<p class="muted">Henüz referans yok.</p>`}`,

  board: () => { const w = checkRules(); const total = P.shots.reduce((a, s) => a + (+s.dur || 0), 0);
    return `<h1>Storyboard</h1><p class="sub">Her sahnede hangi ürünün, nasıl bir kamera hareketiyle görüneceğini seçin. Bitince onaylayın.</p>
    <div class="row" style="margin-bottom:10px"><button data-act="addShot">+ Sahne</button><button data-act="autoBoard">Referanslardan otomatik oluştur</button>
      <span class="pill">${P.shots.length} sahne · ${total.toFixed(1)} sn${P.logo || P.endText ? " + 2 sn kapanış" : ""} / hedef ${P.duration} sn</span></div>
    ${w.length ? `<div class="warnbox">${w.map(esc).join("<br>")}</div>` : ""}
    <div class="card row">${P.boardApproved ? `<span class="tag ok">✓ Onaylandı</span><span class="muted small">Video üretimi açık. Storyboard'da yapılan her değişiklik onayı kaldırır.</span><div class="grow"></div><button class="ghost" data-act="unapprove">Onayı kaldır</button><button data-act="goProd">Üretime geç →</button>`
      : `<span class="tag warn">Onay bekliyor</span><span class="muted small">Video üretimine geçmek için storyboard'u onaylayın.${blockers().length ? " Önce: " + esc(blockers()[0]) : ""}</span><div class="grow"></div><button data-act="approve" ${blockers().length ? "disabled" : ""}>Storyboard'u onayla</button>`}</div>
    <div class="shots">${P.shots.map((s, i) => { const ref = s.ref && byId(P.refs, s.ref.refId); const rs = ref && byId(ref.shots || [], s.ref.shotId);
      return `<div class="card shot">
      <div>${img(s.startFrame, "thumb")}<div class="small muted" style="margin-top:4px">başlangıç karesi</div>
        <button class="hfbtn" data-act="hfOpen" data-i="${i}">🍌 Higgsfield'da üret<small>Nano Banana ile</small></button>
        <div class="row" style="margin-top:6px"><button class="sm ghost" data-act="genFrame" data-i="${i}">Panelde üret</button>${fileBtn("framePhoto", "Yükle", "image/*", `data-i="${i}"`)}</div>
        ${s.frameSource ? `<div class="small muted" style="margin-top:4px">kaynak: ${esc(s.frameSource)}</div>` : ""}
        ${rs ? `<img class="thumb wide" data-blob="${rs.thumb}" style="margin-top:8px"><div class="small muted">referans ${rs.clip ? `<span class="tag ok">klip</span>` : `<span class="tag">yalnız not</span>`}</div>` : ""}</div>
      <div><div class="row"><b>Sahne ${i + 1}</b><div class="grow"></div><button class="sm ghost" data-act="mvShot" data-i="${i}" data-d="-1">↑</button><button class="sm ghost" data-act="mvShot" data-i="${i}" data-d="1">↓</button><button class="sm danger" data-act="delItem" data-list="shots" data-i="${i}">Sil</button></div>
        <div class="grid" style="grid-template-columns:1fr 1fr 90px"><div><label>Ürün</label>${sel(`shots.${i}.productId`, s.productId, { "": "— seç —", ...Object.fromEntries(P.products.map(p => [p.id, p.name || "ürün"])) })}</div>
          <div><label>Kamera</label>${sel(`shots.${i}.move`, s.move, MOVES)}</div><div><label>Süre (sn)</label>${inp(`shots.${i}.dur`, s.dur, "", "number")}</div></div>
        ${P.useModels ? `<label>Mankenler</label><div class="row">${P.models.map(m => `<label class="row small" style="margin:0"><input type="checkbox" data-model="${i}" value="${m.id}" ${(s.modelIds || []).includes(m.id) ? "checked" : ""}> ${esc(m.name || "manken")}</label>`).join("") || `<span class="muted small">Mankenler adımında manken ekleyin</span>`}</div>` : ""}
        <label>Aksiyon (İngilizce)</label>${inp(`shots.${i}.action`, s.action, "ör. boot stomps into the shallow stream, water splashes")}
        <label>Ekran iddiası (isteğe bağlı)</label>${sel(`shots.${i}.claim`, s.claim, { "": "— yok —", ...Object.fromEntries((byId(P.products, s.productId)?.claims || []).filter(c => c.verified).map(c => [c.text, c.text])) })}
      </div>
      <div><label>İstem ${s.promptEdited ? `<span class="tag warn">elle düzenlendi</span> <button class="sm ghost" data-act="resetPrompt" data-i="${i}">otomatiğe dön</button>` : `<span class="tag">otomatik</span>`}</label>
        <textarea data-prompt="${i}" style="min-height:220px;font-size:12px">${esc(s.promptEdited ? s.prompt : composePrompt(s))}</textarea></div>
      ${hfWait === i ? hfPanel(i) : ""}
    </div>`; }).join("")}</div>`; },

  prod: () => !P.boardApproved ? locked() : `
    <h1>Üretim</h1><p class="sub">Önce ucuz taslak üretin, beğendiğiniz sahneyi yüksek kalitede üretin ve en iyisini seçin.</p>
    <div class="row" style="margin-bottom:10px"><button data-act="draftAll">Eksik taslakları üret</button>
      <span class="muted small">${esc(MODELS.video[P.videoModel].name)} · 5 sn sahne başına tahmini: taslak ~$${(MODELS.video[P.videoModel].draft * 5).toFixed(2)} · final ~$${(MODELS.video[P.videoModel].final * 5).toFixed(2)}</span></div>
    ${P.shots.map((s, i) => `<div class="card">
      <div class="row"><b>Sahne ${i + 1}</b><span class="muted small">${esc(byId(P.products, s.productId)?.name || "")} · ${MOVES[s.move] || ""} · ${s.dur} sn</span><div class="grow"></div>
        <label class="small row" style="margin:0">Üretim süresi <select data-bind="shots.${i}.genDur" style="width:auto">${[4, 5, 6, 8, 10].map(d => `<option ${+(s.genDur || 5) === d ? "selected" : ""}>${d}</option>`).join("")}</select> sn</label>
        <button class="sm" data-act="gen" data-i="${i}" data-mode="draft">Taslak (480p)</button><button class="sm pri" data-act="gen" data-i="${i}" data-mode="final">Final (1080p)</button></div>
      <div class="takes" style="margin-top:8px">${(s.takes || []).map(t => `<div class="take ${s.chosen === t.id ? "sel" : ""}">
        ${t.blob ? `<video data-blob="${t.blob}" muted loop playsinline controls preload="metadata"></video>` : `<div class="thumb wide" style="display:grid;place-items:center" class="small">${esc(t.status)}</div>`}
        <div class="small muted">${t.mode === "final" ? "1080p" : "480p"} · ${esc(t.status)}</div>
        <div class="row">${t.blob ? `<button class="sm ${s.chosen === t.id ? "pri" : ""}" data-act="choose" data-i="${i}" data-t="${t.id}">${s.chosen === t.id ? "Seçili" : "Seç"}</button>` : ""}
          ${t.error ? `<span class="tag bad" title="${esc(t.error)}">hata</span>` : ""}<button class="sm ghost danger" data-act="delTake" data-i="${i}" data-t="${t.id}">×</button></div></div>`).join("") || `<span class="muted small">henüz çekim yok</span>`}</div>
      ${s.chosen ? `<label>Başlangıç noktası (sn) — sahne ${s.dur} sn kullanılacak</label><input type="range" min="0" max="${Math.max(0, (byId(s.takes, s.chosen)?.len || 5) - s.dur).toFixed(2)}" step="0.05" value="${s.trimIn || 0}" data-trim="${i}" style="width:100%"><span class="small muted" id="trimv${i}">${(s.trimIn || 0).toFixed(2)} sn</span>` : ""}
    </div>`).join("") || `<p class="muted">Önce storyboard'a sahne ekleyin.</p>`}`,

  edit: () => { if (!P.boardApproved) return locked(); const fmt = window.editFmt || P.format; window.editFmt = fmt;
    return `<h1>Kurgu & format</h1><p class="sub">Videoyu istediğiniz boyutta çıkarın. Her sahnenin kadrajını kaydırarak ayarlayabilirsiniz.</p>
    <div class="card"><div class="row"><span>Çıktı formatı:</span><div class="fmt">${Object.keys(FORMATS).map(f => `<button data-act="editFmt" data-f="${f}" class="${fmt === f ? "on" : ""}">${f}${f === P.format ? " (ana)" : ""}</button>`).join("")}</div>
      <div class="grow"></div><select id="expScale" style="width:auto"><option value="0.5">Önizleme (yarım çözünürlük, hızlı)</option><option value="1">Tam çözünürlük</option></select><button class="pri" data-act="export">Videoyu oluştur</button></div>
      <div class="bar" style="margin-top:10px"><i id="expBar"></i></div><div id="expMsg" class="small muted" style="margin-top:4px"></div></div>
    <div class="grid" style="grid-template-columns:repeat(auto-fill,minmax(260px,1fr))">${P.shots.filter(s => s.chosen).map(s => { const i = P.shots.indexOf(s); const fr = s.frame?.[fmt] || {};
      return `<div class="card"><b>Sahne ${i + 1}</b><div class="frameprev" style="margin-top:6px"><canvas data-fprev="${i}"></canvas></div>
        <div class="row" style="margin-top:6px"><select data-fmode="${i}" style="width:auto"><option value="cover" ${fr.mode !== "blur" ? "selected" : ""}>Kırp</option><option value="blur" ${fr.mode === "blur" ? "selected" : ""}>Bulanık arka plan</option></select></div>
        <label>Yatay kadraj</label><input type="range" min="0" max="1" step="0.01" value="${fr.ox ?? 0.5}" data-fx="${i}" style="width:100%">
        <label>Dikey kadraj</label><input type="range" min="0" max="1" step="0.01" value="${fr.oy ?? 0.5}" data-fy="${i}" style="width:100%"></div>`; }).join("") || `<p class="muted">Üretim adımında sahneler için çekim seçin.</p>`}</div>
    <h2>Oluşturulan videolar</h2><div class="grid">${P.exports.map(e => `<div class="card"><video data-blob="${e.blob}" controls playsinline></video>${e.note ? `<div style="margin:6px 0 2px;font-weight:600">${esc(e.note)}</div>` : ""}<div class="row small muted">${e.fmt} · ${e.W}×${e.H} · ${new Date(e.t).toLocaleString("tr")}<div class="grow"></div><button class="sm" data-act="download" data-b="${e.blob}" data-n="${esc(P.name)}_${e.fmt.replace(":", "x")}.mp4">İndir</button></div></div>`).join("") || `<p class="muted">Henüz yok.</p>`}</div>`; },

  cost: () => { const sum = k => P.costs.filter(c => !k || c.kind === k).reduce((a, c) => a + c.usd, 0);
    return `<h1>Maliyet</h1><p class="sub">Bu projede harcanan tahmini tutar.</p>
    <div class="grid"><div class="card"><div class="muted small">Toplam</div><div style="font-size:24px">$${sum().toFixed(2)}</div></div>
      <div class="card"><div class="muted small">Video</div><div style="font-size:24px">$${sum("video").toFixed(2)}</div></div>
      <div class="card"><div class="muted small">Görsel</div><div style="font-size:24px">$${(sum("image") + sum("cutout")).toFixed(2)}</div></div></div>
    <div class="card"><table><tr><th>Zaman</th><th>Tür</th><th>İş</th><th>USD</th></tr>${P.costs.slice().reverse().map(c => `<tr><td>${new Date(c.t).toLocaleString("tr")}</td><td>${c.kind}</td><td>${esc(c.label)}</td><td>${c.usd.toFixed(3)}</td></tr>`).join("")}</table></div>`; },
};

function locked() { return `<h1>Storyboard onayı gerekli</h1><p class="sub">Video üretimine geçmeden önce storyboard tamamlanmalı ve onaylanmalı. Böylece kredi harcamadan önce sahneler, ürünler, kamera hareketleri ve iddialar netleşir.</p>
  <div class="card row"><span class="tag warn">🔒 Kilitli</span><span class="muted">${P.shots.length ? `${P.shots.length} sahne hazır, onay bekliyor.` : "Henüz sahne yok."}</span><div class="grow"></div><button data-act="goBoard">Storyboard'a git</button></div>
  ${P.exports?.length ? `<h2>${P.isDemo ? "Örnek sonuç" : "Daha önce oluşturulan videolar"}</h2><div class="grid">${P.exports.map(e => `<div class="card"><video data-blob="${e.blob}" controls playsinline style="max-height:520px"></video>${e.note ? `<div style="margin-top:6px;font-weight:600">${esc(e.note)}</div>` : ""}</div>`).join("")}</div>` : ""}`; }
function blockers() { const b = []; if (!P.shots.length) b.push("en az bir sahne ekleyin"); P.shots.forEach((s, i) => { if (!s.productId) b.push(`sahne ${i + 1} için ürün seçin`); else if (!byId(P.products, s.productId)?.img) b.push(`sahne ${i + 1} ürününün fotoğrafı yüklenmemiş`); if (!s.move) b.push(`sahne ${i + 1} için kamera hareketi seçin`); if (!(+s.dur > 0)) b.push(`sahne ${i + 1} için süre girin`); }); return b; }
function unapprove() { if (P.boardApproved) { P.boardApproved = false; toast("Storyboard değişti; video üretimi için yeniden onaylayın."); } }

/* çerçeve önizlemesi */
const afterRender = {
  proj: () => { drawLogoPrev(); if (AUTH() && Object.values(MODELS.image).some((m, i) => m.probe && !modelState[Object.keys(MODELS.image)[i]])) probeModels(); },
  edit: async () => {
    const fmt = window.editFmt; const [W, H] = FORMATS[fmt];
    for (const cv of document.querySelectorAll("[data-fprev]")) {
      const s = P.shots[+cv.dataset.fprev]; const take = byId(s.takes, s.chosen); if (!take?.blob) continue;
      const v = document.createElement("video"); v.muted = true; v.src = await blobURL(take.blob);
      await new Promise(r => v.onloadeddata = r); await new Promise(r => { v.onseeked = r; v.currentTime = (s.trimIn || 0) + Math.min(0.5, s.dur / 2); });
      cv._v = v; drawPrev(cv, s, W, H);
    }
  },
};
function drawPrev(cv, s, W, H) {
  const v = cv._v; if (!v) return; const fr = s.frame?.[window.editFmt] || {}; const sc = 300 / Math.max(W, H);
  cv.width = Math.round(W * sc); cv.height = Math.round(H * sc); const x = cv.getContext("2d"); const vw = v.videoWidth, vh = v.videoHeight;
  const cover = Math.max(cv.width / vw, cv.height / vh), fit = Math.min(cv.width / vw, cv.height / vh);
  if (fr.mode === "blur") { x.filter = "blur(10px) brightness(.9)"; x.drawImage(v, (cv.width - vw * cover) / 2, (cv.height - vh * cover) / 2, vw * cover, vh * cover); x.filter = "none"; x.drawImage(v, (cv.width - vw * fit) / 2, (cv.height - vh * fit) / 2, vw * fit, vh * fit); }
  else { const dw = vw * cover, dh = vh * cover; x.drawImage(v, -(dw - cv.width) * (fr.ox ?? 0.5), -(dh - cv.height) * (fr.oy ?? 0.5), dw, dh); }
}

/* ---------- eylemler ---------- */
async function busy(btn, fn) { const t = btn?.textContent; if (btn) { btn.disabled = true; btn.textContent = "…"; } try { await fn(); } catch (e) { console.error(e); toast("Hata: " + e.message, 7000); } finally { if (btn) { btn.disabled = false; btn.textContent = t; } } }
function shotFrameSet(i, k, v) { const s = P.shots[i]; s.frame ||= {}; s.frame[window.editFmt] ||= {}; s.frame[window.editFmt][k] = v; save(); }

async function genTake(i, mode) {
  const s = P.shots[i]; const prompt = s.promptEdited ? s.prompt : composePrompt(s);
  const take = { id: uid(), mode, status: "gönderiliyor", t: Date.now() }; s.takes ||= []; s.takes.unshift(take); save(); if (step === "prod") render();
  try {
    const prod = byId(P.products, s.productId);
    const refImgs = [prod?.cutout || prod?.img, prod?.imgs?.[1], ...(P.useModels ? s.modelIds || [] : []).flatMap(mid => { const m = byId(P.models, mid); const o = outfitFor(mid); return [m?.sheet || m?.photo, o?.img]; })].filter(Boolean).slice(0, 6);
    const urls = []; for (const b of refImgs) urls.push(await uploadBlob(b));
    const ref = s.ref && byId(P.refs, s.ref.refId); const rs = ref && byId(ref.shots || [], s.ref.shotId);
    const vrefs = rs?.clip ? [await uploadBlob(rs.clip)] : [];
    const dur = +(s.genDur || 5);
    const vm = MODELS.video[P.videoModel] || MODELS.video.seedance_2_5;
    if (vm.kling && !s.startFrame) { take.status = "başlangıç karesi üretiliyor"; if (step === "prod") render(); await genFrame(i); }
    const startUrl = s.startFrame ? await uploadBlob(s.startFrame) : null;
    const id = await submit("video", buildVideo(vm, { prompt, startUrl, refUrls: urls, videoUrls: vm.kling ? [] : vrefs, dur, mode }),
      `Sahne ${i + 1} ${mode === "final" ? "final" : "taslak"}`, dur * MODELS.video[P.videoModel][mode === "final" ? "final" : "draft"]);
    take.reqId = id; take.status = "sırada"; save(); if (step === "prod") render();
    const j = await waitResult(id, st => { if (take.status !== st) { take.status = st; if (step === "prod") render(); } });
    take.url = resultURL(j); take.status = "indiriliyor"; take.blob = await fetchToBlob(take.url);
    const v = document.createElement("video"); v.src = await blobURL(take.blob); await new Promise(r => v.onloadedmetadata = r); take.len = v.duration;
    take.status = "hazır"; if (!s.chosen) s.chosen = take.id;
  } catch (e) { take.status = "hata"; take.error = e.message; toast(`Sahne ${i + 1}: ${e.message}`, 8000); }
  save(); if (step === "prod") render();
}

/* ---------- Higgsfield web sitesinde Nano Banana ile kare üretme (yarı otomatik) ---------- */
const HF_PAGES = { pro: ["Nano Banana Pro", "https://higgsfield.ai/image/nano-banana-pro"], nb: ["Nano Banana (en yeni)", "https://higgsfield.ai/image/nano_banana_2"] };
let hfWait = null;
function frameRefs(s) {
  const prod = byId(P.products, s.productId); const out = [];
  (prod?.imgs?.length ? prod.imgs : [prod?.img]).filter(Boolean).slice(0, 3).forEach((b, k) => out.push([b, `urun${k + 1}`]));
  if (P.useModels) (s.modelIds || []).forEach(mid => { const m = byId(P.models, mid); const o = outfitFor(mid); const n = (m?.name || "manken").replace(/\s+/g, "_");
    if (m?.sheet || m?.photo) out.push([m.sheet || m.photo, `manken_${n}`]); if (o?.img) out.push([o.img, `kombin_${n}`]); });
  return out;
}
function framePrompt(s) {
  return (s.promptEdited ? s.prompt : composePrompt(s)).replace(/Camera: [^.]*\./, "").replace(/Camera reference: [^.]*\./, "").replace(/Realistic physics and natural motion\. /, "")
    + ` This is the opening frame of a ${ASPECT_EN[P.format].toLowerCase()} video ad: a single photorealistic still. Use the attached reference images: keep the product's shape, colors, materials, logo and all printed text exactly identical to the product photo${P.useModels && s.modelIds?.length ? ", and keep each person's face, body and outfit identical to their reference" : ""}.`;
}
async function downloadRefs(i) {
  const s = P.shots[i]; const refs = frameRefs(s);
  for (const [b, n] of refs) { const blob = await getBlob(b); const ext = (blob.type.split("/")[1] || "jpg").replace("jpeg", "jpg");
    const a = document.createElement("a"); a.href = await blobURL(b); a.download = `sahne${i + 1}_${n}.${ext}`; document.body.appendChild(a); a.click(); a.remove(); await sleep(350); }
  return refs.length;
}
async function copyPrompt(i) { try { await navigator.clipboard.writeText(framePrompt(P.shots[i])); toast("İstem panoya kopyalandı"); return true; } catch { return false; } }
function hfPanel(i) {
  const s = P.shots[i]; const [nm, url] = HF_PAGES[P.hfModel || "pro"]; const n = frameRefs(s).length;
  return `<div class="hfpanel" data-drop="${i}">
    <div class="row"><b style="font-size:17px">🍌 Higgsfield'da Nano Banana ile kare üretin</b><div class="grow"></div><button class="sm ghost" data-act="hfClose">Kapat</button></div>
    <ol class="hfsteps">
      <li>Higgsfield sekmesinde model olarak <b>${nm}</b> seçili olsun. Oranı <b>${AR_IMG[P.format] || P.format}</b> yapın.</li>
      <li>İndirilen <b>${n} referans görseli</b> (sahne${i + 1}_...) Higgsfield'a referans olarak ekleyin.</li>
      <li>İstem kutusuna yapıştırın (<b>Cmd+V</b>) ve üretin.</li>
      <li>Beğendiğiniz görseli indirip <b>bu kutuya sürükleyin</b>, ya da kopyalayıp burada <b>Cmd+V</b> yapın.</li>
    </ol>
    <label class="hfdrop">Görseli buraya bırakın veya tıklayıp seçin<input type="file" hidden accept="image/*" data-file="framePhotoHF" data-i="${i}"></label>
    <div class="row" style="margin-top:10px"><button class="sm" data-act="hfCopy" data-i="${i}">İstemi tekrar kopyala</button><button class="sm ghost" data-act="hfRefs" data-i="${i}">Görselleri tekrar indir</button>
      <a class="sm ghost linkbtn" href="${url}" target="_blank" rel="noopener">Higgsfield'ı tekrar aç</a>
      <span class="muted small">Model:</span>${Object.entries(HF_PAGES).map(([k, [t]]) => `<button class="sm ${ (P.hfModel || "pro") === k ? "" : "ghost"}" data-act="hfModel" data-v="${k}">${t}</button>`).join("")}</div>
    <details style="margin-top:10px"><summary>İstemi göster</summary><pre class="hfprompt">${esc(framePrompt(s))}</pre></details>
  </div>`;
}
async function setFrameFromFile(i, file, source) {
  if (!file || !file.type.startsWith("image/")) { toast("Lütfen bir görsel dosyası bırakın."); return; }
  const s = P.shots[i]; s.startFrame = await putBlob(file); s.frameSource = source; if (hfWait === i) hfWait = null; save(); render(); toast(`Sahne ${i + 1} başlangıç karesi eklendi`);
}
document.addEventListener("dragover", e => { const z = e.target.closest?.("[data-drop]"); if (z) { e.preventDefault(); z.classList.add("over"); } });
document.addEventListener("dragleave", e => { const z = e.target.closest?.("[data-drop]"); if (z) z.classList.remove("over"); });
document.addEventListener("drop", e => { const z = e.target.closest?.("[data-drop]"); if (!z) return; e.preventDefault(); setFrameFromFile(+z.dataset.drop, e.dataTransfer.files[0], "Higgsfield · Nano Banana"); });
document.addEventListener("paste", e => { if (hfWait === null || step !== "board") return; const it = [...(e.clipboardData?.items || [])].find(x => x.type.startsWith("image/")); if (!it) return; e.preventDefault(); setFrameFromFile(hfWait, it.getAsFile(), "Higgsfield · Nano Banana"); });

/* başlangıç karesi */
async function genFrame(i) {
  const s = P.shots[i]; const prod = byId(P.products, s.productId);
  const imgs = [prod?.cutout || prod?.img, ...(P.useModels ? s.modelIds || [] : []).flatMap(mid => { const m = byId(P.models, mid); const o = outfitFor(mid); return [m?.sheet || m?.photo, o?.img]; })];
  const prompt = (s.promptEdited ? s.prompt : composePrompt(s)).replace(/Camera: [^.]*\./, "") + " This is the first frame of the shot, a single still photograph.";
  s.startFrame = await genImage(prompt, imgs, P.format, `Sahne ${i + 1} başlangıç karesi`); s.frameSource = "panel · " + (MODELS.image[P.imageModel]?.name || ""); save();
}

/* logo bulanıklaştırma alanı seçimi */
async function pickBlur(ref, s) {
  const u = await blobURL(s.thumb); const im = new Image(); im.src = u; await im.decode();
  const ov = document.createElement("div"); ov.style.cssText = "position:fixed;inset:0;background:rgba(0,0,0,.8);z-index:30;display:grid;place-items:center";
  ov.innerHTML = `<div style="text-align:center"><p>Bulanıklaştırılacak alanı sürükleyerek seçin</p><canvas style="max-width:90vw;max-height:70vh;cursor:crosshair;border-radius:8px"></canvas><div class="row" style="justify-content:center;margin-top:8px"><button class="pri">Kaydet</button><button>Kaldır</button><button>İptal</button></div></div>`;
  document.body.appendChild(ov); const cv = ov.querySelector("canvas"); cv.width = im.width * 2; cv.height = im.height * 2; const x = cv.getContext("2d");
  let b = s.blur ? { ...s.blur } : null, st = null;
  const draw = () => { x.drawImage(im, 0, 0, cv.width, cv.height); if (b) { x.strokeStyle = "#f28c28"; x.lineWidth = 3; x.fillStyle = "rgba(242,140,40,.25)"; x.fillRect(b.x * cv.width, b.y * cv.height, b.w * cv.width, b.h * cv.height); x.strokeRect(b.x * cv.width, b.y * cv.height, b.w * cv.width, b.h * cv.height); } }; draw();
  const pos = e => { const r = cv.getBoundingClientRect(); return [clamp((e.clientX - r.left) / r.width, 0, 1), clamp((e.clientY - r.top) / r.height, 0, 1)]; };
  cv.onpointerdown = e => { st = pos(e); cv.setPointerCapture(e.pointerId); };
  cv.onpointermove = e => { if (!st) return; const p = pos(e); b = { x: Math.min(st[0], p[0]), y: Math.min(st[1], p[1]), w: Math.abs(p[0] - st[0]), h: Math.abs(p[1] - st[1]) }; draw(); };
  cv.onpointerup = () => st = null;
  const [ok, rm, cancel] = ov.querySelectorAll("button");
  return new Promise(res => { ok.onclick = () => { if (b && b.w > 0.01) { s.blur = { x: +b.x.toFixed(3), y: +b.y.toFixed(3), w: +b.w.toFixed(3), h: +b.h.toFixed(3) }; s.clip = null; } ov.remove(); res(); }; rm.onclick = () => { s.blur = null; s.clip = null; ov.remove(); res(); }; cancel.onclick = () => { ov.remove(); res(); }; });
}

function shotFromRef(r, s) { return { id: uid(), productId: "", modelIds: [], move: s.move, dur: +clamp(s.t1 - s.t0, 0.6, 3).toFixed(1), action: s.note || "", refNote: s.note || "", claim: "", ref: { refId: r.id, shotId: s.id }, takes: [], genDur: 5 }; }

const ACTS = {
  ping: async () => { const out = $("#pingRes"); out.textContent = "deneniyor…";
    try { const r = await fetch(S.proxy + "/ping"); const j = await r.json(); if (!j.key) { out.textContent = "Proxy çalışıyor ama Higgsfield anahtarları girilmemiş."; return; }
      const t = await fetch(S.proxy + "/api/requests/test/status", { headers: AH() });
      out.textContent = t.status === 401 ? "Uygulama anahtarı yanlış." : "Bağlantı tamam ✓"; checkConn(); } catch (e) { out.textContent = "Ulaşılamadı: " + e.message; } },
  fmt: el => { P.format = el.dataset.f; const it = P.platform && PLATFORMS[P.platform].items.find(x => x[0] === P.placement); if (it && it[2] !== P.format) P.placement = null; save(); render(); },
  platform: el => { P.platform = P.platform === el.dataset.v ? null : el.dataset.v; P.placement = null; const its = P.platform && PLATFORMS[P.platform].items; if (its?.length === 1) { P.placement = its[0][0]; P.format = its[0][2]; P.duration = its[0][3]; } save(); render(); },
  placement: el => { const it = PLATFORMS[P.platform].items.find(x => x[0] === el.dataset.v); P.placement = it[0]; P.format = it[2]; P.duration = it[3]; save(); render(); },
  homeFilter: el => { try { localStorage.setItem("zm-filter", el.dataset.f); } catch { } render(); },
  createProj: async () => { const n = ($("#newName").value || "").trim() || "Yeni reklam"; const p = newProject(n); p.updated = Date.now(); await DB.put("projects", p.id, p); Cloud.queue(p); projects.unshift(p); P = p; localStorage.setItem("zm-last", p.id); step = "w1"; render(); },
  openProj: (el, e) => { if (e?.target.closest("button") && e.target.closest("button") !== el) return; P = projects.find(p => p.id === el.dataset.id); localStorage.setItem("zm-last", P.id); step = P.isDemo ? "w3" : "w1"; resumePending(); render(); },
  resetDemo: async el => { if (!confirm("Demo proje ilk haline dönsün mü? Demoda yaptığınız değişiklikler silinir.")) return; const old = projects.find(p => p.id === el.dataset.id);
    const p = await buildDemo(old.id); projects = projects.map(x => x.id === p.id ? p : x); if (P?.id === p.id) P = p; toast("Demo sıfırlandı"); render(); },
  dupProjId: async el => { const src = projects.find(p => p.id === el.dataset.id); const c = structuredClone(src); c.id = "p_" + uid(); c.name = c.name.replace(/^DEMO · /, "") + " (kopya)"; c.isDemo = false; c.created = c.updated = Date.now(); c.owner = Cloud.uid() || undefined; await DB.put("projects", c.id, c); Cloud.queue(c); projects.unshift(c); render(); },
  delProjId: async el => { const p = projects.find(x => x.id === el.dataset.id); if (!p) return; if (!confirm(`"${p.name}" projesi silinsin mi? Bu geri alınamaz.`)) return; await removeProject(p); },
  dupProj: async () => { const c = structuredClone(P); c.id = "p_" + uid(); c.name = c.name.replace(/^DEMO · /, "") + " (kopya)"; c.isDemo = false; c.created = Date.now(); c.owner = Cloud.uid() || undefined; await DB.put("projects", c.id, c); Cloud.queue(c); projects.unshift(c); P = c; localStorage.setItem("zm-last", c.id); render(); },
  delProj: async () => { if (P.isDemo) { toast("Demo proje silinemez; Projelerim sayfasından sıfırlayabilirsiniz."); return; } if (!confirm(`"${P.name}" projesi silinsin mi? Bu geri alınamaz.`)) return; await removeProject(P); step = "home"; render(); },
  addClaim: el => { P.products[el.dataset.i].claims.push({ text: "", verified: false }); save(); render(); },
  delClaim: el => { P.products[el.dataset.i].claims.splice(el.dataset.j, 1); save(); render(); },
  delItem: el => { if (!confirm("Silinsin mi?")) return; if (el.dataset.list === "shots") unapprove(); const arr = P[el.dataset.list]; const [x] = arr.splice(el.dataset.i, 1); if (el.dataset.list === "models") P.outfits = P.outfits.filter(o => o.modelId !== x.id); save(); render(); },
  cutout: el => busy(el, async () => { const p = P.products[el.dataset.i];
    if (!DEFAULT_TEMPLATES.cutout.path) { toast("Arka plan temizleme yakında eklenecek. Şimdilik fotoğraf olduğu gibi kullanılır."); return; }
    const id = null; throw new Error("Arka plan temizleme yakında"); const j = await waitResult(id); p.cutout = await fetchToBlob(resultURL(j)); save(); render(); }),
  addModel: () => { P.models.push({ id: uid(), name: "", desc: "", photo: null, sheet: null }); save(); render(); },
  sheet: el => busy(el, async () => { const m = P.models[el.dataset.i];
    const prompt = `Full-body fashion look photograph of ${m.desc || "the person in the reference photo"}${m.photo ? ", same face and identity as the reference photo" : ""}: a single person standing, entire body visible from head to toe including feet and shoes, nothing cropped, relaxed natural pose facing the camera, simple neutral light-grey studio background, soft even light, sharp focus, photoreal, vertical framing. Plain neutral casual clothing. No text, no logos.`;
    m.sheet = await genImage(prompt, [m.photo], "9:16", `${m.name || "manken"} full body look`); save(); render(); }),
  addOutfit: el => { P.outfits.push({ id: uid(), modelId: el.dataset.id, desc: "", img: null, productId: "" }); save(); render(); },
  delOutfit: el => { P.outfits = P.outfits.filter(o => o.modelId !== el.dataset.id); save(); render(); },
  outfitImg: el => busy(el, async () => { const m = byId(P.models, el.dataset.id); const o = outfitFor(m.id); const p = byId(P.products, o.productId);
    const prompt = `Full-body fashion photo of ${m.desc || "the person in the reference"}, wearing ${o.desc || "a casual outfit"}${p ? ` and ${p.name}${p.desc ? " (" + p.desc + ")" : ""} exactly as in the product reference` : ""}. Standing, neutral studio background, photoreal. No text.`;
    o.img = await genImage(prompt, [m.sheet || m.photo, p?.cutout || p?.img], "3:4", `${m.name} kombin`); save(); render(); }),
  analyze: el => busy(el, async () => { const i = +el.dataset.i; const bar = $(`#rbar${i}`); bar.style.display = ""; await analyzeRef(P.refs[i], f => bar.firstChild.style.width = (f * 100).toFixed(0) + "%"); save(); render(); }),
  blurBox: async el => { const r = P.refs[el.dataset.i]; await pickBlur(r, r.shots[el.dataset.j]); save(); render(); },
  clip: el => busy(el, async () => { const r = P.refs[el.dataset.i]; await makeRefClip(r, r.shots[el.dataset.j]); render(); }),
  toBoard: el => { unapprove(); const r = P.refs[el.dataset.i]; P.shots.push(shotFromRef(r, r.shots[el.dataset.j])); save(); toast(`Storyboard'a eklendi (sahne ${P.shots.length})`); },
  setCount: () => { const n = clamp(+$("#pCount").value || 1, 1, 12); const cur = P.products.length;
    if (n > cur) for (let k = cur; k < n; k++) P.products.push({ id: uid(), name: "", desc: "", img: null, imgs: [], cutout: null, claims: [] });
    else if (n < cur) { const extra = P.products.slice(n); if (extra.some(p => p.img) && !confirm(`Son ${cur - n} kutucuktaki yüklü ürünler silinecek. Devam edilsin mi?`)) return; unapprove(); P.products = P.products.slice(0, n); }
    save(); render(); },
  rmAngle: el => { const p = P.products[el.dataset.i]; p.imgs.splice(+el.dataset.j, 1); p.img = p.imgs[0] || null; p.cutout = null; save(); render(); },
  setStyle: el => { P.editStyle = el.dataset.v; save(); render(); },
  lset: el => { P[el.dataset.k] = isNaN(+el.dataset.v) || el.dataset.v.startsWith("#") ? el.dataset.v : +el.dataset.v; save();
    document.querySelectorAll(`[data-act=lset][data-k=${el.dataset.k}]`).forEach(b => b.classList.toggle("on", b === el)); paintPrev(); },
  useModels: el => { const v = el.dataset.v === "true"; if (P.useModels !== v) { P.useModels = v; unapprove(); } save(); render(); },
  mpick: el => { P[el.dataset.k + "Model"] = el.dataset.v; P.showAdv = true; save(); render(); },
  clearBg: el => busy(el, async () => { await clearLogoBg(el.dataset.k); render(); }),
  rmLogo: el => { P[el.dataset.k] = null; P[el.dataset.k + "Info"] = null; save(); render(); },
  prevScene: () => { prevMode = "scene"; render(); },
  prevEnd: () => { prevMode = "end"; render(); },
  hfOpen: el => { const i = +el.dataset.i; const s = P.shots[i];
    if (!s.productId || !byId(P.products, s.productId)?.img) { toast("Önce bu sahne için fotoğrafı yüklenmiş bir ürün seçin."); return; }
    window.open(HF_PAGES[P.hfModel || "pro"][1], "_blank", "noopener");   // açılır pencere engeline takılmasın diye önce
    copyPrompt(i); hfWait = i; render(); downloadRefs(i).then(n => toast(`${n} referans görsel indirildi`)); },
  hfClose: () => { hfWait = null; render(); },
  hfCopy: el => copyPrompt(+el.dataset.i),
  hfRefs: el => downloadRefs(+el.dataset.i),
  hfModel: el => { P.hfModel = el.dataset.v; save(); render(); },
  approve: () => { if (blockers().length) return; const w = checkRules(); if (w.length && !confirm("Uyarılar var:\n\n" + w.join("\n") + "\n\nYine de onaylansın mı?")) return; P.boardApproved = true; P.approvedAt = Date.now(); save(); render(); },
  unapprove: () => { P.boardApproved = false; save(); render(); },
  goProd: () => { step = "prod"; localStorage.setItem("zm-step", step); render(); },
  goBoard: () => { step = "board"; localStorage.setItem("zm-step", step); render(); },
  addShot: () => { unapprove(); P.shots.push({ id: uid(), productId: "", modelIds: [], move: "", dur: 1.5, action: "", claim: "", takes: [], genDur: 5 }); save(); render(); },
  autoBoard: () => { unapprove(); const src = P.refs.flatMap(r => (r.shots || []).filter(s => s.move).map(s => [r, s]));
    if (!src.length) { toast("Önce referans sahnelerine kamera hareketi işaretleyin."); return; }
    if (P.shots.length && !confirm("Mevcut storyboard'un yerine yenisi oluşturulsun mu?")) return;
    const target = P.duration - (P.logo || P.endText ? 2 : 0); P.shots = []; let t = 0, k = 0;
    while (t < target - 0.4 && k < src.length) { const [r, s] = src[k++]; const sh = shotFromRef(r, s); sh.dur = +Math.min(sh.dur, target - t).toFixed(1);
      if (P.products.length) sh.productId = P.products[P.shots.length % P.products.length].id; sh.modelIds = P.useModels ? P.models.slice(0, 1).map(m => m.id) : []; P.shots.push(sh); t += sh.dur; }
    save(); render(); },
  mvShot: el => { unapprove(); const i = +el.dataset.i, j = i + +el.dataset.d; if (j < 0 || j >= P.shots.length) return; [P.shots[i], P.shots[j]] = [P.shots[j], P.shots[i]]; save(); render(); },
  resetPrompt: el => { unapprove(); const s = P.shots[el.dataset.i]; s.promptEdited = false; s.prompt = ""; save(); render(); },
  genFrame: el => busy(el, async () => { await genFrame(+el.dataset.i); render(); }),
  gen: el => { if (!P.boardApproved) return; genTake(+el.dataset.i, el.dataset.mode); },
  draftAll: () => { if (!P.boardApproved) return; P.shots.forEach((s, i) => { if (!(s.takes || []).some(t => t.status !== "hata")) genTake(i, "draft"); }); },
  choose: el => { P.shots[el.dataset.i].chosen = el.dataset.t; save(); render(); },
  delTake: el => { const s = P.shots[el.dataset.i]; s.takes = s.takes.filter(t => t.id !== el.dataset.t); if (s.chosen === el.dataset.t) s.chosen = s.takes.find(t => t.blob)?.id || null; save(); render(); },
  editFmt: el => { window.editFmt = el.dataset.f; render(); },
  export: el => busy(el, async () => { const bar = $("#expBar"), msg = $("#expMsg"); const n = P.shots.filter(s => s.chosen).length + 3; let k = 0;
    const onProg = m => { msg.textContent = m; bar.style.width = Math.min(100, (++k / n) * 100) + "%"; };
    await exportVideo(window.editFmt, +$("#expScale").value, onProg); msg.textContent = "Hazır ✓"; bar.style.width = "100%"; render(); }),
  download: async el => { const a = document.createElement("a"); a.href = await blobURL(el.dataset.b); a.download = el.dataset.n; a.click(); },
};

async function logoInfo(id) {
  const im = await loadImg(id); const c = document.createElement("canvas"); c.width = im.naturalWidth || 1000; c.height = im.naturalHeight || 500; const x = c.getContext("2d"); x.drawImage(im, 0, 0, c.width, c.height);
  const d = x.getImageData(0, 0, c.width, c.height).data; let clear = 0, n = 0;
  for (let yy = 0; yy < c.height; yy += Math.max(1, c.height >> 5)) for (const xx of [0, c.width - 1]) { n++; if (d[(yy * c.width + xx) * 4 + 3] < 20) clear++; }
  for (let xx = 0; xx < c.width; xx += Math.max(1, c.width >> 5)) for (const yy of [0, c.height - 1]) { n++; if (d[(yy * c.width + xx) * 4 + 3] < 20) clear++; }
  return { transparent: clear / n > 0.6, w: c.width, h: c.height };
}
async function clearLogoBg(k) {
  const im = await loadImg(P[k]); const c = document.createElement("canvas"); c.width = im.naturalWidth; c.height = im.naturalHeight; const x = c.getContext("2d"); x.drawImage(im, 0, 0);
  const id = x.getImageData(0, 0, c.width, c.height), d = id.data; const br = d[0], bg = d[1], bb = d[2];
  for (let i = 0; i < d.length; i += 4) { const dist = Math.abs(d[i] - br) + Math.abs(d[i + 1] - bg) + Math.abs(d[i + 2] - bb); if (dist < 40) d[i + 3] = 0; else if (dist < 90) d[i + 3] = Math.min(d[i + 3], Math.round((dist - 40) / 50 * 255)); }
  x.putImageData(id, 0, 0);
  let x0 = c.width, y0 = c.height, x1 = 0, y1 = 0; for (let yy = 0; yy < c.height; yy++) for (let xx = 0; xx < c.width; xx++) if (d[(yy * c.width + xx) * 4 + 3] > 10) { if (xx < x0) x0 = xx; if (xx > x1) x1 = xx; if (yy < y0) y0 = yy; if (yy > y1) y1 = yy; }
  const o = document.createElement("canvas"); o.width = x1 - x0 + 1; o.height = y1 - y0 + 1; o.getContext("2d").drawImage(c, -x0, -y0);
  P[k] = await putBlob(await new Promise(r => o.toBlob(r, "image/png"))); P[k + "Info"] = await logoInfo(P[k]); save();
}
let prevMode = "scene";
let prevImgs = { key: "", logo: null, logo2: null, bg: null };
function placeholderLogo(text) { const c = document.createElement("canvas"); c.width = 600; c.height = 200; const x = c.getContext("2d");
  x.strokeStyle = "#fff"; x.setLineDash([18, 12]); x.lineWidth = 8; x.strokeRect(6, 6, 588, 188); x.fillStyle = "#fff"; x.font = "800 84px Inter, Arial, sans-serif"; x.textAlign = "center"; x.textBaseline = "middle"; x.fillText(text, 300, 104); return c; }
async function loadPrevImgs() {
  const prod = P.products.find(p => p.img); const key = [P.logo, P.logo2, prod?.cutout || prod?.img].join("|");
  if (prevImgs.key !== key) prevImgs = { key, logo: (await loadImg(P.logo)) || placeholderLogo("LOGO"), logo2: (await loadImg(P.logo2)) || (P.logo ? null : null), bg: await loadImg(prod?.cutout || prod?.img), demo: !P.logo };
}
async function drawLogoPrev() { await loadPrevImgs(); paintPrev(); }
function paintPrev() {
  const cv = document.getElementById("logoPrev"); if (!cv) return; const [W, H] = FORMATS[P.format]; const sc = 420 / Math.max(W, H);
  const w = Math.round(W * sc), h = Math.round(H * sc); if (cv.width !== w) { cv.width = w; cv.height = h; } const x = cv.getContext("2d");
  const g = x.createLinearGradient(0, 0, w, h); g.addColorStop(0, "#5a6b7c"); g.addColorStop(1, "#2a2f26"); x.fillStyle = g; x.fillRect(0, 0, w, h);
  if (prevImgs.bg) { const b = prevImgs.bg; const s = Math.min(w * 0.8 / b.width, h * 0.45 / b.height); x.drawImage(b, (w - b.width * s) / 2, h * 0.42 - b.height * s / 2, b.width * s, b.height * s); }
  x.save(); x.scale(sc, sc); paintOverlay(x, W, H, prevMode === "end" ? { end: true } : { claim: P.products.flatMap(p => p.claims || []).find(c => c.verified)?.text || "Su geçirmez" }, prevImgs.logo, prevImgs.logo2); x.restore();
  if (document.getElementById("safeGuide")?.checked && H > W) { x.save(); x.setLineDash([4, 4]); x.strokeStyle = "rgba(255,90,0,.9)"; x.lineWidth = 1; x.strokeRect(w * 0.05, h * 0.09, w * 0.9, h * 0.71); x.fillStyle = "rgba(255,90,0,.15)"; x.fillRect(0, 0, w, h * 0.09); x.fillRect(0, h * 0.8, w, h * 0.2); x.restore(); }
}
const tmpBlobs = new Map(); async function putBlobTemp(b) { const id = "tmp_" + uid(); urlCache.set(id, URL.createObjectURL(b)); return id; }
const FILES = {
  logo: async (f) => { P.logo = await putBlob(f); P.logoInfo = await logoInfo(P.logo); },
  logo2: async (f) => { P.logo2 = await putBlob(f); P.logo2Info = await logoInfo(P.logo2); },
  music: async (f) => { P.music = await putBlob(f); },
  slotProduct: async (f, el) => { const p = P.products[el.dataset.i]; p.imgs ||= p.img ? [p.img] : []; p.imgs.push(await putBlob(f)); p.img = p.imgs[0]; p.cutout = null; if (!p.name) p.name = f.name.replace(/\.\w+$/, "").replace(/[_-]+/g, " "); },
  addProduct: async (f) => { P.products.push({ id: uid(), name: f.name.replace(/\.\w+$/, ""), desc: "", img: await putBlob(f), cutout: null, claims: [] }); },
  replaceProduct: async (f, el) => { const p = P.products[el.dataset.i]; p.img = await putBlob(f); p.cutout = null; },
  addModelPhoto: async (f) => { P.models.push({ id: uid(), name: "", desc: "", photo: await putBlob(f), sheet: null }); },
  modelPhoto: async (f, el) => { const m = P.models[el.dataset.i]; m.photo = await putBlob(f); m.sheet = null; },
  outfitPhoto: async (f, el) => { let o = outfitFor(el.dataset.id); if (!o) { o = { id: uid(), modelId: el.dataset.id, desc: "", productId: "" }; P.outfits.push(o); } o.img = await putBlob(f); },
  addRef: async (f) => { P.refs.push({ id: uid(), name: f.name, blob: await putBlob(f), shots: [] }); },
  framePhoto: async (f, el) => { const s = P.shots[el.dataset.i]; s.startFrame = await putBlob(f); s.frameSource = "yüklendi"; },
  framePhotoHF: async (f, el) => { const s = P.shots[el.dataset.i]; s.startFrame = await putBlob(f); s.frameSource = "Higgsfield · Nano Banana"; hfWait = null; },
};

/* ---------- olay bağlama ---------- */
document.addEventListener("click", e => {
  const st = e.target.closest("[data-step]"); if (st) { step = st.dataset.step; localStorage.setItem("zm-step", step); render(); return; }
  const a = e.target.closest("[data-act]"); if (a && ACTS[a.dataset.act]) { e.preventDefault(); ACTS[a.dataset.act](a, e); }
});
document.addEventListener("change", async e => {
  const t = e.target;
  if (t.dataset.file) { for (const f of t.files) await FILES[t.dataset.file](f, t); save(); render(); return; }
  if (t.dataset.bind) { let v = t.type === "number" ? +t.value : t.value; if (/^shots\.\d+\.(productId|move|dur|action|claim)$/.test(t.dataset.bind)) unapprove(); setPath(P, t.dataset.bind, v); save();
    if (/^(shots\.\d+\.(productId|move|claim|dur)|name|duration)$/.test(t.dataset.bind) || t.tagName === "SELECT") render(); else if (step === "proj") drawLogoPrev(); return; }
  if (t.dataset.check) { setPath(P, t.dataset.check, t.checked); save(); return; }
  if (t.dataset.usemodels !== undefined) { const v = t.dataset.usemodels === "true"; if (P.useModels !== v) { P.useModels = v; unapprove(); } save(); render(); return; }
  if (t.dataset.mpick) { P[t.dataset.mpick + "Model"] = t.value; save(); render(); return; }
  if (t.dataset.model !== undefined) { unapprove(); const s = P.shots[t.dataset.model]; s.modelIds = [...document.querySelectorAll(`[data-model="${t.dataset.model}"]:checked`)].map(x => x.value); save(); render(); return; }
  if (t.dataset.set) { S[t.dataset.set] = t.value.trim().replace(/\/$/, ""); saveSettings(); checkConn(); return; }
  if (t.dataset.fmode !== undefined) { shotFrameSet(+t.dataset.fmode, "mode", t.value); render(); return; }
});
document.addEventListener("input", e => {
  const t = e.target;
  if (t.dataset.live) { P[t.dataset.live] = t.value; save(); paintPrev(); return; }
  if (t.id === "safeGuide") { paintPrev(); return; }
  if (t.dataset.lsize !== undefined) { P.logoSize = +t.value; $("#lsv").textContent = t.value; save(); paintPrev(); return; }
  if (t.dataset.lop !== undefined) { P.logoOpacity = +t.value; $("#lov").textContent = t.value; save(); paintPrev(); return; }
  if (t.dataset.prompt !== undefined) { if (P.boardApproved) { unapprove(); renderTop(); } const s = P.shots[t.dataset.prompt]; s.prompt = t.value; s.promptEdited = true; save(); return; }
  if (t.dataset.trim !== undefined) { const s = P.shots[t.dataset.trim]; s.trimIn = +t.value; $(`#trimv${t.dataset.trim}`).textContent = s.trimIn.toFixed(2) + " sn"; save(); return; }
  if (t.dataset.fx !== undefined || t.dataset.fy !== undefined) { const i = +(t.dataset.fx ?? t.dataset.fy); shotFrameSet(i, t.dataset.fx !== undefined ? "ox" : "oy", +t.value);
    const cv = document.querySelector(`[data-fprev="${i}"]`); const [W, H] = FORMATS[window.editFmt]; drawPrev(cv, P.shots[i], W, H); }
});
$("#newProj").onclick = () => { step = "home"; render(); setTimeout(() => $("#newName")?.focus(), 50); };
$("#curProj").onclick = () => { step = "home"; render(); };
$("#myProj").onclick = () => { step = "home"; render(); };

async function checkConn() {
  const el = $("#connState");
  try { const j = await (await fetch(S.proxy + "/ping")).json(); el.className = "pill " + (j.key && AUTH() ? "on" : "err"); el.textContent = !j.key ? "anahtar eksik" : AUTH() ? "bağlı" : "giriş yok"; }
  catch { el.className = "pill err"; el.textContent = "proxy yok"; }
}

/* sayfa yenilenince yarım kalan üretimleri takip etmeye devam et */
function resumePending() {
  if (!P) return;
  P.shots.forEach((s, i) => (s.takes || []).forEach(take => {
    if (!take.reqId || take.blob || take.status === "hata" || take._resuming) return; take._resuming = true;
    waitResult(take.reqId, st => { take.status = st; }).then(async j => { take.url = resultURL(j); take.blob = await fetchToBlob(take.url); take.status = "hazır"; if (!s.chosen) s.chosen = take.id; })
      .catch(e => { take.status = "hata"; take.error = e.message; }).finally(() => { delete take._resuming; save(); if (step === "prod") render(); });
  }));
}

function askKey() {
  const ov = document.createElement("div"); ov.style.cssText = "position:fixed;inset:0;background:rgba(0,0,0,.85);z-index:40;display:grid;place-items:center";
  ov.innerHTML = `<div class="card" style="width:min(420px,92vw)"><h2 style="margin-top:0">Erişim anahtarı</h2><p class="muted small">Bu bilgisayarda ilk kullanım. Stüdyonun erişim anahtarını bir kez girin; tarayıcı hatırlar.</p><input type="password" placeholder="ads-…" id="keyIn"><div class="row" style="margin-top:10px"><button id="keyOk">Kaydet</button><span id="keyMsg" class="small muted"></span></div></div>`;
  document.body.appendChild(ov);
  ov.querySelector("#keyOk").onclick = async () => { const k = ov.querySelector("#keyIn").value.trim(); if (!k) return;
    try { const r = await fetch(S.proxy + "/api/requests/x/status", { headers: { "x-app-token": k } }); if (r.status === 401) { ov.querySelector("#keyMsg").textContent = "Anahtar yanlış."; return; } } catch { }
    S.token = k; saveSettings(); ov.remove(); checkConn(); resumePending(); };
}
(async () => { await Cloud.boot(); await loadProjects(); await ensureDemo(); Cloud.topbar(); render(); checkConn(); resumePending();
  if (await Cloud.pull()) { P = projects.find(p => p.id === localStorage.getItem("zm-last")) || P || projects[0]; render(); } })();
