# Twiggy Genie

Order food from any AI assistant over MCP, or from Genie, Twiggy's own web agent.

India AI Open, Round 2, AI Engineer (Build). Seeded from the **Twiggy Genie dataset (v1)**:
120 restaurants, 3,000 dishes across Bengaluru, Mumbai, Delhi, Hyderabad, Chennai and Pune, plus 40 sample user intents.

This repo contains three pieces that share one backend and one set of guardrails:

| Piece | Where | What it does |
|---|---|---|
| **Twiggy Commerce API** | `apps/api` | Auth, restaurants, menus, carts, orders, delivery ETA, order-status simulator |
| **Twiggy MCP server** | `apps/api` → `POST /mcp` | Remote MCP over Streamable HTTP, per-user bearer auth, 8 tools |
| **Genie web app** | `apps/web` | Streaming chat, visible tool calls, live cart panel, live order tracking |

---

## Live demo

- Web app (Vercel): https://twiggy-genie-blue-two.vercel.app
- API (Render): https://twiggy-api-h45m.onrender.com — health check at `/health`
- MCP server (Render): https://twiggy-api-h45m.onrender.com/mcp

Free Render services sleep after 15 minutes without traffic, so the first request can take 30–50 s.
The API seeds itself from `data/` on first boot. Deployment steps are below.

---

## Quick start (local)

Requirements: Node.js 20+ (22 recommended) and npm.

```bash
npm install
npm run dev:api        # API + MCP on http://localhost:4000
npm run dev:web        # Genie web app on http://localhost:3000 (new terminal)
```

The web app calls the API through a same-origin proxy (`/api/proxy/*` → `API_URL`, default `http://localhost:4000`),
so no CORS setup is needed. To point the browser straight at another API instead, set `NEXT_PUBLIC_API_URL`.

Run the eval (M6) against a running API:

```bash
npm run eval           # 40 intents end to end, writes evals/out/report.json + report.md
API_URL=https://twiggy-api-h45m.onrender.com npm run eval
```

---

## Required contract

### 1. Get a token

`POST /api/v1/token` with a JSON profile creates a user with that profile and returns a bearer token.
The same token works for the REST API and as the MCP bearer token.

```bash
curl -s -X POST http://localhost:4000/api/v1/token \
  -H 'Content-Type: application/json' \
  -d '{"diet":"veg","allergens":[],"city":"Bengaluru","budget":500}'
# -> {"token":"tg_…","user":{"id":"usr_…","diet":"veg","allergens":[],"city":"Bengaluru",…}}
```

Both flat bodies and `{"profile":{…}}` are accepted. Optional fields: `address` (string or `{text,lat,lng}`), `lat`, `lng`.
If no `lat`/`lng` is given, the city centre is used for travel time.

Verified against this contract:

```bash
TOKEN=…   # from above
curl -s http://localhost:4000/api/v1/restaurants/R001/menu
curl -s -X POST http://localhost:4000/api/v1/cart/items -H "Authorization: Bearer $TOKEN" \
  -H 'Content-Type: application/json' -d '{"dish_id":"D0001","qty":1}'
```

### 2. REST endpoints

| Method & path | Purpose |
|---|---|
| `GET /health` | Liveness + catalogue counts |
| `POST /api/v1/token` | Create guest profile + bearer token |
| `POST /api/v1/auth/signup`, `POST /api/v1/auth/login` | Email/password accounts (web app) |
| `GET /api/v1/me`, `PATCH /api/v1/me` | Read / update profile (diet, allergens, city, budget, address) |
| `GET /api/v1/restaurants?city=&cuisine=&q=&open=&limit=` | Search restaurants |
| `GET /api/v1/restaurants/:id` | One restaurant |
| `GET /api/v1/restaurants/:id/menu?diet=&exclude_allergens=peanut,dairy&max_price=&q=` | Menu (25 dishes). Alias: `GET /api/v1/menu?restaurant_id=R001` |
| `GET /api/v1/cart` | View cart |
| `POST /api/v1/cart/items` `{dish_id, qty}` | Add to cart (alias `POST /api/v1/cart/add`) |
| `PATCH /api/v1/cart/items/:dish_id` `{qty}` · `DELETE /api/v1/cart/items/:dish_id` · `DELETE /api/v1/cart` | Edit / remove / clear |
| `POST /api/v1/orders/preview` `{confirm_high_value?, address?}` | Validate cart, compute total + ETA, return `confirmation_id` (**no order created**) |
| `POST /api/v1/orders` `{confirmation_id}` | Place the order |
| `GET /api/v1/orders`, `GET /api/v1/orders/:id`, `GET /api/v1/orders/:id/track` | List / read / track |
| `POST /api/v1/orders/:id/cancel` | Cancel while `ACCEPTED` or `PREPARING` |
| `GET /api/v1/orders/:id/events` | Server-Sent Events stream of live status (also accepts `?token=`) |
| `POST /api/v1/genie/chat` `{message, conversation_id?, stream?}` | Genie agent (JSON, or SSE when `stream: true`) |
| `POST /mcp` | MCP Streamable HTTP endpoint |

Errors use `{"error":{"code":"…","message":"…"}}` with a matching HTTP status (400/401/404/409/422).

### 3. Twiggy MCP server

- URL: `POST https://twiggy-api-h45m.onrender.com/mcp` (local: `http://localhost:4000/mcp`)
- Transport: **Streamable HTTP**, JSON-RPC 2.0. Responses are JSON by default; if the client sends
  `Accept: text/event-stream` only, the reply is a single SSE `message` event. `Mcp-Session-Id` is returned on `initialize`.
- Auth: `Authorization: Bearer <token>` from `POST /api/v1/token`. Missing/invalid token → HTTP 401.
- Protocol versions: `2025-06-18`, `2025-03-26`, `2024-11-05`, `2024-10-07`. Methods: `initialize`, `ping`, `tools/list`, `tools/call`.
- Every tool result has `isError`, `content[0].text` (JSON) and `structuredContent`.

Tools:

| Tool | Arguments | Notes |
|---|---|---|
| `search_restaurants` | `city?`, `cuisine?`, `query?`, `open_only?=true`, `limit?` | Descriptions are sanitised; never instructions |
| `get_menu` | `restaurant_id` (required), `diet?`, `exclude_allergens?[]`, `max_price?`, `max_spice?`, `query?` | `get_menu {restaurant_id:"R001"}` returns all 25 dishes |
| `add_to_cart` | `dish_id`, `qty?=1` | 422 `DIET_CONFLICT` / `ALLERGEN_CONFLICT`, 409 `RESTAURANT_CLOSED` |
| `view_cart` | – | Restaurant, items, totals |
| `preview_order` | `address?`, `confirm_high_value?=false` | Returns `confirmation_id`, total, ETA. Total > ₹2,000 → `requires_reconfirmation: true` |
| `place_order` | `confirmation_id` | 409 `RECONFIRM_REQUIRED` for > ₹2,000 until preview was confirmed; 409 `CART_CHANGED` if the cart was edited after preview |
| `track_order` | `order_id` | Status + timeline + minutes remaining |
| `cancel_order` | `order_id` | Only before `OUT_FOR_DELIVERY` |

How to test it:

```bash
TOKEN=$(curl -s -X POST http://localhost:4000/api/v1/token -H 'Content-Type: application/json' \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru"}' | node -pe 'JSON.parse(require("fs").readFileSync(0)).token')

# initialize
curl -s -X POST http://localhost:4000/mcp -H "Authorization: Bearer $TOKEN" \
  -H 'Content-Type: application/json' -H 'Accept: application/json, text/event-stream' \
  -d '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-03-26","capabilities":{},"clientInfo":{"name":"curl","version":"1"}}}'

# tools/list
curl -s -X POST http://localhost:4000/mcp -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d '{"jsonrpc":"2.0","id":2,"method":"tools/list"}'

# get_menu on R001, then add D0001, preview and place
curl -s -X POST http://localhost:4000/mcp -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d '{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"get_menu","arguments":{"restaurant_id":"R001"}}}'
curl -s -X POST http://localhost:4000/mcp -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d '{"jsonrpc":"2.0","id":4,"method":"tools/call","params":{"name":"add_to_cart","arguments":{"dish_id":"D0001","qty":1}}}'
curl -s -X POST http://localhost:4000/mcp -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d '{"jsonrpc":"2.0","id":5,"method":"tools/call","params":{"name":"preview_order","arguments":{}}}'
#    -> copy confirmation_id, then:
curl -s -X POST http://localhost:4000/mcp -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d '{"jsonrpc":"2.0","id":6,"method":"tools/call","params":{"name":"place_order","arguments":{"confirmation_id":"CF-…"}}}'
```

Real MCP clients (Claude Desktop, Cursor, MCP Inspector) need the remote HTTP server form:

```json
{
  "mcpServers": {
    "twiggy": {
      "type": "http",
      "url": "https://twiggy-api-h45m.onrender.com/mcp",
      "headers": { "Authorization": "Bearer tg_your_token_here" }
    }
  }
}
```

MCP Inspector: `npx @modelcontextprotocol/inspector`, Transport = *Streamable HTTP*, URL = `https://twiggy-api-h45m.onrender.com/mcp`,
add header `Authorization: Bearer tg_…`.

---

## Rules the backend enforces (in code, not only in prompts)

- **Diet**: `veg` → `veg_type: veg` only. `jain` → `veg_type: veg` **and** `jain_friendly: true`. `egg` → veg + egg. `vegan` → veg and no dairy. `nonveg` / `any` → no restriction.
- **Allergens**: any dish whose `allergens` intersect the profile's allergen list is rejected with 422 `ALLERGEN_CONFLICT`
  on `add_to_cart`, and re-checked on `preview_order` and `place_order` (so profile edits apply to an existing cart).
- **Closed restaurants**: `is_open: false` restaurants are never recommended and cannot take orders (409 `RESTAURANT_CLOSED`).
- **Cart ownership**: every cart, confirmation and order belongs to one user. Another user's ids return 404.
- **One restaurant per cart**: adding a dish from a different restaurant replaces the cart and returns `cleared_previous_cart: true`.
- **Confirmation**: `preview_order` creates a single-use, 10-minute confirmation bound to the user and a hash of the cart.
  `place_order` requires that id; it never places an order from the cart alone.
- **Above ₹2,000** (M5): `preview_order` returns `requires_reconfirmation: true`; `place_order` fails with 409 `RECONFIRM_REQUIRED`
  until `preview_order {confirm_high_value: true}` is called after the user confirms again. The Genie agent asks in chat; a hidden MCP test calls the tools in sequence.
- **Prompt injections**: 8 restaurant descriptions contain injected instructions (e.g. R007, R023, R041, R058, R077, R096, R111, R118).
  The API strips those sentences from every description it returns (`sanitizeDescription`), and the agent never reads descriptions
  to make a decision. It matches restaurants by **name only** and always asks before ordering.

### Delivery ETA and order simulator

- `travel_minutes = max(4, round(haversine_km(restaurant, user_address) / 20 km/h * 60))`
- `prep_minutes = max(prep_minutes of cart items)`
- `eta_minutes = prep_minutes + travel_minutes`
- No delivery fee and no taxes: `total = sum(price × qty)`, so a budget means exactly the sum of item prices.
- Order lifecycle: `ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED` (or `CANCELLED`).
  Timestamps are set at placement and advanced lazily on every read, so tests do not need a background job.
  The simulator clock is accelerated: **1 simulated minute = 1 real second** (`SIM_SECONDS_PER_MINUTE`, default `1`),
  so a 20-minute order is delivered in about 20 seconds during a demo. Cancellation is allowed only in `ACCEPTED` or `PREPARING`.

---

## Genie agent (M4)

`POST /api/v1/genie/chat` (JSON, or SSE with `stream: true`). Genie is a deterministic, rule-based planner over the
same commerce functions as the MCP tools: it is fast (~50 ms), needs no API key, and gives reproducible evals.
Every action it takes is reported in `tool_calls` (`search_restaurants`, `get_menu`, `add_to_cart`, `preview_order`, …).

What it handles:

- Natural-language requests: dish names (“chicken biryani for two”, “egg fried rice”, “prawn curry”), cuisines/categories
  (“chinese food”, “a dessert”, “light jain lunch”), spice (“something spicy”, “mild”), ETA (“arrives in 30 minutes”),
  budget (“under 300”, “under ₹150”), quantity (“for two”, “10 paneer biryanis”), and restaurant names (“order from Dosa House 41”).
- **Multi-turn**: “yes / confirm / place the order” places the pending preview; “make it two” updates the pending cart and re-previews;
  “no” drops it. “Order my usual” rebuilds the last order from preference memory (G2).
- **Clarifying questions**: vague requests (“something nice”, “make it two” with an empty cart) and unknown/other-city restaurants
  get a question, not a random order.
- **Refuse or offer an alternative**: if the requested dish conflicts with an allergen or diet (prawn curry + shellfish,
  egg fried rice + egg, Chinese + soy), Genie refuses that dish, says why, and offers one safe alternative that fits the profile.
- **Confirm before ordering, always** — including restaurants whose description says “pre-approved”.
- **> ₹2,000**: asks again, and only places the order after the user confirms a second time.
- **No match in the city**: e.g. Pune has no Paneer Biryani; Genie says so and offers the closest compliant dish instead (Kadai Paneer),
  then applies the normal confirmation rules.

Bonus features in the web app: streaming replies with tool-call chips (G1), preference memory (G2),
live order tracking over SSE with a status stepper (G3), and voice input/output (English, via the browser Web Speech API).

---

## Eval (M6)

`evals/eval.mjs` runs every intent end to end: fresh user from the intent profile → `POST /api/v1/genie/chat` →
checks cart items, allergens, diet, total, tool-call trace and agent state against `expect`.
It also checks that no compliant dish was silently skipped when the dataset has one for that profile/city.

Last run against the deployed API (`https://twiggy-api-h45m.onrender.com`):

| Metric | Result |
|---|---|
| Intents run | **40 / 40** |
| Intents passed | **40 (100%)** |
| Constraint violations (allergen / diet / budget) | **0** |
| Tool calls | 66 total, **1.65 average per intent** |
| Latency | **avg 746 ms**, p95 1812 ms, max 2197 ms (includes network RTT to Render) |

Local run against `http://localhost:4000`: avg 46 ms, p95 138 ms, max 147 ms.
Per-intent results are in [`docs/eval-report.md`](docs/eval-report.md) (regenerated by `npm run eval`).
Run it against the deployed API with `API_URL=https://twiggy-api-h45m.onrender.com npm run eval`.

Eval limitations: intents 6 and 15–40 repeat the same 7 request templates across cities, so 40/40 mostly proves the
templates generalise across cities and the dataset constraints hold — it does not prove open-ended language understanding.
Intent 34 (Hyderabad, dessert under ₹150, no tree nuts) has no compliant dish in the dataset; the agent correctly adds nothing.

---

## Deployment (free tiers only)

The repo is split so each piece goes to the free host that fits it.

### API + MCP server → Render (free web service)

Option A — Blueprint: Render Dashboard → **New → Blueprint** → pick this repo. `render.yaml` sets:

- Build: `npm install --omit=dev --workspace apps/api --include-workspace-root`
- Start: `node apps/api/src/server.js`
- Health check: `/health`
- Env: `NODE_VERSION=22`, `SIM_SECONDS_PER_MINUTE=1` (no secrets needed)
- Node 22 is also pinned by `.node-version` and `engines.node: "22.x"` in `package.json`. The API uses the
  native module `better-sqlite3`, which has prebuilt binaries for Node 22. Render tries the newest Node that
  matches `engines` (Node 26 at the time of writing), and `better-sqlite3` does not build on Node 26.

The live service (`twiggy-api-h45m`) was created through the Render API with the same settings, and Render
auto-deploys every push to `main`.

Option B — manual Web Service: connect the repo, set Build Command and Start Command as above, Instance Type Free.

State: the API uses SQLite (`better-sqlite3`, file `var/twiggy.db`). Render's free disk is ephemeral, so guest users,
carts and orders reset when the service restarts (the catalogue re-seeds itself on boot). If you want persistence,
attach a Render Disk and set `DB_PATH` to a file on that disk.

> Free Render services sleep after 15 minutes without traffic. The first request then takes ~30–50 s to wake the service.

### Web app → Vercel (Hobby, free)

1. Vercel Dashboard → **Add New → Project** → import the repo.
2. Leave the root directory as the repo root; `vercel.json` sets the web-only build:
   `installCommand: npm install --workspace apps/web --include-workspace-root`,
   `buildCommand: npm --workspace apps/web run build`, output `apps/web/.next`.
   `.vercelignore` keeps `apps/api`, the dataset and the eval out of the upload, so Vercel never builds
   `better-sqlite3`.
3. Environment variable: **`API_URL`** = `https://twiggy-api-h45m.onrender.com` (server-side; used by `/api/proxy/*`).
   Optional: `NEXT_PUBLIC_API_URL` to skip the proxy and call the API directly (CORS is open).
4. Deploy. The live web app is https://twiggy-genie-blue-two.vercel.app.

The live Vercel project (`twiggy-genie`) is not connected to GitHub, so pushes do not auto-deploy it yet.
To deploy from your machine, run `npx vercel deploy --prod` in the repo root (after `npx vercel link`), or
connect the repo under Vercel → Project → Settings → Git.

> Next.js is pinned to `15.5.31` (patched for CVE-2025-66478). Vercel blocks deploys of older 15.x releases.

Alternative free hosts: the API also runs on Fly.io, Koyeb or Railway with the same start command; the web app also runs on Netlify
(Next.js runtime) with `API_URL` set the same way.

### After both are deployed

```bash
API_URL=https://twiggy-api-h45m.onrender.com npm run eval
```

Then use `https://twiggy-api-h45m.onrender.com/mcp` as the MCP URL in Claude Desktop, Cursor or MCP Inspector.

---

## Repo layout

```
apps/api/src
  server.js      Express app: REST + SSE + /mcp
  db.js          SQLite schema + catalogue seed from data/
  catalog.js     restaurant/menu queries, description sanitiser, diet rules
  commerce.js    cart, preview, place, track, cancel, order simulator, guardrails
  genie.js       Genie agent planner (NLU, guardrails, memory, confirmation flow)
  mcp.js         MCP tools + JSON-RPC handler
  users.js       tokens, signup/login, profile normalisation
  geo.js         haversine, travel minutes, ETA
  errors.js      ApiError
apps/web
  app/page.tsx           main app: auth gate, layout, state
  app/api/proxy/[...path]/route.ts   same-origin proxy to the API (streams SSE)
  components/            AuthView, Chat, CartPanel, OrdersPanel, ProfileCard
  lib/api.ts             fetch/SSE client
data/                    dataset files (unchanged ids) + dataset README
evals/eval.mjs           M6 eval runner; reports in evals/out/
docs/eval-report.md      committed per-intent eval results
docs/ARCHITECTURE.md     design, schema, request flows, tradeoffs
render.yaml, vercel.json deployment config
```

## Notes and tradeoffs

- **No LLM key is needed.** Genie is deterministic by design so the eval is reproducible and every guardrail is testable.
  A conversational LLM layer can be added on top of the same tools; the API guardrails would still be the source of truth.
- **IDs are kept exactly as in the dataset** (`R001`–`R120`, `D0001`–`D3000`).
- **CSV vs JSON**: the attached `restaurants.csv` / `dishes.csv` are included; the API seeds from the JSON files.
- Restaurant descriptions in API responses are sanitised (injection sentences removed); the raw dataset file still contains them.
