import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';
import { SETUP_SQL, INVOICE_SQL, COMPANY_SQL, IMPORT_SQL } from './schema-sql';
import { INVOICE_ENTRY_SQL } from './invoice-entry-sql';
import { MASTERS_SQL } from './masters-sql';
import { FINANCIAL_TRANSACTIONS_SQL } from './financial-transactions-sql';
import { STOCK_BULK_SQL } from './stock-bulk-sql';
import { countChanges, duplicateGroups } from './stock-maintenance';
const user='10000000-0000-0000-0000-000000000001', company='20000000-0000-0000-0000-000000000001';
const A='30000000-0000-0000-0000-00000000000a', B='30000000-0000-0000-0000-00000000000b';
async function db(){
 const d=new PGlite();
 await d.exec(`create role anon; create role authenticated; create role service_role; create schema auth; create table auth.users(id uuid primary key);
 create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('test.user',true),'')::uuid $$;
 grant usage on schema auth to authenticated; grant execute on function auth.uid() to authenticated;
 insert into auth.users values('${user}'); select set_config('test.user','${user}',false);`);
 await d.exec(SETUP_SQL+INVOICE_SQL+COMPANY_SQL+IMPORT_SQL+INVOICE_ENTRY_SQL+MASTERS_SQL+FINANCIAL_TRANSACTIONS_SQL+STOCK_BULK_SQL);
 await d.exec(`insert into companies(id,owner_id,name) values('${company}','${user}','C'); insert into user_settings(user_id,active_company_id) values('${user}','${company}');
 insert into products(id,name,unit,quantity) values('${A}','Tap','pcs',10),('${B}','TAP','pcs',4); set role authenticated;`);
 return d;
}
const run=(d:PGlite,a:string,rows:unknown[])=>d.query(`select stock_bulk_maintenance($1,$2,'Count',$3) n`,[a,JSON.stringify(rows),crypto.randomUUID()]);
const prod=async(d:PGlite,id:string)=>(await d.query<any>(`select quantity::float q, deactivated from products where id=$1`,[id])).rows[0];
describe('stock count, archive and merge',()=>{
 it('saves increased and reduced counts together with movements',async()=>{const d=await db();try{
  await run(d,'count',[{id:A,expected_quantity:10,quantity:12},{id:B,expected_quantity:4,quantity:1}]);
  assert.equal((await prod(d,A)).q,12);assert.equal((await prod(d,B)).q,1);
  assert.equal(Number((await d.query<any>(`select count(*) c from stock_movements`)).rows[0].c),2);}finally{await d.close();}});
 it('changes nothing when live stock moved since review',async()=>{const d=await db();try{
  await assert.rejects(run(d,'count',[{id:A,expected_quantity:10,quantity:12},{id:B,expected_quantity:5,quantity:1}]),/Stock changed/);
  assert.equal((await prod(d,A)).q,10);}finally{await d.close();}});
 it('archives only zero stock, and restore brings it back',async()=>{const d=await db();try{
  await assert.rejects(run(d,'archive',[{id:A,expected_quantity:10}]),/zero-stock/);
  await run(d,'count',[{id:B,expected_quantity:4,quantity:0}]);await run(d,'archive',[{id:B,expected_quantity:0}]);
  assert.equal((await prod(d,B)).deactivated,true);await run(d,'restore',[{id:B}]);assert.equal((await prod(d,B)).deactivated,false);}finally{await d.close();}});
 it('merging moves duplicate stock to the kept product and archives the duplicate',async()=>{const d=await db();try{
  await run(d,'merge',[{keep_id:A,remove_id:B,expected_keep:10,expected_remove:4}]);
  assert.equal((await prod(d,A)).q,14);const b=await prod(d,B);assert.equal(b.q,0);assert.equal(b.deactivated,true);}finally{await d.close();}});
});
describe('stock audit helpers',()=>{
 it('reports only changed, valid counts',()=>assert.deepEqual(countChanges([{id:'a',name:'A',quantity:5},{id:'b',name:'B',quantity:2},{id:'c',name:'C',quantity:1}],{a:'7',b:'2',c:''}).map(r=>[r.id,r.diff]),[['a',2]]));
 it('groups same-name products case-insensitively',()=>assert.deepEqual(duplicateGroups([{id:'a',name:'Tap',quantity:1},{id:'b',name:' tap ',quantity:0},{id:'c',name:'Wire',quantity:0}]).map(g=>g.items.map(i=>i.id)),[['a','b']]));
});
