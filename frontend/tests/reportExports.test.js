import assert from "node:assert/strict";
import { test } from "node:test";
import { strFromU8, unzipSync } from "fflate";

import { createExcelWorkbookArchive } from "../src/reportExports.js";

test("builds an Excel workbook with escaped inline text and numeric cells", async () => {
  const archive = await createExcelWorkbookArchive(
    [
      { key: "title", label: "Task" },
      { key: "count", label: "Count" },
    ],
    [{ title: "R&D <Launch> =1+1", count: 4 }],
  );
  const files = unzipSync(archive);
  const worksheet = strFromU8(files["xl/worksheets/sheet1.xml"]);

  assert.ok(files["[Content_Types].xml"]);
  assert.ok(files["_rels/.rels"]);
  assert.ok(files["xl/workbook.xml"]);
  assert.match(worksheet, /R&amp;D &lt;Launch&gt; =1\+1/);
  assert.match(worksheet, /<c r="B2"><v>4<\/v><\/c>/);
  assert.doesNotMatch(worksheet, /<f>/);
});

test("rejects Excel exports without columns", async () => {
  await assert.rejects(
    createExcelWorkbookArchive([], []),
    /without columns/,
  );
});

test("exports wide sheets with safe text, blank values, and rendered cells", async () => {
  const columns = Array.from({ length: 28 }, (_, index) => ({ key: `c${index}`, label: `Column ${index + 1}` }));
  columns[27].render = (value) => `Rendered: ${value}`;
  const archive = await createExcelWorkbookArchive(columns, [{
    c0: '  "A" & B\u0001',
    c25: 0,
    c26: null,
    c27: "ready",
  }]);
  const worksheet = strFromU8(unzipSync(archive)["xl/worksheets/sheet1.xml"]);
  assert.match(worksheet, /<autoFilter ref="A1:AB2"\/>/);
  assert.match(worksheet, /<c r="A2" t="inlineStr"><is><t xml:space="preserve">  &quot;A&quot; &amp; B<\/t>/);
  assert.match(worksheet, /<c r="Z2"><v>0<\/v><\/c>/);
  assert.match(worksheet, /<c r="AA2" t="inlineStr"><is><t xml:space="preserve"><\/t>/);
  assert.match(worksheet, /<c r="AB2" t="inlineStr"><is><t xml:space="preserve">Rendered: ready<\/t>/);
});
