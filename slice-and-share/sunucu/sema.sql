-- Slice & Share canlı düello. Tablolar dışarıya kapalıdır; oyun yalnız aşağıdaki ss_ fonksiyonlarını çağırır.
create schema if not exists oyun;
revoke all on schema oyun from public, anon, authenticated;

create table if not exists oyun.oyuncu(
  kod int primary key check (kod between 1000 and 999999),
  gizli uuid not null default gen_random_uuid(),
  h text not null default 'tavsan' check (h in ('ayi','tavsan','kedi','fare','panda','koala','kurbaga','domuz','penguen','fil','aslan','baykus')),
  olusma timestamptz not null default now(),
  son timestamptz not null default now());
create index if not exists oyuncu_olusma on oyun.oyuncu(olusma);

create table if not exists oyun.mac(
  id bigint generated always as identity primary key,
  a int not null references oyun.oyuncu(kod) on delete cascade,
  b int not null references oyun.oyuncu(kod) on delete cascade,
  no int not null,
  sa smallint[] not null default '{}', sb smallint[] not null default '{}',
  kabul boolean not null default false, kapali boolean not null default false,
  sonuc smallint, ga boolean not null default false, gb boolean not null default false,
  olusma timestamptz not null default now(), degisme timestamptz not null default now(),
  check (a <> b));
create index if not exists mac_a on oyun.mac(a, id desc);
create index if not exists mac_b on oyun.mac(b, id desc);
-- za, zb: oyuncunun maçtaki son hareketi (başlama ya da tabak). dusen: 0 a, 1 b
alter table oyun.mac add column if not exists za timestamptz, add column if not exists zb timestamptz, add column if not exists dusen smallint;
alter table oyun.oyuncu enable row level security;
alter table oyun.mac enable row level security;

-- Kodlar 4 rakamlıdır; yarısı dolunca yeni gelenlere 5, sonra 6 rakamlı verilir. eski: kısaltılmadan önceki 6 rakamlı kod
alter table oyun.oyuncu add column if not exists eski int;
alter table oyun.oyuncu drop constraint if exists oyuncu_kod_check, add constraint oyuncu_kod_check check (kod between 1000 and 999999);
create index if not exists oyuncu_gizli on oyun.oyuncu(gizli);
create index if not exists oyuncu_eski on oyun.oyuncu(eski);
create or replace function oyun.yeni_kod() returns int language plpgsql set search_path = '' as $$
declare t int := 1000; k int;
begin
  while t < 100000 and (select count(*) from oyun.oyuncu where kod >= t and kod < t * 10) > t * 4.5 loop t := t * 10; end loop;
  for i in 1..60 loop
    k := t + floor(random() * t * 9)::int;
    if not exists (select 1 from oyun.oyuncu where kod = k or eski = k) then return k; end if;
  end loop;
  raise exception 'yogun';
end $$;

create or replace function oyun.dogru(p_kod int, p_gizli uuid) returns void language plpgsql set search_path = '' as $$
begin
  if not exists (select 1 from oyun.oyuncu o where o.kod = p_kod and o.gizli = p_gizli) then raise exception 'kimlik'; end if;
end $$;

-- Tabak sonucu: 100 + yüzde birlik sapma (100-3099), 3100 olmadı, 3101 süre bitti; 80'den küçükler eski sürümden
create or replace function oyun.sapma(q smallint) returns numeric language sql immutable set search_path = '' as
$$ select least(30, case when q >= 100 then (q - 100) / 100.0 when q > 77 then 30 when q < 50 then q / 10.0 else q - 45 end) $$;

-- Kazanan: 0 a, 1 b, -1 berabere. 5 tabakta toplam sapması az olan
create or replace function oyun.kazanan(sa smallint[], sb smallint[]) returns smallint language sql immutable set search_path = '' as $$
  select case when x.ta = x.tb then -1 when x.ta < x.tb then 0 else 1 end::smallint
  from (select (select sum(oyun.sapma(q)) from unnest(sa) q) ta, (select sum(oyun.sapma(q)) from unnest(sb) q) tb) x $$;

-- İkisi de başladıysa ve biri 70 saniyedir tabak kesmediyse düşer, öteki kazanır. İlk duran düşer
create or replace function oyun.dusur(p_kod int) returns void language sql set search_path = '' as $$
  update oyun.mac m set dusen = x.d, sonuc = 1 - x.d, degisme = now()
  from (select id, case when ta and (not tb or za <= zb) then 0 else 1 end::smallint d
        from (select id, za, zb, cardinality(sa) < 5 and za < now() - interval '70 seconds' ta, cardinality(sb) < 5 and zb < now() - interval '70 seconds' tb
              from oyun.mac where (a = p_kod or b = p_kod) and sonuc is null and not kapali and za is not null and zb is not null) y where ta or tb) x
  where m.id = x.id and m.sonuc is null $$;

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

create or replace function public.ss_kayit(p_h text) returns jsonb language plpgsql security definer set search_path = '' as $$
declare k int; g uuid; i int := 0;
begin
  if (select count(*) from oyun.oyuncu where olusma > now() - interval '1 minute') > 240 then raise exception 'yogun'; end if;
  loop
    k := oyun.yeni_kod(); i := i + 1;
    begin
      insert into oyun.oyuncu(kod, h) values (k, p_h) returning gizli into g; exit;
    exception when unique_violation then if i > 30 then raise exception 'yogun'; end if; end;
  end loop;
  return jsonb_build_object('kod', k, 'gizli', g);
end $$;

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

create or replace function public.ss_sor(p_kod int, p_gizli uuid, p_h text) returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  perform oyun.dogru(p_kod, p_gizli);
  perform oyun.dusur(p_kod);
  update oyun.oyuncu set son = now(), h = p_h where kod = p_kod and (h <> p_h or son < now() - interval '5 seconds');
  return oyun.gorunum(p_kod);
end $$;

-- Davet et. İkisi arasında bitmemiş maç varsa o sürer; davet karşıdan gelmişse kabul sayılır
create or replace function public.ss_cagir(p_kod int, p_gizli uuid, p_rakip int) returns jsonb language plpgsql security definer set search_path = '' as $$
declare m oyun.mac; i bigint;
begin
  perform oyun.dogru(p_kod, p_gizli);
  p_rakip := coalesce((select kod from oyun.oyuncu where kod = p_rakip), (select kod from oyun.oyuncu where eski = p_rakip limit 1), p_rakip);
  if p_rakip = p_kod then raise exception 'kendin'; end if;
  if not exists (select 1 from oyun.oyuncu where kod = p_rakip) then raise exception 'yok'; end if;
  perform oyun.dusur(p_kod);
  perform pg_advisory_xact_lock(least(p_kod, p_rakip), greatest(p_kod, p_rakip));
  select * into m from oyun.mac x where ((x.a = p_kod and x.b = p_rakip) or (x.a = p_rakip and x.b = p_kod))
    and x.sonuc is null and not x.kapali and x.degisme > now() - interval '7 days' order by x.id desc limit 1;
  if found then i := m.id; if m.b = p_kod and not m.kabul then update oyun.mac set kabul = true, degisme = now() where id = i; end if;
  else
    if (select count(*) from oyun.mac where a = p_kod and olusma > now() - interval '1 hour') > 60 then raise exception 'yogun'; end if;
    insert into oyun.mac(a, b, no) values (p_kod, p_rakip, 1000 + floor(random() * 999000)::int) returning id into i;
  end if;
  return oyun.gorunum(p_kod) || jsonb_build_object('id', i);
end $$;

create or replace function public.ss_kabul(p_kod int, p_gizli uuid, p_id bigint) returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  perform oyun.dogru(p_kod, p_gizli);
  update oyun.mac set kabul = true, degisme = now() where id = p_id and b = p_kod and not kapali;
  return oyun.gorunum(p_kod);
end $$;

create or replace function public.ss_kapat(p_kod int, p_gizli uuid, p_id bigint) returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  perform oyun.dogru(p_kod, p_gizli);
  update oyun.mac set kapali = true, degisme = now() where id = p_id and (a = p_kod or b = p_kod) and sonuc is null and not kabul;
  return oyun.gorunum(p_kod);
end $$;

-- i. tabağın sonucu (0'dan başlar). Tekrar gönderilen tabak yok sayılır
create or replace function public.ss_tabak(p_kod int, p_gizli uuid, p_id bigint, p_i int, p_q int) returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  perform oyun.dogru(p_kod, p_gizli);
  if p_i not between 0 and 4 or (p_q not between 100 and 3101 and p_q not between 0 and 79) then raise exception 'deger'; end if;
  perform oyun.dusur(p_kod);
  update oyun.mac set sa = sa || p_q::smallint, za = now(), zb = case when za is null and zb is not null then now() else zb end, degisme = now() where id = p_id and a = p_kod and cardinality(sa) = p_i and not kapali and sonuc is null;
  update oyun.mac set sb = sb || p_q::smallint, zb = now(), za = case when zb is null and za is not null then now() else za end, kabul = true, degisme = now() where id = p_id and b = p_kod and cardinality(sb) = p_i and not kapali and sonuc is null;
  update oyun.mac set sonuc = oyun.kazanan(sa, sb) where id = p_id and (a = p_kod or b = p_kod) and sonuc is null and cardinality(sa) = 5 and cardinality(sb) = 5;
  return oyun.gorunum(p_kod);
end $$;

-- Oyuncu maça girdi. Yalnız ilk girişte sayaç başlar; arkadaşı yarıda beklettiyse onun süresi de o an başlar
create or replace function public.ss_basla(p_kod int, p_gizli uuid, p_id bigint) returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  perform oyun.dogru(p_kod, p_gizli);
  perform oyun.dusur(p_kod);
  update oyun.mac set za = now(), zb = case when zb is not null then now() end where id = p_id and a = p_kod and za is null and not kapali and sonuc is null;
  update oyun.mac set zb = now(), za = case when za is not null then now() end where id = p_id and b = p_kod and zb is null and not kapali and sonuc is null;
  return oyun.gorunum(p_kod);
end $$;

create or replace function public.ss_gordum(p_kod int, p_gizli uuid, p_id bigint) returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  perform oyun.dogru(p_kod, p_gizli);
  update oyun.mac set ga = ga or a = p_kod, gb = gb or b = p_kod where id = p_id and (a = p_kod or b = p_kod) and sonuc is not null;
  return oyun.gorunum(p_kod);
end $$;

revoke all on all tables in schema oyun from public, anon, authenticated;
revoke all on all functions in schema oyun from public, anon, authenticated;
do $$ declare f text; begin
  foreach f in array array['ss_kayit(text)','ss_kisalt(int,uuid)','ss_ad(int,uuid,text)','ss_sor(int,uuid,text)','ss_cagir(int,uuid,int)','ss_kabul(int,uuid,bigint)','ss_kapat(int,uuid,bigint)','ss_tabak(int,uuid,bigint,int,int)','ss_gordum(int,uuid,bigint)','ss_basla(int,uuid,bigint)'] loop
    execute 'revoke all on function public.' || f || ' from public'; execute 'grant execute on function public.' || f || ' to anon, authenticated';
  end loop; end $$;
