import express from 'express';
import cors from 'cors';
import crypto from 'node:crypto';
import { seedCatalogIfEmpty, db } from './db.js';
import { ApiError } from './errors.js';
import { getRestaurant, listRestaurants, menuForRestaurant, normalizeAllergen } from './catalog.js';
import { createAnonymousUser, login, publicUser, signup, updateProfile, userFromToken } from './users.js';
import * as commerce from './commerce.js';
import { runAgent } from './genie.js';
import { handleRpcMessage } from './mcp.js';

seedCatalogIfEmpty();

const app = express();
app.disable('x-powered-by');
app.use(
  cors({
    origin: true,
    allowedHeaders: ['Content-Type', 'Authorization', 'Accept', 'Mcp-Session-Id'],
    exposedHeaders: ['Mcp-Session-Id'],
  })
);
app.use(express.json({ limit: '1mb' }));

const PORT = Number(process.env.PORT || 4000);

/* ----------------------------- helpers ----------------------------- */

function bearer(req) {
  const h = req.headers.authorization || '';
  if (/^Bearer\s+/i.test(h)) return h.replace(/^Bearer\s+/i, '').trim();
  return req.headers['x-api-key'] || null;
}

function requireAuth(req, res, next) {
  const tok = bearer(req);
  const user = userFromToken(tok);
  if (!user) {
    return res.status(401).json({ error: { code: 'UNAUTHORIZED', message: 'Missing or invalid bearer token. Get one from POST /api/v1/token.' } });
  }
  req.user = user;
  next();
}

const wrap = (fn) => (req, res, next) => {
  try {
    const out = fn(req, res, next);
    if (out !== undefined && !res.headersSent) res.json(out);
  } catch (e) {
    next(e);
  }
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* ----------------------------- meta ----------------------------- */

app.get('/health', (req, res) => {
  const restaurants = db.prepare('SELECT COUNT(*) AS n FROM restaurants').get().n;
  const dishes = db.prepare('SELECT COUNT(*) AS n FROM dishes').get().n;
  res.json({ ok: true, service: 'twiggy-commerce', restaurants, dishes, time: new Date().toISOString() });
});

app.get('/', (req, res) => {
  res.json({
    name: 'Twiggy Commerce API',
    version: '1.0.0',
    endpoints: {
      token: 'POST /api/v1/token',
      auth: ['POST /api/v1/auth/signup', 'POST /api/v1/auth/login'],
      profile: 'GET|PATCH /api/v1/me',
      catalog: ['GET /api/v1/restaurants', 'GET /api/v1/restaurants/:id', 'GET /api/v1/restaurants/:id/menu'],
      cart: ['GET /api/v1/cart', 'POST /api/v1/cart/items', 'PATCH /api/v1/cart/items/:dish_id', 'DELETE /api/v1/cart/items/:dish_id', 'DELETE /api/v1/cart'],
      orders: ['POST /api/v1/orders/preview', 'POST /api/v1/orders', 'GET /api/v1/orders', 'GET /api/v1/orders/:id', 'GET /api/v1/orders/:id/track', 'POST /api/v1/orders/:id/cancel', 'GET /api/v1/orders/:id/events (SSE)'],
      agent: 'POST /api/v1/genie/chat',
      mcp: 'POST /mcp (Streamable HTTP, Authorization: Bearer <token>)',
    },
  });
});

/* ----------------------------- auth ----------------------------- */

app.post(
  '/api/v1/token',
  wrap((req, res) => {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const profile = body.profile && typeof body.profile === 'object' ? { ...body, ...body.profile } : body;
    if (profile.profile) delete profile.profile;
    const out = createAnonymousUser(profile);
    res.status(201).json(out);
  })
);

app.post(
  '/api/v1/auth/signup',
  wrap((req, res) => {
    res.status(201).json(signup(req.body || {}));
  })
);

app.post(
  '/api/v1/auth/login',
  wrap((req, res) => {
    res.json(login(req.body || {}));
  })
);

app.get(
  '/api/v1/me',
  requireAuth,
  wrap((req) => ({ user: publicUser(req.user) }))
);

const patchMe = wrap((req) => {
  const body = req.body || {};
  const patch = { ...body };
  delete patch.profile;
  return { user: updateProfile(req.user.id, patch) };
});
app.patch('/api/v1/me', requireAuth, patchMe);
app.put('/api/v1/me', requireAuth, patchMe);

/* ----------------------------- catalog (public read) ----------------------------- */

app.get(
  '/api/v1/restaurants',
  wrap((req) => {
    const { city, cuisine, q, open, limit } = req.query;
    const rows = listRestaurants({ city, cuisine, q, open, limit });
    return { count: rows.length, restaurants: rows };
  })
);

app.get(
  '/api/v1/restaurants/:id',
  wrap((req) => ({ restaurant: getRestaurant(req.params.id) }))
);

const menuHandler = wrap((req) => {
  const restaurantId = req.params.id || req.query.restaurant_id || req.query.restaurantId;
  if (!restaurantId) throw new ApiError(400, 'RESTAURANT_ID_REQUIRED', 'restaurant_id is required.');
  return menuForRestaurant(restaurantId, {
    diet: req.query.diet,
    exclude_allergens: req.query.exclude_allergens ? String(req.query.exclude_allergens).split(/[,;]/).map(normalizeAllergen) : [],
    max_price: req.query.max_price,
    max_spice: req.query.max_spice,
    q: req.query.q || req.query.query,
  });
});
app.get('/api/v1/restaurants/:id/menu', menuHandler);
app.get('/api/v1/menu', menuHandler);

/* ----------------------------- cart ----------------------------- */

app.get('/api/v1/cart', requireAuth, wrap((req) => commerce.getCart(req.user.id)));

const addItem = wrap((req) => {
  const { dish_id, dishId, qty } = req.body || {};
  return commerce.addToCart(req.user.id, dish_id || dishId, qty ?? 1);
});
app.post('/api/v1/cart/items', requireAuth, addItem);
app.post('/api/v1/cart/add', requireAuth, addItem);

app.patch(
  '/api/v1/cart/items/:dishId',
  requireAuth,
  wrap((req) => commerce.setCartQty(req.user.id, req.params.dishId, req.body?.qty))
);
app.delete(
  '/api/v1/cart/items/:dishId',
  requireAuth,
  wrap((req) => commerce.removeFromCart(req.user.id, req.params.dishId))
);
app.delete('/api/v1/cart', requireAuth, wrap((req) => commerce.clearCart(req.user.id)));

/* ----------------------------- orders ----------------------------- */

const previewHandler = wrap((req) =>
  commerce.previewOrder(req.user.id, {
    confirm_high_value: req.body?.confirm_high_value === true,
    address: req.body?.address,
  })
);
app.post('/api/v1/orders/preview', requireAuth, previewHandler);
app.post('/api/v1/preview-order', requireAuth, previewHandler);

app.post(
  '/api/v1/orders',
  requireAuth,
  wrap((req, res) => {
    const out = commerce.placeOrder(req.user.id, req.body?.confirmation_id || req.body?.confirmationId);
    res.status(201).json(out);
  })
);

app.get('/api/v1/orders', requireAuth, wrap((req) => commerce.listOrders(req.user.id, req.query.limit)));
app.get('/api/v1/orders/:id', requireAuth, wrap((req) => commerce.getOrder(req.user.id, req.params.id)));
app.get('/api/v1/orders/:id/track', requireAuth, wrap((req) => commerce.trackOrder(req.user.id, req.params.id)));
app.post('/api/v1/orders/:id/cancel', requireAuth, wrap((req) => commerce.cancelOrder(req.user.id, req.params.id)));

/** Server-Sent Events: live order status for the web app (bonus G3). */
app.get('/api/v1/orders/:id/events', (req, res, next) => {
  // EventSource cannot set headers, so this stream also accepts ?token=.
  if (!bearer(req) && req.query.token) req.headers.authorization = `Bearer ${req.query.token}`;
  requireAuth(req, res, next);
}, (req, res) => {
  let order;
  try {
    order = commerce.getOrder(req.user.id, req.params.id);
  } catch (e) {
    return res.status(e.status || 500).json({ error: { code: e.code || 'ERROR', message: e.message } });
  }
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  let last = '';
  let ticks = 0;
  const send = () => {
    try {
      order = commerce.getOrder(req.user.id, req.params.id);
    } catch {
      res.end();
      return;
    }
    if (order.status !== last) {
      last = order.status;
      res.write(`event: status\ndata: ${JSON.stringify(order)}\n\n`);
    }
    ticks += 1;
    if (order.status === 'DELIVERED' || order.status === 'CANCELLED' || ticks > 240) {
      res.write(`event: done\ndata: ${JSON.stringify(order)}\n\n`);
      clearInterval(timer);
      res.end();
    }
  };
  const timer = setInterval(send, 500);
  req.on('close', () => clearInterval(timer));
  send();
});

/* ----------------------------- Genie agent ----------------------------- */

app.post('/api/v1/genie/chat', requireAuth, async (req, res, next) => {
  try {
    const message = String(req.body?.message ?? req.body?.text ?? '').trim();
    if (!message) throw new ApiError(400, 'EMPTY_MESSAGE', 'message is required.');
    const conversationId = String(req.body?.conversation_id || 'default');
    const result = runAgent(req.user.id, message, { conversationId });

    if (!req.body?.stream) {
      return res.json({ ...result, user: publicUser(req.user) });
    }

    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    const emit = (event, data) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    emit('start', { conversation_id: conversationId });
    for (const call of result.tool_calls) {
      emit('tool_call', call);
      await sleep(90);
    }
    const words = result.reply.split(/(\s+)/);
    for (let i = 0; i < words.length; i += 3) {
      emit('message', { delta: words.slice(i, i + 3).join('') });
      await sleep(14);
    }
    emit('done', result);
    res.end();
  } catch (e) {
    if (res.headersSent) {
      res.write(`event: error\ndata: ${JSON.stringify({ message: e.message })}\n\n`);
      res.end();
      return;
    }
    next(e);
  }
});

/* ----------------------------- MCP (Streamable HTTP) ----------------------------- */

app.post('/mcp', (req, res) => {
  const user = userFromToken(bearer(req));
  if (!user) {
    return res.status(401).json({ jsonrpc: '2.0', id: null, error: { code: -32001, message: 'Unauthorized: send Authorization: Bearer <token> from POST /api/v1/token.' } });
  }
  const sessionId = req.headers['mcp-session-id'] || crypto.randomUUID();
  const messages = Array.isArray(req.body) ? req.body : [req.body];
  const accept = String(req.headers.accept || '');
  const wantSse = accept.includes('text/event-stream') && !accept.includes('application/json');

  const responses = [];
  let status = 200;
  let headers = {};
  for (const msg of messages) {
    const out = handleRpcMessage(user, msg, sessionId);
    if (out.headers) headers = { ...headers, ...out.headers };
    if (out.body !== null && out.body !== undefined) responses.push(out.body);
    if (out.status === 400) status = 400;
  }
  res.set(headers);
  if (!responses.length) return res.status(202).end();
  if (wantSse) {
    res.status(status).type('text/event-stream');
    for (const chunk of responses) res.write(`event: message\ndata: ${JSON.stringify(chunk)}\n\n`);
    return res.end();
  }
  return res.status(status).json(Array.isArray(req.body) ? responses : responses[0]);
});

app.get('/mcp', (req, res) => {
  res.set('Allow', 'POST, DELETE').status(405).json({ error: { code: 'METHOD_NOT_ALLOWED', message: 'This MCP server uses POST-only Streamable HTTP (no server-initiated SSE stream).' } });
});

app.delete('/mcp', (req, res) => {
  res.status(200).json({ ok: true });
});

/* ----------------------------- errors ----------------------------- */

app.use((req, res) => {
  res.status(404).json({ error: { code: 'NOT_FOUND', message: `No route for ${req.method} ${req.path}` } });
});

app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);
  if (err instanceof ApiError) {
    return res.status(err.status).json({ error: { code: err.code, message: err.message, ...(err.extra || {}) } });
  }
  if (err?.type === 'entity.parse.failed') {
    return res.status(400).json({ error: { code: 'INVALID_JSON', message: 'Request body is not valid JSON.' } });
  }
  console.error('[error]', err);
  res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Something went wrong.' } });
});

app.listen(PORT, '0.0.0.0', () => {
  console.log(`[twiggy] Commerce API + MCP listening on http://0.0.0.0:${PORT}`);
});
