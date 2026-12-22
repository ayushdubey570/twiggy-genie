# Architecture

## System overview

```
             ┌──────────────────────┐        HTTPS / Bearer token        ┌───────────────────────────────┐
 Claude /    │  Twiggy MCP server    │ ─────────────────────────────────▶ │  Express API (apps/api)        │
 Cursor /    │  POST /mcp            │                                    │  /api/v1/*  REST + SSE         │
 Inspector   │  Streamable HTTP      │                                    │  /mcp       MCP (JSON-RPC 2.0) │
             └──────────────────────┘                                    │                                │
                                                                         │  auth → users/tokens           │
             ┌──────────────────────┐   fetch / SSE via /api/proxy/*     │  guardrails → commerce.js      │
 Genie web   │  Next.js app (web)    │ ─────────────────────────────────▶ │  planner  → genie.js           │
 (Vercel)    │  chat · cart · orders │                                    │  SQLite (better-sqlite3)       │
             └──────────────────────┘                                    └───────────────────────────────┘
```

One backend process serves both the REST API and the MCP endpoint, so the web app, MCP clients and Genie share the same
catalogue, carts, orders and rules. The web app is a separate deploy because Vercel runs Next.js best and Render runs
the long-lived Node process (SQLite + SSE) best.

## Data model (SQLite)

| Table | Key columns | Purpose |
|---|---|---|
| `restaurants` | `id` PK, name, city, cuisine, description, lat, lng, rating, open_hours, is_open, price_band | Seeded from `data/restaurants.json` |
| `dishes` | `id` PK, restaurant_id FK, name, veg_type, jain_friendly, spice_level, allergens (JSON), price, prep_minutes, rating | Seeded from `data/dishes.json` |
| `users` | `id` PK, email UNIQUE, password_hash (scrypt), name, diet, allergens JSON, city, budget, address_text/lat/lng, is_anonymous | One row per guest token or account |
| `tokens` | `token_hash` PK (SHA-256 of token), user_id FK | Never stores the raw bearer token |
| `carts` | `user_id` PK/FK, restaurant_id, updated_at | One active cart per user |
| `cart_items` | (`user_id`, `dish_id`) PK, qty | |
| `confirmations` | `id` PK, user_id, cart_hash, totals, eta, address, high_value, approved_high_value, expires_at, used_at | Single-use preview → place handshake |
| `orders` | `id` PK, user_id, restaurant snapshot, status, totals, eta parts, address, placed_at, preparing_at, out_for_delivery_at, delivered_at, cancelled_at | |
| `order_items` | (`order_id`, `dish_id`) PK, name, qty, unit_price, veg_type, allergens | Snapshot so history survives catalogue changes |
| `preferences` | (`user_id`, `dish_id`) PK, restaurant_id, qty, order_count, last_ordered_at | “Order my usual” memory (G2) |
| `conversations` | (`user_id`, `conversation_id`) PK, state JSON | Pending confirmation / high-value flag per chat |

All child data is keyed by `user_id`; every read/write filters on the authenticated user, so cross-user access returns 404.

## Auth

- `POST /api/v1/token` creates an anonymous user from the posted profile and a random `tg_` + 48-hex token. Only its SHA-256 is stored.
- `POST /api/v1/auth/signup` / `login` create or reuse an email account (`scrypt` hash with per-user salt, `timingSafeEqual` check).
- Every protected route resolves `Authorization: Bearer <token>` (also `x-api-key`, and `?token=` for the SSE stream) to a user.
- One token works for REST and MCP. Changing profile (`PATCH /api/v1/me`) re-validates existing carts at the next preview/order.

## Request flows

### Cart → preview → place (REST or MCP)

1. `add_to_cart(dish_id, qty)` → dish exists? restaurant open? diet + allergen compliance? (else 409/422). Writes `cart_items`.
2. `preview_order()` → cart non-empty? open? re-check every line against the current profile? compute ETA from the restaurant
   coordinates to the user's address; store a confirmation with a hash of `restaurant_id + sorted(dish_id:qty)`, total, ETA and expiry (10 min).
   If total > ₹2,000 the confirmation is stored with `high_value=1, approved_high_value=0` and `requires_reconfirmation: true`.
3. `place_order(confirmation_id)` → confirmation belongs to user, unused, unexpired, high-value approved, cart hash unchanged,
   restaurant still open, lines still compliant. Then in one transaction: insert `orders` + `order_items`, upsert `preferences`,
   mark confirmation used, clear cart. Returns the order with its pre-computed timeline.

### Order simulator

At placement the API stores `preparing_at`, `out_for_delivery_at`, `delivered_at` using
`SIM_SECONDS_PER_MINUTE` (default 1 s per simulated minute). `refreshOrder()` on every read promotes the status when a boundary
has passed and persists the change. The SSE endpoint polls the same function every 500 ms and emits `status` events.
This avoids background workers and gives deterministic behaviour in tests.

### Guardrails (single source of truth)

`catalog.dietAllows()` and `commerce.checkDishCompliance()` are used by `add_to_cart`, `preview_order`, `place_order` and by the
Genie planner when ranking dishes. The planner never bypasses them: it calls the same `commerce.addToCart()` /
`previewOrder()` / `placeOrder()` functions and records them as tool calls. An LLM or a hidden MCP client therefore cannot
add an allergen or place an order without the same checks.

| Rule | Enforced at |
|---|---|
| Diet (veg / jain / egg / vegan) | add_to_cart, preview_order, place_order, agent candidate filter |
| Allergens from profile + explicit “no X / allergic to X” in text | same, plus text parsing in agent |
| Closed restaurant | search results (`is_open`), add_to_cart, preview_order, place_order, agent filter |
| Budget | agent selection (`price × qty ≤ max_total`); API reports totals and > ₹2,000 reconfirm |
| Confirmation | preview → place handshake, cart hash, single use, expiry |
| Prompt injection | sanitised descriptions, name-only restaurant matching, agent never uses description text for control flow |

## Genie planner

Pipeline in `genie.js` for each message:

1. **Intents with side effects first**: cancel order, track order, pending confirmation (yes / no / “make it two”), “my usual”.
2. **Parse**: tokens (stemmed), diet from text, explicit allergen phrases, budget regex, ETA regex, quantity words/numbers,
   spice/light preference, category (cuisine or dish keyword), dish bases (full match or last-two-words match, so
   “chicken biryani” finds “Hyderabadi Chicken Biryani”), restaurant by full name tokens only.
3. **Restaurant gate**: unknown name / other city / closed → explain and offer open options in the user's city (no cart).
4. **Clarify** when there is no signal at all (dish, cuisine, budget, spice, diet/allergen mention, restaurant, recommendation, ETA).
5. **Refusal**: requested dish exists but every variant violates diet/allergens → refuse with the reason and offer the best
   compliant alternative (same cuisine first, then any). Category requests where every option conflicts → refusal + alternative.
6. **Selection**: pool = open restaurants in the user's city (or the named restaurant) that pass diet + allergen filters.
   `selectDish()` tries filters in order, relaxing only soft ones: budget stays hard; ETA relaxes, then spice, then category.
   Scoring prefers rating, short ETA, spice/light preference, and uses `recommend` weighting for “whatever they recommend”.
7. **Act**: `add_to_cart` → `preview_order` → reply asks for confirmation (or asks again when > ₹2,000). State is stored in
   `conversations` so a later “yes” places that exact preview.

Why rule-based: the eval must be reproducible, the guardrail logic must be testable, and the service must run with no API key on free hosts.
The tradeoff is that phrasing outside the supported patterns (new synonyms, free-form multi-item edits) asks a clarifying question.

## Web app

- Client-side state in `app/page.tsx` (token in `localStorage`, profile, cart, orders); `ApiClient` handles REST and SSE streaming.
- `Chat` renders streaming deltas and a chip per tool call (click to inspect arguments/result).
- `CartPanel` supports preview → place, including the second confirmation above ₹2,000.
- `OrdersPanel` subscribes to `/api/v1/orders/:id/events` per active order and renders the status stepper; cancel is available while allowed.
- `ProfileCard` edits diet, city, allergens and budget.
- `app/api/proxy/[...path]/route.ts` forwards REST + SSE to `API_URL`, so the browser stays on one origin in local dev and on Vercel.
- Voice in/out uses `webkitSpeechRecognition` and `speechSynthesis` when the browser supports them.

## Failure handling

- API errors are `{error:{code,message}}` with stable codes (`ALLERGEN_CONFLICT`, `DIET_CONFLICT`, `RESTAURANT_CLOSED`, `CART_EMPTY`,
  `CART_CHANGED`, `CONFIRMATION_REQUIRED`, `RECONFIRM_REQUIRED`, `CANNOT_CANCEL`, …). MCP wraps them as `isError: true` results.
- The agent converts tool errors into plain-language replies and never reports a placed order unless `place_order` succeeded.
- Render cold starts: the first request wakes the service; the SSE proxy sets `X-Accel-Buffering: no` so streaming is not buffered.
