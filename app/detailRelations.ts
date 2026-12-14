import { counts, personalCents, relationIndex, type Transaction } from "./billModel.ts";
import { refundOrigin, type LedgerView } from "./spending.ts";

// 旧月付关系仍留在原账本，明细中的展开、勾选和解除关联只处理普通关系。
function canLink(row: Transaction) {
  return row.kind !== "repayment" && row.relation !== "monthly";
}

// 不能把整组拖到新主单时，把退款和原消费改成平级记录。
export function canRelink(rows: Transaction[]) {
  const ids = new Set(rows.map(row => row.id));
  return rows.every(row => canLink(row) && !(row.parentId && ids.has(row.parentId)));
}

export function canGroup(rows: Transaction[], target: Transaction) {
  if (target.kind !== "expense") return false;
  const ids = new Set(rows.map(row => row.id));
  return rows.every(row => row.kind === "expense" ||
    (row.kind === "refund" && row.relation === "followup" && row.parentId && ids.has(row.parentId)));
}

export function hasLink(row: Transaction) {
  return !!row.parentId && canLink(row);
}

export function detailRelations(items: Transaction[]) {
  const index = relationIndex(items);
  for (const [id, children] of index.children) {
    const linked = children.filter(hasLink);
    if (linked.length) index.children.set(id, linked);
    else index.children.delete(id);
  }
  return index;
}

export type RefundBundle = {
  order: Transaction;
  records: Transaction[];
  folded: boolean;
  balance: number;
  personal: number;
};

// 只合并展示行。统计、日期、搜索和批量操作始终使用原始流水 ID。
export function refundBundles(visible: Transaction[], index: ReturnType<typeof detailRelations>, ledger: LedgerView) {
  const matches = new Set(visible.map(row => row.id));
  const bundles = new Map<string, RefundBundle>();
  for (const row of index.byId.values()) {
    if (row.kind !== "refund") continue;
    const order = refundOrigin(row, index.byId);
    if (!order) continue;
    let group = bundles.get(order.id);
    if (!group) {
      group = {
        order, records: [order],
        folded: (ledger === "all" || ledger === "personal") && matches.has(order.id),
        balance: Math.round(order.amount * 100), personal: personalCents(order),
      };
      bundles.set(order.id, group);
    }
    group.records.push(row);
    group.balance -= Math.round(row.amount * 100);
    group.personal -= personalCents(row);
    // 不把跨日到账、筛掉的退款或计入状态不同的流水藏在原单里。
    if (row.date !== order.date || !matches.has(row.id) || counts(row) !== counts(order)) group.folded = false;
    bundles.set(row.id, group);
  }
  return bundles;
}

export function transactionDate(row: Transaction, year: string) {
  const date = row.date.startsWith(year) ? row.date.slice(5) : row.date;
  for (const entry of row.evidence ?? []) {
    if (!entry || typeof entry !== "object" || !("transactionTime" in entry)) continue;
    const time = entry.transactionTime;
    if (typeof time === "string" && time.startsWith(row.date) && /[T ]\d{2}:\d{2}/.test(time.slice(10,16)))
      return date + " " + time.slice(11,16);
  }
  return date;
}
