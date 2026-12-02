import { it } from "node:test";
import assert from "node:assert/strict";
import { partyLedger, drCr } from "./party-ledger";

const sup = { id: "s", name: "Vinner", party_type: "supplier", opening_balance: 1000 };
const data = {
  invoices: [
    { party_id: "s", kind: "purchase", bill_date: "2025-04-12", bill_no: "3567", payment_mode: "credit", net_total: 22914.59 },
    { party_id: "s", kind: "purchase", bill_date: "2025-03-01", bill_no: "3500", payment_mode: "credit", net_total: 500 },
  ],
  payments: [{ party_id: "s", kind: "payment", pay_date: "2025-04-16", mode: "bank", amount: 10000 }],
  returns: [],
};

it("supplier: opening carries earlier entries, purchases credit, payments debit", () => {
  const l = partyLedger(sup, data, "2025-04-01", "2025-04-30");
  assert.equal(l.opening, -1500);
  assert.equal(l.rows.length, 2);
  assert.equal(l.credit, 22914.59);
  assert.equal(l.debit, 10000);
  assert.equal(drCr(l.closing), "14414.59 Cr");
});
it("customer cash sale shows both sides and nets zero", () => {
  const c = { id: "c", name: "A", party_type: "customer", opening_balance: 0 };
  const l = partyLedger(c, { invoices: [{ party_id: "c", kind: "sale", bill_date: "2025-05-01", payment_mode: "cash", net_total: 300 }], payments: [], returns: [] }, "2025-01-01", "2025-12-31");
  assert.equal(l.rows.length, 2);
  assert.equal(l.closing, 0);
});
