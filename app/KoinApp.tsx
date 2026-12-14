import { Activity, ChangeEvent, DragEvent, FormEvent, MouseEvent, PointerEvent, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { formatMonth, shiftMonth, yuan } from "./format";
import { Overview, type DetailFilter } from "./Overview";
import { Activities } from "./Activities";
import { canGroup, canRelink, detailRelations, hasLink, refundBundles, transactionDate, type RefundBundle } from "./detailRelations";
import { PaymentBook } from "./MonthlyPayments";
import { DailyList, FoldButtons, useFolds } from "./DayHeading";
import { localBook, mergePrepared, type LocalLedger } from "./prepared";
import { ledgerNames, ledgerRows, paymentProvider, viewTotal, type LedgerView, type PaymentPeriod } from "./spending";
import {
  CATEGORY_COLORS, CATEGORIES, STORE_KEY, counts, createBook, displayTransaction, monthlyTagThemes,
  activityRefunds, applyImport, assignActivity, personalCents, readCorrections, wechatTransfer,
  closestLedgerDate, contextTransactionIds, deleteTransaction, detachTransactions, filterTransactions, groupsInRange, linkTransactions, mergeGroups, monthEnd, planImport, readBook, relatedTransactions, renameMonthlyTag, setCounted, setTags, transactionSources, convertGroupTags,
  type ImportPreview, type Kind, type Transaction, type PurposeGroup, type RelationKind,
} from "./billModel";

type View = "overview" | "details" | "payments" | "activities" | "data";

const KIND_NAMES: Record<Kind, string> = { expense: "支出", refund: "退款", income: "收入", repayment: "还款", transfer: "转账" };
type LinkKind = Exclude<RelationKind, "monthly">;
const RELATION_NAMES = { followup: "后续", attachment: "附属" };
const FONT_SIZES = [100, 115, 130, 150];
const FONT_KEY = "koin.fontScale.v1";

function loadFontSize() {
  try {
    const value = Number(localStorage.getItem(FONT_KEY));
    return FONT_SIZES.includes(value) ? value : 100;
  } catch { return 100; }
}

function monthNow() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
}

function dateNow() {
  const now = new Date();
  return `${monthNow()}-${String(now.getDate()).padStart(2, "0")}`;
}

export async function loadSaved() {
  let raw: string | null = null;
  let saved: LocalLedger;
  try {
    raw = localStorage.getItem(STORE_KEY) ?? localStorage.getItem("koin.transactions.v1");
    const data = raw === null ? [] : JSON.parse(raw);
    const book = convertGroupTags(readBook(data));
    const appliedBatches = data.appliedBatches ?? [];
    if (!Array.isArray(appliedBatches) || appliedBatches.some(id => typeof id !== "string")) throw new Error("批次记录无效");
    if (book.invalid) return { raw, error: `有 ${book.invalid} 条记录无法读取。` };
    saved = { groups: book.groups, appliedBatches, transactions: book.transactions.filter(item => !item.id.startsWith("demo-")) };
  } catch {
    return { raw, error: raw === null ? "暂时无法访问本机存储。" : "文件格式异常，或当前版本不支持这份账本。" };
  }
  if (isTauri()) {
    try {
      const files = await invoke<[string,string][]>("list_prepared_books");
      const result = mergePrepared(saved, files);
      if (result.ledger !== saved) {
        // 数据和批次一起落盘，删除过的账单不会因为重启又被添加。
        const current = localStorage.getItem(STORE_KEY) ?? localStorage.getItem("koin.transactions.v1");
        if (current !== raw) return { raw, error: "另一个窗口更新了账本，请重新读取。" };
        localStorage.setItem(STORE_KEY, localBook(result.ledger));
        const message = `已自动导入 ${result.added} 笔，更正 ${result.updated} 笔`;
        const warning = result.conflicts ? `${result.conflicts} 笔更正与本机记录不符或缺少原单，已跳过。` : "";
        return { saved: result.ledger, message, warning };
      }
    } catch {
      return { saved, warning: "本次自动导入未完成，原账本已保留。请检查导入文件和存储空间后重启。" };
    }
  }
  return { saved };
}

function downloadBook(items: Transaction[], fileName: string, groups: PurposeGroup[]) {
  return downloadJson(fileName, JSON.stringify(createBook(items, groups), null, 2));
}

async function downloadJson(fileName: string, content: string): Promise<boolean> {
  if (isTauri()) return invoke<boolean>("save_book_json", { fileName, content });
  const blob = new Blob([content], { type: "application/json;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  return true;
}

function StorageRecovery({ content, readError, retry }: { content: string | null; readError?: string; retry: () => void }) {
  const [message, setMessage] = useState("");
  async function exportCopy() {
    if (content === null) return;
    try {
      const name = readError ? "账本原文" : "未保存的整本账本";
      if (await downloadJson(`Koin_${name}_${dateNow()}.json`, content)) setMessage("已导出，请妥善保管文件。");
    } catch {
      setMessage("导出失败，请换一个有写入权限的位置重试。");
    }
  }
  return <main className="storage-recovery">
    <section className="panel" role="alert">
      <h1>{readError ? "无法完整读取账本" : "最近的修改还没保存"}</h1>
      <p>{readError ? `${readError}已暂停自动保存，原账本未被覆盖。` : "本机存储空间不足或暂时不可用。请先导出包含本次修改的整本账本，关闭窗口会丢失未保存的修改。"}</p>
      {readError && <p>{content === null ? "请检查本机存储权限后重试。" : "请先导出账本原文，再检查文件或使用更新版本打开。"}</p>}
      <div>
        {content !== null && <button className="primary" onClick={exportCopy}>{readError ? "导出账本原文" : "导出整本账本"}</button>}
        <button className="secondary" onClick={() => {
          try { retry(); } catch { setMessage("仍然无法保存，请先导出并检查存储空间和权限。"); }
        }}>{readError ? "重新读取" : "重试保存"}</button>
      </div>
      {message && <p role="status">{message}</p>}
    </section>
  </main>;
}

function initials(value: string) {
  return value.slice(0, 1) || "账";
}

export default function KoinApp({ initial }: { initial: Awaited<ReturnType<typeof loadSaved>> }) {
  if (initial.error !== undefined) return <StorageRecovery content={initial.raw} readError={initial.error} retry={() => window.location.reload()} />;
  return <Ledger saved={initial.saved} message={initial.message} warning={initial.warning} />;
}

function Ledger({ saved, message, warning }: { saved: LocalLedger; message?: string; warning?: string }) {
  const [saveFailed, setSaveFailed] = useState(false);
  const [transactions, setTransactions] = useState<Transaction[]>(saved.transactions);
  const [groups, setGroups] = useState<PurposeGroup[]>(saved.groups);
  const [month, setMonth] = useState(() => {
    const latest = [...saved.transactions.map((item) => item.date.slice(0, 7)), ...saved.groups.map((group) => group.month)].sort().at(-1);
    return latest ?? monthNow();
  });
  const [view, setView] = useState<View>("overview");
  const [platform, setPlatform] = useState("花呗");
  const [period, setPeriod] = useState<PaymentPeriod>("statement");
  const [detailFilter, setDetailFilter] = useState<DetailFilter>({});
  const [importOpen, setImportOpen] = useState(false);
  const [editing, setEditing] = useState<Transaction | null | undefined>(undefined);
  const [toast, setToast] = useState(message ?? "");
  const [fontSize, setFontSize] = useState(loadFontSize);
  const [returnPoint, setReturnPoint] = useState<{ month: string; top: number; button: HTMLButtonElement } | null>(null);

  useEffect(() => {
    document.documentElement.style.setProperty("--font-scale", String(fontSize / 100));
    try { localStorage.setItem(FONT_KEY, String(fontSize)); } catch { /* 字号仍在本次会话生效。 */ }
  }, [fontSize]);

  useEffect(() => {
    const header = document.querySelector(".topbar");
    if (!header) return;
    const observer = new ResizeObserver(() => document.documentElement.style.setProperty("--topbar-height", `${header.getBoundingClientRect().height}px`));
    observer.observe(header);
    return () => observer.disconnect();
  }, [saveFailed]);

  useEffect(() => {
    if (transactions === saved.transactions && groups === saved.groups) return;
    try { localStorage.setItem(STORE_KEY, localBook({ ...saved, transactions, groups })); }
    catch { queueMicrotask(() => setSaveFailed(true)); }
  }, [transactions, groups, saved]);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(""), 3200);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const activityNames = useMemo(() => [...new Set(transactions.flatMap(r => r.activity ? [r.activity] : []))].reverse(), [transactions]);
  function show(view: View) {
    setReturnPoint(null);
    setView(view);
    window.scrollTo({ top: 0, behavior: "auto" });
  }
  function moveToActivity(ids: string[], name: string) {
    setTransactions(old => assignActivity(old, ids, name));
    setToast(name ? `已将 ${ids.length} 笔放进「${name}」` : `已移出 ${ids.length} 笔，账单保留`);
  }

  function openStatement(row: Transaction, button: HTMLButtonElement) {
    setReturnPoint({ month, top: window.scrollY, button });
    setPlatform(paymentProvider(row) ?? "其他还款");
    setMonth(row.date.slice(0, 7));
    setPeriod("statement");
    setView("payments");
    window.scrollTo(0, 0);
  }

  function returnToDetails() {
    if (!returnPoint) return;
    setMonth(returnPoint.month);
    setView("details");
    setReturnPoint(null);
    requestAnimationFrame(() => {
      window.scrollTo(0, returnPoint.top);
      returnPoint.button.focus({ preventScroll: true });
    });
  }

  function openDetails(filter: DetailFilter = {}) {
    setReturnPoint(null);
    if (filter.day || filter.month) setMonth(filter.day?.slice(0, 7) ?? filter.month!);
    setDetailFilter(filter);
    setView("details");
    window.scrollTo({ top: 0, behavior: "auto" });
  }

  function save(item: Transaction) {
    setTransactions((currentItems) => editing ? currentItems.map((old) => old.id === item.id ? item : old) : [...currentItems, item]);
    setEditing(undefined);
    if (!editing || editing.date !== item.date) setMonth(item.date.slice(0, 7));
    setToast(editing ? "记录已更新" : "已补记一笔");
  }

  function remove(id: string) {
    if (!window.confirm("确定删除这条记录吗？它的关联记录会保留并解除与它的关联。")) return;
    setTransactions((currentItems) => deleteTransaction(currentItems, id));
    setEditing(undefined);
    setToast("记录已删除");
  }

  function completeImport(preview: ImportPreview) {
    const result = applyImport(transactions, preview);
    setGroups((currentGroups) => mergeGroups(currentGroups, preview.groups));
    setTransactions(result.transactions);
    if (preview.months.length) setMonth(preview.months.at(-1)!);
    setImportOpen(false);
    show("overview");
    setToast(`新增 ${result.added} 条${result.updated ? `，更正 ${result.updated} 条` : ""}，跳过重复 ${preview.duplicates} 条${result.conflicts ? `；${result.conflicts} 条与本机修改冲突，已保留本机内容` : ""}`);
  }

  if (saveFailed) {
    const content = JSON.stringify(createBook(transactions, groups));
    return <StorageRecovery content={content} retry={() => {
      localStorage.setItem(STORE_KEY, localBook({ ...saved, transactions, groups }));
      setSaveFailed(false);
    }} />;
  }

  const navigation = <>
    <Nav active={view === "overview"} icon="◫" label="概览" onClick={() => show("overview")} />
    <Nav active={view === "details"} icon="≡" label="明细" onClick={returnPoint ? returnToDetails : () => openDetails({ month })} />
    <Nav active={view === "payments"} icon="payments" label="月付" onClick={() => show("payments")} />
    <Nav active={view === "activities"} icon="activity" label="活动" onClick={() => show("activities")} />
    <Nav active={view === "data"} icon="↧" label="数据" onClick={() => show("data")} />
  </>;
  return <div className="app-shell">
    <aside className="sidebar">
      <div className="brand"><span className="brand-mark">K</span><span>Koin</span></div>
      <nav aria-label="主导航">{navigation}</nav>
      <p className="local-note">账本保存在本机，可在「数据」里备份。</p>
    </aside>

    <main>
      <header className="topbar">
        <div className="mobile-brand"><span className="brand-mark">K</span>Koin</div>
        <div className="month-switcher">
          <button onClick={() => setMonth(shiftMonth(month, -1))} aria-label="上个月">‹</button>
          <label><span>当前月份</span><input aria-label="选择月份" type="month" value={month} onChange={(event) => { if (event.target.value) setMonth(event.target.value); }} /></label>
          <button onClick={() => setMonth(shiftMonth(month, 1))} aria-label="下个月">›</button>
        </div>
        <div className="top-actions"><label className="font-size-control">字号<select aria-label="字体大小" value={fontSize} onChange={(event) => setFontSize(Number(event.target.value))}>{FONT_SIZES.map((size) => <option key={size} value={size}>{size}%</option>)}</select></label>
          <button className="secondary more-tools" popoverTarget="ledger-menu">更多 <span aria-hidden="true">⌄</span></button>
          <div id="ledger-menu" popover="auto">
            <button popoverTarget="ledger-menu" popoverTargetAction="hide" onClick={() => setEditing(null)}>补记一笔</button>
            <button popoverTarget="ledger-menu" popoverTargetAction="hide" onClick={() => setImportOpen(true)}>导入 JSON</button>
          </div>
        </div>
      </header>
      {warning && <p className="import-warning" role="alert">{warning}</p>}

      <div className="content">
        {view === "payments" && <PaymentBook key={month + platform + period} items={transactions} month={month} platform={platform}
          period={period} onPeriod={setPeriod} onPlatform={setPlatform} onEdit={setEditing} onReturn={returnPoint ? returnToDetails : undefined} />}
        {view === "overview" && <Overview all={transactions} month={month} onImport={() => setImportOpen(true)} onEdit={setEditing} onActivities={() => show("activities")} onDetails={(filter = {}) => openDetails({ month, ledger: "personal", ...filter })} />}
        {view === "activities" && <Activities items={transactions} month={month} onEdit={setEditing} onOpen={activity => openDetails({ activity })} onBrowse={() => openDetails({ month })} onRename={(name, next) => moveToActivity(transactions.filter(item => item.activity === name).map(item => item.id), next)} />}
        {(view === "details" || returnPoint) && <Activity mode={returnPoint ? "hidden" : "visible"}>
        <Details key={JSON.stringify(detailFilter)} onActivity={moveToActivity} activityNames={activityNames} onStatement={openStatement} items={transactions} groups={groups} month={returnPoint?.month ?? month} onMonthVisible={setMonth} initialFilter={detailFilter} onEdit={row => setEditing(transactions.find(item => item.id === row.id))} onCounted={(ids, counted) => {
          setTransactions((old) => setCounted(old, ids, counted));
          setToast(counted ? "已恢复计入统计" : "已设为不计入统计");
        }} onLink={(ids, parentId, relation) => {
          setTransactions(linkTransactions(transactions, ids, parentId, relation, null));
          setToast(`已关联 ${ids.length} 条${RELATION_NAMES[relation]}记录`);
        }} onDetach={(ids) => {
          setTransactions((old) => detachTransactions(old, ids));
          setToast("已解除关联，账单内容保持不变");
        }} onGroupSave={(group, ids = []) => {
          const previous = groups.find((item) => item.id === group.id);
          setGroups((old) => old.some((item) => item.id === group.id) ? old.map((item) => item.id === group.id ? group : item) : [...old, group]);
          setTransactions((old) => previous ? renameMonthlyTag(old, previous.name, group.name, group.month) : setTags(old, ids, group.name));
          setToast(previous ? "标签名称已更新" : ids.length ? "已创建标签，并标记已选账单" : "标签已创建");
        }} onGroupDelete={(id) => {
          const group = groups.find((item) => item.id === id);
          if (!group || !window.confirm(`删除 ${group.month} 的「${group.name}」标签？账单保留，只移除这个月的标签。`)) return;
          setGroups((old) => old.filter((group) => group.id !== id));
          setTransactions((old) => setTags(old, old.map((item) => item.id), group.name, true, group.month));
        }} onTag={(ids, tag, remove = false) => { setTransactions((old) => setTags(old, ids, tag, remove)); setToast(remove ? "标签已移除" : "标签已添加"); }} />
        </Activity>}
        {view === "data" && <DataView key={month} items={transactions} groups={groups} month={month} onImport={() => setImportOpen(true)} onClear={() => {
          if (!window.confirm("确定清空本机账本吗？建议先导出整本备份，此操作无法撤销。")) return;
          setTransactions([]); setGroups([]); setToast("账本已清空");
        }} onExport={(count) => setToast(`已导出 ${count} 条记录`)} />}
      </div>
    </main>

    <nav className="mobile-nav" aria-label="移动端导航">{navigation}</nav>

    {importOpen && <ImportDialog existing={transactions} groups={groups} onClose={() => setImportOpen(false)} onComplete={completeImport} />}
    {editing !== undefined && <Editor activityNames={activityNames} key={editing?.id ?? "new"} initial={editing} month={month} onClose={() => setEditing(undefined)} onSave={save} onDelete={editing ? () => remove(editing.id) : undefined} />}
    {toast && <div className="toast" role="status">{toast}</div>}
  </div>;
}

function Nav({ active, icon, label, onClick }: { active: boolean; icon: string; label: string; onClick: () => void }) {
  const paths: Record<string, string> = {
    "◫": "M3 3h7v9H3zM14 3h7v5h-7zM3 16h7v5H3zM14 12h7v9h-7z",
    "≡": "M5 3h14v18l-3.5-2-3.5 2-3.5-2L5 21zM9 8h6m-6 4h5",
    payments: "M3 5h18v14H3zM3 10h18M7 15h4",
    activity: "M3 8V6a2 2 0 0 1 2-2h5l2 3h7a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8zm1 2h16",
    "↧": "M4 6a8 3 0 1 0 16 0 8 3 0 1 0-16 0v12a8 3 0 0 0 16 0V6M4 12a8 3 0 0 0 16 0",
  };
  return <button className={`nav-item${active ? " active" : ""}`} aria-current={active ? "page" : undefined} onClick={onClick}><svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" strokeLinecap="round"><path d={paths[icon]} /></svg><span>{label}</span></button>;
}

function BillSearch({ query, hasSelection, onSearch }: { query: string; hasSelection: boolean; onSearch: (query: string) => void }) {
  const [draft, setDraft] = useState(query);
  const [previousQuery, setPreviousQuery] = useState(query);
  const input = useRef<HTMLInputElement>(null);
  if (previousQuery !== query) { setPreviousQuery(query); setDraft(query); }
  return <form className="bill-search" role="search" onSubmit={(event) => { event.preventDefault(); onSearch(draft.trim()); }}><input ref={input} type="search" aria-label="搜索账单" placeholder="搜索姓名、用途、商家" value={draft} onChange={(event) => { setDraft(event.target.value); if (!event.target.value) onSearch(""); }} /><button className="secondary" type="submit">搜索</button><button className="secondary" type="button" aria-label="清空搜索" title="清空搜索并取消全部勾选" disabled={!draft && !query && !hasSelection} onClick={() => { setDraft(""); onSearch(""); input.current?.focus(); }}>清空</button></form>;
}

function toolsHeight() {
  const tools = document.querySelector(".detail-tools");
  return tools ? parseFloat(getComputedStyle(tools).top) + tools.getBoundingClientRect().height : 0;
}

function ledgerHeaderOffset(target: HTMLElement) {
  const monthHeader = target.closest(".month-ledger")?.querySelector(".month-context");
  const monthHeight = monthHeader && getComputedStyle(monthHeader).position === "sticky" ? monthHeader.getBoundingClientRect().height : 0;
  return toolsHeight() + monthHeight + 8;
}

function Details({ onStatement, items, onActivity, activityNames, groups, month, onMonthVisible, initialFilter, onEdit, onCounted, onLink, onDetach, onGroupSave, onGroupDelete, onTag }: {
  onActivity: (ids: string[], name: string) => void;
  activityNames: string[];
  onStatement: (row: Transaction, button: HTMLButtonElement) => void;
  items: Transaction[]; groups: PurposeGroup[]; month: string; initialFilter: DetailFilter;
  onMonthVisible: (month: string) => void;
  onEdit: (item: Transaction) => void;
  onCounted: (ids: string[], counted: boolean) => void;
  onLink: (ids: string[], parentId: string, relation: LinkKind) => void;
  onDetach: (ids: string[]) => void;
  onGroupSave: (group: PurposeGroup, ids?: string[]) => void; onGroupDelete: (id: string) => void;
  onTag: (ids: string[], tag: string, remove?: boolean) => void;
}) {
  const [query, setQuery] = useState("");
  const [activity, setActivity] = useState(initialFilter.activity ?? "");
  const [activityIds, setActivityIds] = useState<string[]>([]);
  const [ledger, setLedger] = useState<LedgerView>(initialFilter.ledger ?? "all");
  const [tagMonths, setTagMonths] = useState<Set<string>>(new Set());
  const [category, setCategory] = useState(initialFilter.category ?? "");
  const [merchant, setMerchant] = useState(initialFilter.merchant ?? "");
  const [tag, setTag] = useState(initialFilter.tag ?? "");
  const [monthTags, setMonthTags] = useState<Record<string, string>>({});
  const [managedTheme, setManagedTheme] = useState({ month: "", name: "" });
  const [source, setSource] = useState("");
  const [scope, setScope] = useState<"month" | "day" | "range" | "all">(initialFilter.day ? "day" : initialFilter.month ? "month" : "all");
  const [start, setStart] = useState(`${month}-01`);
  const [end, setEnd] = useState(monthEnd(month));
  const [day, setDay] = useState(initialFilter.day ?? `${month}-01`);
  const [jumpDate, setJumpDate] = useState<string | null>(null);
  const [activeDate, setActiveDate] = useState("");
  const [dateMessage, setDateMessage] = useState("");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [expandedRelations, setExpandedRelations] = useState<Set<string>>(new Set());
  const [linkRequest, setLinkRequest] = useState<{ ids: string[]; parentId: string } | null>(null);
  const relations = useMemo(() => detailRelations(items), [items]);
  const [groupName, setGroupName] = useState("");
  const [groupMonth, setGroupMonth] = useState("");
  const [editingGroup, setEditingGroup] = useState<string | null>(null);
  const [groupError, setGroupError] = useState("");
  const [toolPanel, setToolPanel] = useState<"filters" | "group" | "manage" | null>(null);
  const [contextMenu, setContextMenu] = useState<{ id: string; x: number; y: number; showGroups: boolean } | null>(null);
  const menu = useRef<HTMLDivElement>(null);
  const menuOrigin = useRef<HTMLButtonElement | null>(null);
  const [dragOver, setDragOver] = useState<string | null>(null);
  const [dropRecordId, setDropRecordId] = useState<string | null>(null);
  const [dragged, setDragged] = useState<{ ids: string[]; title: string } | null>(null);
  const dragPreview = useRef<HTMLDivElement>(null);
  const pointerDrag = useRef<{ ids: string[]; title: string; pointerId: number; x: number; y: number; currentX: number; currentY: number; moved: boolean } | null>(null);
  const timeline = useRef<HTMLDivElement>(null);
  const searchTools = useRef<HTMLDivElement>(null);
  const visibleMonth = useRef<string | null>(null);
  const userScrolling = useRef(false);
  const [dateMonth, setDateMonth] = useState(month);
  if (dateMonth !== month) {
    setDateMonth(month);
    if (scope === "range") setScope("month");
    const nextDay = `${month}-${day.slice(8) || "01"}`;
    setDay(nextDay > monthEnd(month) ? monthEnd(month) : nextDay);
    setStart(`${month}-01`);
    setEnd(monthEnd(month));
    if (scope !== "all") setDateMessage("");
  }
  function syncDateMonth(date: string) {
    if (!date) return;
    const next = date.slice(0, 7);
    setDateMonth(next);
    onMonthVisible(next);
  }
  function changeScope(next: typeof scope) {
    setScope(next);
    setDateMessage("");
    if (next === "day") syncDateMonth(day);
    if (next === "range") syncDateMonth(start);
  }
  function changeDay(date: string) {
    setDay(date);
    setDateMessage("");
    if (scope === "day") {
      if (date && !date.startsWith(month)) {
        setStart(`${date.slice(0, 7)}-01`);
        setEnd(monthEnd(date.slice(0, 7)));
      }
      syncDateMonth(date);
    }
  }
  function changeStart(date: string) {
    setStart(date);
    if (date && !date.startsWith(month)) setDay(date);
    syncDateMonth(date);
  }
  const validRange = scope === "range" ? Boolean(start && end && start <= end) : scope !== "day" || Boolean(day);
  const scopeStart = scope === "all" ? undefined : scope === "month" ? `${month}-01` : scope === "day" ? day : start;
  const scopeEnd = scope === "all" ? undefined : scope === "month" ? monthEnd(month) : scope === "day" ? day : end;
  const visibleGroups = useMemo(() => validRange ? groupsInRange(groups, scopeStart?.slice(0, 7), scopeEnd?.slice(0, 7)) : [], [groups, scopeStart, scopeEnd, validRange]);
  const ledgerItems = useMemo(() => ledgerRows(items, ledger), [items, ledger]);
  const scoped = useMemo(() => validRange ? filterTransactions(ledgerItems, { start: scopeStart, end: scopeEnd }) : [], [ledgerItems, scopeStart, scopeEnd, validRange]);
  const totalName = ledger === "all" ? "按流水日净支出" : ledger === "work" ? "票据报销" : ledgerNames[ledger];
  const totalText = (rows: Transaction[]) => `${totalName} ¥${yuan(viewTotal(rows, ledger))}`;
  const categories = useMemo(() => [...new Set(scoped.map((item) => item.category))].sort(), [scoped]);
  const merchants = useMemo(() => [...new Set(scoped.map((item) => item.merchant))].sort(), [scoped]);
  const tags = useMemo(() => [...new Set([...scoped.flatMap((item) => item.tags ?? []), ...visibleGroups.map((group) => group.name)])].sort(), [scoped, visibleGroups]);
  const sources = useMemo(() => [...new Set(scoped.flatMap(transactionSources))].sort(), [scoped]);
  const filtered = useMemo(() => filterTransactions(scoped, { query, category, merchant, source }).filter(item => !activity || item.activity === activity), [scoped, query, category, merchant, source, activity]);
  const globallyFiltered = useMemo(() => filtered.filter((item) => !tag || item.tags?.includes(tag)), [filtered, tag]);
  const tagSummaries = useMemo(() => monthlyTagThemes(globallyFiltered, visibleGroups, rows => viewTotal(rows, ledger)), [globallyFiltered, visibleGroups, ledger]);
  const monthlyRecords = useMemo(() => {
    const months = new Map<string, Transaction[]>();
    for (const item of globallyFiltered) {
      const month = item.date.slice(0, 7);
      if (!months.has(month)) months.set(month, []);
      months.get(month)!.push(item);
    }
    return months;
  }, [globallyFiltered]);
  const visible = useMemo(() => globallyFiltered.filter((item) => {
    const name = monthTags[item.date.slice(0, 7)];
    return !name || item.tags?.includes(name);
  }).sort((a, b) => b.date.localeCompare(a.date) || a.id.localeCompare(b.id)), [globallyFiltered, monthTags]);
  const bundles = useMemo(() => refundBundles(visible, relations, ledger), [visible, relations, ledger]);
  const [selectionResults, setSelectionResults] = useState(visible);
  const matchedSelection = visible.filter((item) => selected.has(item.id));
  // 主动勾选关联组可跨越筛选范围，筛选结果变更后收回隐藏的勾选。
  if (selectionResults !== visible) {
    setSelectionResults(visible);
    if (matchedSelection.length !== selected.size) setSelected(new Set(matchedSelection.map((item) => item.id)));
  }
  const selectedItems = items.filter((item) => selected.has(item.id));
  const outsideCount = selectedItems.length - matchedSelection.length;
  const activityRecords = activityIds.map(id => relations.byId.get(id)!).filter(Boolean);
  const selectedTags = [...new Set(selectedItems.flatMap((item) => item.tags ?? []))].sort();
  const themeMonth = groupMonth || (scope === "month" ? month : scope === "day" ? day.slice(0, 7) : scope === "range" ? start.slice(0, 7) : selectedItems[0]?.date.slice(0, 7) || month);
  const timelineMonths = useMemo(() => [...monthlyRecords.keys()].sort().reverse(), [monthlyRecords]);
  const firstTimelineMonth = timelineMonths[0];
  const canExclude = selectedItems.some(item => item.kind !== "repayment" && counts(item));
  const canRestore = selectedItems.some((item) => item.kind !== "repayment" && !counts(item));
  const filterCount = [source, category, merchant, tag, activity].filter(Boolean).length;
  const currentTheme = monthTags[month] || tag;
  const hasMonthFilter = Object.values(monthTags).some(Boolean);
  const direct = scope === "day" || !!query || !!filterCount || hasMonthFilter || (ledger !== "all" && ledger !== "personal");
  const foldContext = JSON.stringify([ledger, scope, query, category, merchant, activity, tag, source, monthTags]);
  const folds = useFolds(foldContext, direct ? "expand" : "day");
  const contextItem = items.find((item) => item.id === contextMenu?.id);
  const contextTag = (contextItem && monthTags[contextItem.date.slice(0, 7)]) || tag;
  function foldedIds(id: string) {
    const group = bundles.get(id);
    return group?.folded && group.order.id === id && !expandedRelations.has(id) ? group.records.map(r => r.id) : [id];
  }
  function actionIds(id: string) {
    const ids = foldedIds(id);
    return ids.every(value => selected.has(value)) ? contextTransactionIds(items, selected, id) : ids;
  }
  const contextIds = contextItem ? actionIds(contextItem.id) : [];
  const contextRecords = contextIds.map((id) => relations.byId.get(id)!);
  const contextAllSelected = contextIds.every(id => selected.has(id));
  const contextHasCounted = contextRecords.some(item => item.kind !== "repayment" && counts(item));
  const contextHasExcluded = contextRecords.some((item) => item.kind !== "repayment" && !counts(item));
  const movingIds = useMemo(() => new Set(dragged?.ids), [dragged]);
  const dropTarget = dragOver;
  const dropRecord = relations.byId.get(dropRecordId ?? "");

  useLayoutEffect(() => {
    for (const ledger of timeline.current?.querySelectorAll<HTMLElement>(".month-ledger") ?? []) {
      const strip = ledger.querySelector<HTMLElement>(".theme-strip");
      const name = monthTags[ledger.dataset.month!];
      if (strip && !name) { strip.scrollLeft = 0; continue; }
      const button = [...(strip?.querySelectorAll<HTMLElement>("[data-tag-name]") ?? [])].find((item) => item.dataset.tagName === name);
      if (!strip || !button) continue;
      const bounds = strip.getBoundingClientRect();
      const rect = button.getBoundingClientRect();
      const delta = rect.left < bounds.left ? rect.left - bounds.left : rect.right > bounds.right ? rect.right - bounds.right : 0;
      if (delta) strip.scrollLeft += delta;
    }
  }, [monthTags, tagSummaries]);

  function positionDragPreview(x: number, y: number) {
    if (!dragPreview.current) return;
    const left = Math.max(12, Math.min(x + 16, window.innerWidth - Math.min(260, window.innerWidth - 24) - 12));
    const top = Math.max(12, Math.min(y + 16, window.innerHeight - 108));
    dragPreview.current.style.transform = `translate3d(${left}px, ${top}px, 0)`;
  }

  useLayoutEffect(() => {
    const drag = pointerDrag.current;
    if (dragged && drag) positionDragPreview(drag.currentX, drag.currentY);
  }, [dragged]);

  useLayoutEffect(() => {
    if (!contextMenu || !menu.current) return;
    const bounds = menu.current.getBoundingClientRect();
    const x = Math.max(12, Math.min(contextMenu.x, window.innerWidth - bounds.width - 12));
    const y = Math.max(12, Math.min(contextMenu.y, window.innerHeight - bounds.height - 12));
    if (x !== contextMenu.x || y !== contextMenu.y) setContextMenu({ ...contextMenu, x, y });
    menu.current.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus();
  }, [contextMenu]);

  useEffect(() => {
    if (!contextMenu) return;
    function dismiss(event: Event) { if (!(event.target instanceof Node) || !menu.current?.contains(event.target)) setContextMenu(null); }
    function escape(event: KeyboardEvent) { if (event.key === "Escape") { event.preventDefault(); setContextMenu(null); menuOrigin.current?.focus(); } }
    function close() { setContextMenu(null); }
    window.addEventListener("pointerdown", dismiss);
    window.addEventListener("scroll", dismiss, true);
    window.addEventListener("resize", close);
    window.addEventListener("blur", close);
    window.addEventListener("keydown", escape);
    return () => {
      window.removeEventListener("pointerdown", dismiss);
      window.removeEventListener("scroll", dismiss, true);
      window.removeEventListener("resize", close);
      window.removeEventListener("blur", close);
      window.removeEventListener("keydown", escape);
    };
  }, [contextMenu]);

  useLayoutEffect(() => {
    const observer = new ResizeObserver((entries) => {
      for (const { target } of entries) {
        if (target === searchTools.current) target.closest<HTMLElement>(".details-page")?.style.setProperty("--detail-tools-height", `${target.getBoundingClientRect().height}px`);
        const ledger = target.closest<HTMLElement>(".month-ledger");
        ledger?.style.setProperty("--ledger-month-height", `${target.getBoundingClientRect().height}px`);
      }
    });
    if (searchTools.current) observer.observe(searchTools.current);
    for (const header of timeline.current?.querySelectorAll(".month-context") ?? []) observer.observe(header);
    return () => observer.disconnect();
  }, [timelineMonths]);

  useEffect(() => {
    if (jumpDate) { visibleMonth.current = month; return; }
    if (scope !== "all" || visibleMonth.current === month) return;
    const firstVisit = visibleMonth.current === null;
    visibleMonth.current = month;
    userScrolling.current = false;
    if (firstVisit && month === firstTimelineMonth) return;
    const target = [...(timeline.current?.querySelectorAll<HTMLElement>("[data-month]") ?? [])].find((section) => section.dataset.month === month);
    if (target) window.scrollTo({ top: Math.max(0, window.scrollY + target.getBoundingClientRect().top - toolsHeight() - 8), behavior: "auto" });
  }, [month, scope, firstTimelineMonth, jumpDate]);

  useEffect(() => {
    if (!jumpDate) return;
    const frame = requestAnimationFrame(() => {
    const located = closestLedgerDate(visible.map((item) => item.date), jumpDate);
    if (located && (folds.collapsed(located.slice(0, 7)) || folds.collapsed(located))) {
      folds.reveal(located);
      return;
    }
    const target = [...(timeline.current?.querySelectorAll<HTMLElement>("[data-date]") ?? [])].find((row) => row.dataset.date === located);
    if (target && located) {
      userScrolling.current = false;
      const offset = ledgerHeaderOffset(target);
      visibleMonth.current = located.slice(0, 7);
      onMonthVisible(located.slice(0, 7));
      window.scrollTo({ top: Math.max(0, window.scrollY + target.getBoundingClientRect().top - offset), behavior: "auto" });
      setActiveDate(located);
      setDateMessage(located === jumpDate ? "" : `当天无匹配账单，已定位到 ${located}`);
    } else setDateMessage("当前筛选下没有可定位的账单");
    setJumpDate(null);
    });
    return () => cancelAnimationFrame(frame);
  }, [jumpDate, visible, onMonthVisible, folds]);

  useEffect(() => {
    let frame = 0;
    function updateDate() {
      frame = 0;
      const topbarHeight = toolsHeight();
      const sections = timeline.current?.querySelectorAll<HTMLElement>("[data-date], .month-ledger.is-collapsed") ?? [];
      for (const section of sections) {
        const rect = section.getBoundingClientRect();
        if (rect.bottom <= topbarHeight) continue;
        const marker = section.dataset.month ? (searchTools.current?.getBoundingClientRect().bottom ?? topbarHeight) : ledgerHeaderOffset(section);
        const currentMonth = section.dataset.month ?? section.dataset.date?.slice(0,7);
        if (rect.bottom > marker && currentMonth) {
          if (section.dataset.date) setActiveDate(section.dataset.date);
          if (scope === "all" && userScrolling.current && currentMonth !== visibleMonth.current) {
            visibleMonth.current = currentMonth;
            onMonthVisible(currentMonth);
          }
          break;
        }
      }
    }
    function onScroll() { if (!frame) frame = requestAnimationFrame(updateDate); }
    function allowScroll() { userScrolling.current = true; }
    function onPointerDown(event: globalThis.PointerEvent) {
      userScrolling.current = event.clientX >= document.documentElement.clientWidth;
    }
    function onKeyDown(event: KeyboardEvent) {
      if ((event.target as HTMLElement).closest("input,select,textarea")) return;
      if (["PageUp", "PageDown", "Home", "End", "ArrowUp", "ArrowDown", " "].includes(event.key)) allowScroll();
    }
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll);
    window.addEventListener("wheel", allowScroll, { passive: true });
    window.addEventListener("touchmove", allowScroll, { passive: true });
    window.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    frame = requestAnimationFrame(updateDate);
    return () => {
      window.removeEventListener("scroll", onScroll); window.removeEventListener("resize", onScroll);
      window.removeEventListener("wheel", allowScroll); window.removeEventListener("touchmove", allowScroll);
      window.removeEventListener("pointerdown", onPointerDown); window.removeEventListener("keydown", onKeyDown);
      cancelAnimationFrame(frame);
    };
  }, [scope, visible, onMonthVisible, folds]);

  function toggle(id: string) {
    const ids = foldedIds(id);
    setSelected(current => {
      const next = new Set(current);
      const remove = ids.every(value => current.has(value));
      for (const value of ids) {
        if (remove) next.delete(value);
        else next.add(value);
      }
      return next;
    });
  }
  function keepFoldPosition(mode: string) {
    const top = toolsHeight();
    const target = [...(timeline.current?.querySelectorAll<HTMLElement>(mode === "month"
      ? "[data-month]" : "[data-date], .month-ledger.is-collapsed") ?? [])]
      .find(node => node.getBoundingClientRect().bottom > (node.dataset.date ? ledgerHeaderOffset(node) : top));
    if (!target || target.getBoundingClientRect().top > innerHeight) return;
    userScrolling.current = false;
    const y = Math.max(target.dataset.date ? ledgerHeaderOffset(target) : top, target.getBoundingClientRect().top);
    requestAnimationFrame(() => {
      if (target.isConnected) window.scrollBy(0, target.getBoundingClientRect().top - y);
    });
  }
  function saveGroup(event: FormEvent) {
    event.preventDefault();
    const name = groupName.trim();
    if (!name) { setGroupError("请输入标签名称"); return; }
    const targetMonth = editingGroup ? groups.find((group) => group.id === editingGroup)!.month : themeMonth;
    if (!targetMonth || !validRange || (scope === "range" && (targetMonth < start.slice(0, 7) || targetMonth > end.slice(0, 7)))) { setGroupError("请选择查看范围内的月份"); return; }
    if (groups.some((group) => group.month === targetMonth && group.name === name && group.id !== editingGroup)) { setGroupError("这个月已存在同名标签主题"); return; }
    const id = editingGroup ?? crypto.randomUUID();
    onGroupSave({ id, name, month: targetMonth }, editingGroup ? [] : selectedItems.map((item) => item.id));
    if (editingGroup && tag === groups.find((group) => group.id === editingGroup)?.name) setTag(name);
    if (editingGroup && monthTags[targetMonth] === groups.find((group) => group.id === editingGroup)?.name) setMonthTags((old) => ({ ...old, [targetMonth]: name }));
    setEditingGroup(null); setGroupName(""); setGroupError("");
    setToolPanel(null);
  }
  function markCounted(ids: string[], value: boolean) {
    onCounted(ids.filter(id => relations.byId.get(id)?.kind !== "repayment"), value);
  }
  function batchAction(action: string) {
    const ids = selectedItems.map((item) => item.id);
    if (!ids.length) return;
    if (action === "remove-activity") { onActivity(selectedItems.filter(item => item.activity).map(item => item.id), ""); setSelected(new Set()); }
    else if (action === "exclude") markCounted(ids, false);
    else if (action === "restore") markCounted(ids, true);
  }
  function drop(event: DragEvent, name: string) {
    event.preventDefault(); setDragOver(null);
    try {
      const ids: unknown = JSON.parse(event.dataTransfer.getData("application/x-koin-transactions"));
      if (Array.isArray(ids) && ids.every((id) => typeof id === "string") && ids.length) onTag(ids, name);
    } catch { /* Ignore files and other external drag data. */ }
  }
  function pointerStart(event: PointerEvent<HTMLButtonElement>, item: Transaction) {
    if (event.button !== 0 || !event.isPrimary || pointerDrag.current) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    const ids = actionIds(item.id);
    pointerDrag.current = { ids, title: displayTransaction(item).title, pointerId: event.pointerId, x: event.clientX, y: event.clientY, currentX: event.clientX, currentY: event.clientY, moved: false };
  }
  function pointerMove(event: PointerEvent<HTMLButtonElement>) {
    const drag = pointerDrag.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    if (Math.hypot(event.clientX - drag.x, event.clientY - drag.y) < 6 && !drag.moved) return;
    if (!drag.moved) { drag.moved = true; setContextMenu(null); setDragged({ ids: drag.ids, title: drag.title }); }
    drag.currentX = event.clientX; drag.currentY = event.clientY;
    positionDragPreview(event.clientX, event.clientY);
    const folder = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>("[data-tag-name]");
    const row = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>("[data-record-id]");
    const targetId = row?.dataset.recordId;
    const recordTarget = linkTarget(drag.ids, targetId);
    setDropRecordId(recordTarget);
    setDragOver(recordTarget ? null : folder?.dataset.tagName ?? null);
    if (event.clientY < 100) { userScrolling.current = true; window.scrollBy(0, -30); }
    else if (event.clientY > window.innerHeight - 60) { userScrolling.current = true; window.scrollBy(0, 30); }
  }
  function linkTarget(ids: string[], targetId?: string) {
    const target = targetId && relations.byId.get(targetId);
    if (!target || target.kind === "repayment" || ids.includes(target.id)) return null;
    const rows = ids.map(id => relations.byId.get(id)!);
    return canGroup(rows, target) || canRelink(rows) ? target.id : null;
  }
  function pointerFinish(event: PointerEvent<HTMLButtonElement>, cancelled = false) {
    const drag = pointerDrag.current;
    if (!drag || drag.pointerId !== event.pointerId) return false;
    pointerDrag.current = null;
    setDragged(null); setDragOver(null); setDropRecordId(null);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
    const folder = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>("[data-tag-name]");
    const row = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>("[data-record-id]");
    const targetId = linkTarget(drag.ids, row?.dataset.recordId);
    if (!cancelled && drag.moved && targetId) {
      const target = relations.byId.get(targetId);
      if (target && canGroup(drag.ids.map(id => relations.byId.get(id)!), target)) setActivityIds([targetId, ...drag.ids]);
      else setLinkRequest({ ids: drag.ids, parentId: targetId });
    }
    else if (!cancelled && drag.moved && folder?.dataset.tagName) onTag(drag.ids, folder.dataset.tagName);
    return drag.moved;
  }
  function openContextMenu(event: MouseEvent<HTMLDivElement>, item: Transaction) {
    event.preventDefault();
    menuOrigin.current = event.currentTarget.querySelector<HTMLButtonElement>(".detail-select");
    const bounds = event.currentTarget.getBoundingClientRect();
    setContextMenu({ id: item.id, x: event.clientX || bounds.left + 20, y: event.clientY || bounds.top + 20, showGroups: false });
  }
  const rowProps = { selected, ledger, movingIds, dropRecordId, relations, expandedRelations, onExpandRelation: (id: string) => setExpandedRelations((old) => { const next = new Set(old); if (next.has(id)) next.delete(id); else next.add(id); return next; }), onStatement, bundles, onToggle: toggle, onEdit, onPointerStart: pointerStart, onPointerMove: pointerMove, onPointerFinish: pointerFinish, onContextMenu: openContextMenu };

  return <div className={`details-page${dragged ? " is-dragging" : ""}`}>
    {contextMenu && contextItem && <div ref={menu} className="bill-context-menu" role="menu" tabIndex={-1} aria-label="账单操作" style={{ left: contextMenu.x, top: contextMenu.y }} onContextMenu={(event) => event.preventDefault()} onKeyDown={(event) => {
      const buttons = [...(menu.current?.querySelectorAll<HTMLButtonElement>("button:not(:disabled)") ?? [])];
      const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
      if (["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) {
        event.preventDefault();
        const next = event.key === "Home" ? 0 : event.key === "End" ? buttons.length - 1 : (index + (event.key === "ArrowDown" ? 1 : -1) + buttons.length) % buttons.length;
        buttons[next]?.focus();
      } else if (event.key === "Tab") setContextMenu(null);
    }}>
      <div className="context-title">{contextIds.length > 1 ? `操作${contextAllSelected ? "已勾选的" : "同组的"} ${contextIds.length} 条账单` : displayTransaction(contextItem).title}</div>
      {contextMenu.showGroups ? <><button role="menuitem" onClick={() => setContextMenu({ ...contextMenu, showGroups: false })}>‹ 返回</button>{tags.map((name) => <button role="menuitem" key={name} onClick={() => { onTag(contextIds, name); setContextMenu(null); }}>#{name}</button>)}</> : <>
        <button role="menuitem" onClick={() => { if (contextAllSelected && contextIds.length > 1) setSelected((old) => new Set([...old].filter((id) => !contextIds.includes(id)))); else toggle(contextItem.id); setContextMenu(null); }}>{contextIds.length > 1 ? contextAllSelected ? "取消这些勾选" : "勾选这组" : selected.has(contextItem.id) ? "取消勾选" : "勾选这笔"}</button>
        <button role="menuitem" onClick={() => { onEdit(contextItem); setContextMenu(null); }}>{contextIds.length > 1 ? "编辑当前这笔" : "编辑账单"}</button>
        <button role="menuitem" onClick={() => { setActivityIds(contextIds); setContextMenu(null); }}>加入活动…</button>
        {canRelink(contextRecords) && <button role="menuitem" onClick={() => { setLinkRequest({ ids: contextIds, parentId: "" }); setContextMenu(null); }}>关联到其他账单…</button>}
        {relations.children.has(contextItem.id) && <button role="menuitem" onClick={() => { setSelected((old) => new Set([...old, ...relatedTransactions(relations, contextItem.id).map((item) => item.id)])); setContextMenu(null); }}>勾选关联组</button>}
        {contextRecords.some(hasLink) && <button role="menuitem" onClick={() => { onDetach(contextRecords.filter(hasLink).map(row => row.id)); setContextMenu(null); }}>解除关联</button>}
        {contextHasCounted && <button role="menuitem" onClick={() => { markCounted(contextIds, false); setContextMenu(null); }}>设为不计入</button>}
        {contextHasExcluded && <button role="menuitem" onClick={() => { markCounted(contextIds, true); setContextMenu(null); }}>恢复计入</button>}
        <button role="menuitem" aria-haspopup="menu" disabled={!tags.length} onClick={() => setContextMenu({ ...contextMenu, showGroups: true })}>添加标签 ›</button>
        {contextTag && contextRecords.some((item) => item.tags?.includes(contextTag)) && <button role="menuitem" onClick={() => { onTag(contextIds, contextTag, true); setContextMenu(null); }}>移除「{contextTag}」标签</button>}
      </>}
    </div>}
    {activityRecords.length > 0 && <ActivityPicker items={activityRecords} refunds={activityRefunds(items, activityIds)} names={activityNames} onClose={() => setActivityIds([])} onSave={(ids, name) => {
      onActivity(ids, name); setActivityIds([]); setSelected(new Set());
    }} />}
    {linkRequest && <LinkDialog items={items} request={linkRequest} onClose={() => setLinkRequest(null)} onLink={(parentId, relation) => { onLink(linkRequest.ids, parentId, relation); setExpandedRelations((old) => new Set([...old, parentId])); setLinkRequest(null); }} />}
    {dragged && <div ref={dragPreview} className="drag-preview" role="status"><strong>正在移动 {dragged.ids.length} 条账单</strong><span>{dragged.title}{dragged.ids.length > 1 ? ` 等 ${dragged.ids.length} 条` : ""}</span><small>{dropRecord ? canGroup(dragged.ids.map(id => relations.byId.get(id)!), dropRecord) ? "松开将这些消费放进同一活动" : `松开关联到「${displayTransaction(dropRecord).title}」` : dropTarget ? `松开添加「${dropTarget}」标签` : "拖到另一笔消费加入活动，或拖到标签上"}</small>{activeDate && <small>当前位置 {activeDate}</small>}</div>}
      <div className="detail-tools" ref={searchTools} aria-label="明细搜索栏">
        <h1>明细</h1>
        {selectedItems.length > 0 && <button className="primary put-activity" onClick={() => setActivityIds(selectedItems.map(row => row.id))}>加入活动 · {selectedItems.length}</button>}
        <select className="ledger-view" aria-label="统计范围" value={ledger} onChange={event => { setLedger(event.target.value as LedgerView); window.scrollTo(0,0); }}>{Object.entries(ledgerNames).map(([key,label]) => <option key={key} value={key}>{label}</option>)}</select>
        <BillSearch query={query} hasSelection={selectedItems.length > 0} onSearch={(value) => { if (query !== value) { userScrolling.current = false; window.scrollTo(0,0); } setQuery(value); if (!value) setSelected(new Set()); }} />
        <button className="secondary" aria-expanded={toolPanel === "filters"} aria-controls="detail-filter-options" onClick={() => { setToolPanel(toolPanel === "filters" ? null : "filters"); if (toolPanel !== "filters") window.scrollTo(0, 0); }}>筛选与整理{filterCount ? " (" + filterCount + ")" : ""}</button>
        {scope !== "day" && <FoldButtons folds={folds} months={timelineMonths.length > 1} onChange={keepFoldPosition} />}
      </div>
    <section className="detail-toolbar" aria-label="明细功能栏">
      <div id="detail-filter-options" className="tool-options" hidden={toolPanel !== "filters"}><div className="filters"><select aria-label="筛选活动" value={activity} onChange={event => setActivity(event.target.value)}><option value="">全部活动</option>{activityNames.map(name => <option key={name}>{name}</option>)}</select><select aria-label="筛选来源" value={source} onChange={(event) => setSource(event.target.value)}><option value="">全部来源</option>{sources.map((item) => <option key={item}>{item}</option>)}</select><select aria-label="筛选分类" value={category} onChange={(event) => setCategory(event.target.value)}><option value="">全部分类</option>{categories.map((item) => <option key={item}>{item}</option>)}</select><select aria-label="筛选商家" value={merchant} onChange={(event) => setMerchant(event.target.value)}><option value="">全部商家</option>{merchants.map((item) => <option key={item}>{item}</option>)}</select><select aria-label="筛选标签" value={tag} onChange={(event) => setTag(event.target.value)}><option value="">全部标签</option>{tags.map((item) => <option key={item}>{item}</option>)}</select></div></div>
      <div className="detail-utility">
        <div className="date-tools">
          <select aria-label="查看日期范围" value={scope} onChange={(event) => { changeScope(event.target.value as typeof scope); }}><option value="all">连续浏览</option><option value="month">当前月份</option><option value="day">指定日期</option><option value="range">日期范围</option></select>
          {scope === "range" ? <><input aria-label="查看起始日期" type="date" value={start} onInput={(event) => changeStart(event.currentTarget.value)} onChange={(event) => changeStart(event.target.value)} /><span>至</span><input aria-label="查看结束日期" type="date" value={end} onInput={(event) => setEnd(event.currentTarget.value)} onChange={(event) => setEnd(event.target.value)} /></> : (scope === "day" || toolPanel === "filters") && <input aria-label={scope === "day" ? "查看日期" : "定位日期"} title={scope === "day" ? "查看指定日期" : "选择要定位的日期"} type="date" value={day} onInput={(event) => { changeDay(event.currentTarget.value); }} onChange={(event) => { changeDay(event.target.value); }} />}
          {toolPanel === "filters" && scope !== "day" && scope !== "range" && <button className="secondary" disabled={!day} onClick={() => { setScope("all"); setJumpDate(day); }}>定位</button>}
        </div>
        <div className="tag-tools" hidden={toolPanel !== "filters" && !selectedItems.length}>
          <button className="secondary" onClick={() => { setEditingGroup(null); setGroupName(""); setGroupMonth(""); setGroupError(""); setToolPanel("group"); }}>＋ 新建标签</button>
          <button className="secondary" disabled={!currentTheme || !visibleGroups.some((group) => group.month === month && group.name === currentTheme)} onClick={() => { setManagedTheme({ month, name: currentTheme }); setToolPanel("manage"); }}>管理标签</button>
        </div>
        <section className="selection-tools" aria-label="勾选与批量操作">
          {selectedItems.length > 0 && <div className="selection-total" title={`已选记录合计 · ${totalName}`}><span>已选 {selectedItems.length} 条{outsideCount > 0 && `（含筛选外 ${outsideCount} 条）`}</span><strong>¥{yuan(viewTotal(selectedItems, ledger))}</strong></div>}
          <button className="secondary" disabled={!visible.length} title="只选中当前筛选结果，取消其他勾选" onClick={() => setSelected(new Set(visible.map((item) => item.id)))}>全选当前结果</button>
          {selectedItems.length > 0 && <>
          <button className="secondary" onClick={() => setSelected(new Set())}>全不选</button>

          <select aria-label="批量添加标签" value="" disabled={!selectedItems.length || !tags.length} onChange={(event) => onTag(selectedItems.map((item) => item.id), event.target.value)}><option value="">添加标签…</option>{tags.map((name) => <option value={name} key={name}>{name}</option>)}</select>
          <select aria-label="批量移除标签" title="只移除已勾选账单上的指定标签，保留其他标签和账单" value="" disabled={!selectedTags.length} onChange={(event) => onTag(selectedItems.map((item) => item.id), event.target.value, true)}><option value="">移除标签…</option>{selectedTags.map((name) => <option value={name} key={name}>{name}</option>)}</select>
          <select aria-label="批量操作" value="" disabled={!selectedItems.length} onChange={(event) => batchAction(event.target.value)}>
            <option value="">其他操作…</option>
            {selectedItems.some(row => row.activity) && <option value="remove-activity">移出活动</option>}
            <optgroup label="统计"><option value="exclude" disabled={!canExclude}>设为不计入</option><option value="restore" disabled={!canRestore}>恢复计入</option></optgroup>
          </select>
          </>}
        </section>
      </div>
      <div className="filter-summary"><span title={query ? `搜索条件：${query}` : undefined}>{activity && activity + " · "}{category && category + " · "}{tag && "#" + tag + " · "}{merchant && merchant + " · "}{visible.length} 条 · {totalText(visible)}</span>{(query || filterCount > 0 || hasMonthFilter || ledger !== "all") && <button onClick={() => { setLedger("all"); setActivity(""); setQuery(""); setCategory(""); setMerchant(""); setTag(""); setSource(""); setMonthTags({}); setSelected(new Set()); setDateMessage(""); }}>清除筛选</button>}{!validRange && <span role="alert">请选择有效的日期范围</span>}{dateMessage && <span role="status">{dateMessage}</span>}</div>
    </section>
    {toolPanel === "group" && <Modal title={editingGroup ? "标签改名" : "新建标签"} onClose={() => setToolPanel(null)}><form className="editor-form" onSubmit={saveGroup}>{!editingGroup && <label>主题月份<input aria-label="标签主题月份" type="month" value={themeMonth} onInput={(event) => setGroupMonth(event.currentTarget.value)} onChange={(event) => setGroupMonth(event.target.value)} /></label>}<label>标签名称<input aria-label="标签名称" maxLength={80} placeholder="例如：外卖、订阅" value={groupName} onChange={(event) => { setGroupName(event.target.value); setGroupError(""); }} /></label><p className="group-hint">{selectedItems.length && !editingGroup ? `创建后标记已选的 ${selectedItems.length} 条账单；` : ""}一次出差或旅行用活动归集。标签可横跨多个活动。</p>{groupError && <p className="import-error" role="alert">{groupError}</p>}<div className="modal-actions"><button className="secondary" type="button" onClick={() => setToolPanel(null)}>取消</button><button className="primary" type="submit">{editingGroup ? "保存名称" : selectedItems.length ? "创建并标记已选" : "创建标签"}</button></div></form></Modal>}
    {toolPanel === "manage" && <Modal title="管理标签" onClose={() => setToolPanel(null)}><div className="theme-manager"><strong>#{managedTheme.name}</strong><p className="group-hint">按月管理主题；改名或移除只影响对应月份的同名标签，账单会保留。</p>{visibleGroups.filter((group) => group.name === managedTheme.name && group.month === managedTheme.month).map((group) => <div className="theme-management" key={group.id}><span>{formatMonth(group.month)}</span><button className="secondary" onClick={() => { setEditingGroup(group.id); setGroupName(group.name); setGroupError(""); setToolPanel("group"); }}>改名</button><button className="secondary" onClick={() => onGroupDelete(group.id)}>删除标签</button></div>)}</div></Modal>}
    {visible.length > 0 && <span className="screen-reader-only" aria-label="当前浏览日期">{activeDate || visible[0].date}</span>}
    <div className="bill-timeline" ref={timeline}>{timelineMonths.map((timelineMonth) => {
      const allMonthly = monthlyRecords.get(timelineMonth) ?? [];
      const monthlyTag = monthTags[timelineMonth] ?? "";
      const monthly = allMonthly.filter((item) => !monthlyTag || item.tags?.includes(monthlyTag)).sort((a, b) => b.date.localeCompare(a.date) || a.id.localeCompare(b.id));
      const collapsed = folds.collapsed(timelineMonth);
      return <section className={`month-ledger${collapsed ? " is-collapsed" : ""}`} key={timelineMonth} data-month={timelineMonth} aria-label={formatMonth(timelineMonth) + "账单"}>
        <div className="month-context">
          <div className="month-heading"><h2><button className="ledger-fold" aria-expanded={!collapsed} aria-controls={`month-records-${timelineMonth}`} aria-label={`${collapsed ? "展开" : "收起"} ${formatMonth(timelineMonth)}账单`} onClick={() => { if (!collapsed) keepFoldPosition("month"); folds.toggle(timelineMonth); }}><span aria-hidden="true">{collapsed ? "▸" : "▾"}</span>{formatMonth(timelineMonth)}</button></h2>
            {!collapsed && <button className="tag-toggle" aria-expanded={tagMonths.has(timelineMonth)} onClick={() => setTagMonths(old => { const next = new Set(old); if (next.has(timelineMonth)) next.delete(timelineMonth); else next.add(timelineMonth); return next; })}>{monthlyTag ? "#" + monthlyTag : "标签"} {tagMonths.has(timelineMonth) ? "⌃" : "⌄"}</button>}
            <span>{monthly.length} 笔 · {totalText(monthly)}</span></div>
          {!collapsed && tagMonths.has(timelineMonth) && <section className="tag-themes" aria-label={formatMonth(timelineMonth) + "标签"}>
            <div className="theme-strip"><button className="theme-chip" aria-pressed={!monthlyTag} onClick={() => setMonthTags((old) => ({ ...old, [timelineMonth]: "" }))}><strong>全部</strong><span>{allMonthly.length} 条 · ¥{yuan(viewTotal(allMonthly, ledger))}</span></button>{(tagSummaries.get(timelineMonth) ?? []).map((theme) => <button key={theme.name} data-tag-name={theme.name} title={`#${theme.name} · ${theme.count} 条 · ${totalName} ¥${yuan(theme.total)}，只筛选本月，拖入账单添加标签`} className={"theme-chip" + (dragOver === theme.name ? " drag-over" : "")} aria-pressed={monthlyTag === theme.name} onClick={() => setMonthTags((old) => ({ ...old, [timelineMonth]: monthlyTag === theme.name ? "" : theme.name }))} onDragOver={(event) => { if (event.dataTransfer.types.includes("application/x-koin-transactions")) { event.preventDefault(); setDragOver(theme.name); } }} onDragLeave={() => setDragOver(null)} onDrop={(event) => drop(event, theme.name)}><strong>#{theme.name}</strong><span>{theme.count} · ¥{yuan(theme.total)}</span></button>)}</div>
            <button className="month-tag-action" aria-label={formatMonth(timelineMonth) + "新建标签"} title="在这个月新建标签" onClick={() => { setEditingGroup(null); setGroupName(""); setGroupMonth(timelineMonth); setGroupError(""); setToolPanel("group"); }}>＋</button>
            {monthlyTag && visibleGroups.some((group) => group.month === timelineMonth && group.name === monthlyTag) && <button className="month-tag-action" aria-label={formatMonth(timelineMonth) + "管理标签"} title="管理选中的本月标签" onClick={() => { setManagedTheme({ month: timelineMonth, name: monthlyTag }); setToolPanel("manage"); }}>⋯</button>}
          </section>}
        </div>
        <section id={`month-records-${timelineMonth}`} className="panel day-list" hidden={collapsed}>
          {!collapsed && (monthly.length
            ? <DailyList rows={monthly} folds={folds} label={totalName} total={rows => viewTotal(rows, ledger)}
                selected={selected} render={item => <BillEntry key={item.id} item={item} {...rowProps} />} />
            : <p className="month-empty">这个月没有匹配的账单，点击“全部”查看。</p>)}
        </section>
      </section>;
    })}{!timelineMonths.length && <section className="panel empty-state"><h2>当前没有匹配账单</h2><p>调整日期、标签或搜索条件后查看。</p></section>}</div>
  </div>;
}
type BillRowActions = {
  ledger: LedgerView;
  movingIds: Set<string>;
  dropRecordId: string | null;
  relations: ReturnType<typeof detailRelations>;
  bundles: ReturnType<typeof refundBundles>;
  expandedRelations: Set<string>;
  onExpandRelation: (id: string) => void;
  onStatement: (row: Transaction, button: HTMLButtonElement) => void;
  onToggle: (id: string) => void; onEdit: (item: Transaction) => void;
  onPointerStart: (event: PointerEvent<HTMLButtonElement>, item: Transaction) => void;
  onPointerMove: (event: PointerEvent<HTMLButtonElement>) => void;
  onPointerFinish: (event: PointerEvent<HTMLButtonElement>, cancelled?: boolean) => boolean;
  onContextMenu: (event: MouseEvent<HTMLDivElement>, item: Transaction) => void;
};

function BillEntry({ item, selected, ...actions }: BillRowActions & { item: Transaction; selected: Set<string> }) {
  const { relations, bundles, expandedRelations, onExpandRelation, onEdit } = actions;
  const bundle = bundles.get(item.id);
  if (bundle?.folded && item.id !== bundle.order.id) return null;
  const row = relations.byId.get(item.id)!;
  const order = bundle?.order ?? row;
  const entries = bundle?.records ?? [row];
  const parent = hasLink(order) ? relations.byId.get(order.parentId!) : undefined;
  const related = entries.flatMap(record => relations.children.get(record.id) ?? [])
    .filter(record => !entries.includes(record));
  const missing = hasLink(order) && !parent;
  const open = expandedRelations.has(row.id);
  const folded = bundle?.folded && !open;
  const status = !bundle ? "normal" : bundle.balance === 0 ? "full" : bundle.balance < 0 ? "over" : "partial";
  const label = bundle
    ? row !== order ? "原单 " + order.date.slice(5).replace("-", "/")
      : status === "full" ? "全额退回" : status === "over" ? "净退回" : "部分退款"
    : missing ? "原单未导入" : parent ? "主单 " + parent.date.slice(5).replace("-", "/")
    : related.length ? (related.every(child => child.relation === "attachment") ? "附属" : "关联") + " " + related.length + " 笔" : "";
  const badge = label && <button className="link-badge" aria-expanded={open}
    aria-label={(open ? "收起" : "展开") + " · " + label + " · " + displayTransaction(order).title}
    onClick={() => onExpandRelation(row.id)}>
    {label}{bundle?.folded && " · " + entries.length + " 笔"}
    <svg aria-hidden="true" width="13" height="13" viewBox="0 0 16 16"><path d="m4 6 4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>
  </button>;
  const detail = (record: Transaction, name: string) => <div className="link-event" key={record.id}>
    <time dateTime={record.date}>{transactionDate(record, row.date.slice(0,4))}</time>
    <span>{name} · {displayTransaction(record).title}{!counts(record) && " · 不计入"}</span>
    <b className={record.kind === "income" || record.kind === "refund" ? "positive" : ""}>{KIND_NAMES[record.kind]} ¥{yuan(record.amount)}</b>
    <button onClick={() => onEdit(record)} aria-label={"编辑 " + displayTransaction(record).title}>编辑</button>
  </div>;
  return <div className={label ? "bill-entry has-links" : "bill-entry"} data-link={label ? status : undefined}>
    <BillRow {...actions} item={item} badge={badge} selected={selected} group={folded ? bundle : undefined}
      time={bundle?.folded && open ? transactionDate(order, order.date.slice(0,4)) : undefined} />
    {open && label && <div className="link-body">
      {bundle && (bundle.folded
        ? entries.slice(1).map(refund => <BillRow key={refund.id} {...actions} item={refund}
            time={transactionDate(refund, order.date.slice(0,4))} selected={selected} />)
        : entries.map(record => detail(record, record === order ? "原单" : "到账")))}
      {bundle && <div className="link-net">
        <span>{formatMonth(order.date.slice(0,7))} · {bundle.balance < 0 ? "净退回" : "退款后"}{entries.some(t => !counts(t)) && "（含不计入流水）"}</span>
        <b>¥{yuan(Math.abs(bundle.balance) / 100)}</b>
        {entries.some(t => t.work) && <span>个人部分 ¥{yuan(bundle.personal / 100)}</span>}
      </div>}
      {missing && <p className="link-missing">主账单尚未导入</p>}
      {parent && detail(parent, "主单")}
      {related.map(child => detail(child, child.relation === "attachment" ? "附属" : "后续"))}
    </div>}
  </div>;
}

function BillRow({ item, selected, ledger, group, time, badge, relations, movingIds, dropRecordId, onToggle, onEdit, onStatement, onPointerStart, onPointerMove, onPointerFinish, onContextMenu }: BillRowActions & {
  item: Transaction; selected: Set<string>; group?: RefundBundle; time?: string; badge?: React.ReactNode;
}) {
  const display = displayTransaction(item);
  const original = relations.byId.get(item.id)!;
  const sources = transactionSources(item).join(" · ");
  const showPersonal = ledger === "personal" || ledger === "income";
  const amount = group ? (showPersonal ? group.personal : group.balance) / 100
    : showPersonal ? personalCents(item) / 100 : ledger === "covered" ? item.work!.covered : item.amount;
  const positive = amount < 0 || item.kind === "refund" || item.kind === "income";
  const checked = group ? group.records.every(r => selected.has(r.id)) : selected.has(item.id);
  const mixed = !checked && group?.records.some(r => selected.has(r.id));
  const title = group ? display.title + " 等 " + group.records.length + " 笔" : display.title;
  const suppressClick = useRef(false);
  return <div data-record-id={item.id} className={`detail-row${checked ? " is-selected" : ""}${!counts(item) && item.kind !== "repayment" ? " is-excluded" : ""}${movingIds.has(item.id) ? " is-moving" : ""}${dropRecordId === item.id ? " relation-drop-target" : ""}`} onContextMenu={(event) => onContextMenu(event, item)}>
    <button type="button" className="detail-select" aria-pressed={mixed ? "mixed" : checked} aria-label={`${checked ? "取消勾选" : "勾选"} ${title}`} onClick={(event) => {
      if (!suppressClick.current || event.detail === 0) onToggle(item.id);
      suppressClick.current = false;
    }} onPointerDown={(event) => { suppressClick.current = false; onPointerStart(event, item); }} onPointerMove={onPointerMove} onPointerUp={(event) => { suppressClick.current = onPointerFinish(event); }} onPointerCancel={(event) => { suppressClick.current = onPointerFinish(event, true); }}>
      <span className="drag-handle" aria-hidden="true">⠿</span>
      <span className="row-check" aria-hidden="true">{mixed ? "−" : checked && <svg width="14" height="14" viewBox="0 0 16 16" fill="none" focusable="false"><path d="M3 8 6 11 13 4" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg>}</span>
      <span className="detail-content">
        <span className="category-icon" style={{ color: CATEGORY_COLORS[item.category] ?? CATEGORY_COLORS.其他 }}>{initials(item.category)}</span>
        <span className="transaction-main"><strong className={display.isWechatTransfer ? "transfer-title" : undefined} title={display.title}>{display.title}</strong>
          <small className="row-meta">{time && time + " · "}{item.kind === "repayment" ? "还款 · 不计消费" : <>{item.category} · {group ? "退款后" : KIND_NAMES[item.kind]} · {sources}{!counts(item) && " · 不计入"}{original.date !== item.date && " · " + original.date + " 实际到账"}</>}</small>
          {!group && item.work && <small className="work-note">{item.kind === "income" ? "到账" : item.kind === "refund" ? "退回" : "实付"} ¥{yuan(item.amount)} · {item.kind === "income" ? "收回垫款" : "报销部分"} ¥{yuan(item.work.covered)} · {item.kind === "income" ? "实收补贴" : "个人部分"} ¥{yuan(personalCents(item) / 100)}</small>}
          {(item.activity || !!item.tags?.length) && <span className="tag-list">{item.activity && <em className="event-label">{item.activity}</em>}{item.tags?.map(name => <em key={name}>#{name}</em>)}</span>}
        </span>
      </span>
    </button>
    <div className="row-actions">
      {badge}
      {item.kind === "repayment" && <button className="view-statement" onClick={event => onStatement(original, event.currentTarget)}>查看账单</button>}
      <b className={"row-amount" + (positive ? " positive" : "")}>{!amount ? "" : positive ? "+ " : "− "}¥{yuan(Math.abs(amount))}</b>
      <button type="button" onClick={() => onEdit(original)} aria-label={`编辑 ${display.title}`}>编辑</button>
    </div>
  </div>;
}

function ActivityPicker({ items, refunds, names, onClose, onSave }: { items: Transaction[]; refunds: Transaction[]; names: string[]; onClose: () => void; onSave: (ids: string[], name: string) => void }) {
  const [draft, setDraft] = useState(items[0]?.activity ?? "");
  const [includeRefunds, setIncludeRefunds] = useState(true);
  const name = draft.trim();
  const moved = items.filter(item => item.activity && item.activity !== name).length;
  const rows = includeRefunds ? [...items, ...refunds] : items;
  return <Modal title="加入活动" onClose={onClose}><form className="editor-form" onSubmit={event => { event.preventDefault(); if (name) onSave(rows.map(row => row.id), name); }}>
    <p className="group-hint">已选 {items.length} 笔，跨月也能放在一起。日期、分类和金额保留。</p>
    {!!refunds.length && <label className="counted-toggle"><input type="checkbox" checked={includeRefunds} onChange={e => setIncludeRefunds(e.target.checked)} />同时加入 {refunds.length} 笔关联退款，共 ¥{yuan(viewTotal(refunds, "refunds"))}</label>}
    <label>选择或新建活动<input maxLength={80} required placeholder="例如 12 月杭州旅行" value={draft} onChange={event => setDraft(event.target.value)} /></label>
    <div className="pick-activity">{names.filter(n => names.includes(name) || n.includes(name)).map(n => <button key={n} type="button" aria-pressed={name === n} onClick={() => setDraft(n)}>{n}</button>)}</div>
    {moved > 0 && <p className="group-hint">其中 {moved} 笔会从原活动移出，报销信息保留。</p>}
    <div className="modal-actions"><button type="button" className="secondary" onClick={onClose}>取消</button><button className="primary" disabled={!name}>{name && !names.includes(name) ? "新建并加入" : "确认加入"}</button></div>
  </form></Modal>;
}

function LinkDialog({ items, request, onClose, onLink }: { items: Transaction[]; request: { ids: string[]; parentId: string }; onClose: () => void; onLink: (parentId: string, relation: LinkKind) => void }) {
  const [parentId, setParentId] = useState(request.parentId);
  const [relation, setRelation] = useState<LinkKind>("followup");
  const [query, setQuery] = useState("");
  const [queryDraft, setQueryDraft] = useState("");
  useEffect(() => { const timer = setTimeout(() => setQuery(queryDraft.trim()), 350); return () => clearTimeout(timer); }, [queryDraft]);
  const [error, setError] = useState("");
  const parent = items.find((item) => item.id === parentId);
  const selectedIds = new Set(request.ids);
  const candidates = items.filter((item) => !selectedIds.has(item.id) && item.kind !== "repayment" && [item.date, item.merchant, item.note].join(" ").toLowerCase().includes(query.trim().toLowerCase())).sort((a, b) => b.date.localeCompare(a.date)).slice(0, 100);
  if (parent && parent.kind !== "repayment" && !candidates.some((item) => item.id === parent.id)) candidates.unshift(parent);
  function submit(event: FormEvent) {
    event.preventDefault();
    try { onLink(parentId, relation); } catch (reason) { setError(reason instanceof Error ? reason.message : "关联失败"); }
  }
  return <Modal title="关联账单" onClose={onClose}><form className="editor-form relation-form" onSubmit={submit}><p>{`关联 ${request.ids.length} 条记录。退款选原消费，聚会和旅行请用「加入活动」。`}</p><label>查找主账单<input type="search" placeholder="搜索商品、商家或日期" value={queryDraft} onChange={(event) => setQueryDraft(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); setQuery(queryDraft.trim()); } }} /></label><label>主账单<select required value={parentId} onChange={(event) => { setParentId(event.target.value); setError(""); }}><option value="">选择主账单…</option>{candidates.map((item) => <option key={item.id} value={item.id}>{item.date} · {displayTransaction(item).title} · ¥{yuan(item.amount)}</option>)}</select></label>{parent && <div className="relation-parent-preview"><strong>{displayTransaction(parent).title}</strong><span>{parent.date} · {KIND_NAMES[parent.kind]} ¥{yuan(parent.amount)}</span></div>}<div className="relation-choices" role="radiogroup" aria-label="关联方式">{([ ["followup", "后续记录", "退款、退票、改签等后续流水"], ["attachment", "附属消费", "保险、配件、手续费等关联开支"] ] as const).map(([kind, title, description]) => <label className="choice-card" aria-label={title} key={kind}><input type="radio" name="relation-kind" checked={relation === kind} onChange={() => { setRelation(kind); setError(""); }} /><span><strong>{title}</strong><small>{description}</small></span></label>)}</div>{error && <p className="import-error" role="alert">{error}</p>}<div className="modal-actions"><button type="button" className="secondary" onClick={onClose}>取消</button><button type="submit" className="primary" disabled={!parent}>确认关联</button></div></form></Modal>;
}

function DataView({ items, groups, month, onImport, onClear, onExport }: { items: Transaction[]; groups: PurposeGroup[]; month: string; onImport: () => void; onClear: () => void; onExport: (count: number) => void }) {
  const [scope, setScope] = useState<"month" | "range" | "all">("all");
  const [start, setStart] = useState(month);
  const [end, setEnd] = useState(month);
  const [exportError, setExportError] = useState("");
  const [exporting, setExporting] = useState(false);
  const validRange = scope !== "range" || start <= end;
  const selected = scope === "all" ? items : items.filter((item) => item.date.slice(0, 7) >= (scope === "month" ? month : start) && item.date.slice(0, 7) <= (scope === "month" ? month : end));
  const selectedGroups = validRange ? groupsInRange(groups, scope === "all" ? undefined : scope === "month" ? month : start, scope === "month" ? month : end) : [];

  async function exportSelected() {
    const suffix = scope === "all" ? "整本账本" : scope === "month" ? month : `${start}_至_${end}`;
    setExportError("");
    setExporting(true);
    try {
      if (await downloadBook(selected, `Koin账本_${suffix}.json`, selectedGroups)) onExport(selected.length);
    } catch (error) {
      setExportError(`导出失败：${error instanceof Error ? error.message : String(error)}`);
    } finally {
      setExporting(false);
    }
  }

  return <div className="data-page"><div className="view-heading"><div><span className="eyebrow">本机数据</span><h1>导入与备份</h1><p>启动时自动载入整理好的账单。日常无需选文件，换设备前请导出整本备份。</p></div></div><div className="data-grid"><section className="panel data-card"><span className="card-icon">↥</span><h2>导入 Koin JSON</h2><p>需要恢复备份或导入其他文件时在这里选择。手动导入可以先预览。</p><button className="primary" onClick={onImport}>选择 JSON 文件</button></section><section className="panel data-card"><span className="card-icon">↓</span><h2>导出整理后的 JSON</h2><p>整本备份保留跨月活动和退款关联。按月导出只含该月流水。</p><div className="scope-options"><label><input type="radio" checked={scope === "month"} onChange={() => setScope("month")} /> 当前月份</label><label><input type="radio" checked={scope === "range"} onChange={() => setScope("range")} /> 连续多月</label><label><input type="radio" checked={scope === "all"} onChange={() => setScope("all")} /> 整本账本</label></div>{scope === "range" && <div className="month-range"><label>从 <input type="month" value={start} onChange={(event) => setStart(event.target.value)} /></label><label>到 <input type="month" value={end} onChange={(event) => setEnd(event.target.value)} /></label></div>}<div className="export-count">将导出 {validRange ? selected.length : 0} 条记录{!validRange ? " · 起始月份不能晚于结束月份" : ""}</div>{exportError && <p className="import-error" role="alert">{exportError}</p>}<button className="primary" disabled={!validRange || (!selected.length && !selectedGroups.length) || exporting} onClick={exportSelected}>{exporting ? "正在导出…" : "导出 JSON"}</button></section></div><section className="panel storage-note"><div><h2>本机账本</h2><p>当前保存 {items.length} 条记录。更换电脑或卸载前，请导出整本账本备份。</p></div><button onClick={onClear}>清空本机账本</button></section></div>;
}

function ImportDialog({ existing, groups, onClose, onComplete }: { existing: Transaction[]; groups: PurposeGroup[]; onClose: () => void; onComplete: (preview: ImportPreview) => void }) {
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [files, setFiles] = useState<{ name: string; size: number }[]>([]);
  const [reading, setReading] = useState(false);
  const [error, setError] = useState("");

  async function readFiles(event: ChangeEvent<HTMLInputElement>) {
    const chosen = [...(event.target.files ?? [])];
    event.target.value = "";
    if (!chosen.length) return;
    setError(""); setPreview(null); setFiles(chosen.map((file) => ({ name: file.name, size: file.size }))); setReading(true);
    try {
      const records: Transaction[] = [];
      const corrections: unknown[] = [];
      let importedGroups: PurposeGroup[] = [];
      let invalid = 0; let total = 0;
      for (const file of chosen) {
        if (!file.name.toLowerCase().endsWith(".json")) throw new Error(`${file.name} 不是 JSON 文件`);
        const document = JSON.parse(await file.text());
        const parsed = convertGroupTags(readBook(document), groups);
        corrections.push(...readCorrections(document));
        records.push(...parsed.transactions);
        importedGroups = mergeGroups(importedGroups, parsed.groups);
        invalid += parsed.invalid; total += parsed.total;
      }
      const plan = planImport(existing, { version: 9, transactions: records, groups: importedGroups, corrections }, groups);
      setPreview({ ...plan, invalid: plan.invalid + invalid, total: total + corrections.length });
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "文件读取失败，请检查 JSON 格式");
    } finally { setReading(false); }
  }

  const period = preview?.months.length ? preview.months.length === 1 ? formatMonth(preview.months[0]) : `${formatMonth(preview.months[0])} — ${formatMonth(preview.months.at(-1)!)}` : "无有效记录";
  const ready = Boolean(preview && (preview.added.length || preview.updates.length || preview.groups.length));
  return <Modal title="导入账单" className="import-modal" onClose={onClose}><div className="import-dialog">
    <div className="import-body">
      {files.length === 0 && <div className="import-intro"><p>选择整理好的 Koin JSON 或账本备份。</p><span>可一次选择多个文件，确认前会先预览。</span></div>}
      <label className={`file-picker${files.length ? " has-files" : ""}${reading ? " is-reading" : ""}`}>
        <input type="file" aria-label="选择 JSON 文件" accept=".json,application/json" multiple disabled={reading} onChange={readFiles} />
        <span className="upload-symbol" aria-hidden="true"><svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d="M12 16V4m-4 4 4-4 4 4M4 16v4h16v-4" /></svg></span>
        <strong>{reading ? "正在读取账单…" : files.length ? "重新选择文件" : "选择 JSON 文件"}</strong>
        <span>点击此区域选择文件 · 支持 .json 格式</span>
      </label>
      {reading && <p className="import-reading" role="status">正在检查记录和重复 ID，请稍候…</p>}
      {files.length > 0 && <section className="import-files" aria-label="已选文件"><div className="import-section-heading"><h3>已选文件</h3><span>{files.length} 个</span></div><ul>{files.map((file, index) => <li key={`${file.name}-${index}`}><span className="file-type" aria-hidden="true">JSON</span><div><strong>{file.name}</strong><small>{file.size < 1024 * 1024 ? `${Math.max(1, Math.ceil(file.size / 1024))} KB` : `${(file.size / 1024 / 1024).toFixed(1)} MB`}</small></div></li>)}</ul></section>}
      {error && <p className="import-error" role="alert">{error}</p>}
      {preview && <section className="import-results" aria-label="导入预览"><div className="import-section-heading"><h3>导入预览</h3><span>共读取 {preview.total} 条</span></div><div className="import-period"><span>账单月份</span><strong>{period}</strong></div><div className="import-preview"><div className="new-records"><span>新增</span><strong>{preview.added.length}<small> 条</small></strong></div>{preview.updates.length > 0 && <div className="changed-records"><span>更正</span><strong>{preview.updates.length}<small> 条</small></strong></div>}<div><span>重复</span><strong>{preview.duplicates}<small> 条</small></strong></div><div className={preview.invalid ? "invalid-records" : ""}><span>无效</span><strong>{preview.invalid}<small> 条</small></strong></div></div><p className="import-hint">重复记录保留本机修改，无效记录跳过。{preview.groups.length > 0 && `同时新增 ${preview.groups.length} 个标签主题。`}</p>{!ready && <p className="import-no-new" role="status">{preview.duplicates > 0 && !preview.invalid ? "这些记录已在账本中，无需重复导入。" : "文件中没有可导入的新记录。"}</p>}</section>}
      {preview && preview.updates.length > 0 && <details className="correction-preview"><summary>查看 {preview.updates.length} 条定向更正</summary><p>仅修改下列字段，保留其余本机内容。</p><ul>{preview.updates.map((change) => { const item = existing.find((row) => row.id === change.id)!; return <li key={change.id}><strong>{item.date} · {displayTransaction(item).title} · ¥{yuan(item.amount)}</strong>{change.changes.category !== undefined && <span>类别：{change.expected.category} → {change.changes.category}</span>}{change.changes.note !== undefined && <span>用途：{change.expected.note || "未填写"} → {change.changes.note || "未填写"}</span>}{change.changes.date && <span>购买日 {change.changes.date}</span>}{change.changes.amount !== undefined && <span>优惠后 ¥{yuan(change.changes.amount)}</span>}{change.changes.evidence !== undefined && <span>更新来源凭证</span>}{change.changes.work && <span>{change.changes.activity} · {item.kind === "income" ? "返还垫款" : item.kind === "refund" ? "退回垫款" : "工作报销"} ¥{yuan(change.changes.work.covered)}{change.changes.work.allowance ? " · 补贴 ¥" + yuan(change.changes.work.allowance) : ""}</span>}</li>; })}</ul></details>}
    {preview && preview.conflicts.length > 0 && <details className="correction-preview correction-conflicts"><summary>{preview.conflicts.length} 条更正与本机内容不符，已跳过</summary><p>保留你后来修改的内容，缺失的记录也不会重新建立。</p><ul>{preview.conflicts.map((id) => { const item = existing.find((row) => row.id === id); return <li key={id}>{item ? `${item.date} · ${displayTransaction(item).title} · ¥${yuan(item.amount)}` : "本机中未找到这条记录"}</li>; })}</ul></details>}
    </div>
    <div className="modal-actions import-actions"><button className="secondary" onClick={onClose}>取消</button><button className="primary" disabled={reading || !ready} onClick={() => preview && onComplete(preview)}>确认导入{preview && ready && <span>{preview.added.length + preview.updates.length} 条</span>}</button></div>
  </div></Modal>;
}

function Editor({ initial, month, activityNames, onClose, onSave, onDelete }: { activityNames: string[]; initial: Transaction | null; month: string; onClose: () => void; onSave: (item: Transaction) => void; onDelete?: () => void }) {
  const [form, setForm] = useState<Transaction>(initial ?? { id: crypto.randomUUID(), date: month === monthNow() ? dateNow() : `${month}-01`, merchant: "", amount: 0, category: "其他", kind: "expense", source: "手动", counted: true, tags: [] });
  const [tags, setTags] = useState((form.tags ?? []).join("、"));
  const transfer = wechatTransfer(initial ?? form);
  function change<K extends keyof Transaction>(field: K, value: Transaction[K]) { setForm((current) => ({ ...current, [field]: value })); }
  function submit(event: FormEvent) {
    event.preventDefault();
    if (!form.merchant.trim()) return;
    onSave({ ...form, activity: form.activity?.trim() || undefined, merchant: form.merchant.trim(), tags: [...new Set(tags.split(/[、,，#\s]+/).map((item) => item.trim()).filter(Boolean))], counted: counts(form) });
  }
  return <Modal className="record-editor" title={initial ? "编辑记录" : "补记一笔"} onClose={onClose}><form className="editor-form" onSubmit={submit}><div className="form-grid"><label>日期<input type="date" required value={form.date} onChange={(event) => change("date", event.target.value)} /></label><label>金额（元）<input type="number" required min="0.01" step="0.01" value={form.amount || ""} onChange={(event) => change("amount", Number(event.target.value))} /></label><label>类型<select value={form.kind} onChange={(event) => { const kind = event.target.value as Kind; setForm((current) => ({ ...current, kind, work: kind === "repayment" ? undefined : current.work && { ...current.work, allowance: kind === "expense" ? current.work.allowance : undefined }, counted: kind === "repayment" || kind === "transfer" ? false : current.kind === "repayment" || current.kind === "transfer" ? true : current.counted })); }}>{(Object.keys(KIND_NAMES) as Kind[]).map((kind) => <option value={kind} key={kind}>{KIND_NAMES[kind]}</option>)}</select></label><label>分类<select value={form.category} onChange={(event) => change("category", event.target.value)}>{[...new Set([...CATEGORIES, form.category])].map((name) => <option key={name}>{name}</option>)}</select></label></div>
    <div className="form-grid"><label>{transfer ? "微信转账对方" : "商家"}<input required value={form.merchant} onChange={(event) => change("merchant", event.target.value)} placeholder={transfer ? "姓名或昵称" : "例如：美团"} /></label><label>商品或用途<input value={form.note ?? ""} onChange={(event) => change("note", event.target.value)} placeholder="例如：晚餐" /></label><label>活动（选填）<input list="known-activities" maxLength={80} placeholder="例如 杭州旅行" value={form.activity ?? ""} onChange={event => change("activity", event.target.value)} /><datalist id="known-activities">{activityNames.map(name => <option key={name} value={name} />)}</datalist></label><label>标签（选填）<input value={tags} onChange={(event) => setTags(event.target.value)} placeholder="例如 外卖、订阅" /></label></div>
    {form.kind !== "repayment" && <label className="counted-toggle"><input type="checkbox" checked={!!form.work} onChange={event => change("work",event.target.checked ? { covered: form.amount } : undefined)} />工作报销</label>}
    {form.work && <div className="work-editor">
      <label>{form.kind === "income" ? "到账中返还垫款（元）" : form.kind === "refund" ? "退款中工作部分（元）" : "票据可报金额（元）"}<input type="number" min="0" required step="0.01" max={form.amount} value={form.work.covered} onChange={e => change("work",{ ...form.work!, covered: Number(e.target.value) })} /></label>
      {form.kind === "expense" && <label>预计补贴（每张报销单填一次）<input type="number" min="0" step="0.01" value={form.work.allowance ?? ""} onChange={e => change("work",{ ...form.work!, allowance: Number(e.target.value) || undefined })} /></label>}
      <small>{form.kind === "income" ? "实收补贴" : "个人部分"} ¥{yuan(personalCents(form) / 100)}{form.work.claim && " · " + form.work.claim}</small>
    </div>}
    {form.kind === "repayment" ? <p className="group-hint">还款单独汇总，不重复计入个人花费。</p> : <label className="counted-toggle"><input type="checkbox" checked={counts(form)} onChange={(event) => change("counted", event.target.checked)} />{form.kind === "income" ? "计入个人收入" : "计入消费统计"}</label>}<div className="modal-actions">{onDelete && <button type="button" className="danger-button" onClick={onDelete}>删除</button>}<button type="button" className="secondary" onClick={onClose}>取消</button><button type="submit" className="primary">保存</button></div></form></Modal>;
}

function Modal({ title, className = "", onClose, children }: { title: string; className?: string; onClose: () => void; children: React.ReactNode }) {
  return <div className="modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}><section className={`modal ${className}`} role="dialog" aria-modal="true" aria-label={title}><header><h2>{title}</h2><button onClick={onClose} aria-label="关闭">×</button></header>{children}</section></div>;
}
