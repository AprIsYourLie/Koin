import assert from "node:assert/strict";
import test from "node:test";
import { localBook, mergePrepared } from "../app/prepared.ts";

const buy = { id: "a", kind: "expense", amount: 80, date: "2026-11-22", merchant: "车站", category: "交通", note: "" };
const saved = { transactions: [buy], groups: [], appliedBatches: [] };
const change = { id: buy.id, expected: { merchant: buy.merchant, category: buy.category, note: "" }, changes: { note: "返程" } };
const file = (batchId, rows, corrections = []) => [batchId + ".json", JSON.stringify({ batchId, version: 9, transactions: rows, corrections })];

test("automatic batches save once alongside the book and respect later deletions and edits", () => {
  const files = [file("trip.1", [{ ...buy, id:"b" }], [change])];
  const result = mergePrepared(saved, files);
  assert.deepEqual([result.added, result.updated, result.conflicts], [1,1,0]);
  const stored = JSON.parse(localBook(result.ledger));
  assert.equal(stored.transactions[0].note, "返程");
  stored.transactions.pop();
  stored.transactions[0].note = "自己改过";
  assert.equal(mergePrepared(stored, files).ledger, stored);
  const newer = mergePrepared(stored, [file("trip.2", [], [change])]);
  assert.equal(newer.conflicts, 1);
  assert.equal(newer.ledger.transactions[0].note, "自己改过");
  assert.deepEqual(newer.ledger.appliedBatches, ["trip.1","trip.2"]);
});

test("a damaged, unmarked or duplicate batch never partly changes a local book", () => {
  const before = structuredClone(saved);
  const valid = file("one", [{ ...buy, id: "b" }], [change]);
  for (const bad of [file("two", [buy,buy]), file("two", [{}]), file("", [buy]), ["x", "{"]]) {
    assert.throws(() => mergePrepared(saved, [valid, bad]));
    assert.deepEqual(saved, before);
  }
});

test("a verified monthly order can replace the export price and posting date without changing its identity", () => {
  const order = { ...buy, payment: "抖音月付", tags: ["保留"], parentId: "p", relation: "monthly",
    evidence: [{ transactionTime: "2026-11-19 12:00:00", payment: "抖音月付", amount: buy.amount }] };
  const local = { ...saved, transactions: [order] };
  const expected = { merchant: order.merchant, category: order.category, note: "", kind: order.kind, date: order.date,
    amount: order.amount, evidence: order.evidence, work: null };
  const proof = { statementProvider: order.payment, statementPostedOn: order.date, purchaseDate: "2026-11-19",
    originalAmount: order.amount, statementAmount: 79.53 };
  const changes = { amount: proof.statementAmount, date: proof.purchaseDate, evidence: [...order.evidence, proof] };
  const batch = (values = changes, baseline = expected) => [file("posted", [], [{ id: order.id, expected: baseline, changes: values }])];
  const first = mergePrepared(local, batch());
  assert.equal(first.updated, 1);
  assert.deepEqual(first.ledger.transactions[0], { ...order, ...changes });
  assert.equal(mergePrepared(first.ledger, batch()).ledger, first.ledger);
  assert.equal(mergePrepared({ ...local, transactions: [{ ...order, amount: 74 }] }, batch()).conflicts, 1);
  assert.equal(mergePrepared({ ...local, transactions: [{ ...order, work: { covered: 80 } }] }, batch()).conflicts, 1);
  for (const altered of [{ amount: null }, { date: null }, { amount: 0 }, { amount: 81 }, { amount: 79.531 }, { date: "2026-11-31" },
    { date: "2026-10-19" }, { evidence: [proof] }, { evidence: order.evidence }, { amount: 79.52 }]) {
    assert.throws(() => mergePrepared(local, batch({ ...changes, ...altered })), /更正/);
  }
  assert.throws(() => mergePrepared(local, batch(changes, { ...expected, kind: "repayment" })), /更正/);
  assert.throws(() => mergePrepared(local, batch(changes, { ...expected, work: undefined })), /更正/);
});
