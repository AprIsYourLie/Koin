import { useMemo, useState } from "react";
import { counts, displayTransaction, netExpense, personalCents, type Transaction } from "./billModel";
import { personalLedger } from "./spending";
import "./activities.css";

type Props = {
  items: Transaction[];
  month: string;
  onOpen: (name: string) => void;
  onRename: (name: string, next: string) => void;
  onEdit: (item: Transaction) => void;
  onBrowse: () => void;
};

const icons = {
  folder: "M3 7V5a1 1 0 0 1 1-1h6l2 3h8a1 1 0 0 1 1 1v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7Zm0 3h18",
  work: "M4 7h16a1 1 0 0 1 1 1v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a1 1 0 0 1 1-1Zm5 0V4h6v3M3 11l9 3 9-3m-9 2v3",
  add: "M12 5v14M5 12h14",
  search: "M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0Zm-2 5 6 6",
  open: "M5 12h14m-6-6 6 6-6 6",
  edit: "M15 5l4 4M4 20l5-1L21 7l-4-4L5 15l-1 5Z",
};

function Icon({ name }: { name: keyof typeof icons }) {
  return <svg aria-hidden="true" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d={icons[name]} /></svg>;
}

const currency = new Intl.NumberFormat("zh-CN", { style: "currency", currency: "CNY" });
const money = (cents: number) => currency.format(cents / 100);
const toCents = (value: number) => Math.round(value * 100);

function summarize(name: string, rows: Transaction[], personalRows: Map<string, Transaction>) {
  rows.sort((a, b) => b.date.localeCompare(a.date));
  const first = rows[rows.length - 1].date, last = rows[0].date;
  const period = first === last ? first : `${first} 至 ${last.slice(first.slice(0, 4) === last.slice(0, 4) ? 5 : 0)}`;
  const work = { advanced: 0, covered: 0, allowance: 0, repaid: 0, paidAllowance: 0 };
  const categories = new Map<string, { name: string; personal: number; paid: number }>();
  const spending = rows.flatMap(item => personalRows.get(item.id) ?? []);
  for (const row of spending) {
    const category = categories.get(row.category) ?? { name: row.category, personal: 0, paid: 0 };
    const sign = row.kind === "refund" ? -1 : 1;
    category.personal += sign * personalCents(row);
    category.paid += sign * toCents(row.amount);
    categories.set(row.category, category);
  }
  for (const row of rows) {
    if (!row.work) continue;
    if (row.kind === "income") {
      work.repaid += toCents(row.work.covered);
      work.paidAllowance += personalCents(row);
    } else {
      const sign = row.kind === "refund" ? -1 : 1;
      work.advanced += sign * toCents(row.amount);
      work.covered += sign * toCents(row.work.covered);
      work.allowance += toCents(row.work.allowance ?? 0);
    }
  }
  return {
    name, rows, period, last, personal: toCents(netExpense(spending)),
    work: rows.some(row => row.work) ? work : null,
    categories: [...categories.values()].sort((a, b) => b.personal - a.personal || b.paid - a.paid),
  };
}

type Activity = ReturnType<typeof summarize>;

export function Activities({ items, month, onOpen, onRename, onEdit, onBrowse }: Props) {
  const [all, setAll] = useState(false);
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState("");
  const directory = useMemo(() => {
    const groups = new Map<string, Transaction[]>();
    for (const item of items) if (item.activity) {
      if (!groups.has(item.activity)) groups.set(item.activity, []);
      groups.get(item.activity)!.push(item);
    }
    const personalRows = new Map(personalLedger(items).gross.map(row => [row.id, row]));
    return [...groups].map(([name, rows]) => summarize(name, rows, personalRows)).sort((a, b) => b.last.localeCompare(a.last) || a.name.localeCompare(b.name, "zh-CN"));
  }, [items]);
  const search = query.trim().toLowerCase();
  const thisMonth = directory.filter(entry => entry.rows.some(item => item.date.startsWith(month)));
  const matches = search ? directory.filter(entry => entry.name.toLowerCase().includes(search)) : all ? directory : thisMonth;
  const active = matches.find(entry => entry.name === selected) ?? matches[0];
  function showAll(value: boolean) {
    setAll(value);
    setQuery("");
  }
  return <div className="activities">
    <header className="act-header">
      <h1>活动</h1>
      <button className="act-add" onClick={onBrowse}><Icon name="add" />从明细添加</button>
    </header>
    {directory.length > 0 && <div className="act-tools">
      <div className="act-toggle" role="group" aria-label="活动范围">
        <button aria-pressed={!all && !search} onClick={() => showAll(false)}>本月有记录 <b>{thisMonth.length}</b></button>
        <button aria-pressed={all || !!search} onClick={() => showAll(true)}>全部 <b>{directory.length}</b></button>
      </div>
      <label className="act-search"><Icon name="search" /><input type="search" aria-label="搜索所有月份的活动" placeholder="搜索所有月份的活动" value={query} onChange={event => setQuery(event.target.value)} /></label>
    </div>}
    {active ? <div className="act-layout">
      <aside className="act-directory" aria-label="活动目录">
        <div className="act-cards">
          {matches.map(entry => <button key={entry.name} aria-pressed={entry.name === active.name} onClick={() => setSelected(entry.name)}>
            <span className={entry.work ? "act-icon is-work" : "act-icon"}><Icon name={entry.work ? "work" : "folder"} /></span>
            <span><strong>{entry.name}</strong><small>{entry.period}</small><span>{entry.work
              ? `垫付 ${money(entry.work.advanced)} · ${entry.work.repaid + entry.work.paidAllowance ? "到账 " + money(entry.work.repaid + entry.work.paidAllowance) : "未匹配回款"}`
              : `${entry.rows.length} 笔 · 个人 ${money(entry.personal)}`}</span></span>
          </button>)}
        </div>
        <select aria-label="选择活动" value={active.name} onChange={event => setSelected(event.target.value)}>
          {matches.map(entry => <option key={entry.name} value={entry.name}>{entry.name}（{entry.rows.length} 笔）</option>)}
        </select>
      </aside>
      <ActivityBook key={active.name} activity={active} directory={directory} onEdit={onEdit} onOpen={onOpen} onRename={(name, next) => {
        onRename(name, next);
        setSelected(next);
        if (next && search) showAll(true);
      }} />
    </div> : <section className="act-empty" aria-live="polite">
      <span className="act-icon"><Icon name={search ? "search" : "folder"} /></span>
      <h2>{!directory.length ? "把同一次旅行或出差的账单放在一起" : search ? "没有找到匹配的活动" : "本月没有活动记录"}</h2>
      {!directory.length ? <p>在明细中勾选账单，选择加入活动。跨月的消费、退款和报销可以一起看。</p> :
        <button className="act-link" onClick={() => showAll(true)}>查看全部活动 <Icon name="open" /></button>}
    </section>}
  </div>;
}

function ActivityBook({ activity, directory, onEdit, onRename, onOpen }: Pick<Props, "onEdit" | "onRename" | "onOpen"> & { activity: Activity; directory: Activity[] }) {
  const { name, period, personal, rows, categories, work } = activity;
  const [action, setAction] = useState<"rename" | "remove" | null>(null);
  const [draft, setDraft] = useState(name);
  const next = draft.trim();
  const duplicate = next !== name && directory.some(entry => entry.name === next);
  const key = work ? "paid" : "personal";
  const max = Math.max(1, ...categories.map(category => Math.abs(category[key])));
  return <section className="act-book" aria-label="整次活动账单">
    <div className="act-card">
      <div className="act-book-head">
        <div><h2>{name}</h2><p>{period} · 共 {rows.length} 笔</p></div>
        {!action && <div className="act-actions">
          <button onClick={() => { setDraft(name); setAction("rename"); }}><Icon name="edit" />改名</button>
          <button onClick={() => setAction("remove")}>解散</button>
        </div>}
      </div>
      {action === "rename" && <form className="act-change" onSubmit={event => {
        event.preventDefault();
        if (next && !duplicate && next !== name) onRename(name, next);
      }}>
        <input value={draft} maxLength={80} onChange={event => setDraft(event.target.value)} aria-label="活动新名称" />
        <button className="act-link" disabled={!next || next === name || duplicate}>保存</button>
        <button type="button" onClick={() => setAction(null)}>取消</button>
        {duplicate && <p role="alert">已有同名活动，请换个名字。</p>}
      </form>}
      {action === "remove" && <div className="act-change">
        <p>解散后，全部 {rows.length} 笔记录会移出活动，账单和报销信息仍保留。</p>
        <button className="act-danger" onClick={() => onRename(name, "")}>确认解散</button>
        <button onClick={() => setAction(null)}>取消</button>
      </div>}
      <div className="act-total"><span>整次活动个人花费</span><strong>{money(personal)}</strong></div>
      {work && <WorkSummary work={work} />}
      {!!categories.length && <div className="act-categories">
        <div><h3>分类构成</h3>{work && <span>支出净额</span>}<span>个人花费</span></div>
        {categories.map(category => <div key={category.name}>
          <div><b>{category.name}</b><span className="act-track" aria-hidden="true"><i style={{ width: `${Math.abs(category[key]) / max * 100}%` }} className={category[key] < 0 ? "is-refund" : ""} /></span></div>
          {work && <span>{money(category.paid)}</span>}
          <strong>{money(category.personal)}</strong>
        </div>)}
      </div>}
    </div>
    <div className="act-card">
      <div className="act-row-head"><h3>活动明细</h3><button className="act-link" onClick={() => onOpen(name)}>在明细中管理 <Icon name="open" /></button></div>
      {rows.map(row => {
        const incoming = row.kind === "refund" || row.kind === "income";
        const { title, merchant } = displayTransaction(row);
        const kind = { expense: "支出", transfer: "转账", repayment: "还款", refund: "退款", income: "收入" }[row.kind];
        return <button className="act-record" key={row.id} onClick={() => onEdit(row)} aria-label={`编辑 ${row.date} ${title} ${money(toCents(row.amount))}`}>
          <span>
            <strong>{title}</strong>
            <small>{[row.date, row.category, kind, merchant, !counts(row) && row.kind !== "income" && "不计入", row.work?.claim].filter(Boolean).join(" · ")}</small>
            {row.work && <small className="act-receipt">{row.kind === "income" ? `收回成本 ${money(toCents(row.work.covered))} · 实收补贴 ${money(personalCents(row))}` :
              `${row.kind === "refund" ? "可报冲减" : "票据可报"} ${money(toCents(row.work.covered))}${row.work.allowance ? ` · 预计补贴 ${money(toCents(row.work.allowance))}` : ""}`}</small>}
          </span>
          <b className={incoming ? "act-incoming" : ""}>{incoming ? "+" : "−"}{money(toCents(row.amount))}</b>
          <Icon name="edit" />
        </button>;
      })}
    </div>
  </section>;
}

function WorkSummary({ work }: { work: NonNullable<Activity["work"]> }) {
  const { advanced, covered, allowance, repaid, paidAllowance } = work;
  const due = covered - repaid;
  return <section className="act-work" aria-label="工作报销">
    <div className="act-work-title"><h3><Icon name="work" />工作报销</h3>
      {(covered !== 0 || repaid !== 0) && <span className={due === 0 ? "matched" : ""}>{due === 0 ? "可报金额已匹配" : `${due > 0 ? "未匹配回款" : "回款多于已匹配垫付"} ${money(Math.abs(due))}`}</span>}
    </div>
    <dl>
      <div><dt>净垫付</dt><dd>{money(advanced)}</dd></div>
      <div><dt>票据可报</dt><dd>{money(covered)}</dd></div>
      <div><dt>预计补贴</dt><dd>{money(allowance)}</dd></div>
      <div><dt>实际到账</dt><dd>{money(repaid + paidAllowance)}</dd></div>
    </dl>
    <p>{repaid + paidAllowance ? `到账含返还垫款 ${money(repaid)} 和实收补贴 ${money(paidAllowance)}。` : "当前流水中尚未匹配到回款。"}个人花费已扣除可报部分。</p>
  </section>;
}
