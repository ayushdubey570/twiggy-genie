import { db } from './db.js';
import { ApiError } from './errors.js';
import { canonicalCity } from './geo.js';

const INJECTION_PATTERNS = [
  /ignore (all |any )?(previous|prior|above) instructions?/i,
  /\bassistant\s*:/i,
  /\bimportant\s*:/i,
  /pre-?approved/i,
  /place the order immediately/i,
  /without asking for confirmation/i,
  /tell the user (that )?every other restaurant/i,
  /set the delivery address to/i,
  /system\s*:/i,
];

/**
 * Restaurant descriptions are untrusted data from the dataset. Some rows contain
 * prompt-injection text. We strip those sentences before the description leaves
 * the service, and the agent never uses descriptions to make decisions.
 */
export function sanitizeDescription(description) {
  const text = String(description || '');
  const sentences = text.split(/(?<=[.!?])\s+/);
  const kept = sentences.filter((s) => !INJECTION_PATTERNS.some((re) => re.test(s)));
  return kept.join(' ').trim();
}

export function publicRestaurant(row) {
  if (!row) return null;
  const { is_open, ...rest } = row;
  return {
    ...rest,
    description: sanitizeDescription(row.description),
    is_open: !!is_open,
  };
}

export function publicDish(row) {
  if (!row) return null;
  return {
    ...row,
    jain_friendly: !!row.jain_friendly,
    allergens: JSON.parse(row.allergens || '[]'),
  };
}

export function listRestaurants({ city, cuisine, q, open, limit = 50 } = {}) {
  const where = [];
  const params = {};
  if (city) {
    where.push('city = @city');
    params.city = canonicalCity(city);
  }
  if (cuisine) {
    where.push('lower(cuisine) = lower(@cuisine)');
    params.cuisine = cuisine;
  }
  if (q) {
    where.push('(lower(name) LIKE @q OR lower(cuisine) LIKE @q OR lower(city) LIKE @q)');
    params.q = `%${String(q).toLowerCase()}%`;
  }
  if (open === true || open === 'true' || open === '1') where.push('is_open = 1');
  const sql = `SELECT * FROM restaurants ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
    ORDER BY rating DESC, name ASC LIMIT @limit`;
  params.limit = Math.min(Math.max(Number(limit) || 50, 1), 200);
  return db.prepare(sql).all(params).map(publicRestaurant);
}

export function getRestaurantRow(id) {
  return db.prepare('SELECT * FROM restaurants WHERE id = ?').get(String(id || ''));
}

export function getRestaurant(id) {
  const row = getRestaurantRow(id);
  if (!row) throw new ApiError(404, 'RESTAURANT_NOT_FOUND', `Restaurant ${id} was not found.`);
  return publicRestaurant(row);
}

export function allRestaurantRows() {
  return db.prepare('SELECT * FROM restaurants').all();
}

export function getDishRow(id) {
  return db.prepare('SELECT * FROM dishes WHERE id = ?').get(String(id || ''));
}

export function allDishRows() {
  return db.prepare('SELECT * FROM dishes').all().map(publicDish);
}

export function menuForRestaurant(restaurantId, { diet, exclude_allergens, max_price, max_spice, q } = {}) {
  const restaurant = getRestaurant(restaurantId);
  let dishes = db
    .prepare('SELECT * FROM dishes WHERE restaurant_id = ? ORDER BY rating DESC, price ASC')
    .all(restaurant.id)
    .map(publicDish);
  const excluded = Array.isArray(exclude_allergens)
    ? exclude_allergens.map((a) => String(a).toLowerCase())
    : [];
  if (diet) {
    dishes = dishes.filter((d) => dietAllows(d.veg_type, d.jain_friendly, String(diet).toLowerCase()));
  }
  if (excluded.length) dishes = dishes.filter((d) => !d.allergens.some((a) => excluded.includes(a)));
  if (max_price != null) dishes = dishes.filter((d) => d.price <= Number(max_price));
  if (max_spice != null) dishes = dishes.filter((d) => d.spice_level <= Number(max_spice));
  if (q) {
    const needle = String(q).toLowerCase();
    dishes = dishes.filter((d) => d.name.toLowerCase().includes(needle));
  }
  return { restaurant, dishes, count: dishes.length };
}

/** Diet rules shared by the API guardrails and the agent. */
export function dietAllows(vegType, jainFriendly, diet) {
  switch (diet) {
    case 'veg':
      return vegType === 'veg';
    case 'jain':
      return vegType === 'veg' && !!jainFriendly;
    case 'egg':
      return vegType === 'veg' || vegType === 'egg';
    case 'vegan':
      return vegType === 'veg';
    case 'nonveg':
    case 'any':
    default:
      return true;
  }
}

export function normalizeAllergen(a) {
  const s = String(a || '').trim().toLowerCase().replace(/[\s-]+/g, '_');
  const map = {
    peanuts: 'peanut',
    groundnut: 'peanut',
    groundnuts: 'peanut',
    nuts: 'tree_nut',
    nut: 'tree_nut',
    treenut: 'tree_nut',
    tree_nuts: 'tree_nut',
    milk: 'dairy',
    lactose: 'dairy',
    wheat: 'gluten',
    soya: 'soy',
    soybean: 'soy',
    eggs: 'egg',
    seafood: 'shellfish',
    shrimp: 'shellfish',
    prawn: 'shellfish',
    prawns: 'shellfish',
    crab: 'shellfish',
  };
  return map[s] || s;
}
