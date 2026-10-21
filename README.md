# leap-api

Unofficial API reference for Lutron LEAP, the local JSON API on RA3,
HomeWorks QSX and Caseta processors.

- Docs: <https://alxgmpr.github.io/leap-api/>
- OpenAPI 3.1: <https://alxgmpr.github.io/leap-api/openapi.yaml>

Not affiliated with Lutron Electronics.

## Build

```bash
npm install
npm run bundle       # spec/ -> dist/openapi.yaml
npm run build:site   # dist/ + docs/guide.md -> site/
npm test
```

## Layout

- `docs/guide.md` — protocol guide (the site's front page)
- `spec/` — paths and schemas, bundled into `dist/openapi.yaml`
- `fixtures/` — redacted captured traffic, used for examples and tests
