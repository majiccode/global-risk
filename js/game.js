import {
  angularDistance,
  clamp,
  formatMoney,
  formatNum,
  formatPop,
  hashStr,
  latLonTo3D,
  slerp,
  vec3ToLatLon,
} from "./geo.js";
import { countryAtLatLon } from "./data.js";
import {
  COMMODITIES,
  RESOURCE_IDS,
  WEAPONS,
  STRIKE_WEAPON_IDS,
  CYBER_OPS,
  CYBER_OP_BY_ID,
  ESPIONAGE_OPS,
  ESPIONAGE_OP_BY_ID,
  TECH_TREE,
  TECH_BRANCHES,
  DEFAULT_RESPONSES,
} from "./sim/content.js";

export { TECH_TREE } from "./sim/content.js";

const COMMODITY_PRICE = {
  oil: 0.025e9,
  gas: 0.03e9,
  rareEarth: 0.085e9,
  uranium: 0.07e9,
  food: 0.012e9,
};

const NPC_PERSONALITIES = ["aggressive", "opportunistic", "defensive", "mercantile", "isolationist", "scientific"];

const THREAT_PRESETS = {
  low: {
    label: "Low",
    aiAggression: 0.6,
    aiCooldown: 1.45,
    playerIncome: 1.22,
    playerDefense: 1.15,
    nukeWillingness: 0.55,
    escalationDelay: 30,
  },
  standard: {
    label: "Standard",
    aiAggression: 1,
    aiCooldown: 1,
    playerIncome: 1,
    playerDefense: 1,
    nukeWillingness: 1,
    escalationDelay: 15,
  },
  high: {
    label: "High",
    aiAggression: 1.45,
    aiCooldown: 0.7,
    playerIncome: 0.86,
    playerDefense: 0.92,
    nukeWillingness: 1.45,
    escalationDelay: 5,
  },
};

const PLAYER_NATO_SHARING = new Set(["DEU", "TUR", "ITA", "BEL", "NLD"]);

function rand(min, max) {
  return min + Math.random() * (max - min);
}

function pick(arr) {
  return arr[Math.floor(Math.random() * arr.length)];
}

function initialMissiles(meta) {
  return clamp(Math.round(4 + meta.milex / 4e10), 3, 60);
}

function initialInterceptors(meta) {
  return clamp(Math.round(3 + meta.milex / 6e10), 2, 40);
}

function defenseRating(meta) {
  return clamp(0.03 + Math.log10(Math.max(1e8, meta.milex)) / 36 + (meta.nukes > 0 ? 0.09 : 0), 0.08, 0.62);
}

function aggressionRating(meta, seed) {
  const base = 0.16 + meta.powerScore / 100 + (meta.nukes > 0 ? 0.14 : 0);
  const jitter = ((seed % 100) / 100 - 0.5) * 0.16;
  return clamp(base + jitter, 0.1, 0.92);
}

export class Game {
  constructor(world, renderer, ui, audio) {
    this.world = world;
    this.renderer = renderer;
    this.ui = ui;
    this.audio = audio;
    this.countries = world.countries;
    this.countryByIso = new Map(world.countries.map((c) => [c.iso3, c]));
    this.citiesByCountry = new Map();
    for (const city of world.cities) {
      if (!this.citiesByCountry.has(city.country)) this.citiesByCountry.set(city.country, []);
      this.citiesByCountry.get(city.country).push(city);
    }
    this.worldPopulationInitial = world.worldPopulation;
    this.worldGdpInitial = world.worldGdp;
    this.reset();
  }

  reset() {
    this.started = false;
    this.over = false;
    this.victory = false;
    this.paused = false;
    this.speed = 1;
    this.time = 0;
    this.graceUntil = 0;
    this.threatKey = "standard";
    this.threat = THREAT_PRESETS.standard;
    this.playerIso = null;
    this.player = null;
    this.target = null;
    this.preview = null;
    this.missiles = [];
    this.pendingIntercepts = [];
    this.pendingRetaliations = [];
    this.events = [];
    this.tension = 0;
    this.defcon = 5;
    this.nuclearWar = false;
    this.nukesUsed = 0;
    this.missilesFired = 0;
    this.intercepts = 0;
    this.captures = 0;
    this.stats = {
      missilesFired: 0,
      missilesIntercepted: 0,
      missilesHit: 0,
      nukesUsed: 0,
      bioUsed: 0,
      cyberOps: 0,
      espionageOps: 0,
      techStolen: 0,
      tradeDealsFormed: 0,
      absorbedNations: 0,
      eventsResolved: 0,
      casualtiesInflicted: 0,
      casualtiesSuffered: 0,
      gdpLost: 0,
      gdpGained: 0,
      captures: 0,
      losses: 0,
      cyberSuccess: 0,
      cyberFailed: 0,
    };
    this.defenseZones = [];
    this.alliances = new Map();
    this.ceasefires = new Map();
    this.relations = new Map();
    this.tradeDeals = [];
    this.tradeDealId = 0;
    this.offers = [];
    this.offerId = 0;
    this.eventId = 0;
    this.aiAccumulator = 0;
    this.aiWorldTimer = rand(18, 32);
    this.aiDiploTimer = rand(7, 12);
    this.aiTradeTimer = rand(9, 14);
    this.aiCovertTimer = rand(12, 20);
    this.aiOfferTimer = rand(10, 18);
    this.coalitionTimer = rand(24, 40);
    this.defeatChecked = false;
    this.cooldowns = { conventional: 0, cruise: 0, drones: 0, hypersonic: 0, emp: 0, nuclear: 0, bio: 0 };

    for (const c of this.countries) {
      c.owner = c.iso3;
      c.sovereign = c.iso3;
      c.isAbsorbed = false;
      c.isConquered = false;
      c.integrity = 100;
      c.population = c.meta.population;
      c.gdp = c.meta.gdp;
      c.military = c.meta.militaryPersonnel;
      c.missiles = initialMissiles(c.meta);
      c.maxMissiles = Math.max(c.missiles, initialMissiles(c.meta));
      c.interceptorStock = initialInterceptors(c.meta);
      c.maxInterceptors = Math.max(c.interceptorStock, initialInterceptors(c.meta));
      c.nukes = c.meta.nukes;
      c.defense = defenseRating(c.meta);
      c.aggression = aggressionRating(c.meta, c.meta.name.length * 97 + c.iso3.charCodeAt(0) * 31);
      const seedPersonality = hashStr(c.iso3) % 100;
      c.aiPersonality = c.meta.powerScore > 40
        ? (c.meta.nukes > 0 ? "aggressive" : (seedPersonality < 32 ? "mercantile" : "opportunistic"))
        : (seedPersonality < 25 ? "defensive" : seedPersonality < 50 ? "mercantile" : seedPersonality < 65 ? "isolationist" : seedPersonality < 80 ? "scientific" : "opportunistic");
      c.hostility = 0;
      c.atWar = false;
      c.provokedByPlayerAt = null;
      c.cooldown = rand(6, 16);
      c.lastAttacker = null;
      c.isPlayer = false;
      c.relations = new Map();
      c.puppetOwner = null;
      c.stability = clamp(58 + (c.meta.powerScore || 10) * 0.45 + ((hashStr(c.iso3 + "st") % 20) - 10), 35, 95);
      c.patrons = new Map();
      c.spyNetworks = new Map();
      c.resources = { ...(c.meta.resources || { oil: 0, gas: 0, rareEarth: 0, uranium: 0, food: 0 }) };
      c.bioOutbreakUntil = 0;
      c.sabotageUntil = 0;
      // Country abilities (scale with powerScore so majors differ from minors)
      const ps = Math.max(1, c.meta.powerScore || 10);
      c.interceptBonus = clamp(0.6 + ps / 120, 0.6, 1.4);
      c.cyberPower = clamp(ps / 40, 0.3, 2.5);
      c.cyberDefense = clamp(ps / 80, 0.2, 1.5);
      c.recoveryRate = clamp(0.12 + ps / 200, 0.14, 0.32);
      c.cyberStunnedUntil = 0;
      c.integrityDamageTaken = 0;
      // Cyber effect disables (random strategic disruption)
      c.powerOutageUntil = 0;      // slower integrity recovery
      c.launchDisabledUntil = 0;    // cannot fire missiles
      c.interceptDisabledUntil = 0; // cannot intercept
      // Neighbor tracking for reactive diplomacy
      c.neighbors = [];
      c.trustTowardsPlayer = clamp(0.4 + ((hashStr(c.iso3) % 100) / 100 - 0.5) * 0.4, 0.1, 0.9);
    }
    // Compute geographic neighbors (within ~2500 km / 0.4 rad) for reactive diplomacy
    for (const c of this.countries) {
      c.neighbors = [];
      for (const other of this.countries) {
        if (other === c) continue;
        const d = angularDistance(c.center3D, other.center3D);
        if (d < 0.42) c.neighbors.push(other.iso3);
      }
    }
    for (const city of this.world.cities) {
      city.damage = 0;
      city.destroyed = false;
    }
    this.renderer.playerIso = null;
    this.renderer.scars = [];
    this.renderer.explosions = [];
    this.renderer.target = null;
    this.renderer.preview = null;
    this.renderer.autoRotate = true;
    this.renderer.flashAmount = 0;
    this.renderer.shake = 0;
  }

  start(playerIso, threatKey = "standard") {
    this.reset();
    const country = this.countryByIso.get(playerIso);
    if (!country) return;

    this.started = true;
    this.playerIso = playerIso;
    this.threatKey = threatKey;
    this.threat = THREAT_PRESETS[threatKey] || THREAT_PRESETS.standard;
    this.escalationDelay = this.threat.escalationDelay;
    country.isPlayer = true;

    const meta = country.meta;
    let nuclearCapable = meta.nukes > 0 || PLAYER_NATO_SHARING.has(playerIso);
    let nukes = meta.nukes;
    if (!nuclearCapable && PLAYER_NATO_SHARING.has(playerIso)) nuclearCapable = true;
    if (PLAYER_NATO_SHARING.has(playerIso) && nukes === 0) nukes = 20;

    const startingTreasury = clamp(meta.gdp * 0.004 + meta.milex * 0.15, 100e9, 520e9);
    const missileCost = clamp(meta.gdp * 0.0008, 3e9, 20e9);
    const nukeCost = clamp(meta.gdp * 0.004, 20e9, 150e9);
    const researchCost = clamp(meta.gdp * 0.02, 80e9, 600e9);

    const techs = {};
    for (const branch of TECH_BRANCHES) techs[branch] = { level: 0, progress: 0 };
    const stockpile = {};
    const resources = {};
    for (const cid of RESOURCE_IDS) {
      stockpile[cid] = 8;
      resources[cid] = { production: country.meta.resources?.[cid] || 0, demand: 0, net: 0 };
    }

    this.player = {
      iso3: playerIso,
      treasury: startingTreasury,
      income: 0,
      baseIncome: 0,
      tradeNet: 0,
      missiles: initialMissiles(meta),
      cruise: 2,
      drones: 0,
      hypersonic: 0,
      emp: 0,
      bio: 0,
      interceptors: initialInterceptors(meta),
      maxInterceptors: Math.max(initialInterceptors(meta), initialInterceptors(meta)),
      nukes,
      nuclearCapable,
      missileCost,
      nukeCost,
      interceptorCost: clamp(meta.gdp * 0.0006, 2e9, 15e9),
      cyberCost: clamp(meta.gdp * 0.0005, 1.5e9, 12e9),
      spyCost: clamp(meta.gdp * 0.001, 4e9, 45e9),
      cyberCapable: true,
      researchCost,
      researchActive: false,
      researchProgress: 0,
      researchTime: 60,
      researchBranch: null,
      techs,
      buildQueue: [],
      stockpile,
      resources,
      opCooldowns: { cyber: {}, spy: {} },
      investLevel: 0,
      gdpGrowthBoost: 0,
      reputation: 0.5,
      controlledPop: 0,
      controlledGdp: 0,
      controlledNations: 1,
      domination: 0,
      gdpShare: 0,
      pocketShare: 0,
      influence: 0,
    };

    this.graceUntil = 16;
    this.addEvent(
      `Command established in ${country.name}. ${nuclearCapable ? `${formatNum(nukes)} warheads at your disposal.` : "Nuclear program available for development."}`,
      "info",
      { title: "Command Online", category: "system", severity: "info" }
    );
    this.addEvent("Rival command networks are watching. Build alliances, trade, and intelligence before you strike.", "warning", {
      title: "Global Situation Report",
      category: "intel",
      severity: "warning",
    });

    this.renderer.playerIso = playerIso;
    this.renderer.autoRotate = false;
    this.renderer.target = null;
    this.renderer.preview = null;
    this.renderer.focusOn(country.centerLat, country.centerLon, 2.15);
    this.updateEconomy(0);
    this.ui?.onGameStart?.(this);
  }

  addEvent(text, type = "info", opts = {}) {
    const categoryByType = {
      capture: "diplomacy",
      nuke: "war",
      impact: "war",
      launch: "war",
      intercept: "war",
      cyber: "cyber",
      warning: "alert",
      info: "system",
    };
    const severityByType = {
      nuke: "critical",
      warning: "warning",
      cyber: "warning",
      capture: "good",
      info: "info",
    };
    const id = (this.eventId = (this.eventId || 0) + 1);
    const event = {
      id,
      time: this.time,
      text,
      title: opts.title || text,
      body: opts.body || "",
      category: opts.category || categoryByType[type] || "system",
      severity: opts.severity || severityByType[type] || "info",
      type,
      fromIso: opts.fromIso || null,
      toIso: opts.toIso || this.playerIso || null,
      responses: (opts.responses || DEFAULT_RESPONSES).map((r) => ({ ...r })),
      offerId: opts.offerId || null,
      meta: opts.meta || null,
      read: false,
      status: opts.status || "pending",
      responseResult: null,
      expiresAt: opts.expiresAt || null,
    };
    this.events.unshift(event);
    if (this.events.length > 160) this.events.length = 160;
    this.ui?.onEvent?.(event);
    return event;
  }

  emitEvent(opts) {
    return this.addEvent(opts.title || "", opts.type || "info", opts);
  }

  getEvent(id) {
    return this.events.find((e) => e.id === id) || null;
  }

  getUnreadEventCount() {
    if (!this.playerIso) return 0;
    return this.events.filter((e) => !e.read && (!e.toIso || e.toIso === this.playerIso)).length;
  }

  markEventRead(event) {
    if (event) event.read = true;
  }

  markAllEventsRead() {
    for (const e of this.events) e.read = true;
  }

  toast(text, type = "") {
    this.ui?.toast?.(text, type);
  }

  setTarget(hit) {
    if (!this.started || this.over) return;
    if (!hit || !hit.country) {
      this.target = null;
      this.preview = null;
      this.renderer.target = null;
      this.renderer.preview = null;
      this.ui?.refreshTarget?.(this);
      return;
    }
    const country = hit.country;
    this.target = {
      countryIso: country.iso3,
      lat: hit.lat,
      lon: hit.lon,
    };
    this.renderer.target = this.target;
    this.updatePreview();
    this.ui?.refreshTarget?.(this);
    this.audio?.click?.();
  }

  clearTarget() {
    this.target = null;
    this.preview = null;
    this.renderer.target = null;
    this.renderer.preview = null;
    this.ui?.refreshTarget?.(this);
  }

  updatePreview() {
    if (!this.target || !this.playerIso) {
      this.preview = null;
      this.renderer.preview = null;
      return;
    }
    const site = this.findLaunchSite(this.playerIso, this.target.lat, this.target.lon);
    this.preview = {
      fromLat: site.lat,
      fromLon: site.lon,
      toLat: this.target.lat,
      toLon: this.target.lon,
    };
    this.renderer.preview = this.preview;
  }

  findLaunchSite(ownerIso, targetLat, targetLon) {
    const owned = this.countries.filter((c) => c.owner === ownerIso);
    if (owned.length === 0) {
      const c = this.countryByIso.get(ownerIso);
      return { lat: c?.centerLat ?? 0, lon: c?.centerLon ?? 0 };
    }
    const targetVec = latLonTo3D(targetLat, targetLon);
    let best = null;
    let bestD = Infinity;
    for (const c of owned) {
      const v = latLonTo3D(c.meta.capitalLat, c.meta.capitalLon);
      const d = angularDistance(v, targetVec);
      if (d < bestD) {
        bestD = d;
        best = c;
      }
    }
    const c = best || owned[0];
    return {
      lat: c.meta.capitalLat + rand(-0.18, 0.18),
      lon: c.meta.capitalLon + rand(-0.18, 0.18),
    };
  }

  buildPath(fromVec, toVec, steps = 64) {
    const path = [];
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      path.push({
        v: slerp(fromVec, toVec, t),
        alt: Math.sin(Math.PI * t),
        t,
      });
    }
    return path;
  }

  spawnMissile({ ownerIso, isPlayer, type, targetIso, targetLat, targetLon, speedScale = 1, mirv = false, mirvIndex = 0 }) {
    const def = type === "nuke" ? WEAPONS.nuclear : WEAPONS[type] || WEAPONS.conventional;
    const site = this.findLaunchSite(ownerIso, targetLat, targetLon);
    const fromVec = latLonTo3D(site.lat, site.lon);
    const toVec = latLonTo3D(targetLat, targetLon);
    const dist = angularDistance(fromVec, toVec);
    const isNuke = type === "nuke";
    const isBio = type === "bio";
    const isEmp = type === "emp";
    const base = isNuke ? 5 + dist * 6.2 : 4 + dist * 5.1;
    const duration = (base / (def.speed || 1)) * speedScale;
    const missile = {
      id: (this.missileId = (this.missileId || 0) + 1),
      ownerIso,
      isPlayer,
      type,
      weaponId: type === "nuke" ? "nuclear" : type,
      targetIso,
      targetLat,
      targetLon,
      fromLat: site.lat,
      fromLon: site.lon,
      fromVec,
      toVec,
      path: this.buildPath(fromVec, toVec, 64),
      progress: 0,
      duration,
      dead: false,
      intercepted: false,
      detected: false,
      mirv,
      mirvIndex,
    };
    this.missiles.push(missile);
    this.stats.missilesFired += isPlayer ? 1 : 0;

    if (!isPlayer && this.defenseZones.length > 0) {
      const zoneHit = this.checkPathAgainstZones(missile.path, this.time);
      if (zoneHit) {
        missile.zoneIntercept = zoneHit;
      }
    }

    const attacker = this.countryByIso.get(ownerIso);
    const target = this.countryByIso.get(targetIso);
    if (isNuke) {
      this.audio?.nukeLaunch?.();
      if (!isPlayer) {
        this.audio?.alarm?.();
        this.toast(`☢ NUCLEAR LAUNCH DETECTED — ${attacker?.name || ownerIso} → ${target?.name || targetIso}`, "gold");
        this.addEvent(`☢ NUCLEAR LAUNCH DETECTED: ${attacker?.name || ownerIso} → ${target?.name || targetIso}`, "nuke");
      } else {
        this.addEvent(`☢ Nuclear strike ordered: ${target?.name || targetIso}`, "nuke");
      }
    } else if (isBio) {
      this.audio?.launch?.();
      this.addEvent(`☣ Biological warhead launched: ${attacker?.name || ownerIso} → ${target?.name || targetIso}`, "cyber");
      if (!isPlayer) this.toast(`☣ BIOLOGICAL ATTACK DETECTED — ${target?.name || targetIso}`, "bad");
    } else if (isEmp) {
      this.audio?.launch?.();
      this.addEvent(`◈ EMP warhead launched: ${attacker?.name || ownerIso} → ${target?.name || targetIso}`, "launch");
    } else {
      this.audio?.launch?.();
      if (isPlayer) {
        this.addEvent(`${def.name} launched: ${attacker?.name || ownerIso} → ${target?.name || targetIso}`, "launch");
      } else if (target?.owner === this.playerIso) {
        this.addEvent(`${def.name} incoming from ${attacker?.name || ownerIso} → ${target?.name || targetIso}`, "warning");
      } else if (Math.random() < 0.35) {
        this.addEvent(`${attacker?.name || ownerIso} strikes ${target?.name || targetIso}`, "launch");
      }
    }

    this.scheduleInterception(missile);
    return missile;
  }

  scheduleInterception(missile) {
    const targetCountry = this.countryByIso.get(missile.targetIso);
    if (!targetCountry) return;
    if (targetCountry.interceptDisabledUntil > this.time) return;
    let defense = targetCountry.defense * (targetCountry.interceptBonus || 1);
    if (targetCountry.owner === this.playerIso) defense *= this.threat.playerDefense;
    const def = missile.type === "nuke" ? WEAPONS.nuclear : WEAPONS[missile.type] || WEAPONS.conventional;
    const interceptMod = def.interceptMod ?? 0.95;
    let chance = defense * interceptMod;
    if (missile.isPlayer && this.player.stealthNukes && def.id === "nuclear") chance *= 0.7;
    if (missile.isPlayer && this.hasTech("weapons", 3)) chance *= 0.85;
    if (Math.random() > chance) return;
    if (targetCountry.interceptorStock < 1) return;
    const delay = rand(0.7, 2.2);
    this.pendingIntercepts.push({
      missileId: missile.id,
      defenderIso: targetCountry.iso3,
      at: this.time + delay,
    });
  }

  launchInterceptor(defenderIso, missile) {
    const defender = this.countryByIso.get(defenderIso);
    if (!defender) return;
    if (defender.interceptorStock < 1) return;
    defender.interceptorStock -= 1;
    if (defender.owner === this.playerIso && this.player && defender.iso3 === this.playerIso) {
      this.player.interceptors = defender.interceptorStock;
    }
    const site = this.findLaunchSite(defender.owner, missile.targetLat, missile.targetLon);
    const fromVec = latLonTo3D(site.lat, site.lon);
    const interceptor = {
      id: (this.missileId = (this.missileId || 0) + 1),
      ownerIso: defender.owner,
      isPlayer: defender.owner === this.playerIso,
      type: "interceptor",
      targetMissileId: missile.id,
      fromLat: site.lat,
      fromLon: site.lon,
      fromVec,
      currentVec: { ...fromVec },
      lat: site.lat,
      lon: site.lon,
      progress: 0,
      life: 0,
      dead: false,
      speed: 1.05,
      targetIso: defenderIso,
    };
    this.missiles.push(interceptor);
    this.addEvent(`Interceptor launched by ${defender.name}`, "intercept");
    this.audio?.interceptor?.();
  }

  launchPlayerStrike(type) {
    if (!this.started || this.over || this.paused) return false;
    if (!this.target) {
      this.toast("Select an enemy nation on the globe first", "bad");
      return false;
    }
    const targetCountry = this.countryByIso.get(this.target.countryIso);
    if (!targetCountry) return false;
    if (targetCountry.owner === this.playerIso) {
      this.toast("That territory is under your control", "bad");
      return false;
    }
    const weaponId = type === "nuke" ? "nuclear" : type;
    const def = WEAPONS[weaponId];
    if (!def) {
      this.toast("Unknown weapon system", "bad");
      return false;
    }
    if ((this.cooldowns[weaponId] || 0) > 0) return false;
    const p = this.player;
    if (def.requiresNuke && !p.nuclearCapable) {
      this.toast("Your nation has no nuclear capability — fund the program", "bad");
      return false;
    }
    if (def.requiresTech && !this.hasTech(def.requiresTech.branch, def.requiresTech.level)) {
      const tname = TECH_TREE[def.requiresTech.branch]?.[def.requiresTech.level]?.name || "required technology";
      this.toast(`Requires ${tname}`, "bad");
      return false;
    }
    const isNuclear = weaponId === "nuclear";
    const warheadCost = isNuclear && p.mirv ? 3 : 1;
    const stock = p[def.stockField] || 0;
    if (stock < warheadCost) {
      this.toast(`No ${def.name} available — build more`, "bad");
      return false;
    }
    p[def.stockField] = stock - warheadCost;
    if (isNuclear) this.nukesUsed += warheadCost;
    this.cooldowns[weaponId] = isNuclear ? 5.5 : weaponId === "conventional" ? 0.8 : 1.6;
    this.tension = clamp(this.tension + (isNuclear ? (p.mirv ? 18 : 9) : def.tension || 0), 0, 100);
    const launchCount = isNuclear && p.mirv ? 3 : 1;
    for (let i = 0; i < launchCount; i++) {
      const jitter = launchCount > 1 ? rand(-0.15, 0.15) : 0;
      this.spawnMissile({
        ownerIso: this.playerIso,
        isPlayer: true,
        type: def.type,
        targetIso: targetCountry.iso3,
        targetLat: this.target.lat + jitter,
        targetLon: this.target.lon + jitter,
        mirv: launchCount > 1,
        mirvIndex: i,
      });
    }
    if (isNuclear) {
      this.onPlayerNuclearLaunch(targetCountry);
    } else {
      const rel = this.getRelation(this.playerIso, targetCountry.iso3);
      rel.atWar = true;
      rel.truceUntil = 0;
      this.ceasefires.delete(this._relationKey(this.playerIso, targetCountry.iso3));
      this.adjustRelation(this.playerIso, targetCountry.iso3, -def.relationHit);
      targetCountry.hostility = clamp(targetCountry.hostility + 14 + (def.escalation || 0) * 8, 0, 100);
      targetCountry.atWar = true;
      targetCountry.provokedByPlayerAt = this.time;
      if (targetCountry.iso3 === this.playerIso) { /* unreachable */ }
      if (weaponId === "bio") {
        this.player.reputation = clamp(this.player.reputation - 0.1, 0, 1);
        this.tension = clamp(this.tension + 6, 0, 100);
      }
    }
    this.notifyNeighborsOfAttack(targetCountry);
    this.updateEconomy(0);
    return true;
  }

  onPlayerNuclearLaunch(targetCountry) {
    targetCountry.hostility = 100;
    targetCountry.atWar = true;
    targetCountry.provokedByPlayerAt = this.time;
    const retaliateDelay = rand(6 + this.escalationDelay, 12 + this.escalationDelay);
    for (const c of this.countries) {
      if (c.iso3 === this.playerIso || c.owner !== c.iso3) continue;
      if (this.isAllied(c.iso3, targetCountry.iso3)) {
        this.adjustRelation(c.iso3, targetCountry.iso3, -30);
        continue;
      }
      if (
        c.iso3 !== targetCountry.iso3 &&
        this.hasUsefulTradeWithPlayer(c.iso3) &&
        Math.random() < this.playerTradeStayOutChance(c.iso3)
      ) {
        this.adjustRelation(c.iso3, this.playerIso, -4);
        continue;
      }
      if (c.nukes > 0 || c.missiles > 0) {
        if (
          (!this.isAllied(c.iso3, this.playerIso) && !this.isCeasefire(c.iso3, this.playerIso)) ||
          c.iso3 === targetCountry.iso3
        ) {
          c.hostility = clamp(c.hostility + 26, 0, 100);
          const willing = c.iso3 === targetCountry.iso3 || (c.nukes > 0 ? Math.random() < 0.45 : Math.random() < 0.25);
          if (willing) this.scheduleRetaliation(c, retaliateDelay);
        } else {
          this.adjustRelation(c.iso3, this.playerIso, -20);
        }
      } else if (Math.random() < 0.25) {
        c.hostility = clamp(c.hostility + 8, 0, 100);
        this.adjustRelation(c.iso3, this.playerIso, -10);
      }
    }
    if (this.isAllied(this.playerIso, targetCountry.iso3)) {
      this.breakAlliance(this.playerIso, targetCountry.iso3);
    }
    this.player.reputation = clamp(this.player.reputation - 0.12, 0, 1);
    if (this.nukesUsed >= 2 || this.tension >= 82) {
      this.triggerNuclearWar();
    } else {
      this.addEvent("Global tension spikes. Nuclear powers are mobilizing.", "warning");
    }
  }

  notifyNeighborsOfAttack(targetCountry) {
    if (!this.playerIso || !targetCountry) return;
    const targetNeighbors = targetCountry.neighbors || [];
    for (const iso3 of targetNeighbors) {
      const n = this.countryByIso.get(iso3);
      if (!n || n.owner !== n.iso3 || n.iso3 === this.playerIso || n.iso3 === targetCountry.iso3) continue;
      if (this.isCeasefire(n.iso3, this.playerIso)) continue;
      if (this.isAllied(n.iso3, this.playerIso)) continue;

      // Active trade deals make a neighbour reluctant to join the retaliation
      const stayOutChance = this.playerTradeStayOutChance(n.iso3);
      if (stayOutChance > 0 && Math.random() < stayOutChance) {
        this.addEvent(
          `${n.name} stays out of the conflict, protecting its trade relationship with you.`,
          "info",
          {
            title: `${n.name} Stays Neutral`,
            body: `${n.name} values its active trade deals with you and will not join the retaliation against you.`,
            category: "diplomacy",
            severity: "info",
            fromIso: n.iso3,
            toIso: this.playerIso,
          }
        );
        continue;
      }

      const relValue = this.getRelationValue(n.iso3, this.playerIso);
      const alliedToTarget = this.isAllied(n.iso3, targetCountry.iso3);
      const relationToTarget = this.getRelationValue(n.iso3, targetCountry.iso3);
      const hostile = n.hostility > 30 || n.atWar || alliedToTarget || relValue < -15;
      const friendly = n.trustTowardsPlayer > 0.65 && n.hostility < 35 && !hostile;

      const joinChance = alliedToTarget ? 0.85 : hostile ? 0.55 : relationToTarget > 25 ? 0.4 : 0.15;
      if (Math.random() < joinChance) {
        n.atWar = true;
        n.hostility = clamp(n.hostility + 20, 0, 100);
        n.provokedByPlayerAt = this.time;
        const rel = this.getRelation(n.iso3, this.playerIso);
        rel.atWar = true;
        rel.truceUntil = 0;
        this.ceasefires.delete(this._relationKey(n.iso3, this.playerIso));
        this.adjustRelation(n.iso3, this.playerIso, -22);
        this.scheduleRetaliation(n, rand(3, 7));
        this.addEvent(`${n.name} joins the retaliation against you.`, "war", {
          title: `${n.name} Enters the War`,
          body: `${n.name} has joined the war against you following your attack on ${targetCountry.name}.`,
          category: "war",
          severity: "warning",
          fromIso: n.iso3,
          toIso: this.playerIso,
        });
        continue;
      }

      if (friendly && Math.random() < 0.25) {
        if (n.interceptorStock > 0 && this.getIncomingPlayerMissiles().length > 0) {
          n.interceptorStock -= 1;
          this.addEvent(`🤝 Neighbor ${n.name} intercepts an incoming missile for you`, "capture");
          this.toast(`${n.name} aids your defense`, "good");
        } else {
          this.player.treasury += n.meta.gdp * 0.001;
          this.addEvent(`🤝 Neighbor ${n.name} sends aid (${formatMoney(n.meta.gdp * 0.001)})`, "capture");
          this.toast(`${n.name} sends financial aid`, "good");
        }
      }
    }
  }

  pickCyberEffect() {
    const effects = [
      { label: "power grid knocked out", apply: (c) => { c.powerOutageUntil = this.time + 60; } },
      { label: "launch capabilities sabotaged", apply: (c) => { c.launchDisabledUntil = this.time + 45; } },
      { label: "interception network blinded", apply: (c) => { c.interceptDisabledUntil = this.time + 45; } },
      { label: "command systems scrambled", apply: (c) => { c.cyberStunnedUntil = this.time + 40; } },
    ];
    return pick(effects);
  }

  applyPlayerCyberEffect(label, seconds) {
    const c = this.countryByIso.get(this.playerIso);
    const effect = this.pickCyberEffect();
    if (effect.apply) effect.apply(c);
    // Cyber Defense: reduce stun/disable duration by 40%
    if (this.player.cyberDefense) {
      c.powerOutageUntil = this.time + Math.max(0, c.powerOutageUntil - this.time) * 0.6;
      c.launchDisabledUntil = this.time + Math.max(0, c.launchDisabledUntil - this.time) * 0.6;
      c.interceptDisabledUntil = this.time + Math.max(0, c.interceptDisabledUntil - this.time) * 0.6;
      c.cyberStunnedUntil = this.time + Math.max(0, c.cyberStunnedUntil - this.time) * 0.6;
    }
    c.hostility = clamp(c.hostility + 20, 0, 100);
    c.atWar = true;
  }

  scheduleRetaliation(country, delay) {
    if (!country || (country.nukes < 1 && country.missiles < 1)) return;
    this.pendingRetaliations.push({
      iso3: country.iso3,
      at: this.time + delay,
    });
  }

  /* ---------- Relations ---------- */

  _relationKey(a, b) {
    return [a, b].sort().join("|");
  }

  getRelation(a, b) {
    if (a === b) return { value: 100, trust: 1, allied: false, truceUntil: 0, atWar: false, sanctions: false };
    const key = this._relationKey(a, b);
    let rel = this.relations.get(key);
    if (!rel) {
      const ca = this.countryByIso.get(a);
      const cb = this.countryByIso.get(b);
      const h = hashStr(key);
      const sameRegion = ca && cb && ca.region === cb.region;
      const sameSub = ca && cb && ca.subregion && ca.subregion === cb.subregion;
      const value = clamp((sameSub ? 22 : sameRegion ? 12 : -4) + ((h % 71) - 35), -70, 70);
      rel = {
        value,
        trust: clamp(0.45 + value / 220, 0.05, 0.9),
        allied: false,
        truceUntil: 0,
        atWar: false,
        sanctions: false,
        spyDiscovered: false,
      };
      this.relations.set(key, rel);
    }
    return rel;
  }

  getRelationValue(a, b) {
    if (a === b) return 100;
    return this.getRelation(a, b).value;
  }

  adjustRelation(a, b, delta) {
    if (!a || !b || a === b) return;
    const rel = this.getRelation(a, b);
    rel.value = clamp(rel.value + delta, -100, 100);
    rel.trust = clamp(0.5 + rel.value / 200, 0, 1);
    return rel;
  }

  isAllied(a, b) {
    return (
      this.getRelation(a, b).allied ||
      (this.alliances.get(a) && this.alliances.get(a).has(b)) ||
      (this.alliances.get(b) && this.alliances.get(b).has(a))
    );
  }

  isCeasefire(a, b) {
    const rel = this.getRelation(a, b);
    const until = this.ceasefires.get(this._relationKey(a, b));
    return (until != null && this.time < until) || (rel.truceUntil && this.time < rel.truceUntil);
  }

  formAlliance(a, b) {
    if (!this.alliances.has(a)) this.alliances.set(a, new Set());
    if (!this.alliances.has(b)) this.alliances.set(b, new Set());
    this.alliances.get(a).add(b);
    this.alliances.get(b).add(a);
    this.ceasefires.delete(this._relationKey(a, b));
    const rel = this.getRelation(a, b);
    rel.allied = true;
    rel.truceUntil = 0;
    rel.value = clamp(rel.value + 18, -100, 100);
    rel.trust = clamp(rel.trust + 0.2, 0, 1);
    const na = this.countryByIso.get(a)?.name ?? a;
    const nb = this.countryByIso.get(b)?.name ?? b;
    this.addEvent(`🤝 Alliance formed: ${na} ↔ ${nb}`, "capture", {
      title: "Alliance Formed",
      body: `${na} and ${nb} have signed a mutual defense pact.`,
      category: "diplomacy",
      severity: "good",
      fromIso: a === this.playerIso ? b : a,
    });
  }

  breakAlliance(a, b) {
    this.alliances.get(a)?.delete(b);
    this.alliances.get(b)?.delete(a);
    const rel = this.getRelation(a, b);
    rel.allied = false;
    rel.value = clamp(rel.value - 22, -100, 100);
    const na = this.countryByIso.get(a)?.name ?? a;
    const nb = this.countryByIso.get(b)?.name ?? b;
    this.addEvent(`⚡ Alliance broken: ${na} ↔ ${nb}`, "warning", {
      title: "Alliance Broken",
      body: `${na} and ${nb} have ended their alliance.`,
      category: "diplomacy",
      severity: "good",
      fromIso: a === this.playerIso ? b : a,
    });
    this.audio?.alliance?.();
  }

  offerCeasefire(a, b, duration) {
    this.ceasefires.set(this._relationKey(a, b), this.time + duration);
    const rel = this.getRelation(a, b);
    rel.truceUntil = this.time + duration;
    rel.value = clamp(rel.value + 6, -100, 100);
    const na = this.countryByIso.get(a)?.name ?? a;
    const nb = this.countryByIso.get(b)?.name ?? b;
    this.addEvent(`🕊 Ceasefire: ${na} ↔ ${nb} (${Math.round(duration)}s)`, "capture", {
      title: "Ceasefire In Effect",
      body: `${na} and ${nb} agreed to a temporary ceasefire.`,
      category: "diplomacy",
      severity: "good",
      fromIso: a === this.playerIso ? b : a,
    });
  }

  getRelationState(a, b) {
    if (this.isAllied(a, b)) return "allied";
    if (this.isCeasefire(a, b)) return "ceasefire";
    const rel = this.getRelation(a, b);
    if (rel.atWar || rel.value < -35) return "hostile";
    return "peace";
  }

  /* ---------- Influence & absorption ---------- */

  getInfluence(patronIso, country) {
    if (!patronIso || !country) return 0;
    return country.patrons?.get(patronIso) || 0;
  }

  addInfluence(patronIso, country, delta, opts = {}) {
    if (!patronIso || !country || !country.patrons) return 0;
    if (country.iso3 === patronIso) return 0;
    if (country.owner !== country.iso3) return 0;
    if (country.iso3 === this.playerIso && patronIso !== this.playerIso) return 0;
    if (this.getRelation(patronIso, country.iso3).atWar) return 0;
    const prev = country.patrons.get(patronIso) || 0;
    let mult = 1;
    if (opts.source === "trade" && patronIso === this.playerIso && this.hasTech("industry", 3)) mult = 1.25;
    if (opts.source === "espionage" && patronIso === this.playerIso && this.hasTech("espionage", 2)) mult = 1.2;
    const next = clamp(prev + delta * mult, 0, 100);
    country.patrons.set(patronIso, next);
    if (next >= 100) this.absorbCountry(patronIso, country, opts.source || "influence");
    return next - prev;
  }

  reduceInfluence(country, delta, exceptPatronIso = null) {
    if (!country?.patrons) return;
    for (const [patron, val] of country.patrons.entries()) {
      if (patron === exceptPatronIso) continue;
      country.patrons.set(patron, clamp(val - delta, 0, 100));
    }
  }

  absorbCountry(patronIso, country, reason = "influence") {
    if (!country || !patronIso || country.owner === patronIso) return;
    const patron = this.countryByIso.get(patronIso);
    if (!patron) return;
    const wasPlayer = country.owner === this.playerIso;
    country.owner = patronIso;
    country.isAbsorbed = true;
    country.puppetOwner = patronIso;
    country.integrity = Math.max(country.integrity, 55);
    country.hostility = 0;
    country.atWar = false;
    country.cooldown = rand(10, 20);
    country.patrons.set(patronIso, 100);
    if (patronIso === this.playerIso) {
      this.stats.absorbedNations += 1;
      this.addEvent(`${country.name} is now fully dependent on your command and answers only to you.`, "capture", {
        title: `${country.name} Absorbed`,
        body: `${country.name} has been fully brought into your sphere of influence. It is now your territory.`,
        category: "diplomacy",
        severity: "good",
        fromIso: country.iso3,
      });
      this.toast(`${country.name} fully absorbed`, "good");
      this.audio?.capture?.();
    } else if (country.meta.powerScore > 25 || Math.random() < 0.35) {
      this.addEvent(`${country.name} has fallen into ${patron.name}'s sphere of influence.`, "warning", {
        title: `${country.name} Aligns with ${patron.name}`,
        body: `${patron.name} now effectively controls ${country.name}. Rival blocs are growing.`,
        category: "diplomacy",
        severity: "warning",
        fromIso: patronIso,
      });
    }
    if (wasPlayer) {
      this.stats.losses += 1;
      this.toast(`${country.name} lost to ${patron.name}`, "bad");
    }
    this.removeDealsInvolving(country.iso3, "absorption");
    this.updateEconomy(0);
    this.checkEnd();
  }

  removeDealsInvolving(iso3, reason) {
    for (const deal of this.tradeDeals) {
      if (deal.active && (deal.importerIso === iso3 || deal.exporterIso === iso3)) {
        deal.active = false;
        deal.endReason = reason;
      }
    }
  }

  /* ---------- Commodities & trade ---------- */

  hasTech(branch, level = 1) {
    return (this.player?.techs?.[branch]?.level || 0) >= level;
  }

  resourceDemandScore(country, commodity) {
    const popFactor = clamp(Math.log10(Math.max(1, country.population)) / 9.5, 0, 1);
    const gdpFactor = clamp(Math.log10(Math.max(1, country.gdp)) / 14.5, 0, 1);
    const base = { oil: 14, gas: 12, rareEarth: 6, uranium: 3, food: 16 }[commodity] || 5;
    const factor = { oil: 0.55, gas: 0.45, rareEarth: 0.28, uranium: 0.14, food: 0.72 }[commodity] || 0.3;
    return clamp(base + (popFactor * 55 + gdpFactor * 35) * factor * 0.55, 0, 95);
  }

  getCommodityRates(country) {
    const out = {};
    if (!country) return out;
    const outputMult = country.owner === this.playerIso && this.hasTech("industry", 2) ? 1.3 : 1;
    for (const cid of RESOURCE_IDS) {
      const production = (country.resources?.[cid] || 0) * outputMult;
      const demand = this.resourceDemandScore(country, cid);
      out[cid] = { production, demand, net: production - demand };
    }
    return out;
  }

  getPlayerResourceSummary() {
    if (!this.player) return [];
    const country = this.getPlayerCountry();
    const base = this.getCommodityRates(country);
    const outcomes = {};
    for (const cid of RESOURCE_IDS) outcomes[cid] = 0;
    for (const deal of this.tradeDeals) {
      if (!deal.active) continue;
      const imp = this.countryByIso.get(deal.importerIso);
      const exp = this.countryByIso.get(deal.exporterIso);
      if (!imp || !exp) continue;
      if (exp.owner === this.playerIso) outcomes[deal.commodity] -= deal.qty;
      if (imp.owner === this.playerIso) outcomes[deal.commodity] += deal.qty;
    }
    return COMMODITIES.map((c) => {
      const baseRates = base[c.id];
      const tradeAdj = outcomes[c.id];
      return {
        ...c,
        production: baseRates.production,
        demand: baseRates.demand,
        trade: tradeAdj,
        net: baseRates.net + tradeAdj,
        stock: this.player.stockpile[c.id] || 0,
        price: COMMODITY_PRICE[c.id],
      };
    });
  }

  createTradeDeal(terms, opts = {}) {
    const importer = this.countryByIso.get(terms.importerIso);
    const exporter = this.countryByIso.get(terms.exporterIso);
    if (!importer || !exporter) return null;
    const id = (this.tradeDealId = (this.tradeDealId || 0) + 1);
    const pricePerSec = terms.pricePerSec ?? terms.qty * (COMMODITY_PRICE[terms.commodity] || 0.02e9) * (terms.priceFactor ?? 1);
    const deal = {
      id,
      importerIso: terms.importerIso,
      exporterIso: terms.exporterIso,
      commodity: terms.commodity,
      qty: terms.qty,
      priceFactor: terms.priceFactor ?? 1,
      pricePerSec,
      createdAt: this.time,
      until: this.time + (terms.duration || 180),
      active: true,
      fromPlayer: !!opts.fromPlayer,
    };
    this.tradeDeals.push(deal);
    if (this.tradeDeals.length > 220) this.tradeDeals = this.tradeDeals.filter((d) => d.active);
    this.adjustRelation(terms.importerIso, terms.exporterIso, 6);
    const involvesPlayer = importer.owner === this.playerIso || exporter.owner === this.playerIso || terms.importerIso === this.playerIso || terms.exporterIso === this.playerIso;
    if (involvesPlayer) {
      this.stats.tradeDealsFormed += 1;
      const comm = COMMODITIES.find((c) => c.id === terms.commodity);
      const otherIso = terms.importerIso === this.playerIso || importer.owner === this.playerIso ? terms.exporterIso : terms.importerIso;
      const other = this.countryByIso.get(otherIso);
      const importing = terms.importerIso === this.playerIso || importer.owner === this.playerIso;
      this.addEvent(
        `Trade deal signed with ${other?.name || otherIso}: ${importing ? "import" : "export"} ${terms.qty} ${comm?.name || terms.commodity}.`,
        "capture",
        {
          title: "Trade Deal Signed",
          body: `${other?.name || otherIso} agreed to a ${terms.duration || 180}s deal. Value ${formatMoney(pricePerSec)}/s.`,
          category: "trade",
          severity: "good",
          fromIso: otherIso,
        }
      );
      this.toast(`Trade deal with ${other?.name || otherIso}`, "good");
      this.audio?.trade?.();
    }
    return deal;
  }

  getPlayerTradeWith(iso3) {
    const out = { deals: 0, valuePerSec: 0, commodities: [] };
    if (!this.playerIso || !iso3) return out;
    for (const deal of this.tradeDeals) {
      if (!deal.active || this.time >= deal.until) continue;
      const imp = this.countryByIso.get(deal.importerIso);
      const exp = this.countryByIso.get(deal.exporterIso);
      if (!imp || !exp) continue;
      const playerInvolved =
        imp.owner === this.playerIso ||
        exp.owner === this.playerIso ||
        deal.importerIso === this.playerIso ||
        deal.exporterIso === this.playerIso;
      if (!playerInvolved) continue;
      const otherInvolved =
        imp.owner === iso3 ||
        exp.owner === iso3 ||
        deal.importerIso === iso3 ||
        deal.exporterIso === iso3;
      if (!otherInvolved) continue;
      out.deals += 1;
      out.valuePerSec += deal.pricePerSec || 0;
      if (!out.commodities.includes(deal.commodity)) out.commodities.push(deal.commodity);
    }
    return out;
  }

  hasUsefulTradeWithPlayer(iso3) {
    return this.getPlayerTradeWith(iso3).deals > 0;
  }

  playerTradeStayOutChance(iso3) {
    const info = this.getPlayerTradeWith(iso3);
    if (info.deals <= 0) return 0;
    return clamp(0.55 + info.deals * 0.1 + info.valuePerSec / 8e9, 0, 0.92);
  }

  cancelTradeDeal(dealId, byIso, reason = "cancelled") {
    const deal = this.tradeDeals.find((d) => d.id === dealId && d.active);
    if (!deal) return;
    deal.active = false;
    deal.endReason = reason;
    const imp = this.countryByIso.get(deal.importerIso);
    const exp = this.countryByIso.get(deal.exporterIso);
    const involvesPlayer = byIso === this.playerIso || deal.importerIso === this.playerIso || deal.exporterIso === this.playerIso || imp?.owner === this.playerIso || exp?.owner === this.playerIso;
    if (involvesPlayer) {
      const otherIso = byIso === this.playerIso ? (deal.importerIso === this.playerIso ? deal.exporterIso : deal.importerIso) : byIso;
      const other = this.countryByIso.get(otherIso);
      this.adjustRelation(byIso, this.playerIso, -8);
      this.addEvent(`${other?.name || otherIso} has pulled out of your ${deal.commodity} trade deal.`, "warning", {
        title: "Trade Deal Cancelled",
        body: `${other?.name || otherIso} ended the ${deal.commodity} agreement${reason === "better_offer" ? " after receiving a better offer" : ""}.`,
        category: "trade",
        severity: "warning",
        fromIso: otherIso,
        responses: [
          { id: "renegotiate", label: "Offer New Terms", kind: "renegotiate_deal", dealId: deal.id },
          { id: "accept_cancel", label: "Accept", kind: "ack" },
          { id: "condemn", label: "Condemn", kind: "condemn", iso: otherIso },
        ],
      });
      this.toast(`${other?.name || otherIso} pulled out of trade deal`, "bad");
    }
  }

  updateTradeDeals(dt) {
    if (!this.player) return;
    let tradeNet = 0;
    for (const deal of this.tradeDeals) {
      if (!deal.active) continue;
      if (this.time >= deal.until) {
        deal.active = false;
        deal.endReason = "expired";
        if (deal.importerIso === this.playerIso || deal.exporterIso === this.playerIso) {
          this.toast(`Trade deal expired: ${deal.commodity}`, "");
        }
        continue;
      }
      const imp = this.countryByIso.get(deal.importerIso);
      const exp = this.countryByIso.get(deal.exporterIso);
      if (!imp || !exp) { deal.active = false; continue; }
      const rateScale = 0.003;
      const flow = deal.qty * rateScale * dt;
      const price = deal.pricePerSec * dt;
      const impPatron = imp.owner;
      const expPatron = exp.owner;
      const playerImports = imp.owner === this.playerIso;
      const playerExports = exp.owner === this.playerIso;
      if (playerImports && !playerExports) {
        this.player.stockpile[deal.commodity] = clamp((this.player.stockpile[deal.commodity] || 0) + flow, 0, 999);
        tradeNet -= deal.pricePerSec;
        this.addInfluence(expPatron, imp, 0.012 * deal.qty * dt, { source: "trade" });
        this.addInfluence(impPatron, exp, 0.004 * deal.qty * dt, { source: "trade" });
      } else if (playerExports && !playerImports) {
        this.player.stockpile[deal.commodity] = clamp((this.player.stockpile[deal.commodity] || 0) - flow, 0, 999);
        tradeNet += deal.pricePerSec;
        this.addInfluence(expPatron, imp, 0.012 * deal.qty * dt, { source: "trade" });
        this.addInfluence(impPatron, exp, 0.004 * deal.qty * dt, { source: "trade" });
      } else if (!playerImports && !playerExports) {
        this.addInfluence(expPatron, imp, 0.008 * deal.qty * dt, { source: "trade" });
        this.addInfluence(impPatron, exp, 0.003 * deal.qty * dt, { source: "trade" });
      }
      if (dt > 0) this.adjustRelation(impPatron, expPatron, 0.004 * dt);
    }
    this.player.tradeNet = tradeNet;
  }

  /* ---------- Offers ---------- */

  offerResponsesFor(offer) {
    const t = offer.type;
    if (t === "trade") {
      return [
        { id: "accept", label: "Accept Deal", kind: "accept" },
        { id: "decline", label: "Decline", kind: "decline" },
        { id: "counter", label: "Counteroffer", kind: "counter" },
        { id: "defer", label: "Defer", kind: "defer" },
      ];
    }
    if (t === "alliance" || t === "truce" || t === "peace") {
      const label = t === "alliance" ? "Accept Alliance" : t === "peace" ? "Accept Peace" : "Accept Truce";
      return [
        { id: "accept", label, kind: "accept" },
        { id: "decline", label: "Decline", kind: "decline" },
        { id: "defer", label: "Defer", kind: "defer" },
      ];
    }
    if (t === "aid") {
      if (offer.terms.direction === "request") {
        return [
          { id: "accept", label: "Send Aid", kind: "accept" },
          { id: "decline", label: "Refuse", kind: "decline" },
          { id: "negotiate", label: "Negotiate Amount", kind: "counter" },
          { id: "defer", label: "Defer", kind: "defer" },
        ];
      }
      return [
        { id: "accept", label: "Accept Aid", kind: "accept" },
        { id: "decline", label: "Decline", kind: "decline" },
        { id: "defer", label: "Defer", kind: "defer" },
      ];
    }
    if (t === "threat") {
      return [
        { id: "comply", label: "Comply", kind: "accept" },
        { id: "defy", label: "Defy", kind: "decline" },
        { id: "negotiate", label: "Negotiate", kind: "counter" },
        { id: "defer", label: "Defer", kind: "defer" },
      ];
    }
    if (t === "help") {
      return [
        { id: "accept", label: "Help Them", kind: "accept" },
        { id: "decline", label: "Stay Out", kind: "decline" },
        { id: "defer", label: "Decide Later", kind: "defer" },
      ];
    }
    return [
      { id: "accept", label: "Accept", kind: "accept" },
      { id: "decline", label: "Decline", kind: "decline" },
      { id: "defer", label: "Defer", kind: "defer" },
    ];
  }

  describeOffer(offer) {
    const from = this.countryByIso.get(offer.fromIso);
    const to = this.countryByIso.get(offer.toIso);
    const fromName = from?.name || offer.fromIso;
    const toName = to?.name || offer.toIso;
    const t = offer.type;
    if (t === "trade") {
      const comm = COMMODITIES.find((c) => c.id === offer.terms.commodity);
      const imp = this.countryByIso.get(offer.terms.importerIso);
      const exp = this.countryByIso.get(offer.terms.exporterIso);
      const impName = imp?.name || offer.terms.importerIso;
      const expName = exp?.name || offer.terms.exporterIso;
      return {
        title: `Trade Proposal from ${fromName}`,
        body: `${impName} imports ${offer.terms.qty} ${comm?.name || offer.terms.commodity} from ${expName} for ${formatMoney(offer.terms.pricePerSec)}/s over ${offer.terms.duration}s.`,
        category: "offer",
        severity: "info",
      };
    }
    if (t === "alliance") {
      return { title: `Alliance Proposal from ${fromName}`, body: `${fromName} proposes a mutual defense pact with ${toName}.`, category: "offer", severity: "info" };
    }
    if (t === "truce") {
      return { title: `Truce Offer from ${fromName}`, body: `${fromName} proposes a non-aggression truce.`, category: "offer", severity: "info" };
    }
    if (t === "peace") {
      return { title: `Peace Offer from ${fromName}`, body: `${fromName} is offering a ceasefire to end hostilities.`, category: "offer", severity: "info" };
    }
    if (t === "aid") {
      const amount = formatMoney(offer.terms.amount || 0);
      if (offer.terms.direction === "request") {
        return { title: `Aid Request from ${fromName}`, body: `${fromName} requests ${amount} in financial aid.`, category: "offer", severity: "info" };
      }
      return { title: `Aid Offer from ${fromName}`, body: `${fromName} is offering ${amount} in financial aid.`, category: "offer", severity: "good" };
    }
    if (t === "threat") {
      return { title: `Ultimatum from ${fromName}`, body: offer.terms.message || `${fromName} demands ${formatMoney(offer.terms.demand || 0)} or faces consequences.`, category: "threat", severity: "critical" };
    }
    if (t === "help") {
      const attacker = this.countryByIso.get(offer.terms.attackerIso);
      const attackerName = attacker?.name || offer.terms.attackerIso;
      return {
        title: `Call for Help from ${fromName}`,
        body: `${fromName} is under attack by ${attackerName} and asks you to join the fight. Joining means war with ${attackerName}; staying out preserves your neutrality.`,
        category: "diplomacy",
        severity: "critical",
      };
    }
    return { title: `Proposal from ${fromName}`, body: `${fromName} has sent a diplomatic proposal to ${toName}.`, category: "offer", severity: "info" };
  }

  createOffer({ fromIso, toIso, type, terms = {}, duration = 45, title = null, body = null, expireAt = null }) {
    const id = (this.offerId = (this.offerId || 0) + 1);
    const offer = {
      id,
      fromIso,
      toIso,
      type,
      terms: { ...terms },
      createdAt: this.time,
      expiresAt: expireAt != null ? expireAt : this.time + duration,
      status: "pending",
      decideAt: fromIso === this.playerIso ? this.time + rand(2.5, 6) : null,
      eventId: null,
      counterCount: terms.counterCount || 0,
    };
    this.offers.push(offer);
    if (toIso === this.playerIso) {
      const desc = this.describeOffer(offer);
      const event = this.addEvent(desc.title, "info", {
        title: title || desc.title,
        body: body || desc.body,
        category: desc.category,
        severity: desc.severity,
        fromIso,
        toIso,
        offerId: offer.id,
        responses: this.offerResponsesFor(offer),
        expiresAt: offer.expiresAt,
      });
      offer.eventId = event.id;
      this.toast(desc.title, desc.severity === "critical" ? "bad" : "gold");
      this.audio?.alarm?.();
      this.audio?.ensure?.();
    } else if (fromIso === this.playerIso) {
      const to = this.countryByIso.get(toIso);
      this.addEvent(`Proposal sent to ${to?.name || toIso}. Awaiting response.`, "info", {
        title: `Proposal sent to ${to?.name || toIso}`,
        body: `Your ${type} proposal is being considered.`,
        category: "diplomacy",
        severity: "info",
        fromIso: toIso,
        toIso: this.playerIso,
      });
    }
    if (this.offers.length > 200) {
      this.offers = this.offers.filter((o) => o.status === "pending" || o.status === "deferred");
    }
    return offer;
  }

  resolveEventForOffer(offer, status, message) {
    const ev = offer.eventId ? this.getEvent(offer.eventId) : null;
    if (ev) {
      ev.status = status;
      ev.responseResult = message;
    }
  }

  applyOffer(offer) {
    const { fromIso, toIso, type, terms } = offer;
    const from = this.countryByIso.get(fromIso);
    const to = this.countryByIso.get(toIso);
    if (type === "alliance") {
      this.formAlliance(fromIso, toIso);
      this.adjustRelation(fromIso, toIso, 18);
      if (fromIso === this.playerIso && to) this.addInfluence(this.playerIso, to, 8, { source: "alliance" });
      if (toIso === this.playerIso && from) this.addInfluence(this.playerIso, from, 8, { source: "alliance" });
    } else if (type === "truce") {
      this.offerCeasefire(fromIso, toIso, terms.duration || 150);
    } else if (type === "peace") {
      this.offerCeasefire(fromIso, toIso, terms.duration || 200);
      if (from) { from.hostility = 0; from.atWar = false; }
      if (to) { to.hostility = 0; to.atWar = false; }
      this.adjustRelation(fromIso, toIso, 14);
    } else if (type === "trade") {
      this.createTradeDeal(terms, { fromPlayer: fromIso === this.playerIso });
    } else if (type === "aid") {
      const amount = terms.amount || 0;
      if (terms.direction === "request") {
        if (fromIso === this.playerIso) {
          this.player.treasury = Math.max(0, this.player.treasury - amount);
          if (to) { to.gdp += amount * 0.2; this.addInfluence(this.playerIso, to, 10, { source: "aid" }); }
        } else {
          this.player.treasury = Math.max(0, this.player.treasury - amount);
          if (from) this.addInfluence(this.playerIso, from, 10, { source: "aid" });
        }
        this.adjustRelation(fromIso, toIso, 10);
      } else {
        this.player.treasury += amount;
        if (fromIso === this.playerIso && to) {
          to.gdp = Math.max(1e8, to.gdp - amount * 0.1);
          this.adjustRelation(fromIso, toIso, 6);
        } else if (toIso === this.playerIso && from) {
          from.gdp = Math.max(1e8, from.gdp - amount * 0.1);
          this.adjustRelation(fromIso, toIso, 8);
        }
      }
    } else if (type === "threat") {
      const demand = terms.demand || 0;
      this.player.treasury = Math.max(0, this.player.treasury - demand);
      this.adjustRelation(fromIso, toIso, 4);
    } else if (type === "help") {
      const attackerIso = terms.attackerIso;
      const attacker = this.countryByIso.get(attackerIso);
      if (attacker && attackerIso !== this.playerIso) {
        const rel = this.getRelation(this.playerIso, attackerIso);
        rel.atWar = true;
        rel.truceUntil = 0;
        this.ceasefires.delete(this._relationKey(this.playerIso, attackerIso));
        this.adjustRelation(this.playerIso, attackerIso, -35);
        attacker.hostility = clamp(attacker.hostility + 30, 0, 100);
        attacker.atWar = true;
        this.scheduleRetaliation(attacker, rand(3, 7));
      }
      if (fromIso) {
        this.adjustRelation(fromIso, this.playerIso, 18);
        this.addInfluence(this.playerIso, fromIso, 10, { source: "alliance" });
      }
      this.addEvent(`${from?.name || fromIso} welcomes your support against ${attacker?.name || attackerIso}.`, "capture", {
        title: "Alliance Honored",
        body: `You joined ${from?.name || fromIso} in its war against ${attacker?.name || attackerIso}.`,
        category: "diplomacy",
        severity: "good",
        fromIso,
        toIso: attackerIso,
      });
    }
  }

  respondToOffer(offer, responseId) {
    if (!offer) return { ok: false, message: "Offer no longer exists." };
    if (offer.status === "accepted" || offer.status === "declined" || offer.status === "expired" || offer.status === "countered") {
      return { ok: false, message: `Offer already ${offer.status}.` };
    }
    if (responseId === "defer") {
      offer.status = "deferred";
      offer.expiresAt = this.time + 25;
      return { ok: true, message: "Deferred — offer remains open for 25s." };
    }
    if (responseId === "decline" || responseId === "refuse") {
      offer.status = "declined";
      if (offer.type === "help") {
        this.adjustRelation(offer.fromIso, offer.toIso, -10);
        return { ok: true, message: "You stayed out of the conflict." };
      }
      this.adjustRelation(offer.fromIso, offer.toIso, -2);
      return { ok: true, message: "Offer declined." };
    }
    if (responseId === "defy") {
      offer.status = "declined";
      const from = this.countryByIso.get(offer.fromIso);
      if (from) {
        from.hostility = clamp(from.hostility + 30, 0, 100);
        from.atWar = true;
        from.provokedByPlayerAt = this.time;
        this.adjustRelation(offer.fromIso, offer.toIso, -30);
        this.getRelation(offer.fromIso, offer.toIso).atWar = true;
      }
      return { ok: true, message: `You defied ${from?.name || offer.fromIso}. Relations collapse.` };
    }
    if (responseId === "counter" || responseId === "negotiate") {
      if (offer.type === "trade") {
        if (offer.counterCount >= 1) return { ok: false, message: "No further counteroffers will be considered." };
        const terms = { ...offer.terms };
        const playerIsImporter = terms.importerIso === this.playerIso || this.countryByIso.get(terms.importerIso)?.owner === this.playerIso;
        terms.priceFactor = (terms.priceFactor ?? 1) * (playerIsImporter ? 0.88 : 1.12);
        terms.pricePerSec = terms.qty * (COMMODITY_PRICE[terms.commodity] || 0.02e9) * terms.priceFactor;
        terms.counterCount = offer.counterCount + 1;
        offer.status = "countered";
        this.createOffer({
          fromIso: this.playerIso,
          toIso: offer.fromIso,
          type: "trade",
          terms,
          duration: 45,
        });
        this.adjustRelation(offer.fromIso, this.playerIso, -2);
        return { ok: true, message: "Counteroffer sent." };
      }
      if (offer.type === "threat") {
        const from = this.countryByIso.get(offer.fromIso);
        const demanded = (offer.terms.demand || 0) * 0.55;
        if (Math.random() < 0.68 || this.getRelationValue(offer.fromIso, this.playerIso) > -40) {
          offer.terms.demand = demanded;
          this.player.treasury = Math.max(0, this.player.treasury - demanded);
          offer.status = "accepted";
          this.adjustRelation(offer.fromIso, this.playerIso, 6);
          return { ok: true, message: `Negotiated down to ${formatMoney(demanded)}.` };
        }
        offer.status = "declined";
        if (from) { from.hostility = clamp(from.hostility + 18, 0, 100); from.atWar = true; }
        this.adjustRelation(offer.fromIso, this.playerIso, -18);
        return { ok: true, message: `${from?.name || offer.fromIso} rejected your counteroffer.` };
      }
      if (offer.type === "aid" && offer.terms.direction === "request") {
        const half = (offer.terms.amount || 0) * 0.5;
        this.player.treasury = Math.max(0, this.player.treasury - half);
        const from = this.countryByIso.get(offer.fromIso);
        if (from) { from.gdp += half * 0.2; this.addInfluence(this.playerIso, from, 6, { source: "aid" }); }
        offer.status = "accepted";
        this.adjustRelation(offer.fromIso, this.playerIso, 6);
        return { ok: true, message: `Agreed to send ${formatMoney(half)} in aid.` };
      }
      return { ok: false, message: "No counteroffer available for this proposal." };
    }
    // accept / comply
    if (responseId === "accept" || responseId === "comply") {
      this.applyOffer(offer);
      offer.status = "accepted";
      if (offer.type === "help") {
        const attackerIso = offer.terms?.attackerIso;
        const attacker = this.countryByIso.get(attackerIso);
        return { ok: true, message: `You joined ${this.countryByIso.get(offer.fromIso)?.name || offer.fromIso} against ${attacker?.name || attackerIso}.` };
      }
      return { ok: true, message: "Offer accepted." };
    }
    return { ok: false, message: "Unknown response." };
  }

  respondToEvent(eventId, responseId) {
    const ev = this.getEvent(eventId);
    if (!ev) return { ok: false, message: "Event not found." };
    ev.read = true;
    if (ev.status && ["accepted", "declined", "expired", "acknowledged"].includes(ev.status)) {
      return { ok: false, message: `Event already ${ev.status}.` };
    }
    if (ev.offerId) {
      const offer = this.offers.find((o) => o.id === ev.offerId);
      const outcome = this.respondToOffer(offer, responseId);
      if (outcome.ok) {
        this.stats.eventsResolved += 1;
        ev.status = offer.status === "deferred" ? "deferred" : offer.status === "accepted" ? "accepted" : offer.status === "declined" ? "declined" : offer.status === "countered" ? "acknowledged" : "acknowledged";
        ev.responseResult = outcome.message;
        this.ui?.refreshEvents?.();
      }
      return outcome;
    }
    // Non-offer actionable events
    const meta = ev.meta || {};
    if (responseId === "ack") {
      ev.status = "acknowledged";
      ev.responseResult = meta.ackMessage || "Acknowledged.";
      this.stats.eventsResolved += 1;
      this.ui?.refreshEvents?.();
      return { ok: true, message: ev.responseResult };
    }
    if (meta.action === "cyber_alert") {
      const fromIso = ev.fromIso;
      if (responseId === "sanction" || responseId === "attribute") {
        this.adjustRelation(this.playerIso, fromIso, -25);
        this.getRelation(this.playerIso, fromIso).sanctions = true;
        ev.status = "acknowledged";
        ev.responseResult = `Attributed attack to ${this.countryByIso.get(fromIso)?.name || fromIso} and imposed sanctions.`;
      } else if (responseId === "retaliate") {
        const res = this.launchCyberOp(fromIso, meta.op || "military", { free: true });
        ev.status = "acknowledged";
        ev.responseResult = res.ok ? `Cyber retaliation launched against ${this.countryByIso.get(fromIso)?.name || fromIso}.` : res.message;
      } else if (responseId === "fortify") {
        const c = this.getPlayerCountry();
        if (c) c.cyberDefense = clamp((c.cyberDefense || 1) + 0.3, 0, 3);
        ev.status = "acknowledged";
        ev.responseResult = "Cyber defenses hardened.";
      } else {
        ev.status = "acknowledged";
        ev.responseResult = "No action taken.";
      }
      this.stats.eventsResolved += 1;
      this.ui?.refreshEvents?.();
      return { ok: true, message: ev.responseResult };
    }
    if (meta.action === "espionage_alert") {
      const fromIso = ev.fromIso;
      if (responseId === "expel") {
        const pc = this.getPlayerCountry();
        pc?.spyNetworks?.delete(fromIso);
        const from = this.countryByIso.get(fromIso);
        from?.spyNetworks?.delete(this.playerIso);
        this.adjustRelation(this.playerIso, fromIso, -18);
        ev.status = "acknowledged";
        ev.responseResult = "Foreign agents expelled and network dismantled.";
      } else if (responseId === "sanction") {
        this.adjustRelation(this.playerIso, fromIso, -25);
        this.getRelation(this.playerIso, fromIso).sanctions = true;
        ev.status = "acknowledged";
        ev.responseResult = "Diplomatic sanctions imposed.";
      } else {
        ev.status = "acknowledged";
        ev.responseResult = "Ignored the espionage report.";
      }
      this.stats.eventsResolved += 1;
      this.ui?.refreshEvents?.();
      return { ok: true, message: ev.responseResult };
    }
    if (ev.category === "trade" && responseId === "renegotiate") {
      const dealInfo = meta.deal || null;
      if (dealInfo || meta.dealId) {
        const targetIso = ev.fromIso;
        if (targetIso) this.proposeTradeDeal(targetIso, meta.commodity || "oil", meta.direction || "import", meta.qty || 20);
      }
      ev.status = "acknowledged";
      ev.responseResult = "New trade offer sent.";
      this.stats.eventsResolved += 1;
      this.ui?.refreshEvents?.();
      return { ok: true, message: ev.responseResult };
    }
    if (responseId === "condemn") {
      const targetIso = ev.fromIso || meta.iso;
      if (targetIso) this.adjustRelation(this.playerIso, targetIso, -15);
      ev.status = "acknowledged";
      ev.responseResult = "Publicly condemned.";
      this.stats.eventsResolved += 1;
      this.ui?.refreshEvents?.();
      return { ok: true, message: ev.responseResult };
    }
    ev.status = "acknowledged";
    ev.responseResult = "Noted.";
    this.stats.eventsResolved += 1;
    this.ui?.refreshEvents?.();
    return { ok: true, message: "Noted." };
  }

  evaluateTradeOffer(offer) {
    const t = offer.terms;
    const imp = this.countryByIso.get(t.importerIso);
    const exp = this.countryByIso.get(t.exporterIso);
    if (!imp || !exp) return { accept: false, reason: "invalid" };
    const aiCountry = offer.fromIso === this.playerIso ? this.countryByIso.get(offer.toIso) : this.countryByIso.get(offer.fromIso);
    if (!aiCountry) return { accept: false };
    const aiIsExporter = exp.owner === aiCountry.iso3 || exp.iso3 === aiCountry.iso3;
    const aiIsImporter = imp.owner === aiCountry.iso3 || imp.iso3 === aiCountry.iso3;
    const rel = this.getRelation(offer.fromIso, offer.toIso);
    if (rel.atWar || this.getRelation(offer.fromIso, offer.toIso).allied === false && rel.value < -45) return { accept: false, reason: "hostile" };
    const aiRates = this.getCommodityRates(aiCountry)[t.commodity];
    const priceFactor = t.priceFactor ?? 1;
    let score = (rel.value / 100) * 0.5;
    const archetype = aiCountry.aiPersonality;
    if (archetype === "mercantile") score += 0.2;
    if (archetype === "isolationist") score -= 0.2;
    if (aiIsExporter) {
      if (aiRates.net > 8) score += 0.25;
      else score -= 0.25;
      score += (priceFactor - 1) * 1.4;
    } else if (aiIsImporter) {
      if (aiRates.net < -8) score += 0.25;
      else score -= 0.1;
      score -= (priceFactor - 1) * 1.4;
    }
    if (this.hasTech("industry", 3)) score += 0.03;
    if (this.player.reputation > 0.6) score += 0.08;
    if (this.player.reputation < 0.3) score -= 0.1;
    const roll = score + rand(-0.12, 0.12);
    if (roll > 0.05) return { accept: true };
    if (roll > -0.35 && offer.counterCount < 1) {
      const terms = { ...t };
      if (aiIsExporter) terms.priceFactor = (priceFactor ?? 1) * 1.18;
      else terms.priceFactor = (priceFactor ?? 1) * 0.9;
      terms.pricePerSec = terms.qty * (COMMODITY_PRICE[terms.commodity] || 0.02e9) * terms.priceFactor;
      terms.counterCount = offer.counterCount + 1;
      return { accept: false, counter: terms };
    }
    return { accept: false, reason: "declined" };
  }

  evaluateDiplomacyOffer(offer) {
    const aiIso = offer.fromIso === this.playerIso ? offer.toIso : offer.fromIso;
    const ai = this.countryByIso.get(aiIso);
    if (!ai) return { accept: false };
    const rel = this.getRelation(offer.fromIso, offer.toIso);
    if (offer.type === "alliance") {
      if (rel.atWar || rel.value < -10) return { accept: false };
      let score = rel.value / 100 + (this.player.reputation - 0.5) * 0.5 + (this.player.domination || 0) * 0.3;
      if (ai.aiPersonality === "aggressive") score += 0.05;
      if (ai.aiPersonality === "isolationist") score -= 0.3;
      if (ai.aiPersonality === "mercantile") score += 0.15;
      if (this.player.influence?.[aiIso]) score += this.player.influence[aiIso] * 0.01;
      return { accept: score + rand(-0.12, 0.12) > 0.12 };
    }
    if (offer.type === "truce") {
      return { accept: rel.value > -55 && !this.isAllied(offer.fromIso, offer.toIso) ? Math.random() < 0.8 : false };
    }
    if (offer.type === "peace") {
      const aiAtWar = ai.atWar || rel.atWar;
      const weak = ai.integrity < 65 || ai.hostility < 55;
      return { accept: aiAtWar ? weak || Math.random() < 0.65 : rel.value > -40 };
    }
    if (offer.type === "trade") {
      return this.evaluateTradeOffer(offer);
    }
    return { accept: false };
  }

  updateOffers(dt) {
    for (const offer of this.offers) {
      if (offer.fromIso === this.playerIso && offer.status === "pending" && offer.decideAt && this.time >= offer.decideAt) {
        const aiIso = offer.toIso;
        const ai = this.countryByIso.get(aiIso);
        if (!ai) { offer.status = "expired"; continue; }
        let decision;
        if (offer.type === "trade") decision = this.evaluateTradeOffer(offer);
        else if (offer.type === "aid") {
          decision = { accept: this.getRelationValue(offer.fromIso, offer.toIso) > -20 || ai.aiPersonality === "mercantile" };
        } else if (offer.type === "threat") {
          decision = { accept: this.player.domination > 0.35 || ai.meta.powerScore < 25 };
        } else decision = this.evaluateDiplomacyOffer(offer);
        if (decision.accept) {
          offer.status = "accepted";
          this.applyOffer(offer);
          this.emitEvent({
            title: `${ai.name} accepted your ${offer.type} proposal`,
            body: `${ai.name} agreed to your terms.`,
            category: "diplomacy",
            severity: "good",
            fromIso: aiIso,
            responses: DEFAULT_RESPONSES,
          });
          this.toast(`${ai.name} accepted your proposal`, "good");
        } else if (decision.counter && offer.type === "trade") {
          offer.status = "countered";
          const counter = { ...decision.counter };
          this.createOffer({ fromIso: aiIso, toIso: this.playerIso, type: "trade", terms: counter, duration: 45 });
          this.emitEvent({
            title: `${ai.name} sent a counteroffer`,
            body: `${ai.name} rejected the original price but proposed revised trade terms.`,
            category: "trade",
            severity: "info",
            fromIso: aiIso,
            responses: DEFAULT_RESPONSES,
          });
        } else {
          offer.status = "declined";
          this.adjustRelation(offer.fromIso, offer.toIso, -2);
          this.emitEvent({
            title: `${ai.name} rejected your ${offer.type} proposal`,
            body: decision.reason === "hostile" ? `${ai.name} refuses to deal with you while relations are hostile.` : `${ai.name} declined your proposal.`,
            category: "diplomacy",
            severity: "warning",
            fromIso: aiIso,
            responses: DEFAULT_RESPONSES,
          });
          this.toast(`${ai.name} rejected your proposal`, "bad");
        }
      }
      if (offer.toIso === this.playerIso && (offer.status === "pending" || offer.status === "deferred") && this.time >= offer.expiresAt) {
        offer.status = "expired";
        const ev = offer.eventId ? this.getEvent(offer.eventId) : null;
        if (ev) {
          ev.status = "expired";
          ev.responseResult = "Offer expired without a response.";
          ev.read = false;
        }
        this.toast("A diplomatic offer expired", "");
      }
    }
    if (this.offers.length > 120) {
      this.offers = this.offers.filter((o) => o.status === "pending" || o.status === "deferred");
    }
  }

  /* ---------- Player diplomatic actions ---------- */

  proposeAlliance(targetIso) {
    if (!this.started || this.over) return;
    const target = this.countryByIso.get(targetIso);
    if (!target || target.owner === this.playerIso) return;
    if (this.isAllied(this.playerIso, targetIso)) { this.toast("Already allied", "bad"); return; }
    this.createOffer({ fromIso: this.playerIso, toIso: targetIso, type: "alliance", duration: 40 });
    this.audio?.click?.();
    return true;
  }

  proposeTruce(targetIso) {
    if (!this.started || this.over) return;
    const target = this.countryByIso.get(targetIso);
    if (!target || target.owner === this.playerIso) return;
    this.createOffer({ fromIso: this.playerIso, toIso: targetIso, type: "truce", terms: { duration: 150 }, duration: 40 });
  }

  proposePeace(targetIso) {
    if (!this.started || this.over) return;
    const target = this.countryByIso.get(targetIso);
    if (!target || target.owner === this.playerIso) return;
    this.createOffer({ fromIso: this.playerIso, toIso: targetIso, type: "peace", terms: { duration: 200 }, duration: 40 });
  }

  sendAid(targetIso, amount = null) {
    if (!this.started || this.over || !this.player) return;
    const target = this.countryByIso.get(targetIso);
    if (!target || target.owner === this.playerIso) return;
    const aid = amount || clamp(this.player.treasury * 0.04, 5e9, 60e9);
    if (this.player.treasury < aid) { this.toast("Insufficient treasury for aid", "bad"); return; }
    this.player.treasury -= aid;
    target.gdp += aid * 0.25;
    this.adjustRelation(this.playerIso, targetIso, 12);
    this.addInfluence(this.playerIso, target, 12, { source: "aid" });
    this.addEvent(`You sent ${formatMoney(aid)} in aid to ${target.name}. Influence grows.`, "capture", {
      title: `Aid Sent to ${target.name}`,
      body: `${formatMoney(aid)} delivered. ${target.name} moves further into your sphere.`,
      category: "diplomacy",
      severity: "good",
      fromIso: targetIso,
    });
    this.toast(`Aid sent to ${target.name}`, "good");
    this.audio?.build?.();
  }

  demandTribute(targetIso) {
    if (!this.started || this.over || !this.player) return;
    const target = this.countryByIso.get(targetIso);
    if (!target || target.owner === this.playerIso) return;
    const player = this.getPlayerCountry();
    const stronger = player.meta.powerScore > target.meta.powerScore * 1.15 || this.getInfluence(this.playerIso, target) > 40;
    const rel = this.getRelation(this.playerIso, targetIso);
    if (target.atWar || rel.value < -30) { this.toast(`${target.name} would never pay tribute`, "bad"); return; }
    if (!stronger && Math.random() < 0.7) {
      this.adjustRelation(this.playerIso, targetIso, -12);
      this.emitEvent({
        title: `${target.name} rejects your tribute demand`,
        body: `${target.name} is not intimidated and relations worsen.`,
        category: "threat",
        severity: "warning",
        fromIso: targetIso,
        responses: DEFAULT_RESPONSES,
      });
      return;
    }
    const amount = clamp(target.gdp * 0.015, 2e9, 40e9);
    this.player.treasury += amount;
    target.gdp = Math.max(1e8, target.gdp - amount * 0.5);
    target.stability = clamp(target.stability - 6, 0, 100);
    this.adjustRelation(this.playerIso, targetIso, -16);
    this.addInfluence(this.playerIso, target, 4, { source: "tribute" });
    this.emitEvent({
      title: `${target.name} pays tribute`,
      body: `${target.name} transferred ${formatMoney(amount)} under pressure. Relations cool.`,
      category: "diplomacy",
      severity: "info",
      fromIso: targetIso,
      responses: DEFAULT_RESPONSES,
    });
    this.toast(`Tribute received: ${formatMoney(amount)}`, "gold");
  }

  proposeTradeDeal(targetIso, commodity = "oil", direction = "import", qty = 20, priceFactor = null, duration = 180) {
    if (!this.started || this.over || !this.player) return null;
    const target = this.countryByIso.get(targetIso);
    if (!target || target.owner === this.playerIso) return null;
    if (!RESOURCE_IDS.includes(commodity)) commodity = "oil";
    const importerIso = direction === "import" ? this.playerIso : targetIso;
    const exporterIso = direction === "import" ? targetIso : this.playerIso;
    if (importerIso === exporterIso) return null;
    const pf = priceFactor ?? (direction === "import" ? 1.1 : 0.95);
    const terms = {
      importerIso,
      exporterIso,
      commodity,
      qty,
      priceFactor: pf,
      pricePerSec: qty * (COMMODITY_PRICE[commodity] || 0.02e9) * pf,
      duration,
      counterCount: 0,
    };
    return this.createOffer({ fromIso: this.playerIso, toIso: targetIso, type: "trade", terms, duration: 45 });
  }

  /* ---------- Cyber operations ---------- */

  launchCyberOp(targetIso, opId = "grid", opts = {}) {
    if (!this.started || this.over || !this.player) return { ok: false, message: "Not ready." };
    const op = CYBER_OP_BY_ID[opId];
    if (!op) return { ok: false, message: "Unknown cyber operation." };
    if (!this.player.cyberCapable) { this.toast("Cyber capability not available", "bad"); return { ok: false, message: "No cyber capability." }; }
    const target = this.countryByIso.get(targetIso);
    if (!target) return { ok: false, message: "No target." };
    if (target.owner === this.playerIso) { this.toast("Cannot cyber-attack your own territory", "bad"); return { ok: false, message: "Friendly territory." }; }
    const cost = this.player.cyberCost * op.costMult;
    if (!opts.free && this.player.treasury < cost) { this.toast("Insufficient treasury for cyber op", "bad"); return { ok: false, message: "Insufficient treasury." }; }
    const until = this.player.opCooldowns.cyber[opId] || 0;
    if (!opts.free && this.time < until) { this.toast("Cyber tool recharging", "bad"); return { ok: false, message: "On cooldown." }; }
    if (!opts.free) {
      this.player.treasury -= cost;
      this.player.opCooldowns.cyber[opId] = this.time + op.cooldown;
    }
    const attacker = this.getPlayerCountry();
    const power = (attacker?.cyberPower || 1) + (this.hasTech("cyber", 1) ? 0.25 : 0) + (this.hasTech("espionage", 2) ? 0.1 : 0);
    const defense = (target.cyberDefense || 1) + (target.owner === this.playerIso ? 0 : 0);
    let successChance = clamp(0.35 + (power - defense) * 0.16 + op.successMod, 0.12, 0.9);
    if (this.hasTech("cyber", 1)) successChance = clamp(successChance + 0.12, 0.12, 0.94);
    if (this.hasTech("cyber", 2)) successChance = clamp(successChance + 0.08, 0.12, 0.95);
    const spyStrength = target.spyNetworks?.get(this.playerIso) || 0;
    successChance = clamp(successChance + spyStrength / 500, 0.1, 0.95);
    this.stats.cyberOps += 1;
    const detected = Math.random() < op.detectRisk * (this.hasTech("espionage", 3) ? 0.5 : 1);
    if (Math.random() < successChance) {
      this.applyCyberEffectTo(target, opId, attacker);
      this.stats.cyberSuccess += 1;
      const label = this.cyberEffectSummary(opId, target);
      this.addEvent(`Cyber operation (${op.name}) on ${target.name} succeeded — ${label}.`, "cyber", {
        title: `Cyber Strike: ${op.name}`,
        body: `${op.name} succeeded against ${target.name}. ${label}.${detected ? " Attack was traced back to you." : " Operation remains deniable."}`,
        category: "cyber",
        severity: "good",
        fromIso: target.iso3,
      });
      this.toast(`Cyber strike hit ${target.name}`, "good");
      if (detected) {
        this.adjustRelation(this.playerIso, target.iso3, -22);
        target.hostility = clamp(target.hostility + 26, 0, 100);
        const rel = this.getRelation(this.playerIso, target.iso3);
        if (target.hostility > 70) rel.atWar = true;
        if (opId === "water" || opId === "military") target.atWar = target.atWar || target.hostility > 75;
      }
      this.audio?.cyber?.();
      return { ok: true, message: `${op.name} succeeded: ${label}.` };
    }
    this.stats.cyberFailed += 1;
    this.adjustRelation(this.playerIso, target.iso3, detected ? -15 : -4);
    target.hostility = clamp(target.hostility + 14, 0, 100);
    this.addEvent(`Cyber operation (${op.name}) on ${target.name} failed${detected ? " and was traced" : ""}.`, "cyber", {
      title: `Cyber Strike Failed`,
      body: `${op.name} against ${target.name} failed.${detected ? " Your involvement was exposed." : ""}`,
      category: "cyber",
      severity: "warning",
      fromIso: target.iso3,
    });
    this.toast(`Cyber strike on ${target.name} failed`, "bad");
    this.audio?.click?.();
    return { ok: false, message: `${op.name} failed.` };
  }

  cyberEffectSummary(opId, target) {
    switch (opId) {
      case "grid": return "power grid blacked out";
      case "finance": return "financial markets drained";
      case "water": return "water infrastructure crippled";
      case "disinfo": return "disinformation campaign spreading";
      case "military": return "military command network blinded";
      case "exfil": return "data and blueprints exfiltrated";
      default: return "systems disrupted";
    }
  }

  applyCyberEffectTo(target, opId, attacker) {
    const now = this.time;
    if (opId === "grid") {
      target.powerOutageUntil = now + 70;
      target.stability = clamp(target.stability - 12, 0, 100);
      target.gdp *= 0.965;
    } else if (opId === "finance") {
      const steal = target.gdp * 0.006;
      if (target.owner === this.playerIso) {
        this.player.treasury = Math.max(0, this.player.treasury - Math.min(this.player.treasury * 0.08, steal * 2));
      } else {
        this.player.treasury += steal;
        target.gdp *= 0.94;
      }
      target.stability = clamp(target.stability - 7, 0, 100);
    } else if (opId === "water") {
      target.stability = clamp(target.stability - 18, 0, 100);
      target.population = Math.round(target.population * 0.995);
      target.integrity = Math.max(0, target.integrity - 8);
      this.tension = clamp(this.tension + 4, 0, 100);
      this.player.reputation = clamp(this.player.reputation - 0.04, 0, 1);
      if (target.owner === this.playerIso) {
        const pc = this.getPlayerCountry();
        if (pc) { pc.stability = clamp(pc.stability - 15, 0, 100); pc.population = Math.round(pc.population * 0.996); }
      }
    } else if (opId === "disinfo") {
      target.stability = clamp(target.stability - 20, 0, 100);
      this.reduceInfluence(target, 8, attacker?.iso3 || null);
      for (const [patron] of target.patrons?.entries() || []) {
        if (patron !== attacker?.iso3) this.adjustRelation(patron, target.iso3, -10);
      }
      if (target.owner === this.playerIso) {
        const pc = this.getPlayerCountry();
        if (pc) pc.stability = clamp(pc.stability - 12, 0, 100);
      }
    } else if (opId === "military") {
      target.cyberStunnedUntil = now + rand(35, 55);
      target.launchDisabledUntil = now + 45;
      target.interceptDisabledUntil = now + 45;
      if (this.hasTech("cyber", 3)) {
        target.launchDisabledUntil = now + 65;
        target.interceptDisabledUntil = now + 65;
      }
    } else if (opId === "exfil") {
      if (target.owner === this.playerIso) {
        this.player.treasury = Math.max(0, this.player.treasury - Math.min(this.player.treasury * 0.05, target.gdp * 0.004));
        this.grantResearchBoost(0.1);
      } else {
        const gain = target.gdp * 0.0035;
        this.player.treasury += gain;
        target.gdp *= 0.985;
        this.grantResearchBoost(this.hasTech("espionage", 2) ? 0.22 : 0.15);
      }
    }
  }

  launchCyberAttack(targetIso) {
    const opId = this.selectedCyberOp || "military";
    return this.launchCyberOp(targetIso, opId);
  }

  /* ---------- Espionage ---------- */

  buildSpyNetwork(targetIso) {
    if (!this.started || this.over || !this.player) return;
    if (!this.hasTech("espionage", 1)) {
      this.toast("Requires Intelligence Agency (Espionage L1)", "bad");
      return;
    }
    const target = this.countryByIso.get(targetIso);
    if (!target || target.owner === this.playerIso) { this.toast("Choose a foreign nation for espionage", "bad"); return; }
    const cost = this.player.spyCost;
    if (this.player.treasury < cost) { this.toast("Insufficient treasury to expand spy network", "bad"); return; }
    this.player.treasury -= cost;
    const current = target.spyNetworks.get(this.playerIso) || 0;
    const gain = (12 + (this.hasTech("espionage", 2) ? 4 : 0)) * (target.stability > 75 ? 0.8 : 1);
    const detected = Math.random() < (0.16 - (this.hasTech("espionage", 3) ? 0.07 : 0) + (target.cyberDefense || 1) * 0.03);
    target.spyNetworks.set(this.playerIso, clamp(current + gain, 0, 100));
    if (detected) {
      const lost = Math.min(8, target.spyNetworks.get(this.playerIso) || 0);
      target.spyNetworks.set(this.playerIso, Math.max(0, (target.spyNetworks.get(this.playerIso) || 0) - lost));
      this.adjustRelation(this.playerIso, targetIso, -12);
      target.hostility = clamp(target.hostility + 10, 0, 100);
      this.addEvent(`Your spy network in ${target.name} was detected and partly rolled up.`, "warning", {
        title: `Spy Network Detected in ${target.name}`,
        body: `Local counterintelligence discovered your operatives. Network strength reduced.`,
        category: "espionage",
        severity: "warning",
        fromIso: targetIso,
      });
      this.toast(`Spy network exposed in ${target.name}`, "bad");
    } else {
      const strength = Math.round(target.spyNetworks.get(this.playerIso) || 0);
      this.addEvent(`Spy network in ${target.name} expanded to ${strength}%.`, "info", {
        title: `Spy Network Expanded: ${target.name}`,
        body: `Your agents now have ${strength}% network coverage in ${target.name}.`,
        category: "espionage",
        severity: "good",
        fromIso: targetIso,
      });
      this.toast(`Spy network in ${target.name}: ${strength}%`, "good");
    }
    this.audio?.build?.();
  }

  runEspionageOp(targetIso, opId) {
    if (!this.started || this.over || !this.player) return { ok: false, message: "Not ready." };
    if (!this.hasTech("espionage", 1)) {
      this.toast("Requires Intelligence Agency (Espionage L1)", "bad");
      return { ok: false, message: "Requires Intelligence Agency." };
    }
    const op = ESPIONAGE_OP_BY_ID[opId];
    if (!op) return { ok: false, message: "Unknown operation." };
    const target = this.countryByIso.get(targetIso);
    if (!target || target.owner === this.playerIso) { this.toast("Invalid espionage target", "bad"); return { ok: false, message: "Invalid target." }; }
    const network = target.spyNetworks.get(this.playerIso) || 0;
    if (network < op.networkReq) { this.toast(`Spy network needs ${op.networkReq}% (currently ${Math.round(network)}%)`, "bad"); return { ok: false, message: "Network too weak." }; }
    const cost = this.player.spyCost * op.costMult;
    if (this.player.treasury < cost) { this.toast("Insufficient treasury for covert operation", "bad"); return { ok: false, message: "Insufficient treasury." }; }
    const until = this.player.opCooldowns.spy[opId] || 0;
    if (this.time < until) { this.toast("Covert team still recovering", "bad"); return { ok: false, message: "On cooldown." }; }
    this.player.treasury -= cost;
    this.player.opCooldowns.spy[opId] = this.time + 6;
    this.stats.espionageOps += 1;
    let chance = op.baseChance + network / 260 - (target.cyberDefense || 1) * 0.06;
    if (this.hasTech("espionage", 2)) chance += 0.12;
    if (opId === "coup") chance += (this.getInfluence(this.playerIso, target) / 250);
    chance = clamp(chance, 0.08, 0.92);
    const detected = Math.random() < op.detectRisk * (this.hasTech("espionage", 3) ? 0.5 : 1);
    if (Math.random() < chance) {
      this.stats.espionageOps += 0;
      target.spyNetworks.set(this.playerIso, Math.max(0, (target.spyNetworks.get(this.playerIso) || 0) - 3));
      let summary = "";
      if (opId === "stealTech") {
        this.stats.techStolen += 1;
        this.grantResearchBoost(0.28);
        if (Math.random() < 0.25) {
          const branch = TECH_BRANCHES[Math.floor(Math.random() * TECH_BRANCHES.length)];
          const next = this.nextTech(branch);
          if (next) { this.grantResearchBoost(next.time * 0.5); }
        }
        target.gdp *= 0.992;
        summary = "blueprints and research data stolen";
      } else if (opId === "stealFunds") {
        const amount = clamp(target.gdp * 0.008, 3e9, 90e9);
        this.player.treasury += amount;
        target.gdp *= 0.975;
        summary = `${formatMoney(amount)} siphoned from ${target.name}`;
      } else if (opId === "sabotage") {
        target.integrity = Math.max(0, target.integrity - rand(10, 20));
        target.gdp *= 0.94;
        target.stability = clamp(target.stability - 10, 0, 100);
        target.missiles = Math.max(0, Math.floor(target.missiles * 0.85));
        summary = "industrial and military sabotage completed";
        if (target.integrity <= 0) this.occupy(target, this.playerIso);
      } else if (opId === "influenceOp") {
        this.addInfluence(this.playerIso, target, 12, { source: "espionage" });
        this.reduceInfluence(target, 6, this.playerIso);
        this.adjustRelation(this.playerIso, targetIso, 4);
        summary = "influence operation shifted local politics toward you";
      } else if (opId === "inciteUnrest") {
        target.stability = clamp(target.stability - rand(18, 30), 0, 100);
        this.reduceInfluence(target, 10, this.playerIso);
        summary = "unrest spreading through the country";
      } else if (opId === "coup") {
        this.absorbCountry(this.playerIso, target, "coup");
        if (target.owner !== this.playerIso) {
          // If not absorbed directly, install a friendly government
          target.hostility = 0;
          target.atWar = false;
          this.adjustRelation(this.playerIso, targetIso, 35);
          this.addInfluence(this.playerIso, target, 55, { source: "espionage" });
        }
        summary = "coup succeeded; a friendly government is installed";
      }
      this.addEvent(`Covert operation (${op.name}) in ${target.name} succeeded — ${summary}.`, "capture", {
        title: `Covert Success: ${op.name}`,
        body: `${summary}.${detected ? " Some traces were found." : ""}`,
        category: "espionage",
        severity: "good",
        fromIso: targetIso,
      });
      this.toast(`${op.name} succeeded in ${target.name}`, "good");
      if (detected) {
        this.adjustRelation(this.playerIso, targetIso, -18);
        target.hostility = clamp(target.hostility + 22, 0, 100);
      }
      this.audio?.spy?.();
      return { ok: true, message: summary };
    }
    // failure
    target.spyNetworks.set(this.playerIso, Math.max(0, (target.spyNetworks.get(this.playerIso) || 0) - (opId === "coup" ? 35 : 8)));
    this.adjustRelation(this.playerIso, targetIso, detected ? -20 : -5);
    target.hostility = clamp(target.hostility + 14, 0, 100);
    this.addEvent(`Covert operation (${op.name}) in ${target.name} failed${detected ? " and was exposed" : ""}.`, "warning", {
      title: `Covert Failure: ${op.name}`,
      body: `${op.name} failed in ${target.name}.${detected ? " Your network was compromised." : ""}`,
      category: "espionage",
      severity: "warning",
      fromIso: targetIso,
    });
    this.toast(`${op.name} failed in ${target.name}`, "bad");
    return { ok: false, message: `${op.name} failed.` };
  }

  grantResearchBoost(amountOfTech) {
    if (!this.player || amountOfTech <= 0) return;
    if (this.player.researchActive && this.player.researchBranch) {
      const branch = this.player.researchBranch;
      const next = this.nextTech(branch);
      if (next) {
        this.player.techs[branch].progress += (next.time || 60) * amountOfTech;
        this.checkResearchCompletion(branch);
      }
      return;
    }
    // Pick the first available branch with a next tech
    for (const branch of TECH_BRANCHES) {
      const next = this.nextTech(branch);
      if (next) {
        this.player.techs[branch].progress += (next.time || 60) * amountOfTech;
        this.checkResearchCompletion(branch);
        return;
      }
    }
  }

  checkResearchCompletion(branch) {
    const state = this.player.techs[branch];
    const tech = this.nextTech(branch);
    if (!tech) return;
    if (state.progress >= tech.time) {
      state.level += 1;
      state.progress = 0;
      this.player.researchActive = false;
      this.player.researchBranch = null;
      this.applyTechEffect(branch, state.level, tech);
      this.addEvent(`Tech complete: ${tech.name} (${branch})`, "nuke", {
        title: `Technology Unlocked: ${tech.name}`,
        body: `${tech.desc}.`,
        category: "system",
        severity: "good",
      });
      this.toast(`TECH COMPLETE — ${tech.name}`, "gold");
      this.audio?.research?.();
    }
  }

  /* ---------- Weapons build queue ---------- */

  weaponCost(weaponId) {
    const def = WEAPONS[weaponId];
    if (!def || !this.player) return 0;
    if (weaponId === "nuclear") return this.player.nukeCost;
    return Math.round(this.player.missileCost * def.costMult);
  }

  canBuildWeapon(weaponId) {
    const def = WEAPONS[weaponId];
    if (!def || !this.player) return { ok: false, reason: "Unknown weapon" };
    if (def.requiresNuke && !this.player.nuclearCapable) return { ok: false, reason: "Nuclear capability required" };
    if (def.requiresTech) {
      const { branch, level } = def.requiresTech;
      if (!this.hasTech(branch, level)) return { ok: false, reason: `Requires ${TECH_TREE[branch]?.[level]?.name || branch + " L" + level}` };
    }
    if (this.player.treasury < this.weaponCost(weaponId)) return { ok: false, reason: "Insufficient treasury" };
    return { ok: true };
  }

  queueBuild(weaponId) {
    if (!this.started || this.over || !this.player) return false;
    if (weaponId === "interceptor") return this.buildInterceptor();
    const check = this.canBuildWeapon(weaponId);
    if (!check.ok) { this.toast(check.reason, "bad"); return false; }
    const def = WEAPONS[weaponId];
    this.player.treasury -= this.weaponCost(weaponId);
    const buildTime = Math.max(1, def.buildTime * (this.hasTech("industry", 2) ? 0.7 : 1));
    this.player.buildQueue.push({
      weaponId,
      name: def.name,
      remaining: buildTime,
      total: buildTime,
    });
    this.toast(`${def.name} queued`, "good");
    this.audio?.build?.();
    return true;
  }

  updateBuildQueue(dt) {
    if (!this.player) return;
    const q = this.player.buildQueue;
    if (!q.length) return;
    const front = q[0];
    front.remaining -= dt;
    if (front.remaining <= 0) {
      const def = WEAPONS[front.weaponId];
      if (def && this.player[def.stockField] != null) {
        this.player[def.stockField] += 1;
      }
      q.shift();
      if (def) {
        this.toast(`${def.name} ready`, "good");
        this.addEvent(`${def.name} added to arsenal.`, "info", {
          title: `${def.name} Ready`,
          category: "system",
          severity: "good",
        });
      }
    }
  }

  buildMissile() { return this.queueBuild("conventional"); }
  buildNuke() { return this.queueBuild("nuclear"); }
  buildInterceptor() {
    if (!this.started || this.over || !this.player) return;
    if (this.player.treasury < this.player.interceptorCost) {
      this.toast("Insufficient treasury for an interceptor", "bad");
      return;
    }
    this.player.treasury -= this.player.interceptorCost;
    this.player.interceptors += 1;
    const pc = this.getPlayerCountry();
    if (pc) pc.interceptorStock = (pc.interceptorStock || 0) + 1;
    this.toast("Interceptor ready", "good");
    this.audio?.build?.();
  }

  investEconomy() {
    if (!this.started || this.over || !this.player) return;
    const cost = clamp(this.player.missileCost * 2 + (this.player.investLevel || 0) * 4e9, 15e9, 250e9);
    if (this.player.treasury < cost) { this.toast("Insufficient treasury for investment", "bad"); return; }
    this.player.treasury -= cost;
    this.player.investLevel = (this.player.investLevel || 0) + 1;
    this.player.gdpGrowthBoost = (this.player.gdpGrowthBoost || 0) + 0.00008;
    const pc = this.getPlayerCountry();
    if (pc) pc.stability = clamp(pc.stability + 3, 0, 100);
    this.addEvent("Domestic investment programme funded. Long-term GDP growth increased.", "info", {
      title: "Economic Investment",
      body: `Investment level ${this.player.investLevel}. GDP growth and stability improved.`,
      category: "trade",
      severity: "good",
    });
    this.toast(`Economy invested (level ${this.player.investLevel})`, "good");
    this.audio?.build?.();
  }

  maybeRequestHelpFromPlayer(targetCountry, attackerIso) {
    if (!this.playerIso || !targetCountry || !attackerIso) return;
    if (targetCountry.owner !== targetCountry.iso3) return;
    if (targetCountry.iso3 === this.playerIso || attackerIso === this.playerIso) return;
    const attacker = this.countryByIso.get(attackerIso);
    if (!attacker || attacker.owner !== attackerIso) return;
    const allied = this.isAllied(targetCountry.iso3, this.playerIso);
    const tradePartner = this.hasUsefulTradeWithPlayer(targetCountry.iso3);
    if (!allied && !tradePartner) return;
    if (this.isAllied(this.playerIso, attackerIso) || this.isCeasefire(this.playerIso, attackerIso)) return;
    if (this.getRelation(this.playerIso, attackerIso).atWar) return;
    if (this.time < (targetCountry.nextHelpRequestAt || 0)) return;
    targetCountry.nextHelpRequestAt = this.time + rand(70, 120);
    if (!allied && Math.random() > 0.85) return;
    const pending = this.offers.some(
      (o) =>
        o.type === "help" &&
        o.fromIso === targetCountry.iso3 &&
        o.toIso === this.playerIso &&
        (o.status === "pending" || o.status === "deferred")
    );
    if (pending) return;
    this.createOffer({
      fromIso: targetCountry.iso3,
      toIso: this.playerIso,
      type: "help",
      terms: { attackerIso, targetIso: targetCountry.iso3 },
      duration: 55,
    });
    this.toast(`${targetCountry.name} requests military help against ${attacker.name}`, "gold");
  }

  /* ---------- Ally counter-strikes ---------- */

  scheduleAllyCounterStrike(allyIso, targetIso, delay) {
    const ally = this.countryByIso.get(allyIso);
    const target = this.countryByIso.get(targetIso);
    if (!ally || ally.owner !== allyIso || ally.iso3 === this.playerIso) return;
    const t = this.time + delay;
    this.pendingRetaliations.push({
      iso3: allyIso,
      at: t,
      allyCounter: true,
      originalTarget: targetIso,
    });
  }

  /* ---------- Puppet states ---------- */

  makePuppet(overlordIso, puppetIso) {
    const puppet = this.countryByIso.get(puppetIso);
    const overlord = this.countryByIso.get(overlordIso);
    if (!puppet || !overlord) return;
    puppet.puppetOwner = overlordIso;
    puppet.owner = overlordIso;
    puppet.integrity = 50;
    puppet.hostility = 0;
    puppet.atWar = false;
    puppet.cooldown = rand(10, 20);
    this.addEvent(`🎭 ${puppet.name} is now a puppet state of ${overlord.name}`, "capture");
    this.toast(`${puppet.name} became a puppet state`, "good");
    this.updateEconomy(0);
    this.checkEnd();
  }

  triggerNuclearWar() {
    if (this.nuclearWar) return;
    this.nuclearWar = true;
    this.tension = 100;
    this.addEvent("☢ GLOBAL NUCLEAR WAR — ALL NUCLEAR POWERS ARE TARGETING YOUR COMMAND", "nuke");
    this.toast("☢ GLOBAL NUCLEAR WAR", "gold");
    this.audio?.alarm?.();
    for (const c of this.countries) {
      if (c.owner !== c.iso3 || c.iso3 === this.playerIso || c.nukes < 1) continue;
      if (this.isAllied(c.iso3, this.playerIso) || this.isCeasefire(c.iso3, this.playerIso)) continue;
      c.hostility = 100;
      c.atWar = true;
      this.scheduleRetaliation(c, rand(2, 7));
    }
  }

  update(dt) {
    if (!this.started || this.over) {
      return;
    }
    if (this.paused) return;

    this.time += dt;
    for (const key of Object.keys(this.cooldowns)) {
      this.cooldowns[key] = Math.max(0, (this.cooldowns[key] || 0) - dt);
    }

    this.updateTradeDeals(dt);
    this.updateOffers(dt);
    this.updateBuildQueue(dt);
    this.updateEconomy(dt);
    this.updateResearch(dt);
    this.updateMissiles(dt);
    this.updateInterceptors(dt);
    this.updatePending(dt);
    this.updateAi(dt);
    this.updateCountries(dt);
    this.updateTension(dt);
    this.checkEnd();
  }

  updateEconomy(dt) {
    if (!this.player) return;
    const owned = this.countries.filter((c) => c.owner === this.playerIso);
    let pop = 0;
    let gdp = 0;
    for (const c of owned) {
      pop += c.population;
      gdp += c.gdp * (0.45 + (c.integrity / 100) * 0.55);
    }
    this.player.controlledPop = pop;
    this.player.controlledGdp = gdp;
    this.player.controlledNations = owned.length;
    this.player.domination = this.worldPopulationInitial > 0 ? pop / this.worldPopulationInitial : 0;
    this.player.gdpShare = this.worldGdpInitial > 0 ? gdp / this.worldGdpInitial : 0;
    const pocketCount = this.countries.filter(
      (c) =>
        c.iso3 === this.playerIso ||
        c.isAbsorbed ||
        c.puppetOwner === this.playerIso ||
        (c.owner === c.iso3 && (c.patrons?.get(this.playerIso) || 0) >= 80)
    ).length;
    this.player.pocketShare = this.countries.length > 0 ? pocketCount / this.countries.length : 0;
    const indMult = this.hasTech("industry", 1) ? 1.15 : 1;
    const repMult = 1 + ((this.player.reputation ?? 0.5) - 0.5) * 0.2;
    const baseIncome = gdp * 0.00055 * this.threat.playerIncome * indMult * repMult;
    this.player.baseIncome = baseIncome;
    this.player.income = baseIncome + (this.player.tradeNet || 0);
    if (dt > 0) {
      this.player.treasury += this.player.income * dt;
      const country = this.getPlayerCountry();
      if (country) {
        const rates = this.getCommodityRates(country);
        for (const cid of RESOURCE_IDS) {
          const r = rates[cid];
          const netFlow = r.net * 0.003 * dt;
          this.player.stockpile[cid] = clamp((this.player.stockpile[cid] || 0) + netFlow, 0, 999);
          this.player.resources[cid] = {
            production: r.production,
            demand: r.demand,
            net: r.net,
            stock: this.player.stockpile[cid],
          };
        }
        if ((this.player.stockpile.food || 0) <= 0.5 && rates.food.net < 0) {
          country.stability = clamp(country.stability - dt * 0.25, 0, 100);
        }
      }
    }
  }

  updateResearch(dt) {
    if (!this.player) return;
    const branch = this.player.researchBranch;
    if (!branch || !this.player.researchActive) return;
    const tech = this.nextTech(branch);
    if (!tech) {
      this.player.researchActive = false;
      this.player.researchBranch = null;
      return;
    }
    this.player.techs[branch].progress += dt;
    this.checkResearchCompletion(branch);
  }

  nextTech(branch) {
    const state = this.player.techs[branch];
    const nextLevel = state.level + 1;
    return TECH_TREE[branch]?.[nextLevel] || null;
  }

  startBranchResearch(branch) {
    if (!this.started || this.over || !this.player) return;
    if (this.player.researchActive && this.player.researchBranch !== branch) {
      this.toast("Another research project is already active", "bad");
      return;
    }
    const tech = this.nextTech(branch);
    if (!tech) {
      this.toast("Branch maxed out", "bad");
      return;
    }
    const cost = this.techCost(tech);
    if (this.player.treasury < cost) {
      this.toast(`Insufficient treasury for ${tech.name}`, "bad");
      return;
    }
    this.player.treasury -= cost;
    this.player.researchActive = true;
    this.player.researchBranch = branch;
    this.player.researchProgress = 0;
    this.player.techs[branch].progress = 0;
    this.addEvent(`Research initiated: ${tech.name} (${branch})`, "info");
    this.toast(`Research started: ${tech.name}`, "gold");
    this.audio?.build?.();
  }

  techCost(tech) {
    if (!this.player || !tech) return 0;
    if (tech.cost != null) return tech.cost;
    return Math.round(this.player.researchCost * (tech.costMult || 0.1));
  }

  applyTechEffect(branch, level, tech) {
    const p = this.player;
    if (!p) return;
    if (branch === "nuclear") {
      if (level === 1) {
        p.nuclearCapable = true;
        p.nukes += 2;
      } else if (level === 2) {
        p.mirv = true;
      } else if (level === 3) {
        p.stealthNukes = true;
      }
    } else if (branch === "defense") {
      if (level === 1) {
        p.abmZone = true;
      } else if (level === 2) {
        p.earlyWarning = true;
      } else if (level === 3) {
        p.ironDome = true;
      }
    } else if (branch === "cyber") {
      if (level === 1) {
        p.cyberCapable = true;
      } else if (level === 2) {
        p.cyberDefense = true;
      } else if (level === 3) {
        p.offensiveCyber = true;
      }
    } else if (branch === "bio") {
      if (level === 1) p.bioCapable = true;
      else if (level === 2) p.bioAdvanced = true;
      else if (level === 3) p.bioContainment = true;
    } else if (branch === "espionage") {
      if (level === 1) p.espionageCapable = true;
      else if (level === 2) p.covertAction = true;
      else if (level === 3) p.counterintel = true;
    } else if (branch === "industry") {
      if (level === 1) p.economicPlanning = true;
      else if (level === 2) p.industrialBase = true;
      else if (level === 3) p.sovereignWealth = true;
    } else if (branch === "weapons") {
      if (level === 1) p.dronesUnlocked = true;
      else if (level === 2) p.hypersonicUnlocked = true;
      else if (level === 3) p.precisionStrike = true;
    }
  }

  updateCountries(dt) {
    for (const c of this.countries) {
      if (c.integrity < 100) {
        let rate = c.owner === this.playerIso ? c.recoveryRate * 1.6 : c.recoveryRate;
        if (c.powerOutageUntil > this.time) rate *= 0.35;
        c.integrity = Math.min(100, c.integrity + dt * rate);
      }
      const stunned = c.cyberStunnedUntil > this.time;
      const launchDisabled = c.launchDisabledUntil > this.time;
      const interceptDisabled = c.interceptDisabledUntil > this.time;
      const sabotaged = c.sabotageUntil > this.time;
      if (c.owner === c.iso3 && !stunned) {
        if (!launchDisabled && !sabotaged) {
          c.missiles = Math.min(c.maxMissiles, c.missiles + dt * 0.02);
        }
        if (!interceptDisabled && c.iso3 !== this.playerIso) {
          c.interceptorStock = Math.min(c.maxInterceptors, c.interceptorStock + dt * 0.015);
        }
      }
      const integrityFactor = 0.4 + (c.integrity / 100) * 0.6;
      c.cooldown = Math.max(0, c.cooldown - dt * integrityFactor);

      if (dt > 0) {
        // Stability drifts toward a baseline influenced by prosperity and unrest
        const baseline = 55 + (c.gdp > 0 ? Math.min(15, Math.log10(Math.max(1, c.gdp / 1e11)) * 2.5) : 0);
        c.stability = clamp(c.stability + (baseline - c.stability) * dt * 0.005, 0, 100);
        // GDP growth
        const stabFactor = clamp(c.stability / 60, 0.35, 1.4);
        const isPlayer = c.owner === this.playerIso;
        let growth = 0.000022 * stabFactor;
        if (isPlayer) {
          growth = (0.000022 + (this.player.gdpGrowthBoost || 0) * 0.5) * stabFactor;
          if (this.hasTech("industry", 1)) growth *= 1.15;
          if (this.hasTech("industry", 2)) growth *= 1.08;
        }
        if (c.bioOutbreakUntil > this.time) {
          growth -= 0.0004;
          const bioDur = this.hasTech("bio", 3) && isPlayer ? 0.5 : 1;
          c.population = Math.max(0, Math.round(c.population * (1 - dt * 0.0035 * bioDur)));
          c.gdp = Math.max(1e8, c.gdp * (1 - dt * 0.003 * bioDur));
          c.stability = clamp(c.stability - dt * 0.35 * bioDur, 0, 100);
          if (dt > 0 && Math.random() < dt * 0.012) {
            for (const nIso of c.neighbors || []) {
              const n = this.countryByIso.get(nIso);
              if (n && n.bioOutbreakUntil <= this.time && n.owner === n.iso3) {
                n.bioOutbreakUntil = this.time + rand(60, 110);
                if (n.owner === this.playerIso || c.owner === this.playerIso) {
                  this.addEvent(`☣ Disease spreads from ${c.name} into ${n.name}.`, "cyber", {
                    title: "Biological Outbreak Spreads",
                    body: `${n.name} is now suffering a biological outbreak.`,
                    category: "alert",
                    severity: "critical",
                    fromIso: c.iso3,
                  });
                }
                break;
              }
            }
          }
        }
        c.gdp = Math.max(1e8, c.gdp * (1 + growth * dt));
      }
    }
    if (this.player) {
      const pc = this.getPlayerCountry();
      if (pc) {
        if (pc.interceptorStock < this.player.maxInterceptors) {
          pc.interceptorStock = Math.min(this.player.maxInterceptors, (pc.interceptorStock || 0) + dt * 0.015);
        }
        this.player.interceptors = pc.interceptorStock;
      }
    }
  }

  updateTension(dt) {
    if (this.nuclearWar) {
      this.tension = 100;
    } else {
      this.tension = Math.max(0, this.tension - dt * 0.06);
    }
    this.defcon = this.nuclearWar
      ? 1
      : this.tension > 80
      ? 1
      : this.tension > 60
      ? 2
      : this.tension > 40
      ? 3
      : this.tension > 20
      ? 4
      : 5;
  }
  updateMissiles(dt) {
    for (const m of this.missiles) {
      if (m.dead || m.type === "interceptor") continue;
      m.progress += dt / m.duration;

      // Auto-intercept: defense zones shoot down incoming enemy missiles passing through
      // (never intercept your own missiles)
      if (m.isPlayer) {
        if (m.progress >= 1) {
          m.progress = 1;
          m.dead = true;
          this.detonate(m);
        }
        continue;
      }

      // Check every active zone every frame — cylinder: ground position vs radius, ignore altitude
      const cur = this.missilePosition(m);
      const curLL = vec3ToLatLon(cur.v);
      let intercepted = false;
      for (const zone of this.defenseZones) {
        if (!zone.active) continue;
        const age = this.time - zone.createdAt;
        if (age > zone.duration) { zone.active = false; continue; }
        const d = (angularDistance(latLonTo3D(curLL.lat, curLL.lon), latLonTo3D(zone.centerLat, zone.centerLon)) * 180) / Math.PI;
        if (d < zone.radiusDeg) {
          const ironDome = !!this.player.ironDome;
          if (this.player.interceptors >= 1 || ironDome) {
            const defender = this.countryByIso.get(this.playerIso);
            if (!ironDome) {
              this.player.interceptors -= 1;
              if (defender) defender.interceptorStock = Math.max(0, defender.interceptorStock - 1);
            }
            m.dead = true;
            m.intercepted = true;
            this.stats.missilesIntercepted += 1;
            this.renderer.addExplosion(curLL.lat, curLL.lon, "conventional", 0.6, false);
            this.addEvent(`Defense zone intercepts incoming missile over ${defender?.name || "territory"}`, "intercept");
            this.audio?.intercept?.();
            intercepted = true;
            break;
          } else {
            zone.active = false;
          }
        }
      }
      if (intercepted) continue;

      if (m.progress >= 1) {
        m.progress = 1;
        m.dead = true;
        this.detonate(m);
      }
    }
    this.missiles = this.missiles.filter((m) => !m.dead);
    // Expire old defense zones
    this.defenseZones = this.defenseZones.filter((z) => this.time - z.createdAt < z.duration);
  }

  checkPathAgainstZones(path, spawnTime) {
    // Find the closest interception point: earliest path point within range of any active zone
    let bestZone = null;
    let bestProgress = 1;
    for (const zone of this.defenseZones) {
      if (!zone.active) continue;
      const age = spawnTime - zone.createdAt;
      if (age > zone.duration) continue;
      for (let i = 0; i < path.length; i++) {
        const p = path[i].v;
        const ll = vec3ToLatLon(p);
        const d = this.pointNearZone(ll.lat, ll.lon, zone);
        if (d) {
          const prog = path[i].t;
          if (prog < bestProgress) {
            bestProgress = prog;
            bestZone = zone;
          }
          break; // earliest point for this zone
        }
      }
    }
    if (bestZone) return { zone: bestZone, interceptProgress: bestProgress };
    return null;
  }

  pointNearZone(lat, lon, zone) {
    const d = (angularDistance(latLonTo3D(lat, lon), latLonTo3D(zone.centerLat, zone.centerLon)) * 180) / Math.PI;
    return d < zone.radiusDeg;
  }

  updateInterceptors(dt) {
    for (const m of this.missiles) {
      if (m.dead || m.type !== "interceptor") continue;
      m.life += dt;
      const target = this.missiles.find((x) => x.id === m.targetMissileId);
      if (!target || target.dead) {
        m.dead = true;
        continue;
      }
      const targetPos = this.missilePosition(target);
      const d = angularDistance(m.currentVec, targetPos.v);
      if (d < 0.035) {
        target.dead = true;
        target.intercepted = true;
        m.dead = true;
        this.intercepts += 1;
        const pos = vec3ToLatLon(targetPos.v);
        const defender = this.countryByIso.get(m.targetIso);
        this.renderer.addExplosion(pos.lat, pos.lon, "conventional", 0.7, false);
        this.addEvent(`Interceptor destroys incoming missile over ${defender?.name || "territory"}`, "intercept");
        this.audio?.intercept?.();
        continue;
      }
      const step = Math.min(d, m.speed * dt);
      if (d > 1e-5) {
        const t = step / d;
        m.currentVec = slerp(m.currentVec, targetPos.v, t);
        const ll = vec3ToLatLon(m.currentVec);
        m.lat = ll.lat;
        m.lon = ll.lon;
      }
      if (m.life > 12) m.dead = true;
    }
    this.missiles = this.missiles.filter((m) => !m.dead);
  }

  missilePosition(m) {
    const idx = clamp(Math.floor(m.progress * (m.path.length - 1)), 0, m.path.length - 1);
    const next = Math.min(m.path.length - 1, idx + 1);
    const frac = m.progress * (m.path.length - 1) - idx;
    return {
      v: slerp(m.path[idx].v, m.path[next].v, frac),
      alt: m.path[idx].alt + (m.path[next].alt - m.path[idx].alt) * frac,
    };
  }

  updatePending(dt) {
    for (const p of this.pendingIntercepts) {
      if (this.time >= p.at) {
        const missile = this.missiles.find((m) => m.id === p.missileId && !m.dead);
        if (missile) this.launchInterceptor(p.defenderIso, missile);
        p.done = true;
      }
    }
    this.pendingIntercepts = this.pendingIntercepts.filter((p) => !p.done);

    for (const r of this.pendingRetaliations) {
      if (this.time < r.at) continue;
      r.done = true;
      const c = this.countryByIso.get(r.iso3);
      if (!c || c.owner !== c.iso3 || !this.player) continue;
      if (this.isAllied(c.iso3, this.playerIso) || this.isCeasefire(c.iso3, this.playerIso)) continue;
      if (r.allyCounter) {
        if (c.nukes > 0 && Math.random() < 0.5) {
          c.nukes -= 1;
          this.tension = clamp(this.tension + 7, 0, 100);
          const target = this.choosePlayerTarget(c, true);
          if (target) {
            this.spawnMissile({
              ownerIso: c.iso3,
              isPlayer: false,
              type: "nuke",
              targetIso: target.iso3,
              targetLat: target.lat,
              targetLon: target.lon,
              speedScale: 1.05,
            });
          }
        } else if (c.missiles > 0) {
          c.missiles -= 1;
          const target = this.choosePlayerTarget(c, false);
          if (target) {
            this.tension = clamp(this.tension + 4, 0, 100);
            this.spawnMissile({
              ownerIso: c.iso3,
              isPlayer: false,
              type: "conventional",
              targetIso: target.iso3,
              targetLat: target.lat,
              targetLon: target.lon,
            });
          }
        }
      } else if (c.nukes > 0) {
        const target = this.choosePlayerTarget(c, true);
        if (target) {
          c.nukes -= 1;
          this.tension = clamp(this.tension + 7, 0, 100);
          this.spawnMissile({
            ownerIso: c.iso3,
            isPlayer: false,
            type: "nuke",
            targetIso: target.iso3,
            targetLat: target.lat,
            targetLon: target.lon,
            speedScale: 1.05,
          });
        }
      } else if (c.missiles > 0) {
        const target = this.choosePlayerTarget(c, false);
        if (target) {
          c.missiles -= 1;
          this.tension = clamp(this.tension + 4, 0, 100);
          this.spawnMissile({
            ownerIso: c.iso3,
            isPlayer: false,
            type: "conventional",
            targetIso: target.iso3,
            targetLat: target.lat,
            targetLon: target.lon,
          });
        }
      }
    }
    this.pendingRetaliations = this.pendingRetaliations.filter((r) => !r.done);

    // Coalition AI: remaining major powers gang up on a dominant player
    if (this.player && this.player.domination > 0.4 && !this.nuclearWar) {
      this.coalitionTimer = (this.coalitionTimer || 0) - dt;
      if (this.coalitionTimer <= 0) {
        this.coalitionTimer = rand(24, 40);
        const coalition = this.countries.filter(
          (c) =>
            c.owner === c.iso3 &&
            c.iso3 !== this.playerIso &&
            c.meta.powerScore > 30 &&
            c.missiles >= 1 &&
            !this.isAllied(c.iso3, this.playerIso) &&
            !this.isCeasefire(c.iso3, this.playerIso)
        );
        const playerTargets = this.countries.filter((c) => c.owner === this.playerIso);
        if (coalition.length >= 2 && playerTargets.length > 0) {
          const strikers = coalition.slice(0, Math.min(3, coalition.length));
          for (const ai of strikers) {
            ai.missiles -= 1;
            const target = playerTargets[Math.floor(Math.random() * playerTargets.length)];
            const cities = this.citiesByCountry.get(target.iso3);
            const city = cities && cities.length ? pick(cities) : null;
            const useNuke = Math.random() < 0.3 && ai.nukes > 0;
            if (useNuke) {
              ai.nukes -= 1;
              this.tension = clamp(this.tension + 8, 0, 100);
            }
            this.spawnMissile({
              ownerIso: ai.iso3,
              isPlayer: false,
              type: useNuke ? "nuke" : "conventional",
              targetIso: target.iso3,
              targetLat: (city?.lat ?? target.meta.capitalLat) + rand(-0.6, 0.6),
              targetLon: (city?.lon ?? target.meta.capitalLon) + rand(-0.6, 0.6),
            });
          }
          this.emitEvent({
            title: "Coalition Strike Detected",
            body: "Multiple rival powers are attacking your territories simultaneously. Their patience with your expansion has run out.",
            category: "alert",
            severity: "critical",
            responses: [
              { id: "ack", label: "Acknowledge", kind: "ack" },
              { id: "fortify", label: "Emergency Defense", kind: "fortify" },
            ],
            meta: { action: "coalition" },
          });
          this.toast("COALITION STRIKE DETECTED", "bad");
        }
      }
    }
  }

  detonate(m) {
    const targetCountry =
      countryAtLatLon(this.countries, m.targetLat, m.targetLon) ||
      this.countryByIso.get(m.targetIso);
    if (!targetCountry) return;
    if (targetCountry.owner === m.ownerIso) return;

    const attacker = this.countryByIso.get(m.ownerIso);
    const def = m.type === "nuke" ? WEAPONS.nuclear : WEAPONS[m.type] || WEAPONS.conventional;
    const isNuke = m.type === "nuke";
    const isBio = m.type === "bio";
    const isEmp = m.type === "emp";
    const targetOwnerIso = targetCountry.owner;
    const nearPlayer = targetOwnerIso === this.playerIso;

    let integrityDamage = rand(def.damage.integrity[0], def.damage.integrity[1]);
    let popFrac = rand(def.damage.popFrac[0], def.damage.popFrac[1]);
    let gdpMult = def.damage.gdpMult;
    if (m.isPlayer && this.hasTech("weapons", 3)) {
      integrityDamage *= 1.25;
      popFrac *= 1.25;
      gdpMult = 1 - (1 - gdpMult) * 1.25;
    }
    if (isBio) {
      if (m.isPlayer && this.hasTech("bio", 2)) {
        popFrac *= 1.25;
        integrityDamage *= 1.15;
      }
      if (!m.isPlayer && nearPlayer && this.hasTech("bio", 3)) {
        popFrac *= 0.5;
        integrityDamage *= 0.5;
      }
    }

    const popKill = isEmp ? 0 : Math.round(targetCountry.population * popFrac);
    const gdpBefore = targetCountry.gdp;
    targetCountry.population = Math.max(0, targetCountry.population - popKill);
    targetCountry.integrity = Math.max(0, targetCountry.integrity - integrityDamage);
    targetCountry.gdp = Math.max(1e8, targetCountry.gdp * gdpMult);
    targetCountry.military = Math.max(0, targetCountry.military * (isNuke || isBio ? 0.8 : 0.985));
    targetCountry.lastAttacker = m.ownerIso;
    targetCountry.stability = clamp(
      (targetCountry.stability ?? 60) - (isBio ? 26 : isNuke ? 20 : isEmp ? 8 : 6),
      0,
      100
    );
    targetCountry.integrityDamageTaken = (targetCountry.integrityDamageTaken || 0) + integrityDamage;
    if (isBio) {
      const duration = m.isPlayer && this.hasTech("bio", 2) ? 110 : 85;
      targetCountry.bioOutbreakUntil = Math.max(targetCountry.bioOutbreakUntil || 0, this.time + duration);
    }
    if (isEmp) {
      let launchUntil = this.time + 60;
      let interceptUntil = this.time + 60;
      let stunUntil = this.time + 45;
      let outageUntil = this.time + 90;
      if (nearPlayer && this.player.cyberDefense) {
        launchUntil = this.time + (launchUntil - this.time) * 0.6;
        interceptUntil = this.time + (interceptUntil - this.time) * 0.6;
        stunUntil = this.time + (stunUntil - this.time) * 0.6;
        outageUntil = this.time + (outageUntil - this.time) * 0.6;
      }
      targetCountry.launchDisabledUntil = Math.max(targetCountry.launchDisabledUntil || 0, launchUntil);
      targetCountry.interceptDisabledUntil = Math.max(targetCountry.interceptDisabledUntil || 0, interceptUntil);
      targetCountry.cyberStunnedUntil = Math.max(targetCountry.cyberStunnedUntil || 0, stunUntil);
      targetCountry.powerOutageUntil = Math.max(targetCountry.powerOutageUntil || 0, outageUntil);
    }

    this.stats.missilesHit += 1;
    if (isNuke) this.stats.nukesUsed += 1;
    if (isBio) this.stats.bioUsed += 1;
    const gdpLoss = gdpBefore - targetCountry.gdp;
    if (m.isPlayer) {
      this.stats.casualtiesInflicted += popKill;
      this.stats.gdpGained += gdpLoss;
    } else if (nearPlayer) {
      this.stats.casualtiesSuffered += popKill;
      this.stats.gdpLost += gdpLoss;
    }

    if (m.isPlayer) {
      // Attacking an ally breaks the pact immediately
      if (this.isAllied(this.playerIso, targetCountry.iso3)) {
        this.breakAlliance(this.playerIso, targetCountry.iso3);
        this.player.reputation = clamp(this.player.reputation - 0.08, 0, 1);
      }
      const rel = this.getRelation(this.playerIso, targetCountry.iso3);
      rel.atWar = true;
      rel.truceUntil = 0;
      this.ceasefires.delete(this._relationKey(this.playerIso, targetCountry.iso3));
      this.adjustRelation(this.playerIso, targetCountry.iso3, -(def.relationHit + (isNuke ? 10 : 0)));
      targetCountry.hostility = clamp(
        targetCountry.hostility + (isNuke || isBio ? 100 : 20 + (def.escalation || 0) * 8),
        0,
        100
      );
      targetCountry.atWar = true;
      targetCountry.provokedByPlayerAt = this.time;

      if (isBio) {
        this.player.reputation = clamp(this.player.reputation - 0.12, 0, 1);
        for (const c of this.countries) {
          if (c.iso3 === this.playerIso || c.owner !== c.iso3) continue;
          if (this.isAllied(c.iso3, this.playerIso)) {
            this.breakAlliance(c.iso3, this.playerIso);
          } else if (c.iso3 !== targetCountry.iso3) {
            this.adjustRelation(c.iso3, this.playerIso, -12);
          }
        }
        this.tension = clamp(this.tension + 10, 0, 100);
        if (!this.hasTech("bio", 3) && Math.random() < 0.2) {
          const pc = this.getPlayerCountry();
          if (pc) {
            pc.bioOutbreakUntil = Math.max(pc.bioOutbreakUntil || 0, this.time + 70);
            this.emitEvent({
              title: "Biological Blowback",
              body: `An outbreak has appeared in ${pc.name}. Your own biological attack has come home.`,
              category: "alert",
              severity: "critical",
              fromIso: targetCountry.iso3,
              responses: DEFAULT_RESPONSES,
            });
          }
        }
      }
      if (!isNuke) {
        if (targetCountry.nukes > 0 && targetCountry.hostility > 55 && Math.random() < 0.35) {
          this.scheduleRetaliation(targetCountry, rand(6 + this.escalationDelay, 12 + this.escalationDelay));
        } else if (targetCountry.hostility > 20 && (targetCountry.missiles > 0 || targetCountry.nukes > 0) && Math.random() < 0.65) {
          this.scheduleRetaliation(targetCountry, rand(4, 8));
        }
      }
      // Allies of the target respond
      for (const ally of this.countries) {
        if (ally.iso3 === this.playerIso || ally.iso3 === targetCountry.iso3) continue;
        if (ally.owner !== ally.iso3) continue;
        if (!this.isAllied(ally.iso3, targetCountry.iso3)) continue;
        if (this.isAllied(ally.iso3, this.playerIso)) {
          this.breakAlliance(ally.iso3, this.playerIso);
        } else if (
          this.hasUsefulTradeWithPlayer(ally.iso3) &&
          Math.random() < this.playerTradeStayOutChance(ally.iso3)
        ) {
          this.adjustRelation(ally.iso3, this.playerIso, -6);
        } else if (isNuke || isBio || Math.random() < 0.5) {
          this.scheduleAllyCounterStrike(ally.iso3, targetCountry.iso3, rand(10, 20));
        }
      }
    } else {
      const rel = this.getRelation(m.ownerIso, targetCountry.iso3);
      rel.atWar = true;
      this.adjustRelation(m.ownerIso, targetCountry.iso3, -(def.relationHit || 8));
      if (nearPlayer) this.adjustRelation(this.playerIso, m.ownerIso, -(def.relationHit || 8));
      this.maybeRequestHelpFromPlayer(targetCountry, m.ownerIso);
    }

    let radius = rand(0.8, 1.6);
    if (isNuke) radius = rand(2.6, 4.2);
    else if (isBio) radius = rand(1.8, 3.0);
    else if (isEmp) radius = rand(1.0, 1.8);
    this.damageCities(targetCountry, m.targetLat, m.targetLon, radius, isNuke || isBio);

    this.renderer.addScar(
      m.targetLat,
      m.targetLon,
      isNuke ? "nuke" : isBio ? "bio" : isEmp ? "emp" : "conventional",
      isNuke ? rand(0.032, 0.05) : isBio ? rand(0.02, 0.03) : rand(0.008, 0.014)
    );
    this.renderer.addExplosion(
      m.targetLat,
      m.targetLon,
      isNuke ? "nuke" : isBio ? "bio" : "conventional",
      isNuke ? 1.4 : isBio ? 1.2 : 1,
      nearPlayer
    );

    if (isNuke) {
      this.audio?.nuke?.();
      this.tension = clamp(this.tension + 12, 0, 100);
      this.addEvent(
        `☢ NUCLEAR DETONATION: ${attacker?.name || m.ownerIso} → ${targetCountry.name} · ${formatPop(popKill)} casualties`,
        "nuke"
      );
      this.toast(`☢ Nuclear detonation in ${targetCountry.name}`, nearPlayer ? "bad" : "gold");
      if (nearPlayer) {
        this.addEvent("Your territory has been hit by a nuclear weapon.", "warning");
      }
      if (this.nukesUsed >= 3 && !this.nuclearWar && Math.random() < 0.4) this.triggerNuclearWar();
    } else if (isBio) {
      this.audio?.explosion?.();
      this.tension = clamp(this.tension + 8, 0, 100);
      this.addEvent(
        `☣ BIOLOGICAL ATTACK: ${attacker?.name || m.ownerIso} → ${targetCountry.name} · ${formatPop(popKill)} casualties`,
        "cyber"
      );
      this.toast(`☣ Biological attack in ${targetCountry.name}`, nearPlayer ? "bad" : "gold");
    } else if (isEmp) {
      this.audio?.explosion?.();
      this.addEvent(`◈ EMP detonation over ${targetCountry.name} — military networks blacked out.`, "launch");
      this.toast(`EMP strike on ${targetCountry.name}`, nearPlayer ? "bad" : "good");
    } else {
      this.audio?.explosion?.();
      this.addEvent(
        `${attacker?.name || m.ownerIso} ${def.name.toLowerCase()} on ${targetCountry.name} · ${formatPop(popKill)} casualties`,
        "impact"
      );
    }

    if (targetCountry.integrity <= 0) {
      this.occupy(targetCountry, m.ownerIso);
    }
  }

  damageCities(country, lat, lon, radiusDeg, isNuke) {
    const cities = this.citiesByCountry.get(country.iso3) || [];
    const impact = latLonTo3D(lat, lon);
    for (const city of cities) {
      const v = latLonTo3D(city.lat, city.lon);
      const distDeg = (angularDistance(impact, v) * 180) / Math.PI;
      if (distDeg > radiusDeg) continue;
      const falloff = 1 - distDeg / radiusDeg;
      const damage = (isNuke ? rand(0.35, 0.8) : rand(0.04, 0.14)) * (0.4 + falloff * 0.6);
      city.damage = Math.min(1, city.damage + damage);
      city.pop = Math.max(0, city.pop * (1 - (isNuke ? rand(0.08, 0.25) : rand(0.01, 0.04))));
      if (city.damage >= 0.98) city.destroyed = true;
    }
  }

  occupy(country, attackerIso) {
    const oldOwner = country.owner;
    if (oldOwner === attackerIso) return;
    country.owner = attackerIso;
    country.isConquered = true;
    country.isAbsorbed = false;
    country.puppetOwner = null;
    country.integrity = 35;
    country.population = Math.round(country.population * 0.92);
    country.gdp *= 0.9;
    country.cooldown = rand(8, 16);
    country.hostility = 0;
    country.atWar = false;
    country.patrons?.clear();
    const rel = this.getRelation(attackerIso, country.iso3);
    rel.atWar = false;
    rel.value = clamp(rel.value - 30, -100, 100);
    for (const [key, until] of this.ceasefires.entries()) {
      if (key === this._relationKey(attackerIso, country.iso3) || key === this._relationKey(oldOwner, country.iso3)) {
        this.ceasefires.delete(key);
      }
    }

    if (attackerIso === this.playerIso) {
      this.stats.captures += 1;
      const capturedNukes = country.nukes > 0 && this.player.nuclearCapable ? Math.floor(country.nukes * 0.15) : 0;
      if (capturedNukes > 0) {
        this.player.nukes += capturedNukes;
        country.nukes -= capturedNukes;
      }
      this.addEvent(
        `${country.name} has fallen under your control.${capturedNukes ? ` ${capturedNukes} warheads captured.` : ""}`,
        "capture"
      );
      this.toast(`${country.name} occupied`, "good");
      this.audio?.capture?.();
    } else {
      const attacker = this.countryByIso.get(attackerIso);
      if (oldOwner === this.playerIso) {
        this.stats.losses += 1;
        this.addEvent(`You have lost control of ${country.name} to ${attacker?.name || attackerIso}.`, "warning");
        this.toast(`${country.name} lost to ${attacker?.name || attackerIso}`, "bad");
        this.audio?.alarm?.();
      } else {
        this.addEvent(`${attacker?.name || attackerIso} occupies ${country.name}.`, "capture");
      }
      country.nukes = Math.floor(country.nukes * 0.5);
    }
    this.updateEconomy(0);
    this.checkEnd();
  }

  choosePlayerTarget(ai, preferCapital = false) {
    const owned = this.countries.filter((c) => c.owner === this.playerIso);
    if (owned.length === 0) return null;
    let best = null;
    let bestScore = -Infinity;
    for (const c of owned) {
      let score =
        c.gdp / 1e12 +
        c.population / 1e9 +
        (c.iso3 === this.playerIso ? 2 : 0) +
        (preferCapital ? 1.5 : Math.random());
      // Personality target preferences
      if (ai.aiPersonality === "aggressive") {
        score *= 1.2; // aggressive AI values all targets more
      } else if (ai.aiPersonality === "defensive") {
        score = c.iso3 === this.playerIso ? score * 3 : score * 0.3; // focus on home nation
      } else if (ai.aiPersonality === "opportunistic") {
        score *= 1 + (1 - c.integrity / 100); // prefer weaker territories
      }
      if (score > bestScore) {
        bestScore = score;
        best = c;
      }
    }
    if (!best) return null;
    const useCapital = preferCapital || Math.random() < 0.55;
    let lat = best.meta.capitalLat;
    let lon = best.meta.capitalLon;
    if (!useCapital) {
      const cities = this.citiesByCountry.get(best.iso3);
      if (cities && cities.length) {
        const city = pick(cities);
        lat = city.lat;
        lon = city.lon;
      }
    }
    return {
      iso3: best.iso3,
      lat: lat + rand(-0.5, 0.5),
      lon: lon + rand(-0.5, 0.5),
    };
  }

  chooseAiTarget(ai) {
    const candidates = [];
    for (const c of this.countries) {
      if (c === ai) continue;
      if (c.owner !== c.iso3) continue;
      if (c.iso3 === this.playerIso) continue;
      if (c.owner === this.playerIso) continue;
      if (this.isAllied(ai.iso3, c.iso3) || this.isCeasefire(ai.iso3, c.iso3)) continue;
      if (this.getRelation(ai.iso3, c.iso3).value > 35) continue;
      // Aggressive AI ignores powerScore disparity
      if (ai.aiPersonality !== "aggressive" && c.meta.powerScore > ai.meta.powerScore * 1.9) continue;
      const d = angularDistance(ai.center3D, c.center3D);
      let weight =
        (1.2 / (0.4 + d)) *
        (0.6 + Math.log10(Math.max(1e6, c.meta.population)) / 12) *
        (0.6 + c.meta.powerScore / 50);
      // Opportunistic: prefer weaker targets (low integrity)
      if (ai.aiPersonality === "opportunistic") {
        weight *= 1 + (1 - c.integrity / 100);
      }
      // Defensive: prefer nearby targets
      if (ai.aiPersonality === "defensive") {
        weight *= 1 + (1 - d);
      }
      candidates.push({ c, weight });
    }
    if (candidates.length === 0) return null;
    const total = candidates.reduce((s, x) => s + x.weight, 0);
    let r = Math.random() * total;
    for (const x of candidates) {
      r -= x.weight;
      if (r <= 0) {
        const c = x.c;
        const cities = this.citiesByCountry.get(c.iso3);
        const useCity = cities && cities.length && Math.random() < 0.7;
        const city = useCity ? pick(cities) : null;
        return {
          iso3: c.iso3,
          lat: (city?.lat ?? c.meta.capitalLat) + rand(-0.6, 0.6),
          lon: (city?.lon ?? c.meta.capitalLon) + rand(-0.6, 0.6),
        };
      }
    }
    return null;
  }

  updateAi(dt) {
    this.aiAccumulator += dt;
    if (this.aiAccumulator < 1) return;
    const seconds = this.aiAccumulator;
    this.aiAccumulator = 0;

    const playerStrength = this.player
      ? this.player.domination * 2 + this.player.controlledNations / 60
      : 0;

    for (const ai of this.countries) {
      if (ai.owner !== ai.iso3 || ai.iso3 === this.playerIso) continue;
      if (this.time < this.graceUntil) continue;

      const playerState = this.getRelationState(ai.iso3, this.playerIso);
      const alliedWithPlayer = playerState === "allied";
      const ceasefireWithPlayer = playerState === "ceasefire";

      // AI offers peace when heavily damaged
      if (ai.atWar && !ceasefireWithPlayer && !alliedWithPlayer) {
        const popLoss = 1 - ai.population / Math.max(1, ai.meta.population);
        if ((ai.integrity < 30 || popLoss > 0.4) && ai.hostility > 20) {
          const pendingPeace = this.offers.some(
            (o) => o.fromIso === ai.iso3 && o.toIso === this.playerIso && (o.type === "peace" || o.type === "truce") && (o.status === "pending" || o.status === "deferred")
          );
          if (!pendingPeace) {
            this.createOffer({ fromIso: ai.iso3, toIso: this.playerIso, type: "peace", terms: { duration: 180 }, duration: 45 });
            ai.hostility = clamp(ai.hostility - 20, 0, 100);
            this.toast(`${ai.name} seeks peace`, "good");
          }
        }
      }

      if (ai.cyberStunnedUntil > this.time) continue;
      if (ai.cooldown > 0) continue;

      let persAgg = 1.0;
      let persNuke = 1.0;
      if (ai.aiPersonality === "aggressive") { persAgg = 1.4; persNuke = 1.4; }
      else if (ai.aiPersonality === "defensive") { persAgg = 0.6; persNuke = 0.5; }
      else if (ai.aiPersonality === "opportunistic") { persAgg = 1.0; persNuke = 0.8; }
      else if (ai.aiPersonality === "mercantile") { persAgg = 0.7; persNuke = 0.6; }
      else if (ai.aiPersonality === "isolationist") { persAgg = 0.5; persNuke = 0.5; }
      else if (ai.aiPersonality === "scientific") { persAgg = 0.8; persNuke = 0.7; }

      const aggression =
        ai.aggression *
        persAgg *
        this.threat.aiAggression *
        (1 + this.tension / 130) *
        (1 + playerStrength * 0.45) *
        (ai.hostility > 50 ? 1.45 : 1);

      const playerTargets = this.countries.filter((c) => c.owner === this.playerIso);
      const recentlyProvoked = ai.provokedByPlayerAt != null && (this.time - ai.provokedByPlayerAt) < this.escalationDelay;
      const rel = this.getRelation(ai.iso3, this.playerIso);
      const wantsPlayer =
        playerTargets.length > 0 &&
        !alliedWithPlayer &&
        !ceasefireWithPlayer &&
        (this.nuclearWar ||
          (!recentlyProvoked &&
            (ai.hostility > 22 ||
              ai.atWar ||
              rel.atWar ||
              ai.provokedByPlayerAt != null)));

      if (wantsPlayer) {
        const target = this.choosePlayerTarget(ai, false);
        if (target) {
          const nukeWilling =
            ai.nukes > 0 &&
            (this.nuclearWar ||
              ai.hostility > (65 / persNuke) ||
              this.tension > 72 ||
              (ai.hostility > 40 && Math.random() < 0.18 * this.threat.nukeWillingness * persNuke));
          const type = nukeWilling ? "nuke" : "conventional";
          if (type === "nuke" && ai.nukes > 0) {
            ai.nukes -= 1;
            this.tension = clamp(this.tension + 8, 0, 100);
          } else if (ai.missiles < 1) {
            ai.cooldown = rand(6, 12) * this.threat.aiCooldown;
            continue;
          } else {
            ai.missiles -= 1;
          }
          this.spawnMissile({
            ownerIso: ai.iso3,
            isPlayer: false,
            type,
            targetIso: target.iso3,
            targetLat: target.lat,
            targetLon: target.lon,
          });
          ai.cooldown = rand(11, 24) * this.threat.aiCooldown;
          continue;
        }
      }

      if (Math.random() < aggression * 0.045) {
        const target = this.chooseAiTarget(ai);
        if (target && ai.missiles >= 1) {
          ai.missiles -= 1;
          this.spawnMissile({
            ownerIso: ai.iso3,
            isPlayer: false,
            type: "conventional",
            targetIso: target.iso3,
            targetLat: target.lat,
            targetLon: target.lon,
          });
          ai.cooldown = rand(12, 26) * this.threat.aiCooldown;
        } else {
          ai.cooldown = rand(8, 18);
        }
      } else {
        ai.cooldown = rand(2, 6);
      }
    }

    this.aiWorldTimer -= seconds;
    if (this.aiWorldTimer <= 0) {
      this.aiWorldTimer = rand(16, 34) * (this.threatKey === "high" ? 0.7 : 1);
      const majors = this.countries.filter(
        (c) => c.owner === c.iso3 && c.iso3 !== this.playerIso && c.meta.powerScore > 35 && c.missiles >= 1 && c.cyberStunnedUntil <= this.time
      );
      if (majors.length > 0) {
        const ai = pick(majors);
        const target = this.chooseAiTarget(ai);
        if (target) {
          ai.missiles -= 1;
          this.spawnMissile({
            ownerIso: ai.iso3,
            isPlayer: false,
            type: "conventional",
            targetIso: target.iso3,
            targetLat: target.lat,
            targetLon: target.lon,
          });
        }
      }
    }

    this.updateAiGlobal(seconds);
  }

  updateAiGlobal(seconds) {
    if (!this.player) return;
    const sovereignAis = () =>
      this.countries.filter((c) => c.owner === c.iso3 && c.iso3 !== this.playerIso && c.cyberStunnedUntil <= this.time);

    // ---- Diplomacy / influence / alliances ----
    this.aiDiploTimer -= seconds;
    if (this.aiDiploTimer <= 0) {
      this.aiDiploTimer = rand(8, 15);
      const ais = sovereignAis();
      if (ais.length >= 2) {
        const a = pick(ais);
        const bCandidates = ais.filter((x) => x !== a && !this.isAllied(x.iso3, a.iso3) && !this.getRelation(x.iso3, a.iso3).atWar);
        const b = pick(bCandidates);
        if (b) {
          const rel = this.getRelation(a.iso3, b.iso3);
          const border = (a.neighbors || []).includes(b.iso3);
          if ((rel.value > 42 || (border && rel.value > 25)) && Math.random() < 0.35) {
            this.formAlliance(a.iso3, b.iso3);
          }
        }
      }
      for (let i = 0; i < 2; i++) {
        const a = pick(ais);
        if (!a) continue;
        const b = pick(ais.filter((x) => x !== a && !this.getRelation(x.iso3, a.iso3).atWar));
        if (!b) continue;
        if (Math.random() < 0.5) {
          this.adjustRelation(a.iso3, b.iso3, rand(-2, 3));
        }
        if (Math.random() < 0.4 && b.meta.powerScore < a.meta.powerScore * 0.8 && !this.isAllied(a.iso3, b.iso3)) {
          this.addInfluence(a.iso3, b, rand(1.5, 4), { source: "diplomacy" });
        }
      }
      const friendlyCandidates = ais.filter(
        (c) =>
          !this.isAllied(c.iso3, this.playerIso) &&
          !this.isCeasefire(c.iso3, this.playerIso) &&
          !c.atWar &&
          this.getRelation(c.iso3, this.playerIso).value > 32
      );
      const friendly = pick(friendlyCandidates);
      if (
        friendly &&
        Math.random() < 0.3 &&
        !this.offers.some((o) => o.fromIso === friendly.iso3 && o.toIso === this.playerIso && o.type === "alliance" && (o.status === "pending" || o.status === "deferred"))
      ) {
        if (this.getRelation(friendly.iso3, this.playerIso).value > 40 || this.player.reputation > 0.55) {
          this.createOffer({ fromIso: friendly.iso3, toIso: this.playerIso, type: "alliance", duration: 50 });
        }
      }
    }

    // ---- Trade ----
    this.aiTradeTimer -= seconds;
    if (this.aiTradeTimer <= 0) {
      this.aiTradeTimer = rand(10, 18);
      const ais = sovereignAis();
      if (ais.length >= 2) {
        const exporter = pick(ais);
        const commodity = RESOURCE_IDS[Math.floor(Math.random() * RESOURCE_IDS.length)];
        const exporterRates = this.getCommodityRates(exporter);
        if (exporterRates[commodity].net > 5) {
          const importer = pick(
            ais.filter(
              (x) =>
                x !== exporter &&
                !this.isAllied(x.iso3, exporter.iso3) &&
                !this.getRelation(x.iso3, exporter.iso3).atWar &&
                this.getRelation(x.iso3, exporter.iso3).value > -25
            )
          );
          if (importer) {
            const qty = Math.round(rand(10, 26));
            this.createTradeDeal({
              importerIso: importer.iso3,
              exporterIso: exporter.iso3,
              commodity,
              qty,
              priceFactor: rand(0.9, 1.15),
              duration: rand(140, 240),
            });
          }
        }
      }
      const ai = pick(ais);
      if (ai && Math.random() < 0.35) {
        const hasPending = this.offers.some(
          (o) => o.fromIso === ai.iso3 && o.toIso === this.playerIso && o.type === "trade" && (o.status === "pending" || o.status === "deferred")
        );
        if (!hasPending && !this.isAllied(ai.iso3, this.playerIso) && this.getRelation(ai.iso3, this.playerIso).value > -25) {
          const pc = this.getPlayerCountry();
          if (pc) {
            const pcRates = this.getCommodityRates(pc);
            const aiRates = this.getCommodityRates(ai);
            const candidates = RESOURCE_IDS.filter(
              (cid) => (aiRates[cid].net > 4 && pcRates[cid].net < 0) || (pcRates[cid].net > 6 && aiRates[cid].net < -4)
            );
            if (candidates.length) {
              const commodity = pick(candidates);
              const playerImports = pcRates[commodity].net < 0;
              const qty = Math.round(rand(12, 24));
              const pf = rand(0.95, 1.15);
              const terms = {
                importerIso: playerImports ? this.playerIso : ai.iso3,
                exporterIso: playerImports ? ai.iso3 : this.playerIso,
                commodity,
                qty,
                priceFactor: pf,
                pricePerSec: qty * (COMMODITY_PRICE[commodity] || 0.02e9) * pf,
                duration: 180,
                counterCount: 0,
              };
              this.createOffer({ fromIso: ai.iso3, toIso: this.playerIso, type: "trade", terms, duration: 45 });
            }
          }
        }
      }
      for (const deal of this.tradeDeals) {
        if (!deal.active) continue;
        const involvesPlayer = deal.importerIso === this.playerIso || deal.exporterIso === this.playerIso;
        if (!involvesPlayer) continue;
        const otherIso = deal.importerIso === this.playerIso ? deal.exporterIso : deal.importerIso;
        if (this.getRelation(this.playerIso, otherIso).value < -35 && Math.random() < 0.5) {
          this.cancelTradeDeal(deal.id, otherIso, "hostile");
        }
      }
    }

    // ---- Covert operations ----
    this.aiCovertTimer -= seconds;
    if (this.aiCovertTimer <= 0) {
      this.aiCovertTimer = rand(14, 24);
      const ais = sovereignAis();
      const inConflictWithPlayer = (c) =>
        c.atWar ||
        c.provokedByPlayerAt != null ||
        c.hostility > 10 ||
        this.getRelation(c.iso3, this.playerIso).atWar;
      const cyberCandidates = ais.filter(
        (c) => !this.isAllied(c.iso3, this.playerIso) && !this.isCeasefire(c.iso3, this.playerIso) && inConflictWithPlayer(c)
      );
      const actor = pick(cyberCandidates);
      if (actor && Math.random() < 0.4) {
        if (this.player.counterintel && Math.random() < 0.35) {
          this.adjustRelation(actor.iso3, this.playerIso, -4);
          this.addEvent(`An attempted cyber intrusion by ${actor.name} was blocked by your counterintelligence.`, "cyber", {
            title: "Cyber Attack Blocked",
            category: "cyber",
            severity: "good",
            fromIso: actor.iso3,
          });
        } else {
          const op = CYBER_OPS[Math.floor(Math.random() * CYBER_OPS.length)];
          const pc = this.getPlayerCountry();
          if (pc) {
            this.applyCyberEffectTo(pc, op.id, actor);
            const identified = !this.player.counterintel || Math.random() < 0.65;
            this.emitEvent({
              title: `Cyber Attack: ${op.name}`,
              body: `${identified ? `${actor.name} is believed responsible for a` : "An unidentified actor launched a"} ${op.name.toLowerCase()} against your networks. ${this.cyberEffectSummary(op.id, pc)}.`,
              category: "cyber",
              severity: "critical",
              fromIso: actor.iso3,
              toIso: this.playerIso,
              responses: [
                { id: "attribute", label: "Attribute & Sanction", kind: "sanction" },
                { id: "retaliate", label: "Cyber Retaliation", kind: "retaliate" },
                { id: "fortify", label: "Harden Defenses", kind: "fortify" },
                { id: "ack", label: "Ignore", kind: "ack" },
              ],
              meta: { action: "cyber_alert", op: op.id },
            });
            this.toast(`Cyber attack against you: ${op.name}`, "bad");
            this.audio?.alarm?.();
          }
        }
      }
      const spyCandidates = ais.filter(
        (c) => !this.isAllied(c.iso3, this.playerIso) && !this.isCeasefire(c.iso3, this.playerIso) && inConflictWithPlayer(c) && this.getRelation(c.iso3, this.playerIso).value < -15
      );
      const spyActor = pick(spyCandidates);
      if (spyActor && Math.random() < 0.3) {
        const net = spyActor.spyNetworks.get(this.playerIso) || 0;
        if (net < 30) {
          const gain = rand(8, 16) * (this.player.counterintel ? 0.5 : 1);
          spyActor.spyNetworks.set(this.playerIso, Math.min(100, net + gain));
        } else if (Math.random() < 0.5) {
          const amount = clamp(spyActor.gdp * 0.004, 2e9, 40e9);
          const detected = Math.random() < 0.6 || !this.player.counterintel;
          this.player.treasury = Math.max(0, this.player.treasury - Math.min(this.player.treasury, amount));
          spyActor.gdp *= 0.995;
          this.emitEvent({
            title: detected ? `Espionage: ${spyActor.name} Caught` : "Suspicious Financial Activity",
            body: detected
              ? `${spyActor.name} agents siphoned ${formatMoney(amount)} from your treasury.`
              : `${formatMoney(amount)} has disappeared from your treasury in a suspected covert operation.`,
            category: "espionage",
            severity: "warning",
            fromIso: spyActor.iso3,
            toIso: this.playerIso,
            responses: [
              { id: "expel", label: "Expel Agents", kind: "expel" },
              { id: "sanction", label: "Sanction", kind: "sanction" },
              { id: "ack", label: "Ignore", kind: "ack" },
            ],
            meta: { action: "espionage_alert" },
          });
          this.toast(`Covert operation against you by ${spyActor.name}`, "bad");
        }
      }
      // AI-AI influence and absorption
      for (let i = 0; i < 2; i++) {
        const patron = pick(ais);
        if (!patron) continue;
        const targets = this.countries.filter(
          (c) =>
            c.owner === c.iso3 &&
            c.iso3 !== patron.iso3 &&
            c.iso3 !== this.playerIso &&
            !this.getRelation(patron.iso3, c.iso3).atWar &&
            this.getRelation(patron.iso3, c.iso3).value > 5
        );
        const target = pick(targets);
        if (target && Math.random() < 0.5) {
          this.addInfluence(patron.iso3, target, rand(2, 6), { source: "covert" });
        }
      }
    }

    // ---- Diplomatic offers to the player ----
    this.aiOfferTimer -= seconds;
    if (this.aiOfferTimer <= 0) {
      this.aiOfferTimer = rand(12, 22);
      const ais = sovereignAis();
      const ai = pick(ais);
      if (ai) {
        const rel = this.getRelation(ai.iso3, this.playerIso);
        const hasPending = this.offers.some(
          (o) => o.fromIso === ai.iso3 && o.toIso === this.playerIso && (o.status === "pending" || o.status === "deferred")
        );
        if (!hasPending) {
          if (rel.value > 25 && Math.random() < 0.3) {
            const amount = clamp(ai.gdp * 0.008, 4e9, 50e9);
            this.createOffer({ fromIso: ai.iso3, toIso: this.playerIso, type: "aid", terms: { direction: "offer", amount }, duration: 45 });
          } else if (rel.value < -25 && Math.random() < 0.35) {
            const demand = clamp(this.player.treasury * 0.08, 5e9, 80e9);
            this.createOffer({
              fromIso: ai.iso3,
              toIso: this.playerIso,
              type: "threat",
              terms: { demand, message: `${ai.name} demands ${formatMoney(demand)} or faces consequences.` },
              duration: 40,
            });
          } else if (ai.integrity < 45 && Math.random() < 0.4) {
            const amount = clamp(this.player.treasury * 0.03, 5e9, 40e9);
            this.createOffer({ fromIso: ai.iso3, toIso: this.playerIso, type: "aid", terms: { direction: "request", amount }, duration: 45 });
          } else if (ai.atWar && ai.integrity < 60 && Math.random() < 0.35) {
            this.createOffer({ fromIso: ai.iso3, toIso: this.playerIso, type: "truce", terms: { duration: 120 }, duration: 40 });
          }
        }
      }
    }
  }

  launchPlayerInterceptor() {
    if (!this.started || this.over || !this.player) return;
    const defender = this.countryByIso.get(this.playerIso);
    if (!defender || defender.interceptorStock < 1) {
      this.toast("No interceptors available — build more", "bad");
      return;
    }
    const incoming = this.getIncomingPlayerMissiles();
    if (incoming.length === 0) {
      this.toast("No incoming missiles to intercept", "bad");
      return;
    }
    // Pick the closest incoming missile (earliest ETA)
    const target = incoming.reduce((a, b) => {
      const etaA = a.duration - a.progress * a.duration;
      const etaB = b.duration - b.progress * b.duration;
      return etaA < etaB ? a : b;
    });
    this.launchInterceptor(this.playerIso, target);
    this.player.interceptors = defender.interceptorStock;
    this.toast("Interceptor launched", "good");
    this.audio?.interceptor?.();
  }

  addDefenseZone(centerLat, centerLon, radiusDeg) {
    const zone = {
      centerLat, centerLon,       radiusDeg: radiusDeg || 0.15,
      createdAt: this.time,
      duration: 60,
      active: true,
    };
    this.defenseZones.push(zone);
    if (this.defenseZones.length > 20) this.defenseZones.shift();
    this.audio?.defense?.();
    return zone;
  }

  setSpeed(speed) {
    this.speed = speed;
  }

  togglePause() {
    if (this.over) return;
    this.paused = !this.paused;
    this.audio?.click?.();
  }

  checkEnd() {
    if (!this.started || this.over || !this.player) return;
    const owned = this.countries.filter((c) => c.owner === this.playerIso);
    if (owned.length === 0) {
      this.end(false, "Every nation under your command has fallen. The war is over.");
      return;
    }
    this.updateEconomy(0);
    if (this.player.domination >= 0.6) {
      this.end(true, "You control 60% of the world's population. The planet answers to your command.");
    } else if (this.player.gdpShare >= 0.6) {
      this.end(true, "Your bloc commands 60% of global GDP. The world's economies run through you.");
    } else if (this.player.pocketShare >= 0.6) {
      this.end(true, "60% of the world's nations now answer to you. The planet is in your pocket.");
    }
  }

  end(victory, text) {
    if (this.over) return;
    this.over = true;
    this.victory = victory;
    this.paused = true;
    this.addEvent(victory ? "GLOBAL DOMINATION ACHIEVED" : "COMMAND COLLAPSED", victory ? "capture" : "nuke");
    this.audio?.stopMusic?.();
    if (victory) this.audio?.victory?.();
    else this.audio?.defeat?.();
    this.ui?.showEnd?.(this, victory, text);
  }

  getSelectedCountry() {
    if (!this.target) return null;
    return this.countryByIso.get(this.target.countryIso) || null;
  }

  getPlayerCountry() {
    return this.countryByIso.get(this.playerIso) || null;
  }

  getIncomingPlayerMissiles() {
    if (!this.playerIso) return [];
    return this.missiles.filter(
      (m) =>
        !m.dead &&
        m.type !== "interceptor" &&
        !m.isPlayer &&
        this.countryByIso.get(m.targetIso)?.owner === this.playerIso
    );
  }

  getStats() {
    return { ...this.stats };
  }
}
