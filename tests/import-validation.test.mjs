import assert from "node:assert/strict";
import test from "node:test";
import { planImport, readBook, transactionSources } from "../app/billModel.ts";

test("invalid evidence is rejected without losing valid rows in an ordinary import", () => {
  const row = { id: "base", date: "2026-11-05", merchant: "车站", amount: 9, category: "交通", kind: "expense" };
  const valid = { ...row, id: "valid", evidence: [{ source: "银行" }] };
  const transactions = [row, valid, ...[null, "银行", {}].map((evidence, id) => ({ ...row, id: String(id), evidence }))];
  const book = { version: 7, transactions };
  assert.equal(readBook(book).invalid, 3);
  const preview = planImport([], book);
  assert.equal(preview.invalid, 3);
  assert.deepEqual(preview.added.map(item => item.id), ["base", "valid"]);
  assert.deepEqual(transactionSources(preview.added[1]), ["整理导入", "银行"]);
});
