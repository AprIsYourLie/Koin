import assert from "node:assert/strict";
import test from "node:test";
import { displayTransaction, filterTransactions, wechatTransfer } from "../app/billModel.ts";
import { billingCycle, ledgerRows, monthlyPayments, paymentDiscount, viewTotal } from "../app/spending.ts";

const purchase = { id: "a", kind: "expense", merchant: "小田 (田田)", amount: 30.12, date: "2026-12-10", category: "购物", note: "杯子" };
const proof = { source: "微信", transactionType: "转账", merchant: "田田", direction: "支出" };
const transfer = { ...purchase, evidence: [proof] };

test("WeChat transfers show the local name and purpose, and search includes evidence names", () => {
  assert.equal(displayTransaction(transfer).title, "转给 小田 (田田) · 杯子");
  assert.equal(displayTransaction({ ...transfer, merchant: "新备注" }).title, "转给 新备注 · 杯子");
  const income = { ...transfer, merchant: "收到转账", kind: "income", note: "转账备注：微信转账" };
  assert.equal(displayTransaction(income).title, "来自 田田");
  assert.deepEqual(filterTransactions([income], { query: "田田" }), [income]);
  assert.equal(income.merchant, "收到转账");
  assert.equal(displayTransaction({ ...income, kind: "transfer", evidence: [{ ...proof, direction: "收入" }] }).title, "来自 田田");
  assert.equal(displayTransaction({ ...purchase, source: "微信支付", note: "微信转账" }).title, "转给 小田 (田田)");
});

test("transfer refunds do not invent names or label normal purchases and bank transfers as WeChat", () => {
  const refund = { ...purchase, kind: "refund", merchant: "微信转账退回", note: "转账退款", evidence: [{ ...proof, transactionType: "转账-退款", merchant: "/" }] };
  assert.equal(displayTransaction(refund).title, "微信转账退回");
  assert.equal(displayTransaction({ ...refund, merchant: "小田" }).title, "转账退回 小田");
  assert.equal(wechatTransfer({ ...purchase, source: "微信", evidence: [{ ...proof, transactionType: "商户消费" }] }), undefined);
  assert.equal(wechatTransfer({ ...purchase, note: "转账", source: "银行", kind: "transfer" }), undefined);
  assert.equal(wechatTransfer({ ...purchase, evidence: [null, { source: {toString: "x"}, transactionType: "转账" }] }), undefined);
});

test("monthly payments keep purchase and repayment dates independent across years", () => {
  const order = { ...purchase, fundingAccount: "花呗", work: { covered: 20 } };
  const refund = { ...purchase, id: "b", kind: "refund", date: "2027-01-05", parentId: "a", relation: "followup",
    amount: 10.11, payment: "美团月付", category: "其他", work: { covered: 5 } };
  const payment = { ...purchase, id: "c", kind: "repayment", date: "2027-01-08", amount: 18.32, merchant: "花呗", counted: false };
  const items = [order, refund, payment, { ...payment, id: "d", amount: 2.03, note: "抖音月付" },
    { ...payment, id: "e", merchant: "银行", note: "美团月付" },
    { ...payment, id: "f", merchant: "其他", note: "" },
    { ...payment, id: "g", date: "2026-12-05" },
    { ...purchase, id: "h", payment: "抖音月付" },
    { ...order, id: "i", date: "2027-01-05" }, { ...order, id: "j", counted: false }];
  const before = structuredClone(items);
  const december = monthlyPayments(items, "2026-12");
  assert.deepEqual(december.map(g => [g.name, g.amount, g.personal, g.repaid, g.count]), [
    ["花呗", 20.01, 5.01, 18.32, 1], ["美团月付", 0, 0, 0, 0], ["抖音月付", 30.12, 30.12, 0, 1],
  ]);
  assert.equal(december[0].orders[1].date, order.date);
  assert.deepEqual(december[0].categories, [{ label: "购物", amount: 20.01 }]);
  const january = monthlyPayments(items, "2027-01");
  assert.deepEqual(january.map(g => [g.name, g.amount, g.personal, g.repaid, g.orders.length, g.paid.length]), [
    ["花呗", 30.12, 10.12, 20.35, 1, 2], ["美团月付", 0, 0, 18.32, 0, 1],
    ["抖音月付", 0, 0, 0, 0, 0], ["其他还款", 0, 0, 18.32, 0, 1],
  ]);
  assert.equal(viewTotal(ledgerRows(items, "personal").filter(row => row.date.startsWith("2027-01")), "personal"), january[0].personal);
  assert.deepEqual(items, before);
  assert.deepEqual(monthlyPayments(items, "2027-05"), ["花呗", "美团月付", "抖音月付"].map(name =>
    ({ name, orders: [], paid: [], categories: [], amount: 0, personal: 0, repaid: 0, count: 0 })));
});

test("each statement includes both endpoints and excludes the following statement day", () => {
  for (const [name, start, end, issue, due] of [
    ["花呗", "2027-12-05", "2028-01-04", "2028-01-05", "2028-01-15"],
    ["美团月付", "2027-12-11", "2028-01-10", "2028-01-11", "2028-01-18"],
    ["抖音月付", "2028-02-01", "2028-02-29", "2028-03-01", "2028-03-05"],
  ]) {
    const month = issue.slice(0, 7);
    assert.deepEqual(billingCycle(name, month), { start, end, issue, due });
    const items = [start, end, issue].map(date => ({ ...purchase, date, id: date, payment: name }));
    const group = monthlyPayments(items, month, "statement").find(g => g.name === name);
    assert.deepEqual(group.orders.map(o => o.date), [start, end]);
    assert.equal(group.amount, 60.24);
  }
  assert.equal(billingCycle("其他还款", "2028-01"), undefined);
});

test("switching to statement estimates keeps linked refunds with purchases and repayments on cash dates", () => {
  const order = { ...purchase, payment: "美团月付", date: "2026-12-31", relation: "monthly", parentId: "paid" };
  const items = [order,
    { ...purchase, id: "old", payment: "美团月付", date: "2026-12-10" },
    { ...purchase, id: "refund", kind: "refund", date: "2027-02-01", amount: 5, relation: "followup", parentId: order.id },
    { ...purchase, id: "paid", kind: "repayment", merchant: "美团月付", date: "2027-01-17", amount: 25 },
    { ...purchase, id: "prior", kind: "repayment", merchant: "美团月付", date: "2026-12-29" }];
  const before = structuredClone(items);
  const group = monthlyPayments(items, "2027-01", "statement")[1];
  assert.deepEqual(group.orders.map(o => o.date), [order.date, order.date]);
  assert.equal(group.amount, 25.12);
  assert.equal(group.repaid, 25);
  assert.equal(monthlyPayments(items, "2027-01")[1].amount, 0);
  assert.deepEqual(items, before);
});

test("confirmed posting moves the purchase and linked refund only in the provider's statement", () => {
  const posting = { statementProvider: "花呗", statementPostedOn: "2027-01-06" };
  const order = { ...purchase, date: "2026-12-31", payment: "花呗", evidence: [null, posting] };
  const refund = { ...purchase, id: "r", kind: "refund", date: "2027-02-12", amount: 2, parentId: "a", relation: "followup" };
  const items = [order, refund];
  const before = structuredClone(items);
  assert.equal(monthlyPayments(items, "2027-01", "statement")[0].amount, 0);
  const group = monthlyPayments(items, "2027-02", "statement")[0];
  assert.deepEqual(group.orders.map(row => row.date), ["2027-01-06", "2027-01-06"]);
  assert.equal(group.amount, 28.12);
  assert.equal(monthlyPayments(items, "2026-12")[0].amount, 28.12);
  assert.equal(monthlyPayments(items, "2027-01")[0].amount, 0);
  assert.deepEqual(ledgerRows(items, "personal").map(row => row.date), [order.date, order.date]);
  assert.deepEqual(items, before);
  for (const evidence of [
    [{ ...posting, statementProvider: "美团月付" }], [{ ...posting, statementPostedOn: "2027-02-30" }],
    [posting, { ...posting, statementPostedOn: "2027-02-21" }], [{ ...posting, statementPostedOn: "2026-11-11" }],
  ]) {
    assert.equal(monthlyPayments([{ ...order, evidence }], "2027-01", "statement")[0].amount, order.amount);
  }
});

test("order discounts and bank discounts explain recorded amounts without reducing them twice", () => {
  const proof = { statementProvider: "美团月付", originalAmount: 31, statementAmount: 30.12 };
  const order = { ...purchase, payment: "美团月付", evidence: [null, proof, proof] };
  const paid = { ...purchase, id: "repay", kind: "repayment", merchant: "美团月付", amount: 29.89,
    evidence: [{ ...proof, originalAmount: 30.12, statementAmount: 29.89, discountType: "银行卡支付优惠" }] };
  assert.deepEqual(paymentDiscount(order), { original: 31, cents: 88 });
  assert.deepEqual(paymentDiscount(paid), { original: 30.12, cents: 23 });
  assert.equal(paymentDiscount({ ...order, amount: 29 }), undefined);
  assert.equal(paymentDiscount({ ...order, payment: "花呗" }), undefined);
  assert.equal(paymentDiscount({ ...paid, evidence: [{ orderAmount: 30.12 }] }), undefined);
  const group = monthlyPayments([order, paid], "2026-12")[1];
  assert.deepEqual([group.amount, group.personal, group.repaid], [30.12, 30.12, 29.89]);
});

test("full advances and refunds use original category and payment even across a refund chain", () => {
  const order = { ...purchase, category: "交通", payment: "花呗&红包", work: { covered: 30.12 } };
  const refund = { ...purchase, id: "b", date: "2027-01-10", kind: "refund", relation: "followup", parentId: "a",
    amount: 5.01, work: { covered: 5.01 }, payment: "抖音月付" };
  const items = [order, refund, { ...refund, id: "c", parentId: "b" },
    { ...purchase, id: "d", payment: "花呗", amount: 10.01 },
    { ...purchase, id: "e", payment: "花呗", amount: 0.03 },
    { ...purchase, id: "f", kind: "refund", payment: "花呗", category: "其他", amount: 1.01 },
    { ...order, id: "g", counted: false }, { ...refund, id: "h", parentId: "g" }];
  const [group] = monthlyPayments(items, "2026-12");
  assert.deepEqual(group.categories, [
    { label: "交通", amount: 20.1 }, { label: "购物", amount: 10.04 }, { label: "其他", amount: -1.01 },
  ]);
  assert.deepEqual([group.amount, group.personal, group.count], [29.13, 9.03, 3]);
  assert.ok(group.orders.filter(row => row.kind === "refund" && row.parentId)
    .every(row => row.date === order.date && row.payment === order.payment));
  assert.ok(monthlyPayments(items, "2027-01").every(g => !g.orders.length));
});

test("merged proofs identify a payment method only once and never infer credit from a shop or platform name", () => {
  const proof = { source: "抖音", payment: "抖音月付" };
  const items = [
    { ...purchase, evidence: [proof, proof] },
    { ...purchase, id: "b", source: "美团", note: "花呗", merchant: "抖音月付", evidence: [{ product: "花呗" }] },
    { ...purchase, id: "c", payment: "美团月付", evidence: [proof] },
    { ...purchase, id: "d", evidence: [null, { payment: {} }, { payment: "美团月付" }, proof] },
    { ...purchase, id: "e", kind: "repayment", merchant: "银行", evidence: [{ product: "抖音月付还款" }, { merchant: "抖音月付" }] },
    { ...purchase, id: "f", payment: "储蓄卡&花呗青春特惠" },
    { ...purchase, id: "g", payment: "花呗+美团月付" },
  ];
  assert.deepEqual(monthlyPayments(items, "2026-12").map(g => [g.name, g.orders.map(o => o.id), g.paid.map(p => p.id)]), [
    ["花呗", [], []], ["美团月付", ["c"], []], ["抖音月付", ["a"], ["e"]],
  ]);
});
