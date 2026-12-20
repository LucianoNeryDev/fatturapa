// Property-based tests: random invoices checked against exact rational arithmetic and against
// the consistency rules SDI applies to the XML. On failure fast-check prints the seed and the
// smallest failing input.
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import fc from "fast-check";
import {
  allocateCents,
  buildInvoice,
  computeTotals,
  FatturaPAError,
  type DocumentAdjustment,
  parseInvoice,
  type InvoiceInput,
  type InvoiceLine,
  type Nature,
  type PriceAdjustment,
} from "../src/index.js";
import { base } from "./fixtures.js";

/** |value - numerator/denominator| <= 1/2, with an exact half rounded away from zero. */
function isRoundedHalfAway(
  value: number,
  numerator: bigint,
  denominator: bigint,
): boolean {
  if (denominator < 0n) [numerator, denominator] = [-numerator, -denominator];
  const twice = 2n * (BigInt(value) * denominator - numerator);
  if (twice > denominator || twice < -denominator) return false;
  // On a tie the rounded value is the one further from zero.
  if (twice === denominator) return numerator >= 0n;
  if (twice === -denominator) return numerator < 0n;
  return true;
}

/** A percentage with at most 2 decimals, in basis points. */
const basisPoints = (min: number, max: number) => fc.integer({ min, max });
const percent = (bp: number) => bp / 100;

const quantity = fc.option(
  fc
    .tuple(
      fc.integer({ min: 0, max: 9999 }),
      fc.integer({ min: 0, max: 99_999_999 }),
    )
    .filter(([whole, fraction]) => whole > 0 || fraction > 0)
    .map(
      ([whole, fraction]) => `${whole}.${String(fraction).padStart(8, "0")}`,
    ),
  { nil: undefined },
);

/** Discounts stay small enough that a line never goes negative. */
const lineAdjustment = (priceCents: number): fc.Arbitrary<PriceAdjustment> =>
  fc.oneof(
    basisPoints(1, 3000).map((bp) => ({ percent: percent(bp) })),
    basisPoints(1, 5000).map((bp) => ({
      kind: "surcharge" as const,
      percent: percent(bp),
    })),
    fc
      .integer({ min: 1, max: Math.max(1, Math.floor(priceCents / 10)) })
      .map((amountCents) => ({ amountCents })),
    fc.integer({ min: 1, max: 100_000 }).map((amountCents) => ({
      kind: "surcharge" as const,
      amountCents,
    })),
  );

const vat = fc.oneof(
  fc.constantFrom(22, 10, 5, 4).map((vatRate) => ({ vatRate })),
  fc
    .constantFrom<Nature>("N1", "N2.2", "N3.1", "N4")
    .map((nature) => ({ vatRate: 0, nature })),
);

const line: fc.Arbitrary<InvoiceLine> = fc
  .integer({ min: 1, max: 10_000_000 })
  .chain((unitPriceCents) =>
    fc.record({
      description: fc.constant("Articolo"),
      unitPriceCents: fc.constant(unitPriceCents),
      quantity,
      adjustments: fc.array(lineAdjustment(unitPriceCents), { maxLength: 3 }),
      vat,
    }),
  )
  .map(({ vat, quantity, ...rest }) => ({
    ...rest,
    ...vat,
    ...(quantity !== undefined && { quantity }),
  }));

const lines = fc.array(line, { minLength: 1, maxLength: 12 });

/** The exact line total as a fraction: the price after its adjustments, times the quantity. */
function exactLineTotal(item: InvoiceLine): [bigint, bigint] {
  let numerator = BigInt(item.unitPriceCents);
  let denominator = 1n;
  for (const { kind, percent: p, amountCents } of item.adjustments ?? []) {
    const sign = kind === "surcharge" ? 1n : -1n;
    if (p !== undefined) {
      numerator *= 10_000n + sign * BigInt(Math.round(p * 100));
      denominator *= 10_000n;
    } else numerator += sign * BigInt(amountCents!) * denominator;
  }
  const [whole, fraction = ""] = String(item.quantity ?? "1").split(".");
  const scaled =
    BigInt(whole!) * 100_000_000n + BigInt(fraction.padEnd(8, "0"));
  return [numerator * scaled, denominator * 100_000_000n];
}

const key = (vatRate: number, nature?: string) => `${vatRate}|${nature ?? ""}`;

test("allocateCents adds up exactly and each part is within a cent of its share", () => {
  fc.assert(
    fc.property(
      fc.integer({ min: -1_000_000_000, max: 1_000_000_000 }),
      fc
        .array(fc.integer({ min: 0, max: 1_000_000 }), {
          minLength: 1,
          maxLength: 20,
        })
        .filter((weights) => weights.some((w) => w > 0)),
      (total, weights) => {
        const parts = allocateCents(total, weights);
        assert.equal(parts.length, weights.length);
        assert.equal(
          parts.reduce((n, p) => n + p, 0),
          total,
        );
        const sum = BigInt(weights.reduce((n, w) => n + w, 0));
        parts.forEach((part, i) => {
          assert.ok(Number.isSafeInteger(part));
          const error =
            BigInt(part) * sum - BigInt(total) * BigInt(weights[i]!);
          assert.ok(
            error < sum && error > -sum,
            `part ${i} is a cent or more off its share`,
          );
        });
      },
    ),
  );
});

test("line totals and VAT are the exact amounts rounded half away from zero", () => {
  fc.assert(
    fc.property(lines, (items) => {
      const totals = computeTotals({ lines: items });
      const groups = new Map<string, number>();
      totals.lines.forEach(({ lineTotalCents }, i) => {
        const [numerator, denominator] = exactLineTotal(items[i]!);
        assert.ok(
          isRoundedHalfAway(lineTotalCents, numerator, denominator),
          `line ${i}: ${lineTotalCents} for ${numerator}/${denominator}`,
        );
        const k = key(items[i]!.vatRate, items[i]!.nature);
        groups.set(k, (groups.get(k) ?? 0) + lineTotalCents);
      });
      assert.equal(totals.summary.length, groups.size);
      for (const group of totals.summary) {
        assert.equal(
          group.taxableCents,
          groups.get(key(group.vatRate, group.nature)),
        );
        // VAT once per rate, on the group's taxable amount.
        assert.ok(
          isRoundedHalfAway(
            group.vatCents,
            BigInt(group.taxableCents) *
              BigInt(Math.round(group.vatRate * 100)),
            10_000n,
          ),
        );
      }
      const taxable = totals.summary.reduce((n, s) => n + s.taxableCents, 0);
      const vatCents = totals.summary.reduce((n, s) => n + s.vatCents, 0);
      assert.equal(totals.taxableCents, taxable);
      assert.equal(totals.vatCents, vatCents);
      assert.equal(totals.totalCents, taxable + vatCents);
      assert.equal(totals.payableCents, totals.totalCents);
    }),
  );
});

test("exact halves round away from zero, for positive and negative amounts", () => {
  const cases: [Partial<InvoiceLine>, number, number][] = [
    // [line, line total, VAT]
    [{ unitPriceCents: 1, vatRate: 50 }, 1, 1],
    [{ unitPriceCents: -1, vatRate: 50 }, -1, -1],
    [{ unitPriceCents: 1, quantity: "0.5", vatRate: 22 }, 1, 0],
    [{ unitPriceCents: -1, quantity: "0.5", vatRate: 22 }, -1, 0],
    [{ unitPriceCents: 250, vatRate: 1 }, 250, 3],
    [{ unitPriceCents: -250, vatRate: 1 }, -250, -3],
    [{ unitPriceCents: 249, vatRate: 1 }, 249, 2],
    [{ unitPriceCents: 3, adjustments: [{ percent: 50 }], vatRate: 22 }, 2, 0],
  ];
  for (const [item, lineTotal, vatCents] of cases) {
    const totals = computeTotals({
      lines: [{ description: "A", unitPriceCents: 0, vatRate: 22, ...item }],
    });
    assert.equal(
      totals.lines[0]!.lineTotalCents,
      lineTotal,
      JSON.stringify(item),
    );
    assert.equal(totals.vatCents, vatCents, JSON.stringify(item));
  }
});

test("document adjustments are spread over the rates and add up to the adjustment", () => {
  const adjustment: fc.Arbitrary<DocumentAdjustment> = fc.oneof(
    basisPoints(1, 5000).map((bp) => ({ percent: percent(bp) })),
    basisPoints(1, 5000).map((bp) => ({
      kind: "surcharge" as const,
      percent: percent(bp),
    })),
    fc.integer({ min: 1, max: 1000 }).map((amountCents) => ({ amountCents })),
    fc.integer({ min: 1, max: 100_000 }).map((amountCents) => ({
      kind: "surcharge" as const,
      amountCents,
    })),
  );
  fc.assert(
    fc.property(
      lines,
      fc.array(adjustment, { minLength: 1, maxLength: 3 }),
      (items, adjustments) => {
        // Discounts larger than the invoice leave no positive amount for a percentage: the
        // library then applies the percentage to the absolute value, which this oracle skips.
        const linesCents = computeTotals({ lines: items }).taxableCents;
        fc.pre(
          adjustments.reduce(
            (n, a) => n - (a.kind !== "surcharge" ? (a.amountCents ?? 0) : 0),
            linesCents,
          ) > 0,
        );
        const totals = computeTotals({ lines: items, adjustments });
        let running = totals.lines.reduce((n, l) => n + l.lineTotalCents, 0);
        adjustments.forEach((adjustment, index) => {
          const applied = totals.adjustmentLines
            .filter((l) => l.adjustmentIndex === index)
            .reduce((n, l) => n + l.amountCents, 0);
          const sign = adjustment.kind === "surcharge" ? 1 : -1;
          if (adjustment.percent !== undefined)
            assert.ok(
              isRoundedHalfAway(
                sign * applied,
                BigInt(running) * BigInt(Math.round(adjustment.percent * 100)),
                10_000n,
              ),
            );
          else assert.equal(applied, sign * adjustment.amountCents!);
          running += applied;
        });
        assert.equal(totals.taxableCents, running);
      },
    ),
  );
});

test("pension funds, withholdings and split payment give the SDI amount payable", () => {
  const professionalLine = fc.record({
    description: fc.constant("Consulenza"),
    unitPriceCents: fc.integer({ min: 1, max: 10_000_000 }),
    vatRate: fc.constant(22),
    withholding: fc.boolean(),
  });
  fc.assert(
    fc.property(
      fc.array(professionalLine, { minLength: 1, maxLength: 6 }),
      fc.option(
        fc.record({
          rate: basisPoints(1, 1000).map(percent),
          withholding: fc.boolean(),
          vatRate: fc.constantFrom(22, 0),
        }),
        { nil: undefined },
      ),
      fc.record({
        rate: basisPoints(1, 5000).map(percent),
        basePercent: fc.constantFrom(100, 50, 20),
      }),
      fc.constantFrom<"I" | "D" | "S">("I", "D", "S"),
      (items, fund, withholding, vatExigibility) => {
        const subjectLines =
          items.some((l) => l.withholding) || fund?.withholding;
        const totals = computeTotals({
          lines: items,
          pensionFunds: fund && [
            {
              type: "TC22",
              rate: fund.rate,
              vatRate: fund.vatRate,
              ...(fund.vatRate === 0 && { nature: "N4" as const }),
              withholding: fund.withholding,
            },
          ],
          withholdings: subjectLines
            ? [{ type: "RT01", reason: "A", ...withholding }]
            : undefined,
          vatExigibility,
        });
        const linesCents = totals.lines.reduce(
          (n, l) => n + l.lineTotalCents,
          0,
        );
        let contribution = 0;
        if (fund) {
          const [computed] = totals.pensionFunds;
          contribution = computed!.contributionCents;
          assert.equal(computed!.taxableCents, linesCents);
          assert.ok(
            isRoundedHalfAway(
              contribution,
              BigInt(linesCents) * BigInt(Math.round(fund.rate * 100)),
              10_000n,
            ),
          );
        }
        // The contribution is taxed at its own rate.
        const at22 = totals.summary.find((s) => s.vatRate === 22)!;
        assert.equal(
          at22.taxableCents,
          linesCents + (fund?.vatRate === 22 ? contribution : 0),
        );
        if (subjectLines) {
          const subject =
            totals.lines.reduce(
              (n, l, i) => n + (items[i]!.withholding ? l.lineTotalCents : 0),
              0,
            ) + (fund?.withholding ? contribution : 0);
          const [computed] = totals.withholdings;
          assert.ok(
            isRoundedHalfAway(
              computed!.taxableCents,
              BigInt(subject) * BigInt(withholding.basePercent),
              100n,
            ),
          );
          assert.ok(
            isRoundedHalfAway(
              computed!.amountCents,
              BigInt(computed!.taxableCents) *
                BigInt(Math.round(withholding.rate * 100)),
              10_000n,
            ),
          );
        } else assert.deepEqual(totals.withholdings, []);
        assert.equal(
          totals.payableCents,
          totals.totalCents -
            totals.withholdingCents -
            (vatExigibility === "S" ? totals.vatCents : 0),
        );
      },
    ),
  );
});

test("virtual stamp duty is due exactly when VAT-free amounts exceed €77.47", () => {
  fc.assert(
    fc.property(
      fc.array(
        fc.record({
          description: fc.constant("Prestazione"),
          unitPriceCents: fc.integer({ min: 1, max: 20_000 }),
          vatRate: fc.constant(0),
          nature: fc.constantFrom<Nature>(
            "N1",
            "N2.1",
            "N2.2",
            "N3.1",
            "N3.5",
            "N3.6",
            "N4",
          ),
        }),
        { minLength: 1, maxLength: 5 },
      ),
      (items) => {
        const dutiable = items
          .filter((l) => l.nature !== "N3.1")
          .reduce((n, l) => n + l.unitPriceCents, 0);
        assert.equal(
          computeTotals({ lines: items }).stampDutyCents,
          dutiable > 7747 ? 200 : 0,
        );
        assert.equal(
          computeTotals({ lines: items, stampDuty: false }).stampDutyCents,
          0,
        );
        assert.equal(
          computeTotals({ lines: items, stampDuty: true }).stampDutyCents,
          200,
        );
      },
    ),
  );
  const exempt = (cents: number) =>
    computeTotals({
      lines: [
        { description: "A", unitPriceCents: cents, vatRate: 0, nature: "N4" },
      ],
    }).stampDutyCents;
  assert.equal(exempt(7747), 0);
  assert.equal(exempt(7748), 200);
});

test("equal instalments add up to the amount payable and differ by at most a cent", () => {
  fc.assert(
    fc.property(lines, fc.integer({ min: 2, max: 12 }), (items, count) => {
      // Each instalment needs at least a cent.
      fc.pre(computeTotals({ lines: items }).payableCents >= count);
      const invoice = buildInvoice({
        ...base,
        lines: items,
        stampDuty: false,
        payment: {
          method: "MP05",
          iban: "IT60X0542811101000000123456",
          installments: Array.from({ length: count }, (_, i) => ({
            dueDate: `2027-${String(i + 1).padStart(2, "0")}-15`,
          })),
        },
      });
      const amounts = parseInvoice(
        invoice.xml,
      ).invoices[0]!.declared.payments.map((p) => p.amountCents);
      assert.equal(amounts.length, count);
      assert.equal(
        amounts.reduce((n, a) => n + a, 0),
        invoice.payableCents,
      );
      // The extra cents go to the first instalments.
      for (let i = 1; i < count; i++) {
        assert.ok(amounts[i - 1]! >= amounts[i]!);
        assert.ok(amounts[0]! - amounts[i]! <= 1);
      }
    }),
  );
});

/** Random valid invoices: lines, document adjustments, pension fund, withholding, instalments. */
const invoice: fc.Arbitrary<InvoiceInput> = fc
  .record({
    lines,
    adjustments: fc.array(
      basisPoints(1, 2000).map((bp) => ({ percent: percent(bp) })),
      { maxLength: 2 },
    ),
    professional: fc.boolean(),
    vatExigibility: fc.constantFrom<"I" | "D" | "S">("I", "D", "S"),
    installments: fc.integer({ min: 0, max: 4 }),
  })
  .map(
    ({
      lines: items,
      adjustments,
      professional,
      vatExigibility,
      installments,
    }) => ({
      ...base,
      lines: professional
        ? items.map((l) => ({ ...l, withholding: true }))
        : items,
      adjustments,
      ...(professional && {
        pensionFunds: [
          { type: "TC22" as const, rate: 4, vatRate: 22, withholding: true },
        ],
        withholdings: [
          { type: "RT01" as const, rate: 20, reason: "A" as const },
        ],
      }),
      vatExigibility,
      payment: {
        method: "MP05" as const,
        iban: "IT60X0542811101000000123456",
        ...(installments > 1
          ? {
              installments: Array.from({ length: installments }, (_, i) => ({
                dueDate: `2027-0${i + 1}-28`,
              })),
            }
          : { dueDate: "2026-11-19" }),
      },
    }),
  )
  // A document adjustment needs a positive amount to apply to (lines can round to 0 cents),
  // and each instalment at least a cent.
  .filter(
    (input: InvoiceInput) =>
      (!input.adjustments?.length ||
        computeTotals(input).lines.some((l) => l.lineTotalCents > 0)) &&
      computeTotals(input).payableCents >=
        (input.payment?.installments?.length ?? 0),
  );

test("generated XML passes SDI's consistency rules and reads back to the same file", () => {
  fc.assert(
    fc.property(invoice, (input) => {
      const built = buildInvoice(input);
      const [received] = parseInvoice(built.xml).invoices;
      const { declared } = received!;
      // Each VAT group's taxable amount is the sum of its lines and pension contributions.
      const expected = new Map<string, number>();
      received!.input.lines.forEach((l, i) => {
        const k = key(l.vatRate, l.nature);
        expected.set(
          k,
          (expected.get(k) ?? 0) + declared.lines[i]!.lineTotalCents,
        );
      });
      for (const fund of declared.pensionFunds) {
        const k = key(fund.vatRate, fund.nature);
        expected.set(k, (expected.get(k) ?? 0) + fund.contributionCents);
      }
      for (const group of declared.summary) {
        assert.equal(
          group.taxableCents,
          expected.get(key(group.vatRate, group.nature)),
        );
        assert.ok(
          isRoundedHalfAway(
            group.vatCents,
            BigInt(group.taxableCents) *
              BigInt(Math.round(group.vatRate * 100)),
            10_000n,
          ),
        );
      }
      const total = declared.summary.reduce(
        (n, s) => n + s.taxableCents + s.vatCents,
        0,
      );
      assert.equal(declared.totalCents, total);
      const withheld = declared.withholdings.reduce(
        (n, w) => n + w.amountCents,
        0,
      );
      const splitVat =
        input.vatExigibility === "S"
          ? declared.summary.reduce((n, s) => n + s.vatCents, 0)
          : 0;
      assert.equal(
        declared.payments.reduce((n, p) => n + p.amountCents, 0),
        total - withheld - splitVat,
      );
      assert.deepEqual(received!.unsupported, []);
      assert.equal(buildInvoice(received!.input).xml, built.xml);
    }),
  );
});

const xsd = process.env.FATTURAPA_XSD;
test(
  "random invoices validate against the official FatturaPA schema",
  { skip: !xsd || !existsSync(xsd) ? "FATTURAPA_XSD is not set" : false },
  () => {
    const dir = mkdtempSync(join(tmpdir(), "fatturapa-"));
    try {
      const files = fc.sample(invoice, 40).map((input, i) => {
        const file = join(dir, `${i}.xml`);
        writeFileSync(file, buildInvoice(input).xml);
        return file;
      });
      execFileSync("xmllint", ["--noout", "--schema", xsd!, ...files], {
        stdio: "pipe",
      });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  },
);

/** parseInvoice either returns or throws FatturaPAError, whatever the input. */
function readsOrRejects(file: string | Uint8Array) {
  try {
    parseInvoice(file);
  } catch (error) {
    if (!(error instanceof FatturaPAError)) throw error;
  }
}

test("the reader rejects arbitrary and corrupted input with FatturaPAError only", () => {
  const xml = buildInvoice(base).xml;
  const bytes = new TextEncoder().encode(xml);
  fc.assert(
    fc.property(fc.string({ unit: "binary", maxLength: 500 }), readsOrRejects),
  );
  fc.assert(fc.property(fc.uint8Array({ maxLength: 500 }), readsOrRejects));
  // Signed-file and base64 paths: bytes that start like DER, text that starts like base64.
  fc.assert(
    fc.property(fc.uint8Array({ maxLength: 300 }), (tail) =>
      readsOrRejects(Uint8Array.of(0x30, ...tail)),
    ),
  );
  fc.assert(
    fc.property(fc.base64String({ maxLength: 400 }), (text) =>
      readsOrRejects(`M${text}`),
    ),
  );
  // A valid invoice with a slice replaced by random text, or cut short.
  fc.assert(
    fc.property(
      fc.nat(xml.length),
      fc.nat(40),
      fc.string({ unit: "grapheme-ascii", maxLength: 20 }),
      (at, length, insert) =>
        readsOrRejects(xml.slice(0, at) + insert + xml.slice(at + length)),
    ),
  );
  fc.assert(
    fc.property(
      fc.nat(bytes.length),
      fc.integer({ min: 0, max: 255 }),
      (at, value) => {
        const copy = bytes.slice();
        copy[at] = value;
        readsOrRejects(copy);
      },
    ),
  );
});
