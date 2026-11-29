import { it } from "node:test";
import assert from "node:assert/strict";
import { invoiceProfit } from "./invoice-profit";

const line = { product_id: "p", item_name: "Product", quantity: 1, free_qty: 0, taxable: 56.13 };
const product = { id: "p", cost_price: 41.58 };

it("matches the reference: sale 56.13 less cost 41.58 is profit 14.55", () => {
  const result = invoiceProfit([line], [product], 0);
  assert.deepEqual(result.product, { sale: 56.13, cost: 41.58, profit: 14.55 });
  assert.deepEqual(result.bill, result.product);
});
it("removes 18% GST from inclusive purchase costs", () => {
  const result = invoiceProfit([{ ...line, taxable: 100 }], [{ ...product, cost_price: 59, purchase_tax_incl: true, cgst_rate: 9, sgst_rate: 9 }], 0);
  assert.deepEqual(result.product, { sale: 100, cost: 50, profit: 50 });
});
it("uses discounted taxable sales and costs all paid/free alternate-unit pieces", () => {
  const result = invoiceProfit([{ ...line, quantity: 2, free_qty: 1, unit_factor: 10, taxable: 900 }], [{ ...product, cost_price: 20 }], 0);
  assert.deepEqual(result.bill, { sale: 900, cost: 600, profit: 300 });
});
it("changes selected product totals without changing whole bill totals", () => {
  const result = invoiceProfit([line, { ...line, quantity: 2, taxable: 80 }], [product], 1);
  assert.deepEqual(result.product, { sale: 80, cost: 83.16, profit: -3.16 });
  assert.deepEqual(result.bill, { sale: 136.13, cost: 124.74, profit: 11.39 });
});
it("does not report fictitious profit when a product purchase cost is unavailable", () => {
  assert.deepEqual(invoiceProfit([line], [], 0).bill, { sale: 56.13, cost: null, profit: null });
});
it("keeps high precision costs until final display and ignores the empty entry row", () => {
  const result = invoiceProfit([{ ...line, quantity: 1000, taxable: 20000 }, { ...line, item_name: "", quantity: 0 }], [{ ...product, cost_price: 15.00321035 }], null);
  assert.deepEqual(result.bill, { sale: 20000, cost: 15003.21, profit: 4996.79 });
  assert.deepEqual(result.product, { sale: 0, cost: 0, profit: 0 });
});