import {
  DEG,
  angularDistance,
  clamp,
  easeInOutCubic,
  flagEmoji,
  hashStr,
  latLonTo3D,
  lerp,
  pointInRing,
  projectPoint,
  screenToLatLon,
  slerp,
} from "./geo.js";
import { countryAtLatLon, isPointOnLand } from "./data.js";

const PLAYER_COLOR = "#1f8fc9";
const PLAYER_COLOR_LIGHT = "#4fc8f5";
const PALETTE = [
  "#6d2f35", "#2d4f78", "#2f6143", "#6d5426", "#3a3f72", "#6b2d4c",
  "#245c58", "#5b3a28", "#37557a", "#67413b", "#3c5c2f", "#52386d",
  "#2e5e6b", "#6e4a22", "#44506e", "#3f6b52", "#5f2f2f", "#2f4a63",
];
const CITY_LIGHT_COLORS = [
  [255, 244, 214],
  [255, 222, 150],
  [255, 190, 110],
];
const CITY_LIGHT_ALPHAS = [0.28, 0.5, 0.85];
const CITY_LIGHT_STYLES = [];
for (const c of CITY_LIGHT_COLORS) {
  for (const a of CITY_LIGHT_ALPHAS) {
    CITY_LIGHT_STYLES.push({ fill: `rgb(${c[0]},${c[1]},${c[2]})`, alpha: a });
  }
}

function parseColor(color) {
  if (!color) return [120, 130, 150];
  if (color.startsWith("#")) {
    const hex = color.length === 4
      ? color.slice(1).split("").map((ch) => ch + ch).join("")
      : color.slice(1);
    const num = parseInt(hex, 16);
    return [(num >> 16) & 255, (num >> 8) & 255, num & 255];
  }
  const m = color.match(/rgba?\(([^)]+)\)/);
  if (m) {
    const parts = m[1].split(",").map((v) => parseFloat(v));
    return [parts[0] || 0, parts[1] || 0, parts[2] || 0];
  }
  return [120, 130, 150];
}

function mixColor(a, b, t) {
  const ca = parseColor(a);
  const cb = parseColor(b);
  const k = clamp(t, 0, 1);
  return `rgb(${Math.round(ca[0] + (cb[0] - ca[0]) * k)},${Math.round(ca[1] + (cb[1] - ca[1]) * k)},${Math.round(ca[2] + (cb[2] - ca[2]) * k)})`;
}

function lighten(hex, amt) {
  const [r0, g0, b0] = parseColor(hex);
  const r = Math.min(255, r0 + amt);
  const g = Math.min(255, g0 + amt);
  const b = Math.min(255, b0 + amt);
  return `rgb(${r},${g},${b})`;
}

function makeScarTexture(type) {
  const size = 160;
  const c = document.createElement("canvas");
  c.width = size;
  c.height = size;
  const g = c.getContext("2d");
  const cx = size / 2;
  const grad = g.createRadialGradient(cx, cx, 1, cx, cx, cx - 2);
  if (type === "nuke") {
    grad.addColorStop(0, "rgba(8, 4, 3, 0.98)");
    grad.addColorStop(0.28, "rgba(35, 12, 8, 0.92)");
    grad.addColorStop(0.52, "rgba(92, 28, 12, 0.72)");
    grad.addColorStop(0.68, "rgba(220, 84, 24, 0.38)");
    grad.addColorStop(0.8, "rgba(130, 160, 40, 0.18)");
    grad.addColorStop(1, "rgba(40, 60, 10, 0)");
  } else if (type === "bio") {
    grad.addColorStop(0, "rgba(8, 20, 6, 0.94)");
    grad.addColorStop(0.32, "rgba(28, 62, 18, 0.84)");
    grad.addColorStop(0.58, "rgba(70, 130, 40, 0.52)");
    grad.addColorStop(0.78, "rgba(150, 220, 80, 0.18)");
    grad.addColorStop(1, "rgba(60, 100, 40, 0)");
  } else if (type === "emp") {
    grad.addColorStop(0, "rgba(8, 14, 28, 0.9)");
    grad.addColorStop(0.35, "rgba(30, 60, 110, 0.72)");
    grad.addColorStop(0.65, "rgba(90, 160, 255, 0.3)");
    grad.addColorStop(1, "rgba(40, 80, 160, 0)");
  } else {
    grad.addColorStop(0, "rgba(4, 4, 6, 0.95)");
    grad.addColorStop(0.35, "rgba(22, 16, 12, 0.82)");
    grad.addColorStop(0.58, "rgba(70, 38, 18, 0.5)");
    grad.addColorStop(0.75, "rgba(150, 76, 24, 0.16)");
    grad.addColorStop(1, "rgba(80, 40, 10, 0)");
  }
  g.fillStyle = grad;
  g.beginPath();
  g.arc(cx, cx, cx - 1, 0, Math.PI * 2);
  g.fill();

  g.strokeStyle = type === "nuke" ? "rgba(255, 120, 50, 0.35)" : type === "bio" ? "rgba(140, 240, 100, 0.3)" : type === "emp" ? "rgba(140, 190, 255, 0.28)" : "rgba(220, 130, 60, 0.22)";
  g.lineWidth = type === "nuke" ? 3 : 2;
  g.beginPath();
  g.arc(cx, cx, cx * 0.58, 0, Math.PI * 2);
  g.stroke();
  return c;
}

function makeFlashTexture(kind) {
  const size = 192;
  const c = document.createElement("canvas");
  c.width = size;
  c.height = size;
  const g = c.getContext("2d");
  const cx = size / 2;
  const grad = g.createRadialGradient(cx, cx, 0, cx, cx, cx);
  if (kind === "nuke") {
    grad.addColorStop(0, "rgba(255, 255, 245, 1)");
    grad.addColorStop(0.18, "rgba(255, 244, 190, 0.98)");
    grad.addColorStop(0.42, "rgba(255, 170, 60, 0.75)");
    grad.addColorStop(0.68, "rgba(255, 70, 30, 0.32)");
    grad.addColorStop(1, "rgba(255, 30, 0, 0)");
  } else if (kind === "bio") {
    grad.addColorStop(0, "rgba(240, 255, 220, 1)");
    grad.addColorStop(0.2, "rgba(170, 255, 110, 0.95)");
    grad.addColorStop(0.46, "rgba(80, 200, 50, 0.7)");
    grad.addColorStop(0.72, "rgba(40, 140, 30, 0.3)");
    grad.addColorStop(1, "rgba(20, 80, 20, 0)");
  } else if (kind === "emp") {
    grad.addColorStop(0, "rgba(240, 250, 255, 1)");
    grad.addColorStop(0.2, "rgba(150, 210, 255, 0.95)");
    grad.addColorStop(0.46, "rgba(70, 140, 255, 0.65)");
    grad.addColorStop(0.72, "rgba(40, 80, 200, 0.25)");
    grad.addColorStop(1, "rgba(20, 40, 120, 0)");
  } else {
    grad.addColorStop(0, "rgba(255, 250, 220, 1)");
    grad.addColorStop(0.25, "rgba(255, 190, 90, 0.9)");
    grad.addColorStop(0.55, "rgba(255, 100, 30, 0.45)");
    grad.addColorStop(1, "rgba(255, 60, 0, 0)");
  }
  g.fillStyle = grad;
  g.beginPath();
  g.arc(cx, cx, cx, 0, Math.PI * 2);
  g.fill();
  return c;
}

export class GlobeRenderer {
  constructor(canvas, world) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d");
    this.world = world;
    this.countries = world.countries;
    this.countryByIso = new Map(world.countries.map((c) => [c.iso3, c]));
    this.cities = world.cities;

    for (const c of this.countries) {
      if (!c.owner) c.owner = c.iso3;
      if (c.integrity == null) c.integrity = 100;
    }

    this.cam = { rotLon: -18 * DEG, rotLat: 24 * DEG, zoom: 1.0 };
    this.camTarget = { rotLon: this.cam.rotLon, rotLat: this.cam.rotLat, zoom: 1.0 };
    this.autoRotate = true;
    this.playerIso = null;
    this.target = null;
    this.preview = null;
    this.hovered = null;
    this.selectedIso = null;

    this.time = 0;
    this.flashAmount = 0;
    this.flashColor = [255, 255, 255];
    this.shake = 0;

    this.scars = [];
    this.explosions = [];
    this.scarTextures = {
      conventional: makeScarTexture("conventional"),
      nuke: makeScarTexture("nuke"),
      bio: makeScarTexture("bio"),
      emp: makeScarTexture("emp"),
    };
    this.flashTextures = {
      conventional: makeFlashTexture("conventional"),
      nuke: makeFlashTexture("nuke"),
      bio: makeFlashTexture("bio"),
      emp: makeFlashTexture("emp"),
    };

    this.stars = Array.from({ length: 520 }, () => ({
      x: Math.random(),
      y: Math.random(),
      r: Math.random() * 1.25 + 0.25,
      a: Math.random() * 0.65 + 0.15,
      tw: Math.random() * Math.PI * 2,
    }));

    this.cityClusters = this.buildCityClusters();
    this.ambientLights = this.buildAmbientLights();
    this.ownerColorCache = new Map();

    this.isDragging = false;
    this.dragMoved = false;
    this.lastX = 0;
    this.lastY = 0;
    this.lastHoverCheck = 0;
    this.onPick = null;
    this.onHover = null;
    this.onZoneSelect = null;

    this.dragStartX = 0;
    this.dragStartY = 0;
    this.dragMod = false;
    this.dragStartLatLon = null;
    this.previewZone = null;

    this.resize();
    this.bindEvents();
  }

  resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.dpr = dpr;
    this.W = window.innerWidth;
    this.H = window.innerHeight;
    this.canvas.width = Math.round(this.W * dpr);
    this.canvas.height = Math.round(this.H * dpr);
    this.canvas.style.width = this.W + "px";
    this.canvas.style.height = this.H + "px";
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  bindEvents() {
    window.addEventListener("resize", () => this.resize());

    this.canvas.addEventListener("pointerdown", (e) => {
      this.isDragging = true;
      this.dragMoved = false;
      this.dragMod = e.ctrlKey || e.metaKey;
      this.lastX = e.clientX;
      this.lastY = e.clientY;
      this.dragStartX = e.clientX;
      this.dragStartY = e.clientY;
      if (this.dragMod) {
        const R = this.getR();
        const { cx, cy } = this.getCenter();
        this.dragStartLatLon = screenToLatLon(e.clientX, e.clientY, this.cam, R, cx, cy);
      }
      try { this.canvas.setPointerCapture(e.pointerId); } catch (e) {}
    });

    this.canvas.addEventListener("pointermove", (e) => {
      if (this.isDragging) {
        const dx = e.clientX - this.lastX;
        const dy = e.clientY - this.lastY;
        if (Math.hypot(dx, dy) > 3) this.dragMoved = true;
        if (!this.dragMod) {
          const speed = 0.0044 / Math.sqrt(this.cam.zoom);
          this.cam.rotLon -= dx * speed;
          this.cam.rotLat = clamp(this.cam.rotLat + dy * speed, -1.45, 1.45);
          this.camTarget.rotLon = this.cam.rotLon;
          this.camTarget.rotLat = this.cam.rotLat;
          this.autoRotate = false;
        } else {
          // Track preview zone during drag
          const R = this.getR();
          const { cx, cy } = this.getCenter();
          const p2 = screenToLatLon(e.clientX, e.clientY, this.cam, R, cx, cy);
          if (this.dragStartLatLon && p2) {
            const v1 = latLonTo3D(this.dragStartLatLon.lat, this.dragStartLatLon.lon);
            const v2 = latLonTo3D(p2.lat, p2.lon);
            const radiusDeg = Math.max(0.15, ((angularDistance(v1, v2) * 180) / Math.PI) * 2);
            this.previewZone = {
              centerLat: this.dragStartLatLon.lat,
              centerLon: this.dragStartLatLon.lon,
              radiusDeg,
              preview: true,
            };
          }
        }
        this.lastX = e.clientX;
        this.lastY = e.clientY;
      }
    });

    this.canvas.addEventListener("pointerup", (e) => {
      if (this.isDragging && !this.dragMoved) {
        this.handleClick(e.clientX, e.clientY);
      } else if (this.isDragging && this.dragMoved && this.dragMod) {
        const dist = Math.hypot(e.clientX - this.dragStartX, e.clientY - this.dragStartY);
        if (dist > 40 && this.onZoneSelect && this.dragStartLatLon) {
          const R = this.getR();
          const { cx, cy } = this.getCenter();
          const p1 = this.dragStartLatLon;
          const p2 = screenToLatLon(e.clientX, e.clientY, this.cam, R, cx, cy);
          if (p2) {
            const v1 = latLonTo3D(p1.lat, p1.lon);
            const v2 = latLonTo3D(p2.lat, p2.lon);
            const radiusDeg = Math.max(0.15, ((angularDistance(v1, v2) * 180) / Math.PI) * 2);
            this.onZoneSelect(p1.lat, p1.lon, radiusDeg);
          }
        }
      }
      this.isDragging = false;
      this.dragMod = false;
      this.dragStartLatLon = null;
      this.previewZone = null;
      try { this.canvas.releasePointerCapture(e.pointerId); } catch (e) {}
    });

    window.addEventListener("pointermove", (e) => {
      if (!this.isDragging) {
        const now = performance.now();
        if (now - this.lastHoverCheck > 55) {
          this.lastHoverCheck = now;
          this.updateHover(e.clientX, e.clientY);
        }
      }
    });

    this.canvas.addEventListener(
      "wheel",
      (e) => {
        e.preventDefault();
        const factor = e.deltaY < 0 ? 1.16 : 0.86;
        this.camTarget.zoom = clamp(this.camTarget.zoom * factor, 0.68, 9.5);
        this.autoRotate = false;
      },
      { passive: false }
    );

    this.canvas.addEventListener("dblclick", (e) => {
      const hit = this.pick(e.clientX, e.clientY);
      if (hit && hit.country) {
        this.focusOn(hit.country.centerLat, hit.country.centerLon, Math.max(2.2, this.camTarget.zoom));
      }
    });
  }

  getR() {
    return Math.min(this.W, this.H) * 0.43 * this.cam.zoom;
  }

  getCenter() {
    return { cx: this.W * 0.5, cy: this.H * 0.5 };
  }

  updateHover(clientX, clientY) {
    const hit = this.pick(clientX, clientY);
    const country = hit?.country || null;
    if (country !== this.hovered) {
      this.hovered = country;
      this.canvas.classList.toggle("pointer", !!country);
      this.onHover?.(country);
    }
  }

  pick(clientX, clientY) {
    const R = this.getR();
    const { cx, cy } = this.getCenter();
    const latLon = screenToLatLon(clientX, clientY, this.cam, R, cx, cy);
    if (!latLon) return null;
    const country = countryAtLatLon(this.countries, latLon.lat, latLon.lon);
    return { ...latLon, country };
  }

  handleClick(clientX, clientY) {
    const hit = this.pick(clientX, clientY);
    if (hit) this.onPick?.(hit);
  }

  focusOn(lat, lon, zoom = 2.2, immediate = false) {
    this.camTarget.rotLon = lon * DEG;
    this.camTarget.rotLat = clamp(lat * DEG, -1.35, 1.35);
    this.camTarget.zoom = clamp(zoom, 0.68, 9.5);
    this.autoRotate = false;
    if (immediate) {
      this.cam.rotLon = this.camTarget.rotLon;
      this.cam.rotLat = this.camTarget.rotLat;
      this.cam.zoom = this.camTarget.zoom;
    }
  }

  focusCountry(country, zoom = 2.4) {
    this.focusOn(country.centerLat, country.centerLon, zoom);
  }

  updateCamera(dt) {
    if (this.autoRotate && !this.isDragging) {
      this.camTarget.rotLon += 0.028 * dt;
    }
    let dLon = this.camTarget.rotLon - this.cam.rotLon;
    while (dLon > Math.PI) dLon -= Math.PI * 2;
    while (dLon < -Math.PI) dLon += Math.PI * 2;
    const k = 1 - Math.pow(0.0025, dt);
    this.cam.rotLon += dLon * k;
    this.cam.rotLat += (this.camTarget.rotLat - this.cam.rotLat) * k;
    this.cam.zoom += (this.camTarget.zoom - this.cam.zoom) * (1 - Math.pow(0.002, dt));
  }

  getOwnerColor(ownerIso) {
    if (!ownerIso) return "#333b4a";
    if (ownerIso === this.playerIso) return PLAYER_COLOR;
    let c = this.ownerColorCache.get(ownerIso);
    if (!c) {
      const h = hashStr(ownerIso);
      c = PALETTE[h % PALETTE.length];
      this.ownerColorCache.set(ownerIso, c);
    }
    return c;
  }

  buildCityClusters() {
    const clusters = [];
    const offsetLatLon = (baseLat, baseLon, ang, dist) => {
      const dLat = baseLat + Math.sin(ang) * dist;
      const dLon =
        baseLon + (Math.cos(ang) * dist) / Math.max(0.2, Math.cos(baseLat * DEG));
      return [dLat, dLon];
    };
    for (const city of this.cities) {
      const core = latLonTo3D(city.lat, city.lon);
      const popM = city.pop / 1e6;
      const count = clamp(Math.round(10 + Math.sqrt(popM) * 24), 6, 180);
      const spread = 0.28 + Math.pow(popM / 36, 0.45) * 1.35;
      const brightness = clamp(Math.pow(popM / 36, 0.2), 0.35, 1);
      const seed = hashStr(city.name + city.lat.toFixed(2) + city.lon.toFixed(2));
      let s = seed >>> 0;
      const rnd = () => {
        s = (s * 1664525 + 1013904223) >>> 0;
        return s / 4294967296;
      };
      const buckets = CITY_LIGHT_STYLES.map(() => []);
      const addLight = (lat, lon, intensity) => {
        if (!isPointOnLand(this.countries, lat, lon)) return;
        const cRoll = rnd();
        const colorIdx = cRoll < 0.55 ? 0 : cRoll < 0.85 ? 1 : 2;
        const val = clamp(intensity * (0.35 + rnd() * 0.75), 0, 1);
        const alphaIdx = val < 0.38 ? 0 : val < 0.68 ? 1 : 2;
        const size = (0.7 + rnd() * 0.75) * (0.78 + 0.35 * intensity);
        buckets[colorIdx * 3 + alphaIdx].push({
          v: latLonTo3D(lat, lon),
          size,
        });
      };

      const coreCount = Math.max(3, Math.round(count * 0.48));
      for (let i = 0; i < coreCount; i++) {
        const ang = rnd() * Math.PI * 2;
        const dist = spread * 0.34 * Math.pow(rnd(), 0.72);
        const [lat, lon] = offsetLatLon(city.lat, city.lon, ang, dist);
        addLight(lat, lon, 1);
      }

      const remaining = count - coreCount;
      const scatterCount = Math.round(remaining * 0.32);
      const satTotal = remaining - scatterCount;
      if (satTotal > 0) {
        const numSats = clamp(Math.round(1 + popM * 0.55), 1, 7);
        const weights = [];
        let wsum = 0;
        for (let i = 0; i < numSats; i++) {
          const w = 0.5 + rnd();
          weights.push(w);
          wsum += w;
        }
        let placed = 0;
        for (let si = 0; si < numSats; si++) {
          const n =
            si === numSats - 1
              ? satTotal - placed
              : Math.round((satTotal * weights[si]) / wsum);
          placed += n;
          const satAng = rnd() * Math.PI * 2;
          const satDist = spread * (0.16 + rnd() * 0.74);
          const [satLat, satLon] = offsetLatLon(city.lat, city.lon, satAng, satDist);
          const satSpread = spread * (0.07 + rnd() * 0.09) + 0.03;
          for (let j = 0; j < n; j++) {
            const ang = rnd() * Math.PI * 2;
            const dist = satSpread * Math.pow(rnd(), 0.65);
            const [lat, lon] = offsetLatLon(satLat, satLon, ang, dist);
            addLight(lat, lon, 0.85);
          }
        }
      }

      for (let i = 0; i < scatterCount; i++) {
        const ang = rnd() * Math.PI * 2;
        const dist = spread * Math.pow(rnd(), 0.55) * 1.05;
        const [lat, lon] = offsetLatLon(city.lat, city.lon, ang, dist);
        addLight(lat, lon, 0.55);
      }

      clusters.push({
        city,
        core,
        buckets,
        brightness,
        radius: 2.0 + Math.sqrt(popM / 36) * 4.6,
      });
    }
    return clusters;
  }

  pointInCountry(country, lat, lon) {
    for (const poly of country.rawPolygons) {
      if (pointInRing(lon, lat, poly[0])) return true;
    }
    return false;
  }

  buildAmbientLights() {
    const buckets = CITY_LIGHT_STYLES.map(() => []);
    const citiesByCountry = new Map();
    for (const city of this.cities) {
      if (!citiesByCountry.has(city.country)) citiesByCountry.set(city.country, []);
      citiesByCountry.get(city.country).push(city);
    }
    let rnd = Math.random;
    const addLight = (lat, lon, intensity) => {
      const cRoll = rnd();
      const colorIdx = cRoll < 0.55 ? 0 : cRoll < 0.85 ? 1 : 2;
      const val = clamp(intensity * (0.35 + rnd() * 0.75), 0, 1);
      const alphaIdx = val < 0.38 ? 0 : val < 0.68 ? 1 : 2;
      const size = 0.62 + rnd() * 0.62;
      buckets[colorIdx * 3 + alphaIdx].push({
        v: latLonTo3D(lat, lon),
        size,
      });
    };

    for (const country of this.countries) {
      const pop = country.meta?.population || 0;
      if (pop <= 0) continue;
      let s = hashStr(country.iso3 + "ambient") >>> 0;
      rnd = () => {
        s = (s * 1664525 + 1013904223) >>> 0;
        return s / 4294967296;
      };
      const count = clamp(Math.round((pop / 1e6) * 2.0), 5, 3000);
      const cities = citiesByCountry.get(country.iso3) || [];
      let cityTotal = 0;
      const cityCum = [];
      for (const city of cities) {
        cityTotal += city.pop;
        cityCum.push(cityTotal);
      }

      const haloCount = cities.length ? Math.round(count * 0.62) : 0;
      let placedHalo = 0;
      let haloAttempts = 0;
      const maxHaloAttempts = haloCount * 4 + 16;
      while (placedHalo < haloCount && haloAttempts < maxHaloAttempts) {
        haloAttempts++;
        let city = cities[0];
        if (cityTotal > 0) {
          const roll = rnd() * cityTotal;
          const idx = cityCum.findIndex((c) => c >= roll);
          if (idx >= 0) city = cities[idx];
        }
        const popM = city.pop / 1e6;
        const baseSpread = 0.9 + Math.sqrt(popM) * 1.15;
        const ang = rnd() * Math.PI * 2;
        const dist = baseSpread * Math.pow(rnd(), 0.72);
        const lat = city.lat + Math.sin(ang) * dist;
        const lon =
          city.lon +
          (Math.cos(ang) * dist) / Math.max(0.2, Math.cos(city.lat * DEG));
        if (lat > 84 || lat < -84) continue;
        if (!this.pointInCountry(country, lat, lon)) continue;
        addLight(lat, lon, 0.55 + rnd() * 0.4);
        placedHalo++;
      }

      const fieldCount = count - placedHalo;
      const [minLon, minLat, maxLon, maxLat] = country.bbox;
      const lonSpan = maxLon - minLon;
      const latSpan = maxLat - minLat;
      let placedField = 0;
      let fieldAttempts = 0;
      const maxFieldAttempts = fieldCount * 18 + 40;
      while (placedField < fieldCount && fieldAttempts < maxFieldAttempts) {
        fieldAttempts++;
        const lon = minLon + rnd() * lonSpan;
        const lat = minLat + rnd() * latSpan;
        if (!this.pointInCountry(country, lat, lon)) continue;
        addLight(lat, lon, 0.45 + rnd() * 0.35);
        placedField++;
      }
    }
    return buckets;
  }

  addScar(lat, lon, type, radius) {
    this.scars.push({
      lat,
      lon,
      type,
      radius,
      createdAt: this.time,
    });
    if (this.scars.length > 280) this.scars.splice(0, this.scars.length - 280);
  }

  addExplosion(lat, lon, type, size = 1, nearPlayer = false) {
    this.explosions.push({
      lat,
      lon,
      type,
      size,
      age: 0,
      duration: type === "nuke" ? 3.2 : type === "bio" ? 2.6 : 1.5,
      nearPlayer,
    });
    if (this.explosions.length > 40) this.explosions.shift();
    if (type === "nuke") {
      this.addShake(nearPlayer ? 26 : 14);
      this.triggerFlash(nearPlayer ? 0.95 : 0.6, nearPlayer ? [255, 70, 60] : [255, 230, 190]);
    } else if (type === "bio") {
      this.addShake(nearPlayer ? 10 : 6);
      this.triggerFlash(nearPlayer ? 0.4 : 0.25, [130, 255, 110]);
    } else {
      this.addShake(3);
      this.triggerFlash(0.1, [255, 200, 140]);
    }
  }

  addShake(amount) {
    this.shake = Math.min(40, this.shake + amount);
  }

  triggerFlash(amount, color) {
    this.flashAmount = Math.max(this.flashAmount, amount);
    this.flashColor = color || [255, 255, 255];
  }

  render(game, dt) {
    this.time += dt;
    this.updateCamera(dt);

    const ctx = this.ctx;
    const W = this.W;
    const H = this.H;
    const R = this.getR();
    const { cx, cy } = this.getCenter();

    this.flashAmount = Math.max(0, this.flashAmount - dt * 1.7);
    this.shake *= Math.pow(0.02, dt);

    ctx.clearRect(0, 0, W, H);
    ctx.fillStyle = "#02040a";
    ctx.fillRect(0, 0, W, H);

    this.drawStars(ctx, W, H);

    ctx.save();
    if (this.shake > 0.3) {
      ctx.translate((Math.random() - 0.5) * this.shake, (Math.random() - 0.5) * this.shake);
    }

    this.drawAtmosphere(ctx, cx, cy, R);

    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, R, 0, Math.PI * 2);
    ctx.clip();

    this.drawOcean(ctx, cx, cy, R);
    this.drawCountries(ctx, R, cx, cy, game);
    this.drawTerritoryOutlines(ctx, R, cx, cy, game);
    this.drawScars(ctx, R, cx, cy);
    this.drawCityLights(ctx, R, cx, cy);
    this.drawTarget(ctx, R, cx, cy, game);
    this.drawGroundTracks(ctx, R, cx, cy, game);
    this.drawRimShadow(ctx, cx, cy, R);

    ctx.restore();

    this.drawLabels(ctx, R, cx, cy, game);
    this.drawMissiles(ctx, R, cx, cy, game);
    this.drawExplosions(ctx, R, cx, cy, game);
    this.drawPreview(ctx, R, cx, cy, game);
    this.drawDefenseZones(ctx, R, cx, cy, game);

    ctx.restore();

    if (this.flashAmount > 0.01) {
      const [r, g, b] = this.flashColor;
      ctx.fillStyle = `rgba(${r},${g},${b},${this.flashAmount * 0.42})`;
      ctx.fillRect(0, 0, W, H);
    }

    this.updateExplosions(dt);
  }

  drawStars(ctx, W, H) {
    for (const s of this.stars) {
      const tw = 0.7 + Math.sin(this.time * 1.4 + s.tw) * 0.3;
      ctx.fillStyle = `rgba(255,255,255,${s.a * tw})`;
      ctx.beginPath();
      ctx.arc(s.x * W, s.y * H, s.r, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  drawAtmosphere(ctx, cx, cy, R) {
    const grad = ctx.createRadialGradient(cx, cy, R * 0.94, cx, cy, R * 1.14);
    grad.addColorStop(0, "rgba(35, 100, 210, 0.34)");
    grad.addColorStop(0.45, "rgba(22, 65, 155, 0.13)");
    grad.addColorStop(1, "rgba(0, 0, 0, 0)");
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(cx, cy, R * 1.14, 0, Math.PI * 2);
    ctx.fill();
  }

  drawOcean(ctx, cx, cy, R) {
    const grad = ctx.createRadialGradient(cx - R * 0.25, cy - R * 0.25, R * 0.1, cx, cy, R);
    grad.addColorStop(0, "#071226");
    grad.addColorStop(0.72, "#040917");
    grad.addColorStop(1, "#02050d");
    ctx.fillStyle = grad;
    ctx.fillRect(cx - R, cy - R, R * 2, R * 2);
  }

  buildCountryPath(ctx, country, R, cx, cy) {
    let hasVisible = false;
    for (const poly of country.polygons3D) {
      for (const ring of poly) {
        for (let i = 0; i < ring.length; i++) {
          const pt = projectPoint(ring[i], this.cam, R, cx, cy);
          let sx = pt.sx;
          let sy = pt.sy;
          if (pt.z < 0) {
            const dx = sx - cx;
            const dy = sy - cy;
            const len = Math.hypot(dx, dy) || 1;
            sx = cx + (dx / len) * R;
            sy = cy + (dy / len) * R;
          } else {
            hasVisible = true;
          }
          if (i === 0) ctx.moveTo(sx, sy);
          else ctx.lineTo(sx, sy);
        }
        ctx.closePath();
      }
    }
    return hasVisible;
  }

  drawCountries(ctx, R, cx, cy, game) {
    const selected = game?.target?.countryIso || this.selectedIso;
    for (const c of this.countries) {
      const centerProj = projectPoint(c.center3D, this.cam, R, cx, cy);
      if (c.areaScore < 1200 && centerProj.z < -0.35) continue;
      if (centerProj.z < -0.85 && c.areaScore < 4000) continue;

      ctx.beginPath();
      const visible = this.buildCountryPath(ctx, c, R, cx, cy);
      if (!visible) continue;

      let color = this.getOwnerColor(c.owner);
      if (c.owner === c.iso3 && c.patrons && c.patrons.size > 0) {
        let bestPatron = null;
        let bestVal = 0;
        for (const [patronIso, val] of c.patrons.entries()) {
          if (val > bestVal) {
            bestVal = val;
            bestPatron = patronIso;
          }
        }
        if (bestPatron && bestVal > 0) {
          const patronColor = this.getOwnerColor(bestPatron);
          color = mixColor(color, patronColor, Math.min(0.85, (bestVal / 100) * 0.9));
        }
      }
      if (c.iso3 === selected) color = lighten(color, 52);
      else if (c === this.hovered) color = lighten(color, 26);
      else if (c.owner === this.playerIso) color = lighten(color, 8);

      ctx.fillStyle = color;
      ctx.fill("evenodd");
      ctx.lineWidth = 0.8;
      ctx.strokeStyle = "rgba(5, 9, 18, 0.9)";
      ctx.stroke();
    }
  }

  drawTerritoryOutlines(ctx, R, cx, cy, game) {
    const selected = game?.target?.countryIso || this.selectedIso;
    if (this.playerIso) {
      ctx.save();
      ctx.beginPath();
      let any = false;
      for (const c of this.countries) {
        if (c.owner !== this.playerIso) continue;
        if (projectPoint(c.center3D, this.cam, R, cx, cy).z < -0.4) continue;
        const vis = this.buildCountryPath(ctx, c, R, cx, cy);
        if (vis) any = true;
      }
      if (any) {
        ctx.shadowColor = "#4fd6ff";
        ctx.shadowBlur = 7;
        ctx.strokeStyle = "rgba(79, 214, 255, 0.55)";
        ctx.lineWidth = 0.9;
        ctx.stroke();
      }
      ctx.restore();
    }

    if (selected) {
      const c = this.countryByIso.get(selected);
      if (c) {
        ctx.save();
        ctx.beginPath();
        for (const poly of c.polygons3D) {
          for (const ring of poly) {
            let pen = false;
            for (const v of ring) {
              const pt = projectPoint(v, this.cam, R, cx, cy);
              if (pt.z >= -0.02) {
                if (!pen) {
                  ctx.moveTo(pt.sx, pt.sy);
                  pen = true;
                } else ctx.lineTo(pt.sx, pt.sy);
              } else pen = false;
            }
          }
        }
        ctx.shadowColor = "#4fd6ff";
        ctx.shadowBlur = 10;
        ctx.strokeStyle = "rgba(190, 240, 255, 0.9)";
        ctx.lineWidth = 1.1;
        ctx.stroke();
        ctx.restore();
      }
    } else if (this.hovered) {
      const c = this.hovered;
      ctx.save();
      ctx.beginPath();
      const vis = this.buildCountryPath(ctx, c, R, cx, cy);
      if (vis) {
        ctx.strokeStyle = "rgba(255, 255, 255, 0.4)";
        ctx.lineWidth = 1;
        ctx.stroke();
      }
      ctx.restore();
    }
  }

  drawScars(ctx, R, cx, cy) {
    for (const scar of this.scars) {
      const v = latLonTo3D(scar.lat, scar.lon);
      const pt = projectPoint(v, this.cam, R, cx, cy);
      if (pt.z < 0.03) continue;
      const tex = this.scarTextures[scar.type] || this.scarTextures.conventional;
      const size = Math.max(5, R * scar.radius * 3.4 * pt.persp);
      const alpha = clamp(pt.z * 2.6, 0, 0.92);
      ctx.globalAlpha = alpha;
      if (scar.type === "nuke") {
        ctx.save();
        ctx.globalCompositeOperation = "lighter";
        ctx.globalAlpha = alpha * 0.2;
        ctx.drawImage(tex, pt.sx - size * 0.85, pt.sy - size * 0.85, size * 1.7, size * 1.7);
        ctx.restore();
      }
      ctx.drawImage(tex, pt.sx - size / 2, pt.sy - size / 2, size, size);
      ctx.globalAlpha = 1;
    }
  }

  drawCityLights(ctx, R, cx, cy) {
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    const zoomScale = Math.sqrt(this.cam.zoom);
    const dotScale = clamp(0.72 + zoomScale * 0.34, 0.62, 2.4);
    const cosLon = Math.cos(this.cam.rotLon);
    const sinLon = Math.sin(this.cam.rotLon);
    const cosLat = Math.cos(this.cam.rotLat);
    const sinLat = Math.sin(this.cam.rotLat);
    const fov = 3.2;

    for (let b = 0; b < this.ambientLights.length; b++) {
      const bucket = this.ambientLights[b];
      if (!bucket.length) continue;
      const style = CITY_LIGHT_STYLES[b];
      ctx.fillStyle = style.fill;
      ctx.globalAlpha = style.alpha * 0.85;
      ctx.beginPath();
      for (const pt of bucket) {
        const v = pt.v;
        const x1 = v.x * cosLon - v.z * sinLon;
        const z1 = v.x * sinLon + v.z * cosLon;
        const y2 = v.y * cosLat - z1 * sinLat;
        const z2 = v.y * sinLat + z1 * cosLat;
        if (z2 <= 0.05) continue;
        const persp = fov / (fov - z2 * 0.65);
        const sx = cx + x1 * R * persp;
        const sy = cy - y2 * R * persp;
        const r = pt.size * dotScale * 0.5;
        ctx.moveTo(sx + r, sy);
        ctx.arc(sx, sy, r, 0, Math.PI * 2);
      }
      ctx.fill();
    }

    for (const cluster of this.cityClusters) {
      const city = cluster.city;
      if (city.destroyed) continue;
      const coreProj = projectPoint(cluster.core, this.cam, R, cx, cy);
      if (coreProj.z < 0.04) continue;
      const damage = city.damage || 0;
      const alive = 1 - damage;
      if (alive <= 0.02) continue;
      const edgeFade = Math.min(1, coreProj.z * 3);
      const bright = alive * edgeFade * cluster.brightness;
      const radius = cluster.radius * zoomScale * (0.5 + alive * 0.5);
      const glowR = radius * 2.4;
      const grad = ctx.createRadialGradient(
        coreProj.sx, coreProj.sy, 0,
        coreProj.sx, coreProj.sy, glowR
      );
      grad.addColorStop(0, `rgba(255, 232, 168, ${0.28 * bright})`);
      grad.addColorStop(0.4, `rgba(255, 198, 116, ${0.13 * bright})`);
      grad.addColorStop(1, "rgba(255, 170, 80, 0)");
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(coreProj.sx, coreProj.sy, glowR, 0, Math.PI * 2);
      ctx.fill();

      for (let b = 0; b < cluster.buckets.length; b++) {
        const bucket = cluster.buckets[b];
        if (!bucket.length) continue;
        const style = CITY_LIGHT_STYLES[b];
        ctx.fillStyle = style.fill;
        ctx.globalAlpha = clamp(style.alpha * bright, 0, 1);
        ctx.beginPath();
        for (const pt of bucket) {
          const v = pt.v;
          const x1 = v.x * cosLon - v.z * sinLon;
          const z1 = v.x * sinLon + v.z * cosLon;
          const y2 = v.y * cosLat - z1 * sinLat;
          const z2 = v.y * sinLat + z1 * cosLat;
          if (z2 <= 0.04) continue;
          const persp = fov / (fov - z2 * 0.65);
          const sx = cx + x1 * R * persp;
          const sy = cy - y2 * R * persp;
          const r = pt.size * dotScale * 0.5;
          ctx.moveTo(sx + r, sy);
          ctx.arc(sx, sy, r, 0, Math.PI * 2);
        }
        ctx.fill();
      }
    }
    ctx.globalAlpha = 1;
    ctx.restore();
  }

  drawTarget(ctx, R, cx, cy, game) {
    const target = game?.target || this.target;
    if (!target) return;
    const v = latLonTo3D(target.lat, target.lon);
    const pt = projectPoint(v, this.cam, R, cx, cy);
    if (pt.z < 0.05) return;
    const country = this.countryByIso.get(target.countryIso);
    const friendly = country && country.owner === this.playerIso;
    const color = friendly ? "79, 214, 255" : "255, 86, 96";
    const pulse = 1 + Math.sin(this.time * 6) * 0.12;
    const r1 = 13 * pulse;
    const r2 = 21 * pulse;

    ctx.save();
    ctx.strokeStyle = `rgba(${color}, 0.95)`;
    ctx.lineWidth = 1.2;
    ctx.shadowColor = `rgba(${color}, 0.9)`;
    ctx.shadowBlur = 8;
    ctx.beginPath();
    ctx.arc(pt.sx, pt.sy, r1, 0, Math.PI * 2);
    ctx.stroke();
    ctx.globalAlpha = 0.55;
    ctx.setLineDash([3, 4]);
    ctx.beginPath();
    ctx.arc(pt.sx, pt.sy, r2, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.globalAlpha = 1;
    ctx.beginPath();
    ctx.moveTo(pt.sx - r2 - 5, pt.sy);
    ctx.lineTo(pt.sx - r1 + 2, pt.sy);
    ctx.moveTo(pt.sx + r1 - 2, pt.sy);
    ctx.lineTo(pt.sx + r2 + 5, pt.sy);
    ctx.moveTo(pt.sx, pt.sy - r2 - 5);
    ctx.lineTo(pt.sx, pt.sy - r1 + 2);
    ctx.moveTo(pt.sx, pt.sy + r1 - 2);
    ctx.lineTo(pt.sx, pt.sy + r2 + 5);
    ctx.stroke();
    ctx.fillStyle = `rgba(${color}, 0.95)`;
    ctx.beginPath();
    ctx.arc(pt.sx, pt.sy, 1.6, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  drawGroundTracks(ctx, R, cx, cy, game) {
    const missiles = game?.missiles || [];
    ctx.save();
    ctx.setLineDash([2, 6]);
    for (const m of missiles) {
      if (m.dead || m.type === "interceptor") continue;
      const isNuke = m.type === "nuke";
      const isPlayer = m.isPlayer;
      ctx.strokeStyle = isPlayer
        ? isNuke ? "rgba(255, 210, 90, 0.32)" : "rgba(79, 214, 255, 0.26)"
        : isNuke ? "rgba(255, 70, 80, 0.35)" : "rgba(255, 120, 90, 0.2)";
      ctx.lineWidth = isNuke ? 1.1 : 0.8;
      ctx.beginPath();
      let pen = false;
      for (const p of m.path) {
        const pt = projectPoint(p.v, this.cam, R, cx, cy);
        if (pt.z > 0.02) {
          if (!pen) {
            ctx.moveTo(pt.sx, pt.sy);
            pen = true;
          } else ctx.lineTo(pt.sx, pt.sy);
        } else pen = false;
      }
      ctx.stroke();
    }
    ctx.restore();
  }

  drawLabels(ctx, R, cx, cy, game) {
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";

    const zoom = this.cam.zoom;
    const areaThreshold = zoom > 3.2 ? 3 : zoom > 1.8 ? 12 : 28;
    for (const c of this.countries) {
      if (c.areaScore < areaThreshold) continue;
      const pt = projectPoint(c.center3D, this.cam, R, cx, cy);
      if (pt.z < 0.3) continue;
      const alpha = Math.min(0.86, (pt.z - 0.3) * 2.4);
      const isPlayer = c.owner === this.playerIso;
      const isTarget = (game?.target?.countryIso || this.selectedIso) === c.iso3;
      ctx.font = "600 10px -apple-system, BlinkMacSystemFont, sans-serif";
      ctx.fillStyle = isTarget
        ? `rgba(255, 190, 190, ${Math.min(1, alpha + 0.1)})`
        : isPlayer
        ? `rgba(150, 235, 255, ${Math.min(1, alpha + 0.08)})`
        : `rgba(226, 232, 240, ${alpha})`;
      ctx.shadowColor = "#000";
      ctx.shadowBlur = 4;
      ctx.fillText(c.name.toUpperCase(), pt.sx, pt.sy);
    }

    if (zoom > 1.3) {
      const popThreshold = zoom > 4 ? 0.2e6 : zoom > 2.8 ? 0.8e6 : zoom > 2 ? 3.5e6 : 8e6;
      const cityAlpha = Math.min(0.95, (zoom - 1.3) * 1.25);
      ctx.font = "500 10.5px -apple-system, BlinkMacSystemFont, sans-serif";
      for (const cluster of this.cityClusters) {
        const city = cluster.city;
        if (city.pop < popThreshold || city.destroyed || city.damage > 0.75) continue;
        const pt = projectPoint(cluster.core, this.cam, R, cx, cy);
        if (pt.z < 0.32) continue;
        ctx.fillStyle = `rgba(254, 240, 138, ${cityAlpha * (1 - city.damage * 0.6)})`;
        ctx.shadowColor = "#000";
        ctx.shadowBlur = 5;
        ctx.fillText(city.name, pt.sx, pt.sy - 8);
      }
    }
    ctx.shadowBlur = 0;
  }

  drawRimShadow(ctx, cx, cy, R) {
    const grad = ctx.createRadialGradient(cx, cy, R * 0.84, cx, cy, R);
    grad.addColorStop(0, "rgba(0,0,0,0)");
    grad.addColorStop(1, "rgba(0, 3, 12, 0.74)");
    ctx.fillStyle = grad;
    ctx.fillRect(cx - R, cy - R, R * 2, R * 2);
  }

  missileCurrent(m) {
    const path = m.path;
    if (!path || path.length === 0) return { v: m.fromVec, alt: 0 };
    const idx = clamp(Math.floor(m.progress * (path.length - 1)), 0, path.length - 1);
    const next = Math.min(path.length - 1, idx + 1);
    const frac = m.progress * (path.length - 1) - idx;
    const v = slerp(path[idx].v, path[next].v, frac);
    const alt = lerp(path[idx].alt, path[next].alt, frac);
    return { v, alt };
  }

  drawMissiles(ctx, R, cx, cy, game) {
    const missiles = game?.missiles || [];
    for (const m of missiles) {
      if (m.dead) continue;
      if (m.type === "interceptor") {
        this.drawInterceptor(ctx, m, R, cx, cy);
        continue;
      }
      const isNuke = m.type === "nuke";
      const isBio = m.type === "bio";
      const isEmp = m.type === "emp";
      const isHyp = m.type === "hypersonic";
      const isDrone = m.type === "drones";
      const heavy = isNuke || isBio || isEmp;
      const isPlayer = m.isPlayer;
      const color = isPlayer
        ? isNuke ? "255, 215, 90" : isBio ? "130, 255, 140" : isEmp ? "160, 210, 255" : isHyp ? "255, 160, 255" : "90, 225, 255"
        : isNuke ? "255, 70, 80" : isBio ? "110, 240, 120" : isEmp ? "130, 180, 255" : isHyp ? "255, 120, 240" : "255, 140, 90";
      const height = heavy ? 0.26 : isHyp ? 0.2 : 0.15;
      const path = m.path;
      const idx = clamp(Math.floor(m.progress * (path.length - 1)), 0, path.length - 1);

      ctx.save();
      ctx.globalCompositeOperation = "lighter";
      ctx.lineCap = "round";

      ctx.strokeStyle = `rgba(${color}, 0.16)`;
      ctx.lineWidth = heavy ? 5 : isDrone ? 2.2 : 3.2;
      ctx.beginPath();
      let pen = false;
      for (let i = 0; i <= idx; i++) {
        const p = path[i];
        const v = { x: p.v.x * (1 + p.alt * height), y: p.v.y * (1 + p.alt * height), z: p.v.z * (1 + p.alt * height) };
        const pt = projectPoint(v, this.cam, R, cx, cy);
        if (pt.z > 0) {
          if (!pen) {
            ctx.moveTo(pt.sx, pt.sy);
            pen = true;
          } else ctx.lineTo(pt.sx, pt.sy);
        } else pen = false;
      }
      ctx.stroke();

      ctx.strokeStyle = `rgba(${color}, 0.85)`;
      ctx.lineWidth = heavy ? 1.8 : isDrone ? 0.8 : 1.2;
      ctx.beginPath();
      pen = false;
      for (let i = 0; i <= idx; i++) {
        const p = path[i];
        const v = { x: p.v.x * (1 + p.alt * height), y: p.v.y * (1 + p.alt * height), z: p.v.z * (1 + p.alt * height) };
        const pt = projectPoint(v, this.cam, R, cx, cy);
        if (pt.z > 0) {
          if (!pen) {
            ctx.moveTo(pt.sx, pt.sy);
            pen = true;
          } else ctx.lineTo(pt.sx, pt.sy);
        } else pen = false;
      }
      ctx.stroke();

      const cur = this.missileCurrent(m);
      const cv = {
        x: cur.v.x * (1 + cur.alt * height),
        y: cur.v.y * (1 + cur.alt * height),
        z: cur.v.z * (1 + cur.alt * height),
      };
      const hp = projectPoint(cv, this.cam, R, cx, cy);
      if (hp.z > 0) {
        const glowR = heavy ? 14 : 8;
        const grad = ctx.createRadialGradient(hp.sx, hp.sy, 0, hp.sx, hp.sy, glowR);
        grad.addColorStop(0, `rgba(255,255,255,0.95)`);
        grad.addColorStop(0.35, `rgba(${color}, 0.85)`);
        grad.addColorStop(1, `rgba(${color}, 0)`);
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(hp.sx, hp.sy, glowR, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = "rgba(255,255,255,0.95)";
        ctx.beginPath();
        ctx.arc(hp.sx, hp.sy, heavy ? 2.3 : 1.6, 0, Math.PI * 2);
        ctx.fill();
        if (isNuke || isBio || isEmp) {
          const pulse = 1 + Math.sin(this.time * 10 + m.id) * 0.2;
          ctx.strokeStyle = isBio ? `rgba(140, 255, 120, ${0.4 + Math.sin(this.time * 8) * 0.2})` : isEmp ? `rgba(150, 210, 255, ${0.4 + Math.sin(this.time * 8) * 0.2})` : `rgba(255, 210, 90, ${0.4 + Math.sin(this.time * 8) * 0.2})`;
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.arc(hp.sx, hp.sy, 9 * pulse, 0, Math.PI * 2);
          ctx.stroke();
        }
      }
      ctx.restore();
    }
  }

  drawInterceptor(ctx, m, R, cx, cy) {
    const from = m.fromVec;
    const to = m.currentVec || from;
    const ang = Math.acos(clamp(from.x * to.x + from.y * to.y + from.z * to.z, -1, 1));
    const steps = Math.max(4, Math.min(24, Math.ceil(ang / 0.04)));
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    ctx.strokeStyle = "rgba(90, 255, 200, 0.2)";
    ctx.lineWidth = 3;
    ctx.beginPath();
    let pen = false;
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const v = slerp(from, to, t);
      const alt = Math.sin(Math.PI * t) * 0.06;
      const vv = { x: v.x * (1 + alt), y: v.y * (1 + alt), z: v.z * (1 + alt) };
      const pt = projectPoint(vv, this.cam, R, cx, cy);
      if (pt.z > 0) {
        if (!pen) {
          ctx.moveTo(pt.sx, pt.sy);
          pen = true;
        } else ctx.lineTo(pt.sx, pt.sy);
      } else pen = false;
    }
    ctx.stroke();
    ctx.strokeStyle = "rgba(150, 255, 220, 0.9)";
    ctx.lineWidth = 1;
    ctx.stroke();

    const vv = { x: to.x * 1.06, y: to.y * 1.06, z: to.z * 1.06 };
    const hp = projectPoint(vv, this.cam, R, cx, cy);
    if (hp.z > 0) {
      ctx.fillStyle = "rgba(190, 255, 235, 0.95)";
      ctx.beginPath();
      ctx.arc(hp.sx, hp.sy, 1.8, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  drawPreview(ctx, R, cx, cy, game) {
    const p = game?.preview;
    if (!p) return;
    const a = latLonTo3D(p.fromLat, p.fromLon);
    const b = latLonTo3D(p.toLat, p.toLon);
    const steps = 48;
    ctx.save();
    ctx.setLineDash([3, 7]);
    ctx.strokeStyle = "rgba(79, 214, 255, 0.22)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    let pen = false;
    for (let i = 0; i <= steps; i++) {
      const v = slerp(a, b, i / steps);
      const alt = Math.sin((Math.PI * i) / steps) * 0.14;
      const vv = { x: v.x * (1 + alt), y: v.y * (1 + alt), z: v.z * (1 + alt) };
      const pt = projectPoint(vv, this.cam, R, cx, cy);
      if (pt.z > 0) {
        if (!pen) {
          ctx.moveTo(pt.sx, pt.sy);
          pen = true;
        } else ctx.lineTo(pt.sx, pt.sy);
      } else pen = false;
    }
    ctx.stroke();
    ctx.restore();
  }

  drawDefenseZone(ctx, R, cx, cy, z, alpha, preview) {
    const center = latLonTo3D(z.centerLat, z.centerLon);
    const cpt = projectPoint(center, this.cam, R, cx, cy);
    if (cpt.z < 0.02) return;

    const steps = 32;
    ctx.globalAlpha = alpha * 0.7;
    ctx.beginPath();
    let pen = false;
    for (let i = 0; i <= steps; i++) {
      const t = (i / steps) * Math.PI * 2;
      const dLat = Math.cos(t) * z.radiusDeg;
      const dLon = (Math.sin(t) * z.radiusDeg) / Math.max(0.1, Math.cos(z.centerLat * DEG));
      const p = latLonTo3D(z.centerLat + dLat, z.centerLon + dLon);
      const pt = projectPoint(p, this.cam, R, cx, cy);
      if (pt.z > 0.02) {
        if (!pen) { ctx.moveTo(pt.sx, pt.sy); pen = true; }
        else ctx.lineTo(pt.sx, pt.sy);
      } else pen = false;
    }
    ctx.closePath();
    ctx.stroke();

    // center dot
    const pulse = 1 + Math.sin(this.time * 8) * 0.3;
    const dotSize = 6 * pulse;
    ctx.fillStyle = preview ? `rgba(120, 200, 255, ${alpha * 0.8})` : `rgba(0, 255, 200, ${alpha})`;
    ctx.beginPath();
    ctx.arc(cpt.sx, cpt.sy, dotSize, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = "rgba(255,255,255,0.9)";
    ctx.lineWidth = 1.5;
    ctx.stroke();

    // radius label
    const km = Math.round(z.radiusDeg * 111);
    ctx.fillStyle = preview ? `rgba(180, 220, 255, ${alpha * 0.9})` : `rgba(200, 255, 240, ${alpha * 0.9})`;
    ctx.font = `700 11px -apple-system, BlinkMacSystemFont, sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(`~${km}km`, cpt.sx, cpt.sy - dotSize - 6);
  }

  drawDefenseZones(ctx, R, cx, cy, game) {
    const zones = game?.defenseZones || [];
    const preview = this.previewZone;
    const all = [...zones];
    if (preview) all.push(preview);
    if (all.length === 0) return;
    ctx.save();
    ctx.setLineDash([5, 5]);
    ctx.lineWidth = 3;
    ctx.strokeStyle = "rgba(0, 255, 200, 0.9)";
    ctx.shadowColor = "rgba(0, 255, 200, 0.8)";
    ctx.shadowBlur = 14;
    for (const z of all) {
      const isPreview = z.preview;
      const alpha = isPreview ? 0.5 : Math.max(0, 1 - (game.time - z.createdAt) / z.duration);
      if (alpha <= 0) continue;
      ctx.strokeStyle = isPreview ? "rgba(120, 200, 255, 0.7)" : "rgba(0, 255, 200, 0.9)";
      ctx.shadowColor = isPreview ? "rgba(120, 200, 255, 0.6)" : "rgba(0, 255, 200, 0.8)";
      ctx.shadowBlur = isPreview ? 8 : 14;
      this.drawDefenseZone(ctx, R, cx, cy, z, alpha, isPreview);
    }
    ctx.restore();
    ctx.shadowBlur = 0;
    ctx.setLineDash([]);
  }

  drawExplosions(ctx, R, cx, cy, game) {
    if (this.explosions.length === 0) return;
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, R, 0, Math.PI * 2);
    ctx.clip();
    for (const ex of this.explosions) {
      const v = latLonTo3D(ex.lat, ex.lon);
      const pt = projectPoint(v, this.cam, R, cx, cy);
      if (pt.z < -0.02) continue;
      const t = clamp(ex.age / ex.duration, 0, 1);
      const isNuke = ex.type === "nuke";
      const isBio = ex.type === "bio";
      const big = isNuke || isBio;
      const base = big ? R * 0.085 * ex.size : R * 0.032 * ex.size;
      const ringR = base * (0.2 + t * (big ? 2.4 : 1.8)) * pt.persp;
      const alpha = (1 - t) * (big ? 0.9 : 0.7);

      ctx.save();
      ctx.globalCompositeOperation = "lighter";
      if (big) {
        for (let k = 0; k < 3; k++) {
          const rr = ringR * (1 - k * 0.18);
          if (rr <= 0) continue;
          const strokeColor = isBio
            ? `rgba(${110 + k * 30}, ${210 + k * 15}, ${70 + k * 20}, ${alpha * (0.7 - k * 0.16)})`
            : `rgba(255, ${120 + k * 40}, ${60 + k * 20}, ${alpha * (0.7 - k * 0.16)})`;
          ctx.strokeStyle = strokeColor;
          ctx.lineWidth = 2.2 - k * 0.5;
          ctx.beginPath();
          ctx.arc(pt.sx, pt.sy, rr, 0, Math.PI * 2);
          ctx.stroke();
        }
      } else {
        ctx.strokeStyle = ex.type === "emp" ? `rgba(140, 190, 255, ${alpha * 0.7})` : `rgba(255, 150, 60, ${alpha * 0.7})`;
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(pt.sx, pt.sy, ringR, 0, Math.PI * 2);
        ctx.stroke();
      }

      const texKey = isNuke ? "nuke" : isBio ? "bio" : ex.type === "emp" ? "emp" : "conventional";
      const flash = this.flashTextures[texKey] || this.flashTextures.conventional;
      const flashScale = (big ? 1.5 : 1) * (0.5 + t * 1.6);
      const fw = base * 2.2 * flashScale * pt.persp;
      ctx.globalAlpha = Math.max(0, 1 - t * 1.25) * (big ? 1 : 0.8);
      ctx.drawImage(flash, pt.sx - fw / 2, pt.sy - fw / 2, fw, fw);
      ctx.restore();
    }
    ctx.restore();
  }

  updateExplosions(dt) {
    for (const ex of this.explosions) ex.age += dt;
    this.explosions = this.explosions.filter((ex) => ex.age < ex.duration);
  }
}
