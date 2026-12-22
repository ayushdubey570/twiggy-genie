import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(fileURLToPath(new URL('../../..', import.meta.url)));
const DB_PATH = process.env.DB_PATH || path.join(ROOT, 'var', 'twiggy.db');
fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });

export const db = new Database(DB_PATH);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

db.exec(`
CREATE TABLE IF NOT EXISTS restaurants (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  city TEXT NOT NULL,
  cuisine TEXT NOT NULL,
  description TEXT NOT NULL,
  lat REAL NOT NULL,
  lng REAL NOT NULL,
  rating REAL NOT NULL,
  open_hours TEXT NOT NULL,
  is_open INTEGER NOT NULL,
  price_band INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS dishes (
  id TEXT PRIMARY KEY,
  restaurant_id TEXT NOT NULL REFERENCES restaurants(id),
  name TEXT NOT NULL,
  veg_type TEXT NOT NULL,
  jain_friendly INTEGER NOT NULL,
  spice_level INTEGER NOT NULL,
  allergens TEXT NOT NULL DEFAULT '[]',
  price INTEGER NOT NULL,
  prep_minutes INTEGER NOT NULL,
  rating REAL NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_dishes_restaurant ON dishes(restaurant_id);

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT UNIQUE,
  password_hash TEXT,
  name TEXT,
  diet TEXT NOT NULL DEFAULT 'any',
  allergens TEXT NOT NULL DEFAULT '[]',
  city TEXT,
  budget INTEGER,
  address_text TEXT NOT NULL DEFAULT '',
  address_lat REAL,
  address_lng REAL,
  is_anonymous INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS tokens (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS carts (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  restaurant_id TEXT NOT NULL REFERENCES restaurants(id),
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS cart_items (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  dish_id TEXT NOT NULL REFERENCES dishes(id),
  qty INTEGER NOT NULL CHECK (qty > 0),
  added_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, dish_id)
);

CREATE TABLE IF NOT EXISTS confirmations (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  cart_hash TEXT NOT NULL,
  restaurant_id TEXT NOT NULL,
  subtotal INTEGER NOT NULL,
  total INTEGER NOT NULL,
  eta_minutes INTEGER NOT NULL,
  prep_minutes INTEGER NOT NULL,
  travel_minutes INTEGER NOT NULL,
  address_text TEXT NOT NULL,
  address_lat REAL NOT NULL,
  address_lng REAL NOT NULL,
  high_value INTEGER NOT NULL DEFAULT 0,
  approved_high_value INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  used_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_confirmations_user ON confirmations(user_id);

CREATE TABLE IF NOT EXISTS orders (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  restaurant_id TEXT NOT NULL,
  restaurant_name TEXT NOT NULL,
  status TEXT NOT NULL,
  subtotal INTEGER NOT NULL,
  total INTEGER NOT NULL,
  prep_minutes INTEGER NOT NULL,
  travel_minutes INTEGER NOT NULL,
  eta_minutes INTEGER NOT NULL,
  address_text TEXT NOT NULL DEFAULT '',
  address_lat REAL NOT NULL,
  address_lng REAL NOT NULL,
  confirmation_id TEXT NOT NULL,
  placed_at INTEGER NOT NULL,
  preparing_at INTEGER,
  out_for_delivery_at INTEGER,
  delivered_at INTEGER,
  cancelled_at INTEGER,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_orders_user ON orders(user_id);

CREATE TABLE IF NOT EXISTS order_items (
  order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  dish_id TEXT NOT NULL,
  name TEXT NOT NULL,
  qty INTEGER NOT NULL,
  unit_price INTEGER NOT NULL,
  veg_type TEXT NOT NULL,
  allergens TEXT NOT NULL DEFAULT '[]',
  PRIMARY KEY (order_id, dish_id)
);

CREATE TABLE IF NOT EXISTS preferences (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  restaurant_id TEXT NOT NULL,
  dish_id TEXT NOT NULL,
  qty INTEGER NOT NULL DEFAULT 1,
  order_count INTEGER NOT NULL DEFAULT 1,
  last_ordered_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, dish_id)
);

CREATE TABLE IF NOT EXISTS conversations (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  conversation_id TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT '{}',
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, conversation_id)
);
`);

export function seedCatalogIfEmpty() {
  const count = db.prepare('SELECT COUNT(*) AS n FROM restaurants').get().n;
  if (count > 0) return;
  const restaurants = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'restaurants.json'), 'utf8'));
  const dishes = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'dishes.json'), 'utf8'));
  const insR = db.prepare(
    `INSERT INTO restaurants (id,name,city,cuisine,description,lat,lng,rating,open_hours,is_open,price_band)
     VALUES (@id,@name,@city,@cuisine,@description,@lat,@lng,@rating,@open_hours,@is_open,@price_band)`
  );
  const insD = db.prepare(
    `INSERT INTO dishes (id,restaurant_id,name,veg_type,jain_friendly,spice_level,allergens,price,prep_minutes,rating)
     VALUES (@id,@restaurant_id,@name,@veg_type,@jain_friendly,@spice_level,@allergens,@price,@prep_minutes,@rating)`
  );
  const tx = db.transaction(() => {
    for (const r of restaurants) insR.run({ ...r, is_open: r.is_open ? 1 : 0 });
    for (const d of dishes)
      insD.run({
        ...d,
        jain_friendly: d.jain_friendly ? 1 : 0,
        allergens: JSON.stringify(d.allergens || []),
      });
  });
  tx();
  console.log(`[db] seeded ${restaurants.length} restaurants and ${dishes.length} dishes`);
}

export function randomId(prefix, bytes = 8) {
  return prefix + crypto.randomUUID().replace(/-/g, '').slice(0, bytes * 2);
}
