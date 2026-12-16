export const DEG = Math.PI / 180;

export function latLonTo3D(latDeg, lonDeg) {
  const lat = latDeg * DEG;
  const lon = lonDeg * DEG;
  const cosLat = Math.cos(lat);
  return {
    x: cosLat * Math.sin(lon),
    y: Math.sin(lat),
    z: cosLat * Math.cos(lon),
  };
}

export function vec3ToLatLon(v) {
  const len = Math.hypot(v.x, v.y, v.z) || 1;
  const y = Math.max(-1, Math.min(1, v.y / len));
  return {
    lat: Math.asin(y) / DEG,
    lon: Math.atan2(v.x, v.z) / DEG,
  };
}

export function projectPoint(p, cam, R, cx, cy) {
  const cosLon = Math.cos(cam.rotLon);
  const sinLon = Math.sin(cam.rotLon);
  const x1 = p.x * cosLon - p.z * sinLon;
  const z1 = p.x * sinLon + p.z * cosLon;
  const y1 = p.y;
  const cosLat = Math.cos(cam.rotLat);
  const sinLat = Math.sin(cam.rotLat);
  const y2 = y1 * cosLat - z1 * sinLat;
  const z2 = y1 * sinLat + z1 * cosLat;
  const fov = 3.2;
  const persp = fov / (fov - z2 * 0.65);
  return {
    sx: cx + x1 * R * persp,
    sy: cy - y2 * R * persp,
    z: z2,
    persp,
  };
}

export function screenToLatLon(clientX, clientY, cam, R, cx, cy) {
  const fov = 3.2;
  const nx = (clientX - cx) / R;
  const ny = -(clientY - cy) / R; // normalize by R (keep aspect)
  const r2s = nx * nx + ny * ny;
  if (r2s > 1) return null;

  // Invert perspective projection via fixed-point iteration.
  // Forward: nx = x1 * persp, ny = y2 * persp, persp = fov / (fov - z2 * 0.65),
  // with x1^2 + y2^2 + z2^2 = 1 (unit sphere).
  let persp = 1.0;
  let x1 = nx, y2 = ny, z2 = 0;
  for (let i = 0; i < 6; i++) {
    const z2sq = 1 - x1 * x1 - y2 * y2;
    z2 = z2sq > 0 ? Math.sqrt(z2sq) : 0;
    persp = fov / (fov - z2 * 0.65);
    x1 = nx / persp;
    y2 = ny / persp;
  }
  const z2sq = 1 - x1 * x1 - y2 * y2;
  z2 = z2sq > 0 ? Math.sqrt(z2sq) : 0;

  // Undo rotLat rotation (around X axis)
  const cosLat = Math.cos(cam.rotLat);
  const sinLat = Math.sin(cam.rotLat);
  const y1 = y2 * cosLat + z2 * sinLat;
  const z1 = -y2 * sinLat + z2 * cosLat;

  // Undo rotLon rotation (around Y axis)
  const cosLon = Math.cos(cam.rotLon);
  const sinLon = Math.sin(cam.rotLon);
  const x = x1 * cosLon + z1 * sinLon;
  const z = -x1 * sinLon + z1 * cosLon;
  const y = y1;

  return {
    lat: Math.asin(Math.max(-1, Math.min(1, y))) / DEG,
    lon: Math.atan2(x, z) / DEG,
  };
}

export function vecLength(v) {
  return Math.hypot(v.x, v.y, v.z);
}

export function normalize(v) {
  const l = vecLength(v) || 1;
  return { x: v.x / l, y: v.y / l, z: v.z / l };
}

export function dot(a, b) {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

export function slerp(a, b, t) {
  let d = Math.max(-1, Math.min(1, dot(a, b)));
  if (d > 0.9995) {
    return normalize({
      x: a.x + (b.x - a.x) * t,
      y: a.y + (b.y - a.y) * t,
      z: a.z + (b.z - a.z) * t,
    });
  }
  if (d < -0.9995) {
    let axis = { x: -a.y, y: a.x, z: 0 };
    if (Math.hypot(axis.x, axis.y, axis.z) < 1e-4) axis = { x: 0, y: -a.z, z: a.y };
    axis = normalize(axis);
    const ang = Math.PI * t;
    const c = Math.cos(ang), s = Math.sin(ang);
    const cross = {
      x: axis.y * a.z - axis.z * a.y,
      y: axis.z * a.x - axis.x * a.z,
      z: axis.x * a.y - axis.y * a.x,
    };
    return {
      x: a.x * c + cross.x * s + axis.x * (axis.x * a.x + axis.y * a.y + axis.z * a.z) * (1 - c),
      y: a.y * c + cross.y * s + axis.y * (axis.x * a.x + axis.y * a.y + axis.z * a.z) * (1 - c),
      z: a.z * c + cross.z * s + axis.z * (axis.x * a.x + axis.y * a.y + axis.z * a.z) * (1 - c),
    };
  }
  const theta = Math.acos(d);
  const sinTheta = Math.sin(theta);
  const w1 = Math.sin((1 - t) * theta) / sinTheta;
  const w2 = Math.sin(t * theta) / sinTheta;
  return {
    x: a.x * w1 + b.x * w2,
    y: a.y * w1 + b.y * w2,
    z: a.z * w1 + b.z * w2,
  };
}

export function angularDistance(a, b) {
  return Math.acos(Math.max(-1, Math.min(1, dot(a, b))));
}

export function pointInRing(lon, lat, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0], yi = ring[i][1];
    const xj = ring[j][0], yj = ring[j][1];
    const intersect =
      (yi > lat) !== (yj > lat) &&
      lon < ((xj - xi) * (lat - yi)) / (yj - yi + 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

export function hashStr(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h);
}

export function seededRandom(seed) {
  let s = seed >>> 0;
  return function () {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

export function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

export function lerp(a, b, t) {
  return a + (b - a) * t;
}

export function easeInOutCubic(t) {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

export function flagEmoji(iso2) {
  if (!iso2 || iso2.length !== 2) return "◈";
  const A = 0x1f1e6;
  return String.fromCodePoint(
    A + iso2.toUpperCase().charCodeAt(0) - 65,
    A + iso2.toUpperCase().charCodeAt(1) - 65
  );
}

export function formatPop(n) {
  if (!n && n !== 0) return "—";
  if (n >= 1e9) return (n / 1e9).toFixed(2) + "B";
  if (n >= 1e6) return (n / 1e6).toFixed(1) + "M";
  if (n >= 1e3) return (n / 1e3).toFixed(0) + "K";
  return Math.round(n).toLocaleString();
}

export function formatMoney(n) {
  if (!n && n !== 0) return "—";
  const abs = Math.abs(n);
  if (abs >= 1e12) return "$" + (n / 1e12).toFixed(2) + "T";
  if (abs >= 1e9) return "$" + (n / 1e9).toFixed(1) + "B";
  if (abs >= 1e6) return "$" + (n / 1e6).toFixed(0) + "M";
  return "$" + Math.round(n).toLocaleString();
}

export function formatMoneyB(n) {
  return "$" + (n / 1e9).toFixed(n >= 1e12 ? 0 : 1) + "B";
}

export function formatNum(n) {
  if (!n && n !== 0) return "—";
  return Math.round(n).toLocaleString();
}

export function formatDuration(seconds) {
  const s = Math.max(0, Math.floor(seconds));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return String(m).padStart(2, "0") + ":" + String(r).padStart(2, "0");
}

export function formatDistanceKm(radians) {
  return Math.round((radians * 6371) / 100) * 100;
}
