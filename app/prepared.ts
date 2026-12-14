import {
  applyImport, convertGroupTags, createBook, mergeGroups, planImport, readBook, readCorrections,
  type PurposeGroup, type Transaction,
} from "./billModel.ts";

export type LocalLedger = { transactions: Transaction[]; groups: PurposeGroup[]; appliedBatches: string[] };

export function localBook(ledger: LocalLedger) {
  return JSON.stringify({ ...createBook(ledger.transactions, ledger.groups), appliedBatches: ledger.appliedBatches });
}

export function mergePrepared(saved: LocalLedger, files: [string, string][]) {
  let { transactions, groups } = saved;
  const applied = new Set(saved.appliedBatches);
  let added = 0, updated = 0, conflicts = 0;
  for (const [name, content] of files) {
    const doc = JSON.parse(content);
    if (doc?.version !== 9 || typeof doc.batchId !== "string" || !/^[a-zA-Z0-9._-]{1,100}$/.test(doc.batchId)) {
      throw new Error(`${name} 缺少有效的自动导入批次`);
    }
    if (applied.has(doc.batchId)) continue;
    const book = convertGroupTags(readBook(doc), groups);
    if (book.invalid || new Set(book.transactions.map(row => row.id)).size !== book.total) {
      throw new Error(`${name} 包含无效或重复的记录`);
    }
    const plan = planImport(transactions, { ...book, version: 9, corrections: readCorrections(doc) }, groups);
    const result = applyImport(transactions, plan);
    transactions = result.transactions;
    groups = mergeGroups(groups, plan.groups);
    added += result.added;
    updated += result.updated;
    conflicts += result.conflicts;
    applied.add(doc.batchId);
  }
  const ledger = applied.size === saved.appliedBatches.length ? saved : { transactions, groups, appliedBatches: [...applied] };
  return { ledger, added, updated, conflicts };
}
