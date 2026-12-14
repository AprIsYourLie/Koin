export type Kind = "expense" | "refund" | "income" | "repayment" | "transfer";
export type MonthlyAccounting = "details" | "repayments";
export type RelationKind = "followup" | "attachment" | "monthly";
export type PurposeGroup = { id: string; name: string; month: string };
export type WorkShare = { covered: number; allowance?: number; claim?: string };
export const paymentSchedules = new Map([
  ["花呗", { issue: 5, due: 15 }],
  ["美团月付", { issue: 11, due: 18 }],
  ["抖音月付", { issue: 1, due: 5 }],
]);

export type Transaction = {
  id: string;
  date: string;
  merchant: string;
  amount: number;
  category: string;
  kind: Kind;
  note?: string;
  tags?: string[];
  groupIds?: string[];
  source?: string;
  payment?: string;
  fundingAccount?: string;
  counted?: boolean;
  matchStatus?: string;
  possibleMatchId?: string;
  orderId?: string;
  evidence?: unknown[];
  parentId?: string;
  relation?: RelationKind;
  activity?: string;
  work?: WorkShare;
};

export type RecordCorrection = {
  id: string;
  expected: { merchant: string; category: string; note: string; evidence?: unknown[]; work?: WorkShare | null; activity?: string; date?: string; amount?: number; kind?: Kind };
  changes: { category?: string; note?: string; evidence?: unknown[]; activity?: string; work?: WorkShare; date?: string; amount?: number };
};

export type ImportPreview = {
  added: Transaction[];
  updates: RecordCorrection[];
  conflicts: string[];
  groups: PurposeGroup[];
  duplicates: number;
  invalid: number;
  months: string[];
  total: number;
};

// 旧版不认识含活动的账本，必须保留独立的旧存储。
export const STORE_KEY = "koin.transactions.v2";
export const CATEGORIES = ["餐饮", "生活", "购物", "数码", "软件服务", "交通", "游戏", "娱乐", "居住", "医疗", "学习", "其他"];
export const CATEGORY_COLORS: Record<string, string> = {
  餐饮: "#e3794c", 生活: "#319981", 购物: "#c25d91", 交通: "#448db9", 游戏: "#7264dc",
  娱乐: "#b468c7", 居住: "#7185b0", 医疗: "#d36168", 学习: "#ac7a49", 其他: "#85899c",
  数码: "#4285d9", 软件服务: "#c48c21",
};

const KINDS: Kind[] = ["expense", "refund", "income", "repayment", "transfer"];
const DATE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
const GENERIC_NOTES = /^(?:消费|支付订单(?:\(.*\))?|付款码支付(?:[—-]+购买商品)?|网上快捷支付|扫码支付|收钱码收款|收款方备注[:：]?二维码收款|先用后付|先骑后付|京东-订单编号|订单编号[:：]?|tradeDesc)$/i;

const WX_TRANSFER = /^(?:(?:微信)?转账(?:退回|-?退款)?|收到(?:微信)?转账|对外转账)$/;
const WX_PLACEHOLDER = /^(?:微信支付|微信|\/|-)$/;

export function wechatTransfer(item: Transaction) {
  if (item.kind === "repayment") return;
  const proof = item.evidence?.find((e): e is { merchant?: unknown; direction?: unknown } => {
    if (!e || typeof e !== "object" || !("transactionType" in e)) return false;
    const source = "source" in e ? e.source : item.source;
    return typeof source === "string" && ["微信", "微信支付", "WeChat"].includes(source.trim())
      && typeof e.transactionType === "string" && WX_TRANSFER.test(e.transactionType.trim());
  });
  if (!proof && !([item.merchant, item.note].some(v => v && WX_TRANSFER.test(v.trim())) && transactionSources(item).includes("微信"))) return;
  const name = [item.merchant, proof?.merchant].find((value): value is string =>
    typeof value === "string" && !!value.trim() && !WX_TRANSFER.test(value.trim()) && !WX_PLACEHOLDER.test(value.trim()));
  const incoming = item.kind === "income" || (item.kind === "transfer" && proof?.direction === "收入");
  return { name: name?.trim(), direction: item.kind === "refund" ? "转账退回" : incoming ? "来自" : "转给" };
}

export function displayTransaction(item: Transaction) {
  const note = item.note?.replace(/^导入行\s*\d+\s*(?:[·•｜|—-]\s*)?/, "").trim();
  const transfer = wechatTransfer(item);
  if (transfer) {
    const purpose = note?.replace(/^转账备注[:：]\s*/, "");
    const who = transfer.name ? transfer.direction + " " + transfer.name : "";
    const what = purpose && !WX_TRANSFER.test(purpose) && !WX_PLACEHOLDER.test(purpose) && purpose !== transfer.name ? purpose : "";
    const fallback = item.kind === "refund" ? "微信转账退回" : transfer.direction === "来自" ? "收到微信转账" : "微信转账";
    return { title: [who, what].filter(Boolean).join(" · ") || fallback, merchant: undefined, isWechatTransfer: true };
  }
  const product = (item.kind === "expense" || item.kind === "refund") && note && !GENERIC_NOTES.test(note) && note !== item.merchant ? note : undefined;
  return { title: product ?? item.merchant, merchant: product ? item.merchant : undefined };
}

export function transactionSources(item: Transaction) {
  const aliases: Record<string, string> = { 微信支付: "微信", WeChat: "微信", 支付宝支付: "支付宝", Alipay: "支付宝", 抖音支付: "抖音", 手动: "手动记录" };
  const sources = [item.source, ...(item.evidence ?? []).map((entry) => entry && typeof entry === "object" && "source" in entry ? entry.source : undefined)]
    .filter((source): source is string => typeof source === "string" && Boolean(source.trim()))
    .map((source) => aliases[source.trim()] ?? source.trim());
  return [...new Set(sources.length ? sources : ["整理导入"])];
}

export function counts(item: Transaction) {
  return item.counted ?? (item.kind !== "repayment" && item.kind !== "transfer");
}

export function setCounted(items: Transaction[], ids: string[], counted: boolean) {
  const selected = new Set(ids);
  return items.map((item) => selected.has(item.id) ? { ...item, counted } : item);
}

export function groupTransactionsByDay(items: Transaction[]) {
  const days = new Map<string, Transaction[]>();
  const sorted = [...items].sort((left, right) => right.date.localeCompare(left.date) || Number(!counts(left)) - Number(!counts(right)) || left.id.localeCompare(right.id));
  for (const item of sorted) {
    if (!days.has(item.date)) days.set(item.date, []);
    days.get(item.date)!.push(item);
  }
  return [...days].map(([date, records]) => ({ date, records }));
}

export function netExpense(items: Transaction[]) {
  return items.reduce((sum, item) => sum + (counts(item) && item.kind !== "income" ? (item.kind === "refund" ? -1 : 1) * personalCents(item) : 0), 0) / 100;
}

export function personalCents(item: Transaction) {
  return Math.round(item.amount * 100) - Math.round((item.work?.covered ?? 0) * 100);
}

export function assignActivity(items: Transaction[], ids: string[], name: string) {
  const selected = new Set(ids);
  return items.map(item => selected.has(item.id) ? { ...item, activity: name.trim() || undefined } : item);
}

export function activityRefunds(items: Transaction[], ids: string[]) {
  const selected = new Set(ids);
  return items.filter(row => row.kind === "refund" && row.relation === "followup" && row.parentId
    && selected.has(row.parentId) && !selected.has(row.id) && !row.activity);
}

export function relationIndex(items: Transaction[]) {
  const byId = new Map(items.map((item) => [item.id, item]));
  const children = new Map<string, Transaction[]>();
  for (const item of items) if (item.parentId && byId.has(item.parentId)) {
    if (!children.has(item.parentId)) children.set(item.parentId, []);
    children.get(item.parentId)!.push(item);
  }
  for (const rows of children.values()) rows.sort((a, b) => a.date.localeCompare(b.date) || Number(!counts(a)) - Number(!counts(b)) || a.id.localeCompare(b.id));
  return { byId, children };
}

export function relatedTransactions(index: ReturnType<typeof relationIndex>, id: string) {
  const found: Transaction[] = [];
  const pending = [id];
  const seen = new Set<string>();
  while (pending.length) {
    const next = pending.pop()!;
    if (seen.has(next)) continue;
    seen.add(next);
    const item = index.byId.get(next);
    if (item) found.push(item);
    pending.push(...(index.children.get(next) ?? []).map((child) => child.id));
  }
  return found;
}

export function monthlyPaymentSummary(index: ReturnType<typeof relationIndex>, id: string) {
  const bill = index.byId.get(id);
  const entries = new Map<string, Transaction>();
  for (const child of index.children.get(id) ?? []) if (child.relation === "monthly") {
    for (const row of relatedTransactions(index, child.id)) entries.set(row.id, row);
  }
  const records = [...entries.values()];
  const paymentIds = new Set(records.filter((row) => row.kind === "repayment" || row.kind === "transfer" || index.children.get(row.id)?.some((child) => child.relation === "monthly")).map((row) => row.id));
  const details = records.filter((row) => !paymentIds.has(row.id));
  // 核对还款时使用原始垫付金额，报销只影响个人花费。
  const total = netExpense(details.map((row) => ({ ...row, counted: true, work: undefined })));
  const earlyRepayments = records.filter((row) => paymentIds.has(row.id)).reduce((sum, row) => sum + row.amount, 0);
  const paid = (bill?.amount ?? 0) + earlyRepayments;
  return { records, details, total, earlyRepayments, paid, difference: paid - total };
}

export function applyMonthlyAccounting(items: Transaction[], mode: MonthlyAccounting, rootIds?: string[]) {
  const index = relationIndex(items);
  const roots = [...index.children].filter(([, children]) => children.some((child) => child.relation === "monthly")).map(([id]) => id);
  const billIds = new Set(roots);
  const included = new Map<string, boolean>();
  for (const id of rootIds ?? roots) {
    included.set(id, mode === "repayments");
    for (const row of monthlyPaymentSummary(index, id).records) {
      const payment = billIds.has(row.id) || row.kind === "repayment" || row.kind === "transfer";
      included.set(row.id, mode === "repayments" ? payment : !payment && row.kind !== "income");
    }
  }
  return items.map((item) => included.has(item.id) ? { ...item, counted: included.get(item.id)! } : item);
}

export function contextTransactionIds(items: Transaction[], selected: Set<string>, clickedId: string) {
  return items.filter((item) => selected.has(clickedId) ? selected.has(item.id) : item.id === clickedId).map((item) => item.id);
}

function validateRelations(items: Transaction[]) {
  const byId = new Map(items.map((item) => [item.id, item]));
  const complete = new Set<string>();
  for (const item of items) {
    const path = new Set<string>();
    let current: Transaction | undefined = item;
    while (current && !complete.has(current.id)) {
      if (path.has(current.id)) throw new Error("关联不能形成循环，也不能关联到自己");
      path.add(current.id);
      current = current.parentId ? byId.get(current.parentId) : undefined;
    }
    for (const id of path) complete.add(id);
  }
}

export function linkTransactions(items: Transaction[], ids: string[], parentId: string, relation: RelationKind, monthlyMode: MonthlyAccounting | null = "details") {
  if (!items.some((item) => item.id === parentId)) throw new Error("主账单不存在");
  if (relation !== "followup" && relation !== "attachment" && relation !== "monthly") throw new Error("关联类型无效");
  const selected = new Set(ids);
  if (!selected.size || ids.some((id) => !items.some((item) => item.id === id))) throw new Error("请选择有效的关联账单");
  if (selected.has(parentId)) throw new Error("主账单不能同时被选为它的关联记录");
  if (relation === "monthly") {
    const parent = items.find((item) => item.id === parentId)!;
    if (parent.kind === "income" || parent.kind === "refund" || (monthlyMode === null && parent.kind !== "repayment")) throw new Error("请选择月付还款账单作为主账单");
    if (items.some((item) => selected.has(item.id) && item.kind === "income")) throw new Error("月付关联可包含消费、退款或提前还款，不能包含收入");
  }
  const result = items.map((item) => selected.has(item.id) ? { ...item, parentId, relation } : item);
  validateRelations(result);
  if (relation !== "monthly" || monthlyMode === null) return result;
  const index = relationIndex(result);
  let root = index.byId.get(parentId)!;
  while (root.relation === "monthly" && root.parentId && index.byId.has(root.parentId)) root = index.byId.get(root.parentId)!;
  return applyMonthlyAccounting(result, monthlyMode, [root.id]);
}

export function detachTransactions(items: Transaction[], ids: string[]) {
  const selected = new Set(ids);
  return items.map((item) => selected.has(item.id) ? { ...item, parentId: undefined, relation: undefined } : item);
}

export function deleteTransaction(items: Transaction[], id: string) {
  return detachTransactions(items.filter((item) => item.id !== id), items.filter((item) => item.parentId === id).map((item) => item.id));
}

export function monthEnd(month: string) {
  const [year, number] = month.split("-").map(Number);
  return `${month}-${String(new Date(year, number, 0).getDate()).padStart(2, "0")}`;
}

export function validDate(date: unknown): date is string {
  if (typeof date !== "string" || !DATE.test(date)) return false;
  const [year, month, day] = date.split("-").map(Number);
  const parsed = new Date(year, month - 1, day);
  return parsed.getFullYear() === year && parsed.getMonth() + 1 === month && parsed.getDate() === day;
}

function validWork(value: unknown, amount: number, kind: Kind) {
  if (!value || typeof value !== "object" || Array.isArray(value) || kind === "repayment") return false;
  const work = value as WorkShare;
  const money = (n: number) => Number.isFinite(n) && n >= 0 && Math.abs(n * 100 - Math.round(n * 100)) < 1e-6;
  return Object.keys(work).every(k => ["covered", "allowance", "claim"].includes(k))
    && money(work.covered) && work.covered <= amount
    && (work.allowance === undefined || (kind === "expense" && money(work.allowance)))
    && (work.claim === undefined || typeof work.claim === "string");
}

function record(value: unknown): Transaction | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const item = value as Record<string, unknown>;
  if (typeof item.id !== "string" || !item.id.trim() || !validDate(item.date) || typeof item.merchant !== "string" || !item.merchant.trim()) return null;
  if (typeof item.amount !== "number" || !Number.isFinite(item.amount) || item.amount <= 0 || !KINDS.includes(item.kind as Kind)) return null;
  if (item.counted !== undefined && typeof item.counted !== "boolean") return null;
  if (item.activity !== undefined && (typeof item.activity !== "string" || !item.activity.trim() || item.activity.length > 80)) return null;
  if (item.work !== undefined && !validWork(item.work, item.amount, item.kind as Kind)) return null;
  if (item.evidence !== undefined && !Array.isArray(item.evidence)) return null;
  if (item.tags !== undefined && (!Array.isArray(item.tags) || item.tags.some((tag) => typeof tag !== "string"))) return null;
  if (item.groupIds !== undefined && (!Array.isArray(item.groupIds) || item.groupIds.some((id) => typeof id !== "string" || !id.trim()))) return null;
  if (item.parentId !== undefined && (typeof item.parentId !== "string" || !item.parentId.trim() || !["followup", "attachment", "monthly"].includes(item.relation as string))) return null;
  if (item.parentId === undefined && item.relation !== undefined) return null;
  return {
    ...item,
    id: item.id.trim(),
    merchant: item.merchant.trim(),
    category: typeof item.category === "string" && item.category.trim() ? item.category.trim() : "其他",
    tags: [...new Set(((item.tags as string[] | undefined) ?? []).map((tag) => tag.trim()).filter(Boolean))],
    groupIds: [...new Set((item.groupIds as string[] | undefined) ?? [])],
    source: typeof item.source === "string" ? item.source : "整理导入",
    payment: typeof item.payment === "string" ? item.payment : "",
    note: typeof item.note === "string" ? item.note : undefined,
    parentId: typeof item.parentId === "string" ? item.parentId.trim() : undefined,
  } as Transaction;
}

export function mergeGroups(existing: PurposeGroup[], incoming: PurposeGroup[]) {
  const merged = new Map(existing.map((group) => [group.id, group]));
  for (const group of incoming) if (!merged.has(group.id)) merged.set(group.id, group);
  return [...merged.values()];
}

export function groupsInRange(groups: PurposeGroup[], start?: string, end = start) {
  return groups.filter((group) => !start || (group.month >= start && group.month <= (end ?? start)))
    .sort((left, right) => right.month.localeCompare(left.month));
}

export function retainMonthlyGroups(item: Transaction, groups: PurposeGroup[]) {
  return { ...item, groupIds: (item.groupIds ?? []).filter((id) => groups.some((group) => group.id === id && group.month === item.date.slice(0, 7))) };
}

export function assignGroup(items: Transaction[], ids: string[], groupId: string, remove = false, month?: string) {
  const selected = new Set(ids);
  return items.map((item) => selected.has(item.id) && (remove || !month || item.date.startsWith(month)) ? { ...item, groupIds: remove ? (item.groupIds ?? []).filter((id) => id !== groupId) : [groupId] } : item);
}

export function convertGroupTags<T extends { transactions: Transaction[]; groups: PurposeGroup[] }>(book: T, existingThemes: PurposeGroup[] = []): T {
  const names = new Map(mergeGroups(existingThemes, book.groups).map((theme) => [theme.id, theme.name]));
  return { ...book, transactions: book.transactions.map((item) => ({ ...item, tags: [...new Set([...(item.tags ?? []), ...(item.groupIds ?? []).flatMap((id) => names.has(id) ? [names.get(id)!] : [])])], groupIds: [] })) };
}

export function setTags(items: Transaction[], ids: string[], tag: string, remove = false, month?: string) {
  const selected = new Set(ids);
  const name = tag.trim();
  if (!name) return items;
  return items.map((item) => selected.has(item.id) && (!month || item.date.startsWith(month)) ? { ...item, tags: remove ? (item.tags ?? []).filter((value) => value !== name) : [...new Set([...(item.tags ?? []), name])] } : item);
}

export function renameMonthlyTag(items: Transaction[], name: string, next: string, month: string) {
  return items.map((item) => item.date.startsWith(month) && item.tags?.includes(name) ? { ...item, tags: [...new Set(item.tags.map((tag) => tag === name ? next : tag))] } : item);
}

export function filterTransactions(items: Transaction[], filter: { start?: string; end?: string; query?: string; category?: string; merchant?: string; tag?: string; source?: string }) {
  const query = filter.query?.trim().toLowerCase();
  return items.filter((item) => {
    if ((filter.start && item.date < filter.start) || (filter.end && item.date > filter.end)) return false;
    if ((filter.category && item.category !== filter.category) || (filter.merchant && item.merchant !== filter.merchant) || (filter.tag && !item.tags?.includes(filter.tag))) return false;
    const sources = transactionSources(item);
    return (!filter.source || sources.includes(filter.source)) && (!query || [item.merchant, item.note, item.activity, item.work?.claim, item.category, item.orderId, ...sources, ...(item.tags ?? []), wechatTransfer(item)?.name].join(" ").toLowerCase().includes(query));
  });
}

export function closestLedgerDate(dates: string[], target: string) {
  const sorted = [...new Set(dates)].sort().reverse();
  return sorted.find((date) => date <= target) ?? sorted.at(-1);
}

export function monthlyTagThemes(items: Transaction[], groups: PurposeGroup[], total = netExpense) {
  const months = new Map<string, Map<string, Transaction[]>>();
  for (const group of groups) {
    if (!months.has(group.month)) months.set(group.month, new Map());
    months.get(group.month)!.set(group.name, []);
  }
  for (const item of items) {
    const month = item.date.slice(0, 7);
    if (!months.has(month)) months.set(month, new Map());
    const themes = months.get(month)!;
    for (const name of new Set(item.tags ?? [])) {
      if (!themes.has(name)) themes.set(name, []);
      themes.get(name)!.push(item);
    }
  }
  return new Map([...months].map(([month, themes]) => [month, [...themes].sort(([a], [b]) => a.localeCompare(b)).map(([name, records]) => ({ name, count: records.length, total: total(records) }))]));
}

export function readBook(value: unknown, legacyMonth?: string): { transactions: Transaction[]; groups: PurposeGroup[]; invalid: number; total: number } {
  const document = value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
  if (document?.version !== undefined && (typeof document.version !== "number" || document.version > 9)) throw new Error("不支持此 JSON 版本");
  const rows = Array.isArray(value) ? value : document?.transactions;
  if (!Array.isArray(rows)) throw new Error("JSON 中没有 transactions 记录列表");
  const rawGroups = document?.groups ?? [];
  if (!Array.isArray(rawGroups) || rawGroups.some((group) => !group || typeof group.id !== "string" || !group.id.trim() || typeof group.name !== "string" || !group.name.trim() || (group.month !== undefined && (typeof group.month !== "string" || !MONTH.test(group.month))) || (typeof document?.version === "number" && document.version >= 5 && group.month === undefined))) throw new Error("用途分组格式无效");
  const records = rows.map(record);
  const fallbackMonth = legacyMonth ?? records.filter((item) => item !== null).map((item) => item.date.slice(0, 7)).sort().at(-1) ?? new Date().toLocaleDateString("sv-SE").slice(0, 7);
  const legacyIds = new Set(rawGroups.filter((group) => group.month === undefined).map((group) => group.id.trim()));
  const migrated: PurposeGroup[] = rawGroups.flatMap((group) => {
    const id = group.id.trim();
    const name = group.name.trim();
    if (group.month !== undefined) return [{ id, name, month: group.month }];
    const months = [...new Set(records.flatMap((item) => item?.groupIds?.includes(id) ? [item.date.slice(0, 7)] : []))];
    return (months.length ? months : [fallbackMonth]).map((month) => ({ id: `${id}::${month}`, name, month }));
  });
  const groups = mergeGroups([], migrated);
  const knownGroups = new Map(groups.map((group) => [group.id, group]));
  const parsed = records.map((item): Transaction | null => {
    if (!item) return null;
    const month = item.date.slice(0, 7);
    const groupIds = (item.groupIds ?? []).map((id) => legacyIds.has(id) ? `${id}::${month}` : id);
    return groupIds.some((id) => knownGroups.get(id)?.month !== month) ? null : { ...item, groupIds };
  });
  const transactions = parsed.filter((item): item is Transaction => item !== null);
  validateRelations(transactions);
  return { transactions, groups, invalid: parsed.filter((item) => item === null).length, total: rows.length };
}

// 只有原始流水和追加的月付账单逐笔吻合，才能调低消费金额或还原同月购买日。
function validStatementCorrection({ expected, changes }: RecordCorrection) {
  const before = expected.evidence;
  const after = changes.evidence;
  if (expected.kind !== "expense" || expected.work !== null || !validDate(expected.date) ||
    !before?.length || !after || JSON.stringify(after.slice(0, -1)) !== JSON.stringify(before) ||
    Object.keys(changes).some(key => !["evidence", "amount", "date"].includes(key))) return false;
  const proof = after.at(-1);
  if (!proof || typeof proof !== "object" || !("statementProvider" in proof) || typeof proof.statementProvider !== "string"
    || !paymentSchedules.has(proof.statementProvider) || !("statementPostedOn" in proof) || proof.statementPostedOn !== expected.date
    || !("purchaseDate" in proof) || !("originalAmount" in proof) || !("statementAmount" in proof)) return false;
  const date = "date" in changes ? changes.date : expected.date;
  const amount = "amount" in changes ? changes.amount : expected.amount;
  const money = (n: unknown): n is number => typeof n === "number" && n > 0 && Number.isSafeInteger(Math.round(n * 100)) && Math.round(n * 100) / 100 === n;
  return validDate(date) && date <= expected.date && date.slice(0, 7) === expected.date.slice(0, 7) && proof.purchaseDate === date
    && money(amount) && money(expected.amount) && amount <= expected.amount
    && proof.originalAmount === expected.amount && proof.statementAmount === amount
    && before.some(row => row && typeof row === "object" && "payment" in row && row.payment === proof.statementProvider
      && "amount" in row && row.amount === expected.amount && "transactionTime" in row
      && typeof row.transactionTime === "string" && row.transactionTime.slice(0, 10) === date);
}

export function readCorrections(document: unknown): RecordCorrection[] {
  if (!document || typeof document !== "object" || !("corrections" in document)) return [];
  if (!("version" in document) || (document.version !== 8 && document.version !== 9) || !Array.isArray(document.corrections)) throw new Error("定向更正文件格式无效，请使用新版 Koin");
  const corrections = new Map<string, RecordCorrection>();
  for (const raw of document.corrections) {
    const expected = raw?.expected;
    const changes = raw?.changes;
    if (typeof raw?.id !== "string" || !raw.id.trim() || !expected || !changes || Array.isArray(expected) || Array.isArray(changes) || typeof expected !== "object" || typeof changes !== "object") throw new Error("更正记录格式无效");
    if (["merchant", "category", "note"].some((key) => typeof expected[key] !== "string") || Object.keys(expected).some((key) => !["merchant", "category", "note", "evidence", "activity", "work", "date", "kind", "amount"].includes(key))) throw new Error("更正基准格式无效");
    const keys = Object.keys(changes);
    if (!keys.length || keys.some((key) => !["category", "note", "evidence", "activity", "work", "date", "amount"].includes(key)) || ("category" in changes && (typeof changes.category !== "string" || !changes.category.trim())) || ("note" in changes && typeof changes.note !== "string") || ("evidence" in changes && (!Array.isArray(changes.evidence) || !Array.isArray(expected.evidence)))) throw new Error("更正字段无效");
    if (("date" in changes || "amount" in changes) && (document.version !== 9 || !validStatementCorrection(raw))) throw new Error("月付更正需要匹配的原价、购买日期和入账凭证");
    if ("activity" in changes || "work" in changes) {
      if (document.version !== 9 || !validDate(expected.date) || !KINDS.includes(expected.kind) || !Number.isFinite(expected.amount) || expected.amount <= 0 ||
        expected.activity !== "" || expected.work !== null || typeof changes.activity !== "string" || !changes.activity.trim() || changes.activity.length > 80 ||
        !validWork(changes.work, expected.amount, expected.kind)) throw new Error("活动与报销更正基准或金额无效");
    }
    const previous = corrections.get(raw.id);
    if (previous && JSON.stringify(previous) !== JSON.stringify(raw)) throw new Error("同一记录包含相互冲突的更正");
    corrections.set(raw.id, raw as RecordCorrection);
  }
  return [...corrections.values()];
}

function correctionState(item: Transaction | undefined, correction: RecordCorrection) {
  if (!item) return "conflict";
  const value = (key: string) => item[key as keyof Transaction] ?? (key === "evidence" ? [] : key === "work" ? null : "");
  if (Object.entries(correction.changes).every(([key, after]) => JSON.stringify(value(key)) === JSON.stringify(after))) return "applied";
  return Object.entries(correction.expected).every(([key, before]) => JSON.stringify(value(key)) === JSON.stringify(before)) ? "ready" : "conflict";
}

export function applyImport(existing: Transaction[], preview: ImportPreview) {
  const updates = new Map(preview.updates.map((change) => [change.id, change]));
  let updated = 0;
  let conflicts = preview.conflicts.length;
  const transactions = existing.map((item) => {
    const correction = updates.get(item.id);
    if (!correction) return item;
    updates.delete(item.id);
    const state = correctionState(item, correction);
    if (state === "conflict") conflicts++;
    if (state !== "ready") return item;
    updated++;
    return { ...item, ...correction.changes };
  });
  conflicts += updates.size;
  const known = new Set(existing.map((item) => item.id));
  const added = preview.added.filter((item) => !known.has(item.id));
  return { transactions: [...transactions, ...added], updated, conflicts, added: added.length };
}

export function planImport(existing: Transaction[], document: unknown, existingGroups: PurposeGroup[] = []): ImportPreview {
  const parsed = readBook(document);
  const known = new Set(existing.map((item) => item.id));
  const added: Transaction[] = [];
  let duplicates = 0;
  for (const item of parsed.transactions) {
    if (known.has(item.id)) duplicates++;
    else { added.push(item); known.add(item.id); }
  }
  validateRelations([...existing, ...added]);
  const byId = new Map(existing.map((item) => [item.id, item]));
  const updates: RecordCorrection[] = [];
  const conflicts: string[] = [];
  const corrections = readCorrections(document);
  for (const correction of corrections) {
    const state = correctionState(byId.get(correction.id), correction);
    if (state === "ready") updates.push(correction);
    else if (state === "applied") duplicates++;
    else conflicts.push(correction.id);
  }
  const correctedMonths = corrections.flatMap((change) => byId.has(change.id) ? [byId.get(change.id)!.date.slice(0, 7)] : []);
  return { added, updates, conflicts, groups: parsed.groups.filter((group) => !existingGroups.some((old) => old.id === group.id)), duplicates, invalid: parsed.invalid, months: [...new Set([...parsed.transactions.map((item) => item.date.slice(0, 7)), ...parsed.groups.map((group) => group.month), ...correctedMonths])].sort(), total: parsed.total + corrections.length };
}

export function createBook(items: Transaction[], groups: PurposeGroup[] = []) {
  return { version: items.some(item => item.activity || item.work) ? 9 : 7, exportedAt: new Date().toISOString(), groups, transactions: [...items].sort((left, right) => left.date.localeCompare(right.date) || left.id.localeCompare(right.id)) };
}
