import assert from "node:assert/strict";
import test from "node:test";
import { monthlyPaymentSummary, relationIndex, relatedTransactions } from "../app/billModel.ts";
import { ledgerRows, viewTotal } from "../app/spending.ts";
import { canGroup, canRelink, detailRelations, hasLink, refundBundles, transactionDate } from "../app/detailRelations.ts";

const order = { id: "buy", date: "2026-05-31", merchant: "商店", category: "购物", amount: 35.05, kind: "expense" };
const refund = { ...order, id: "refund", kind: "refund", relation: "followup", parentId: order.id };

test("a matched same-day refund folds by order ID without merging a lookalike or changing totals", () => {
  const rows = [refund, { ...order, id: "second" }, order];
  const before = structuredClone(rows);
  const index = detailRelations(rows);
  const groups = refundBundles(rows, index, "all");
  assert.equal(groups.get("second"), undefined);
  assert.equal(groups.get("buy"), groups.get("refund"));
  assert.deepEqual(groups.get("buy"), { order, records: [order, refund], folded: true, balance: 0, personal: 0 });
  assert.equal(viewTotal(rows, "all"), 35.05);
  for (const match of [order, refund]) assert.equal(refundBundles([match], index, "all").get(match.id).folded, false);
  assert.deepEqual(rows, before);
});

test("repayment links are read-only history, never part of the detail selection tree", () => {
  const paid = { ...order, id: "pay", kind: "repayment" };
  const purchase = { ...order, relation: "monthly", parentId: paid.id };
  const extra = { ...order, id: "extra", relation: "attachment", parentId: order.id };
  const rows = [paid, purchase, extra, refund];
  const index = detailRelations(rows);
  assert.deepEqual(relatedTransactions(index, "pay"), [paid]);
  assert.equal(canRelink([paid]), false);
  assert.equal(canRelink([purchase]), false);
  assert.deepEqual(rows.filter(hasLink), [extra, refund]);
  assert.equal(refundBundles(rows, index, "all").get(order.id).records.length, 2);
  assert.equal(monthlyPaymentSummary(relationIndex(rows), paid.id).records.length, 3);
});

test("dragging the whole refund pair adds it to an activity and cannot reparent both entries", () => {
  const other = { ...order, id: "other" };
  assert.equal(canGroup([order, refund], other), true);
  assert.equal(canGroup([refund], other), false);
  assert.equal(canRelink([order, refund]), false);
  assert.equal(canRelink([refund]), true);
});

test("cross-month receipts retain their dates and reduce the original personal month", () => {
  const receipt = { ...refund, date: "2026-06-02", amount: 10.03 };
  const rows = [order, receipt];
  const index = detailRelations(rows);
  for (const scope of ["all", "personal", "refunds", "deductions", "outlay"]) {
    const group = refundBundles(ledgerRows(rows, scope), index, scope).get(order.id);
    assert.equal(group.folded, false);
    assert.equal(group.balance, 2502);
    assert.equal(group.records[1].date, "2026-06-02");
  }
  assert.equal(viewTotal(ledgerRows(rows, "personal").filter(t => t.date === order.date), "personal"), 25.02);
});

test("refund chains, work shares and mixed counted states do not turn partial refunds into full refunds", () => {
  const covered = { ...order, work: { covered: 35.05 } };
  const first = { ...refund, amount: 10.01, work: { covered: 10.01 } };
  const next = { ...first, id: "again", parentId: first.id };
  const rows = [covered, next, first];
  const groups = refundBundles(rows, detailRelations(rows), "all");
  assert.equal(groups.get(next.id).balance, 1503);
  assert.equal(groups.get(next.id).personal, 0);
  assert.equal(groups.get(next.id).folded, true);
  for (const scope of ["work", "covered"]) assert.equal(refundBundles(rows, detailRelations(rows), scope).get(order.id).folded, false);
  for (const other of [{ ...next, counted: false }, { ...next, date: "2026-06-02" }]) {
    const mixed = [covered, first, other];
    assert.equal(refundBundles(mixed, detailRelations(mixed), "all").get(order.id).folded, false);
  }
  for (const relation of ["attachment", "monthly"]) {
    const separate = [order, { ...refund, relation }];
    assert.equal(refundBundles(separate, detailRelations(separate), "all").size, 0);
  }
});

test("only show a time from a receipt matching the actual transaction day", () => {
  const row = { ...order, evidence: [null, { transactionTime: "2026-06-01 20:01:00" }, { transactionTime: "2026-05-31 12:15:00" }] };
  assert.equal(transactionDate(row, "2026"), "05-31 12:15");
  assert.equal(transactionDate(order, "2027"), "2026-05-31");
});
