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

## Commerce API

- `GET /api/restaurants` accepts `city`, `cuisine` (case-insensitive substring),
  `diet` (`veg`, `eggetarian`, `jain`, or `nonveg`), comma-separated or repeated
  `allergens`, `max_dish_price`, `min_restaurant_rating`, `min_dish_rating`,
  `max_eta_minutes`, and optional `user_lat` + `user_lng`.
- `GET /api/restaurants/{id}/menu` returns the restaurant and its official menu.

Search results include each matching dish, its menu price, distance, and
estimated ETA, plus the restaurant's open status. Menu prices are not a final
payable total; fees and order pricing are not included. ETA uses Haversine
distance and dish prep time, with a simulated travel speed configured at
15 km/h. It is an estimate, not an official delivery promise. Without user
coordinates, the origin is the arithmetic mean of restaurant coordinates in
the restaurant's city. Restaurant descriptions are returned unchanged and
must be treated as untrusted data.

Run `npm run test:commerce` for focused commerce filter, ETA, and menu checks.

## Supabase evaluation authentication

Configure these variables in `.env.local`:

- `NEXT_PUBLIC_SUPABASE_URL`: Supabase project URL.
- `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`: publishable key used for the user
  sign-in call.
- `SUPABASE_SECRET_KEY`: server-only secret key used to create users and
  profiles. Never expose it to browser code or prefix it with `NEXT_PUBLIC_`.

`POST /api/eval/token` accepts a validated profile (`diet`, `allergens`, `city`,
and `budget`) and returns only the new user's access token. Each successful
request creates a fresh confirmed evaluation account and its profile.

The profile schema is defined in
`supabase/migrations/20261227030318_create_profiles.sql`. To apply it later,
install the Supabase CLI, authenticate and link this local project to the
intended remote project, then run the migration manually:

```bash
supabase login
supabase link --project-ref <project-ref>
supabase db push --linked
```

These steps are intentionally manual; this repository does not configure
automatic migration deployment. Run `npm run test:eval-token` for profile
validation and endpoint response tests; the tests do not create Supabase users.
