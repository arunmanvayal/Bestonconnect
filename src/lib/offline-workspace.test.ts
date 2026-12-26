import 'fake-indexeddb/auto';
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { storeSnapshot, readSnapshot, readReceipts, queueOfflineSale, availableProducts, queueMasterChange, readMasterChanges, projectOfflineMasters, confirmMasterChange, confirmReceipt, offlineScope, offlinePrintData, markMasterChange, recoverMasterChange, receiptDependsOnChanges } from './offline-sales';
import { productPayload, productForm } from './masters';
import type { Company } from './company';
import type { Header, Line } from './books';
const owner='phase2-owner',cid='phase2-company';
const company={id:cid,owner_id:owner,name:'Phase 2'} as Company;
const header={bill_no:'SUP-88',bill_date:'2026-12-26',party_name:'Supplier',party_id:'supplier',contact:'',payment_mode:'credit',tax_type:'gst',bill_type:'Cash',salesman:'',ref_no:'',bill_discount:0,other_exp:0,freight:0,cash_disc:0,remarks:'',shipping_address:'',billing_address:''} satisfies Header;
const line={product_id:'p',item_name:'Cable',barcode:'C1',unit:'pcs',quantity:20,free_qty:2,rate:15.00321035,discount:0,gst_rate:18,profit_pct:0} satisfies Line;
describe('offline Purchases and Masters',()=>{
 it('keeps purchases durable, preserves supplier invoice numbers and excludes pending stock from sales',async()=>{
  await storeSnapshot({key:offlineScope(owner,cid),owner,company,products:[{id:'p',name:'Cable',unit:'pcs',quantity:5}],parties:[{id:'supplier',name:'Supplier',party_type:'supplier'}],masters:[],accounts:[],savedAt:'2026-12-26'});
  const r=await queueOfflineSale(owner,cid,header,[line],'purchase');assert.match(r.tempNo,/^OFF-P-/);assert.equal(r.header.ref_no,'SUP-88');assert.equal(r.lines[0]?.rate,15.00321035);
  assert.equal(availableProducts((await readSnapshot(owner,cid))!.products,await readReceipts(owner,cid))[0]?.quantity,5);
  assert.equal(offlinePrintData(r).inv.kind,'purchase');
  await confirmReceipt(r,{id:'cloud-purchase',number:'PI1001'});await confirmReceipt(r,{id:'cloud-purchase',number:'PI1001'});assert.equal((await readSnapshot(owner,cid))?.products[0]?.quantity,27);
 });
 it('projects stable local supplier/product IDs, queues dependent bills, and keeps unconfirmed opening stock unavailable',async()=>{
  const supplier=await queueMasterChange(owner,cid,'customers',{name:'New supplier',party_type:'supplier',opening_balance:0},null);
  const data=productPayload({...productForm(),name:'New cable',sku:'NEW',quantity:'10'});
  const product=await queueMasterChange(owner,cid,'products',data,null);
  const projected=projectOfflineMasters((await readSnapshot(owner,cid))!,await readMasterChanges(owner,cid));assert.equal(projected.products.find(p=>p.id===product.recordId)?.quantity,0);
  const receipt=await queueOfflineSale(owner,cid,{...header,party_id:supplier.recordId,party_name:'New supplier'},[{...line,product_id:product.recordId,item_name:'New cable'}],'purchase');assert.equal(receipt.party.id,supplier.recordId);
  await assert.rejects(queueOfflineSale(owner,cid,{...header,party_name:'',party_id:null,payment_mode:'cash'},[{...line,quantity:1,free_qty:0,product_id:product.recordId}]),/Only 0/);
  await confirmMasterChange(product,{...data,id:product.recordId,company_id:cid});await confirmMasterChange(product,{...data,id:product.recordId,company_id:cid});assert.equal((await readSnapshot(owner,cid))?.products.filter(p=>p.id===product.recordId).length,1);
 });
 it('prevents duplicate names/codes, repeated pending edits and cross-company projections',async()=>{
  const changes=await readMasterChanges(owner,cid);const supplier=changes.find(c=>c.table==='customers')!;
  await assert.rejects(queueMasterChange(owner,cid,'customers',{name:'New supplier',party_type:'supplier',opening_balance:0},null),/matching record/);
  await assert.rejects(queueMasterChange(owner,cid,'customers',{name:'Edited supplier',party_type:'supplier'}, {id:supplier.recordId}),/already has a queued/);
  await assert.rejects(queueMasterChange('other-owner',cid,'customers',{name:'New'},null),/Prepare offline/);
  assert.deepEqual(await readMasterChanges('other-owner',cid),[]);
  const base=(await readSnapshot(owner,cid))!;assert.equal(projectOfflineMasters(base,changes.map(c=>({...c,companyId:'other-company'}))).parties.length,base.parties.length);
 });
});

describe('offline conflict recovery',()=>{
 it('blocks only dependent bills and re-bases rejected changes with fresh identity after explicit review',async()=>{
  const change=(await readMasterChanges(owner,cid)).find(c=>c.table==='customers')!;
  const receipts=await readReceipts(owner,cid);const dependent=receipts.find(r=>r.header.party_id===change.recordId)!;
  assert.equal(receiptDependsOnChanges(dependent,[change]),true);
  assert.equal(receiptDependsOnChanges({...dependent,header:{...dependent.header,party_id:'unrelated'}},[change]),false);
  assert.equal(receiptDependsOnChanges(dependent,[{...change,companyId:'another'}]),false);
  await markMasterChange({...change,status:'blocked',error:'Record changed online'});
  await assert.rejects(recoverMasterChange({...change,status:'blocked'},null,true),/pending bill needs/);
  const live={...change.data,id:change.recordId,company_id:cid,name:'Online supplier'};
  await recoverMasterChange({...change,status:'blocked'},live,false);
  const fresh=(await readMasterChanges(owner,cid)).find(c=>c.recordId===change.recordId)!;
  assert.notEqual(fresh.id,change.id);assert.equal(fresh.status,'pending');assert.deepEqual(fresh.old,live);assert.deepEqual(fresh.data,change.data);
  await markMasterChange({...fresh,status:'blocked',error:'conflict'});await recoverMasterChange({...fresh,status:'blocked'},live,true);
  assert.equal((await readMasterChanges(owner,cid)).some(c=>c.recordId===change.recordId),false);
  assert.equal((await readSnapshot(owner,cid))?.parties.find(p=>p.id===change.recordId)?.name,'Online supplier');
 });
 it('refreshes purchase product prices and quantity from confirmed server data exactly once',async()=>{
  const r=await queueOfflineSale(owner,cid,header,[{...line,quantity:1,free_qty:0}],'purchase');
  const live={id:'p',company_id:cid,name:'Cable',unit:'pcs',quantity:50,cost_price:19.00321035,unit_price:25,mrp:30,gst_rate:18};
  await confirmReceipt(r,{id:'cloud2',number:'PI1002'},[live]);await confirmReceipt(r,{id:'cloud2',number:'PI1002'},[live]);
  const p=(await readSnapshot(owner,cid))?.products.find(p=>p.id==='p');assert.equal(p?.quantity,50);assert.equal(p?.cost_price,19.00321035);assert.equal(p?.unit_price,25);
 });
});
