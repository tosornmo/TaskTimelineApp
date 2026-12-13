import assert from "node:assert/strict";
import path from "node:path";
import { test } from "node:test";
import { relativeLcov } from "../coverage.mjs";

test("LCOV source paths become repository-relative for the containerised Sonar scanner", () => {
  const root = path.resolve("/work/daymark");
  const lcov = [
    `SF:${path.join(root, "frontend", "src", "api.js")}`, "DA:1,1", "end_of_record",
    `SF:${path.resolve("/work/daymark-other/outside.js")}`, "end_of_record",
  ].join("\n");
  assert.equal(relativeLcov(lcov, root), [
    "SF:frontend/src/api.js", "DA:1,1", "end_of_record",
    `SF:${path.resolve("/work/daymark-other/outside.js")}`, "end_of_record",
  ].join("\n"));
});
