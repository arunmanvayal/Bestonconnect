/** Setup 22: immutable offline requests and official numbers in the existing company transaction. */
export const OFFLINE_SALES_SQL = `
create or replace function public.sync_offline_sale(_company_id uuid, _header jsonb, _lines jsonb, _request_key uuid) returns jsonb
language plpgsql security invoker set search_path=public as $fn$
declare cid uuid; prior jsonb; payload jsonb:=jsonb_build_object('company',_company_id,'header',_header,'lines',_lines);
 n numeric; bill text; iid uuid; result jsonb;
begin
 if auth.uid() is null then raise exception 'Sign in before synchronizing'; end if;
 -- Pin the active-company setting for this transaction; switching in another tab must wait.
 select active_company_id into cid from user_settings where user_id=auth.uid() for share;
 if cid is null or cid is distinct from _company_id or current_company() is distinct from cid then
  raise exception 'Select the original company before synchronizing this receipt';
 end if;
 prior:=financial_begin(_request_key,'offline-sale',payload);
 if prior is not null then return prior; end if;
 if nullif(trim(_header->'entry_details'->>'offline_temp_no'),'') is null then raise exception 'Missing offline receipt number'; end if;
 if jsonb_typeof(_lines) is distinct from 'array' or jsonb_array_length(_lines)=0 then raise exception 'Add sale items'; end if;
 if exists(select 1 from jsonb_array_elements(_lines) l where nullif(l->>'product_id','') is null) then raise exception 'Offline sales require existing products'; end if;
 if nullif(_header->>'party_name','') is not null and nullif(_header->>'party_id','') is null then raise exception 'Select an existing customer before synchronizing'; end if;
 if exists(select 1 from jsonb_array_elements(_lines) l join products p on p.id=(l->>'product_id')::uuid and p.company_id=cid
   where (l->>'unit'=p.unit and coalesce((l->>'unit_factor')::numeric,1)<>1)
   or (l->>'unit'=p.alt_unit and coalesce((l->>'unit_factor')::numeric,1)<>p.conv_factor)) then
   raise exception 'Product unit conversion changed. Review this offline receipt before syncing';
 end if;
 -- financial_begin holds the same company lock as every normal financial save.
 select greatest(1000,coalesce(max(substring(trim(bill_no) from 3)::numeric),1000))+1 into n
 from invoices where company_id=cid and kind='sale' and trim(bill_no) ~* '^RT[0-9]+$';
 bill:='RT'||n::text;
 iid:=post_financial_invoice('sale',jsonb_set(_header,'{bill_no}',to_jsonb(bill)),_lines,md5('offline-post:'||_request_key::text)::uuid,null);
 result:=jsonb_build_object('id',iid,'number',bill);
 insert into financial_requests(company_id,request_key,operation,payload,result) values(cid,_request_key,'offline-sale',payload,result);
 return result;
end $fn$;
revoke all on function public.sync_offline_sale(uuid,jsonb,jsonb,uuid) from public,anon;
grant execute on function public.sync_offline_sale(uuid,jsonb,jsonb,uuid) to authenticated;
notify pgrst,'reload schema';
`;