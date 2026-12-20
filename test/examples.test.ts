import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { buildInvoice, parseInvoice } from "../src/index.js";
import { examples } from "../examples/invoices.js";

test("the committed examples are what the library generates today", () => {
  for (const [name, { input }] of Object.entries(examples)) {
    const committed = readFileSync(
      new URL(`../examples/output/${name}.xml`, import.meta.url),
      "utf8",
    );
    assert.equal(
      buildInvoice(input).xml,
      committed,
      `${name}.xml is stale: run npx tsx examples/generate.ts`,
    );
    const [received] = parseInvoice(committed).invoices;
    assert.deepEqual(received!.unsupported, [], name);
  }
});

const xsd = process.env.FATTURAPA_XSD;
test(
  "the committed examples validate against the official FatturaPA schema",
  { skip: !xsd || !existsSync(xsd) ? "FATTURAPA_XSD is not set" : false },
  () => {
    const files = Object.keys(examples).map(
      (name) =>
        new URL(`../examples/output/${name}.xml`, import.meta.url).pathname,
    );
    execFileSync("xmllint", ["--noout", "--schema", xsd!, ...files], {
      stdio: "pipe",
    });
  },
);
