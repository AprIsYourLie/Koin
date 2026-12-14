import { counts, monthEnd, netExpense, paymentSchedules, personalCents, validDate, type Transaction } from "./billModel.ts";
import { shiftMonth } from "./format.ts";

export type LedgerView = "all" | "personal" | "income" | "repayments" | "work" | "covered" | "refunds" | "outlay" | "deductions" | "unmatched";
export const ledgerNames: Record<LedgerView, string> = {
  all: "全部流水", personal: "个人消费", outlay: "消费原额", deductions: "退款抵扣", covered: "报销抵扣",
  work: "工作报销", income: "个人收入", repayments: "实际还款", refunds: "退款到账", unmatched: "未关联退款",
};

export function refundOrigin(item: Transaction, byId: Map<string, Transaction>) {
  let parent = item.parentId && item.relation === "followup" ? byId.get(item.parentId) : undefined;
  while (parent?.kind === "refund" && parent.parentId && parent.relation === "followup") parent = byId.get(parent.parentId);
  return parent?.kind === "expense" || parent?.kind === "transfer" ? parent : undefined;
}

export function personalLedger(items: Transaction[]) {
  const byId = new Map(items.map(item => [item.id, item]));
  const bills = new Set(items.filter(item => item.relation === "monthly").map(item => item.parentId));
  const rows: Transaction[] = [];
  const gross: Transaction[] = [];
  const unmatched: Transaction[] = [];
  for (const item of items) {
    if (!counts(item) || item.kind === "income" || item.kind === "repayment" || bills.has(item.id)) continue;
    if (item.kind !== "refund") { gross.push(item); continue; }
    const parent = refundOrigin(item, byId);
    if (parent && !bills.has(parent.id)) {
      if (counts(parent)) gross.push({ ...item, date: parent.date, category: parent.category, merchant: parent.merchant });
    } else {
      if (personalCents(item)) unmatched.push(item);
      gross.push(item);
    }
  }
  for (const item of gross) if (personalCents(item)) rows.push(item);
  return { rows, gross, unmatched };
}

export function ledgerRows(items: Transaction[], view: LedgerView) {
  switch (view) {
    case "all": return items;
    case "personal": return personalLedger(items).rows;
    case "outlay": return personalLedger(items).gross.filter(item => item.kind !== "refund");
    case "deductions": return personalLedger(items).gross.filter(item => item.kind === "refund");
    case "covered": return personalLedger(items).gross.filter(item => item.work?.covered);
    case "unmatched": return personalLedger(items).unmatched;
    case "income": return items.filter(item => item.kind === "income" && counts(item) && personalCents(item) > 0);
    case "repayments": return items.filter(item => item.kind === "repayment");
    case "work": return items.filter(item => item.work);
    case "refunds": return items.filter(item => item.kind === "refund");
  }
}

export function viewTotal(items: Transaction[], view: LedgerView) {
  if (view === "all") return netExpense(items.filter(item => item.kind !== "repayment"));
  if (view === "income") return items.reduce((n, item) => n + personalCents(item), 0) / 100;
  if (["repayments", "refunds", "outlay", "deductions"].includes(view)) return items.reduce((n, item) => n + Math.round(item.amount * 100), 0) / 100;
  if (view === "work" || view === "covered") return items.reduce((n, item) => n + (item.kind === "income" ? 0 : (item.kind === "refund" ? -1 : 1) * Math.round((item.work?.covered ?? 0) * 100)), 0) / 100;
  return netExpense(items);
}

const providers = [...paymentSchedules.keys()];
const otherPayments = "其他还款";
export type PaymentPeriod = "month" | "statement";

export function billingCycle(name: string, month: string) {
  const days = paymentSchedules.get(name);
  if (!days) return;
  const previous = shiftMonth(month, -1);
  const date = (ym: string, day: number) => ym + "-" + String(day).padStart(2, "0");
  return {
    start: date(previous, days.issue),
    end: days.issue === 1 ? monthEnd(previous) : date(month, days.issue - 1),
    issue: date(month, days.issue),
    due: date(month, days.due),
  };
}

export function paymentProvider(row: Transaction) {
  const repayment = row.kind === "repayment";
  function identify(record: Record<string, unknown>) {
    const fields = repayment ? [record.merchant, record.note, record.product] : [record.fundingAccount, record.payment];
    for (const field of fields) {
      if (typeof field !== "string") continue;
      // 付款方式可同时列出抵扣券。商家、商品名只用于识别还款方。
      const parts = field.split(/[&+＋、]/).map(value => value.trim());
      const matches = providers.filter(name => repayment ? field.includes(name) : parts.includes(name));
      if (matches.length === 1) return matches[0];
    }
  }

  const direct = identify(row);
  if (direct) return direct;
  // 多张原始凭证可能对应同一条流水。仅在凭证指向同一平台时补足来源。
  const matches = new Set<string>();
  for (const entry of row.evidence ?? []) {
    if (!entry || typeof entry !== "object") continue;
    const name = identify(entry as Record<string, unknown>);
    if (name) matches.add(name);
  }
  return matches.size === 1 ? [...matches][0] : undefined;
}

// 只展示逐笔确认的优惠，不能从当期消费与还款的差额反推。
export function paymentDiscount(row: Transaction) {
  if (row.kind !== "expense" && row.kind !== "repayment") return;
  const provider = paymentProvider(row);
  if (!provider) return;
  for (const entry of row.evidence ?? []) {
    if (!entry || typeof entry !== "object" || !("statementProvider" in entry) || entry.statementProvider !== provider
      || !("originalAmount" in entry) || typeof entry.originalAmount !== "number" || !Number.isFinite(entry.originalAmount)
      || !("statementAmount" in entry) || entry.statementAmount !== row.amount) continue;
    const cents = Math.round(entry.originalAmount * 100) - Math.round(row.amount * 100);
    if (cents <= 0 || !Number.isSafeInteger(cents)) continue;
    if (row.kind === "repayment" && (!("discountType" in entry) || entry.discountType !== "银行卡支付优惠")) continue;
    return { original: entry.originalAmount, cents };
  }
}

// 只接受同一平台明确的入账日，不能从发货、核销或交易成功时间推断。
function statementDate(source: Transaction, provider: string) {
  let posted: string | undefined;
  for (const entry of source.evidence ?? []) {
    if (!entry || typeof entry !== "object" || !("statementProvider" in entry) || entry.statementProvider !== provider
      || !("statementPostedOn" in entry) || !validDate(entry.statementPostedOn) || entry.statementPostedOn < source.date) continue;
    if (posted && posted !== entry.statementPostedOn) return source.date;
    posted = entry.statementPostedOn;
  }
  return posted ?? source.date;
}

// 归属日期只作用于账期视图，实还始终按扣款日统计。
export function monthlyPayments(items: Transaction[], month: string, period: PaymentPeriod = "month") {
  const byId = new Map(items.map(row => [row.id, row]));
  const groups = new Map<string, { orders: Transaction[]; paid: Transaction[]; cycle: ReturnType<typeof billingCycle> }>();
  for (const name of [...providers, otherPayments]) {
    groups.set(name, { orders: [], paid: [], cycle: period === "statement" ? billingCycle(name, month) : undefined });
  }
  for (const row of personalLedger(items).gross) {
    if (period === "month" && !row.date.startsWith(month)) continue;
    const source = row.kind === "refund" ? refundOrigin(row, byId) ?? row : row;
    const name = paymentProvider(source);
    if (!name) continue;
    const { orders, cycle } = groups.get(name)!;
    const date = cycle ? statementDate(source, name) : row.date;
    if (cycle && (date < cycle.start || date > cycle.end)) continue;
    orders.push(source === row && date === row.date ? row : { ...row, date, payment: source.payment, fundingAccount: source.fundingAccount });
  }
  for (const row of ledgerRows(items, "repayments")) {
    if (row.date.startsWith(month)) groups.get(paymentProvider(row) ?? otherPayments)!.paid.push(row);
  }

  return [...groups].flatMap(([name, { orders, paid }]) => {
    if (name === otherPayments && !paid.length) return [];
    const gross = orders.map(row => row.work ? { ...row, work: undefined } : row);
    const categories = breakdown(gross, "category").map(({ label, amount }) => ({ label, amount }));
    return [{
      name, orders, paid, categories,
      amount: netExpense(gross), personal: netExpense(orders), repaid: viewTotal(paid, "repayments"),
      count: orders.filter(row => row.kind !== "refund").length,
    }];
  });
}

export function breakdown(items: Transaction[], key: "category" | "merchant" | "tags") {
  const groups = new Map<string, Transaction[]>();
  for (const item of items) {
    for (const label of key === "tags" ? new Set(item.tags) : [item[key]]) {
      if (!groups.has(label)) groups.set(label, []);
      groups.get(label)!.push(item);
    }
  }
  return [...groups].map(([label, rows]) => ({
    label, amount: netExpense(rows), count: rows.filter(item => item.kind !== "refund").length,
  })).sort((a, b) => b.amount - a.amount || a.label.localeCompare(b.label, "zh-CN"));
}
