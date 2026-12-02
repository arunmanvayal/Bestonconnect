/** External owner-applied backup update. Restores only NEW companies, never replaces live rows. */
export const BACKUP_SQL = `
-- Complete business snapshots. Table JSON is returned as TEXT to preserve PostgreSQL decimal precision.
create or replace function public.business_backup_export() returns jsonb
language plpgsql stable security definer set search_path=public,pg_temp as $fn$
declare uid uuid:=auth.uid(); cids uuid[]; t text; data jsonb:='{}'; shape jsonb:='{}'; rows_text text; cols jsonb;
begin
 if uid is null then raise exception 'Sign in first'; end if;
 select array_agg(id) into cids from companies where owner_id=uid;
 if cids is null then raise exception 'Create a company first'; end if;
 foreach t in array array['companies','master_records','customers','accounts','products','journal_entries','invoices','invoice_items','payments','sales_returns','sales_return_items','stock_movements','journal_lines','online_products','online_orders','online_order_items','financial_requests'] loop
  if t='companies' then
   select coalesce(jsonb_agg(to_jsonb(c) order by c.id),'[]')::text into rows_text from companies c where c.id=any(cids);
  elsif t='online_order_items' then
   select coalesce(jsonb_agg(to_jsonb(i) order by i.id),'[]')::text into rows_text from online_order_items i join online_orders o on o.id=i.order_id where o.company_id=any(cids);
  else
   execute format('select coalesce(jsonb_agg(to_jsonb(r) order by to_jsonb(r)::text),''[]'')::text from public.%I r where company_id=any($1)',t) into rows_text using cids;
  end if;
  select jsonb_agg(a.attname order by a.attnum) into cols from pg_attribute a where a.attrelid=format('public.%I',t)::regclass and a.attnum>0 and not a.attisdropped;
  data:=data||jsonb_build_object(t,rows_text); shape:=shape||jsonb_build_object(t,cols);
 end loop;
 return jsonb_build_object('format','beston-business-backup','version',1,'created_at',now(),'owner_id',uid,'tables',data,'columns',shape);
end $fn$;
revoke all on function public.business_backup_export() from public,anon;
grant execute on function public.business_backup_export() to authenticated;

-- A private retry receipt protects uncertain recovery retries; no browser writes permitted.
create table if not exists public.backup_recoveries (
 owner_id uuid not null references auth.users(id), request_key uuid not null,
 payload_hash text not null, company_id uuid not null references companies(id),
 created_at timestamptz not null default now(), primary key(owner_id,request_key)
);
grant select on public.backup_recoveries to authenticated;
grant all on public.backup_recoveries to service_role;
revoke all on public.backup_recoveries from anon;
alter table public.backup_recoveries enable row level security;
drop policy if exists "own recovery receipts" on public.backup_recoveries;
create policy "own recovery receipts" on public.backup_recoveries for select to authenticated using(owner_id=auth.uid());

-- Privilege is needed ONLY to clone read-only online-order tables. All writes are to a fresh company.
-- It never changes current_company, deletes live records, disables guards, or replays stock postings.
create or replace function public.business_backup_recover(_backup jsonb,_source uuid,_name text,_request_key uuid) returns uuid
language plpgsql security definer set search_path=public,pg_temp as $fn$
declare uid uuid:=auth.uid(); cid uuid:=gen_random_uuid(); old_company jsonb; prior backup_recoveries%rowtype;
 fingerprint text:=md5(_backup::text||_source::text||coalesce(_name,'')); t text; row_data jsonb; rows_data jsonb; shape jsonb;
 keys text[]; f record; val text; mapped uuid; cols text; wanted text[]:=array['companies','master_records','customers','accounts','products','journal_entries','invoices','invoice_items','payments','sales_returns','sales_return_items','stock_movements','journal_lines','online_products','online_orders','online_order_items','financial_requests'];
begin
 if uid is null or _backup->>'owner_id' is distinct from uid::text then raise exception 'Use the original owner login to recover this backup'; end if;
 if _request_key is null or _source is null or length(trim(coalesce(_name,''))) not between 1 and 150 then raise exception 'Enter a recovery company name'; end if;
 if _backup->>'format' is distinct from 'beston-business-backup' or _backup->>'version' is distinct from '1' then raise exception 'Unsupported backup format'; end if;
 perform pg_advisory_xact_lock(hashtext(uid::text||_request_key::text));
 select * into prior from backup_recoveries where owner_id=uid and request_key=_request_key;
 if found then
  if prior.payload_hash<>fingerprint then raise exception 'Recovery identifier belongs to different data'; end if;
  return prior.company_id;
 end if;
 if (select count(*) from jsonb_object_keys(_backup->'tables'))<>cardinality(wanted) then raise exception 'Incomplete backup tables'; end if;
 foreach t in array wanted loop
  if jsonb_typeof(_backup->'tables'->t) is distinct from 'string' or jsonb_typeof((_backup->'tables'->>t)::jsonb) is distinct from 'array' then raise exception 'Missing backup table %',t; end if;
  select jsonb_agg(a.attname order by a.attnum) into shape from pg_attribute a where a.attrelid=format('public.%I',t)::regclass and a.attnum>0 and not a.attisdropped;
  if shape is distinct from _backup->'columns'->t then raise exception 'Schema differs for %. Install matching Setup updates before recovery',t; end if;
 end loop;
 select value into old_company from jsonb_array_elements((_backup->'tables'->>'companies')::jsonb) where value->>'id'=_source::text and value->>'owner_id'=uid::text;
 if old_company is null then raise exception 'Company not found in this owner backup'; end if;
 -- Temporary maps are transaction-local, not public recovery staging tables.
 -- Recreate rather than trust caller-created temp tables inside a privileged function.
 drop table if exists pg_temp.backup_row_map,pg_temp.backup_rows;
 create temporary table backup_row_map (tab text, old_id uuid,new_id uuid,primary key(tab,old_id)) on commit drop;
 create temporary table backup_rows (tab text,body jsonb) on commit drop;
 insert into pg_temp.backup_row_map values('companies',_source,cid);
 foreach t in array wanted loop
  if t='companies' then continue; end if;
  rows_data:=(_backup->'tables'->>t)::jsonb;
  for row_data in select value from jsonb_array_elements(rows_data) loop
   if t='online_order_items' then
    if not exists(select 1 from jsonb_array_elements((_backup->'tables'->>'online_orders')::jsonb) o where o.value->>'id'=row_data->>'order_id' and o.value->>'company_id'=_source::text) then continue; end if;
   elsif row_data->>'company_id' is distinct from _source::text then continue;
   end if;
   insert into pg_temp.backup_rows values(t,row_data);
   if t not in ('online_products','financial_requests') then
    if nullif(row_data->>'id','') is null then raise exception 'Missing record ID in %',t; end if;
    insert into pg_temp.backup_row_map values(t,(row_data->>'id')::uuid,gen_random_uuid());
   end if;
  end loop;
 end loop;
 -- Preserve embedded invoice snapshots, amounts and live quantity; only relational IDs are remapped.
 old_company:=old_company||jsonb_build_object('id',cid,'owner_id',uid,'name',trim(_name),'created_at',now());
 select string_agg(format('%I',a.attname),',' order by a.attnum) into cols from pg_attribute a where a.attrelid='public.companies'::regclass and a.attnum>0 and not a.attisdropped;
 execute format('insert into public.companies(%s) select %s from jsonb_populate_record(null::public.companies,$1)',cols,cols) using old_company;
 foreach t in array wanted loop
  if t='companies' then continue; end if;
  select string_agg(format('%I',a.attname),',' order by a.attnum),array_agg(a.attname::text order by a.attnum) into cols,keys from pg_attribute a where a.attrelid=format('public.%I',t)::regclass and a.attnum>0 and not a.attisdropped;
  for row_data in select body from pg_temp.backup_rows where tab=t loop
   if (select count(*) from jsonb_object_keys(row_data))<>cardinality(keys) or exists(select 1 from jsonb_object_keys(row_data) k where not(k=any(keys))) then raise exception 'Invalid row fields in %',t; end if;
   if row_data ? 'id' then
    select new_id into mapped from pg_temp.backup_row_map where tab=t and old_id=(row_data->>'id')::uuid;
    row_data:=row_data||jsonb_build_object('id',mapped);
   end if;
   -- Validate and remap every actual public-schema foreign key; dangling/cross-company links abort.
   for f in select a.attname::text col,cl.relname::text target from pg_constraint con join pg_attribute a on a.attrelid=con.conrelid and a.attnum=con.conkey[1] join pg_class cl on cl.oid=con.confrelid join pg_namespace ns on ns.oid=cl.relnamespace where con.contype='f' and con.conrelid=format('public.%I',t)::regclass and ns.nspname='public' loop
    val:=row_data->>f.col;
    if val is not null then
     select new_id into mapped from pg_temp.backup_row_map where tab=f.target and old_id=val::uuid;
     if mapped is null then raise exception 'Broken or cross-company link in %.%',t,f.col; end if;
     row_data:=row_data||jsonb_build_object(f.col,mapped);
    end if;
   end loop;
   if t='online_products' then row_data:=row_data||jsonb_build_object('enabled',false); end if;
   if t='online_orders' then row_data:=row_data||jsonb_build_object('order_no','REC-'||replace(cid::text,'-','')||'-'||(row_data->>'order_no'),'request_key',gen_random_uuid()); end if;
   if t='financial_requests' then row_data:=row_data||jsonb_build_object('request_key',gen_random_uuid()); end if;
   execute format('insert into public.%I(%s) select %s from jsonb_populate_record(null::public.%I,$1)',t,cols,cols,t) using row_data;
  end loop;
 end loop;
 if exists(select 1 from journal_lines where company_id=cid group by entry_id having sum(coalesce(debit,0))<>sum(coalesce(credit,0))) then raise exception 'Backup contains an unbalanced journal'; end if;
 insert into backup_recoveries(owner_id,request_key,payload_hash,company_id) values(uid,_request_key,fingerprint,cid);
 return cid;
end $fn$;
revoke all on function public.business_backup_recover(jsonb,uuid,text,uuid) from public,anon;
grant execute on function public.business_backup_recover(jsonb,uuid,text,uuid) to authenticated;

-- Owner-wide read is necessary for an ALL-companies archive; writes stay company/recovery scoped.
drop policy if exists "backup owner photo read" on storage.objects;
create policy "backup owner photo read" on storage.objects for select to authenticated using (
 bucket_id='online-products' and exists(select 1 from companies c where c.id::text=(storage.foldername(storage.objects.name))[1] and c.owner_id=auth.uid())
);
drop policy if exists "recovery photo insert" on storage.objects;
create policy "recovery photo insert" on storage.objects for insert to authenticated with check (
 bucket_id='online-products' and exists(select 1 from backup_recoveries b where b.company_id::text=(storage.foldername(storage.objects.name))[1] and b.request_key::text=(storage.foldername(storage.objects.name))[2] and b.owner_id=auth.uid())
);
create or replace function public.business_backup_recover_photos(_company uuid,_request_key uuid,_images jsonb) returns void
language plpgsql security definer set search_path=public,pg_temp as $fn$
declare i jsonb;
begin
 if auth.uid() is null or not exists(select 1 from backup_recoveries where owner_id=auth.uid() and company_id=_company and request_key=_request_key) then raise exception 'Recovery not owned by this login'; end if;
 if jsonb_typeof(_images) is distinct from 'array' then raise exception 'Invalid photos'; end if;
 for i in select value from jsonb_array_elements(_images) loop
  if left(i->>'new_path',length(_company::text||'/'||_request_key::text||'/')) is distinct from _company::text||'/'||_request_key::text||'/' or position('/storage/v1/object/public/online-products/'||(i->>'new_path') in (i->>'url'))=0 then raise exception 'Invalid recovery photo path'; end if;
  if not exists(select 1 from storage.objects where bucket_id='online-products' and name=i->>'new_path') then raise exception 'Upload the photo first'; end if;
  update online_products set image_url=i->>'url' where company_id=_company and image_url like '%/storage/v1/object/public/online-products/'||(i->>'old_path');
 end loop;
end $fn$;
revoke all on function public.business_backup_recover_photos(uuid,uuid,jsonb) from public,anon;
grant execute on function public.business_backup_recover_photos(uuid,uuid,jsonb) to authenticated;
notify pgrst,'reload schema';
`;