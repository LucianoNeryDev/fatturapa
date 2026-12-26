// Fictional sample invoices. Every party, number, address, IBAN, CIG and CUP below is made up:
// the VAT numbers and the codice fiscale only pass the checksums, and the IBAN is the usual
// documentation example. They are rendered by examples/generate.ts and checked by
// test/examples.test.ts.
import type { InvoiceInput } from "../src/index.js";

const notice =
  "ESEMPIO FITTIZIO: dati inventati, documento senza valore fiscale.";

const seller: InvoiceInput["seller"] = {
  vatNumber: "20000000008",
  name: "Fornitore Esempio Srl",
  taxRegime: "RF01",
  address: {
    street: "Via dell'Esempio",
    streetNumber: "1",
    postalCode: "25100",
    city: "Brescia",
    province: "BS",
  },
};

const buyer: InvoiceInput["buyer"] = {
  vatNumber: "10000000009",
  name: "Cliente Esempio Spa",
  recipientCode: "ABC1234",
  address: {
    street: "Via Fittizia",
    streetNumber: "2",
    postalCode: "20100",
    city: "Milano",
    province: "MI",
  },
};

const transmitter: InvoiceInput["transmitter"] = {
  code: "20000000008",
  sequence: "00001",
};

const iban = "IT60X0542811101000000123456";

export const examples: Record<string, { title: string; input: InvoiceInput }> =
  {
    "01-b2b-invoice": {
      title:
        "Business invoice (FPR12, TD01): two VAT rates, a line discount in cascade, a document discount, bank transfer",
      input: {
        number: "1/2026",
        date: "2026-03-02",
        seller,
        buyer,
        transmitter,
        description: notice,
        lines: [
          {
            description: "Consulenza sviluppo software",
            quantity: "12.5",
            unit: "ore",
            unitPriceCents: 6000,
            vatRate: 22,
            adjustments: [{ percent: 10 }, { amountCents: 500 }],
          },
          {
            description: "Manuale tecnico stampato",
            quantity: 3,
            unitPriceCents: 1990,
            vatRate: 4,
          },
        ],
        adjustments: [
          { percent: 2, description: "Sconto pagamento anticipato" },
        ],
        payment: { method: "MP05", dueDate: "2026-04-01", iban },
      },
    },
    "02-professional-instalments": {
      title:
        "Professional's invoice (FPR12, TD01): INPS 4% rivalsa subject to withholding, 20% withholding tax, three instalments, stamp duty on the exempt line",
      input: {
        number: "2/2026",
        date: "2026-03-16",
        seller: { ...seller, name: "Studio Tecnico Esempio" },
        buyer,
        transmitter: { ...transmitter, sequence: "00002" },
        description: notice,
        lines: [
          {
            description: "Progettazione impianto",
            unitPriceCents: 250000,
            vatRate: 22,
            withholding: true,
          },
          {
            description: "Anticipazione spese art. 15",
            unitPriceCents: 8000,
            vatRate: 0,
            nature: "N1",
            legalReference: "Escluse art. 15 DPR 633/72",
          },
        ],
        // The contribution is due on the fee, not on the expenses: hence taxableCents.
        pensionFunds: [
          {
            type: "TC22",
            rate: 4,
            vatRate: 22,
            withholding: true,
            taxableCents: 250000,
          },
        ],
        withholdings: [{ type: "RT01", rate: 20, reason: "A" }],
        payment: {
          method: "MP05",
          iban,
          installments: [
            { dueDate: "2026-04-15" },
            { dueDate: "2026-05-15" },
            { dueDate: "2026-06-15" },
          ],
        },
      },
    },
    "03-public-administration": {
      title:
        "Public administration invoice (FPA12, TD01): office code, contract with CIG and CUP, split payment",
      input: {
        format: "FPA12",
        number: "3/2026",
        date: "2026-04-01",
        seller,
        buyer: {
          fiscalCode: "80012000826",
          name: "Ente Pubblico Esempio",
          recipientCode: "UF0000",
          address: {
            street: "Piazza Immaginaria",
            streetNumber: "3",
            postalCode: "25100",
            city: "Brescia",
            province: "BS",
          },
        },
        transmitter: { ...transmitter, sequence: "00003" },
        description: notice,
        vatExigibility: "S",
        contractReference: {
          id: "REP. 1/2026",
          date: "2026-01-15",
          cig: "Z000000000",
          cup: "J00J00000000000",
        },
        lines: [
          {
            description: "Manutenzione sito istituzionale, primo trimestre",
            quantity: 3,
            unit: "mesi",
            unitPriceCents: 45000,
            vatRate: 22,
          },
        ],
        payment: { method: "MP05", dueDate: "2026-05-01", iban },
      },
    },
    "04-credit-note": {
      title: "Credit note (FPR12, TD04) correcting part of the first example",
      input: {
        type: "TD04",
        number: "4/2026",
        date: "2026-03-20",
        seller,
        buyer,
        transmitter: { ...transmitter, sequence: "00004" },
        description: notice,
        linkedInvoices: [{ number: "1/2026", date: "2026-03-02" }],
        lines: [
          {
            description: "Storno manuale tecnico non consegnato",
            unitPriceCents: 1990,
            vatRate: 4,
          },
        ],
      },
    },
    "05-natural-persons": {
      title:
        "Natural persons (FPR12, TD01): a sole trader invoicing a private buyer, Nome and Cognome for both parties",
      input: {
        number: "5/2026",
        date: "2026-05-04",
        seller: { ...seller, name: "Giulia", surname: "Bianchi" },
        buyer: {
          fiscalCode: "RSSMRA85T10A562S",
          name: "Mario",
          surname: "Rossi",
          address: {
            street: "Via Fittizia",
            streetNumber: "4",
            postalCode: "25100",
            city: "Brescia",
            province: "BS",
          },
        },
        transmitter: { ...transmitter, sequence: "00005" },
        description: notice,
        lines: [
          {
            description: "Consulenza sviluppo software",
            quantity: "4",
            unit: "ore",
            unitPriceCents: 5000,
            vatRate: 22,
          },
        ],
        payment: { method: "MP05", dueDate: "2026-06-03", iban },
      },
    },
  };
