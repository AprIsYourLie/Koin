import { useMemo, useState, type CSSProperties } from "react";
import { CATEGORY_COLORS, displayTransaction, monthEnd, netExpense, type Transaction } from "./billModel";
import { breakdown, ledgerRows, personalLedger, viewTotal, type LedgerView } from "./spending";
import { formatMonth, shiftMonth, yuan } from "./format";
import "./overview.css";

export type DetailFilter = { category?: string; merchant?: string; tag?: string; day?: string; month?: string; activity?: string; ledger?: LedgerView };
type Open = (filter?: DetailFilter) => void;
type Props = { all: Transaction[]; month: string; onImport: () => void; onDetails: Open; onEdit: (item: Transaction) => void; onActivities: () => void };

const categoryPaths: Record<string, string> = {
  游戏: "M8 7h8c3 0 4 3 5 10 0 2-2 3-4 1l-2-3H9l-2 3c-2 2-4 1-4-1C4 10 5 7 8 7ZM7 11h4m-2-2v4m6-2h.1m2 2h.1",
  餐饮: "M4 4v6q0 2 3 2t3-2V4M7 4v16m12 0V4q-5 2-5 10h5",
  交通: "M5 16V6q0-3 7-3t7 3v10q0 2-2 2H7q-2 0-2-2ZM5 7h14M5 12h14M8 15h.1M16 15h.1M8 18l-2 3m10-3 2 3",
  数码: "M5 4h14q2 0 2 2v9q0 2-2 2H5q-2 0-2-2V6q0-2 2-2Zm-2 9h18m-9 4v3m-4 0h8",
  软件服务: "M6 18a4.5 4.5 0 0 1-.5-9A6.5 6.5 0 0 1 18 8a5 5 0 0 1 0 10H6Zm4-7-2 2 2 2m4-4 2 2-2 2",
  居住: "M3 11 12 3l9 8M5 10v10h5v-6h4v6h5V10",
  生活: "M4 11h16l-2 9H6l-2-9Zm3 0 3-7m7 7-3-7m-4 11v2m4-2v2",
  医疗: "M9 3h6v6h6v6h-6v6H9v-6H3V9h6z",
  购物: "M5 8h14l1 13H4L5 8Zm4 2V6a3 3 0 0 1 6 0v4",
  学习: "M12 6Q8 3 3 5v14q5-2 9 1 4-3 9-1V5q-5-2-9 1v14",
  娱乐: "M5 5h14a2 2 0 0 1 2 2v3a2 2 0 0 0 0 4v3a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-3a2 2 0 0 0 0-4V7a2 2 0 0 1 2-2ZM15 6v2m0 3v2m0 3v2",
  其他: "M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z",
};

function CategoryIcon({ name }: { name: string }) {
  return <span className="sp-icon"><svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={categoryPaths[name] ?? categoryPaths.其他} /></svg></span>;
}

function Trend({ month, rows, onDetails }: { month: string; rows: Transaction[]; onDetails: Open }) {
  const [daily, setDaily] = useState(true);
  const [hover, setHover] = useState("");
  const length = daily ? Number(monthEnd(month).slice(-2)) : 12;
  const points = Array.from({ length }, (_, i) => {
    const key = daily ? month + "-" + String(i + 1).padStart(2, "0") : shiftMonth(month, i - 11);
    const amount = netExpense(rows.filter(row => row.date.startsWith(key)));
    return { key, amount, label: daily ? Number(month.slice(-2)) + " 月 " + (i + 1) + " 日" : formatMonth(key) };
  });
  const high = Math.max(0, ...points.map(p => p.amount));
  const low = Math.min(0, ...points.map(p => p.amount));
  const span = high - low || 1;
  const current = points.find(p => p.key === hover) ?? points.reduce((a,b) => a.amount >= b.amount ? a : b);
  return <section className="panel sp-trend">
    <div className="sp-title"><h2>消费趋势</h2><div className="segmented">{["每日", "近 12 月"].map((label,i) => <button key={label} aria-pressed={daily === !i} onClick={() => { setDaily(!i); setHover(""); }}>{label}</button>)}</div></div>
    <div className="trend-readout"><span>{!hover && (high > 0 ? "最高 · " : "")}{current.label}</span><b>¥{yuan(current.amount)}</b></div>
    <div className={daily ? "sp-plot daily-bars" : "sp-plot monthly-bars"} onMouseLeave={() => setHover("")}>
      <div className="baseline" style={{ bottom: -low / span * 100 + "%" }} />
      {points.map(({ key, label, amount }, i) => <button key={key} aria-label={`查看 ${key} 的消费明细，净消费 ¥${yuan(amount)}`} title={label + " · ¥" + yuan(amount)}
        onMouseEnter={() => setHover(key)} onFocus={() => setHover(key)} onBlur={() => setHover("")}
        onClick={() => onDetails(daily ? { day: key } : { month: key })}>
        <i className={amount < 0 ? "credit" : current.key === key ? "highlight" : ""} style={{ bottom: (Math.min(0, amount) - low) / span * 100 + "%", height: Math.abs(amount) / span * 100 + "%", minHeight: amount ? 2 : 0 }} />
        {(!daily || !i || i === length - 1 || [6,13,20,27].includes(i) && i < length - 3) && <small>{daily ? i+1 : Number(key.slice(-2))}{!daily && "月"}</small>}
      </button>)}
    </div>
  </section>;
}

export function Overview({ all, month, onImport, onDetails, onEdit, onActivities }: Props) {
  const [compareMode, setCompare] = useState(false);
  const [ranking, setRanking] = useState<"merchant" | "tags" | "recent">("merchant");
  const { rows, gross, unmatched } = useMemo(() => personalLedger(all), [all]);
  const current = all.filter(r => r.date.startsWith(month));
  const monthRows = rows.filter(r => r.date.startsWith(month));
  const previous = shiftMonth(month, -1);
  const before = rows.filter(r => r.date.startsWith(previous));
  const hasPrevious = all.some(r => r.date.startsWith(previous));
  const compare = compareMode && hasPrevious;
  const spent = netExpense(monthRows);
  const change = Math.round((spent - netExpense(before)) * 100) / 100;
  const categories = breakdown(monthRows, "category");
  const prev = breakdown(before, "category");
  const prevByName = new Map(prev.map(c => [c.label, c.amount]));
  const visible = compare ? [...categories, ...prev.filter(p => !categories.some(c => c.label === p.label)).map(p => ({ label: p.label, count: 0, amount: 0 }))] : categories;
  const largest = categories.slice(0,3).reduce((sum,c) => sum + Math.max(0,c.amount), 0);
  const base = categories.reduce((n,c) => n + Math.max(0, c.amount), 0);
  const top = Math.max(1, ...visible.map(c => Math.abs(c.amount)), ...(compare ? prev.map(c => Math.abs(c.amount)) : []));
  const work = current.filter(r => r.work);
  const trips = new Set(work.filter(r => r.kind !== "income").map(r => r.activity).filter(Boolean));
  const allowance = work.reduce((n,r) => n + (r.work?.allowance ?? 0), 0);
  const received = work.filter(r => r.kind === "income");
  const monthGross = gross.filter(r => r.date.startsWith(month));
  const refunds = monthGross.filter(r => r.kind === "refund");
  const unlinked = unmatched.filter(r => r.date.startsWith(month));
  const netWork = viewTotal(monthGross, "covered");
  const ledger = (key: LedgerView) => onDetails({ ledger: key });
  const formula = [
    ["outlay","消费原额",viewTotal(monthGross.filter(r => r.kind !== "refund"), "outlay")],
    ["deductions","退款抵扣",viewTotal(refunds,"deductions")],
    ["covered","报销抵扣",netWork],
  ] as const;
  const income = ledgerRows(current,"income");
  const details = ranking === "recent" ? [] : breakdown(monthRows, ranking);
  if (!all.length) return <section className="panel sp-empty"><h1>从第一份账单开始</h1><p>导入 Koin 账单或备份，在这里查看每个月的个人花费。</p><button className="primary" onClick={onImport}>导入 JSON</button></section>;
  return <div className="overview-page">
    <section className="sp-hero">
      <div className="sp-total">
        <button className="total-link" onClick={() => ledger("personal")}><span>{Number(month.slice(-2))} 月个人花费 <span aria-hidden="true">›</span></span><strong><small>¥</small>{yuan(spent)}</strong></button>
        <p>{hasPrevious && current.length ? change === 0 ? "与上月持平" : `比上月${change > 0 ? "多" : "少"}花 ¥${yuan(Math.abs(change))}` : current.length ? "暂无上月流水" : "本月尚无流水"}</p>
        <svg aria-hidden="true" viewBox="0 0 220 118" preserveAspectRatio="none">{Array.from({ length: 13 }, (_,i) => <path key={i} d={`M0 ${126+i} Q65 ${72+i*5} 112 ${74+i*4} T222 ${1+i*5}`} />)}</svg>
      </div>
      <div className="sp-math">
        <div className="sp-title"><h2>个人花费怎么算</h2><button className="text-link" onClick={() => ledger("all")}>全部流水 · {current.length} 条 ›</button></div>
        <div className="sp-terms">{formula.map(([key,title,amount],i) => <button key={key} onClick={() => ledger(key)}><span>{title}</span><b>¥{yuan(Math.abs(amount))}</b>{i > 0 && <i aria-hidden="true">{amount < 0 ? "+" : "−"}</i>}</button>)}</div>
        <p>按消费日归属，已关联退款冲回原消费。还款不重复计入。{unlinked.length > 0 && <button className="text-link" onClick={() => ledger("unmatched")}>{unlinked.length} 笔退款暂按到账日 ›</button>}</p>
      </div>
    </section>
    <div className="sp-grid">
      <section className="panel sp-categories">
        <div className="sp-title"><h2>钱花在哪 <small>{categories.length} 类{base > 0 && categories.length > 3 && !compare && ` · 前三占 ${(largest / base * 100).toFixed(1)}%`}</small></h2><div className="segmented"><button aria-pressed={!compare} onClick={() => setCompare(false)}>按金额</button><button aria-pressed={compare} disabled={!hasPrevious} onClick={() => setCompare(true)}>比上月</button></div></div>
        <div className="sp-row sp-columns"><span>分类</span><span>{compare ? "本月 / 上月" : "消费笔数"}</span><span>净花费</span><span>{compare ? "增减额" : "占比"}</span></div>
        {visible.map(({ label, count, amount }) => {
          const last = prevByName.get(label) ?? 0;
          const delta = Math.round((amount - last) * 100) / 100;
          const color = CATEGORY_COLORS[label] ?? CATEGORY_COLORS.其他;
          return <button key={label} className="sp-row sp-category" style={{ "--cat": color } as CSSProperties} onClick={() => onDetails({ category: label, month: categories.some(c => c.label === label) ? month : previous })} title={`${label} · ${count} 笔消费${hasPrevious ? " · 上月 ¥" + yuan(last) : ""}`}>
            <span><CategoryIcon name={label} />{label}</span>
            <span className="sp-bars">{!compare && <small>{count} 笔</small>}<span><i style={{ width: 100 * Math.abs(amount) / top + "%", background: amount < 0 ? "#2c9576" : color }} />{compare && <i style={{ width: 100 * Math.abs(last) / top + "%" }} />}</span></span>
            <b>{amount < 0 ? "−" : ""}¥{yuan(Math.abs(amount))}</b>
            <span className={compare && delta !== 0 ? delta > 0 ? "sp-up" : "sp-down" : ""}>{compare ? delta === 0 ? "持平" : (delta > 0 ? "+" : "−") + yuan(Math.abs(delta)) : amount < 0 ? "净退回" : amount === 0 ? "已抵清" : base ? (amount / base * 100).toFixed(1) + "%" : "—"}</span>
          </button>;
        })}
        {!visible.length && <p className="small-empty">本月暂无个人消费</p>}
        {categories.some(c => c.amount < 0) && !compare && <p className="sp-caption">占比按净花费为正的分类计算，净退回单列。</p>}
        {compare && <p className="sp-caption">彩条为本月，灰条为上月。仅上月有消费的分类可点开查看上月明细。</p>}
      </section>
      <div className="sp-side">
        <Trend month={month} rows={rows} onDetails={onDetails} />
        <section className="panel sp-money">
          <div className="sp-title"><h2>其他流水</h2><small>按到账或还款日</small></div>
          {([["income","个人收入",income], ["repayments",Number(month.slice(-2)) + " 月实还",ledgerRows(current,"repayments")], ["refunds","退款到账",ledgerRows(current,"refunds")]] as const).map(([key,title,list]) => <button key={key} onClick={() => ledger(key)}><span>{title}</span><b>¥{yuan(viewTotal(list,key))}</b><i>›</i></button>)}
        </section>
      </div>
    </div>
    <div className="sp-grid sp-secondary">
        <section className="panel sp-more">
          <div className="sp-title"><div className="segmented">{([["merchant","商家累计"],["tags","标签排行"],["recent","最近流水"]] as const).map(([key,label]) => <button key={key} aria-pressed={ranking === key} onClick={() => setRanking(key)}>{label}</button>)}</div><button className="text-link" onClick={() => ledger("all")}>全部明细 ›</button></div>
          {ranking === "tags" && <p className="sp-caption">同一笔消费可以有多个标签，金额不能相加。</p>}
          <div className="sp-list">{ranking === "recent" ? [...current].sort((a,b) => b.date.localeCompare(a.date)).slice(0,8).map(item => <button key={item.id} onClick={() => onEdit(item)}><small>{item.date.slice(5)}</small><span>{displayTransaction(item).title}</span><b>{["refund","income"].includes(item.kind) ? "+" : "−"}¥{yuan(item.amount)}</b></button>) :
            details.slice(0,8).map((entry,i) => <button key={entry.label} onClick={() => onDetails(ranking === "tags" ? { tag: entry.label } : { merchant: entry.label })}><small>{i+1}</small><span>{entry.label}</span><b>¥{yuan(entry.amount)}</b></button>)}</div>
          {!(ranking === "recent" ? current : details).length && <p className="small-empty">本月暂无记录</p>}
        </section>
        <section className="panel sp-work">
          <div className="sp-title"><h2>工作报销</h2><button className="text-link" onClick={onActivities}>查看活动 ›</button></div>
          {work.length ? <>
            <button className="work-net" onClick={() => ledger("work")}><span>票据报销<small>{trips.size ? `${trips.size} 个活动有垫付` : "按流水日"}</small></span><b>¥{yuan(viewTotal(work,"work"))}</b></button>
            <div className="work-facts"><div>净垫付<b>¥{yuan(work.filter(r => r.kind !== "income").reduce((s,r) => s + (r.kind === "refund" ? -r.amount : r.amount), 0))}</b></div><div>预计补贴<b>¥{yuan(allowance)}</b></div><div>个人自付<b>¥{yuan(netExpense(work))}</b></div></div>
            <p className="sp-caption">{received.length ? `${received.length === 1 && received[0].activity ? received[0].activity + " · " : ""}本月到账 ¥${yuan(received.reduce((s,r) => s+r.amount,0))}，含补贴 ¥${yuan(viewTotal(received,"income"))}` : "本月流水中没有匹配到报销回款"}</p>
          </> : <p className="small-empty">本月暂无工作报销</p>}
        </section>
    </div>
  </div>;
}
