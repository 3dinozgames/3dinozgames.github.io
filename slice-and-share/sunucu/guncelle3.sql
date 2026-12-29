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
  insert into oyun.oyuncu(kod, gizli, h, olusma, son, eski) values (k, o.gizli, o.h, o.olusma, now(), o.kod);
  update oyun.mac set a = k where a = o.kod;
  update oyun.mac set b = k where b = o.kod;
  delete from oyun.oyuncu where kod = o.kod;
  return jsonb_build_object('kod', k);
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

revoke all on function oyun.yeni_kod() from public, anon, authenticated;
revoke all on function public.ss_kisalt(int,uuid) from public;
grant execute on function public.ss_kisalt(int,uuid) to anon, authenticated;
