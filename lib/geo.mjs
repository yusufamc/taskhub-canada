// Address → coordinates (OpenStreetMap Nominatim, free; postal-code fallback) and distance.
export async function geocode({ venue_address, city, province, postal_code }) {
  const tries = [
    [venue_address, postal_code].filter(Boolean).join(', '),
    postal_code ? `${postal_code}, Canada` : '',
    [city, province, 'Canada'].filter(Boolean).join(', '),
  ].filter(s => s && s.length > 4);
  for (const q of tries) {
    try {
      const r = await fetch(`https://nominatim.openstreetmap.org/search?format=json&limit=1&countrycodes=ca&q=${encodeURIComponent(q)}`, { headers: { 'User-Agent': 'ArtMasterclass-TaskHub/1.0 (ops@artmastersclass.ca)' } });
      const d = await r.json();
      if (d?.[0]) return { lat: Number(d[0].lat), lng: Number(d[0].lon) };
    } catch { /* try next */ }
  }
  return null;
}
export function km(a, b) {
  const R = 6371, rad = x => x * Math.PI / 180;
  const dLat = rad(b.lat - a.lat), dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}
