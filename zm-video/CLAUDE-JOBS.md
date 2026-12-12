# ZM Video — Claude iş işleme

Panel üretim yapmaz. Kullanıcı panelden iş gönderir (`zm_jobs`), Claude sohbette işi
Higgsfield web hesabından (web kredisi) üretir, sonuçları `zm_results`'a yazar; panel 12 sn'de bir çeker.

Supabase projesi: `qpyojavkynsrjdsfldje`.

## 1. İşi bul
```sql
select id, project_name, kind, status, credits, payload, user_id, created_at
from zm_jobs where status in ('bekliyor','üretiliyor') order by created_at;
```
Kullanıcı mesajındaki "iş xxxxxxxx" ilk 8 karakterle eşleşir (`id::text like 'xxxxxxxx%'`).

## 2. Başlat
Önce `estimate_*_cost` ile gerçek krediyi hesapla, kullanıcıya söyle, onay al. Sonra:
```sql
update zm_jobs set status='üretiliyor', message='…', updated_at=now() where id='…';
```

## 3. Üret (payload: format, direction.prompt, products[].images, people, mood, shots[])
- Görseller: `products[].images` (imzalı URL, 14 gün) → `media_import_url` → media_id.
- **frames_draft**: `payload.imageModel` (varsayılan `nano_banana_3`; panelde 11 model seçilebilir — modelin desteklediği taslak çözünürlüğünü kullan: Kling 2k, Soul 1.5k, diğerleri 1k; Soul modelleri tek referans alır), `aspect_ratio: format`, image_references = ürün (+kişi, +mood) fotoğrafları.
  Prompt = shot.framePrompt + direction.prompt'tan ilgili kısım + shot.note (varsa kullanıcı notu). Fiziksel olarak doğru poz, ürün birebir.
- **frames_final**: onaylı taslağı aynen koru → `upscale_image` (4k) taslak job_id ile. (Yeni üretim değil.)
- **videos_draft**: `seedance_2_5`, `mode: "omni_reference"`, `start_image` = shot.frame, `resolution: "480p"`, `draft: true`,
  `duration: 5`, `generate_audio: false`, prompt = shot.motionPrompt (+ note). Job id'yi meta'ya yaz.
- **videos_final**: `seedance_2_5`, `draft_job_id` = shot.videoDraftJob, `resolution: "1080p"`, `prompt` boş olamaz (ör. "Finalize the draft at 1080p with the same motion."). Aynı hareket korunur; taslağın tam süresi faturalanır (4 sn ≈ 64, 5 sn ≈ 80 kredi). Seedance en az 4 sn üretir.
- Her sonucu kendin kontrol et (kareler, ürün doğruluğu, hareket). Kötüyse kullanıcıya sor; kendiliğinden yeniden üretme.

## 4. Sonuçları yaz
```sql
insert into zm_results (job_id, user_id, project_id, shot_id, field, url, meta)
values ('<job>', '<user_id>', '<payload project id>', '<shot.id>', 'frameDraft'|'frame'|'videoDraft'|'video', '<cdn url>', '{"job_id":"…","note":"kısa Türkçe not"}');
update zm_jobs set status='tamam', message='3 taslak kare hazır', credits=<gerçek>, updated_at=now() where id='…';
```
Hata olursa: `status='hata', message='…'`. Proje id: `select project_id from zm_jobs where id='…'`.

## Mobil oyun reklamı işleri (payload.category = "game")
- `payload.game`: oyun adı, mağaza linkleri, dil, `useLogo`, `stores` (ios/android). Logo zorunludur ve `products[0].images[0]`'dır; `useLogo` açıksa görselin en üstünde ortada birebir kullanılmalı. Rozetler: ios → "Download on the App Store", android → "GET IT ON Google Play", ikisi → yan yana. Görselleri referansları 0'dan itibaren sırayla vererek üret (prompt'taki numaralar bu sıraya göredir). `payload.products[0].images`: oyunun referans görselleri (ikon, kendi dosyaları, mağaza ekran görüntüleri; sırası `game.refKinds`).
- Her görselin dili `shot.lang` (tr/en); `game.langs` ikisini içeriyorsa aynı konsept her boyutta hem Türkçe hem İngilizce gelir. Başlık/CTA o görselin kendi `shot.headline` / `shot.cta` metnidir; İngilizce görselde Türkçe yazı olmamalı. Sonuç notunda dili belirt.
- Her görselin kendi boyutu vardır: `shot.ar` (4:5, 1:1, 9:16) → `aspect_ratio` olarak kullan. `shot.refs`: önce bu indeksteki referansları ver, sonra kalanlar (en fazla 8).
- `framePrompt` başlığı (`shot.headline`) ve CTA'yı (`shot.cta`) tam yazımıyla içerir; yazı yapay zekâ tarafından görsele çizilir. Taslakta yazım hatası varsa sonuç notunda belirt.
- frames_draft: `payload.imageModel` (varsayılan nano_banana_3), 1k. frames_final: `upscale_image` 4k (2 kredi/görsel). Sonuçlar `zm_results` field `frameDraft` / `frame`.
- `game.refKinds` içinde "ÖNCEKİ REKLAM" olanlar stüdyonun eski reklamlarıdır: yalnızca stil referansı, yazı ve sahne kopyalanmaz.
- Rozetler büyük ve okunur olmalı (her biri görsel genişliğinin ~%30u).
- `game.purpose = "update"` ise reklam yeni güncellemeyi tanıtır (`game.update.notes`); "YENİ GÜNCELLEME" referansları sahnenin kahramanıdır.
- Referans sayısı 14'ü geçebilir (en fazla 20 gönderilir). Nano Banana 3 en fazla 14 görsel alır: her görsel için önce logo, `shot.refs`, tüm "YENİ GÜNCELLEME" ve "ÖNCEKİ REKLAM" görselleri, kalan yer ekran görüntülerine. Prompttaki referans numaralarını gönderdiğin sıraya göre yeniden yaz.
- Video işi yoktur.
