import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { BACKUP_TABLES, backupCompanies, backupCounts, openBackup, sealBackup, validateSnapshot, type BackupArchive } from './business-backup';

const owner = '10000000-0000-0000-0000-000000000001', company = '20000000-0000-0000-0000-000000000001';
function archive(): BackupArchive {
  const tables: Record<string,string> = {}, columns: Record<string,string[]> = {};
  for (const name of BACKUP_TABLES) { tables[name]='[]'; columns[name]=['id','company_id']; }
  tables['companies']=JSON.stringify([{id:company,owner_id:owner,name:'Beston'}]);
  tables['products']=`[{"id":"30000000-0000-0000-0000-000000000001","company_id":"${company}","unit_price":15.003210350000000001}]`;
  return { snapshot:{format:'beston-business-backup',version:1,created_at:'2026-11-29T08:00:00Z',owner_id:owner,tables,columns},assets:[],setupSql:'-- Setup',recoveryNotes:'Test backup' };
}
describe('encrypted business archive',()=>{
  it('preserves exact database decimal text across encrypted download and inspection',async()=>{
    const original=archive(), blob=await sealBackup(original,'safe-test-password');
    const restored=await openBackup(new Uint8Array(await blob.arrayBuffer()),'safe-test-password');
    assert.equal(restored.snapshot.tables['products'],original.snapshot.tables['products']);
    assert.ok(restored.snapshot.tables['products']?.includes('15.003210350000000001'));
    assert.deepEqual(backupCompanies(restored.snapshot),[{id:company,owner_id:owner,name:'Beston'}]);
    assert.equal(backupCounts(restored.snapshot,company).find(c=>c.table==='products')?.count,1);
  });
  it('rejects a wrong password without exposing records',async()=>{
    const blob=await sealBackup(archive(),'safe-test-password');
    await assert.rejects(openBackup(new Uint8Array(await blob.arrayBuffer()),'other-test-password'),/Wrong password or damaged/);
  });
  it('rejects modified ciphertext',async()=>{
    const blob=await sealBackup(archive(),'safe-test-password');
    const data=new Uint8Array(await blob.arrayBuffer());
    const last=data.length-1; data[last]=(data[last]??0)^1;
    await assert.rejects(openBackup(data,'safe-test-password'),/damaged backup/);
  });
  it('requires at least 12 characters for the backup password',async()=>{
    await assert.rejects(sealBackup(archive(),'short'),/at least 12/);
  });
  it('refuses incomplete datasets rather than calling them full backups',()=>{
    const input=archive().snapshot; delete input.tables['invoice_items'];
    assert.throws(()=>validateSnapshot(input),/Incomplete backup/);
  });
});