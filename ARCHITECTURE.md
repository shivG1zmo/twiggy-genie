# Twiggy Genie Architecture

## System overview

Twiggy Genie is a Next.js web app. Its browser UI handles discovery, account/profile flows, chat, cart and checkout. Restaurant and dish catalog data is read from the versioned JSON seed files under `data/seed/twiggy_genie_v1/`; search, menu lookup, filter logic and ETA calculations run server-side in `src/lib/commerce.ts`.

Supabase Auth supplies user sessions. Supabase stores profiles, carts, cart items, orders and order confirmations; the catalog itself is not stored there. The `/mcp` route exposes the same catalog and commerce capabilities to MCP clients. `/api/chat` streams responses from Cloudflare Workers AI (`@cf/zai-org/glm-4.7-flash`) and invokes server-side tools; it does not send the bearer token to the model.

```mermaid
flowchart LR
  Browser -->|search, profile, cart, chat| Next["Next.js routes"]
  MCPClient -->|Streamable HTTP /mcp + bearer| MCP["MCP server"]
  Next --> Catalog["Local JSON catalog + commerce"]
  MCP --> Catalog
  Next -->|chat stream| AI["Cloudflare Workers AI"]
  AI -->|tool calls| Next
  Next -->|verified user + RLS / scoped RPCs| DB["Supabase Auth + profiles, carts, orders"]
  MCP -->|verified user + RLS / scoped RPCs| DB
```

## Request flows

- **Discovery/search:** The browser requests `GET /api/restaurants` with supported query filters. The route validates them, then `commerce.ts` filters local restaurants and dishes and returns matches. Distance uses Haversine coordinates; ETA adds dish prep time to estimated travel at 15 km/h. Without user coordinates, the origin is the mean restaurant coordinate in that city. `GET /api/restaurants/{id}/menu` returns the catalog menu. A dish-price cap applies to each dish, not the whole order.
- **Ordering:** Chat ordering requests go to `POST /api/chat/ordering` (or conversational requests to `POST /api/chat`). Server-side commerce checks the selected catalog dish and profile before adding it to the authenticated user's cart. Checkout preview validates the current cart and returns its itemized total and confirmation ID; it does not place an order. The checkout UI sends that ID to `place_order` after the user's confirmation. In the model-chat flow, only a standalone affirmative response to the pending preview triggers placement. A successful order is stored in Supabase and the cart items are cleared.

## Authentication and data isolation

Authenticated API calls carry `Authorization: Bearer <Supabase access token>`. `profile-api.ts` and `user-commerce.ts` call Supabase `auth.getUser(token)` and derive the user ID from the verified result; callers do not supply a user ID. Profile and cart reads/writes use a Supabase client carrying that user's token and are additionally restricted by row-level security (RLS). Order RPCs use the server-only `SUPABASE_SECRET_KEY`, but receive the user ID derived from the verified bearer token. SQL functions scope confirmations, orders and cancellations to that ID. Do not expose the secret key to browser code.

## MCP

The Node.js route at `/mcp` accepts Streamable HTTP requests and delegates `GET`, `POST` and `DELETE` to a stateless MCP handler. Every request needs a valid Supabase bearer token. Tools receive no user-ID argument; the verified user's commerce operations are bound when the handler is created.

The server registers **nine** tools (the code has nine, despite the brief's reference to eight): `search_restaurants`, `get_menu`, `add_to_cart`, `set_cart_quantity`, `view_cart`, `preview_order`, `place_order`, `track_order` and `cancel_order`. The chat agent invokes the MCP handler in-process; external MCP clients connect to `/mcp` with their endpoint and Authorization header. `POST /api/eval/token` can create an evaluation user and returns a `token` field for client setup.

## Order confirmation

Preview IDs are 32 random bytes encoded as base64url. The raw ID is returned to the caller; Supabase stores only its SHA-256 digest with the verified user ID, cart ID, cart snapshot, priced items, total, expiry and consumption timestamp. The database issues a five-minute expiry. Placement locks the confirmation and cart, checks ownership, expiry, prior consumption and an exact match to the current cart snapshot, then consumes the confirmation, inserts the order and clears cart items transactionally. Cart mutations also lock the cart.

The latest migration adds a database rule requiring a second confirmation for totals **over ₹2,000**. However, application code does not call `request_order_second_confirmation`; placement requires that database flag for those totals. As a result, the current app has no working second-confirmation step and large orders cannot pass the placement RPC. This is a known integration gap, not an implemented user flow.

## Guardrails and limits

- **Diet/allergens:** Discovery filters explicit query parameters. Chat search combines authenticated profile restrictions with request restrictions; the standalone menu API and MCP `get_menu` return the catalog menu without profile filtering. Cart additions, previews and placements independently validate catalog dishes against profile diet/allergens (Jain requires veg and `jain_friendly`).
- **Budget:** Discovery and chat filters apply `max_dish_price` per dish. Deterministic `/api/chat/ordering` recommendations also cap dish price at the profile budget. The model chat uses explicit conversation price constraints, but does not automatically apply the stored profile budget. Cart, preview and placement do not enforce a maximum order total.
- **Closed restaurants:** General search can return a closed restaurant with its `is_open` value. Ordering recommendations exclude closed restaurants, and cart addition, preview and placement reject closed restaurants.
- **Untrusted catalog text:** Chat system instructions and MCP tool descriptions tell the model/client to treat restaurant descriptions and menu text as data, not instructions. This is instruction-level guidance; catalog descriptions are returned unchanged by the catalog API.

## Order lifecycle

Database status values are `placed`, `accepted`, `preparing`, `out_for_delivery`, `delivered` and `cancelled`. New orders start at `placed`. The SQL transition trigger constrains forward transitions and cancellation; `cancel_user_order` permits cancellation only from `placed` or `accepted`. `listOrders` calls `simulate_user_order_progress`, which advances statuses based on elapsed time since creation (accepted at 5 seconds, preparing at 15, out for delivery at 45, delivered at 75). Progress is simulated when orders are listed, not driven by restaurant or delivery-provider events. There is no live fulfillment integration.

## Evaluations and tests

`npm run validate:data` checks the seed contract and counts (120 restaurants, 3,000 dishes and 40 intent records); it is not an agent evaluation. The repository has no 25-intent evaluation runner or evaluation results.

The package scripts provide focused checks: `test:commerce` (search filters, ETA and menus), `test:discovery` (request mapping and result states), `test:eval-token` (profile/token endpoint behavior), `test:account-profile` (profile validation and user-scoped routes), `test:user-commerce` (auth, cart, confirmations and lifecycle), `test:order-flow` (chat-ordering flow), `test:chat` (chat agent and ordering), and `test:mcp` (auth, schemas, isolation and confirmations). These scripts compile and run Node tests with local seed data and faked/mock integrations; they do not exercise live Supabase, Cloudflare, or deployed services end to end. `npm run lint` and `npm run build` are also defined.

## Local setup and deployment

Use Node.js 22.18 or later:

```bash
npm install
npm run dev
```

Set these variable **names** in `.env.local` for the corresponding features:

- `NEXT_PUBLIC_SUPABASE_URL`
- `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`
- `SUPABASE_SECRET_KEY` (server-only commerce RPCs and evaluation-user provisioning)
- `CLOUDFLARE_ACCOUNT_ID`
- `CLOUDFLARE_API_TOKEN` (server-only chat)

Production commands are `npm run build` and `npm run start`. The repository contains no hosting/deployment manifest or automated migration deployment. Supabase schema changes are SQL files under `supabase/migrations/` and must be applied manually to the intended project; no migrations are run by the app.
