(async()=>{const P="https://3dinozgames.github.io/zm-video/";const q=s=>document.querySelector(s);const m=n=>(q(`meta[property="${n}"]`)||q(`meta[name="${n}"]`))?.content;
let t=m("og:title")||q("h1")?.innerText||document.title;const u=[];const add=x=>{if(!x)return;try{x=new URL(x,location.href).href}catch(e){return}if(!/logo|favicon|sprite|icon|placeholder|banner/i.test(x)&&!u.includes(x))u.push(x)};
add(m("og:image"));add(m("twitter:image"));
document.querySelectorAll('script[type="application/ld+json"]').forEach(s=>{try{const w=o=>{if(!o||typeof o!="object")return;if(Array.isArray(o))return o.forEach(w);if(o.image)[].concat(o.image).forEach(i=>add(typeof i=="string"?i:i&&(i.url||i.contentUrl)));Object.values(o).forEach(v=>v&&typeof v=="object"&&w(v))};w(JSON.parse(s.textContent))}catch(e){}});
[...document.images].filter(i=>(i.naturalWidth||i.width)>=350&&(i.naturalHeight||i.height)>=350).sort((a,b)=>b.naturalWidth*b.naturalHeight-a.naturalWidth*a.naturalHeight).forEach(i=>add(i.currentSrc||i.src));
const it=[];for(const x of u.slice(0,10)){let d=null;try{const r=await fetch(x);if(r.ok){const b=await r.blob();if(b.size<9e6&&/^image\//.test(b.type))d=await new Promise(z=>{const f=new FileReader;f.onload=()=>z(f.result);f.readAsDataURL(b)})}}catch(e){}it.push({url:x,data:d})}
if(!it.length){alert("ZM Video: Bu sayfada ürün fotoğrafı bulunamadı.");return}
const msg={type:"zm-product",title:(t||"").trim().slice(0,140),page:location.href,items:it};let w=window.open("","zmvideo");let blank=false;try{blank=!w.location.href||w.location.href==="about:blank"}catch(e){}
if(blank)w.location=P;let n=0;const ok=e=>{if(e.data&&e.data.type==="zm-ack"){clearInterval(iv);removeEventListener("message",ok)}};addEventListener("message",ok);
const iv=setInterval(()=>{try{w.postMessage(msg,"*")}catch(e){}if(++n>40){clearInterval(iv);alert("ZM Video paneline ulaşılamadı. Paneli açıp tekrar deneyin.")}},500)})();
