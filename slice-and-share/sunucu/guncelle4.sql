-- Oyuncunun kendi yazdığı ad: en çok 12 harf, arkadaşı düelloda görür. Boş olabilir
alter table oyun.oyuncu add column if not exists ad text not null default '';
create or replace function oyun.ad_temiz(p text) returns text language plpgsql immutable set search_path = '' as $$
declare x text; y text;
begin
  x := btrim(left(btrim(regexp_replace(regexp_replace(coalesce(p, ''), '[^A-Za-z0-9ÇĞİÖŞÜçğıöşüÂâÎîÛûÄäßÉéÈèÊêÁáÍíÓóÚúÑñ ._-]', '', 'g'), '\s+', ' ', 'g')), 12));
  y := translate(lower(translate(x, 'ÇĞİÖŞÜIçğıöşü', 'cgiosuicgiosu')), '013457 ._-', 'oieast');
  if length(regexp_replace(x, '[^0-9]', '', 'g')) > 6
    or y ~ '(orospu|siktir|sikis|sikey|sikik|yarrak|amcik|amina|gavat|kahpe|pezevenk|ibne|gotver|pust|fuck|shit|bitch|nigg|cunt|faggot|whore|porn|hitler|nazi)'
    or y in ('sik','am','amk','got','aq','pic','dick','cock','sex','seks') then raise exception 'ad'; end if;
  return x;
end $$;

-- Oyuncunun gördüğü her şey: gelen davetler, süren ve sonucu görülmemiş maçlar, arkadaşlar
create or replace function oyun.gorunum(p_kod int) returns jsonb language sql stable set search_path = '' as $$
  select jsonb_build_object(
    'ben', (select jsonb_build_object('ad', (select ad from oyun.oyuncu where kod = p_kod), 't', count(*), 'g', count(*) filter (where m.sonuc = case when m.a = p_kod then 0 else 1 end))
      from oyun.mac m where (m.a = p_kod or m.b = p_kod) and m.sonuc is not null),
    'davet', coalesce((select jsonb_agg(jsonb_build_object('id', m.id, 'kod', m.a, 'h', o.h, 'ad', o.ad) order by m.id desc)
      from oyun.mac m join oyun.oyuncu o on o.kod = m.a
      where m.b = p_kod and not m.kabul and not m.kapali and m.sonuc is null and m.olusma > now() - interval '7 days'), '[]'),
    'mac', coalesce((select jsonb_agg(x.j) from (
      select jsonb_build_object('id', m.id, 'no', m.no, 'rakip', o.kod, 'rh', o.h, 'ad', o.ad, 'kabul', m.kabul, 'kapali', m.kapali,
        'ben', case when m.a = p_kod then m.sa else m.sb end, 'o', case when m.a = p_kod then m.sb else m.sa end,
        'sonuc', case when m.sonuc is null or m.sonuc = -1 then m.sonuc when m.a = p_kod then m.sonuc else 1 - m.sonuc end,
        'gordum', case when m.a = p_kod then m.ga else m.gb end,
        'dustu', case when m.dusen is null then null when (m.dusen = 0) = (m.a = p_kod) then 'ben' else 'o' end, 'surer', m.za is not null and m.zb is not null and m.sonuc is null and not m.kapali) j
      from oyun.mac m join oyun.oyuncu o on o.kod = case when m.a = p_kod then m.b else m.a end
      where (m.a = p_kod or m.b = p_kod) and m.degisme > now() - interval '7 days'
        and (not m.kapali or m.degisme > now() - interval '2 minutes')
        and (m.sonuc is null or m.degisme > now() - interval '10 minutes' or not case when m.a = p_kod then m.ga else m.gb end)
      order by m.id desc limit 12) x), '[]'),
    'ark', coalesce((select jsonb_agg(y.j) from (
      select jsonb_build_object('kod', t.k, 'h', o.h, 'ad', o.ad, 'g', t.g, 'm', t.m, 'acik', o.son > now() - interval '20 seconds') j
      from (select case when m.a = p_kod then m.b else m.a end k, max(m.id) son,
              count(*) filter (where m.sonuc = case when m.a = p_kod then 0 else 1 end) g,
              count(*) filter (where m.sonuc = case when m.a = p_kod then 1 else 0 end) m
            from oyun.mac m where (m.a = p_kod and (m.kabul or m.sonuc is not null or cardinality(m.sa) > 0 or not m.kapali)) or (m.b = p_kod and m.kabul) group by 1) t
      join oyun.oyuncu o on o.kod = t.k order by t.son desc limit 8) y), '[]'))
$$;

-- 6 rakamlı eski kodu kısaltır; maçlar ve galibiyetler yeni koda geçer. Cevap yolda kaybolursa tekrar çağrılınca aynı yeni kodu verir
create or replace function public.ss_kisalt(p_kod int, p_gizli uuid) returns jsonb language plpgsql security definer set search_path = '' as $$
declare o oyun.oyuncu; k int;
begin
  select * into o from oyun.oyuncu where gizli = p_gizli and (kod = p_kod or eski = p_kod) for update;
  if not found then raise exception 'kimlik'; end if;
  if o.kod < 100000 then return jsonb_build_object('kod', o.kod); end if;
  k := oyun.yeni_kod();
  if k > 99999 then return jsonb_build_object('kod', o.kod); end if;
  insert into oyun.oyuncu(kod, gizli, h, olusma, son, eski, ad) values (k, o.gizli, o.h, o.olusma, now(), o.kod, o.ad);
  update oyun.mac set a = k where a = o.kod;
  update oyun.mac set b = k where b = o.kod;
  delete from oyun.oyuncu where kod = o.kod;
  return jsonb_build_object('kod', k);
end $$;

create or replace function public.ss_ad(p_kod int, p_gizli uuid, p_ad text) returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  perform oyun.dogru(p_kod, p_gizli);
  update oyun.oyuncu set ad = oyun.ad_temiz(p_ad) where kod = p_kod;
  return oyun.gorunum(p_kod);
end $$;

revoke all on function oyun.ad_temiz(text) from public, anon, authenticated;
revoke all on function public.ss_ad(int,uuid,text) from public;
grant execute on function public.ss_ad(int,uuid,text) to anon, authenticated;
