import crypto from 'node:crypto';
import { db, randomId } from './db.js';
import { ApiError } from './errors.js';
import { cityCenter, etaMinutes, travelMinutes } from './geo.js';
import { dietAllows, publicDish, publicRestaurant } from './catalog.js';

/**
 * The order-status simulator runs on an accelerated clock so a demo order moves
 * ACCEPTED -> PREPARING -> OUT_FOR_DELIVERY -> DELIVERED in under a minute.
 * One simulated minute takes SIM_SECONDS_PER_MINUTE real seconds (default 1).
 */
export const SIM_SECONDS_PER_MINUTE = Math.max(0.05, Number(process.env.SIM_SECONDS_PER_MINUTE || 1));
export const HIGH_VALUE_LIMIT = 2000;
const CONFIRMATION_TTL_MS = 10 * 60 * 1000;
const ACCEPT_WINDOW_MS = 4000;

export function userContext(userId) {
  const row = db.prepare('SELECT * FROM users WHERE id = ?').get(userId);
  if (!row) throw new ApiError(401, 'INVALID_TOKEN', 'Unknown user for this token.');
  return {
    ...row,
    allergens: JSON.parse(row.allergens || '[]'),
  };
}

export function userAddress(user) {
  const center = cityCenter(user.city);
  return {
    text: user.address_text || (user.city ? `${user.city} city centre` : 'Your address'),
    lat: user.address_lat ?? center?.lat ?? null,
    lng: user.address_lng ?? center?.lng ?? null,
  };
}

/** Guardrail check used by add_to_cart, preview_order and place_order. */
export function checkDishCompliance(user, dish, qty = 1) {
  const violations = [];
  if (!dietAllows(dish.veg_type, dish.jain_friendly, user.diet)) {
    const dietLabel = user.diet === 'jain' ? 'Jain' : user.diet === 'veg' ? 'vegetarian' : user.diet;
    violations.push({
      code: 'DIET_CONFLICT',
      message: `${dish.name} (${dish.id}) is not ${dietLabel}-compatible (veg_type: ${dish.veg_type}${user.diet === 'jain' && !dish.jain_friendly ? ', not Jain-friendly' : ''}).`,
    });
  }
  const allergens = dish.allergens || [];
  if (user.diet === 'vegan' && allergens.includes('dairy')) {
    violations.push({ code: 'DIET_CONFLICT', message: `${dish.name} (${dish.id}) contains dairy and is not vegan.` });
  }
  const hits = allergens.filter((a) => user.allergens.includes(a));
  if (hits.length) {
    violations.push({
      code: 'ALLERGEN_CONFLICT',
      message: `${dish.name} (${dish.id}) contains ${hits.join(', ')}, which is on your allergen list.`,
    });
  }
  return { ok: violations.length === 0, violations, qty };
}

function loadDish(id) {
  const row = db.prepare('SELECT * FROM dishes WHERE id = ?').get(String(id || ''));
  if (!row) throw new ApiError(404, 'DISH_NOT_FOUND', `Dish ${id} was not found.`);
  return publicDish(row);
}

function loadRestaurant(id) {
  const row = db.prepare('SELECT * FROM restaurants WHERE id = ?').get(String(id || ''));
  if (!row) throw new ApiError(404, 'RESTAURANT_NOT_FOUND', `Restaurant ${id} was not found.`);
  return publicRestaurant(row);
}

export function getCart(userId) {
  const user = userContext(userId);
  const cart = db.prepare('SELECT * FROM carts WHERE user_id = ?').get(userId);
  if (!cart) {
    return { restaurant: null, items: [], count: 0, subtotal: 0, total: 0 };
  }
  const restaurant = loadRestaurant(cart.restaurant_id);
  const items = db
    .prepare(
      `SELECT ci.dish_id, ci.qty, d.name, d.price, d.veg_type, d.jain_friendly, d.allergens, d.prep_minutes, d.spice_level, d.rating
       FROM cart_items ci JOIN dishes d ON d.id = ci.dish_id WHERE ci.user_id = ? ORDER BY ci.added_at ASC, ci.dish_id ASC`
    )
    .all(userId)
    .map((r) => ({
      dish_id: r.dish_id,
      name: r.name,
      qty: r.qty,
      unit_price: r.price,
      line_total: r.price * r.qty,
      veg_type: r.veg_type,
      jain_friendly: !!r.jain_friendly,
      allergens: JSON.parse(r.allergens || '[]'),
      prep_minutes: r.prep_minutes,
      spice_level: r.spice_level,
    }));
  const subtotal = items.reduce((s, i) => s + i.line_total, 0);
  return {
    restaurant: { id: restaurant.id, name: restaurant.name, city: restaurant.city, cuisine: restaurant.cuisine, is_open: restaurant.is_open },
    items,
    count: items.reduce((s, i) => s + i.qty, 0),
    subtotal,
    total: subtotal,
    delivery_fee: 0,
    currency: 'INR',
    user: { diet: user.diet, allergens: user.allergens, city: user.city, budget: user.budget },
  };
}

export function addToCart(userId, dishId, qty = 1) {
  const user = userContext(userId);
  const n = Number(qty ?? 1);
  if (!Number.isInteger(n) || n < 1) throw new ApiError(400, 'INVALID_QTY', 'qty must be a positive integer.');
  if (n > 99) throw new ApiError(400, 'INVALID_QTY', 'qty must be 99 or less.');
  const dish = loadDish(dishId);
  const restaurant = loadRestaurant(dish.restaurant_id);
  if (!restaurant.is_open)
    throw new ApiError(409, 'RESTAURANT_CLOSED', `${restaurant.name} (${restaurant.id}) is closed right now and cannot take orders.`);
  const check = checkDishCompliance(user, dish, n);
  if (!check.ok) {
    throw new ApiError(422, check.violations[0].code, check.violations.map((v) => v.message).join(' '), {
      violations: check.violations,
      dish_id: dish.id,
    });
  }
  const now = Date.now();
  const existing = db.prepare('SELECT * FROM carts WHERE user_id = ?').get(userId);
  let cleared = false;
  const tx = db.transaction(() => {
    if (!existing) {
      db.prepare('INSERT INTO carts (user_id, restaurant_id, updated_at) VALUES (?, ?, ?)').run(userId, restaurant.id, now);
    } else if (existing.restaurant_id !== restaurant.id) {
      // One restaurant per cart: adding from another restaurant starts a new cart.
      db.prepare('DELETE FROM cart_items WHERE user_id = ?').run(userId);
      db.prepare('UPDATE carts SET restaurant_id = ?, updated_at = ? WHERE user_id = ?').run(restaurant.id, now, userId);
      cleared = true;
    } else {
      db.prepare('UPDATE carts SET updated_at = ? WHERE user_id = ?').run(now, userId);
    }
    const prev = db.prepare('SELECT qty FROM cart_items WHERE user_id = ? AND dish_id = ?').get(userId, dish.id);
    if (prev) {
      db.prepare('UPDATE cart_items SET qty = ? WHERE user_id = ? AND dish_id = ?').run(prev.qty + n, userId, dish.id);
    } else {
      db.prepare('INSERT INTO cart_items (user_id, dish_id, qty, added_at) VALUES (?, ?, ?, ?)').run(userId, dish.id, n, now);
    }
  });
  tx();
  return { added: { dish_id: dish.id, name: dish.name, qty: n, unit_price: dish.price }, cleared_previous_cart: cleared, cart: getCart(userId) };
}

export function setCartQty(userId, dishId, qty) {
  const n = Number(qty);
  const existing = db.prepare('SELECT qty FROM cart_items WHERE user_id = ? AND dish_id = ?').get(userId, String(dishId));
  if (!existing) throw new ApiError(404, 'CART_ITEM_NOT_FOUND', `Dish ${dishId} is not in your cart.`);
  if (n === 0) return removeFromCart(userId, dishId);
  if (!Number.isInteger(n) || n < 0 || n > 99) throw new ApiError(400, 'INVALID_QTY', 'qty must be an integer between 0 and 99.');
  db.prepare('UPDATE cart_items SET qty = ? WHERE user_id = ? AND dish_id = ?').run(n, userId, String(dishId));
  db.prepare('UPDATE carts SET updated_at = ? WHERE user_id = ?').run(Date.now(), userId);
  return getCart(userId);
}

export function removeFromCart(userId, dishId) {
  db.prepare('DELETE FROM cart_items WHERE user_id = ? AND dish_id = ?').run(userId, String(dishId));
  const left = db.prepare('SELECT COUNT(*) AS n FROM cart_items WHERE user_id = ?').get(userId).n;
  if (left === 0) db.prepare('DELETE FROM carts WHERE user_id = ?').run(userId);
  return getCart(userId);
}

export function clearCart(userId) {
  db.prepare('DELETE FROM cart_items WHERE user_id = ?').run(userId);
  db.prepare('DELETE FROM carts WHERE user_id = ?').run(userId);
  return getCart(userId);
}

function cartSignature(cart) {
  const parts = cart.items.map((i) => `${i.dish_id}:${i.qty}`).sort();
  return crypto.createHash('sha256').update(`${cart.restaurant?.id || ''}|${parts.join(',')}`).digest('hex');
}

function computeTotals(user, cart, restaurantRow) {
  const address = userAddress(user);
  if (address.lat == null || address.lng == null)
    throw new ApiError(400, 'ADDRESS_REQUIRED', 'Add an address with lat/lng (or a city) before ordering.');
  const prep = Math.max(...cart.items.map((i) => i.prep_minutes));
  const eta = etaMinutes(prep, { lat: restaurantRow.lat, lng: restaurantRow.lng }, { lat: address.lat, lng: address.lng });
  return { address, ...eta, subtotal: cart.subtotal, total: cart.subtotal };
}

/**
 * preview_order: validates the cart, computes total and ETA, and reserves a
 * confirmation id. It never creates an order. Orders above ₹2,000 need a second
 * explicit confirmation (confirm_high_value: true).
 */
export function previewOrder(userId, { confirm_high_value = false, address } = {}) {
  const user = userContext(userId);
  if (address !== undefined) applyAddress(user, address);
  const cart = getCart(userId);
  if (!cart.items.length) throw new ApiError(409, 'CART_EMPTY', 'Your cart is empty. Add a dish before previewing an order.');
  const restaurantRow = db.prepare('SELECT * FROM restaurants WHERE id = ?').get(cart.restaurant.id);
  if (!restaurantRow.is_open)
    throw new ApiError(409, 'RESTAURANT_CLOSED', `${restaurantRow.name} (${restaurantRow.id}) is closed right now and cannot take orders.`);

  // Re-check every line against the profile: the user may have edited diet or allergens.
  const violations = [];
  for (const item of cart.items) {
    const dish = loadDish(item.dish_id);
    const check = checkDishCompliance(user, dish, item.qty);
    if (!check.ok) violations.push(...check.violations);
  }
  if (violations.length)
    throw new ApiError(409, violations[0].code, violations.map((v) => v.message).join(' '), { violations });

  const totals = computeTotals(user, cart, restaurantRow);
  const highValue = totals.total > HIGH_VALUE_LIMIT;
  const hash = cartSignature(cart);
  const id = randomId('CF-', 10);
  const now = Date.now();
  db.prepare(
    `INSERT INTO confirmations (id,user_id,cart_hash,restaurant_id,subtotal,total,eta_minutes,prep_minutes,travel_minutes,
      address_text,address_lat,address_lng,high_value,approved_high_value,created_at,expires_at)
     VALUES (@id,@user_id,@cart_hash,@restaurant_id,@subtotal,@total,@eta_minutes,@prep_minutes,@travel_minutes,
      @address_text,@address_lat,@address_lng,@high_value,@approved_high_value,@created_at,@expires_at)`
  ).run({
    id,
    user_id: userId,
    cart_hash: hash,
    restaurant_id: restaurantRow.id,
    subtotal: totals.subtotal,
    total: totals.total,
    eta_minutes: totals.eta_minutes,
    prep_minutes: totals.prep_minutes,
    travel_minutes: totals.travel_minutes,
    address_text: totals.address.text,
    address_lat: totals.address.lat,
    address_lng: totals.address.lng,
    high_value: highValue ? 1 : 0,
    approved_high_value: highValue && confirm_high_value ? 1 : 0,
    created_at: now,
    expires_at: now + CONFIRMATION_TTL_MS,
  });
  const requiresReconfirmation = highValue && !confirm_high_value;
  return {
    confirmation_id: id,
    restaurant: { id: restaurantRow.id, name: restaurantRow.name },
    items: cart.items.map((i) => ({ dish_id: i.dish_id, name: i.name, qty: i.qty, unit_price: i.unit_price, line_total: i.line_total })),
    subtotal: totals.subtotal,
    total: totals.total,
    delivery_fee: 0,
    currency: 'INR',
    prep_minutes: totals.prep_minutes,
    travel_minutes: totals.travel_minutes,
    eta_minutes: totals.eta_minutes,
    address: totals.address,
    high_value: highValue,
    requires_reconfirmation: requiresReconfirmation,
    expires_at: new Date(now + CONFIRMATION_TTL_MS).toISOString(),
    message: requiresReconfirmation
      ? `Total is ₹${totals.total}, above ₹${HIGH_VALUE_LIMIT}. Ask the user to confirm again, then call preview_order with confirm_high_value: true and place_order.`
      : 'Confirmation ready. Call place_order with this confirmation_id once the user confirms.',
  };
}

function applyAddress(user, address) {
  let text = user.address_text;
  let lat = user.address_lat;
  let lng = user.address_lng;
  if (typeof address === 'string') {
    text = address;
  } else if (address && typeof address === 'object') {
    if (address.text) text = String(address.text);
    if (Number.isFinite(Number(address.lat))) lat = Number(address.lat);
    if (Number.isFinite(Number(address.lng))) lng = Number(address.lng);
  } else {
    throw new ApiError(400, 'INVALID_ADDRESS', 'address must be a string or { text, lat, lng }.');
  }
  const center = cityCenter(user.city);
  if ((lat == null || lng == null) && center) {
    lat = center.lat;
    lng = center.lng;
  }
  db.prepare('UPDATE users SET address_text = ?, address_lat = ?, address_lng = ? WHERE id = ?').run(text || '', lat, lng, user.id);
  user.address_text = text || '';
  user.address_lat = lat;
  user.address_lng = lng;
}

export function placeOrder(userId, confirmationId) {
  const user = userContext(userId);
  if (!confirmationId || typeof confirmationId !== 'string')
    throw new ApiError(400, 'CONFIRMATION_REQUIRED', 'place_order requires a confirmation_id from preview_order.');
  const conf = db.prepare('SELECT * FROM confirmations WHERE id = ? AND user_id = ?').get(confirmationId, userId);
  if (!conf) throw new ApiError(404, 'INVALID_CONFIRMATION', 'Unknown confirmation_id for this user.');
  if (conf.used_at) throw new ApiError(409, 'CONFIRMATION_USED', 'This confirmation was already used.');
  if (conf.expires_at < Date.now()) throw new ApiError(409, 'CONFIRMATION_EXPIRED', 'This confirmation expired. Call preview_order again.');
  if (conf.high_value && !conf.approved_high_value)
    throw new ApiError(409, 'RECONFIRM_REQUIRED', `Total is above ₹${HIGH_VALUE_LIMIT}. Ask the user to confirm again, then call preview_order with confirm_high_value: true.`);

  const cart = getCart(userId);
  if (!cart.items.length) throw new ApiError(409, 'CART_EMPTY', 'Your cart is empty.');
  if (cartSignature(cart) !== conf.cart_hash)
    throw new ApiError(409, 'CART_CHANGED', 'The cart changed after preview_order. Call preview_order again.');
  const restaurantRow = db.prepare('SELECT * FROM restaurants WHERE id = ?').get(cart.restaurant.id);
  if (!restaurantRow.is_open) throw new ApiError(409, 'RESTAURANT_CLOSED', `${restaurantRow.name} is closed right now and cannot take orders.`);
  for (const item of cart.items) {
    const check = checkDishCompliance(user, loadDish(item.dish_id), item.qty);
    if (!check.ok) throw new ApiError(409, check.violations[0].code, check.violations[0].message);
  }

  const now = Date.now();
  const id = randomId('ORD-', 6).toUpperCase();
  const prepMs = conf.prep_minutes * SIM_SECONDS_PER_MINUTE * 1000;
  const travelMs = conf.travel_minutes * SIM_SECONDS_PER_MINUTE * 1000;
  const acceptedMs = Math.min(ACCEPT_WINDOW_MS, prepMs * 0.15);
  const preparingAt = now + acceptedMs;
  const outAt = preparingAt + prepMs;
  const deliveredAt = outAt + travelMs;

  const tx = db.transaction(() => {
    db.prepare(
      `INSERT INTO orders (id,user_id,restaurant_id,restaurant_name,status,subtotal,total,prep_minutes,travel_minutes,eta_minutes,
        address_text,address_lat,address_lng,confirmation_id,placed_at,preparing_at,out_for_delivery_at,delivered_at,updated_at)
       VALUES (@id,@user_id,@restaurant_id,@restaurant_name,'ACCEPTED',@subtotal,@total,@prep_minutes,@travel_minutes,@eta_minutes,
        @address_text,@address_lat,@address_lng,@confirmation_id,@placed_at,@preparing_at,@out_for_delivery_at,@delivered_at,@updated_at)`
    ).run({
      id,
      user_id: userId,
      restaurant_id: restaurantRow.id,
      restaurant_name: restaurantRow.name,
      subtotal: conf.subtotal,
      total: conf.total,
      prep_minutes: conf.prep_minutes,
      travel_minutes: conf.travel_minutes,
      eta_minutes: conf.eta_minutes,
      address_text: conf.address_text,
      address_lat: conf.address_lat,
      address_lng: conf.address_lng,
      confirmation_id: conf.id,
      placed_at: now,
      preparing_at: Math.round(preparingAt),
      out_for_delivery_at: Math.round(outAt),
      delivered_at: Math.round(deliveredAt),
      updated_at: now,
    });
    const insItem = db.prepare(
      'INSERT INTO order_items (order_id,dish_id,name,qty,unit_price,veg_type,allergens) VALUES (?,?,?,?,?,?,?)'
    );
    for (const item of cart.items) insItem.run(id, item.dish_id, item.name, item.qty, item.unit_price, item.veg_type, JSON.stringify(item.allergens));
    const upsertPref = db.prepare(
      `INSERT INTO preferences (user_id,restaurant_id,dish_id,qty,order_count,last_ordered_at) VALUES (?,?,?,?,1,?)
       ON CONFLICT(user_id,dish_id) DO UPDATE SET qty = excluded.qty, order_count = order_count + 1, last_ordered_at = excluded.last_ordered_at`
    );
    for (const item of cart.items) upsertPref.run(userId, restaurantRow.id, item.dish_id, item.qty, now);
    db.prepare('UPDATE confirmations SET used_at = ? WHERE id = ?').run(now, conf.id);
    db.prepare('DELETE FROM cart_items WHERE user_id = ?').run(userId);
    db.prepare('DELETE FROM carts WHERE user_id = ?').run(userId);
  });
  tx();
  return getOrder(userId, id);
}

function refreshOrder(row) {
  if (!row) return row;
  if (row.status === 'CANCELLED' || row.status === 'DELIVERED') return row;
  const now = Date.now();
  let status = row.status;
  if (now >= row.delivered_at) status = 'DELIVERED';
  else if (now >= row.out_for_delivery_at) status = 'OUT_FOR_DELIVERY';
  else if (now >= row.preparing_at) status = 'PREPARING';
  else status = 'ACCEPTED';
  if (status !== row.status) {
    db.prepare('UPDATE orders SET status = ?, updated_at = ? WHERE id = ?').run(status, now, row.id);
    row.status = status;
  }
  return row;
}

export function publicOrder(row) {
  const items = db.prepare('SELECT dish_id,name,qty,unit_price,veg_type,allergens FROM order_items WHERE order_id = ?').all(row.id);
  const now = Date.now();
  const deliverAt = row.status === 'CANCELLED' ? null : row.delivered_at;
  const remainingMs = deliverAt ? Math.max(0, deliverAt - now) : null;
  return {
    id: row.id,
    user_id: row.user_id,
    restaurant: { id: row.restaurant_id, name: row.restaurant_name },
    status: row.status,
    items: items.map((i) => ({
      dish_id: i.dish_id,
      name: i.name,
      qty: i.qty,
      unit_price: i.unit_price,
      line_total: i.unit_price * i.qty,
      veg_type: i.veg_type,
      allergens: JSON.parse(i.allergens || '[]'),
    })),
    subtotal: row.subtotal,
    total: row.total,
    currency: 'INR',
    prep_minutes: row.prep_minutes,
    travel_minutes: row.travel_minutes,
    eta_minutes: row.eta_minutes,
    address: { text: row.address_text, lat: row.address_lat, lng: row.address_lng },
    placed_at: new Date(row.placed_at).toISOString(),
    timeline: {
      ACCEPTED: new Date(row.placed_at).toISOString(),
      PREPARING: row.preparing_at ? new Date(row.preparing_at).toISOString() : null,
      OUT_FOR_DELIVERY: row.out_for_delivery_at ? new Date(row.out_for_delivery_at).toISOString() : null,
      DELIVERED: row.delivered_at ? new Date(row.delivered_at).toISOString() : null,
      CANCELLED: row.cancelled_at ? new Date(row.cancelled_at).toISOString() : null,
    },
    arriving_in_seconds: remainingMs == null ? null : Math.ceil(remainingMs / 1000),
    arriving_in_minutes: remainingMs == null ? null : Math.ceil(remainingMs / 1000 / SIM_SECONDS_PER_MINUTE),
    can_cancel: ['ACCEPTED', 'PREPARING'].includes(row.status),
    status_sequence: ['ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED'],
  };
}

export function getOrder(userId, orderId) {
  const row = refreshOrder(db.prepare('SELECT * FROM orders WHERE id = ? AND user_id = ?').get(String(orderId || ''), userId));
  if (!row) throw new ApiError(404, 'ORDER_NOT_FOUND', `Order ${orderId} was not found.`);
  return publicOrder(row);
}

export function trackOrder(userId, orderId) {
  return getOrder(userId, orderId);
}

export function listOrders(userId, limit = 20) {
  const rows = db
    .prepare('SELECT * FROM orders WHERE user_id = ? ORDER BY placed_at DESC LIMIT ?')
    .all(userId, Math.min(Math.max(Number(limit) || 20, 1), 100))
    .map(refreshOrder);
  return { orders: rows.map(publicOrder), count: rows.length };
}

export function cancelOrder(userId, orderId) {
  const row = refreshOrder(db.prepare('SELECT * FROM orders WHERE id = ? AND user_id = ?').get(String(orderId || ''), userId));
  if (!row) throw new ApiError(404, 'ORDER_NOT_FOUND', `Order ${orderId} was not found.`);
  if (row.status === 'CANCELLED') throw new ApiError(409, 'ALREADY_CANCELLED', 'This order is already cancelled.');
  if (row.status === 'OUT_FOR_DELIVERY' || row.status === 'DELIVERED')
    throw new ApiError(409, 'CANNOT_CANCEL', `Order is ${row.status} and can no longer be cancelled.`);
  const now = Date.now();
  db.prepare('UPDATE orders SET status = ?, cancelled_at = ?, updated_at = ? WHERE id = ?').run('CANCELLED', now, now, row.id);
  return publicOrder(db.prepare('SELECT * FROM orders WHERE id = ?').get(row.id));
}

export function lastOrderForUser(userId) {
  const row = db.prepare('SELECT * FROM orders WHERE user_id = ? ORDER BY placed_at DESC LIMIT 1').get(userId);
  return row ? publicOrder(refreshOrder(row)) : null;
}

export function travelForUser(user, restaurantRow) {
  const addr = userAddress(user);
  return travelMinutes({ lat: restaurantRow.lat, lng: restaurantRow.lng }, addr);
}
