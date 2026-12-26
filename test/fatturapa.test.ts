import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  allocateCents,
  buildInvoice,
  computeTotals,
  FatturaPAError,
  isValidFiscalCode,
  isValidIban,
  isValidRecipientCode,
  isValidVatNumber,
  type DocumentType,
  type InvoiceInput,
  type Payment,
  type PaymentMethod,
} from "../src/index.js";
import {
  base,
  discounted,
  foreign,
  germanSeller,
  italianEstablishment,
  naturalPersons,
  professional,
  professionalInps,
  professionalToPublicAdministration,
  publicAdministration,
  schemaFixtures,
  withDocumentDiscount,
  withEstablishment,
  withRepresentative,
} from "./fixtures.js";

function issues(input: InvoiceInput): string[] {
  try {
    buildInvoice(input);
  } catch (error) {
    assert.ok(error instanceof FatturaPAError);
    return error.issues.map((issue) => issue.path);
  }
  return [];
}

test("identifiers use the Partita IVA, codice fiscale and IBAN checksums", () => {
  assert.equal(isValidVatNumber("20000000008"), true);
  assert.equal(isValidVatNumber("20000000009"), false);
  assert.equal(isValidFiscalCode("RSSMRA85T10A562S"), true);
  assert.equal(isValidFiscalCode("RSSMRA85T10A562T"), false);
  assert.equal(isValidFiscalCode("20000000008"), true);
  // Public bodies often have only an 11-digit numeric codice fiscale.
  assert.equal(isValidFiscalCode("80012000826"), true);
  assert.equal(isValidFiscalCode("80012000827"), false);
  assert.equal(isValidRecipientCode("ABC1234"), true);
  assert.equal(isValidRecipientCode("UF7Q2K"), false);
  assert.equal(isValidRecipientCode("UF7Q2K", "FPA12"), true);
  assert.equal(isValidRecipientCode("ABC1234", "FPA12"), false);
  assert.equal(isValidIban("IT60X0542811101000000123456"), true);
  assert.equal(isValidIban("IT60X0542811101000000123457"), false);
  assert.equal(isValidIban("IT60X054281110100000012345"), false);
});

test("totals round each line and the VAT once per rate, as SDI recomputes them", () => {
  const totals = computeTotals({
    lines: [
      { description: "A", unitPriceCents: 25, vatRate: 10 },
      { description: "B", unitPriceCents: 25, vatRate: 10 },
      { description: "C", quantity: "1.25", unitPriceCents: 1690, vatRate: 4 },
    ],
  });
  assert.deepEqual(
    totals.lines.map((l) => l.lineTotalCents),
    [25, 25, 2113],
  );
  // Per-line rounding would give 6 cents of VAT on the 10% lines; SDI expects 5.
  assert.deepEqual(
    totals.summary.map((s) => [s.vatRate, s.taxableCents, s.vatCents]),
    [
      [10, 50, 5],
      [4, 2113, 85],
    ],
  );
  assert.equal(totals.totalCents, 50 + 5 + 2113 + 85);
});

test("numeric quantities below 1e-6 render without exponent notation", () => {
  const invoice = buildInvoice({
    ...base,
    lines: [{ ...base.lines[0]!, quantity: 0.0000001 }],
  });
  assert.match(invoice.xml, /<Quantita>0\.0000001<\/Quantita>/);
  assert.deepEqual(
    issues({ ...base, lines: [{ ...base.lines[0]!, quantity: 1e-9 }] }),
    ["lines[0].quantity"],
  );
  // Numbers that need more than 8 decimals are still rejected, not rounded.
  assert.deepEqual(
    issues({ ...base, lines: [{ ...base.lines[0]!, quantity: 0.123456789 }] }),
    ["lines[0].quantity"],
  );
  assert.deepEqual(
    issues({ ...base, lines: [{ ...base.lines[0]!, quantity: 1.000000001 }] }),
    ["lines[0].quantity"],
  );
});

test("the invoice renders FPR12 XML with a third-party issuer, payment and SDI file name", () => {
  const invoice = buildInvoice({
    ...base,
    buyer: { ...base.buyer, name: "Trattoria “Il Portico” & Figli" },
  });
  assert.equal(invoice.fileName, "IT50000000005_00001.xml");
  assert.equal(invoice.totalCents, 7470 + 747 + 2113 + 85);
  assert.match(
    invoice.xml,
    /<FormatoTrasmissione>FPR12<\/FormatoTrasmissione>/,
  );
  assert.match(
    invoice.xml,
    /<CodiceDestinatario>0000000<\/CodiceDestinatario>/,
  );
  assert.match(invoice.xml, /<SoggettoEmittente>TZ<\/SoggettoEmittente>/);
  assert.match(
    invoice.xml,
    /<Denominazione>Trattoria &quot;Il Portico&quot; &amp; Figli<\/Denominazione>/,
  );
  assert.match(invoice.xml, /<Quantita>1.25<\/Quantita>/);
  assert.match(invoice.xml, /<PrezzoTotale>21.13<\/PrezzoTotale>/);
  assert.match(invoice.xml, /<ImportoPagamento>104.15<\/ImportoPagamento>/);
  assert.match(invoice.xml, /<IBAN>IT60X0542811101000000123456<\/IBAN>/);
  assert.doesNotMatch(invoice.xml, /DatiBollo/);
});

test("validation reports every problem at once with input paths", () => {
  assert.deepEqual(
    issues({
      ...base,
      number: "MZ",
      seller: { ...base.seller, vatNumber: "123" },
      buyer: { ...base.buyer, recipientCode: "abc", pec: "x@pec.it" },
      lines: [
        { description: "Zero", unitPriceCents: 100, vatRate: 0 },
        { description: "Both", unitPriceCents: 100, vatRate: 10, nature: "N4" },
        { description: "Emoji 🥩", unitPriceCents: 100, vatRate: 22 },
        { description: "Rate", unitPriceCents: 100, vatRate: 10.005 },
      ],
      payment: { method: "MP05", iban: "IT00X0542811101000000123456" },
    }).sort(),
    [
      "buyer.pec",
      "buyer.recipientCode",
      "lines[0].nature",
      "lines[1].nature",
      "lines[2].description",
      "lines[3].vatRate",
      "number",
      "payment.iban",
      "seller.vatNumber",
    ],
  );
});

test("flat-rate sellers charge no VAT and pay stamp duty above €77.47", () => {
  const flatRate = (unitPriceCents: number): InvoiceInput => ({
    ...base,
    seller: { ...base.seller, taxRegime: "RF19" },
    lines: [
      {
        description: "Salame",
        unitPriceCents,
        vatRate: 0,
        nature: "N2.2",
        legalReference: "Art. 1, commi 54-89, L. 190/2014",
      },
    ],
  });
  assert.deepEqual(issues({ ...flatRate(1000), lines: base.lines }), [
    "lines[0].vatRate",
    "lines[1].vatRate",
  ]);
  assert.equal(buildInvoice(flatRate(7747)).stampDutyCents, 0);
  const invoice = buildInvoice(flatRate(7748));
  assert.equal(invoice.stampDutyCents, 200);
  assert.equal(invoice.vatCents, 0);
  assert.match(
    invoice.xml,
    /<DatiBollo>\s*<BolloVirtuale>SI<\/BolloVirtuale>\s*<ImportoBollo>2.00<\/ImportoBollo>/,
  );
  assert.match(
    invoice.xml,
    /<Natura>N2.2<\/Natura>\s*<ImponibileImporto>77.48<\/ImponibileImporto>\s*<Imposta>0.00<\/Imposta>\s*<RiferimentoNormativo>/,
  );
});

test("document type must be a supported FatturaPA code", () => {
  assert.deepEqual(issues({ ...base, type: "TD99" as DocumentType }), ["type"]);
  assert.deepEqual(issues({ ...base, type: "td01" as DocumentType }), ["type"]);
  const creditNote = buildInvoice({
    ...base,
    type: "TD04",
    number: "2/MZ",
    linkedInvoices: [{ number: "1/MZ", date: "2026-10-20" }],
  });
  assert.match(creditNote.xml, /<TipoDocumento>TD04<\/TipoDocumento>/);
});

test("the issue date is required even when the caller omits it", () => {
  assert.deepEqual(issues({ ...base, date: undefined as unknown as string }), [
    "date",
  ]);
  assert.deepEqual(
    issues({
      ...base,
      type: "TD04",
      linkedInvoices: [
        { number: "1/MZ" } as unknown as { number: string; date: string },
      ],
    }),
    ["linkedInvoices[0].date"],
  );
  assert.throws(
    () => buildInvoice({ ...base, date: undefined as unknown as string }),
    FatturaPAError,
  );
});

test("VAT exigibility must be I, D or S", () => {
  assert.deepEqual(
    issues({
      ...base,
      vatExigibility: "X" as InvoiceInput["vatExigibility"],
    }),
    ["vatExigibility"],
  );
  const deferred = buildInvoice({ ...base, vatExigibility: "D" });
  assert.match(deferred.xml, /<EsigibilitaIVA>D<\/EsigibilitaIVA>/);
  const split = buildInvoice({ ...base, vatExigibility: "S" });
  assert.match(split.xml, /<EsigibilitaIVA>S<\/EsigibilitaIVA>/);
});

test("credit notes must reference the invoice they correct", () => {
  assert.deepEqual(issues({ ...base, type: "TD04" }), ["linkedInvoices"]);
  const note = buildInvoice({
    ...base,
    type: "TD04",
    number: "2/MZ",
    linkedInvoices: [{ number: "1/MZ", date: "2026-10-20" }],
  });
  assert.match(note.xml, /<TipoDocumento>TD04<\/TipoDocumento>/);
  assert.match(
    note.xml,
    /<DatiFattureCollegate>\s*<IdDocumento>1\/MZ<\/IdDocumento>\s*<Data>2026-10-20<\/Data>/,
  );
});

test("discounts and surcharges apply to the unit price in cascade", () => {
  const invoice = buildInvoice(discounted);
  // 24.90 less 10% is 22.41, less 1.00 is 21.41, times 3; 16.90 plus 5% is 17.745, times 1.25.
  assert.deepEqual(
    invoice.lines.map((l) => l.lineTotalCents),
    [6423, 2218],
  );
  assert.deepEqual(
    invoice.summary.map((s) => [s.vatRate, s.taxableCents, s.vatCents]),
    [
      [10, 6423, 642],
      [4, 2218, 89],
    ],
  );
  assert.match(
    invoice.xml,
    /<PrezzoUnitario>24.90<\/PrezzoUnitario>\s*<ScontoMaggiorazione>\s*<Tipo>SC<\/Tipo>\s*<Percentuale>10.00<\/Percentuale>\s*<\/ScontoMaggiorazione>\s*<ScontoMaggiorazione>\s*<Tipo>SC<\/Tipo>\s*<Importo>1.00<\/Importo>\s*<\/ScontoMaggiorazione>\s*<PrezzoTotale>64.23<\/PrezzoTotale>/,
  );
  assert.match(
    invoice.xml,
    /<Tipo>MG<\/Tipo>\s*<Percentuale>5.00<\/Percentuale>/,
  );
  const line = base.lines[0]!;
  assert.deepEqual(
    issues({
      ...base,
      lines: [
        {
          ...line,
          adjustments: [
            { percent: 10, amountCents: 100 },
            {},
            { percent: 0 },
            { percent: 150 },
            { kind: "surcharge", percent: 150 },
            { amountCents: -5 },
            { amountCents: 1.5 },
          ],
        },
      ],
    }),
    [
      "lines[0].adjustments[0]",
      "lines[0].adjustments[1]",
      "lines[0].adjustments[2].percent",
      "lines[0].adjustments[3].percent",
      "lines[0].adjustments[5].amountCents",
      "lines[0].adjustments[6].amountCents",
    ],
  );
});

test("foreign buyers get their country's tax identifier, CAP 00000 and recipient code XXXXXXX", () => {
  const invoice = buildInvoice(foreign);
  assert.match(
    invoice.xml,
    /<CessionarioCommittente>\s*<DatiAnagrafici>\s*<IdFiscaleIVA>\s*<IdPaese>DE<\/IdPaese>\s*<IdCodice>123456789<\/IdCodice>/,
  );
  assert.match(
    invoice.xml,
    /<CodiceDestinatario>XXXXXXX<\/CodiceDestinatario>/,
  );
  assert.match(
    invoice.xml,
    /<CAP>00000<\/CAP>\s*<Comune>10115 Berlin<\/Comune>\s*<Nazione>DE<\/Nazione>/,
  );
  assert.equal(invoice.vatCents, 0);
  // Intra-EU supplies (N3.2) are not subject to stamp duty.
  assert.equal(invoice.stampDutyCents, 0);

  const greek = buildInvoice({
    ...foreign,
    buyer: {
      ...foreign.buyer,
      vatNumber: "EL094259216",
      address: { street: "Odos Ermou 1", city: "Athens", country: "GR" },
    },
  });
  assert.match(greek.xml, /<IdPaese>GR<\/IdPaese>\s*<IdCodice>094259216</);
  assert.match(greek.xml, /<CAP>00000<\/CAP>\s*<Comune>Athens<\/Comune>/);

  const buyer = foreign.buyer;
  assert.deepEqual(
    issues({
      ...foreign,
      buyer: {
        ...buyer,
        vatNumber: undefined,
        fiscalCode: "RSSMRA85T10A562S",
        recipientCode: "0000000",
        address: { ...buyer.address, province: "BE" },
      },
    }),
    [
      "buyer.vatNumber",
      "buyer.fiscalCode",
      "buyer.address.province",
      "buyer.recipientCode",
    ],
  );
  assert.deepEqual(
    issues({ ...base, buyer: { ...base.buyer, recipientCode: "XXXXXXX" } }),
    ["buyer.recipientCode"],
  );
  assert.deepEqual(
    issues({
      ...base,
      buyer: {
        ...base.buyer,
        address: { ...base.buyer.address, postalCode: undefined },
      },
    }),
    ["buyer.address.postalCode"],
  );
});

test("a document discount is spread over the VAT rates as SC lines", () => {
  const invoice = buildInvoice(withDocumentDiscount);
  // Lines total 9583 (7470 at 10%, 2113 at 4%): 10% is 958, split 747 and 211.
  assert.deepEqual(invoice.adjustmentLines, [
    { adjustmentIndex: 0, vatRate: 10, amountCents: -747 },
    { adjustmentIndex: 0, vatRate: 4, amountCents: -211 },
  ]);
  assert.equal(
    invoice.adjustmentLines.reduce((n, l) => n + l.amountCents, 0),
    -958,
  );
  assert.deepEqual(
    invoice.summary.map((s) => [s.vatRate, s.taxableCents, s.vatCents]),
    [
      [10, 6723, 672],
      [4, 1902, 76],
    ],
  );
  assert.equal(invoice.taxableCents, 9583 - 958);
  assert.equal(invoice.totalCents, 8625 + 672 + 76);
  assert.equal(invoice.xml.match(/<TipoCessionePrestazione>SC</g)?.length, 2);
  assert.match(
    invoice.xml,
    /<NumeroLinea>3<\/NumeroLinea>\s*<TipoCessionePrestazione>SC<\/TipoCessionePrestazione>\s*<Descrizione>Sconto 10% \(IVA 10%\)<\/Descrizione>\s*<PrezzoUnitario>-7\.47<\/PrezzoUnitario>\s*<PrezzoTotale>-7\.47<\/PrezzoTotale>\s*<AliquotaIVA>10\.00<\/AliquotaIVA>/,
  );
  assert.match(invoice.xml, /Sconto 10% \(IVA 4%\)/);
  assert.doesNotMatch(invoice.xml, /ScontoMaggiorazione/);
});

test("document adjustments apply in cascade", () => {
  const totals = computeTotals({
    ...base,
    adjustments: [{ percent: 10 }, { amountCents: 500 }],
  });
  // 9583 - 958 = 8625, then 500 more.
  assert.equal(totals.taxableCents, 8625 - 500);
  assert.equal(
    totals.adjustmentLines.reduce((n, l) => n + l.amountCents, 0),
    -958 - 500,
  );
  const percentAfter = computeTotals({
    ...base,
    adjustments: [{ amountCents: 583 }, { percent: 10 }],
  });
  assert.equal(percentAfter.taxableCents, 9000 - 900);
});

test("a document surcharge renders an AC line with a positive price", () => {
  const invoice = buildInvoice({
    ...base,
    lines: [base.lines[0]!],
    adjustments: [
      { kind: "surcharge", percent: 2.5, description: "Spese di trasporto" },
    ],
  });
  // 7470 * 2.5% = 186.75, rounded to 187.
  assert.deepEqual(invoice.adjustmentLines, [
    { adjustmentIndex: 0, vatRate: 10, amountCents: 187 },
  ]);
  assert.match(
    invoice.xml,
    /<TipoCessionePrestazione>AC<\/TipoCessionePrestazione>\s*<Descrizione>Spese di trasporto 2\.5%<\/Descrizione>\s*<PrezzoUnitario>1\.87<\/PrezzoUnitario>/,
  );
  assert.equal(invoice.taxableCents, 7657);
});

test("document adjustments report every invalid field", () => {
  const withAdjustments = (adjustments: InvoiceInput["adjustments"]) =>
    issues({ ...base, adjustments });
  assert.deepEqual(
    withAdjustments([
      { percent: 0 },
      { percent: 100.5 },
      { percent: 12.345 },
      { kind: "surcharge", percent: 1000 },
      { percent: 10, amountCents: 100 },
      {},
      { amountCents: -5 },
      { amountCents: 1.5 },
      { description: "x".repeat(1001), amountCents: 100 },
      { kind: "refund" as "discount", amountCents: 100 },
    ]),
    [
      "adjustments[0].percent",
      "adjustments[1].percent",
      "adjustments[2].percent",
      "adjustments[3].percent",
      "adjustments[4]",
      "adjustments[5]",
      "adjustments[6].amountCents",
      "adjustments[7].amountCents",
      "adjustments[8].description",
      "adjustments[9].kind",
    ],
  );
  assert.deepEqual(
    issues({
      ...base,
      lines: [{ ...base.lines[0]!, unitPriceCents: 0 }],
      adjustments: [{ percent: 10 }],
    }),
    ["adjustments[0]"],
  );
});

test("a zero-rate group takes its share of a document adjustment with its nature", () => {
  const invoice = buildInvoice({
    ...base,
    lines: [
      base.lines[0]!,
      {
        description: "Esportazione",
        unitPriceCents: 10000,
        vatRate: 0,
        nature: "N3.1",
      },
    ],
    adjustments: [{ amountCents: 1000 }],
  });
  assert.deepEqual(
    invoice.adjustmentLines.map((l) => [l.vatRate, l.nature, l.amountCents]),
    [
      [10, undefined, -428],
      [0, "N3.1", -572],
    ],
  );
  assert.match(invoice.xml, /Sconto \(N3\.1\)<\/Descrizione>/);
  assert.match(
    invoice.xml,
    /<PrezzoTotale>-5\.72<\/PrezzoTotale>\s*<AliquotaIVA>0\.00<\/AliquotaIVA>\s*<Natura>N3\.1<\/Natura>/,
  );
  assert.equal(
    invoice.summary.find((s) => s.nature === "N3.1")?.taxableCents,
    10000 - 572,
  );
});

test("public administration invoices render FPA12 with the office code and references", () => {
  const invoice = buildInvoice(publicAdministration);
  assert.match(invoice.xml, /<p:FatturaElettronica versione="FPA12" /);
  assert.match(
    invoice.xml,
    /<FormatoTrasmissione>FPA12<\/FormatoTrasmissione>\s*<CodiceDestinatario>UF7Q2K<\/CodiceDestinatario>\s*<\/DatiTrasmissione>/,
  );
  assert.match(
    invoice.xml,
    /<CessionarioCommittente>\s*<DatiAnagrafici>\s*<CodiceFiscale>80012000826<\/CodiceFiscale>/,
  );
  assert.match(invoice.xml, /<EsigibilitaIVA>S<\/EsigibilitaIVA>/);
  assert.match(
    invoice.xml,
    /<\/DatiGeneraliDocumento>\s*<DatiOrdineAcquisto>\s*<IdDocumento>ORD-2026-118<\/IdDocumento>\s*<Data>2026-10-01<\/Data>\s*<\/DatiOrdineAcquisto>\s*<DatiContratto>\s*<RiferimentoNumeroLinea>1<\/RiferimentoNumeroLinea>\s*<RiferimentoNumeroLinea>2<\/RiferimentoNumeroLinea>\s*<IdDocumento>REP. 45\/2026<\/IdDocumento>\s*<Data>2026-09-15<\/Data>\s*<CodiceCommessaConvenzione>Fornitura mensa scolastica<\/CodiceCommessaConvenzione>\s*<CodiceCUP>J41B26000120004<\/CodiceCUP>\s*<CodiceCIG>Z1A2B3C4D5<\/CodiceCIG>\s*<\/DatiContratto>\s*<\/DatiGenerali>/,
  );

  const all = buildInvoice({
    ...publicAdministration,
    type: "TD04",
    linkedInvoices: [{ number: "1/PA", date: "2026-10-02" }],
    orderReference: [{ id: "O1" }, { id: "O2" }],
    contractReference: { id: "C1" },
    agreementReference: { id: "A1", cig: "1234567890" },
    receiptReference: { id: "R1" },
  });
  assert.deepEqual(
    [
      ...all.xml.matchAll(
        /<(Dati(?:OrdineAcquisto|Contratto|Convenzione|Ricezione|FattureCollegate))>\s*<IdDocumento>([^<]+)/g,
      ),
    ].map((m) => `${m[1]} ${m[2]}`),
    [
      "DatiOrdineAcquisto O1",
      "DatiOrdineAcquisto O2",
      "DatiContratto C1",
      "DatiConvenzione A1",
      "DatiRicezione R1",
      "DatiFattureCollegate 1/PA",
    ],
  );
});

test("a buyer's PEC cannot be an SDI mailbox address (SDI error 00330)", () => {
  assert.deepEqual(
    issues({
      ...base,
      buyer: { ...base.buyer, pec: "sdi_01@pec.fatturapa.it" },
    }),
    ["buyer.pec"],
  );
  assert.deepEqual(
    issues({
      ...base,
      buyer: { ...base.buyer, pec: "SDI-01@pec.fatturapa.it" },
    }),
    ["buyer.pec"],
  );
  assert.deepEqual(
    issues({ ...base, buyer: { ...base.buyer, pec: "x@pec.it" } }),
    [],
  );
});

test("FPA12 needs an Italian buyer with a 6-character office code and no PEC", () => {
  const buyer = publicAdministration.buyer;
  assert.deepEqual(
    issues({
      ...publicAdministration,
      buyer: { ...buyer, recipientCode: "ABC1234" },
    }),
    ["buyer.recipientCode"],
  );
  assert.deepEqual(
    issues({
      ...publicAdministration,
      buyer: { ...buyer, recipientCode: undefined },
    }),
    ["buyer.recipientCode"],
  );
  assert.deepEqual(
    issues({
      ...publicAdministration,
      buyer: { ...buyer, pec: "ufficio@pec.it" },
    }),
    ["buyer.pec"],
  );
  assert.deepEqual(
    issues({
      ...publicAdministration,
      buyer: {
        vatNumber: "DE123456789",
        name: "Stadt Berlin",
        recipientCode: "UF7Q2K",
        address: { street: "Rathausstraße 15", city: "Berlin", country: "DE" },
      },
    }),
    ["buyer.address.country"],
  );
  // A 6-character office code on a private-sector invoice.
  assert.deepEqual(
    issues({ ...base, buyer: { ...base.buyer, recipientCode: "UF7Q2K" } }),
    ["buyer.recipientCode"],
  );
  assert.deepEqual(issues({ ...base, format: "FPA13" as "FPA12" }), ["format"]);
});

test("document references validate CIG, CUP, dates and line numbers with input paths", () => {
  assert.deepEqual(
    issues({
      ...base,
      orderReference: { id: "", date: "2026-02-30" },
      contractReference: [
        { id: "C1", cig: "Z1A2B3C4D5" },
        {
          id: "C2",
          lineNumbers: [0, 2, 3, 1.5],
          cig: "Z1A2B3C4D5E6F7G8",
          cup: "J41B26000120004X",
          itemCode: "x".repeat(101),
        },
      ],
      receiptReference: { id: "R1", cig: "CIG “È”" },
    }),
    [
      "orderReference.id",
      "orderReference.date",
      "contractReference[1].lineNumbers[0]",
      "contractReference[1].lineNumbers[2]",
      "contractReference[1].lineNumbers[3]",
      "contractReference[1].itemCode",
      "contractReference[1].cup",
      "contractReference[1].cig",
      "receiptReference.cig",
    ],
  );
});

test("a single purchase-order reference still renders as before", () => {
  const invoice = buildInvoice({
    ...base,
    orderReference: { id: "PO-77", date: "2026-10-01" },
  });
  assert.match(invoice.xml, /<p:FatturaElettronica versione="FPR12" /);
  assert.match(
    invoice.xml,
    /<\/DatiGeneraliDocumento>\s*<DatiOrdineAcquisto>\s*<IdDocumento>PO-77<\/IdDocumento>\s*<Data>2026-10-01<\/Data>\s*<\/DatiOrdineAcquisto>\s*<\/DatiGenerali>/,
  );
});

test("a professional's invoice adds the pension fund and withholds on the fee", () => {
  const invoice = buildInvoice(professional);
  assert.deepEqual(invoice.pensionFunds, [
    {
      type: "TC04",
      taxableCents: 100000,
      contributionCents: 4000,
      vatRate: 22,
    },
  ]);
  assert.deepEqual(
    invoice.summary.map((s) => [s.vatRate, s.taxableCents, s.vatCents]),
    [[22, 104000, 22880]],
  );
  assert.equal(invoice.taxableCents, 104000);
  assert.equal(invoice.vatCents, 22880);
  assert.equal(invoice.totalCents, 126880);
  assert.deepEqual(invoice.withholdings, [
    {
      type: "RT01",
      rate: 20,
      reason: "A",
      taxableCents: 100000,
      amountCents: 20000,
    },
  ]);
  assert.equal(invoice.withholdingCents, 20000);
  assert.equal(invoice.payableCents, 126880 - 20000);
  assert.match(
    invoice.xml,
    /<AliquotaIVA>22\.00<\/AliquotaIVA>\s*<Ritenuta>SI<\/Ritenuta>\s*<\/DettaglioLinee>/,
  );
  assert.match(
    invoice.xml,
    /<ImponibileImporto>1040\.00<\/ImponibileImporto>\s*<Imposta>228\.80<\/Imposta>/,
  );
  assert.match(invoice.xml, /<ImportoPagamento>1068\.80<\/ImportoPagamento>/);

  // The INPS rivalsa is subject to withholding: the base is 1040.00.
  const inps = buildInvoice(professionalInps);
  assert.equal(inps.totalCents, 126880);
  assert.equal(inps.withholdings[0]!.taxableCents, 104000);
  assert.equal(inps.withholdingCents, 20800);
  assert.equal(inps.payableCents, 126880 - 20800);
  assert.match(inps.xml, /<ImportoPagamento>1060\.80<\/ImportoPagamento>/);
  assert.match(
    inps.xml,
    /<DatiGeneraliDocumento>\s*<TipoDocumento>TD01<\/TipoDocumento>\s*<Divisa>EUR<\/Divisa>\s*<Data>2026-10-20<\/Data>\s*<Numero>4\/ING<\/Numero>\s*<DatiRitenuta>\s*<TipoRitenuta>RT01<\/TipoRitenuta>\s*<ImportoRitenuta>208\.00<\/ImportoRitenuta>\s*<AliquotaRitenuta>20\.00<\/AliquotaRitenuta>\s*<CausalePagamento>A<\/CausalePagamento>\s*<\/DatiRitenuta>\s*<DatiBollo>\s*<BolloVirtuale>SI<\/BolloVirtuale>\s*<ImportoBollo>2\.00<\/ImportoBollo>\s*<\/DatiBollo>\s*<DatiCassaPrevidenziale>\s*<TipoCassa>TC22<\/TipoCassa>\s*<AlCassa>4\.00<\/AlCassa>\s*<ImportoContributoCassa>40\.00<\/ImportoContributoCassa>\s*<ImponibileCassa>1000\.00<\/ImponibileCassa>\s*<AliquotaIVA>22\.00<\/AliquotaIVA>\s*<Ritenuta>SI<\/Ritenuta>\s*<RiferimentoAmministrazione>PRAT-2026\/18<\/RiferimentoAmministrazione>\s*<\/DatiCassaPrevidenziale>\s*<ImportoTotaleDocumento>1268\.80<\/ImportoTotaleDocumento>\s*<\/DatiGeneraliDocumento>/,
  );

  // ImponibileCassa can be overridden.
  const overridden = computeTotals({
    ...professional,
    pensionFunds: [{ type: "TC04", rate: 4, vatRate: 22, taxableCents: 50000 }],
  });
  assert.equal(overridden.pensionFunds[0]!.contributionCents, 2000);
  assert.equal(overridden.taxableCents, 102000);
});

test("a flat-rate seller's pension fund takes rate 0 with nature N2.2", () => {
  const flatRate: InvoiceInput = {
    ...base,
    seller: { ...base.seller, taxRegime: "RF19" },
    lines: [
      {
        description: "Consulenza",
        unitPriceCents: 100000,
        vatRate: 0,
        nature: "N2.2",
      },
    ],
    pensionFunds: [{ type: "TC22", rate: 4, vatRate: 0, nature: "N2.2" }],
  };
  const invoice = buildInvoice(flatRate);
  assert.equal(invoice.taxableCents, 104000);
  assert.equal(invoice.payableCents, 104000);
  assert.equal(invoice.stampDutyCents, 200);
  assert.match(
    invoice.xml,
    /<AliquotaIVA>0\.00<\/AliquotaIVA>\s*<Natura>N2\.2<\/Natura>\s*<\/DatiCassaPrevidenziale>/,
  );
  assert.deepEqual(
    issues({
      ...flatRate,
      pensionFunds: [{ type: "TC22", rate: 4, vatRate: 22 }],
    }),
    ["pensionFunds[0].vatRate"],
  );
});

test("a sales agent is withheld on half of the commission", () => {
  const invoice = buildInvoice({
    ...base,
    lines: [
      {
        description: "Provvigioni ottobre 2026",
        unitPriceCents: 100000,
        vatRate: 22,
        withholding: true,
      },
    ],
    withholdings: [{ type: "RT01", rate: 23, reason: "R", basePercent: 50 }],
  });
  assert.deepEqual(invoice.withholdings, [
    {
      type: "RT01",
      rate: 23,
      reason: "R",
      taxableCents: 50000,
      amountCents: 11500,
    },
  ]);
  assert.equal(invoice.totalCents, 122000);
  assert.equal(invoice.payableCents, 122000 - 11500);
  assert.match(
    invoice.xml,
    /<ImportoRitenuta>115\.00<\/ImportoRitenuta>\s*<AliquotaRitenuta>23\.00<\/AliquotaRitenuta>\s*<CausalePagamento>R<\/CausalePagamento>/,
  );
});

test("withholdings of different types add up; a type cannot repeat", () => {
  const invoice = buildInvoice({
    ...professional,
    pensionFunds: undefined,
    withholdings: [
      { type: "RT01", rate: 20, reason: "A" },
      { type: "RT03", rate: 9.09, reason: "A" },
    ],
  });
  assert.deepEqual(
    invoice.withholdings.map((w) => [w.type, w.amountCents]),
    [
      ["RT01", 20000],
      ["RT03", 9090],
    ],
  );
  assert.equal(invoice.withholdingCents, 29090);
  assert.equal(invoice.payableCents, 122000 - 29090);
  assert.deepEqual(
    [...invoice.xml.matchAll(/<TipoRitenuta>(RT\d\d)<\/TipoRitenuta>/g)].map(
      (m) => m[1],
    ),
    ["RT01", "RT03"],
  );
  assert.deepEqual(
    issues({
      ...professional,
      withholdings: [
        { type: "RT01", rate: 20, reason: "A" },
        { type: "RT03", rate: 4, reason: "A" },
        { type: "RT01", rate: 4, reason: "A" },
      ],
    }),
    ["withholdings[2].type"],
  );
});

test("split payment leaves the VAT out of the amount payable", () => {
  const invoice = buildInvoice({ ...base, vatExigibility: "S" });
  assert.equal(invoice.totalCents, 10415);
  assert.equal(invoice.payableCents, 9583);
  assert.match(
    invoice.xml,
    /<ImportoTotaleDocumento>104\.15<\/ImportoTotaleDocumento>/,
  );
  assert.match(invoice.xml, /<ImportoPagamento>95\.83<\/ImportoPagamento>/);

  // A professional invoicing a public administration: the taxable amount less the withholding.
  const pa = buildInvoice(professionalToPublicAdministration);
  assert.equal(pa.payableCents, 104000 - 20000);
  assert.match(pa.xml, /<ImportoPagamento>840\.00<\/ImportoPagamento>/);
});

test("withholdings and pension funds report SDI inconsistencies and invalid fields", () => {
  assert.deepEqual(
    issues({
      ...base,
      withholdings: [{ type: "RT01", rate: 20, reason: "A" }],
    }),
    ["withholdings"],
  );
  assert.deepEqual(
    issues({
      ...base,
      lines: [{ ...base.lines[0]!, withholding: true }, base.lines[1]!],
    }),
    ["lines[0].withholding"],
  );
  assert.deepEqual(
    issues({
      ...base,
      pensionFunds: [{ type: "TC22", rate: 4, vatRate: 10, withholding: true }],
    }),
    ["pensionFunds[0].withholding"],
  );
  // A pension fund subject to withholding is enough on its own.
  assert.deepEqual(
    issues({
      ...base,
      pensionFunds: [{ type: "TC22", rate: 4, vatRate: 10, withholding: true }],
      withholdings: [{ type: "RT01", rate: 20, reason: "A" }],
    }),
    [],
  );
  // Withholdings larger than the total.
  const excessive: InvoiceInput = {
    ...professional,
    pensionFunds: undefined,
    withholdings: [
      { type: "RT01", rate: 100, reason: "A" },
      { type: "RT03", rate: 50, reason: "A" },
    ],
  };
  assert.deepEqual(issues(excessive), ["withholdings"]);
  assert.deepEqual(
    issues({
      ...excessive,
      type: "TD05",
      linkedInvoices: [{ number: "1/MZ", date: "2026-10-20" }],
    }),
    [],
  );
  assert.deepEqual(
    issues({
      ...professional,
      withholdings: [
        {
          type: "RT07" as "RT01",
          rate: 0,
          reason: "F" as "A",
          basePercent: 150,
        },
        { type: "RT02", rate: 20.005, reason: "A", basePercent: 0 },
      ],
      pensionFunds: [
        { type: "TC23" as "TC01", rate: 101, vatRate: 0 },
        {
          type: "TC01",
          rate: 4,
          vatRate: 22,
          nature: "N4",
          taxableCents: -1,
          reference: "x".repeat(21),
        },
        {
          type: "TC01",
          rate: 4,
          vatRate: 22,
          taxableCents: 1.5,
          reference: "Pratica “È”",
        },
      ],
    }).sort(),
    [
      "pensionFunds[0].nature",
      "pensionFunds[0].rate",
      "pensionFunds[0].type",
      "pensionFunds[1].nature",
      "pensionFunds[1].reference",
      "pensionFunds[1].taxableCents",
      "pensionFunds[2].reference",
      "pensionFunds[2].taxableCents",
      "withholdings[0].basePercent",
      "withholdings[0].rate",
      "withholdings[0].reason",
      "withholdings[0].type",
      "withholdings[1].basePercent",
      "withholdings[1].rate",
    ],
  );
});

test("a document adjustment line is subject to withholding only when its whole VAT group is", () => {
  const invoice = buildInvoice({
    ...base,
    lines: [
      {
        description: "Onorario",
        unitPriceCents: 100000,
        vatRate: 22,
        withholding: true,
      },
      { description: "Materiale", unitPriceCents: 10000, vatRate: 22 },
      {
        description: "Corso",
        unitPriceCents: 50000,
        vatRate: 10,
        withholding: true,
      },
    ],
    adjustments: [{ percent: 10 }],
    withholdings: [{ type: "RT01", rate: 20, reason: "A" }],
  });
  assert.deepEqual(invoice.adjustmentLines, [
    { adjustmentIndex: 0, vatRate: 22, amountCents: -11000 },
    { adjustmentIndex: 0, vatRate: 10, amountCents: -5000, withholding: true },
  ]);
  // 1000.00 + 500.00 - 50.00: the mixed 22% group's discount is not subject to withholding.
  assert.equal(invoice.withholdings[0]!.taxableCents, 145000);
  assert.equal(invoice.withholdingCents, 29000);
  assert.match(
    invoice.xml,
    /<PrezzoTotale>-110\.00<\/PrezzoTotale>\s*<AliquotaIVA>22\.00<\/AliquotaIVA>\s*<\/DettaglioLinee>/,
  );
  assert.match(
    invoice.xml,
    /<PrezzoTotale>-50\.00<\/PrezzoTotale>\s*<AliquotaIVA>10\.00<\/AliquotaIVA>\s*<Ritenuta>SI<\/Ritenuta>\s*<\/DettaglioLinee>/,
  );
  assert.equal(invoice.xml.match(/<Ritenuta>SI<\/Ritenuta>/g)?.length, 3);
});

test("allocation splits cents proportionally and always adds up", () => {
  assert.deepEqual(allocateCents(490, [5000, 2500]), [327, 163]);
  assert.deepEqual(allocateCents(100, [1, 1, 1]), [34, 33, 33]);
  assert.deepEqual(allocateCents(490, [0, 0]), [490, 0]);
  for (const weights of [
    [7, 3, 1],
    [1999, 1],
    [13, 17, 19, 23],
  ])
    assert.equal(
      allocateCents(997, weights).reduce((n, p) => n + p, 0),
      997,
    );
});

const iban2 = "DE89370400440532013000";

/** The XML without the indentation between tags, to match whole elements. */
function compact(xml: string): string {
  return xml.replace(/>\s+</g, "><");
}

function indexOfTag(xml: string, tag: string, from = 0): number {
  const index = xml.indexOf(`<${tag}>`, from);
  assert.notEqual(index, -1, `${tag} is missing`);
  return index;
}

test("a non-resident seller keeps its Italian Partita IVA and foreign Sede", () => {
  const xml = buildInvoice({ ...base, seller: germanSeller }).xml;
  assert.match(
    compact(xml),
    /<CedentePrestatore><DatiAnagrafici><IdFiscaleIVA><IdPaese>IT<\/IdPaese><IdCodice>20000000008<\/IdCodice>/,
  );
  assert.match(compact(xml), /<Sede>.*<Nazione>DE<\/Nazione><\/Sede>/s);
  assert.ok(!xml.includes("StabileOrganizzazione"));
  assert.ok(!xml.includes("RappresentanteFiscale"));
});

test("a fiscal representative renders between seller and buyer", () => {
  const xml = buildInvoice(withRepresentative).xml;
  const cedente = indexOfTag(xml, "CedentePrestatore");
  const rep = indexOfTag(xml, "RappresentanteFiscale");
  const buyer = indexOfTag(xml, "CessionarioCommittente");
  assert.ok(cedente < rep && rep < buyer);
  assert.match(
    compact(xml),
    /<RappresentanteFiscale><DatiAnagrafici><IdFiscaleIVA><IdPaese>IT<\/IdPaese><IdCodice>10000000009<\/IdCodice><\/IdFiscaleIVA><CodiceFiscale>RSSMRA80A01H501U<\/CodiceFiscale><Anagrafica><Denominazione>Rappresentanza Fiscale Srl<\/Denominazione><\/Anagrafica><\/DatiAnagrafici><\/RappresentanteFiscale>/,
  );
});

test("a foreign fiscal representative uses its own country and VAT number", () => {
  const xml = buildInvoice({
    ...base,
    seller: {
      ...germanSeller,
      fiscalRepresentative: {
        vatNumber: "NL 123456789B01",
        vatCountry: "NL",
        name: "Vertegenwoordiger BV",
      },
    },
  }).xml;
  assert.match(
    compact(xml),
    /<RappresentanteFiscale><DatiAnagrafici><IdFiscaleIVA><IdPaese>NL<\/IdPaese><IdCodice>123456789B01<\/IdCodice>/,
  );
});

test("a permanent establishment renders after the seller Sede", () => {
  const xml = buildInvoice(withEstablishment).xml;
  const sede = indexOfTag(xml, "Sede");
  const establishment = indexOfTag(xml, "StabileOrganizzazione");
  assert.ok(sede < establishment);
  assert.ok(establishment < indexOfTag(xml, "CessionarioCommittente"));
  assert.match(
    compact(xml),
    /<StabileOrganizzazione><Indirizzo>Via Torino 3<\/Indirizzo><CAP>20123<\/CAP><Comune>Milano<\/Comune><Provincia>MI<\/Provincia><Nazione>IT<\/Nazione><\/StabileOrganizzazione>/,
  );
});

test("seller permanent establishment and representative rules report their paths", () => {
  assert.deepEqual(
    issues({
      ...base,
      seller: { ...base.seller, permanentEstablishment: italianEstablishment },
    }),
    ["seller.permanentEstablishment"],
  );
  assert.deepEqual(
    issues({
      ...base,
      seller: {
        ...base.seller,
        fiscalRepresentative: { vatNumber: "10000000009", name: "Rappr" },
      },
    }),
    ["seller.fiscalRepresentative"],
  );
  assert.deepEqual(
    issues({
      ...base,
      seller: {
        ...withEstablishment.seller,
        permanentEstablishment: {
          ...italianEstablishment,
          country: "FR",
          postalCode: undefined,
          province: undefined,
        },
      },
    }),
    ["seller.permanentEstablishment.country"],
  );
  assert.deepEqual(
    issues({
      ...base,
      seller: {
        ...withEstablishment.seller,
        fiscalRepresentative: { vatNumber: "10000000009", name: "Rappr" },
      },
    }),
    ["seller.fiscalRepresentative"],
  );
  assert.deepEqual(
    issues({
      ...base,
      seller: {
        ...germanSeller,
        fiscalRepresentative: {
          vatNumber: "12345678901",
          fiscalCode: "bad",
          name: "",
        },
      },
    }),
    [
      "seller.fiscalRepresentative.vatNumber",
      "seller.fiscalRepresentative.fiscalCode",
      "seller.fiscalRepresentative.name",
    ],
  );
  assert.deepEqual(
    issues({
      ...base,
      seller: {
        ...withEstablishment.seller,
        permanentEstablishment: { ...italianEstablishment, postalCode: "1" },
      },
    }),
    ["seller.permanentEstablishment.postalCode"],
  );
});

test("a buyer permanent establishment and representative render in schema order", () => {
  const buyer = {
    ...foreign.buyer,
    permanentEstablishment: italianEstablishment,
    fiscalRepresentative: undefined,
  };
  const withPe = buildInvoice({ ...foreign, buyer }).xml;
  assert.ok(
    indexOfTag(withPe, "Sede", indexOfTag(withPe, "CessionarioCommittente")) <
      indexOfTag(
        withPe,
        "StabileOrganizzazione",
        indexOfTag(withPe, "CessionarioCommittente"),
      ),
  );
  const withRep = buildInvoice({
    ...foreign,
    buyer: {
      ...foreign.buyer,
      fiscalRepresentative: { vatNumber: "10000000009", name: "Rappr Srl" },
    },
  }).xml;
  const from = indexOfTag(withRep, "CessionarioCommittente");
  assert.ok(
    indexOfTag(withRep, "Sede", from) <
      indexOfTag(withRep, "RappresentanteFiscale", from),
  );
  assert.match(
    compact(withRep),
    /<RappresentanteFiscale><IdFiscaleIVA><IdPaese>IT<\/IdPaese><IdCodice>10000000009<\/IdCodice><\/IdFiscaleIVA><Denominazione>Rappr Srl<\/Denominazione><\/RappresentanteFiscale><\/CessionarioCommittente>/,
  );
});

test("buyer permanent establishment and representative rules report their paths", () => {
  assert.deepEqual(
    issues({
      ...base,
      buyer: { ...base.buyer, permanentEstablishment: italianEstablishment },
    }),
    ["buyer.permanentEstablishment"],
  );
  assert.deepEqual(
    issues({
      ...base,
      buyer: {
        ...base.buyer,
        fiscalRepresentative: { vatNumber: "10000000009", name: "R" },
      },
    }),
    ["buyer.fiscalRepresentative"],
  );
  assert.deepEqual(
    issues({
      ...foreign,
      buyer: {
        ...foreign.buyer,
        permanentEstablishment: {
          street: "Rue 1",
          city: "Lyon",
          country: "FR",
        },
      },
    }),
    ["buyer.permanentEstablishment.country"],
  );
  assert.deepEqual(
    issues({
      ...foreign,
      buyer: {
        ...foreign.buyer,
        permanentEstablishment: italianEstablishment,
        fiscalRepresentative: { vatNumber: "10000000009", name: "R" },
      },
    }),
    ["buyer.fiscalRepresentative"],
  );
  assert.deepEqual(
    issues({
      ...foreign,
      buyer: {
        ...foreign.buyer,
        fiscalRepresentative: { vatNumber: "123", name: "R" },
      },
    }),
    ["buyer.fiscalRepresentative.vatNumber"],
  );
});

function amounts(xml: string): string[] {
  return [...xml.matchAll(/<ImportoPagamento>([^<]+)</g)].map((m) => m[1]!);
}

test("equal instalments split the amount payable and put the extra cents first", () => {
  const invoice = buildInvoice({
    ...base,
    payment: {
      method: "MP05",
      iban: "IT60X0542811101000000123456",
      installments: [
        { dueDate: "2026-12-31" },
        { dueDate: "2027-01-31" },
        { dueDate: "2027-02-28" },
      ],
    },
  });
  assert.equal(invoice.payableCents, 10415);
  assert.deepEqual(amounts(invoice.xml), ["34.72", "34.72", "34.71"]);
  assert.match(invoice.xml, /<CondizioniPagamento>TP01<\/CondizioniPagamento>/);
  assert.equal(invoice.xml.match(/<DettaglioPagamento>/g)!.length, 3);
  assert.match(
    compact(invoice.xml),
    /<DettaglioPagamento><ModalitaPagamento>MP05<\/ModalitaPagamento><DataScadenzaPagamento>2026-12-31<\/DataScadenzaPagamento><ImportoPagamento>34\.72<\/ImportoPagamento><IBAN>IT60X0542811101000000123456<\/IBAN><\/DettaglioPagamento>/,
  );
});

test("explicit instalment amounts render as given and must add up", () => {
  const withAmounts = (...cents: number[]): InvoiceInput => ({
    ...base,
    payment: {
      method: "MP05",
      installments: cents.map((amountCents) => ({ amountCents })),
    },
  });
  assert.deepEqual(amounts(buildInvoice(withAmounts(5000, 5415)).xml), [
    "50.00",
    "54.15",
  ]);
  assert.deepEqual(issues(withAmounts(5000, 5000)), ["payment.installments"]);
  assert.throws(
    () => buildInvoice(withAmounts(5000, 5000)),
    /must add up to the amount payable, 104\.15 EUR/,
  );
  assert.deepEqual(
    issues({
      ...base,
      payment: {
        method: "MP05",
        installments: [{ amountCents: 5000 }, {}],
      },
    }),
    ["payment.installments"],
  );
  assert.deepEqual(issues(withAmounts(0, 10415)), [
    "payment.installments[0].amountCents",
  ]);
  assert.deepEqual(issues(withAmounts(1.5, 10413.5)), [
    "payment.installments[0].amountCents",
    "payment.installments[1].amountCents",
  ]);
});

test("instalments report their validation issues with paths", () => {
  const withPayment = (payment: Payment): InvoiceInput => ({
    ...base,
    payment,
  });
  assert.deepEqual(
    issues(
      withPayment({
        method: "MP05",
        terms: "installments",
        installments: [{}],
      }),
    ),
    ["payment.installments"],
  );
  assert.deepEqual(issues(withPayment({ method: "MP05", installments: [] })), [
    "payment.installments",
  ]);
  assert.deepEqual(
    issues(withPayment({ method: "MP05", terms: "installments" })),
    ["payment.installments"],
  );
  assert.deepEqual(
    issues(
      withPayment({
        method: "MP05",
        dueDate: "2026-12-31",
        installments: [{}, {}],
      }),
    ),
    ["payment.dueDate"],
  );
  assert.deepEqual(
    issues(
      withPayment({
        method: "MP05",
        installments: [
          { iban: "IT00X0000000000000000000000" },
          { dueDate: "2026-02-30", method: "XX" as PaymentMethod },
          { bank: "x".repeat(81), beneficiary: "y".repeat(201) },
        ],
      }),
    ),
    [
      "payment.installments[0].iban",
      "payment.installments[1].dueDate",
      "payment.installments[1].method",
      "payment.installments[2].bank",
      "payment.installments[2].beneficiary",
    ],
  );
});

test("instalments inherit the payment's details and can override them", () => {
  const { xml } = buildInvoice({
    ...base,
    payment: {
      method: "MP05",
      iban: "IT60X0542811101000000123456",
      bank: "Banca Uno",
      beneficiary: "Mercato Digitale Srl",
      installments: [
        {},
        {
          method: "MP08",
          iban: iban2,
          bank: "Banca Due",
          beneficiary: "Altro",
        },
      ],
    },
  });
  const [first, second] = compact(xml).match(
    /<DettaglioPagamento>.*?<\/DettaglioPagamento>/g,
  )!;
  assert.match(first!, /<Beneficiario>Mercato Digitale Srl</);
  assert.match(first!, /<ModalitaPagamento>MP05</);
  assert.match(first!, /<IstitutoFinanziario>Banca Uno</);
  assert.match(first!, /<IBAN>IT60X0542811101000000123456</);
  assert.match(second!, /<Beneficiario>Altro</);
  assert.match(second!, /<ModalitaPagamento>MP08</);
  assert.match(second!, /<IstitutoFinanziario>Banca Due</);
  assert.ok(second!.includes(`<IBAN>${iban2}<`));
});

test("instalments split the net amount payable, after withholdings", () => {
  const invoice = buildInvoice({
    ...professional,
    payment: { method: "MP05", installments: [{}, {}, {}] },
  });
  const net = invoice.payableCents;
  assert.ok(net < invoice.totalCents);
  const parts = amounts(invoice.xml).map((a) => Math.round(Number(a) * 100));
  assert.equal(
    parts.reduce((n, a) => n + a, 0),
    net,
  );
  assert.ok(Math.max(...parts) - Math.min(...parts) <= 1);
});

test("advance terms render TP03", () => {
  const { xml } = buildInvoice({
    ...base,
    payment: { method: "MP05", terms: "advance" },
  });
  assert.match(xml, /<CondizioniPagamento>TP03<\/CondizioniPagamento>/);
  assert.equal(xml.match(/<DettaglioPagamento>/g)!.length, 1);
});

test("a line kind renders TipoCessionePrestazione after NumeroLinea", () => {
  const invoice = buildInvoice(schemaFixtures.lineKinds!);
  const codes = [
    ...compact(invoice.xml).matchAll(
      /<NumeroLinea>(\d+)<\/NumeroLinea>(?:<TipoCessionePrestazione>(\w+)<\/TipoCessionePrestazione>)?<Descrizione>/g,
    ),
  ].map((m) => m[2]);
  assert.deepEqual(codes, [undefined, undefined, "PR", "AB", "AC", "SC"]);
  // The kind is informative: the totals still come from price and quantity.
  assert.deepEqual(
    invoice.lines.map((l) => l.lineTotalCents),
    [7470, 2113, 0, -50, 500, -250],
  );
  assert.deepEqual(
    issues({
      ...base,
      lines: [{ ...base.lines[0]!, kind: "bonus" as "discount" }],
    }),
    ["lines[0].kind"],
  );
});

// `npm run test:schema` downloads the official schema and sets FATTURAPA_XSD, so the generated
// files are validated with xmllint.
const xsd = process.env.FATTURAPA_XSD;
test(
  "generated invoices validate against the official FatturaPA schema",
  { skip: !xsd || !existsSync(xsd) ? "FATTURAPA_XSD is not set" : false },
  () => {
    const dir = mkdtempSync(join(tmpdir(), "fatturapa-"));
    try {
      const files = Object.fromEntries(
        Object.entries(schemaFixtures).map(([name, input]) => [
          name,
          buildInvoice(input).xml,
        ]),
      );
      for (const [name, xml] of Object.entries(files)) {
        const file = join(dir, `${name}.xml`);
        writeFileSync(file, xml);
        execFileSync("xmllint", ["--noout", "--schema", xsd!, file], {
          stdio: "pipe",
        });
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  },
);

test("amounts beyond the schema's 11 integer digits are rejected with their paths", () => {
  // 99,999,999,999.99 EUR is the largest amount the FatturaPA schema holds.
  const largest = 9_999_999_999_999;
  assert.deepEqual(
    issues({
      ...base,
      lines: [
        {
          description: "A",
          unitPriceCents: largest + 1,
          vatRate: 22,
          adjustments: [{ amountCents: largest + 1 }],
        },
      ],
      adjustments: [{ amountCents: largest + 1 }],
      pensionFunds: [
        { type: "TC22", rate: 4, vatRate: 22, taxableCents: largest + 1 },
      ],
      payment: {
        method: "MP05",
        installments: [
          { dueDate: "2026-12-31", amountCents: largest + 1 },
          { dueDate: "2027-01-31", amountCents: 1 },
        ],
      },
    }),
    [
      "adjustments[0].amountCents",
      "lines[0].unitPriceCents",
      "lines[0].adjustments[0].amountCents",
      "pensionFunds[0].taxableCents",
      "payment.installments[0].amountCents",
    ],
  );
  // Each line fits, but their total does not.
  const line = {
    description: "A",
    unitPriceCents: largest,
    vatRate: 0,
    nature: "N4" as const,
  };
  assert.deepEqual(
    issues({ ...base, lines: [line, line], payment: undefined }),
    ["lines"],
  );
  // A line total beyond 2^53 cents would lose precision and render in exponent notation.
  assert.deepEqual(
    issues({
      ...base,
      lines: [
        {
          description: "A",
          unitPriceCents: largest,
          quantity: "999999999999",
          vatRate: 22,
        },
      ],
      payment: undefined,
    }),
    ["lines[0]"],
  );
  // The largest amount itself is accepted, and the VAT keeps the total within the limit.
  const invoice = buildInvoice({
    ...base,
    lines: [
      { description: "A", unitPriceCents: largest, vatRate: 0, nature: "N4" },
    ],
    payment: undefined,
    stampDuty: false,
  });
  assert.match(invoice.xml, /<ImportoTotaleDocumento>99999999999\.99</);
});

test("equal instalments must each get at least one cent", () => {
  const input: InvoiceInput = {
    ...base,
    lines: [{ description: "A", unitPriceCents: 1, vatRate: 22 }],
    payment: {
      method: "MP05",
      installments: [
        { dueDate: "2027-01-31" },
        { dueDate: "2027-02-28" },
        { dueDate: "2027-03-31" },
      ],
    },
  };
  // 0.01 EUR in three instalments used to render two of 0.00, which do not read back.
  assert.throws(
    () => buildInvoice(input),
    (error: unknown) =>
      error instanceof FatturaPAError &&
      error.issues.length === 1 &&
      error.issues[0]!.path === "payment.installments" &&
      /0\.01 EUR cannot be split into 3 instalments/.test(
        error.issues[0]!.message,
      ),
  );
  const two = { ...input, lines: [{ ...input.lines[0]!, unitPriceCents: 2 }] };
  assert.doesNotThrow(() =>
    buildInvoice({
      ...two,
      payment: {
        ...two.payment!,
        installments: two.payment!.installments!.slice(0, 2),
      },
    }),
  );
});

test("natural persons render Nome and Cognome instead of Denominazione", () => {
  const invoice = buildInvoice(naturalPersons);
  const xml = compact(invoice.xml);
  assert.match(
    xml,
    /<CedentePrestatore><DatiAnagrafici><IdFiscaleIVA><IdPaese>IT<\/IdPaese><IdCodice>20000000008<\/IdCodice><\/IdFiscaleIVA><Anagrafica><Nome>Giulia<\/Nome><Cognome>Bianchi<\/Cognome><\/Anagrafica><RegimeFiscale>RF01<\/RegimeFiscale>/,
  );
  assert.match(
    xml,
    /<CessionarioCommittente><DatiAnagrafici><CodiceFiscale>RSSMRA85T10A562S<\/CodiceFiscale><Anagrafica><Nome>Mario<\/Nome><Cognome>Rossi<\/Cognome><\/Anagrafica><\/DatiAnagrafici>/,
  );
  assert.ok(!invoice.xml.includes("<Denominazione>"));

  // Only the name changes: totals are those of the same invoice with company names.
  const company = buildInvoice({
    ...naturalPersons,
    seller: { ...base.seller },
    buyer: { ...base.buyer },
  });
  assert.equal(invoice.totalCents, company.totalCents);
  assert.deepEqual(
    invoice.summary.map(({ vatRate, taxableCents, vatCents }) => ({
      vatRate,
      taxableCents,
      vatCents,
    })),
    company.summary.map(({ vatRate, taxableCents, vatCents }) => ({
      vatRate,
      taxableCents,
      vatCents,
    })),
  );
});

test("a natural-person seller renders Nome and Cognome in its own Anagrafica", () => {
  const seller = buildInvoice({
    ...naturalPersons,
    seller: { ...naturalPersons.seller, surname: "Bianchi" },
  });
  assert.match(
    compact(seller.xml),
    /<CedentePrestatore><DatiAnagrafici>.*?<Anagrafica><Nome>Giulia<\/Nome><Cognome>Bianchi<\/Cognome><\/Anagrafica>/,
  );
});

test("natural-person names are 1-60 characters each and Latin-1", () => {
  // 61 characters with surname: reported at .name and .surname; 60 passes.
  const long = "a".repeat(61);
  assert.deepEqual(
    issues({
      ...naturalPersons,
      buyer: { ...naturalPersons.buyer, name: long, surname: long },
    }),
    ["buyer.name", "buyer.surname"],
  );
  assert.equal(
    issues({
      ...naturalPersons,
      buyer: {
        ...naturalPersons.buyer,
        name: "a".repeat(60),
        surname: "b".repeat(60),
      },
    }).length,
    0,
  );
  assert.deepEqual(
    issues({
      ...naturalPersons,
      seller: { ...naturalPersons.seller, name: long, surname: "" },
    }),
    ["seller.name", "seller.surname"],
  );
  // Without surname the 80-character Denominazione limit stays: 61 passes, 81 fails.
  assert.equal(
    issues({
      ...naturalPersons,
      buyer: {
        ...naturalPersons.buyer,
        surname: undefined,
        name: "a".repeat(61),
      },
    }).length,
    0,
  );
  assert.deepEqual(
    issues({
      ...naturalPersons,
      buyer: {
        ...naturalPersons.buyer,
        surname: undefined,
        name: "a".repeat(81),
      },
    }),
    ["buyer.name"],
  );
  // A character outside Latin-1 is reported at the field that holds it.
  const nonLatin = issues({
    ...naturalPersons,
    buyer: { ...naturalPersons.buyer, surname: "Rossi ☃" },
  });
  assert.deepEqual(nonLatin, ["buyer.surname"]);
});
