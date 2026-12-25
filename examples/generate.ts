// Writes the XML file and the PDF courtesy copy of every example into examples/output/.
// Needs the core built and the PDF package installed:
//   npm ci && (cd packages/pdf && npm ci) && npx tsx examples/generate.ts
import { mkdirSync, writeFileSync } from "node:fs";
import { buildInvoice } from "../src/index.js";
import { renderInvoicePdf } from "../packages/pdf/src/index.js";
import { examples } from "./invoices.js";

const dir = new URL("./output/", import.meta.url);
mkdirSync(dir, { recursive: true });
for (const [name, { input }] of Object.entries(examples)) {
  const { xml, fileName } = buildInvoice(input);
  writeFileSync(new URL(`${name}.xml`, dir), xml);
  writeFileSync(new URL(`${name}.pdf`, dir), renderInvoicePdf(input));
  console.log(`${name}: ${fileName}`);
}
