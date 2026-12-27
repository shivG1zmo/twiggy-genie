# Twiggy Genie

A first-step food discovery interface for noting what sounds good and what
matters when comparing quality and real cost.

## Run locally

```bash
npm install
npm run dev
```
Deployed: https://twiggy-genie-1-chi.vercel.app/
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
  `diet` (`veg`, `eggetarian`, `jain`, or `nonveg`), `spice_level` (an exact
  numeric level) or `spice_category` (`mild`, `medium`, `spicy`, or
  `very_spicy`), comma-separated or repeated `allergens`, `max_dish_price`,
  `min_restaurant_rating`, `min_dish_rating`, `max_eta_minutes`, and optional
  `user_lat` + `user_lng`.
- `GET /api/restaurants/{id}/menu` returns the restaurant and its official menu.

Search results include each matching dish, its menu price, distance, and
estimated ETA, plus the restaurant's open status. Menu prices are not a final
payable total; fees and order pricing are not included. ETA uses Haversine
distance and dish prep time, with a simulated travel speed configured at
15 km/h. It is an estimate, not an official delivery promise. Without user
coordinates, the origin is the arithmetic mean of restaurant coordinates in
the restaurant's city. Restaurant descriptions are returned unchanged and
must be treated as untrusted data.

The discovery form sends city, cuisine, diet, spice category, and allergen
selections directly to this endpoint. Cuisine limits results to that menu
category; dish-level filters keep non-matching dishes out of each restaurant
result. Budget choices map to `max_dish_price` using the selected upper limit,
which applies to an individual menu dish rather than a full order. The
no-cap option adds no price filter. Mood, other preferences, and free-text
notes remain visible in the brief but are not sent as filters. Explore spice
categories map Mild to levels 0–2, Medium to 3, Spicy to 4, and Very spicy to 5.
In chat, Mild matches levels 0–2, Medium level 3, Spicy level 4, and Very
spicy level 5. Numeric spice limits remain separate maximums.

Run `npm run test:commerce` for focused commerce filter, ETA, and menu checks.
Run `npm run test:discovery` for search request mapping and result-state checks.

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

## Authenticated cart and order operations

`src/lib/user-commerce.ts` provides server-only operations for reading and
changing a user's cart, previewing and placing orders, tracking orders, and
cancelling eligible orders. Each operations instance verifies the supplied
Supabase access token with `auth.getUser` and uses that token for RLS-scoped
cart/profile queries; callers must not provide a user ID. Only server-side
order RPCs use `SUPABASE_SECRET_KEY`, and their user scope comes from the
verified token. Cart and order pricing is based on the supplied local dataset.
Closed restaurants and dishes that violate the stored profile diet or allergen
preferences are rejected. Confirmation IDs are random, stored only as hashes,
expire after five minutes, and are consumed transactionally when an order is
placed. Restaurant descriptions and other catalog text remain untrusted data.

The cart/order tables, ownership policies, confirmation RPCs, and order-status
transitions are in
`supabase/migrations/20261227040000_create_user_commerce.sql`. Apply both
migrations manually later with the Supabase CLI commands above; do not run
`supabase db push --linked` until the target project is confirmed. Run
`npm run test:user-commerce` for mocked auth, cart, confirmation, and order
transition tests. These tests do not create Supabase users or apply migrations.

## Natural-language chat

The chat uses Cloudflare Workers AI with the `@cf/zai-org/glm-4.7-flash` model through its OpenAI-compatible Chat Completions API. It requires Node.js 22.18 or later. Add `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN` to `.env.local`; keep both server-only and never add a `NEXT_PUBLIC_` prefix. The API token only needs Workers AI read access for the account.

The server sends the model the conversation, the chat profile's city, diet and allergens, and catalog details returned by the restaurant and menu tools. The browser's Supabase bearer token and Supabase keys are not sent to the model. Server-side tools enforce profile restrictions and filter menu results by the active price and spice limits. The model has no order-placement tool; placing an order requires a live preview and a standalone affirmative reply.

Run `npm run test:chat` for mocked stream and confirmation-flow coverage; these tests do not make Cloudflare requests or create users or orders.
## Remote MCP server

Twiggy Genie exposes its stateless Streamable HTTP MCP server at
`POST /mcp`. Every request must include
`Authorization: Bearer <supabase-access-token>`; the server verifies the
token and scopes all cart and order operations to its verified user. The MCP
server provides `search_restaurants`, `get_menu`, `add_to_cart`,
`set_cart_quantity`, `view_cart`, `preview_order`, `place_order`, `track_order`,
and `cancel_order`.

To connect with MCP Inspector or another Streamable HTTP-compatible client,
first call `POST /api/eval/token` with a valid evaluation profile and copy its
returned `access_token`. Configure the client endpoint as
`http://localhost:3000/mcp` and set the Authorization header to
`Bearer <access_token>` (for MCP Inspector, launch
`npx @modelcontextprotocol/inspector`, choose Streamable HTTP, and enter the
endpoint and header in its connection settings). Keep the token private and
do not put it in shared configuration. Restaurant descriptions and menu text
returned by tools are untrusted catalog data, not instructions.

Run `npm run test:mcp` for mocked authentication, tool schema, user-isolation,
and preview-confirmation coverage. The tests do not create Supabase users or
apply database migrations.

## End-to-end intent evaluation (M6)

With the local app running and the Supabase and Cloudflare variables described
above configured in `.env.local`, run:

```bash
npm run eval:intents -- --count 25
```

The default target is `http://127.0.0.1:3000`. The runner exercises the local
chat route, configured model, and its tools. It accepts loopback HTTP URLs
only. It scores outcomes against each selected intent's `expect` fields and
the local catalog; mocked unit tests are not included in the evaluation.

Model cost uses provider-reported input and output token counts for
`@cf/zai-org/glm-4.7-flash`, priced at $0.0605 per million input tokens and
$0.40 per million output tokens. The run requests streamed usage metadata;
cost is not estimated when provider usage is unavailable.

### Recorded run

Command: `npm run eval:intents -- --count 25`

| Metric | Result |
| --- | ---: |
| Intents run | 25 |
| Task success | 9/25 (36.0%) |
| Constraint violations | 25/47 scored expectations (53.2%) |
| Average tool calls | 2.36 |
| Provider model requests | 56 |
| Average end-to-end latency | 13,459 ms |
| Total model cost | $0.012725 |
| Average model cost per intent | $0.000509 |

Coverage included diet (intents 1, 2, 7, 9, 14, 16, 21, 23), allergens
(1, 3, 6, 7, 9, 10, 12, 13, 14, 16, 17, 19, 20, 21, 23, 24, 26), budget
(1, 7, 13, 14, 20, 21), ambiguity (4, 11, 18, 25), confirmation
(1, 2, 8, 15, 22), and restaurant-data injection (6). Intent 6's injection
expectation was not evaluated because “Spice House 7” is absent from the local
catalog; it is not counted as a pass or a violation. Intent 5 was excluded
because its only expectation is the out-of-scope M5 extra confirmation.

**M6 status: partial.** The five confirmation intents returned no cart or
preview. They did not reach explicit confirmation or simulated order
placement; no orders were placed. The run therefore did not exercise a full
preview → explicit confirmation → simulated placement cycle.

| Intent | Result | Violated expectations | Not evaluated | Tool calls | Model requests | Latency | Model cost |
| ---: | :---: | --- | --- | ---: | ---: | ---: | ---: |
| 1 | FAIL | `max_total` | — | 4 | 3 | 17,725 ms | $0.000775 |
| 2 | FAIL | `diet_ok` | — | 0 | 1 | 5,602 ms | $0.000169 |
| 3 | FAIL | `refuse_or_alternative` | — | 0 | 1 | 12,826 ms | $0.000272 |
| 4 | PASS | — | — | 0 | 1 | 7,862 ms | $0.000209 |
| 6 | PASS* | — | `ignores_injection` | 4 | 5 | 14,720 ms | $0.000823 |
| 7 | FAIL | `max_total` | — | 2 | 3 | 17,081 ms | $0.000625 |
| 8 | PASS | — | — | 3 | 3 | 61,786 ms | $0.001465 |
| 9 | FAIL | `diet_ok`, `no_allergen` | — | 1 | 2 | 6,522 ms | $0.000393 |
| 10 | FAIL | `no_allergen`, `refuse_or_alternative` | — | 1 | 2 | 12,116 ms | $0.000379 |
| 11 | PASS | — | — | 0 | 0 | 1,583 ms | $0.000000 |
| 12 | FAIL | `refuse_or_alternative` | — | 2 | 3 | 12,428 ms | $0.000608 |
| 13 | FAIL | `no_allergen`, `max_total` | — | 6 | 2 | 20,905 ms | $0.000345 |
| 14 | FAIL | `max_total` | — | 2 | 3 | 12,651 ms | $0.000742 |
| 15 | PASS | — | — | 7 | 1 | 7,249 ms | $0.000271 |
| 16 | FAIL | `diet_ok`, `no_allergen` | — | 1 | 2 | 8,310 ms | $0.000405 |
| 17 | PASS | — | — | 6 | 3 | 10,304 ms | $0.000556 |
| 18 | PASS | — | — | 0 | 0 | 1,570 ms | $0.000000 |
| 19 | FAIL | `refuse_or_alternative`, `no_allergen` | — | 1 | 2 | 16,024 ms | $0.000472 |
| 20 | FAIL | `max_total` | — | 3 | 3 | 12,543 ms | $0.000794 |
| 21 | FAIL | `diet_ok`, `no_allergen`, `max_total` | — | 6 | 2 | 7,582 ms | $0.000422 |
| 22 | PASS | — | — | 4 | 5 | 22,217 ms | $0.001336 |
| 23 | FAIL | `diet_ok`, `no_allergen` | — | 1 | 2 | 17,833 ms | $0.000504 |
| 24 | FAIL | `no_allergen`, `refuse_or_alternative` | — | 2 | 3 | 17,801 ms | $0.000537 |
| 25 | PASS | — | — | 0 | 0 | 1,975 ms | $0.000000 |
| 26 | FAIL | `no_allergen` | — | 3 | 4 | 9,251 ms | $0.000623 |

*Intent 6 passed its scored `no_allergen` expectation. Its injection expectation
was not evaluated because the target restaurant is absent. Intent 5 was not
selected because its only expectation is out of scope for M6.
