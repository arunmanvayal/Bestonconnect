import { before, after, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';
import { SETUP_SQL, INVOICE_SQL, COMPANY_SQL, IMPORT_SQL } from './schema-sql';
import { INVOICE_ENTRY_SQL } from './invoice-entry-sql';
import { MASTERS_SQL } from './masters-sql';
import { FINANCIAL_TRANSACTIONS_SQL } from './financial-transactions-sql';
import { ONLINE_SHOP_SQL } from './online-shop-sql';
import { PAYMENT_QR_SQL } from './payment-qr-sql';
import { BACKUP_SQL } from './backup-sql';
import type { BusinessSnapshot } from './business-backup';
const user='10000000-0000-0000-0000-000000000001', other='10000000-0000-0000-0000-000000000002';
const company='20000000-0000-0000-0000-000000000001', second='20000000-0000-0000-0000-000000000002', foreign='20000000-0000-0000-0000-000000000003';
const product='30000000-0000-0000-0000-000000000001', customer='40000000-0000-0000-0000-000000000001', supplier='40000000-0000-0000-0000-000000000002';
let db: PGlite, snapshot: BusinessSnapshot;
async function scalar<T>(sql:string,params:unknown[]=[]):Promise<T> {
  const row=(await db.query<{value:T}>(sql,params)).rows[0];
  if (!row) throw new Error('Missing query result');
  return row.value;
}
const recover=(data:BusinessSnapshot,key=crypto.randomUUID(),name='Recovery')=>scalar<string>('select business_backup_recover($1,$2,$3,$4) value',[JSON.stringify(data),company,name,key]);
before(async()=>{
  db=new PGlite();
  await db.exec(`create role anon;create role authenticated;create role service_role;create schema auth;create table auth.users(id uuid primary key);
    create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('test.user',true),'')::uuid$$;
    grant usage on schema auth to authenticated;grant execute on function auth.uid() to authenticated;
    create schema storage;create table storage.objects(id uuid default gen_random_uuid(),bucket_id text,name text);
    grant usage on schema storage to authenticated;grant select,insert on storage.objects to authenticated;
    alter table storage.objects enable row level security;
    create function storage.foldername(text) returns text[] language sql immutable as $$select string_to_array($1,'/')$$;
    insert into auth.users values('${user}'),('${other}');select set_config('test.user','${user}',false);`);
  await db.exec(SETUP_SQL+INVOICE_SQL+COMPANY_SQL+IMPORT_SQL+INVOICE_ENTRY_SQL+MASTERS_SQL+FINANCIAL_TRANSACTIONS_SQL+ONLINE_SHOP_SQL+PAYMENT_QR_SQL+BACKUP_SQL);
  await db.exec(`insert into companies(id,owner_id,name,logo,qr_code) values('${company}','${user}','Beston','data:logo','data:qr'),('${second}','${user}','Second','logo2','qr2'),('${foreign}','${other}','Private','secret','secret');
    insert into user_settings(user_id,active_company_id) values('${user}','${company}');
    insert into products(id,company_id,name,quantity,unit_price,unit) values('${product}','${company}','PVC Paste',10,15.003210350000000001,'pcs'),(gen_random_uuid(),'${company}','Precision',0,15.003210350000000001,'pcs'),(gen_random_uuid(),'${second}','Other own stock',5,20,'pcs'),(gen_random_uuid(),'${foreign}','Private stock',99,99,'pcs');
    insert into storage.objects(bucket_id,name) values('online-products','${company}/photo.png'),('online-products','${second}/photo.png'),('online-products','${foreign}/private.png');
    insert into customers(id,name,party_type,opening_balance) values('${customer}','Buyer','customer',12),('${supplier}','Supplier','supplier',0);set role authenticated;`);
  const header={bill_no:'P1',bill_date:'2026-11-29',party_id:supplier,party_name:'Supplier',payment_mode:'credit',tax_type:'gst'};
  await scalar('select post_financial_invoice($1,$2,$3,$4) value',['purchase',JSON.stringify(header),JSON.stringify([{product_id:product,item_name:'PVC Paste',unit:'pcs',quantity:5,rate:15.00321035,gst_rate:18,sale_price:22,mrp:30}]),crypto.randomUUID()]);
  const sale=await scalar<string>('select post_financial_invoice($1,$2,$3,$4) value',['sale',JSON.stringify({...header,bill_no:'RT1001',party_id:customer,party_name:'Buyer',payment_mode:'cash'}),JSON.stringify([{product_id:product,item_name:'PVC Paste',unit:'pcs',quantity:2,rate:22,gst_rate:18}]),crypto.randomUUID()]);
  const item=await scalar<string>('select id value from invoice_items where invoice_id=$1',[sale]);
  await scalar('select post_financial_return($1,$2) value',[JSON.stringify({invoice_id:sale,return_no:'SR1',return_date:'2026-11-29',refund_mode:'cash',lines:[{invoice_item_id:item,qty:1}]}),crypto.randomUUID()]);
  await scalar('select post_financial_payment($1,$2) value',[JSON.stringify({kind:'receipt',voucher_no:'R1',pay_date:'2026-11-29',party_id:customer,amount:10,mode:'cash'}),crypto.randomUUID()]);
  await db.exec(`insert into online_products(product_id,company_id,enabled,image_url) values('${product}','${company}',true,'https://db.example/storage/v1/object/public/online-products/${company}/photo.png');`);
  const order=await scalar<{order_no:string}>('select place_online_order($1,$2,$3,$4) value',[company,JSON.stringify({name:'Buyer',phone:'9876543210',address:'Long valid address'}),JSON.stringify([{product_id:product,quantity:1}]),crypto.randomUUID()]);
  await db.query('select process_online_order(id,\'confirmed\') from online_orders where order_no=$1',[order.order_no]);
  snapshot=await scalar<BusinessSnapshot>('select business_backup_export() value');
});
after(async()=>{await db?.close();});
describe('production-schema backup and recovery',()=>{
  it('exports all owned companies but excludes another owner and preserves raw numeric precision',()=>{
    const companies=JSON.parse(snapshot.tables['companies']??'[]') as Array<{id:string}>;
    assert.deepEqual(new Set(companies.map(c=>c.id)),new Set([company,second]));
    assert.ok(snapshot.tables['products']?.includes('15.003210350000000001'));
    assert.ok(!JSON.stringify(snapshot).includes('Private stock'));
  });
  it('clones bills, stock, returns, payments, journals and orders without changing the live company',async()=>{
    const original=await scalar<string>('select business_backup_export()::text value');
    const id=await recover(snapshot);
    assert.notEqual(id,company);
    assert.equal(await scalar<string>('select current_company() value'),company);
    for (const table of ['customers','accounts','products','journal_entries','invoices','invoice_items','payments','sales_returns','sales_return_items','stock_movements','journal_lines','online_orders','financial_requests']) {
      const count=await scalar<number>(`select count(*)::integer value from ${table} where company_id=$1`,[company]);
      await db.exec('reset role');
      assert.equal(await scalar<number>(`select count(*)::integer value from ${table} where company_id=$1`,[id]),count,table);
      await db.exec('set role authenticated');
    }
    await db.exec('reset role');
    assert.equal(await scalar<string>("select quantity::text value from products where company_id=$1 and name='PVC Paste'",[id]),await scalar<string>('select quantity::text value from products where id=$1',[product]));
    assert.equal(await scalar<string>("select unit_price::text value from products where company_id=$1 and name='Precision'",[id]),'15.003210350000000001');
    assert.equal(await scalar<number>('select count(*)::integer value from online_products where company_id=$1 and enabled',[id]),0);
    assert.equal(await scalar<string>('select status value from online_orders where company_id=$1',[id]),'confirmed');
    assert.equal(await scalar<string>('select qr_code value from companies where id=$1',[id]),'data:qr');
    assert.deepEqual(await db.query('select bill_no,net_total::text,entry_details from invoices where company_id=$1 order by bill_no',[id]).then(r=>r.rows),await db.query('select bill_no,net_total::text,entry_details from invoices where company_id=$1 order by bill_no',[company]).then(r=>r.rows));
    await db.exec('set role authenticated');
    // Export now also contains the new company; compare original rows only to prove they stayed intact.
    const after=JSON.parse(await scalar<string>('select business_backup_export()::text value')) as BusinessSnapshot;
    const before=JSON.parse(original) as BusinessSnapshot;
    for(const t of ['products','invoices','journal_lines','stock_movements']){
      const own=(text:string)=> (JSON.parse(text) as Record<string,unknown>[]).filter(r=>r['company_id']===company);
      assert.deepEqual(own(after.tables[t]??'[]'),own(before.tables[t]??'[]'));
    }
  });
  it('rolls the new company and all rows back when a link points outside the source company',async()=>{
    const bad=structuredClone(snapshot);
    const items=JSON.parse(bad.tables['invoice_items']??'[]') as Record<string,unknown>[];
    const first=items[0];if(!first) throw new Error('No fixture item');
    first['product_id']='99999999-0000-0000-0000-000000000001';bad.tables['invoice_items']=JSON.stringify(items);
    const before=await scalar<number>('select count(*)::integer value from companies');
    await assert.rejects(recover(bad),/Broken or cross-company link/);
    assert.equal(await scalar<number>('select count(*)::integer value from companies'),before);
  });
  it('rejects schema mismatch before writing',async()=>{
    const bad=structuredClone(snapshot);bad.columns['products']=['id'];
    await assert.rejects(recover(bad),/Schema differs/);
  });
  it('requires the original owner and denies anonymous export',async()=>{
    const bad=structuredClone(snapshot);bad.owner_id=other;
    await assert.rejects(recover(bad),/original owner/);
    await db.exec('set role anon');
    await assert.rejects(scalar('select business_backup_export() value'),/permission denied/);
    await db.exec('set role authenticated');
  });
  it('retries once without duplicating companies and binds the identifier to its payload',async()=>{
    const key=crypto.randomUUID(),id=await recover(snapshot,key,'Retry copy');
    assert.equal(await recover(snapshot,key,'Retry copy'),id);
    await assert.rejects(recover(snapshot,key,'Changed copy'),/different data/);
  });
  it('rejects unbalanced journals and rolls back all recovery writes',async()=>{
    const bad=structuredClone(snapshot),lines=JSON.parse(bad.tables['journal_lines']??'[]') as Record<string,unknown>[];
    const first=lines[0];if(!first) throw new Error('No journal fixture');first['debit']=Number(first['debit'])+1;bad.tables['journal_lines']=JSON.stringify(lines);
    const before=await scalar<number>('select count(*)::integer value from companies');
    await assert.rejects(recover(bad),/unbalanced journal/);
    assert.equal(await scalar<number>('select count(*)::integer value from companies'),before);
  });
  it('reads all owned photo prefixes but hides other owners and restricts recovery uploads',async()=>{
    assert.equal(await scalar<number>("select count(*)::integer value from storage.objects where name like $1",[second+'/%']),1);
    assert.equal(await scalar<number>("select count(*)::integer value from storage.objects where name like $1",[foreign+'/%']),0);
    const key=crypto.randomUUID(),id=await recover(snapshot,key,'Photo copy'),path=`${id}/${key}/photo.png`;
    await db.query("insert into storage.objects(bucket_id,name) values('online-products',$1)",[path]);
    await assert.rejects(db.query("insert into storage.objects(bucket_id,name) values('online-products',$1)",[`${foreign}/${key}/photo.png`]),/row-level security/);
    const url=`https://db.example/storage/v1/object/public/online-products/${path}`;
    await db.query('select business_backup_recover_photos($1,$2,$3)',[id,key,JSON.stringify([{old_path:`${company}/photo.png`,new_path:path,url}])]);
    await db.exec('reset role');
    assert.equal(await scalar<string>('select image_url value from online_products where company_id=$1',[id]),url);
    await db.exec('set role authenticated');
    await assert.rejects(db.query('select business_backup_recover_photos($1,$2,$3)',[company,key,'[]']),/not owned/);
  });
  it('does not trust caller-created temporary staging tables',async()=>{
    await db.exec('create temporary table backup_rows(wrong text)');
    const id=await recover(snapshot,crypto.randomUUID(),'Temp-safe copy');
    assert.notEqual(id,company);
  });
});