# fatturapa

Build, validate and read Italian electronic invoices (FatturaPA FPR12 and FPA12) in TypeScript. You pass amounts in integer euro cents; the library computes the totals the way SDI recomputes them, checks the invoice for the content errors SDI rejects that can be detected from the invoice alone, and returns the XML file with its SDI file name. Zero runtime dependencies.

> This branch documents the next release, 0.2.0, which is not published yet. The version on npm is 0.1.1: see its README [on npm](https://www.npmjs.com/package/@lucianonerydev/fatturapa/v/0.1.1) or on the `master` branch.

I wrote it for a B2B marketplace that issues invoices on its sellers' behalf. Most FatturaPA packages turn a JSON tree you've already filled into XML, so the totals, the VAT summary and the consistency checks are left to you. This one takes the business data and owns the arithmetic.

```ts
import { buildInvoice } from "@lucianonerydev/fatturapa";

const { xml, fileName, totalCents } = buildInvoice({
  number: "1/A",
  date: "2026-10-20",
  seller: {
    vatNumber: "20000000008",
    name: "Fornitore Esempio Srl",
    taxRegime: "RF01",
    address: {
      street: "Via Milano 12",
      postalCode: "25126",
      city: "Brescia",
      province: "BS",
    },
  },
  buyer: {
    vatNumber: "10000000009",
    name: "Cliente Esempio Spa",
    address: {
      street: "Via Milano 10",
      postalCode: "25126",
      city: "Brescia",
      province: "BS",
    },
  },
  transmitter: { code: "20000000008", sequence: "00001" },
  lines: [
    {
      description: "Prodotto alimentare",
      quantity: 3,
      unit: "kg",
      unitPriceCents: 2490,
      vatRate: 10,
      adjustments: [{ percent: 10 }],
    },
  ],
  payment: {
    method: "MP05",
    dueDate: "2026-11-19",
    iban: "IT60X0542811101000000123456",
  },
});
// fileName: "IT20000000008_00001.xml", totalCents: 7395
```

## What it does

- **Totals.** Line totals, the VAT summary per rate and nature, and the document total. VAT is rounded once per rate on the summed taxable amount, as SDI checks it. You never pass a total that could disagree.
- **Validation.** Every problem is reported at once, with the path of the input field (`FatturaPAError.issues`):
  - Partita IVA, codice fiscale and IBAN checksums
  - recipient code and PEC
  - Natura required exactly when the rate is 0
  - flat-rate (`RF19`) lines
  - credit-note references
  - dates and lengths
  - characters outside Latin-1; typographic quotes and dashes become ASCII
- **Discounts and surcharges.** Percentages or per-unit amounts on each line, applied in cascade (`ScontoMaggiorazione`), and discounts or surcharges on the whole invoice, spread over the VAT rates as `SC`/`AC` lines so the VAT summary stays consistent.
- **Withholding tax and pension funds.** Ritenute (RT01–RT06) and casse previdenziali (TC01–TC22), with the net amount payable after withholdings and split payment.
- **Payment.** Bank details, payment terms and instalments that add up exactly to the amount payable.
- **Public administration.** FPA12 invoices with the IPA office code, CIG, CUP, contract and agreement references.
- **Natural persons.** Sellers and buyers who are people (sole traders, private buyers) with `name` and `surname`, written as `Nome` and `Cognome` instead of `Denominazione`.
- **Foreign parties.** Foreign buyers (tax identifier, recipient code `XXXXXXX`, CAP `00000`), non-resident sellers with an Italian VAT number, fiscal representatives and permanent establishments.
- **Document types.** Invoices (TD01), credit notes (TD04), debit notes (TD05) and deferred invoices (TD24).
- **Third-party issuing.** A platform can issue in the seller's name (`SoggettoEmittente` TZ).
- **Other content.** Automatic virtual stamp duty and purchase-order references.
- **Reading.** `parseInvoice` reads received XML and `.p7m` files into the same input shape, with the declared amounts, the attachments and a list of the elements it can't represent. For a `.p7m` it only extracts the signed XML: **it does not verify the signature**, the signer or the certificate. The XML parser rejects `DOCTYPE` declarations, so entities are never expanded and no external resource is loaded.
- **Helpers.** `allocateCents` splits an amount proportionally with parts that add up exactly; the identifier validators are exported too.

## What is checked, and what is not

`buildInvoice` checks, on every call, everything that can be decided from the invoice alone: the arithmetic and consistency of totals, VAT summary, withholdings, pension funds and instalments; the format and checksums of Partita IVA, codice fiscale and IBAN; recipient codes and PEC; codes against the schema's lists; lengths, dates, the character set and the schema's amount limits. It does not run the XML schema at runtime. The test suite does: generated files validate against the official FatturaPA schema, versions 1.2.2 and 1.2.4, the current one (`npm run test:schema`, see [the guide](docs/guide.md#validating-against-the-official-schema)).

It does **not** check:

- whether a VAT number or codice fiscale exists or is active, or whether a recipient code or PEC belongs to the buyer;
- duplicate invoice numbers or file names, which depend on your records;
- whether the VAT rates, natures and legal references on your lines are right for the transaction: that is tax advice, for you and your accountant;
- signatures: it does not sign files, and it does not verify the signature of a `.p7m` it reads.

It does not transmit invoices either: send the XML through an SDI intermediary or your own SDI channel. The tests do not submit files to SDI, and a file that passes every check here can still be rejected by SDI or by the recipient.

Not supported yet: document types other than TD01, TD04, TD05 and TD24, and transport or delivery-note data. See the [roadmap](ROADMAP.md).

The PDF courtesy copy is a separate package, [`@lucianonerydev/fatturapa-pdf`](packages/pdf/README.md).

## API

| Export                                                                                              | Description                                                                                                                                       |
| --------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| `buildInvoice(input: InvoiceInput): Invoice`                                                        | Validates and renders an invoice: `{ xml, fileName, ...totals }`. Throws `FatturaPAError`.                                                        |
| `computeTotals(input): InvoiceTotals`                                                               | The same totals without validation or XML, e.g. for a checkout page.                                                                              |
| `parseInvoice(file: string \| Uint8Array): ParsedInvoiceFile`                                       | Reads a received XML or `.p7m` file into `InvoiceInput` plus the declared amounts, attachments and unsupported elements. Throws `FatturaPAError`. |
| `FatturaPAError`                                                                                    | `issues: { path, message }[]`, every problem with the path of the input field or XML element.                                                     |
| `isValidVatNumber`, `isValidFiscalCode`, `isValidIban`, `isValidRecipientCode`, `compactIdentifier` | The identifier checks `buildInvoice` uses.                                                                                                        |
| `allocateCents(total, weights)`, `formatCents(cents)`                                               | Proportional split that always adds up; `1234` → `"12.34"`.                                                                                       |
| `taxRegimes`, `natures`, `paymentMethods`, `withholdingTypes`, `paymentReasons`, `pensionFundTypes` | The accepted codes, as arrays.                                                                                                                    |

All types (`InvoiceInput`, `InvoiceLine`, `Payment`, `ReceivedInvoice`, ...) are exported. The [guide](docs/guide.md) documents every field and rule.

## Install

```sh
npm install @lucianonerydev/fatturapa
```

It needs Node.js 20 or later (CI tests 20, 22, 24 and 26) and ships ES modules with type declarations. It uses no Node.js APIs, only `TextEncoder` and `TextDecoder`. A browser bundle built with esbuild ran `buildInvoice` and `parseInvoice` correctly in headless Chrome 153; browsers are not part of CI.

## Documentation

- [Guide](docs/guide.md): every input field, the computation and validation rules, withholdings and pension funds, public administration, foreign parties, discounts, stamp duty, credit notes, reading invoices, errors and helpers.
- [Examples](examples/README.md): fictional invoices in XML and PDF, generated by the library.
- [Changelog](CHANGELOG.md)
- [Security policy](SECURITY.md)

## Development

```sh
npm install
npm test             # unit tests
npm run test:schema  # also validates generated files against the official XSD 1.2.2 and 1.2.4 (needs curl and xmllint)
npm run build
```

See [CONTRIBUTING.md](CONTRIBUTING.md) for the project rules and the checks to run before a pull request.

## License

[MIT](LICENSE) © Luciano Nery
