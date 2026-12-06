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
