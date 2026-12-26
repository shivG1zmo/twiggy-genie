# Twiggy Genie

A first-step food discovery interface for noting what sounds good and what
matters when comparing quality and real cost.

## Run locally

```bash
npm install
npm run dev
```

Open [http://localhost:3000](http://localhost:3000). The health endpoint is
available at [http://localhost:3000/api/health](http://localhost:3000/api/health).

## Seed catalog

The supplied dataset is preserved in
`data/seed/twiggy_genie_v1/`. Server-side catalog lookups are in
`src/lib/catalog.ts`.

Run `npm run validate:data` to check the JSON against the supplied README
contract. Validation reports source discrepancies instead of changing the
dataset.
