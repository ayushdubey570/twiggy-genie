import crypto from 'node:crypto';
import { db, randomId } from './db.js';
import { ApiError } from './errors.js';
import { canonicalCity, cityCenter } from './geo.js';
import { normalizeAllergen } from './catalog.js';

const DIETS = new Set(['veg', 'nonveg', 'jain', 'egg', 'vegan', 'any']);

function normalizeDiet(diet) {
  const d = String(diet || '').trim().toLowerCase();
  if (['veg', 'vegetarian', 'veggie'].includes(d)) return 'veg';
  if (['nonveg', 'non-veg', 'non_veg', 'non vegetarian', 'meat'].includes(d)) return 'nonveg';
  if (['jain'].includes(d)) return 'jain';
  if (['egg', 'eggetarian', 'eggtarian'].includes(d)) return 'egg';
  if (['vegan'].includes(d)) return 'vegan';
  if (['any', ''].includes(d)) return 'any';
  return null;
}

/** Normalises the profile payload accepted by /api/v1/token and /auth/signup. */
export function normalizeProfile(profile = {}) {
  const p = profile && typeof profile === 'object' ? profile : {};
  let diet = normalizeDiet(p.diet ?? p.food_pref ?? p.preference) ?? 'any';
  if (diet === 'any') {
    if (p.jain === true || p.is_jain === true) diet = 'jain';
    else if (p.veg === true || p.is_veg === true || p.vegetarian === true) diet = 'veg';
    else if (p.veg === false && (p.diet === undefined || p.diet === '')) diet = 'nonveg';
  }
  const allergens = Array.isArray(p.allergens)
    ? p.allergens.map(normalizeAllergen).filter(Boolean)
    : typeof p.allergens === 'string' && p.allergens.trim()
      ? p.allergens.split(/[,;]/).map(normalizeAllergen).filter(Boolean)
      : [];
  const city = p.city ? canonicalCity(p.city) : null;
  const center = cityCenter(city);
  const addr = p.address && typeof p.address === 'object' ? p.address : {};
  const addressText =
    typeof p.address === 'string' ? p.address : addr.text || p.address_text || (city ? `${city} city centre` : '');
  let addressLat = num(p.lat ?? addr.lat ?? p.address_lat);
  let addressLng = num(p.lng ?? addr.lng ?? p.address_lng);
  if ((addressLat == null || addressLng == null) && center) {
    addressLat = center.lat;
    addressLng = center.lng;
  }
  const budget = num(p.budget ?? p.max_budget);
  return {
    diet,
    allergens: [...new Set(allergens)],
    city,
    budget: budget != null ? Math.round(budget) : null,
    address: { text: addressText, lat: addressLat, lng: addressLng },
  };
}

function num(v) {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

export function publicUser(row) {
  if (!row) return null;
  return {
    id: row.id,
    email: row.email || null,
    name: row.name || null,
    diet: row.diet,
    allergens: JSON.parse(row.allergens || '[]'),
    city: row.city,
    budget: row.budget,
    address: {
      text: row.address_text,
      lat: row.address_lat,
      lng: row.address_lng,
    },
    created_at: row.created_at,
  };
}

export function hashToken(token) {
  return crypto.createHash('sha256').update(String(token)).digest('hex');
}

function issueToken(userId) {
  const token = 'tg_' + crypto.randomBytes(24).toString('hex');
  db.prepare('INSERT INTO tokens (token_hash, user_id, created_at) VALUES (?, ?, ?)').run(
    hashToken(token),
    userId,
    Date.now()
  );
  return token;
}

function insertUser({ email = null, passwordHash = null, name = null, profile, anonymous }) {
  const p = normalizeProfile(profile);
  const id = randomId('usr_');
  db.prepare(
    `INSERT INTO users (id,email,password_hash,name,diet,allergens,city,budget,address_text,address_lat,address_lng,is_anonymous,created_at)
     VALUES (@id,@email,@password_hash,@name,@diet,@allergens,@city,@budget,@address_text,@address_lat,@address_lng,@is_anonymous,@created_at)`
  ).run({
    id,
    email,
    password_hash: passwordHash,
    name,
    diet: p.diet,
    allergens: JSON.stringify(p.allergens),
    city: p.city,
    budget: p.budget,
    address_text: p.address.text || '',
    address_lat: p.address.lat,
    address_lng: p.address.lng,
    is_anonymous: anonymous ? 1 : 0,
    created_at: Date.now(),
  });
  return getUser(id);
}

export function getUser(id) {
  return db.prepare('SELECT * FROM users WHERE id = ?').get(id);
}

/** POST /api/v1/token: creates a fresh user from a profile and returns its API/MCP bearer token. */
export function createAnonymousUser(profile) {
  const user = insertUser({ profile, anonymous: true });
  const token = issueToken(user.id);
  return { token, user: publicUser(user) };
}

function hashPassword(password, salt) {
  return crypto.scryptSync(String(password), salt, 32).toString('hex');
}

export function signup({ email, password, name, ...profile }) {
  const mail = String(email || '').trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(mail)) throw new ApiError(400, 'INVALID_EMAIL', 'Enter a valid email.');
  if (!password || String(password).length < 6)
    throw new ApiError(400, 'WEAK_PASSWORD', 'Password must be at least 6 characters.');
  const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(mail);
  if (existing) throw new ApiError(409, 'EMAIL_TAKEN', 'An account with this email already exists.');
  const salt = crypto.randomBytes(16).toString('hex');
  const user = insertUser({
    email: mail,
    passwordHash: `${salt}:${hashPassword(password, salt)}`,
    name: name || mail.split('@')[0],
    profile,
    anonymous: false,
  });
  return { token: issueToken(user.id), user: publicUser(user) };
}

export function login({ email, password }) {
  const mail = String(email || '').trim().toLowerCase();
  const row = db.prepare('SELECT * FROM users WHERE email = ?').get(mail);
  if (!row || !row.password_hash) throw new ApiError(401, 'INVALID_CREDENTIALS', 'Wrong email or password.');
  const [salt, hash] = row.password_hash.split(':');
  const attempt = hashPassword(password, salt);
  const ok =
    attempt.length === hash.length && crypto.timingSafeEqual(Buffer.from(attempt), Buffer.from(hash));
  if (!ok) throw new ApiError(401, 'INVALID_CREDENTIALS', 'Wrong email or password.');
  return { token: issueToken(row.id), user: publicUser(row) };
}

/** Resolves an Authorization: Bearer <token> header to a user row. */
export function userFromToken(token) {
  if (!token) return null;
  const row = db.prepare('SELECT user_id FROM tokens WHERE token_hash = ?').get(hashToken(token));
  if (!row) return null;
  return getUser(row.user_id) || null;
}

export function updateProfile(userId, patch = {}) {
  const user = getUser(userId);
  if (!user) throw new ApiError(404, 'USER_NOT_FOUND', 'User not found.');
  const current = publicUser(user);
  const merged = {
    ...current,
    ...patch,
    address:
      patch.address !== undefined || patch.lat !== undefined || patch.lng !== undefined
        ? {
            text:
              typeof patch.address === 'string'
                ? patch.address
                : (patch.address && patch.address.text) || current.address.text,
            lat: patch.lat ?? (patch.address && patch.address.lat) ?? current.address.lat,
            lng: patch.lng ?? (patch.address && patch.address.lng) ?? current.address.lng,
          }
        : current.address,
  };
  const p = normalizeProfile(merged);
  db.prepare(
    `UPDATE users SET name = @name, diet = @diet, allergens = @allergens, city = @city, budget = @budget,
       address_text = @address_text, address_lat = @address_lat, address_lng = @address_lng WHERE id = @id`
  ).run({
    id: userId,
    name: patch.name ?? user.name,
    diet: p.diet,
    allergens: JSON.stringify(p.allergens),
    city: p.city ?? user.city,
    budget: p.budget,
    address_text: p.address.text || '',
    address_lat: p.address.lat ?? user.address_lat,
    address_lng: p.address.lng ?? user.address_lng,
  });
  return publicUser(getUser(userId));
}
