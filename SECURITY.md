# Security policy

## Reporting a vulnerability

Please do not open a public issue for a security problem. Report it privately by email to **luciano@lucianonery.dev**, with a description, the input that triggers it (with invented data, not a real invoice), and a suggested fix if you have one.

I aim to acknowledge a report within a few days, keep you informed while it is fixed, and credit you in the changelog if you wish. Please allow a reasonable window for a fix to be released before disclosing it.

## Supported versions

Fixes go into the latest release of each package (`@lucianonerydev/fatturapa` and `@lucianonerydev/fatturapa-pdf`). Older versions are not patched.

## Scope

The parts most exposed to untrusted input are the readers:

- **`parseInvoice`** parses XML from unknown senders. It rejects `DOCTYPE` and other markup declarations, so entities are never declared or expanded and external resources are never loaded (no XXE, no billion laughs). It rejects characters XML 1.0 does not allow and elements nested deeper than 100 levels. It has no size limit of its own: time and memory grow with the input, see [Untrusted files](docs/guide.md#untrusted-files) for measurements, so cap the size of uploads before calling it.
- **`.p7m` files** are unwrapped to the signed XML. **The signature is not verified**: neither the signer, the certificate chain nor the integrity of the content. Do not treat a file as authentic because `parseInvoice` read it. A way around this is not a vulnerability in the library; a crash, hang or wrong extraction is.
- **`buildInvoice`** escapes all text it writes into XML. Input that produces malformed or schema-invalid XML without an error is a bug worth reporting.

Out of scope: tax correctness of an invoice (VAT rates and natures are the caller's choice), and anything that depends on SDI or on the transmission channel.
