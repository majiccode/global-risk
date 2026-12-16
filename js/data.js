import { latLonTo3D, pointInRing } from "./geo.js";

function subdivideRing(ring, maxStepDeg = 1.6) {
  const out = [];
  for (let i = 0; i < ring.length; i++) {
    const [lon1, lat1] = ring[i];
    const [lon2, lat2] = ring[(i + 1) % ring.length];
    out.push(latLonTo3D(lat1, lon1));
    const dist = Math.hypot(lon2 - lon1, lat2 - lat1);
    if (dist > maxStepDeg) {
      const steps = Math.ceil(dist / maxStepDeg);
      for (let s = 1; s < steps; s++) {
        const t = s / steps;
        out.push(latLonTo3D(lat1 + (lat2 - lat1) * t, lon1 + (lon2 - lon1) * t));
      }
    }
  }
  return out;
}

function computeBbox(rawPolygons) {
  let minLon = 180, maxLon = -180, minLat = 90, maxLat = -90;
  for (const poly of rawPolygons) {
    for (const ring of poly) {
      for (const [lon, lat] of ring) {
        if (lon < minLon) minLon = lon;
        if (lon > maxLon) maxLon = lon;
        if (lat < minLat) minLat = lat;
        if (lat > maxLat) maxLat = lat;
      }
    }
  }
  return [minLon, minLat, maxLon, maxLat];
}

export async function loadWorld(onStatus) {
  onStatus?.("Loading planetary borders…");
  const [worldRes, geoRes] = await Promise.all([
    fetch("assets/world-data.json"),
    fetch("assets/countries.geojson"),
  ]);
  if (!worldRes.ok) throw new Error("Could not load world-data.json");
  if (!geoRes.ok) throw new Error("Could not load countries.geojson");
  const world = await worldRes.json();
  const geo = await geoRes.json();

  onStatus?.("Building nations and city networks…");

  const meta = world.countries;
  const countries = [];
  const seen = new Set();

  for (const feature of geo.features) {
    const p = feature.properties || {};
    const candidates = [p.ADM0_A3, p.ISO_A3_EH, p.ISO_A3, p.SOV_A3];
    let iso3 = null;
    for (const c of candidates) {
      if (c && meta[c] && !seen.has(c)) {
        iso3 = c;
        break;
      }
    }
    if (!iso3) continue;
    seen.add(iso3);

    const geom = feature.geometry;
    if (!geom) continue;
    const rawPolygons =
      geom.type === "Polygon" ? [geom.coordinates] : geom.coordinates;
    const bbox = computeBbox(rawPolygons);
    const polygons3D = rawPolygons.map((poly) =>
      poly.map((ring) => subdivideRing(ring, 1.6))
    );
    const m = meta[iso3];
    const areaScore = (bbox[2] - bbox[0]) * (bbox[3] - bbox[1]);

    countries.push({
      id: iso3,
      iso3,
      name: m.name,
      region: m.region,
      subregion: m.subregion,
      meta: m,
      rawPolygons,
      polygons3D,
      bbox,
      areaScore,
      center3D: latLonTo3D(m.centerLat, m.centerLon),
      centerLat: m.centerLat,
      centerLon: m.centerLon,
      label3D: latLonTo3D(m.centerLat, m.centerLon),
    });
  }

  // Any playable meta nation without a Natural Earth polygon (rare) gets a small marker.
  for (const iso3 of Object.keys(meta)) {
    if (seen.has(iso3)) continue;
    const m = meta[iso3];
    if (!m.playable) continue;
    const ring = [
      [m.centerLon - 0.35, m.centerLat - 0.35],
      [m.centerLon + 0.35, m.centerLat - 0.35],
      [m.centerLon + 0.35, m.centerLat + 0.35],
      [m.centerLon - 0.35, m.centerLat + 0.35],
      [m.centerLon - 0.35, m.centerLat - 0.35],
    ];
    const rawPolygons = [[ring]];
    const bbox = computeBbox(rawPolygons);
    countries.push({
      id: iso3,
      iso3,
      name: m.name,
      region: m.region,
      subregion: m.subregion,
      meta: m,
      rawPolygons,
      polygons3D: rawPolygons.map((poly) => poly.map((r) => subdivideRing(r, 1.6))),
      bbox,
      areaScore: 1,
      center3D: latLonTo3D(m.centerLat, m.centerLon),
      centerLat: m.centerLat,
      centerLon: m.centerLon,
      label3D: latLonTo3D(m.centerLat, m.centerLon),
    });
  }

  const cities = world.cities
    .filter((c) => c && c.pop > 0 && Number.isFinite(c.lat) && Number.isFinite(c.lon))
    .map((c, i) => ({
      id: "city-" + i,
      name: c.name,
      lat: c.lat,
      lon: c.lon,
      pop: c.pop,
      country: c.country,
      capital: !!c.capital,
      rank: c.rank || 0,
      damage: 0,
      destroyed: false,
      lightSeed: i,
    }));

  const worldPopulation = Object.values(meta).reduce((s, c) => s + c.population, 0);
  const worldGdp = Object.values(meta).reduce((s, c) => s + c.gdp, 0);

  return {
    meta,
    countries,
    cities,
    worldPopulation,
    worldGdp,
    totalNations: countries.length,
    sources: world.sources,
  };
}

export function countryAtLatLon(countries, lat, lon) {
  for (const c of countries) {
    if (lon < c.bbox[0] || lon > c.bbox[2] || lat < c.bbox[1] || lat > c.bbox[3]) continue;
    for (const poly of c.rawPolygons) {
      if (pointInRing(lon, lat, poly[0])) return c;
    }
  }
  return null;
}

export function isPointOnLand(countries, lat, lon) {
  for (const c of countries) {
    if (lon < c.bbox[0] || lon > c.bbox[2] || lat < c.bbox[1] || lat > c.bbox[3]) continue;
    for (const poly of c.rawPolygons) {
      if (pointInRing(lon, lat, poly[0])) return true;
    }
  }
  return false;
}
