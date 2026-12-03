// ---------------------------------------------------------------------------
// Establishments' places, for "See establishments on a map" (3 Dec 2026).
// No Leaflet here: a page reads its rows' points with this, and fetches the
// map itself only when it is opened (components/EstablishmentsMap).
//
// The same reading as the server's (services/datasetService.js sheetPoints)
// and VERA's register check: a pair typed the wrong way round (longitude in
// the latitude column, common in the old workbooks) is read the right way;
// one outside Region III is kept, and marked.
// ---------------------------------------------------------------------------

export const MAP_REGION = { lat: [14.3, 16.7], lng: [119.5, 122.4] };

const num = (v) => {
  const n = typeof v === "number" ? v : parseFloat(String(v ?? "").replace(/\s+/g, "").replace(/[^0-9.-]/g, ""));
  return Number.isFinite(n) ? n : null;
};
const within = (v, [lo, hi]) => v != null && v >= lo && v <= hi;

/** { lat, lng, outside } from a latitude and a longitude as encoded; null when there is no usable point. */
export function pointOf(latValue, lngValue) {
  const a = num(latValue);
  const b = num(lngValue);
  if (a == null || b == null || (a === 0 && b === 0)) return null;
  if (within(a, MAP_REGION.lat) && within(b, MAP_REGION.lng)) return { lat: a, lng: b, outside: false };
  if (within(b, MAP_REGION.lat) && within(a, MAP_REGION.lng)) return { lat: b, lng: a, outside: false };
  return Math.abs(a) <= 90 && Math.abs(b) <= 180 ? { lat: a, lng: b, outside: true } : null;
}

const plain = (c) => String(c).replace(/_/g, " ").replace(/\s*\(.*?\)\s*/g, " ").replace(/\s+/g, " ").trim();

/** Whether a sheet's headings include a place: latitude and longitude, or a coordinates column. */
export function hasMapColumns(columns = []) {
  const heads = columns.map(plain);
  const lat = heads.some((h) => /^(lat|latitude)$/i.test(h));
  const lng = heads.some((h) => /^(long|longitude|longtitude|lng|lon)$/i.test(h));
  return (lat && lng) || heads.some((h) => /^(coordinates|coordinate|gps|gps coordinates|geo ?location|location|lat ?, ?long)$/i.test(h));
}

/** The register's records (lat, long) as map points, with their name, address and province. */
export function registerPoints(records = []) {
  const out = [];
  for (const r of records) {
    const p = pointOf(r?.lat, r?.long);
    if (!p) continue;
    const province = String(r.province || "").replace(/_/g, " ");
    out.push({
      key: r.sort_key || r._id,
      ...p,
      title: r.title || r.name || r.sort_key || "",
      serial: r.sort_key || "",
      address: [r.street, r.brgy || r.barangay, String(r.city || "").replace(/_/g, " "), province].filter((x) => x && String(x).trim()).join(", ") || r.address || "",
      group: province,
    });
  }
  return out;
}
