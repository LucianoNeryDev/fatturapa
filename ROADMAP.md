# Roadmap

Planned, roughly in order:

- **More document types**: fees (TD06), reverse-charge integrations and self-invoices (TD16–TD19), and the other TD codes SDI accepts.
- **Transport and delivery notes**: `DatiTrasporto` and `DatiDDT` for deferred invoices.

Done:

- **Natural persons** (done 2026-12-26): `seller.surname` and `buyer.surname` write `Nome` and `Cognome` instead of `Denominazione` for sole traders and private buyers, and `parseInvoice` reads them back.

Signing and SDI transmission stay out of scope: they belong to the SDI channel or intermediary you use.
