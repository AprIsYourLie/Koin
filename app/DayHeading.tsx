import { useId, useMemo, useState, type ReactNode } from "react";
import { CATEGORY_COLORS, groupTransactionsByDay, type Transaction } from "./billModel";
import { yuan } from "./format";

type Mode = "day" | "expand" | "month";

export function useFolds(context: string, initial: Mode) {
  const [saved, setSaved] = useState({ context, mode: initial, overrides: new Set<string>() });
  if (saved.context !== context) setSaved({ context, mode: initial, overrides: new Set() });
  return useMemo(() => {
    const { mode, overrides } = saved;
    function collapsed(key: string) {
      const defaultClosed = key.length === 7 ? mode === "month" : mode !== "expand";
      return defaultClosed !== overrides.has(key);
    }
    function flip(keys: string[]) {
      const next = new Set(overrides);
      for (const key of keys) {
        if (next.has(key)) next.delete(key);
        else next.add(key);
      }
      setSaved({ ...saved, overrides: next });
    }
    function reveal(date: string) {
      flip([date.slice(0, 7), date].filter(collapsed));
    }
    function change(mode: Mode) {
      setSaved({ context: saved.context, mode, overrides: new Set() });
    }
    return { collapsed, toggle: (key: string) => flip([key]), change, reveal, mode, custom: overrides.size > 0 };
  }, [saved]);
}

export function FoldButtons({ folds, months = false, onChange }: {
  folds: ReturnType<typeof useFolds>; months?: boolean; onChange?: (mode: Mode) => void;
}) {
  return <div className="segmented fold-buttons" role="group" aria-label="折叠明细">
    {([["day", "按天收起"], ["expand", "全部展开"], ["month", "按月收起"]] as const).map(([mode, name]) =>
      (mode !== "month" || months) && <button key={mode} aria-pressed={!folds.custom && folds.mode === mode}
        onClick={() => { onChange?.(mode); folds.change(mode); }}>{name}</button>)}
  </div>;
}

export function DailyList({ rows, folds, label, total, selected, render }: {
  rows: Transaction[]; folds: ReturnType<typeof useFolds>; label: string; total: (items: Transaction[]) => number;
  selected?: Set<string>; render: (row: Transaction) => ReactNode;
}) {
  const listId = useId();
  const days = groupTransactionsByDay(rows).map(day => ({ ...day, amount: total(day.records) }));
  const peak = Math.max(0, ...days.map(day => Math.abs(day.amount)));
  return days.map(({ date, records, amount }) => {
    const open = !folds.collapsed(date);
    return <div className="day-group" data-date={date} key={date}>
      <DayHeading date={date} rows={records} amount={amount} label={label} peak={peak} open={open} listId={listId}
        selected={selected && records.filter(item => selected.has(item.id)).length}
        onToggle={() => folds.toggle(date)} />
      <div id={listId + date} hidden={!open}>{open && records.map(render)}</div>
    </div>;
  });
}

function DayHeading({ date, rows, amount, label, peak, open, selected = 0, onToggle, listId }: {
  listId: string;
  date: string; rows: Transaction[]; amount: number; label: string; peak: number;
  open: boolean; selected?: number; onToggle: () => void;
}) {
  const week = "日一二三四五六"[new Date(date + "T00:00:00").getDay()];
  const frequency = new Map<string, number>();
  for (const row of rows) {
    const name = row.kind === "repayment" ? "还款" : row.kind === "income" ? "收入" : row.category;
    frequency.set(name, (frequency.get(name) ?? 0) + 1);
  }
  const categories = [...frequency.keys()].sort((a, b) => frequency.get(b)! - frequency.get(a)!);
  const info = label + " ¥" + yuan(amount);
  return <div className="day-heading">
    <button className="day-toggle" aria-expanded={open} aria-controls={listId + date}
      aria-label={(open ? "收起 " : "展开 ") + date + "账单，" + rows.length + " 笔，" + info + (selected ? "，已选 " + selected + " 笔" : "")}
      onClick={event => {
        const group = event.currentTarget.closest<HTMLElement>(".day-group")!;
        const top = event.currentTarget.getBoundingClientRect().top;
        const pinned = group.getBoundingClientRect().top < top - 4;
        onToggle();
        if (open && pinned) requestAnimationFrame(() => {
          if (group.isConnected) window.scrollBy(0, group.getBoundingClientRect().top - top);
        });
        if (!open) requestAnimationFrame(() => {
          if (!group.isConnected) return;
          const bottom = document.querySelector(".mobile-nav")?.getBoundingClientRect().top || innerHeight - 14;
          const space = bottom - group.getBoundingClientRect().top;
          if (space < 164) window.scrollBy(0, Math.max(0, Math.min(240 - space, group.offsetHeight - space + 8)));
        });
      }}>
      <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true"><path d="m6 3 5 5-5 5" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.8" /></svg>
      <time dateTime={date}>{date.slice(5).replace("-", "/")}</time>
      <span className="day-week">周{week}</span>
      <span>{rows.length} 笔</span>
      {selected > 0 && <span className="day-picked">已选 {selected}</span>}
      <span className="day-kinds">{categories.slice(0,3).map(name =>
        <span key={name}><i style={{background: CATEGORY_COLORS[name] ?? "#8377ce"}} />{name}</span>)}
        {categories.length > 3 && <span>+{categories.length - 3}</span>}
      </span>
      <span className="day-meter" aria-hidden="true"><i style={{width: (peak ? Math.abs(amount) / peak * 100 : 0) + "%"}} /></span>
      <b title={info}>¥{yuan(amount)}</b>
    </button>
  </div>;
}
