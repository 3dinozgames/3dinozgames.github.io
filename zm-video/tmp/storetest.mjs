globalThis.Deno={serve(){},env:{get(){return ""}}};
const HF = "https://api.higgsfield.ai";
const ALLOW = ["https://3dinozgames.github.io", "http://localhost:8000", "http://127.0.0.1:8000", "http://localhost:8765"];
function cors(origin) {
  const o = origin && ALLOW.includes(origin) ? origin : ALLOW[0];
  return {
    "Access-Control-Allow-Origin": o,
    "Access-Control-Allow-Methods": "GET,POST,PUT,DELETE,OPTIONS",
    "Access-Control-Allow-Headers": "content-type,x-app-token,x-content-type,authorization,apikey",
    "Access-Control-Expose-Headers": "x-title",
    "Access-Control-Max-Age": "86400",
    "Vary": "Origin"
  };
}
function json(body, status, h) {
  return new Response(JSON.stringify(body), { status, headers: { ...h, "content-type": "application/json" } });
}
function readEnv() {
  const env = Deno.env.toObject();
  const norm = {};
  for (const [k, v] of Object.entries(env)) norm[k.trim().toUpperCase()] = (v || "").trim();
  let id = norm["HF_API_KEY_ID"] || norm["HF_KEY_ID"] || norm["HIGGSFIELD_API_KEY_ID"] || "";
  let secret = norm["HF_API_KEY_SECRET"] || norm["HF_KEY_SECRET"] || norm["HIGGSFIELD_API_KEY_SECRET"] || "";
  const combo = norm["HF_API_KEY"] || norm["HIGGSFIELD_API_KEY"] || "";
  if ((!id || !secret) && combo.includes(":")) {
    const i = combo.indexOf(":");
    id = combo.slice(0, i);
    secret = combo.slice(i + 1);
  }
  if (id.includes(":") && !secret) {
    const i = id.indexOf(":");
    secret = id.slice(i + 1);
    id = id.slice(0, i);
  }
  const anthropic = norm["ANTHROPIC_API_KEY"] || norm["CLAUDE_API_KEY"] || "";
  return { id, secret, anthropic };
}
function safeUrl(raw) {
  let u;
  try {
    u = new URL(raw);
  } catch {
    return null;
  }
  if (!/^https?:$/.test(u.protocol)) return null;
  const host = u.hostname.toLowerCase();
  if (host === "localhost" || host.endsWith(".local") || host.endsWith(".internal") || host === "metadata.google.internal") return null;
  if (/^(127\.|10\.|0\.|169\.254\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(host) || host.includes(":") || host.startsWith("[")) return null;
  return u;
}
const UA = { "user-agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36", "accept-language": "tr-TR,tr;q=0.9,en;q=0.8", "accept": "text/html,application/xhtml+xml,image/avif,image/webp,image/*,*/*;q=0.8" };
function attr(tag, name) {
  const m = tag.match(new RegExp("\\s" + name + `\\s*=\\s*(["'])(.*?)\\1`, "i"));
  return m ? m[2] : "";
}
function decode(s) {
  return s.replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&nbsp;/g, " ");
}
const strip = (s) => decode(String(s || "").replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();
const BAD = /logo|favicon|sprite|icon|placeholder|blank\.|banner|badge|payment|flag|avatar|social|cargo|kargo/i;
function pageImages(html, base) {
  const out = [];
  let title = "", desc = "", ldDesc = "";
  for (const tag of html.match(/<meta[^>]+>/gi) || []) {
    const p = (attr(tag, "property") || attr(tag, "name") || attr(tag, "itemprop")).toLowerCase();
    const c = decode(attr(tag, "content"));
    if (!c) continue;
    if (["og:image", "og:image:secure_url", "twitter:image", "twitter:image:src", "image"].includes(p)) out.push(c);
    if (!title && (p === "og:title" || p === "twitter:title")) title = c;
    if (!desc && (p === "og:description" || p === "description" || p === "twitter:description")) desc = c;
  }
  for (const m of html.matchAll(/<script[^>]+application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)) {
    try {
      const walk = (o) => {
        if (!o || typeof o !== "object") return;
        if (Array.isArray(o)) return o.forEach(walk);
        if (o.image) {
          const im = o.image;
          (Array.isArray(im) ? im : [im]).forEach((x) => {
            if (typeof x === "string") out.push(x);
            else if (x?.url) out.push(x.url);
            else if (x?.contentUrl) out.push(x.contentUrl);
          });
        }
        if (/Product/i.test(String(o["@type"] || ""))) {
          if (!title && o.name) title = String(o.name);
          if (!ldDesc && o.description) ldDesc = strip(o.description);
        }
        for (const v of Object.values(o)) if (v && typeof v === "object") walk(v);
      };
      walk(JSON.parse(m[1].trim()));
    } catch {
    }
  }
  for (const m of html.matchAll(/<img[^>]+>/gi)) {
    const s = attr(m[0], "data-src") || attr(m[0], "data-original") || attr(m[0], "src");
    if (s && /product|urun|catalog|\/p\/|zoom|large|media/i.test(s) && !/\.svg/i.test(s)) out.push(decode(s));
    if (out.length > 40) break;
  }
  if (out.filter((x) => !BAD.test(x)).length < 3) {
    const txt = html.replace(/\\u002F/gi, "/").replace(/\\\//g, "/");
    for (const m of txt.matchAll(/https?:\/\/[^"'\s<>()\\]+?\.(?:jpe?g|png|webp)(?:\?[^"'\s<>\\]*)?/gi)) {
      if (/product|urun|prod|catalog|media|images|img|cdn/i.test(m[0])) out.push(m[0]);
      if (out.length > 80) break;
    }
  }
  if (!title) {
    const t = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
    if (t) title = decode(t[1].trim());
  }
  const seen = /* @__PURE__ */ new Set();
  const abs = [];
  for (const x of out) {
    let s = "";
    try {
      s = new URL(x, base).toString();
    } catch {
      continue;
    }
    if (BAD.test(s)) continue;
    const key = s.replace(/\?.*$/, "").replace(/\/(?:mnresize|resize|w_\d+|\d+x\d+)[^/]*\//, "/");
    if (seen.has(key)) continue;
    seen.add(key);
    abs.push(s);
  }
  const d = (ldDesc && ldDesc.length > desc.length ? ldDesc : desc) || ldDesc;
  return { title: title.slice(0, 140), description: strip(d).slice(0, 1200), images: abs.slice(0, 10) };
}
function sniff(b) {
  if (b[0] === 255 && b[1] === 216) return "image/jpeg";
  if (b[0] === 137 && b[1] === 80) return "image/png";
  if (b[0] === 71 && b[1] === 73) return "image/gif";
  const s = new TextDecoder().decode(b.slice(0, 16));
  if (s.startsWith("RIFF") && s.includes("WEBP")) return "image/webp";
  if (s.includes("ftypavif") || s.includes("ftypheic")) return "image/avif";
  return "";
}
async function storeGrab(u) {
  const host = u.hostname.replace(/^www\./, "");
  if (host === "apps.apple.com" || host === "itunes.apple.com") {
    const id = (u.pathname.match(/id(\d{5,})/) || [])[1];
    if (!id) return null;
    const cc = (u.pathname.match(/^\/([a-z]{2})\//) || [])[1] || "tr";
    let r = null;
    for (const c of [cc, "us"]) {
      try {
        const j = await (await fetch(`https://itunes.apple.com/lookup?id=${id}&country=${c}&entity=software`, { signal: AbortSignal.timeout(1e4) })).json();
        if (j?.results?.[0]) {
          r = j.results[0];
          break;
        }
      } catch {
      }
    }
    let shots = r ? [...r.screenshotUrls || [], ...r.ipadScreenshotUrls || []] : [];
    let title = r?.trackName || "", desc = r?.description || "", icon = r ? String(r.artworkUrl512 || r.artworkUrl100 || "").replace(/\/\d+x\d+bb\./, "/1024x1024bb.") : "";
    if (shots.length < 2) {
      try {
        const html = await (await fetch(u, { headers: UA, signal: AbortSignal.timeout(15e3) })).text();
        if (!title) {
          const t = html.match(/<meta property="og:title" content="([^"]+)"/);
          if (t) title = decode(t[1]).replace(/ on the App Store$| App Store'da$/i, "");
        }
        const seen = /* @__PURE__ */ new Map();
        for (const m of html.matchAll(/https:\/\/is\d-ssl\.mzstatic\.com\/image\/thumb\/[^"\s,]+?\/(\d+)x(\d+)[a-z]*\.(?:jpg|png|webp)/g)) {
          const key = m[0].slice(0, m[0].lastIndexOf("/"));
          if (!/Purple|PurpleSource|Screenshot|Features/i.test(key)) continue;
          const w = +m[1];
          const prev = seen.get(key);
          if (!prev || +((prev.match(/\/(\d+)x/) || [])[1] || 0) < w) seen.set(key, m[0]);
        }
        const found = [...seen.values()];
        if (!icon && found.length) icon = found.shift() || "";
        shots = shots.concat(found);
      } catch {
      }
    }
    if (!title && !shots.length) return null;
    return { store: "appstore", title: String(title).slice(0, 140), developer: r?.artistName || "", description: strip(desc).slice(0, 2e3), icon, screenshots: [...new Set(shots)].slice(0, 12), images: [icon, ...shots].filter(Boolean).slice(0, 12) };
  }
  if (host === "play.google.com") {
    const pkg = u.searchParams.get("id");
    if (!pkg) return null;
    const pu = new URL(`https://play.google.com/store/apps/details?id=${encodeURIComponent(pkg)}&hl=tr&gl=TR`);
    const html = await (await fetch(pu, { headers: UA, signal: AbortSignal.timeout(15e3) })).text();
    const meta = (p) => {
      const m = html.match(new RegExp(`<meta[^>]+(?:property|name)="${p}"[^>]+content="([^"]*)"`, "i"));
      return m ? decode(m[1]) : "";
    };
    const title = meta("og:title").replace(/ - (?:Apps on Google Play|Google Play'de Uygulamalar)$/i, "");
    const description = meta("og:description") || meta("description");
    const iconRaw = meta("og:image");
    const base = (x) => x.replace(/=[^/]*$/, "");
    const shots = [];
    const seen = /* @__PURE__ */ new Set([base(iconRaw)]);
    for (const m of html.matchAll(/<img[^>]+>/gi)) {
      const tag = m[0];
      const src = attr(tag, "srcset")?.split(/\s+/)[0] || attr(tag, "src") || "";
      if (!/play-lh\.googleusercontent\.com/.test(src)) continue;
      const alt = attr(tag, "alt") || "";
      if (!/screenshot|ekran g/i.test(alt)) continue;
      const b = base(src);
      if (seen.has(b)) continue;
      seen.add(b);
      shots.push(b + "=h1920");
      if (shots.length >= 12) break;
    }
    if (!shots.length) for (const m of html.matchAll(/https:\/\/play-lh\.googleusercontent\.com\/[A-Za-z0-9_-]{20,}/g)) {
      const b = m[0];
      if (seen.has(b)) continue;
      seen.add(b);
      shots.push(b + "=h1920");
      if (shots.length >= 10) break;
    }
    const icon = iconRaw ? base(iconRaw) + "=s1024" : "";
    if (!title && !shots.length) return null;
    return { store: "googleplay", title: title.slice(0, 140), developer: "", description: strip(description).slice(0, 2e3), icon, screenshots: shots, images: [icon, ...shots].filter(Boolean).slice(0, 12) };
  }
  return null;
}
async function grab(raw, referer, h) {
  const u = safeUrl(raw);
  if (!u) return json({ error: "Ge\xE7ersiz adres" }, 400, h);
  if (/(^|\.)apps\.apple\.com$|^itunes\.apple\.com$|^play\.google\.com$/.test(u.hostname)) {
    try {
      const st = await storeGrab(u);
      if (st) return json(st, 200, h);
    } catch (e) {
      return json({ error: "Ma\u011Faza sayfas\u0131 okunamad\u0131: " + String(e).slice(0, 120) }, 502, h);
    }
    return json({ error: "Ma\u011Faza sayfas\u0131nda oyun bulunamad\u0131" }, 404, h);
  }
  const sp = u.pathname.match(/^(.*\/products\/[^\/?#]+?)\/?$/);
  if (sp) {
    try {
      const j = await fetch(u.origin + sp[1] + ".json", { headers: UA, signal: AbortSignal.timeout(1e4) });
      if (j.ok) {
        const d = await j.json();
        if (d?.product?.images?.length) return json({ title: String(d.product.title || "").slice(0, 140), description: strip(d.product.body_html || "").slice(0, 1200), images: d.product.images.map((x) => x.src).slice(0, 10) }, 200, h);
      }
    } catch {
    }
  }
  const hd = { ...UA };
  if (referer) hd["referer"] = referer;
  const r = await fetch(u, { headers: hd, redirect: "follow", signal: AbortSignal.timeout(15e3) });
  if (!r.ok) return json({ error: `Site ${r.status} d\xF6nd\xFCrd\xFC` }, 502, h);
  const ct = (r.headers.get("content-type") || "").toLowerCase();
  const len = +(r.headers.get("content-length") || 0);
  if (len > 2e7) return json({ error: "Dosya \xE7ok b\xFCy\xFCk" }, 413, h);
  if (!ct.includes("html") && !ct.includes("json") && !ct.startsWith("text/")) {
    const b = new Uint8Array(await r.arrayBuffer());
    if (b.length > 2e7) return json({ error: "Dosya \xE7ok b\xFCy\xFCk" }, 413, h);
    const t = ct.startsWith("image/") ? ct : sniff(b);
    if (!t) return json({ error: "Bu link bir sayfa ya da g\xF6rsel de\u011Fil" }, 415, h);
    return new Response(b, { status: 200, headers: { ...h, "content-type": t } });
  }
  const html = (await r.text()).slice(0, 4e6);
  return json(pageImages(html, new URL(r.url)), 200, h);
}
void 0;(()=>{})||Deno.serve(async (req) => {
  const h = cors(req.headers.get("origin"));
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: h });
  const url = new URL(req.url);
  const path = url.pathname.replace(/^.*?\/zm-video-proxy/, "") || "/";
  const { id, secret, anthropic } = readEnv();
  const token = (Deno.env.get("APP_TOKEN") || "").trim();
  if (path === "/ping") return json({ ok: true, key: !!(id && secret), token: !!token, claude: !!anthropic, grab: 4, accounts: 1 }, 200, h);
  try {
    const ar = await authRoutes(path, req, (b, s) => json(b, s, h));
    if (ar) return ar;
  } catch (e) {
    return json({ error: String(e) }, 500, h);
  }
  const tokOK = !!token && (req.headers.get("x-app-token") || "").trim() === token;
  if (!tokOK && !await memberFrom(req)) return json({ error: "unauthorized" }, 401, h);
  try {
    if (path === "/grab" && req.method === "POST") {
      const b = await req.json().catch(() => ({}));
      return await grab(String(b.url || ""), String(b.referer || ""), h);
    }
    if (path === "/claude" && req.method === "POST") {
      if (!anthropic) return json({ error: "missing ANTHROPIC_API_KEY" }, 500, h);
      const r = await fetch("https://api.anthropic.com/v1/messages", { method: "POST", headers: { "x-api-key": anthropic, "anthropic-version": "2023-06-01", "content-type": "application/json" }, body: await req.text() });
      return new Response(await r.text(), { status: r.status, headers: { ...h, "content-type": "application/json" } });
    }
    if (!id || !secret) return json({ error: "missing HF keys" }, 500, h);
    const auth = { "Authorization": `Key ${id}:${secret}` };
    if (path === "/upload" && req.method === "POST") {
      const ct = req.headers.get("x-content-type") || "application/octet-stream";
      const g = await fetch(`${HF}/files/generate-upload-url`, { method: "POST", headers: { ...auth, "content-type": "application/json" }, body: JSON.stringify({ content_type: ct }) });
      const gj = await g.json();
      if (!g.ok) return json({ error: "upload-url", detail: gj }, g.status, h);
      const bytes = new Uint8Array(await req.arrayBuffer());
      const ph = new Headers();
      for (const [k, v] of Object.entries(gj.upload_headers || {})) ph.set(k, String(v));
      if (!ph.has("content-type")) ph.set("content-type", ct);
      const put = await fetch(gj.upload_url, { method: "PUT", headers: ph, body: bytes });
      if (!put.ok) return json({ error: "put", status: put.status, detail: (await put.text()).slice(0, 300) }, 502, h);
      return json({ public_url: gj.public_url }, 200, h);
    }
    if (path.startsWith("/api/")) {
      const target = HF + path.slice(4) + url.search;
      const init = { method: req.method, headers: { ...auth } };
      if (req.method !== "GET" && req.method !== "HEAD") {
        init.headers["content-type"] = req.headers.get("content-type") || "application/json";
        init.body = await req.text();
      }
      const r = await fetch(target, init);
      const text = await r.text();
      return new Response(text, { status: r.status, headers: { ...h, "content-type": r.headers.get("content-type") || "application/json" } });
    }
    return json({ error: "not found", path }, 404, h);
  } catch (e) {
    return json({ error: String(e) }, 502, h);
  }
});
export {
  storeGrab
};
const urls=["https://apps.apple.com/tr/app/clash-royale/id1053012308","https://play.google.com/store/apps/details?id=com.supercell.clashroyale"];
for(const u of urls){try{const r=await storeGrab(new URL(u));console.log(JSON.stringify({store:r?.store,title:r?.title,icon:r?.icon,n:r?.screenshots?.length,s0:r?.screenshots?.[0],d:r?.description?.slice(0,80)}));}catch(e){console.log("ERR",u,e.message)}}
