import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { PartyLedgerView } from './components/PartyLedgerPanel';
import './styles.css';
const parties=[{id:'s',name:'VINNER ASSOCIATES',party_type:'supplier',opening_balance:1000},{id:'c',name:'ARUN ELECTRICALS',party_type:'customer',opening_balance:100}];
const invoices=[{id:'i0',party_id:'s',kind:'purchase',bill_date:'2025-03-01',bill_no:'3500',payment_mode:'credit',net_total:500},{id:'i1',party_id:'s',kind:'purchase',bill_date:'2025-04-12',bill_no:'3567',payment_mode:'credit',net_total:22914.59},{id:'i2',party_id:'c',kind:'sale',bill_date:'2025-04-12',bill_no:'RT1010',payment_mode:'credit',net_total:1000}];
const payments=[{id:'p1',party_id:'s',kind:'payment',pay_date:'2025-04-16',voucher_no:'PAY1',mode:'bank',amount:10000},{id:'p2',party_id:'c',kind:'receipt',pay_date:'2025-04-16',voucher_no:'RC1',mode:'cash',amount:400}];
function Harness(){const[filter,setFilter]=useState({party:'s',from:'',to:'2025-04-30'});return <main className="p-4"><PartyLedgerView parties={parties} invoices={invoices} payments={payments} returns={[]} filter={filter} onApply={setFilter} onRefresh={()=>{}} /></main>}
const el=document.createElement('div');document.body.replaceChildren(el);createRoot(el).render(<Harness/>);
