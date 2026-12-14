import { useMemo, useRef, useState } from "react";
import {
  CATEGORY_COLORS, displayTransaction, filterTransactions, monthlyPaymentSummary, paymentSchedules,
  relationIndex, type Transaction,
} from "./billModel";
import { DailyList, FoldButtons, useFolds } from "./DayHeading";
import { formatMonth, yuan } from "./format";
import { billingCycle, monthlyPayments, paymentDiscount, type PaymentPeriod } from "./spending";
import "./payments.css";

type Props = {
  items: Transaction[];
  month: string;
  platform: string;
  onPlatform: (name: string) => void;
  period: PaymentPeriod;
  onPeriod: (period: PaymentPeriod) => void;
  onEdit: (row: Transaction) => void;
  onReturn?: () => void;
};
const colors: Record<string, string> = { 花呗: "#4476e4", 美团月付: "#dd9318", 抖音月付: "#cb4778" };

function shortDate(date: string) {
  return Number(date.slice(5, 7)) + "/" + Number(date.slice(8));
}
function cycleRange({ start, end, issue }: { start: string; end: string; issue: string }) {
  if (start.slice(0, 4) !== issue.slice(0, 4)) return start.slice(0, 4) + "/" + shortDate(start) + " – " + shortDate(end);
  return shortDate(start) + " – " + shortDate(end);
}
function ledgerEnd(items: Transaction[]) {
  return items.reduce((last, row) => row.date > last ? row.date : last, "");
}
function grossTotal(rows: Transaction[]) {
  return rows.reduce((cents, row) => cents + (row.kind === "refund" ? -1 : 1) * Math.round(row.amount * 100), 0) / 100;
}

function paymentNote(row: Transaction) {
  const discount = paymentDiscount(row);
  if (discount) {
    const original = "¥" + yuan(discount.original);
    const saved = "¥" + yuan(discount.cents / 100);
    return row.kind === "repayment"
      ? <small>还款原额 {original} · 银行卡支付优惠 {saved}</small>
      : <small>原价 {original} · 月付优惠 {saved}</small>;
  }
  if (row.kind !== "repayment") return;
  for (const entry of row.evidence ?? []) {
    if (!entry || typeof entry !== "object" || !("orderAmount" in entry)) continue;
    const amount = entry.orderAmount;
    if (typeof amount === "number" && Number.isFinite(amount) && amount > 0 && amount !== row.amount)
      return <small>订单 ¥{yuan(amount)}</small>;
  }
}

function Repayments({ rows, relations, onEdit }: {
  rows: Transaction[]; relations: ReturnType<typeof relationIndex>; onEdit: Props["onEdit"];
}) {
  if (!rows.length) return <p>本月没有还款记录</p>;
  return [...rows].sort((a, b) => b.date.localeCompare(a.date)).map(row => {
    const { records } = monthlyPaymentSummary(relations, row.id);
    return <div className="pay-repayment" key={row.id}>
      <button className="pay-paid" onClick={() => onEdit(row)}>
        <time dateTime={row.date}>{shortDate(row.date)}</time>
        <b>实还 ¥{yuan(row.amount)}</b>
        <span>{displayTransaction(row).title}</span>
        {paymentNote(row)}
      </button>
      {!!records.length && <details className="pay-legacy">
        <summary>查看手动关联的 {records.length} 条记录</summary>
        {records.map(record => <div key={record.id}>
          <time dateTime={record.date}>{record.date}</time>
          <span>{displayTransaction(record).title}</span>
          <b>{record.kind === "refund" ? "退款 " : record.kind === "repayment" ? "还款 " : ""}¥{yuan(record.amount)}</b>
        </div>)}
      </details>}
    </div>;
  });
}

export function PaymentBook({ items, month, platform, onPlatform, period, onPeriod, onEdit, onReturn }: Props) {
  const groups = useMemo(() => monthlyPayments(items, month, period), [items, month, period]);
  const platforms = groups.filter(group => paymentSchedules.has(group.name));
  const other = groups.find(group => !paymentSchedules.has(group.name));
  const group = platforms.find(g => g.name === platform) ?? platforms[0];
  const statement = period === "statement";
  const cycle = statement && billingCycle(group.name, month);
  const last = useMemo(() => ledgerEnd(items), [items]);
  const relations = useMemo(() => relationIndex(items), [items]);
  const [category, setCategory] = useState("");
  const [query, setQuery] = useState("");
  const panel = useRef<HTMLElement>(null);
  const { orders, categories } = group;
  const activeCategory = categories.some(c => c.label === category) ? category : "";
  const shown = filterTransactions(orders, { category: activeCategory, query });
  const folds = useFolds(JSON.stringify([activeCategory, query]), activeCategory || query || orders.length <= 8 ? "expand" : "day");
  const outlay = orders.filter(row => row.kind !== "refund");
  const discount = outlay.reduce((sum, row) => sum + (paymentDiscount(row)?.cents ?? 0), 0) / 100;
  const refunds = orders.filter(row => row.kind === "refund");
  const covered = (Math.round(group.amount * 100) - Math.round(group.personal * 100)) / 100;
  const excess = Math.round(group.repaid * 100) - Math.round(group.amount * 100);

  function showMatches() {
    const section = panel.current;
    if (!section) return;
    const top = section.getBoundingClientRect().top;
    if (top < 0 || top > innerHeight / 2) section.scrollIntoView({ block: "start" });
  }
  function keepDayInView() {
    const root = panel.current;
    if (!root) return;
    const top = root.querySelector(".pay-tools")!.getBoundingClientRect().bottom;
    const first = [...root.querySelectorAll(".day-group")].find(day => day.getBoundingClientRect().bottom > top);
    if (!first) return;
    const y = Math.max(top, first.getBoundingClientRect().top);
    requestAnimationFrame(() => {
      if (first.isConnected) window.scrollBy(0, first.getBoundingClientRect().top - y);
    });
  }

  function line(row: Transaction) {
    const original = relations.byId.get(row.id)!;
    const refund = row.kind === "refund";
    return <button className="pay-entry" key={row.id} onClick={() => onEdit(original)}>
      <span>{row.category}</span>
      <span>{displayTransaction(row).title}{paymentNote(row)}
        {row.work && <small>{refund ? "退回垫款" : "报销"} ¥{yuan(row.work.covered)}</small>}
        {original.date !== row.date && <small>{refund ? original.date + " 退款到账" : original.date + " 购买 · " + row.date + " 入账"}</small>}
      </span>
      <b className={refund ? "pay-refund" : undefined}>{refund && "退款 −"}¥{yuan(row.amount)}</b>
    </button>;
  }

  return <div className="pay-book">
    <header className="pay-nav">
      <h1>月付</h1>
      {onReturn && <button className="text-link pay-return" onClick={onReturn}>‹ 返回明细</button>}
      <div className="segmented pay-period" role="group" aria-label="月付消费范围">
        <button aria-pressed={statement} onClick={() => onPeriod("statement")}>按账期</button>
        <button aria-pressed={!statement} onClick={() => onPeriod("month")}>自然月</button>
      </div>
    </header>
    <div className="pay-platforms" role="group" aria-label="月付平台">
      {platforms.map(item => {
        const range = statement && billingCycle(item.name, month);
        return <button key={item.name} className="pay-platform" data-platform={item.name}
          aria-pressed={item.name === group.name} aria-controls="pay-sheet" onClick={() => onPlatform(item.name)}>
          <span className="pay-provider">
            <b><i style={{ background: colors[item.name] }} />{item.name}</b>
            <span>{range ? cycleRange(range) : formatMonth(month)}</span>
          </span>
          <span className="pay-spent">{statement ? "账期消费" : "本月消费"}<strong>{item.orders.length ? "¥" + yuan(item.amount) : "—"}</strong></span>
          <span className="pay-actual">本月实还<b>{item.paid.length ? "¥" + yuan(item.repaid) : "—"}</b></span>
        </button>;
      })}
    </div>
    {other && <details className="pay-other" open={platform === other.name}>
      <summary>{other.name} · {other.paid.length} 笔 · ¥{yuan(other.repaid)}</summary>
      <Repayments rows={other.paid} relations={relations} onEdit={onEdit} />
    </details>}
    <section id="pay-sheet" className="panel pay-sheet" aria-label={group.name + "账单"}>
      <div className="pay-heading">
        <h2>{group.name} · {group.count} 笔消费</h2>
        {cycle && <span>{shortDate(cycle.issue)} 出账 · {shortDate(cycle.due)} 到期</span>}
      </div>
      <div className="pay-repaid">
        <Repayments rows={group.paid} relations={relations} onEdit={onEdit} />
        {(discount > 0 || !!refunds.length || !!covered) && <div className="pay-notes">
          {discount > 0 && <span>原价合计 ¥{yuan(grossTotal(outlay) + discount)} · 月付优惠 ¥{yuan(discount)}</span>}
          {!!refunds.length && <span>{discount > 0 ? "优惠后" : "消费原额"} ¥{yuan(grossTotal(outlay))} · 退款 ¥{yuan(-grossTotal(refunds))}</span>}
          {!!covered && <span>报销 ¥{yuan(covered)} · 个人承担 ¥{yuan(group.personal)}</span>}
        </div>}
      </div>
      <p className="pay-caption">
        {statement ? "按入账日归期，缺少入账日时按购买日估算。" : "按消费日归月。"}
        关联退款抵扣原单。实还按扣款日统计。
        {statement && excess > 0 && group.paid.length > 0 && group.count > 0 && <span> 实还比账期消费多 ¥{yuan(excess / 100)}，可能含往期分期或提前还款。</span>}
        {cycle && last && last < cycle.end && <b> 账本流水截至 {last}。</b>}
      </p>
      {!!categories.length && <div className="pay-categories" role="group" aria-label="按分类筛选月付消费">
        <button aria-pressed={!activeCategory} onClick={() => setCategory("")}>全部分类</button>
        {categories.map(c => <button key={c.label} aria-pressed={activeCategory === c.label}
          onClick={() => setCategory(activeCategory === c.label ? "" : c.label)}>
          <i style={{ background: CATEGORY_COLORS[c.label] ?? "#85899c" }} />
          {c.label}<b>¥{yuan(c.amount)}</b>
        </button>)}
      </div>}
      <section className="pay-orders" ref={panel}>
        <div className="pay-tools">
          <h2>消费明细</h2>
          <input aria-label="搜索月付明细" type="search" placeholder="搜索用途、商家" value={query}
            onChange={e => { setQuery(e.target.value); showMatches(); }} />
          <span role="status">{activeCategory && activeCategory + " · "}{shown.length} 条 · ¥{yuan(grossTotal(shown))}</span>
          {(query || activeCategory) && <button className="text-link" onClick={() => { setCategory(""); setQuery(""); showMatches(); }}>清空</button>}
          <FoldButtons folds={folds} onChange={keepDayInView} />
        </div>
        {shown.length ? <DailyList rows={shown} folds={folds} label="消费净额" total={grossTotal} render={line} /> :
          <p className="small-empty">{orders.length ? "没有匹配的消费" : statement ? "本账期没有消费记录" : "本月没有消费记录"}</p>}
      </section>
    </section>
  </div>;
}
