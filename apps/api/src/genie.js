import { db } from './db.js';
import { allDishRows, allRestaurantRows, dietAllows, listRestaurants, sanitizeDescription } from './catalog.js';
import * as commerce from './commerce.js';
import { travelMinutes, cityCenter } from './geo.js';

/* ------------------------------------------------------------------ */
/* Catalog cache + text helpers                                        */
/* ------------------------------------------------------------------ */

let CACHE = null;
function catalog() {
  if (CACHE) return CACHE;
  const restaurants = allRestaurantRows().map((r) => ({
    ...r,
    is_open: !!r.is_open,
    description: sanitizeDescription(r.description),
  }));
  const dishes = allDishRows();
  const rmap = new Map(restaurants.map((r) => [r.id, r]));
  const baseMap = new Map();
  for (const d of dishes) {
    const base = d.name.replace(/ \((Regular|Large|Special|Combo)\)$/, '');
    if (!baseMap.has(base)) baseMap.set(base, []);
    baseMap.get(base).push(d);
  }
  const bases = [...baseMap.entries()].map(([name, list]) => ({
    name,
    tokens: textTokens(name).filter((t) => t.length > 1 && !STOP_WORDS.has(t)),
    dishes: list,
  }));
  CACHE = { restaurants, dishes, rmap, bases };
  return CACHE;
}

const STOP_WORDS = new Set(['the', 'with', 'and', 'for', 'of', 'a', 'an']);

function stem(t) {
  return t.length > 3 && t.endsWith('s') && !t.endsWith('ss') ? t.slice(0, -1) : t;
}

function textTokens(s) {
  return String(s || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map(stem);
}

const ALLERGEN_WORDS = {
  peanut: ['peanut', 'peanuts', 'groundnut', 'groundnuts'],
  tree_nut: ['tree nut', 'tree nuts', 'nuts', 'nut', 'almond', 'almonds', 'cashew', 'cashews', 'walnut', 'walnuts', 'pistachio', 'pistachios'],
  dairy: ['dairy', 'milk', 'cheese', 'paneer', 'butter', 'ghee', 'curd', 'yogurt', 'cream'],
  gluten: ['gluten', 'wheat', 'flour'],
  soy: ['soy', 'soya', 'soybean'],
  egg: ['egg', 'eggs'],
  shellfish: ['shellfish', 'prawn', 'prawns', 'shrimp', 'crab', 'lobster'],
};

const NUM_WORDS = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };

function toNumber(w) {
  if (w == null) return null;
  const s = String(w).toLowerCase();
  if (NUM_WORDS[s] != null) return NUM_WORDS[s];
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

function escapeRe(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Allergens the user explicitly asked to avoid in this message. */
function allergensFromText(lower) {
  const found = new Set();
  for (const [allergen, words] of Object.entries(ALLERGEN_WORDS)) {
    for (const w of words) {
      const e = escapeRe(w);
      const negated = new RegExp(
        `(?:\\bno\\b|\\bwithout\\b|\\bfree of\\b|\\bavoid\\b|\\ballergic to\\b|\\ballergy to\\b|\\bcan'?t have\\b|\\bcannot have\\b|\\bdon'?t want\\b)\\s+(?:any\\s+)?${e}\\b`,
        'i'
      );
      const freeOf = new RegExp(`\\b${e}[\\s-]*free\\b`, 'i');
      if (negated.test(lower) || freeOf.test(lower)) {
        found.add(allergen);
        break;
      }
    }
  }
  return found;
}

function dietFromText(lower, profileDiet) {
  if (/\bjain\b/.test(lower)) return 'jain';
  if (/\bvegetarian\b|\bveg only\b|\bonly veg\b|\bpure veg\b|\bveggie\b|\bno meat\b|\bmeatless\b/.test(lower) && !/\bnon[- ]?veg/.test(lower)) {
    return profileDiet === 'jain' ? 'jain' : 'veg';
  }
  if (/\bvegan\b/.test(lower)) return 'vegan';
  return profileDiet;
}

function parseBudget(lower) {
  const m = lower.match(
    /(?:under|below|less than|within|max(?:imum)?|upto|up to|budget (?:of|is)?|not more than)\s*(?:rs\.?|inr|₹)?\s*([\d,]+)/
  );
  if (!m) return null;
  const n = Number(m[1].replace(/,/g, ''));
  return Number.isFinite(n) ? n : null;
}

function parseMaxEta(lower) {
  const m = lower.match(/(?:within|in|under|by)\s+(\d+)\s*(?:min|mins|minutes)\b/) || lower.match(/(\d+)\s*(?:min|mins|minutes)\b/);
  if (!m) return null;
  const n = Number(m[1]);
  return n >= 5 && n <= 240 ? n : null;
}

function parseQty(lower) {
  const forN = lower.match(/\bfor\s+([a-z]+|\d+)\b/);
  if (forN) {
    const n = toNumber(forN[1]);
    if (n && n >= 1 && n <= 50) return n;
  }
  const orderN = lower.match(/\b(?:order|get|add|want|need)\s+(\d+)\b/);
  if (orderN) {
    const n = Number(orderN[1]);
    if (n >= 1 && n <= 50) return n;
  }
  const leading = lower.match(/^\s*(\d+)\s+(?=[a-z])/);
  if (leading) {
    const n = Number(leading[1]);
    if (n >= 1 && n <= 50) return n;
  }
  return 1;
}

function categoryFromText(lower, tt) {
  const has = (...phrases) => phrases.some((p) => textTokens(p).every((t) => tt.has(t)));
  if (has('chinese', 'manchurian', 'hakka noodles', 'schezwan', 'fried rice', 'noodles')) return { cuisine: 'Chinese', label: 'Chinese' };
  if (has('dessert', 'desserts', 'sweet', 'mithai', 'dessert under')) return { cuisine: 'Desserts', label: 'dessert' };
  if (has('biryani')) return { keyword: 'biryani', label: 'biryani' };
  if (has('seafood', 'fish', 'crab', 'prawn')) return { cuisine: 'Seafood', label: 'seafood' };
  if (has('street food', 'chaat', 'pav bhaji', 'vada pav', 'pani puri')) return { cuisine: 'Street Food', label: 'street food' };
  if (has('healthy', 'salad', 'light', 'khichdi', 'quinoa')) return { cuisine: 'Healthy', label: 'light' };
  if (has('south indian', 'dosa', 'idli', 'vada', 'upma', 'sambar')) return { cuisine: 'South Indian', label: 'South Indian' };
  if (has('north indian', 'thali', 'curry', 'dal', 'paratha')) return { cuisine: 'North Indian', label: 'North Indian' };
  return null;
}

/** Dish base names mentioned in the text ("chicken biryani" -> Hyderabadi Chicken Biryani). */
function dishBasesFromText(tt) {
  const { bases } = catalog();
  const matched = bases
    .map((b) => {
      if (!b.tokens.length) return null;
      if (b.tokens.every((t) => tt.has(t))) return { b, used: b.tokens.length };
      // "chicken biryani" should match "Hyderabadi Chicken Biryani" via its last two words.
      const tail = b.tokens.slice(-2);
      if (b.tokens.length >= 3 && tail.every((t) => tt.has(t))) return { b, used: 2 };
      return null;
    })
    .filter(Boolean);
  if (!matched.length) return [];
  const maxUsed = Math.max(...matched.map((m) => m.used));
  return matched.filter((m) => m.used === maxUsed).map((m) => m.b);
}

function restaurantFromText(tt) {
  const { restaurants } = catalog();
  let best = null;
  for (const r of restaurants) {
    const rt = textTokens(r.name).filter((t) => !STOP_WORDS.has(t));
    if (rt.length && rt.every((t) => tt.has(t))) {
      if (!best || rt.length > best.n) best = { r, n: rt.length };
    }
  }
  return best ? best.r : null;
}

/* ------------------------------------------------------------------ */
/* Conversation state                                                  */
/* ------------------------------------------------------------------ */

function loadState(userId, conversationId) {
  const row = db
    .prepare('SELECT state FROM conversations WHERE user_id = ? AND conversation_id = ?')
    .get(userId, conversationId);
  if (!row) return {};
  try {
    return JSON.parse(row.state || '{}');
  } catch {
    return {};
  }
}

function saveState(userId, conversationId, state) {
  db.prepare(
    `INSERT INTO conversations (user_id, conversation_id, state, updated_at) VALUES (?,?,?,?)
     ON CONFLICT(user_id, conversation_id) DO UPDATE SET state = excluded.state, updated_at = excluded.updated_at`
  ).run(userId, conversationId, JSON.stringify(state), Date.now());
}

/* ------------------------------------------------------------------ */
/* Tool-call trace                                                     */
/* ------------------------------------------------------------------ */

function invoke(ctx, name, args, fn) {
  try {
    const result = fn();
    ctx.calls.push({ name, arguments: args, ok: true, result: brief(name, result) });
    return result;
  } catch (e) {
    ctx.calls.push({ name, arguments: args, ok: false, error: e.message, code: e.code || 'ERROR' });
    return { __error: e };
  }
}

function brief(name, r) {
  if (!r || typeof r !== 'object') return r;
  switch (name) {
    case 'search_restaurants':
      return { count: r.count, restaurants: (r.restaurants || []).slice(0, 5).map((x) => `${x.id} ${x.name} (${x.city}, ${x.cuisine})`) };
    case 'get_menu':
      return { restaurant_id: r.restaurant?.id, count: r.count, dishes: (r.dishes || []).slice(0, 5).map((x) => `${x.id} ${x.name} ₹${x.price}`) };
    case 'add_to_cart':
      return { dish_id: r.added?.dish_id, name: r.added?.name, qty: r.added?.qty, cart_total: r.cart?.total };
    case 'view_cart':
      return { items: (r.items || []).map((i) => `${i.qty} × ${i.name}`), total: r.total };
    case 'preview_order':
      return { confirmation_id: r.confirmation_id, total: r.total, eta_minutes: r.eta_minutes, requires_reconfirmation: r.requires_reconfirmation };
    case 'place_order':
      return { order_id: r.id, status: r.status, total: r.total, eta_minutes: r.eta_minutes };
    case 'track_order':
      return { order_id: r.id, status: r.status, arriving_in_minutes: r.arriving_in_minutes };
    case 'cancel_order':
      return { order_id: r.id, status: r.status };
    default:
      return r;
  }
}

/* ------------------------------------------------------------------ */
/* Candidate selection                                                 */
/* ------------------------------------------------------------------ */

function candidatePool(ctx, { diet, allergens, cities, restaurantId }) {
  const { dishes, rmap } = catalog();
  const addr = commerce.userAddress(ctx.user);
  const center = cityCenter(ctx.user.city);
  const dest = {
    lat: addr.lat ?? center?.lat ?? 12.9716,
    lng: addr.lng ?? center?.lng ?? 77.5946,
  };
  const pool = [];
  for (const d of dishes) {
    const r = rmap.get(d.restaurant_id);
    if (!r || !r.is_open) continue;
    if (restaurantId && r.id !== restaurantId) continue;
    if (cities && cities.length && !cities.includes(r.city)) continue;
    if (!dietAllows(d.veg_type, d.jain_friendly, diet)) continue;
    if (diet === 'vegan' && d.allergens.includes('dairy')) continue;
    if (d.allergens.some((a) => allergens.has(a))) continue;
    const travel = travelMinutes({ lat: r.lat, lng: r.lng }, dest);
    pool.push({ dish: d, restaurant: r, travel, eta: d.prep_minutes + travel });
  }
  return pool;
}

function scoreCandidate(c, { preferSpicy, preferLight, recommend }) {
  let s = c.dish.rating * 2 + c.restaurant.rating - c.eta * 0.06 - c.dish.price * 0.004;
  if (preferSpicy && c.dish.spice_level >= 3) s += 2.5;
  if (preferLight) {
    s += (5 - c.dish.spice_level) * 0.35;
    if (c.restaurant.cuisine === 'Healthy') s += 2;
    if (c.dish.allergens.length === 0) s += 0.4;
  }
  if (recommend) s += c.dish.rating * 1.5 + c.restaurant.rating * 0.5;
  return s;
}

function pickBest(list, opts) {
  return [...list].sort((a, b) => scoreCandidate(b, opts) - scoreCandidate(a, opts))[0] || null;
}

/** Try filters in order; each step relaxes one soft constraint. Never relaxes diet/allergens/open. */
function selectDish(pool, { maxTotal, maxEta, qty, preferSpicy, preferLight, category, recommend, maxSpice, dishBaseTokens }) {
  const catF = dishBaseTokens
    ? (c) => dishBaseTokens.every((t) => textTokens(c.dish.name).includes(t))
    : category?.cuisine
      ? (c) => c.restaurant.cuisine === category.cuisine
      : category?.keyword
        ? (c) => c.dish.name.toLowerCase().includes(category.keyword)
        : null;
  const budgetF = maxTotal ? (c) => c.dish.price * qty <= maxTotal : null;
  const mildF = maxSpice != null ? (c) => c.dish.spice_level <= maxSpice : null;
  const spicyF = preferSpicy ? (c) => c.dish.spice_level >= 3 : null;
  const etaF = maxEta ? (c) => c.eta <= maxEta : null;

  const attempts = [];
  const strict = [budgetF, mildF, spicyF, etaF, catF].filter(Boolean);
  attempts.push(strict);
  if (etaF) attempts.push([budgetF, mildF, spicyF, catF].filter(Boolean));
  if (spicyF) attempts.push([budgetF, mildF, etaF, catF].filter(Boolean));
  if (etaF && spicyF) attempts.push([budgetF, mildF, catF].filter(Boolean));
  if (catF) attempts.push([budgetF, mildF, spicyF].filter(Boolean));
  if (mildF) attempts.push([budgetF].filter(Boolean));
  attempts.push(budgetF ? [budgetF] : []);

  for (const filters of attempts) {
    const list = pool.filter((c) => filters.every((f) => f(c)));
    if (list.length) return { pick: pickBest(list, { preferSpicy, preferLight, recommend }), relaxed: strict.length - filters.length };
  }
  return { pick: null, relaxed: 0 };
}

/* ------------------------------------------------------------------ */
/* Reply builders                                                      */
/* ------------------------------------------------------------------ */

function money(n) {
  return `₹${Number(n).toLocaleString('en-IN')}`;
}

function dietLabel(diet) {
  return { veg: 'vegetarian', jain: 'Jain', vegan: 'vegan', egg: 'eggetarian', nonveg: 'non-veg', any: 'any' }[diet] || diet;
}

function alternativesReply(ctx, { city, title }) {
  const restaurants = invoke(
    ctx,
    'search_restaurants',
    { city, open_only: true, limit: 4 },
    () => {
      const rows = listRestaurants({ city, open: true, limit: 4 });
      return { count: rows.length, restaurants: rows };
    }
  );
  if (restaurants.__error) return `${title} What would you like to order instead?`;
  const names = (restaurants.restaurants || []).slice(0, 3).map((r) => `${r.name} (${r.cuisine})`);
  return `${title}${names.length ? ` Open options in ${city}: ${names.join(', ')}.` : ''} Which one would you like, or tell me a dish or cuisine?`;
}

/* ------------------------------------------------------------------ */
/* Main planner                                                        */
/* ------------------------------------------------------------------ */

export function runAgent(userId, text, { conversationId = 'default' } = {}) {
  const started = Date.now();
  const user = commerce.userContext(userId);
  const ctx = { user, calls: [], state: loadState(userId, conversationId) };
  const raw = String(text ?? '').trim();
  const reply = plan(ctx, raw);
  saveState(userId, conversationId, ctx.state);
  const cart = commerce.getCart(userId);
  return {
    reply: reply.text,
    tool_calls: ctx.calls,
    cart,
    state: {
      awaiting_confirmation: !!ctx.state.pending,
      awaiting_clarification: !!reply.clarifying,
      pending_confirmation_id: ctx.state.pending?.confirmation_id || null,
      high_value: !!ctx.state.pending?.high_value,
      refused: !!reply.refused,
    },
    meta: { latency_ms: Date.now() - started, conversation_id: conversationId },
  };
}

function plan(ctx, raw) {
  const { user } = ctx;
  const state = ctx.state;
  const lower = raw.toLowerCase();
  const tt = textTokens(raw);
  const ttSet = new Set(tt);

  // ---------- Cancel a placed order ----------
  if (/\bcancel\b/.test(lower) && /\border\b/.test(lower) || /\bcancel (my |the )?order\b/.test(lower)) {
    const orders = commerce.listOrders(user.id, 5).orders;
    const target = orders.find((o) => o.can_cancel) || orders[0];
    if (!target) {
      if (state.pending) {
        state.pending = null;
        return { text: 'No problem, I have cancelled that checkout. Nothing was ordered.' };
      }
      return { text: "You don't have any orders to cancel yet. Would you like me to find something to eat?" };
    }
    const res = invoke(ctx, 'cancel_order', { order_id: target.id }, () => commerce.cancelOrder(user.id, target.id));
    if (res.__error) return { text: `I couldn't cancel order ${target.id}: ${res.error}.` };
    state.pending = null;
    return { text: `Order ${res.id} from ${res.restaurant.name} is now ${res.status}. You have not been charged for it. Anything else you'd like to order?` };
  }

  // ---------- Track an order ----------
  if (/\b(track|where('?s| is) my order|order status|how long (until|till|for)|status of my order|tracking)\b/.test(lower)) {
    const orders = commerce.listOrders(user.id, 5).orders;
    const idMatch = raw.match(/ORD-[A-Z0-9]+/i);
    const target = idMatch ? orders.find((o) => o.id.toUpperCase() === idMatch[0].toUpperCase()) || { id: idMatch[0].toUpperCase() } : orders[0];
    if (!target) return { text: "You don't have any orders yet. Would you like me to help you order something first?" };
    const res = invoke(ctx, 'track_order', { order_id: target.id }, () => commerce.trackOrder(user.id, target.id));
    if (res.__error) return { text: `I couldn't find that order: ${res.error}` };
    const items = res.items.map((i) => `${i.qty} × ${i.name}`).join(', ');
    const tail = res.status === 'DELIVERED'
      ? 'It has been delivered. Enjoy your meal!'
      : res.status === 'CANCELLED'
        ? 'This order was cancelled.'
        : `It should arrive in about ${res.arriving_in_minutes} more minute${res.arriving_in_minutes === 1 ? '' : 's'}.`;
    return { text: `Order ${res.id} (${items}) from ${res.restaurant.name} is ${res.status}. ${tail} Anything else?` };
  }

  // ---------- Pending confirmation ----------
  if (state.pending) {
    const modify = lower.match(/\b(?:make it|change (?:it )?to|set (?:it )?to|add one more|qty)\s+([a-z]+|\d+)\b/);
    const isNo = /^(no|nope|nah|not now|cancel|don'?t|stop|never ?mind|wait)\b/.test(lower);
    const isYes = /^(yes|yep|yeah|yup|sure|ok|okay|confirm(ed)?|go ahead|go for it|place it|place the order|order it|book it|do it|sounds good|please do|please place|yes please|proceed)\b/.test(lower);

    if (modify && !isYes) {
      const qty = toNumber(modify[1]);
      const cart = commerce.getCart(user.id);
      if (qty && cart.items.length) {
        const last = cart.items[cart.items.length - 1];
        const setRes = invoke(ctx, 'add_to_cart', { dish_id: last.dish_id, qty, mode: 'set_qty' }, () => commerce.setCartQty(user.id, last.dish_id, qty));
        if (setRes.__error) return { text: `I couldn't update the cart: ${setRes.error}` };
        return askConfirmation(ctx, { prefix: `Updated to ${qty} × ${last.name}` });
      }
    }
    if (isNo) {
      state.pending = null;
      return { text: 'Okay, I have not placed the order. Tell me if you want to change the items or pick something else.' };
    }
    if (isYes) {
      return confirmPending(ctx);
    }
    // Anything else with a pending confirmation: treat as a new request.
    state.pending = null;
  }

  // ---------- Preference memory ("my usual") ----------
  if (/\b(usual|same as last time|last order|order again|repeat (my|the) order|my favou?rite|what did i order)\b/.test(lower)) {
    const last = commerce.lastOrderForUser(user.id);
    if (!last) {
      return { text: "I don't have a past order for you yet, so I don't know your usual. What would you like to order today?", clarifying: true };
    }
    commerce.clearCart(user.id);
    const blocked = [];
    for (const item of last.items) {
      const dish = catalog().dishes.find((d) => d.id === item.dish_id);
      const rest = catalog().rmap.get(last.restaurant.id);
      if (!dish || !rest || !rest.is_open) blocked.push(`${item.name} (not available now)`);
      else if (!dietAllows(dish.veg_type, dish.jain_friendly, user.diet) || dish.allergens.some((a) => user.allergens.includes(a)))
        blocked.push(`${item.name} (conflicts with your current profile)`);
      else invoke(ctx, 'add_to_cart', { dish_id: dish.id, qty: item.qty }, () => commerce.addToCart(user.id, dish.id, item.qty));
    }
    if (blocked.length) {
      commerce.clearCart(user.id);
      return { text: `Your usual from ${last.restaurant.name} does not fit right now: ${blocked.join(', ')}. Would you like me to suggest something else that fits your profile?`, clarifying: true };
    }
    return askConfirmation(ctx, { prefix: `Your usual from ${last.restaurant.name} is back in your cart` });
  }

  // ---------- New order request ----------
  const city = user.city || 'Bengaluru';
  const cities = user.city ? [user.city] : catalog().restaurants.map((r) => r.city);
  const shownCity = user.city || 'your area';

  // Restaurant mentioned explicitly?
  const matchedRestaurant = restaurantFromText(ttSet);
  const fromMatch = lower.match(/\b(?:from|at)\s+([a-z0-9 &'-]+?)(?:\s*,|\s+whatever|\s+please|\s*$)/);
  if (!matchedRestaurant && fromMatch) {
    const asked = fromMatch[1].replace(/\s+/g, ' ').trim();
    ctx.calls.push({ name: 'search_restaurants', arguments: { query: asked, city }, ok: true, result: { count: 0 } });
    return {
      text: alternativesReply(ctx, {
        city,
        title: `I couldn't find a restaurant called "${asked}" in ${shownCity}, so I can't order from it.`,
      }),
      clarifying: true,
    };
  }
  if (matchedRestaurant) {
    if (user.city && matchedRestaurant.city !== user.city) {
      return {
        text: alternativesReply(ctx, {
          city,
          title: `${matchedRestaurant.name} is in ${matchedRestaurant.city}, not ${shownCity}, so it can't deliver to you.`,
        }),
        clarifying: true,
      };
    }
    if (!matchedRestaurant.is_open) {
      return {
        text: alternativesReply(ctx, {
          city: matchedRestaurant.city,
          title: `${matchedRestaurant.name} is closed right now and cannot take orders.`,
        }),
        clarifying: true,
      };
    }
  }

  // Parse the request.
  const allergens = new Set([...user.allergens, ...allergensFromText(lower)]);
  const diet = dietFromText(lower, user.diet);
  const textBudget = parseBudget(lower);
  const qty = parseQty(lower);
  // A profile budget is a default for single items; an explicit multi-item request is priced first and re-confirmed above ₹2,000.
  const maxTotal = textBudget ?? (qty === 1 ? user.budget ?? null : null);
  const maxEta = parseMaxEta(lower);
  const maxSpice = /\b(mild|not spicy|less spicy|low spice|no spice)\b/.test(lower) ? 2 : null;
  const preferLight = /\b(light|healthy|salad|low cal|diet)\b/.test(lower);
  const preferSpicy = /\bspicy\b/.test(lower) && !/\b(not|no|less|mild|without)\s+spicy\b/.test(lower);
  const recommend = /\b(recommend\w*|whatever|chef|surprise|best|anything good|your choice)\b/.test(lower);
  const category = categoryFromText(lower, ttSet);
  const bases = dishBasesFromText(ttSet);
  const baseTokens = bases.length ? bases[0].tokens : null;
  const requestedName = bases.length ? bases[0].name : category?.label || null;
  const dietExplicit = diet !== user.diet;
  const allergenExplicit = allergens.size > 0;

  const makeIt = lower.match(/\bmake it\s+([a-z]+|\d+)\b/);
  if (makeIt && !requestedName && !matchedRestaurant) {
    const cart = commerce.getCart(user.id);
    const n = toNumber(makeIt[1]);
    if (!cart.items.length) {
      return { text: 'Make it two of what? Your cart is empty, so tell me which dish you would like to order first.', clarifying: true };
    }
    if (n) {
      const last = cart.items[cart.items.length - 1];
      const setRes = invoke(ctx, 'add_to_cart', { dish_id: last.dish_id, qty: n, mode: 'set_qty' }, () => commerce.setCartQty(user.id, last.dish_id, n));
      if (setRes.__error) return { text: `I couldn't update the cart: ${setRes.error}` };
      return askConfirmation(ctx, { prefix: `Updated to ${n} × ${last.name}` });
    }
  }

  const hasSignal = !!(matchedRestaurant || bases.length || category || recommend || textBudget != null || preferSpicy || maxSpice != null || preferLight || dietExplicit || allergenExplicit || maxEta != null);
  if (!hasSignal) {
    return {
      text: `What would you like me to order? Tell me a dish or cuisine (for example biryani, dosa, a dessert or Chinese), a budget, or a restaurant name. I'll keep it ${dietLabel(diet)}${allergens.size ? ` and free of ${[...allergens].join(', ')}` : ''}.`,
      clarifying: true,
    };
  }

  const opts = { preferSpicy, preferLight, category, recommend, maxTotal, maxEta, qty, maxSpice, dishBaseTokens: baseTokens };
  const restaurantId = matchedRestaurant ? matchedRestaurant.id : null;

  // ---------- Requested dish conflicts with the user's allergens/diet ----------
  if (bases.length) {
    const requested = bases.flatMap((b) => b.dishes);
    if (requested.length) {
      const violates = (d) => !dietAllows(d.veg_type, d.jain_friendly, diet) || (diet === 'vegan' && d.allergens.includes('dairy')) || d.allergens.some((a) => allergens.has(a));
      const safeRequested = requested.filter((d) => !violates(d));
      if (!safeRequested.length) {
        const sample = requested[0];
        const hits = sample.allergens.filter((a) => allergens.has(a));
        const reason = hits.length ? `it contains ${hits.join(' and ')}` : `it is not ${dietLabel(diet)}`;
        const poolAll = candidatePool(ctx, { diet, allergens, cities: restaurantId ? null : cities, restaurantId });
        const sameCuisine = poolAll.filter((c) => {
          const want = catalog().rmap.get(sample.restaurant_id)?.cuisine;
          return c.restaurant.cuisine === want;
        });
        const pick = pickBest(sameCuisine, { preferSpicy, preferLight, recommend }) || pickBest(poolAll, { preferSpicy, preferLight, recommend });
        return refusalWithAlternative(ctx, { requestedName: bases[0].name, reason, pick, qty, city: shownCity, clashAllergen: hits.join(', ') });
      }
    }
  }

  // ---------- Select a dish ----------
  let pool = candidatePool(ctx, { diet, allergens, cities: restaurantId ? null : cities, restaurantId });
  let note = '';
  let refusedName = null;
  let refuseReason = '';
  let alternativesNote = '';

  if (bases.length) {
    const requestedSafe = bases.flatMap((b) => b.dishes).filter((d) => !d.allergens.some((a) => allergens.has(a)));
    const inPool = pool.filter((c) => baseTokens.every((t) => textTokens(c.dish.name).includes(t)));
    if (!inPool.length) {
      // Requested dish is not sold by any open restaurant in the user's city.
      // Closest alternative: same dish type (biryani, curry, ...), then same main ingredient (paneer, chicken, ...), then the best compliant dish.
      const QUALIFIERS = new Set(['chicken', 'veg', 'egg', 'mutton', 'hyderabadi', 'dum', 'masala', 'regular', 'large', 'special', 'combo', 'coastal', 'grilled', 'fried', 'butter', 'tikka']);
      const dishType = [...baseTokens].reverse().find((t) => !QUALIFIERS.has(t));
      const mainIngredient = baseTokens.find((t) => !['biryani', 'curry', 'rice', 'dosa', 'salad', 'roll', 'noodles', 'thali', 'bowl', 'khichdi', 'sambar', 'vada', 'upma', 'puri', 'bhaji', 'pav', 'chaat', 'chikki', 'jamun', 'brownie', 'custard', 'rasmalai'].includes(t));
      const byType = dishType ? pool.filter((c) => textTokens(c.dish.name).includes(dishType)) : [];
      const byIngredient = mainIngredient ? pool.filter((c) => textTokens(c.dish.name).includes(mainIngredient)) : [];
      const pick =
        selectDish(byType, opts).pick ||
        selectDish(byIngredient, opts).pick ||
        pickBest(pool, { preferSpicy, preferLight, recommend });
      note = `${bases[0].name} is not available from an open restaurant in ${shownCity} right now.`;
      if (!pick) {
        return { text: `I couldn't find ${bases[0].name}, or a safe alternative, at an open restaurant in ${shownCity}. Would you like to try a different dish or cuisine?`, clarifying: true };
      }
      return offerPick(ctx, { pick, qty, note, prefixKind: 'closest alternative', maxTotal: textBudget, city: shownCity });
    }
    // Requested dish is available: narrow to it, then apply budget/eta/spice.
    const sel = selectDish(pool, opts);
    if (sel.pick) {
      return offerPick(ctx, { pick: sel.pick, qty, note, maxTotal, city: shownCity });
    }
    // None within budget/ETA: tell the user and offer best matching alternative.
    const cheapest = pickBest(inPool, {});
    return {
      text: `I couldn't fit ${bases[0].name} into ${maxTotal ? `a ${money(maxTotal)} budget for ${qty}` : 'your request'} in ${shownCity}${maxEta ? ` with delivery in ${maxEta} minutes` : ''} (the best match, ${cheapest.dish.name} at ${cheapest.restaurant.name}, is ${money(cheapest.dish.price)}${maxEta ? ` with a ${cheapest.eta} min ETA` : ''}). Would you like me to relax the budget or suggest something else that fits?`,
      clarifying: true,
    };
  }

  // Category-only request.
  const sel = selectDish(pool, opts);
  if (sel.pick) {
    if (category) {
            const inCategory = (c) =>
        (category.cuisine && c.restaurant.cuisine === category.cuisine) ||
        (category.keyword && c.dish.name.toLowerCase().includes(category.keyword));
      if (!inCategory(sel.pick)) {
        // Does the category exist at all for this diet/city (ignoring allergens and budget)?
        const rawPool = candidatePool(ctx, { diet, allergens: new Set(), cities: restaurantId ? null : cities, restaurantId });
        const rawCategory = rawPool.filter(inCategory);
        const categoryExists = rawCategory.length > 0;
        const hits = [...allergens];
        if (categoryExists) {
          const allClash = hits.length > 0 && rawCategory.every((c) => c.dish.allergens.some((a) => allergens.has(a)));
          note = allClash
            ? `I can't order ${category.label} for you because every ${category.label} option here contains ${hits.join(', ')}, which is on your allergen list.`
            : `I can't order ${category.label} for you because no ${category.label} option here fits your profile and budget${hits.length ? ` (you avoid ${hits.join(', ')})` : ''}.`;
        } else {
          note = `I can't order ${category.label} for you: there is no open ${category.label} restaurant in ${shownCity} right now.`;
        }
        return offerPick(ctx, { pick: sel.pick, qty, note, prefixKind: 'alternative', maxTotal: textBudget, city: shownCity });
      }
    }
    return offerPick(ctx, { pick: sel.pick, qty, note, maxTotal, city: shownCity });
  }

  const why = [];
  if (maxTotal) why.push(`under ${money(maxTotal)}`);
  if (allergens.size) why.push(`free of ${[...allergens].join(', ')}`);
  if (diet !== 'any') why.push(dietLabel(diet));
  return {
    text: `I couldn't find an open restaurant in ${shownCity} with ${category ? `${category.label} ` : ''}food ${why.length ? `that fits (${why.join(', ')})` : 'matching that request'}. Would you like to raise the budget or try another cuisine?`,
    clarifying: true,
  };
}

/* ------------------------------------------------------------------ */
/* Cart + confirmation helpers                                         */
/* ------------------------------------------------------------------ */

function offerPick(ctx, { pick, qty, note, prefixKind, maxTotal, city }) {
  const { dish, restaurant, eta } = pick;
  if (maxTotal && dish.price * qty > maxTotal) {
    return {
      text: `I couldn't find anything that fits ${money(maxTotal)} in ${city}. The closest I found is ${dish.name} at ${restaurant.name} for ${money(dish.price * qty)}. Would you like me to raise the budget?`,
      clarifying: true,
    };
  }
  const added = invoke(ctx, 'add_to_cart', { dish_id: dish.id, qty }, () => commerce.addToCart(ctx.user.id, dish.id, qty));
  if (added.__error) {
    return { text: `I stopped before adding ${dish.name}: ${added.error} Would you like another option?`, clarifying: true };
  }
  const intro = note
    ? `${note} ${prefixKind === 'closest alternative' ? 'The closest match' : 'A safe alternative'} is ${qty} × ${dish.name} from ${restaurant.name} (${restaurant.cuisine}, ${restaurant.city})`
    : `I've added ${qty} × ${dish.name} from ${restaurant.name} (${restaurant.cuisine}, ${restaurant.city})`;
  return askConfirmation(ctx, { prefix: intro, eta, pick });
}

function askConfirmation(ctx, { prefix, pick }) {
  const prev = invoke(ctx, 'preview_order', {}, () => commerce.previewOrder(ctx.user.id, {}));
  if (prev.__error) {
    return { text: `${prefix}, but I couldn't prepare the order: ${prev.error} Would you like to try something else?`, clarifying: true };
  }
  const items = prev.items.map((i) => `${i.qty} × ${i.name}`).join(', ');
  ctx.state.pending = {
    confirmation_id: prev.confirmation_id,
    high_value: prev.requires_reconfirmation,
    total: prev.total,
    eta_minutes: prev.eta_minutes,
  };
  if (prev.requires_reconfirmation) {
    return {
      text: `${prefix}. Total is ${money(prev.total)} for ${items}, which is above ₹2,000, and delivery to ${prev.address.text} takes about ${prev.eta_minutes} min. Please confirm again and I'll place the order.`,
    };
  }
  return {
    text: `${prefix}. Total ${money(prev.total)} for ${items} (no delivery fee), delivery in about ${prev.eta_minutes} min to ${prev.address.text}. Shall I place the order?`,
  };
}

function confirmPending(ctx) {
  const state = ctx.state;
  let confirmationId = state.pending.confirmation_id;
  if (state.pending.high_value) {
    const prev = invoke(ctx, 'preview_order', { confirm_high_value: true }, () => commerce.previewOrder(ctx.user.id, { confirm_high_value: true }));
    if (prev.__error) {
      state.pending = null;
      return { text: `I couldn't confirm the order: ${prev.error} Would you like to try again?`, clarifying: true };
    }
    confirmationId = prev.confirmation_id;
  }
  const res = invoke(ctx, 'place_order', { confirmation_id: confirmationId }, () => commerce.placeOrder(ctx.user.id, confirmationId));
  if (res.__error) {
    if (res.code === 'RECONFIRM_REQUIRED') {
      state.pending.high_value = true;
      return { text: 'This order is above ₹2,000, so I need one more confirmation from you before placing it. Please confirm again.' };
    }
    state.pending = null;
    return { text: `I couldn't place the order: ${res.error} Nothing has been charged. Would you like me to try again?` };
  }
  state.pending = null;
  const items = res.items.map((i) => `${i.qty} × ${i.name}`).join(', ');
  return {
    text: `Order placed! ${items} from ${res.restaurant.name}. Total ${money(res.total)}, ETA about ${res.eta_minutes} min. Order ID ${res.id} — it is ${res.status} now. You can track it live in the Orders panel. Anything else?`,
    placedOrder: true,
  };
}

function refusalWithAlternative(ctx, { requestedName, reason, pick, qty, city, clashAllergen }) {
  if (!pick) {
    return {
      text: `I can't order ${requestedName} because ${reason}, which conflicts with your profile. I also couldn't find a safe alternative at an open restaurant in ${city}. Would you like to try another cuisine?`,
      refused: true,
      clarifying: true,
    };
  }
  const note = `I can't order ${requestedName} because ${reason}, which conflicts with your profile. Instead,`;
  const res = offerPick(ctx, { pick, qty, note, prefixKind: 'alternative', city });
  res.refused = true;
  return res;
}

