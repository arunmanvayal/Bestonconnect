import 'fake-indexeddb/auto';
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { availableProducts, storeSnapshot, queueOfflineSale, readReceipts, readSnapshot, confirmReceipt, offlinePrintData, validateOfflineSale, offlineScope } from './offline-sales';
import { refuseOfflineWorker } from './offline-pwa';
import type { Company } from './company';
import type { Header, Line } from './books';
const company = { id: 'company', owner_id: 'owner', name: 'Test company', logo: '', gstin: '', address: '', state: '' } as Company;
const header = { bill_no: '', bill_date: '2026-12-16', party_name: '', contact: '', payment_mode: 'cash', tax_type: 'gst', bill_type: 'B2CS', salesman: '', ref_no: '', bill_discount: 0, other_exp: 0, freight: 0, cash_disc: 0, remarks: '', shipping_address: '', billing_address: '' } satisfies Header;
const line = { product_id: 'p', item_name: 'PVC Paste', unit: 'pcs', barcode: '1', quantity: 2, free_qty: 0, rate: 15.00321035, discount: 0, gst_rate: 18, profit_pct: 0 } satisfies Line;
const products = [{ id: 'p', name: 'PVC Paste', unit: 'pcs', quantity: 5, deactivated: false }];
describe('offline desktop sales', () => {
 it('keeps receipt and request identity across reads and reserves repeated rows', async () => {
  await storeSnapshot({ key: offlineScope('owner', 'company'), owner: 'owner', company, products, parties: [], savedAt: '2026-12-16' });
  const receipt = await queueOfflineSale('owner', 'company', header, [line, { ...line, quantity: 1 }]);
  assert.match(receipt.tempNo, /^OFF-[A-F0-9]{8}-1001$/);
  assert.equal(receipt.lines[0]?.rate, 15.00321035);
  const saved = await readReceipts('owner', 'company');
  assert.equal(saved[0]?.id, receipt.id);
  assert.equal(availableProducts(products, saved)[0]?.quantity, 2);
  await assert.rejects(queueOfflineSale('owner', 'company', header, [{ ...line, quantity: 3 }]), /Only 2/);
  assert.equal((await readReceipts('owner', 'company')).length, 1);
  await confirmReceipt(receipt, { id: 'cloud-id', number: 'RT1001' });
  await confirmReceipt(receipt, { id: 'cloud-id', number: 'RT1001' });
  assert.equal((await readSnapshot('owner', 'company'))?.products[0]?.quantity, 2);
  const synced = (await readReceipts('owner', 'company'))[0]!;
  assert.equal(synced.officialNo, 'RT1001');
  assert.equal(availableProducts((await readSnapshot('owner', 'company'))!.products, [synced])[0]?.quantity, 2);
  assert.equal(offlinePrintData(receipt).inv.entry_details.offline_pending, true);
  assert.equal(offlinePrintData(synced).inv.bill_no, 'RT1001');
  assert.equal(offlinePrintData(synced).inv.entry_details.offline_temp_no, receipt.tempNo);
 });
 it('isolates account and company snapshots and local receipts', async () => {
  assert.equal(await readSnapshot('another-owner', 'company'), undefined);
  assert.deepEqual(await readReceipts('another-owner', 'company'), []);
  assert.deepEqual(await readReceipts('owner', 'another-company'), []);
  await assert.rejects(queueOfflineSale('another-owner', 'company', header, [line]), /Prepare offline/);
 });
 it('rejects offline new products, customer creation, invalid prices and combined over-selling', () => {
  assert.throws(() => validateOfflineSale(header, [{ ...line, product_id: null }], products, []), /existing active products/);
  assert.throws(() => validateOfflineSale({ ...header, party_name: 'New customer' }, [line], products, []), /existing customer/);
  assert.throws(() => validateOfflineSale(header, [{ ...line, rate: Infinity }], products, []), /prices/);
  assert.throws(() => validateOfflineSale(header, [line, { ...line, quantity: 4 }], products, []), /Only 5/);
 });
 it('blocks all known preview contexts, dev and kill-switch, but allows published domains', () => {
  for (const host of ['id-preview--abc.lovable.app', 'id-preview-6--abc.lovable.app', 'preview-v2--abc.gpt-eng.com', 'project--abc-dev.lovable.app', 'live.example.lovableproject.com', 'foo.beta.lovable.dev']) assert.equal(refuseOfflineWorker(host, true, false, false), true);
  assert.equal(refuseOfflineWorker('bestonconnect.com', true, false, false), false);
  assert.equal(refuseOfflineWorker('bestonconnect.lovable.app', true, false, false), false);
  assert.equal(refuseOfflineWorker('bestonconnect.com', false, false, false), true);
  assert.equal(refuseOfflineWorker('bestonconnect.com', true, true, false), true);
  assert.equal(refuseOfflineWorker('bestonconnect.com', true, false, true), true);
 });
});
