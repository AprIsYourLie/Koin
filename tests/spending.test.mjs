import assert from "node:assert/strict";
import test from "node:test";
import { activityRefunds, applyImport, assignActivity, createBook, linkTransactions, monthlyPaymentSummary, netExpense, planImport, readBook, relationIndex, monthlyTagThemes } from "../app/billModel.ts";
import { breakdown, ledgerRows, personalLedger, viewTotal } from "../app/spending.ts";

const row = (id, amount, extra = {}) => ({ id, amount, date: "2026-11-30", kind: "expense", merchant: "车站", category: "交通", ...extra });
const ticket = row("ticket", 120.15, { work: { covered: 100.05, allowance: 60, claim: "异地出差" } });
const refund = row("refund", 15.12, { date: "2026-12-02", kind: "refund", parentId: ticket.id, relation: "followup", category: "其他", merchant: "退款平台", work: { covered: 10.02 } });

test("linked refunds reduce original spending and reimbursable costs without changing the bank date", () => {
  const rows = [ticket, refund, row("hotel", 300, { work: { covered: 300 } })];
  const personal = ledgerRows(rows, "personal");
  assert.deepEqual(breakdown(personal, "category"), [{ label: "交通", count: 1, amount: 15 }]);
  assert.deepEqual(breakdown(personal, "merchant"), [{ label: "车站", count: 1, amount: 15 }]);
  assert.ok(personal.every(item => item.date === ticket.date));
  assert.equal(viewTotal(ledgerRows(rows, "outlay"), "outlay"), 420.15);
  assert.equal(viewTotal(ledgerRows(rows, "deductions"), "deductions"), 15.12);
  const covered = ledgerRows(rows, "covered");
  assert.equal(viewTotal(covered.filter(item => item.date.startsWith("2026-11")), "covered"), 390.03);
  assert.equal(viewTotal(covered.filter(item => item.date.startsWith("2026-12")), "covered"), 0);
  assert.equal(viewTotal(ledgerRows(rows, "work").filter(item => item.date.startsWith("2026-12")), "work"), -10.02);
  assert.deepEqual(ledgerRows(rows, "refunds"), [refund]);
  assert.equal(refund.date, "2026-12-02");
  assert.equal(refund.category, "其他");
});

test("only the received allowance is personal income and repayment of costs never offsets spending twice", () => {
  const costs = [ticket, refund];
  assert.deepEqual(ledgerRows(costs, "income"), []);
  const partial = row("payment", 115.03, { kind: "income", work: { covered: 90.03 } });
  const rows = [...costs, partial, row("repaid", 50, { kind: "income", work: { covered: 50 } }), row("salary", 600, { kind: "income" })];
  assert.equal(viewTotal(ledgerRows(rows, "income"), "income"), 625);
  assert.equal(netExpense(ledgerRows(rows, "personal")), 15);
  assert.equal(ledgerRows(rows, "work").length, 4);
  assert.equal(viewTotal(ledgerRows(rows, "work"), "work"), 90.03);
});

test("unlinked refunds retain their receipt date, and zero or negative categories stay visible", () => {
  const pending = row("pending", 7.01, { kind: "refund", category: "购物", relation: "followup", parentId: "missing" });
  const rows = [row("buy", 20), row("back", 20, { kind: "refund", relation: "followup", parentId: "buy" }), pending];
  const report = personalLedger(rows);
  assert.deepEqual(report.unmatched, [pending]);
  assert.deepEqual(breakdown(report.rows, "category"), [{ label: "交通", count: 1, amount: 0 }, { label: "购物", count: 0, amount: -7.01 }]);
  assert.equal(netExpense(report.rows), -7.01);
});

test("repayments and internal transfers are separate from purchases and counted outgoing transfers", () => {
  const payment = row("pay", 120.15, { kind: "repayment", counted: true });
  const rows = [payment, { ...ticket, parentId: payment.id, relation: "monthly" }, row("internal", 70, { kind: "transfer" }), row("gift", 12.01, { kind: "transfer", counted: true })];
  assert.equal(netExpense(ledgerRows(rows, "personal")), 32.11);
  assert.deepEqual(ledgerRows(rows, "repayments"), [payment]);
  assert.equal(viewTotal(rows, "all"), 32.11);
  const payments = [{ ...payment, tags: ["月付"] }];
  assert.equal(monthlyTagThemes(payments, [], items => viewTotal(items, "repayments")).get("2026-11")[0].total, 120.15);
  assert.equal(monthlyPaymentSummary(relationIndex(rows), payment.id).difference, 0);
});

test("manual monthly linking preserves exclusions while reconciling the full advance", () => {
  const rows = [row("pay", 120.15, { kind: "repayment", counted: false }), { ...ticket, counted: false }];
  const linked = linkTransactions(rows, [ticket.id], "pay", "monthly", null);
  assert.deepEqual(linked.map(item => item.counted), [false, false]);
  assert.deepEqual(ledgerRows(linked, "personal"), []);
  assert.equal(monthlyPaymentSummary(relationIndex(linked), "pay").difference, 0);
});

test("activity changes and backup round trips keep the original amounts, claim, tags and relations", () => {
  const rows = [{ ...ticket, tags: ["出行"] }, refund, row("other", 8, { activity: "其他活动" })];
  const ids = [ticket.id, refund.id];
  const assigned = assignActivity(rows, ids, "  出差  ");
  assert.equal(assigned[0].activity, "出差");
  const renamed = assignActivity(assigned, ids, "跨月出差");
  assert.deepEqual(renamed, [{ ...rows[0], activity: "跨月出差" }, { ...rows[1], activity: "跨月出差" }, rows[2]]);
  const backup = createBook(renamed);
  assert.equal(backup.version, 9);
  const restored = readBook(JSON.parse(JSON.stringify(backup))).transactions;
  assert.equal(netExpense(restored), 23);
  assert.deepEqual(restored.find(item => item.id === ticket.id).work, ticket.work);
  assert.deepEqual(JSON.parse(JSON.stringify(assignActivity(renamed, ids, ""))), rows);
});

test("activity suggestions only include unassigned refunds of selected purchases", () => {
  const rows = [ticket, refund, { ...refund, id: "elsewhere", activity: "另一次出差" },
    { ...refund, id: "other", parentId: "other-ticket" }];
  assert.deepEqual(activityRefunds(rows, [ticket.id]), [refund]);
  assert.deepEqual(activityRefunds(rows, [ticket.id, refund.id]), []);
});

test("work corrections check the original amount and preserve locally added activities", () => {
  const original = row("original", 80);
  const changes = { activity: "展会", work: { covered: 70, allowance: 10 } };
  const expected = { merchant: original.merchant, category: original.category, note: "", kind: original.kind, amount: 80, date: original.date, work: null, activity: "" };
  const doc = { version: 9, transactions: [], corrections: [{ id: original.id, expected, changes }] };
  const preview = planImport([original], doc);
  const updated = applyImport([original], preview).transactions;
  assert.deepEqual(updated, [{ ...original, ...changes }]);
  assert.equal(planImport(updated, doc).updates.length, 0);
  for (const local of [{ ...original, activity: "另一次出差" }, { ...original, amount: 79 }]) {
    assert.equal(applyImport([local], preview).conflicts, 1);
    assert.deepEqual(applyImport([local], preview).transactions, [local]);
  }
  assert.throws(() => planImport([], { ...doc, version: 8 }), /更正/);
  assert.equal(readBook([{ ...original, work: { covered: 80.01 } }]).invalid, 1);
});
