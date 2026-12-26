import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';
import { SETUP_SQL, INVOICE_SQL, COMPANY_SQL, IMPORT_SQL } from './schema-sql';
import { INVOICE_ENTRY_SQL } from './invoice-entry-sql';
import { MASTERS_SQL } from './masters-sql';
import { FINANCIAL_TRANSACTIONS_SQL } from './financial-transactions-sql';
import { OFFLINE_WORKSPACE_SQL } from './offline-workspace-sql';
import { productPayload, productForm } from './masters';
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
 await db.exec(SETUP_SQL+INVOICE_SQL+COMPANY_SQL+IMPORT_SQL+INVOICE_ENTRY_SQL+MASTERS_SQL+FINANCIAL_TRANSACTIONS_SQL+FINANCIAL_IMPORT_SQL+OFFLINE_SALES_SQL+OFFLINE_WORKSPACE_SQL);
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

describe('offline Phase 2 transactions',()=>{
 it('posts purchases to highest PI series once, retaining supplier reference and reconciling stock/ledger',async()=>{
  const db=await database();try{
   const h={...header,party_id:supplier,party_name:'Supplier',bill_no:'OFF-P-A-1001',ref_no:'SUP-992',entry_details:{offline_temp_no:'OFF-P-A-1001'}};
   await rpc(db,'post_financial_invoice',['purchase',{...h,bill_no:'PI1090'},[line],crypto.randomUUID(),null]);
   const key=crypto.randomUUID();const result=await rpc(db,'sync_offline_purchase',[company,h,[line],key]);assert.equal(result.number,'PI1091');
   const after=await snapshot(db);assert.deepEqual(await rpc(db,'sync_offline_purchase',[company,h,[line],key]),result);assert.deepEqual(await snapshot(db),after);
   assert.equal(await n(db,`select quantity v from products where id='${product}'`),104);
   assert.equal(await n(db,'select sum(debit-credit) v from journal_lines'),0);
   assert.equal((await db.query<{ref:string}>('select ref_no ref from invoices where id=$1',[result.id])).rows[0]?.ref,'SUP-992');
   await assert.rejects(rpc(db,'sync_offline_purchase',[company,{...h,remarks:'changed'},[line],key]),/different data/);
  }finally{await db.close();}
 });
 it('creates stable product/supplier IDs before a dependent purchase and does not duplicate retries',async()=>{
  const db=await database();try{
   const pid=crypto.randomUUID(),sid=crypto.randomUUID();
   const data=productPayload({...productForm(),name:'Offline cable',sku:'NEW-CABLE',barcode:'NEW-CABLE',quantity:'3',cost_price:'15.00321035'});
   const key=crypto.randomUUID();const result=await rpc(db,'sync_offline_master',[company,'products',pid,data,null,key]);assert.equal(result.id,pid);assert.equal(result.company_id,company);
   const after=await snapshot(db);assert.deepEqual(await rpc(db,'sync_offline_master',[company,'products',pid,data,null,key]),result);assert.deepEqual(await snapshot(db),after);
   await rpc(db,'sync_offline_master',[company,'customers',sid,{name:'Offline supplier',party_type:'supplier',opening_balance:0},null,crypto.randomUUID()]);
   const purchase=await rpc(db,'sync_offline_purchase',[company,{...header,party_id:sid,party_name:'Offline supplier',entry_details:{offline_temp_no:'OFF-P-1'}},[{...line,product_id:pid,item_name:'Offline cable'}],crypto.randomUUID()]);assert.equal(purchase.number,'PI1001');
   assert.equal(await n(db,`select quantity v from products where id='${pid}'`),5);
   assert.equal(await n(db,`select count(*) v from stock_movements where product_id='${pid}'`),2);
  }finally{await db.close();}
 });
 it('rejects stale edits, foreign company, duplicate codes and unsupported fields with rollback',async()=>{
  const db=await database();try{
   const old=(await db.query<{record:Record<string,any>}>('select to_jsonb(p) record from products p where id=$1',[product])).rows[0]!.record;
   const data=productPayload({...productForm(old),name:'Reviewed product'});
   await db.exec(`update products set name='Changed elsewhere' where id='${product}'`);
   const before=await snapshot(db);
   await assert.rejects(rpc(db,'sync_offline_master',[company,'products',product,data,old,crypto.randomUUID()]),/changed online/);
   await assert.rejects(rpc(db,'sync_offline_master',['20000000-0000-0000-0000-000000000002','products',crypto.randomUUID(),data,null,crypto.randomUUID()]),/original company/);
   await assert.rejects(rpc(db,'sync_offline_master',[company,'products',crypto.randomUUID(),{...data,company_id:company},null,crypto.randomUUID()]),/Unsupported/);
   await assert.rejects(rpc(db,'sync_offline_master',[company,'products',crypto.randomUUID(),data,null,crypto.randomUUID()]),/already exists/);
   assert.deepEqual(await snapshot(db),before);
  }finally{await db.close();}
 });
 it('applies reviewed reference/ledger/party edits and propagates names while retaining live stock',async()=>{
  const db=await database();try{
   const id=crypto.randomUUID();const key=crypto.randomUUID();
   const ref=await rpc(db,'sync_offline_master',[company,'master_records',id,{kind:'category',name:'Cables',code:'C',active:true,details:{}},null,key]);
   await db.exec(`update products set category='Cables' where id='${product}'`);
   await rpc(db,'sync_offline_master',[company,'master_records',id,{kind:'category',name:'Electrical cables',code:'C',active:true,details:{}},ref,crypto.randomUUID()]);
   assert.equal((await db.query<{v:string}>(`select category v from products where id='${product}'`)).rows[0]?.v,'Electrical cables');
   const aid=crypto.randomUUID();const a=await rpc(db,'sync_offline_master',[company,'accounts',aid,{name:'General expense',code:'EXP1',type:'expense',account_group:'Expenses',opening_balance:0},null,crypto.randomUUID()]);
   await rpc(db,'sync_offline_master',[company,'accounts',aid,{name:'Counter expense',code:'EXP1',type:'expense',account_group:'Expenses',opening_balance:0},a,crypto.randomUUID()]);
   const old=(await db.query<{record:Record<string,any>}>('select to_jsonb(p) record from products p where id=$1',[product])).rows[0]!.record;
   await db.exec(`update products set quantity=120 where id='${product}'`);
   await rpc(db,'sync_offline_master',[company,'products',product,productPayload({...productForm(old),unit_price:'25'}),old,crypto.randomUUID()]);
   assert.equal(await n(db,`select quantity v from products where id='${product}'`),120);
   const party=(await db.query<{record:Record<string,any>}>('select to_jsonb(p) record from customers p where id=$1',[supplier])).rows[0]!.record;
   await rpc(db,'sync_offline_master',[company,'customers',supplier,{name:'Supplier renamed',party_type:'supplier',opening_balance:0},party,crypto.randomUUID()]);
  }finally{await db.close();}
 });
});
