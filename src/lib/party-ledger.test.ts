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
it("selected date includes that date and excludes later transactions", () => {
  const l = partyLedger(sup, data, "", "2025-04-12");
  assert.equal(l.rows.length, 2);
  assert.equal(l.debit, 0);
  assert.equal(l.closing, -24414.59);
});
it("customer credit sales, receipts and credit returns reconcile", () => {
  const c = { id: "c", name: "A", opening_balance: 100 };
  const l = partyLedger(c, {
    invoices: [{ party_id: "c", kind: "sale", bill_date: "2025-05-01", payment_mode: "credit", net_total: 1000 }],
    payments: [{ party_id: "c", kind: "receipt", pay_date: "2025-05-02", amount: 400 }],
    returns: [{ party_id: "c", return_date: "2025-05-03", refund_mode: "credit", amount: 200 }],
  }, "", "2025-05-03");
  assert.deepEqual(l.rows.map(r => r.balance), [1100, 700, 500]);
  assert.equal(l.debit, 1000);
  assert.equal(l.credit, 600);
  assert.equal(l.closing, 500);
});
it("cash refunds and immediately paid purchases do not alter outstanding", () => {
  const purchase = partyLedger(sup, { invoices: [{ party_id: "s", kind: "purchase", bill_date: "2025-05-01", payment_mode: "upi", net_total: 500 }], payments: [], returns: [] }, "", "2025-05-31");
  assert.equal(purchase.rows.length, 2);
  assert.equal(purchase.debit, 500);
  assert.equal(purchase.credit, 500);
  assert.equal(purchase.closing, -1000);
  const refund = partyLedger({ id: "c", name: "A" }, { invoices: [], payments: [], returns: [{ party_id: "c", return_date: "2025-05-01", refund_mode: "cash", amount: 200 }] }, "", "2025-05-31");
  assert.equal(refund.rows.length, 2);
  assert.equal(refund.closing, 0);
});
it("party identity wins over name and other-company records are excluded", () => {
  const l = partyLedger({ ...sup, company_id: "ours" }, {
    invoices: [
      { party_id: "s", company_id: "other", kind: "purchase", bill_date: "2025-01-01", net_total: 700, payment_mode: "credit" },
      { party_id: "someone-else", company_id: "ours", party_name: "Vinner", kind: "purchase", bill_date: "2025-01-01", net_total: 800, payment_mode: "credit" },
      { party_id: null, company_id: "ours", party_name: " VINNER ", kind: "purchase", bill_date: "2025-01-01", net_total: 200, payment_mode: "credit" },
    ], payments: [], returns: [],
  }, "", "2025-12-31");
  assert.equal(l.rows.length, 1);
  assert.equal(l.closing, -1200);
});
it("same-day ordering is stable regardless of input list order", () => {
  const a = { id: "a", party_id: "s", kind: "purchase", bill_date: "2025-01-01", payment_mode: "credit", net_total: 200 };
  const b = { ...a, id: "b", net_total: 300 };
  assert.deepEqual(partyLedger(sup, { invoices: [a, b], payments: [], returns: [] }, "", "2025-12-31"), partyLedger(sup, { invoices: [b, a], payments: [], returns: [] }, "", "2025-12-31"));
});
