import { OFFLINE_SALES_SQL } from './offline-sales-sql';

/** Setup 23 preserves existing RLS and accounting transactions; no privileged write path. */
export const OFFLINE_WORKSPACE_SQL = OFFLINE_SALES_SQL
  .replaceAll('sync_offline_sale', 'sync_offline_purchase')
  .replaceAll("'offline-sale'", "'offline-purchase'")
  .replaceAll("'sale'", "'purchase'")
  .replaceAll('Add sale items', 'Add purchase items')
  .replaceAll('existing customer', 'existing supplier')
  .replaceAll('Offline sales', 'Offline purchases')
  .replaceAll("'^RT[0-9]+$'", () => "'^PI[0-9]+$'")
  .replaceAll("bill:='RT'", "bill:='PI'") + `
create or replace function public.sync_offline_master(_company_id uuid, _table text, _record_id uuid, _data jsonb, _old jsonb, _request_key uuid) returns jsonb
language plpgsql security invoker set search_path=public as $fn$
declare cid uuid; prior jsonb; current_row jsonb; saved jsonb; payload jsonb;
 fields text[]; columns_sql text; values_sql text; update_sql text; field text; p products%rowtype;
begin
 if auth.uid() is null then raise exception 'Sign in before synchronizing'; end if;
 select active_company_id into cid from user_settings where user_id=auth.uid() for share;
 if cid is null or cid is distinct from _company_id or current_company() is distinct from cid then raise exception 'Select the original company before synchronizing'; end if;
 if _table is null or _table not in ('products','customers','accounts','master_records') or _record_id is null then raise exception 'Invalid master target'; end if;
 payload:=jsonb_build_object('company',cid,'table',_table,'id',_record_id,'data',_data,'old',_old);
 prior:=financial_begin(_request_key,'offline-master',payload);
 if prior is not null then return prior; end if;
 if jsonb_typeof(_data) is distinct from 'object' or nullif(trim(_data->>'name'),'') is null then raise exception 'Name is required'; end if;
 if _table='products' then
  fields:=array['name','sku','barcode','unit','quantity','reorder_level','cost_price','unit_price','mrp','hsn','category','manufacturer','product_group','cgst_rate','sgst_rate','igst_rate','gst_rate','alt_unit','conv_factor','sale_tax_incl','purchase_tax_incl','remarks','store_location','deactivated'];
 elsif _table='customers' then
  fields:=array['name','code','company','phone','contact_no','email','address','gstin','area','notes','party_type','opening_balance'];
 elsif _table='accounts' then
  fields:=array['name','code','type','account_group','opening_balance'];
 else fields:=array['name','kind','code','active','details']; end if;
 if exists(select 1 from jsonb_object_keys(_data) k where not(k=any(fields))) then raise exception 'Unsupported master field'; end if;
 execute format('select to_jsonb(t) from %I t where id=$1 and company_id=$2 for update',_table) into current_row using _record_id,cid;
 if _old is null then
  if current_row is not null then raise exception 'Record already exists. Review before saving'; end if;
 else
  if current_row is null then raise exception 'Record is not accessible in this company'; end if;
  if (_old->>'id')::uuid is distinct from _record_id or (_old->>'company_id')::uuid is distinct from cid then raise exception 'Master identity changed'; end if;
  -- Stock can change through normal bills without overwriting a reviewed master edit.
  if not(current_row @> (_old - 'quantity' - 'created_at')) then raise exception 'Record changed online. Review this queued change before synchronizing'; end if;
 end if;
 if _table='products' then
  p:=jsonb_populate_record(null::products,_data);
  if nullif(trim(p.unit),'') is null or p.conv_factor is null or p.conv_factor<=0 or p.quantity is null or p.quantity<0
   or p.cost_price is null or p.unit_price is null or p.mrp is null or p.reorder_level is null or p.cgst_rate is null or p.sgst_rate is null or p.igst_rate is null
   or least(p.cost_price,p.unit_price,p.mrp,p.reorder_level,p.cgst_rate,p.sgst_rate,p.igst_rate)<0 or greatest(p.cgst_rate,p.sgst_rate,p.igst_rate)>100 then raise exception 'Invalid product details'; end if;
  if exists(select 1 from products where company_id=cid and id<>_record_id and
   ((nullif(trim(p.sku),'') is not null and lower(trim(sku))=lower(trim(p.sku))) or (nullif(trim(p.barcode),'') is not null and lower(trim(barcode))=lower(trim(p.barcode))))) then raise exception 'Item code or barcode already exists'; end if;
  if _old is not null then
   perform save_product_master(_record_id,_data,current_row);
   select to_jsonb(t) into saved from products t where id=_record_id and company_id=cid;
  end if;
 elsif _table='customers' then
  if coalesce(_data->>'party_type','') not in ('customer','supplier') or (_data->>'opening_balance')::numeric is null then raise exception 'Invalid party details'; end if;
  if exists(select 1 from customers where company_id=cid and id<>_record_id and party_type=_data->>'party_type' and lower(trim(name))=lower(trim(_data->>'name'))) then raise exception 'Party already exists'; end if;
 elsif _table='accounts' then
  if nullif(trim(_data->>'code'),'') is null or (_data->>'opening_balance')::numeric is null or coalesce(_data->>'type','') not in ('asset','liability','equity','income','expense') then raise exception 'Invalid ledger details'; end if;
  if exists(select 1 from accounts where company_id=cid and id<>_record_id and lower(trim(code))=lower(trim(_data->>'code'))) then raise exception 'Ledger code already exists'; end if;
 end if;
 if saved is null then
  columns_sql:=''; values_sql:=''; update_sql:='';
  foreach field in array fields loop
   if _data ? field and not(_table='products' and _old is not null and field='quantity') then
    columns_sql:=columns_sql||format('%I,',field); values_sql:=values_sql||format('r.%I,',field); update_sql:=update_sql||format('%I=r.%I,',field,field);
   end if;
  end loop;
  if _old is null then
   execute format('insert into %I(%sid,company_id) select %s$2,$3 from jsonb_populate_record(null::%I,$1) r returning to_jsonb(%I.*)',_table,columns_sql,values_sql,_table,_table) into saved using _data,_record_id,cid;
   if _table='products' and p.quantity>0 then insert into stock_movements(company_id,product_id,type,quantity,note) values(cid,_record_id,'in',p.quantity,'Opening stock (offline master)'); end if;
  else
   execute format('update %I t set %s from jsonb_populate_record(null::%I,$1) r where t.id=$2 and t.company_id=$3 returning to_jsonb(t.*)',_table,rtrim(update_sql,','),_table) into saved using _data,_record_id,cid;
  end if;
 end if;
 insert into financial_requests(company_id,request_key,operation,payload,result) values(cid,_request_key,'offline-master',payload,saved);
 return saved;
end $fn$;
revoke all on function public.sync_offline_master(uuid,text,uuid,jsonb,jsonb,uuid) from public,anon;
grant execute on function public.sync_offline_master(uuid,text,uuid,jsonb,jsonb,uuid) to authenticated;
notify pgrst,'reload schema';
`;
