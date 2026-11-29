/** Setup 19: one company-scoped transaction for stock counts, archiving and duplicate merges. */
export const STOCK_BULK_SQL = `
create or replace function public.stock_bulk_maintenance(_action text, _rows jsonb, _reason text, _request_key uuid) returns integer
language plpgsql security invoker set search_path = public as $fn$
declare cid uuid := current_company(); payload jsonb := jsonb_build_object('action',_action,'rows',_rows,'reason',_reason); prior jsonb;
  r jsonb; p products%rowtype; k products%rowtype; ids uuid[]; n integer := 0; diff numeric; note text := coalesce(nullif(trim(_reason),''),'Stock count');
begin
  if _action not in ('count','archive','restore','merge') or jsonb_typeof(_rows) <> 'array' or jsonb_array_length(_rows) = 0 then raise exception 'Invalid stock action'; end if;
  prior := financial_begin(_request_key, 'stock_bulk', payload); if prior is not null then return (prior->>'count')::integer; end if;
  if _action = 'merge' then
    if jsonb_array_length(_rows) <> 1 then raise exception 'Merge one duplicate pair at a time'; end if;
    r := _rows->0;
    if (r->>'keep_id') = (r->>'remove_id') then raise exception 'Choose two different products'; end if;
    perform 1 from products where company_id = cid and id in ((r->>'keep_id')::uuid,(r->>'remove_id')::uuid) order by id for update;
    select * into k from products where id = (r->>'keep_id')::uuid and company_id = cid;
    if not found then raise exception 'Product not found'; end if;
    select * into p from products where id = (r->>'remove_id')::uuid and company_id = cid;
    if not found then raise exception 'Product not found'; end if;
    if k.quantity is distinct from (r->>'expected_keep')::numeric or p.quantity is distinct from (r->>'expected_remove')::numeric then raise exception 'Stock changed. Refresh and review again'; end if;
    if p.quantity < 0 then raise exception 'Fix the negative stock of the duplicate before merging'; end if;
    if p.quantity > 0 then
      insert into stock_movements(company_id,product_id,type,quantity,note) values(cid,p.id,'out',p.quantity,'Merged into ' || k.name), (cid,k.id,'in',p.quantity,'Merged from ' || p.name);
      update products set quantity = quantity + p.quantity where id = k.id;
    end if;
    update products set quantity = 0, deactivated = true where id = p.id;
    n := 1;
  else
    select array_agg((value->>'id')::uuid) into ids from jsonb_array_elements(_rows);
    if cardinality(ids) <> (select count(distinct x) from unnest(ids) x) then raise exception 'Duplicate product selection'; end if;
    perform 1 from products where company_id = cid and id = any(ids) order by id for update;
    if (select count(*) from products where company_id = cid and id = any(ids)) <> cardinality(ids) then raise exception 'Some products are no longer accessible'; end if;
    for r in select value from jsonb_array_elements(_rows) loop
      select * into p from products where id = (r->>'id')::uuid and company_id = cid;
      if _action <> 'restore' and p.quantity is distinct from (r->>'expected_quantity')::numeric then raise exception 'Stock changed. Refresh and review again'; end if;
      if _action = 'count' then
        if (r->>'quantity')::numeric is null or (r->>'quantity')::numeric < 0 then raise exception 'Counted stock cannot be negative'; end if;
        diff := (r->>'quantity')::numeric - p.quantity;
        if diff <> 0 then
          insert into stock_movements(company_id,product_id,type,quantity,note) values(cid,p.id,case when diff > 0 then 'in' else 'out' end,abs(diff),note);
          update products set quantity = (r->>'quantity')::numeric where id = p.id;
          n := n + 1;
        end if;
      elsif _action = 'archive' then
        if p.quantity <> 0 then raise exception 'Only zero-stock products can be archived'; end if;
        update products set deactivated = true where id = p.id; n := n + 1;
      else
        update products set deactivated = false where id = p.id; n := n + 1;
      end if;
    end loop;
  end if;
  insert into financial_requests(company_id,request_key,operation,payload,result) values(cid,_request_key,'stock_bulk',payload,jsonb_build_object('count',n));
  return n;
end $fn$;
revoke all on function public.stock_bulk_maintenance(text,jsonb,text,uuid) from public, anon;
grant execute on function public.stock_bulk_maintenance(text,jsonb,text,uuid) to authenticated;
notify pgrst, 'reload schema';
`;
