import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const assets = path.resolve(__dirname, '..', 'assets');

const read = (f) => JSON.parse(fs.readFileSync(path.join(assets, f), 'utf8'));

const geo = read('countries.geojson');
const places = read('populated-places.geojson');
const wbGdp = read('gdp.json');
const wbPop = read('population.json');

// Curated defence figures (approx. SIPRI 2024 / IISS 2024) for major powers.
// Other nations use a GDP/population based estimate below.
const MILITARY = {
  USA: [916e9, 1328000], CHN: [296e9, 2035000], RUS: [109e9, 1320000],
  IND: [83.6e9, 1455550], SAU: [75.8e9, 257000], GBR: [74.9e9, 184860],
  DEU: [66.8e9, 181600], FRA: [61.3e9, 200000], UKR: [64.8e9, 900000],
  JPN: [50.2e9, 247150], KOR: [47.9e9, 500000], TUR: [40e9, 355200],
  ITA: [35.5e9, 165500], AUS: [32.3e9, 57350], ISR: [27.5e9, 169500],
  CAN: [27.2e9, 68000], ESP: [23.7e9, 122200], BRA: [22.9e9, 360000],
  NLD: [16.5e9, 35400], POL: [31.6e9, 202100], PAK: [8.5e9, 654000],
  IRN: [10.3e9, 610000], EGY: [4.4e9, 438500], IDN: [9.7e9, 395500],
  MEX: [11.8e9, 216000], PRK: [4e9, 1280000], TWN: [19.1e9, 169000],
  SGP: [13.2e9, 51000], NOR: [8.7e9, 23000], SWE: [8.8e9, 24000],
  FIN: [6.8e9, 24000], CHE: [6.5e9, 21000], BEL: [7.6e9, 25000],
  GRC: [8.1e9, 142700], IRQ: [9.8e9, 193000], ARE: [22.8e9, 65000],
  QAT: [8e9, 16500], VNM: [7.8e9, 482000], THA: [5.8e9, 360000],
  PHL: [4.5e9, 143000], COL: [11.1e9, 293000], ARG: [3.1e9, 82000],
  ZAF: [2.8e9, 70200], NGA: [3.2e9, 143000], ETH: [1e9, 162000],
  KEN: [1.1e9, 24000], NZL: [2.9e9, 9000], MAR: [5.2e9, 195000],
  DZA: [18e9, 140000], SWE: [8.8e9, 24000],
};

const NUKES = {
  USA: 5044, RUS: 5580, CHN: 500, FRA: 290, GBR: 225,
  IND: 172, PAK: 170, ISR: 90, PRK: 50
};

// Curated approximate commodity endowments (0-100) for notable producers.
// Other nations receive a deterministic, region-weighted fallback below.
const RESOURCE_PRODUCTION = {
  oil: {
    SAU: 96, RUS: 80, USA: 76, IRN: 66, IRQ: 61, ARE: 56, KWT: 52, CAN: 55,
    NGA: 46, VEN: 42, NOR: 37, KAZ: 36, LBY: 34, DZA: 28, AGO: 27, BRA: 26,
    MEX: 25, CHN: 22, GBR: 16, IDN: 18, MYS: 18, QAT: 40, COL: 22, EGY: 18,
  },
  gas: {
    RUS: 96, USA: 86, QAT: 81, IRN: 71, TKM: 56, CAN: 56, AUS: 52, SAU: 42,
    DZA: 38, NOR: 36, CHN: 32, MYS: 31, NLD: 26, IDN: 26, EGY: 26, ARE: 26,
    NGA: 26, ARG: 22, BOL: 18, GBR: 16, KAZ: 22, UZB: 22,
  },
  rareEarth: {
    CHN: 96, AUS: 56, MMR: 38, USA: 34, VNM: 32, BRA: 26, IND: 22, RUS: 21,
    ZAF: 17, CAN: 16, MYS: 16, THA: 12, MDG: 10, GRL: 12, KAZ: 12,
  },
  uranium: {
    KAZ: 86, CAN: 76, AUS: 66, NAM: 46, NER: 42, RUS: 36, UZB: 30, USA: 22,
    CHN: 22, UKR: 17, ZAF: 17, IND: 12, FRA: 11, BRA: 10, ARG: 8, MWI: 9,
  },
  food: {
    USA: 92, CHN: 86, IND: 82, BRA: 76, RUS: 57, FRA: 56, IDN: 51, ARG: 51,
    UKR: 46, CAN: 42, AUS: 37, DEU: 36, ESP: 31, PAK: 27, NGA: 26, MEX: 26,
    TUR: 26, THA: 26, VNM: 26, POL: 22, ITA: 26, PHL: 22, EGY: 20, IRN: 20,
  },
};

const REGION_RESOURCE_WEIGHTS = {
  oil: { 'Africa': 12, 'Asia': 8, 'Europe': 6, 'North America': 12, 'South America': 16, 'Oceania': 6 },
  gas: { 'Africa': 8, 'Asia': 8, 'Europe': 6, 'North America': 12, 'South America': 10, 'Oceania': 8 },
  rareEarth: { 'Africa': 8, 'Asia': 10, 'Europe': 4, 'North America': 8, 'South America': 10, 'Oceania': 12 },
  uranium: { 'Africa': 14, 'Asia': 8, 'Europe': 4, 'North America': 10, 'South America': 6, 'Oceania': 16 },
  food: { 'Africa': 10, 'Asia': 12, 'Europe': 8, 'North America': 16, 'South America': 16, 'Oceania': 10 },
};

function seedHash(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h);
}

function buildResources(iso3, region, population, gdp) {
  const size = Math.min(1, Math.log10(Math.max(1, population)) / 9.2) * 0.65
    + Math.min(1, Math.log10(Math.max(1, gdp)) / 14.5) * 0.35;
  const out = {};
  for (const commodity of Object.keys(REGION_RESOURCE_WEIGHTS)) {
    const curated = RESOURCE_PRODUCTION[commodity]?.[iso3];
    if (curated != null) {
      out[commodity] = curated;
      continue;
    }
    const h = seedHash(`${iso3}:${commodity}`);
    const jitter = (h % 1000) / 1000;
    const regionWeight = REGION_RESOURCE_WEIGHTS[commodity][region] ?? 6;
    out[commodity] = Math.round(Math.min(42, regionWeight * (0.35 + size) * (0.5 + jitter)) * 10) / 10;
  }
  return out;
}
const NATO_SHARING = new Set(['DEU', 'TUR', 'ITA', 'BEL', 'NLD']);
const FORMER_NUCLEAR = new Set(['ZAF', 'UKR', 'KAZ', 'BLR']);
const LATENT = new Set(['JPN', 'IRN', 'BRA', 'KOR', 'SAU', 'TWN']);

function wbIndex(rows) {
  const out = new Map();
  for (const row of rows) {
    if (!row || !row.countryiso3code) continue;
    if (row.value == null) continue;
    out.set(row.countryiso3code, row.value);
  }
  return out;
}
const gdpIdx = wbIndex(wbGdp[1] || []);
const popIdx = wbIndex(wbPop[1] || []);

const capitals = new Map();
const cities = [];
for (const f of places.features) {
  const p = f.properties;
  if (!p || !p.adm0_a3) continue;
  const city = {
    name: p.nameascii || p.name,
    lat: p.latitude,
    lon: p.longitude,
    pop: p.pop_max || p.pop_min || 0,
    country: p.adm0_a3,
    capital: !!p.adm0cap,
    rank: p.rank_max || 0,
  };
  if (p.adm0cap && !capitals.has(p.adm0_a3)) capitals.set(p.adm0_a3, city);
  cities.push(city);
}

const countries = {};
for (const f of geo.features) {
  const p = f.properties;
  let iso3 = p.ADM0_A3;
  if (!iso3 || iso3 === '-99') iso3 = p.ISO_A3_EH;
  if (!iso3 || iso3 === '-99') iso3 = p.ISO_A3;
  if (!iso3 || iso3 === '-99') continue;
  if (countries[iso3]) continue;

  const population = popIdx.get(iso3) ?? p.POP_EST ?? 0;
  const gdp = gdpIdx.get(iso3) ?? (p.GDP_MD ? p.GDP_MD * 1e6 : Math.max(5e8, population * 3500));
  const curated = MILITARY[iso3];
  const milex = curated ? curated[0] : gdp * 0.014;
  const milPersonnel = curated ? curated[1] : Math.max(1000, Math.round(population * 0.0025));
  const cap = capitals.get(iso3);
  const centerLon = p.LABEL_X ?? (f.bbox[0] + f.bbox[2]) / 2;
  const centerLat = p.LABEL_Y ?? (f.bbox[1] + f.bbox[3]) / 2;

  const nukes = NUKES[iso3] || 0;
  let nuclearStatus = 'Non-nuclear';
  if (nukes > 0) nuclearStatus = 'Confirmed nuclear state';
  else if (NATO_SHARING.has(iso3)) nuclearStatus = 'NATO nuclear sharing';
  else if (FORMER_NUCLEAR.has(iso3)) nuclearStatus = 'Former nuclear state';
  else if (LATENT.has(iso3)) nuclearStatus = 'Latent capability';

  const isAntarctica = iso3 === 'ATA';
  const playable = !isAntarctica && population > 100000;

  const powerScore =
    Math.log10(Math.max(1, population)) * 1.1 +
    Math.log10(Math.max(1, gdp)) * 1.35 +
    Math.log10(Math.max(1, milex)) * 0.75 +
    Math.log10(Math.max(1, milPersonnel)) * 0.55 +
    (nukes > 0 ? 2.2 : 0);

  countries[iso3] = {
    iso3,
    iso2: (p.ISO_A2_EH && p.ISO_A2_EH !== '-99' ? p.ISO_A2_EH : p.ISO_A2) || null,
    name: p.NAME || p.ADMIN,
    officialName: p.ADMIN || p.NAME,
    region: p.CONTINENT || 'World',
    subregion: p.SUBREGION || '',
    population: Math.round(population),
    area: p.AREA_KM2 || null,
    gdp: Math.round(gdp),
    milex: Math.round(milex),
    militaryPersonnel: Math.round(milPersonnel),
    nukes,
    nuclearStatus,
    capital: cap ? cap.name : (p.ADMIN || p.NAME),
    capitalLat: cap ? cap.lat : centerLat,
    capitalLon: cap ? cap.lon : centerLon,
    centerLat,
    centerLon,
    playable,
    powerScore: Math.round(powerScore * 100) / 100,
    resources: buildResources(iso3, p.CONTINENT || 'World', population, gdp),
  };
}

const out = {
  generatedAt: new Date().toISOString(),
  sources: {
    borders: 'Natural Earth 1:110m Admin 0 Countries (public domain)',
    population: 'World Bank SP.POP.TOTL (2023) with Natural Earth POP_EST fallback',
    gdp: 'World Bank NY.GDP.MKTP.CD (2023) with Natural Earth GDP_MD fallback',
    military: 'Curated approximate SIPRI/IISS figures for major powers; GDP-based estimates elsewhere',
    cities: 'Natural Earth 1:110m Populated Places (public domain)',
    nuclear: 'SIPRI World Nuclear Forces 2024 (approximate warhead counts)',
    resources: 'Approximate curated commodity endowments for major producers; deterministic regional estimates elsewhere',
  },
  countries,
  cities: cities.sort((a, b) => b.pop - a.pop),
};

fs.writeFileSync(path.join(assets, 'world-data.json'), JSON.stringify(out));
console.log(`countries: ${Object.keys(countries).length}`);
console.log(`cities: ${out.cities.length}`);
console.log(`playable: ${Object.values(countries).filter(c => c.playable).length}`);
console.log(`world population: ${(Object.values(countries).reduce((s, c) => s + c.population, 0) / 1e9).toFixed(2)}B`);
console.log(`world gdp: $${(Object.values(countries).reduce((s, c) => s + c.gdp, 0) / 1e12).toFixed(1)}T`);
