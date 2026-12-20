# Contributing

Thanks for helping with fatturapa. This page covers the rules the library keeps and the checks to run before you open a pull request.

## Principles

- **No runtime dependencies.** fatturapa is a dependency-free TypeScript library. Do not add runtime dependencies; development tooling goes in `devDependencies`.
- **Exact money.** Amounts are integer cents and quantities are 8-decimal fixed point (`bigint`). Never compute money with floating point.
- **Exhaustive validation.** Report every issue with its input path instead of throwing on the first one.
- **Schema order.** Elements must follow the order of the official FatturaPA schema. Run `npm run test:schema` after any change to the generated XML.

## Setup

You need Node.js 20 or later.

```sh
npm ci
```

## Checks

Run these before you commit. CI runs them on Node 20, 22, 24 and 26, with `npm audit --audit-level=high` and `npm pack --dry-run`, for this package and `packages/pdf`. The workflow lives in `.forgejo/workflows/ci.yml` (Forgejo, canonical) and `.github/workflows/ci.yml` (GitHub mirror); keep the two in step.

```sh
npm run typecheck
npm test
npm run format:check   # npm run format fixes the formatting
npm run test:schema    # runs the tests against the official XSD 1.2.2 and 1.2.4 (needs curl and xmllint)
```

`npm test` includes property-based tests (`test/properties.test.ts`, with fast-check): they generate random invoices and check the amounts against exact arithmetic, and feed the reader random and corrupted files. A failure prints the seed and the smallest failing input; pass the seed to `fc.assert(..., { seed })` to reproduce it. `npm run typecheck` checks the tests as well as the sources.

## Documentation

Document user-visible changes in the same pull request:

- `docs/guide.md` for anything that changes how the library is used.
- `README.md` when the change affects the front door (features, install, supported documents).
- `CHANGELOG.md` for every user-visible change.

## Pull requests

Branch from `dev`, keep each pull request focused on one change, and open it against `dev`. Short, descriptive commit messages are enough.
