export const CITY_CENTERS = {
  bengaluru: { name: 'Bengaluru', lat: 12.9716, lng: 77.5946 },
  mumbai: { name: 'Mumbai', lat: 19.076, lng: 72.8777 },
  delhi: { name: 'Delhi', lat: 28.6139, lng: 77.209 },
  hyderabad: { name: 'Hyderabad', lat: 17.385, lng: 78.4867 },
  chennai: { name: 'Chennai', lat: 13.0827, lng: 80.2707 },
  pune: { name: 'Pune', lat: 18.5204, lng: 73.8567 },
};

export const CITY_NAMES = Object.values(CITY_CENTERS).map((c) => c.name);

export function canonicalCity(city) {
  if (!city) return null;
  const hit = CITY_CENTERS[String(city).trim().toLowerCase()];
  if (hit) return hit.name;
  const match = CITY_NAMES.find((c) => c.toLowerCase() === String(city).trim().toLowerCase());
  return match || String(city).trim();
}

export function cityCenter(city) {
  const hit = CITY_CENTERS[String(city || '').trim().toLowerCase()];
  return hit ? { lat: hit.lat, lng: hit.lng } : null;
}

/** Great-circle distance in km. */
export function haversineKm(a, b) {
  const R = 6371;
  const toRad = (x) => (x * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const s =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(s)));
}

/** Travel time in whole minutes: 20 km/h average city speed, minimum 4 minutes. */
export function travelMinutes(from, to) {
  const km = haversineKm(from, to);
  const minutes = (km / 20) * 60;
  return Math.max(4, Math.round(minutes));
}

/** Delivery ETA = prep_minutes + travel time from the restaurant to the user's address. */
export function etaMinutes(prep, from, to) {
  const travel = travelMinutes(from, to);
  return { prep_minutes: prep, travel_minutes: travel, eta_minutes: prep + travel };
}
