import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';
import { SETUP_SQL, INVOICE_SQL, COMPANY_SQL, IMPORT_SQL } from './schema-sql';
import { INVOICE_ENTRY_SQL } from './invoice-entry-sql';
import { MASTERS_SQL } from './masters-sql';
import { FINANCIAL_TRANSACTIONS_SQL } from './financial-transactions-sql';
import { OFFLINE_SALES_SQL } from './offline-sales-sql';
import { FINANCIAL_IMPORT_SQL } from "./financial-import-sql";
import { spreadsheetRecord } from "./data-transfer";
import { returnAllocation, returnLineTotals, savedItemPresentation } from "./invoice-calculations";
import { gstReport } from "./financial-reports";
import { totals, postInvoice, fetchOutstanding, fetchBalances, type Header, type Line } from './books';
import type { SupabaseClient } from '@supabase/supabase-js';
const user='10000000-0000-0000-0000-000000000001';
const company='20000000-0000-0000-0000-000000000001';
const product='30000000-0000-0000-0000-000000000001';
const customer='40000000-0000-0000-0000-000000000001';
const supplier='40000000-0000-0000-0000-000000000002';
const header:Header={bill_no:'AUDIT',bill_date:'2026-10-10',party_name:'Customer',contact:'',payment_mode:'cash',tax_type:'gst',bill_type:'B2CS',salesman:'',ref_no:'',bill_discount:0,other_exp:0,freight:0,cash_disc:0,remarks:'',shipping_address:'',billing_address:''};
const line:Line={product_id:product,item_name:'Audit product',barcode:'AUDIT',sku:'AUDIT',unit:'pcs',quantity:2,free_qty:0,rate:100,discount:0,gst_rate:18,profit_pct:0};
async function database(){
 const db=new PGlite();
 await db.exec(`create role anon; create role authenticated; create role service_role;
 create schema auth; create table auth.users(id uuid primary key);
 create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('test.user',true),'')::uuid $$;
 grant usage on schema auth to authenticated; grant execute on function auth.uid() to authenticated;
 insert into auth.users values('${user}'); select set_config('test.user','${user}',false);`);
 await db.exec(SETUP_SQL+INVOICE_SQL+COMPANY_SQL+IMPORT_SQL+INVOICE_ENTRY_SQL+MASTERS_SQL+FINANCIAL_TRANSACTIONS_SQL+FINANCIAL_IMPORT_SQL+OFFLINE_SALES_SQL);
 await db.exec(`insert into companies(id,owner_id,name) values('${company}','${user}','Audit company');
 insert into user_settings(user_id,active_company_id) values('${user}','${company}');
 insert into products(id,name,unit,sku,barcode,quantity,cost_price,unit_price,gst_rate) values('${product}','Audit product','pcs','AUDIT','AUDIT',100,100,100,18);
 insert into customers(id,name,party_type) values('${customer}','Customer','customer'),('${supplier}','Supplier','supplier');
 set role authenticated;`);
 return db;
}
async function rpc(db:PGlite,name:string,args:unknown[]){
 const q=await db.query<{result:any}>(`select ${name}(${args.map((_,i)=>'$'+(i+1)).join(',')}) as result`,args.map(a=>a !== null && typeof a==='object'?JSON.stringify(a):a));
 return q.rows[0]?.result;
}
async function n(db:PGlite,sql:string){const q=await db.query<{v:string|number}>(sql);return Number(q.rows[0]?.v);}
async function snapshot(db:PGlite){return (await db.query(`select jsonb_build_object(${['products','customers','accounts','journal_entries','journal_lines','invoices','invoice_items','payments','sales_returns','sales_return_items','stock_movements','financial_requests'].map(t=>`'${t}',(select coalesce(jsonb_agg(x order by x::text),'[]') from (select to_jsonb(t) x from ${t} t) s)`).join(',')}) data`)).rows;}

describe('offline sales SQL reconciliation',()=>{
 it('allocates sequential official numbers from highest RT and preserves temporary reference on identical retry',async()=>{
  const db=await database();try{
   await rpc(db,'post_financial_invoice',['sale',{...header,bill_no:'RT1045'},[line],crypto.randomUUID(),null]);
   const h={...header,party_id:customer,bill_no:'OFF-A-1001',entry_details:{offline_temp_no:'OFF-A-1001'}};
   const key=crypto.randomUUID();
   const first=await rpc(db,'sync_offline_sale',[company,h,[line],key]);
   assert.equal(first.number,'RT1046');
   const after=await snapshot(db);
   assert.deepEqual(await rpc(db,'sync_offline_sale',[company,h,[line],key]),first);
   assert.deepEqual(await snapshot(db),after);
   assert.equal((await db.query<{ref:string}>("select entry_details->>'offline_temp_no' ref from invoices where id=$1",[first.id])).rows[0]?.ref,'OFF-A-1001');
   await assert.rejects(rpc(db,'sync_offline_sale',[company,{...h,remarks:'changed'},[line],key]),/different data/);
   assert.deepEqual(await snapshot(db),after);
   const next=await rpc(db,'sync_offline_sale',[company,{...h,entry_details:{offline_temp_no:'OFF-A-1002'}},[line],crypto.randomUUID()]);
   assert.equal(next.number,'RT1047');
  }finally{await db.close();}
 });
 it('rejects a different active company and stock conflicts without any partial posting',async()=>{
  const db=await database();try{
   const h={...header,party_id:customer,entry_details:{offline_temp_no:'OFF-A-1001'}};
   const before=await snapshot(db);
   await assert.rejects(rpc(db,'sync_offline_sale',['20000000-0000-0000-0000-000000000002',h,[line],crypto.randomUUID()]),/original company/);
   await assert.rejects(rpc(db,'sync_offline_sale',[company,h,[{...line,quantity:1000}],crypto.randomUUID()]),/Not enough stock/);
   assert.deepEqual(await snapshot(db),before);
   const posted=await rpc(db,'sync_offline_sale',[company,h,[line],crypto.randomUUID()]);
   assert.equal(posted.number,'RT1001');
  }finally{await db.close();}
 });
 it('refuses stale unit conversion before changing stock or invoice values',async()=>{
  const db=await database();try{
   const before=await snapshot(db);
   await assert.rejects(rpc(db,'sync_offline_sale',[company,{...header,party_id:customer,entry_details:{offline_temp_no:'OFF-A-1001'}},[{...line,unit_factor:2}],crypto.randomUUID()]),/unit conversion changed/);
   assert.deepEqual(await snapshot(db),before);
  }finally{await db.close();}
 });
});
