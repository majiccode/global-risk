import {
  angularDistance,
  clamp,
  formatNum,
  formatPop,
  hashStr,
  latLonTo3D,
  slerp,
  vec3ToLatLon,
} from "./geo.js";
import { countryAtLatLon } from "./data.js";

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
    this.defenseZones = [];
    this.aiAccumulator = 0;
    this.aiWorldTimer = rand(18, 32);
    this.defeatChecked = false;
    this.cooldowns = { conventional: 0, nuke: 0 };

    for (const c of this.countries) {
      c.owner = c.iso3;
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
      c.hostility = 0;
      c.atWar = false;
      c.provokedByPlayerAt = null;
      c.cooldown = rand(6, 16);
      c.lastAttacker = null;
      c.isPlayer = false;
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

    this.player = {
      iso3: playerIso,
      treasury: startingTreasury,
      income: 0,
      missiles: initialMissiles(meta),
      interceptors: initialInterceptors(meta),
      maxInterceptors: Math.max(initialInterceptors(meta), initialInterceptors(meta)),
      nukes,
      nuclearCapable,
      missileCost,
      nukeCost,
      interceptorCost: clamp(meta.gdp * 0.0006, 2e9, 15e9),
      cyberCost: clamp(meta.gdp * 0.0005, 1.5e9, 12e9),
      cyberCapable: true,
      researchCost,
      researchActive: false,
      researchProgress: 0,
      researchTime: 60,
      controlledPop: 0,
      controlledGdp: 0,
      controlledNations: 1,
      domination: 0,
    };

    this.graceUntil = 16;
    this.addEvent(`Command established in ${country.name}. ${nuclearCapable ? `${formatNum(nukes)} warheads at your disposal.` : "Nuclear program available for development."}`, "info");
    this.addEvent("Rival command networks are watching. Maintain readiness.", "warning");

    this.renderer.playerIso = playerIso;
    this.renderer.autoRotate = false;
    this.renderer.target = null;
    this.renderer.preview = null;
    this.renderer.focusOn(country.centerLat, country.centerLon, 2.15);
    this.updateEconomy(0);
    this.ui?.onGameStart?.(this);
  }

  addEvent(text, type = "info") {
    this.events.unshift({
      id: (this.eventId = (this.eventId || 0) + 1),
      time: this.time,
      text,
      type,
    });
    if (this.events.length > 70) this.events.length = 70;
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

  spawnMissile({ ownerIso, isPlayer, type, targetIso, targetLat, targetLon, speedScale = 1 }) {
    const site = this.findLaunchSite(ownerIso, targetLat, targetLon);
    const fromVec = latLonTo3D(site.lat, site.lon);
    const toVec = latLonTo3D(targetLat, targetLon);
    const dist = angularDistance(fromVec, toVec);
    const isNuke = type === "nuke";
    const duration = (isNuke ? 5 + dist * 6.2 : 4 + dist * 5.1) * speedScale;
    const missile = {
      id: (this.missileId = (this.missileId || 0) + 1),
      ownerIso,
      isPlayer,
      type,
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
    };
    this.missiles.push(missile);
    this.missilesFired += isPlayer ? 1 : 0;

    // Pre-compute zone interception: check if missile path crosses any active defense zone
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
    } else {
      this.audio?.launch?.();
      if (isPlayer) {
        this.addEvent(`Missile launched: ${attacker?.name || ownerIso} → ${target?.name || targetIso}`, "launch");
      } else if (target?.owner === this.playerIso) {
        this.addEvent(`Incoming missile from ${attacker?.name || ownerIso} → ${target?.name || targetIso}`, "warning");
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
    let defense = targetCountry.defense * (targetCountry.interceptBonus || 1);
    if (targetCountry.owner === this.playerIso) defense *= this.threat.playerDefense;
    const chance = defense * (missile.type === "nuke" ? 0.55 : 0.95);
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
    if (defenderIso !== this.playerIso && defender.interceptorStock < 1) return;
    if (defenderIso !== this.playerIso) defender.interceptorStock -= 1;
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
    if (!this.started || this.over || this.paused) return;
    if (!this.target) {
      this.toast("Select an enemy nation on the globe first", "bad");
      return;
    }
    const targetCountry = this.countryByIso.get(this.target.countryIso);
    if (!targetCountry) return;
    if (targetCountry.owner === this.playerIso) {
      this.toast("That territory is under your control", "bad");
      return;
    }
    if (type === "conventional") {
      if (this.cooldowns.conventional > 0) return;
      if (this.player.missiles < 1) {
        this.toast("No conventional missiles available — build more", "bad");
        return;
      }
      this.player.missiles -= 1;
      this.cooldowns.conventional = 0.8;
      this.spawnMissile({
        ownerIso: this.playerIso,
        isPlayer: true,
        type: "conventional",
        targetIso: targetCountry.iso3,
        targetLat: this.target.lat,
        targetLon: this.target.lon,
      });
    } else {
      if (this.cooldowns.nuke > 0) return;
      if (!this.player.nuclearCapable) {
        this.toast("Your nation has no nuclear capability — fund the program", "bad");
        return;
      }
      if (this.player.nukes < 1) {
        this.toast("No warheads available — build more", "bad");
        return;
      }
      this.player.nukes -= 1;
      this.nukesUsed += 1;
      this.cooldowns.nuke = 5.5;
      this.tension = clamp(this.tension + 9, 0, 100);
      this.spawnMissile({
        ownerIso: this.playerIso,
        isPlayer: true,
        type: "nuke",
        targetIso: targetCountry.iso3,
        targetLat: this.target.lat,
        targetLon: this.target.lon,
      });
      this.onPlayerNuclearLaunch(targetCountry);
    }
    this.updateEconomy(0);
  }

  onPlayerNuclearLaunch(targetCountry) {
    targetCountry.hostility = 100;
    targetCountry.atWar = true;
    targetCountry.provokedByPlayerAt = this.time;
    const retaliateDelay = rand(6 + this.escalationDelay, 12 + this.escalationDelay);
    for (const c of this.countries) {
      if (c.iso3 === this.playerIso || c.owner !== c.iso3) continue;
      if (c.nukes > 0) {
        c.hostility = clamp(c.hostility + 26, 0, 100);
        if (c.iso3 === targetCountry.iso3 || Math.random() < 0.45) {
          this.scheduleRetaliation(c, retaliateDelay);
        }
      } else if (Math.random() < 0.25) {
        c.hostility = clamp(c.hostility + 8, 0, 100);
      }
    }
    if (this.nukesUsed >= 2 || this.tension >= 82) {
      this.triggerNuclearWar();
    } else {
      this.addEvent("Global tension spikes. Nuclear powers are mobilizing.", "warning");
    }
    this.notifyNeighborsOfAttack(targetCountry);
  }

  notifyNeighborsOfAttack(targetCountry) {
    // Neighbor countries react to a player strike — some help, some retaliate
    const targetNeighbors = targetCountry.neighbors || [];
    const player = this.countryByIso.get(this.playerIso);
    for (const iso3 of targetNeighbors) {
      const n = this.countryByIso.get(iso3);
      if (!n || n.owner !== n.iso3 || n.iso3 === this.playerIso) continue;
      const hostile = n.hostility > 30 || n.atWar;
      const friendly = n.trustTowardsPlayer > 0.65 && n.hostility < 35;
      const roll = Math.random();

      if (hostile && roll < 0.35) {
        // Neighbor cyber-attacks the player in response
        const success = Math.random() < (n.cyberPower * 0.5);
        this.player.treasury = Math.max(0, this.player.treasury - n.meta.gdp * 0.002);
        if (success) {
          const effect = this.pickCyberEffect();
          this.applyPlayerCyberEffect(effect, rand(30, 70));
          this.addEvent(`☣ Neighbor ${n.name} cyber-attacks you — ${effect.label}`, "cyber");
          this.toast(`${n.name} cyber-strikes back!`, "bad");
        } else {
          this.addEvent(`${n.name} attempts cyber retaliation but fails`, "cyber");
        }
      } else if (friendly && roll < 0.25) {
        // Friendly neighbor helps: intercept an incoming player missile or send money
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
    c.hostility = clamp(c.hostility + 20, 0, 100);
    c.atWar = true;
  }

  scheduleRetaliation(country, delay) {
    if (!country || country.nukes < 1) return;
    this.pendingRetaliations.push({
      iso3: country.iso3,
      at: this.time + delay,
    });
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
    this.cooldowns.conventional = Math.max(0, this.cooldowns.conventional - dt);
    this.cooldowns.nuke = Math.max(0, this.cooldowns.nuke - dt);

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
    const income = gdp * 0.00055 * this.threat.playerIncome;
    this.player.income = income;
    if (dt > 0) this.player.treasury += income * dt;
  }

  updateResearch(dt) {
    if (!this.player || !this.player.researchActive) return;
    this.player.researchProgress += dt;
    if (this.player.researchProgress >= this.player.researchTime) {
      this.player.researchActive = false;
      this.player.researchProgress = 0;
      this.player.nuclearCapable = true;
      this.player.nukes += 2;
      this.addEvent("Nuclear program complete. Two warheads have been assembled.", "nuke");
      this.toast("NUCLEAR PROGRAM COMPLETE — warheads available", "gold");
      this.audio?.nukeLaunch?.();
    }
  }

  updateCountries(dt) {
    for (const c of this.countries) {
      if (c.integrity < 100) {
        let rate = c.owner === this.playerIso ? c.recoveryRate * 1.6 : c.recoveryRate;
        if (c.powerOutageUntil > this.time) rate *= 0.35; // power outage slows recovery heavily
        c.integrity = Math.min(100, c.integrity + dt * rate);
      }
      const stunned = c.cyberStunnedUntil > this.time;
      const launchDisabled = c.launchDisabledUntil > this.time;
      const interceptDisabled = c.interceptDisabledUntil > this.time;
      if (c.owner === c.iso3 && !stunned) {
        if (!launchDisabled) {
          c.missiles = Math.min(c.maxMissiles, c.missiles + dt * 0.02);
        }
        if (!interceptDisabled) {
          c.interceptorStock = Math.min(c.maxInterceptors, c.interceptorStock + dt * 0.015);
        }
      }
      // Damaged countries respond slower: cooldown ticks slower at low integrity
      const integrityFactor = 0.4 + (c.integrity / 100) * 0.6;
      c.cooldown = Math.max(0, c.cooldown - dt * integrityFactor);
      if (stunned) {
        // Cyber stunned: no cooldown reduction, no regen
        c.cooldown = Math.max(c.cooldown, c.cooldown);
      }
    }
    if (this.player) {
      this.player.interceptors = Math.min(this.player.maxInterceptors, this.player.interceptors + dt * 0.015);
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
          if (this.player.interceptors >= 1) {
            this.player.interceptors -= 1;
            const defender = this.countryByIso.get(this.playerIso);
            if (defender) defender.interceptorStock = Math.max(0, defender.interceptorStock - 1);
            m.dead = true;
            m.intercepted = true;
            this.intercepts += 1;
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

  checkPathAgainstZones(path, spawnTime) {
    let bestZone = null;
    let bestProgress = 1;
    for (const zone of this.defenseZones) {
      if (!zone.active) continue;
      const age = spawnTime - zone.createdAt;
      if (age > zone.duration) continue;
      const centerVec = latLonTo3D(zone.centerLat, zone.centerLon);
      for (let i = 0; i < path.length; i++) {
        const d = (angularDistance(path[i].v, centerVec) * 180) / Math.PI;
        if (d < zone.radiusDeg) {
          const prog = path[i].t;
          if (prog < bestProgress) {
            bestProgress = prog;
            bestZone = zone;
          }
          break;
        }
      }
    }
    if (bestZone) return { zone: bestZone, interceptProgress: bestProgress };
    return null;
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
      if (this.time >= r.at) {
        const c = this.countryByIso.get(r.iso3);
        if (c && c.owner === c.iso3 && c.nukes > 0 && this.player) {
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
        }
        r.done = true;
      }
    }
    this.pendingRetaliations = this.pendingRetaliations.filter((r) => !r.done);
  }

  detonate(m) {
    const targetCountry =
      countryAtLatLon(this.countries, m.targetLat, m.targetLon) ||
      this.countryByIso.get(m.targetIso);
    if (!targetCountry) return;
    if (targetCountry.owner === m.ownerIso) return;

    const attacker = this.countryByIso.get(m.ownerIso);
    const isNuke = m.type === "nuke";
    const targetOwnerIso = targetCountry.owner;
    const nearPlayer = targetOwnerIso === this.playerIso;

    const integrityDamage = isNuke ? rand(42, 61) : rand(7, 14);
    const popFrac = isNuke ? rand(0.025, 0.07) : rand(0.0015, 0.005);
    const popKill = Math.round(targetCountry.population * popFrac);
    targetCountry.population = Math.max(0, targetCountry.population - popKill);
    targetCountry.integrity = Math.max(0, targetCountry.integrity - integrityDamage);
    targetCountry.gdp *= isNuke ? 0.8 : 0.975;
    targetCountry.military = Math.max(0, targetCountry.military * (isNuke ? 0.8 : 0.985));
    targetCountry.lastAttacker = m.ownerIso;

    if (m.isPlayer) {
      targetCountry.hostility = clamp(targetCountry.hostility + (isNuke ? 100 : 22), 0, 100);
      targetCountry.atWar = true;
      targetCountry.provokedByPlayerAt = this.time;
      const retaliateDelay = rand(6 + this.escalationDelay, 12 + this.escalationDelay);
      if (targetCountry.nukes > 0 && targetCountry.hostility > 55 && Math.random() < 0.4) {
        this.scheduleRetaliation(targetCountry, retaliateDelay);
      }
      if (!isNuke) this.notifyNeighborsOfAttack(targetCountry);
    }

    const radius = isNuke ? rand(2.6, 4.2) : rand(0.8, 1.6);
    this.damageCities(targetCountry, m.targetLat, m.targetLon, radius, isNuke);

    this.renderer.addScar(
      m.targetLat,
      m.targetLon,
      isNuke ? "nuke" : "conventional",
      isNuke ? rand(0.032, 0.05) : rand(0.008, 0.014)
    );
    this.renderer.addExplosion(m.targetLat, m.targetLon, isNuke ? "nuke" : "conventional", isNuke ? 1.4 : 1, nearPlayer);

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
    } else {
      this.audio?.explosion?.();
      this.addEvent(
        `${attacker?.name || m.ownerIso} missile strike on ${targetCountry.name} · ${formatPop(popKill)} casualties`,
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
    country.integrity = 35;
    country.population = Math.round(country.population * 0.92);
    country.gdp *= 0.9;
    country.cooldown = rand(8, 16);
    country.hostility = 0;
    country.atWar = false;

    if (attackerIso === this.playerIso) {
      this.captures += 1;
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
      const score =
        c.gdp / 1e12 +
        c.population / 1e9 +
        (c.iso3 === this.playerIso ? 2 : 0) +
        (preferCapital ? 1.5 : Math.random());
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
      if (c.meta.powerScore > ai.meta.powerScore * 1.9) continue;
      const d = angularDistance(ai.center3D, c.center3D);
      const weight =
        (1.2 / (0.4 + d)) *
        (0.6 + Math.log10(Math.max(1e6, c.meta.population)) / 12) *
        (0.6 + c.meta.powerScore / 50);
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
      if (ai.cyberStunnedUntil > this.time) continue;
      if (ai.cooldown > 0) continue;

      const aggression =
        ai.aggression *
        this.threat.aiAggression *
        (1 + this.tension / 130) *
        (1 + playerStrength * 0.45) *
        (ai.hostility > 50 ? 1.45 : 1);

      const playerTargets = this.countries.filter((c) => c.owner === this.playerIso);
      const recentlyProvoked = ai.provokedByPlayerAt != null && (this.time - ai.provokedByPlayerAt) < this.escalationDelay;
      const wantsPlayer =
        playerTargets.length > 0 &&
        (this.nuclearWar ||
          (!recentlyProvoked && (ai.hostility > 22 || ai.atWar)) ||
          Math.random() < aggression * 0.03);

      if (wantsPlayer) {
        const target = this.choosePlayerTarget(ai, false);
        if (target) {
          const nukeWilling =
            ai.nukes > 0 &&
            (this.nuclearWar ||
              ai.hostility > 65 ||
              this.tension > 72 ||
              (ai.hostility > 40 && Math.random() < 0.18 * this.threat.nukeWillingness));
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
        (c) => c.owner === c.iso3 && c.iso3 !== this.playerIso && c.meta.powerScore > 35 && c.missiles >= 1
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
  }

  buildMissile() {
    if (!this.started || this.over || !this.player) return;
    if (this.player.treasury < this.player.missileCost) {
      this.toast("Insufficient treasury for a missile", "bad");
      return;
    }
    this.player.treasury -= this.player.missileCost;
    this.player.missiles += 1;
    this.toast("Missile produced", "good");
    this.audio?.build?.();
  }

  buildNuke() {
    if (!this.started || this.over || !this.player) return;
    if (!this.player.nuclearCapable) {
      this.toast("Nuclear capability required — fund the program first", "bad");
      return;
    }
    if (this.player.treasury < this.player.nukeCost) {
      this.toast("Insufficient treasury for a warhead", "bad");
      return;
    }
    this.player.treasury -= this.player.nukeCost;
    this.player.nukes += 1;
    this.toast("Warhead assembled", "gold");
    this.audio?.build?.();
  }

  buildInterceptor() {
    if (!this.started || this.over || !this.player) return;
    if (this.player.interceptors >= this.player.maxInterceptors) {
      this.toast("Interceptor stock at capacity", "bad");
      return;
    }
    if (this.player.treasury < this.player.interceptorCost) {
      this.toast("Insufficient treasury for an interceptor", "bad");
      return;
    }
    this.player.treasury -= this.player.interceptorCost;
    this.player.interceptors += 1;
    this.toast("Interceptor ready", "good");
    this.audio?.build?.();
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

  launchCyberAttack(targetIso) {
    if (!this.started || this.over || !this.player) return;
    if (!this.player.cyberCapable) {
      this.toast("Cyber capability not available", "bad");
      return;
    }
    if (this.player.treasury < this.player.cyberCost) {
      this.toast("Insufficient treasury for a cyber attack", "bad");
      return;
    }
    const target = this.countryByIso.get(targetIso);
    if (!target) return;
    if (target.owner === this.playerIso) {
      this.toast("Cannot cyber-attack your own territory", "bad");
      return;
    }
    // Success chance based on attacker cyberPower vs defender cyberDefense
    const attacker = this.countryByIso.get(this.playerIso);
    const power = attacker ? attacker.cyberPower : 1;
    const defense = target.cyberDefense || 1;
    const successChance = clamp(0.35 + (power - defense) * 0.18, 0.15, 0.85);
    this.player.treasury -= this.player.cyberCost;

    if (Math.random() < successChance) {
      const effect = this.pickCyberEffect();
      effect.apply(target);
      const stunSeconds = rand(25, 55) * (1 + (target.integrityDamageTaken / 100));
      target.cyberStunnedUntil = this.time + stunSeconds;
      target.hostility = clamp(target.hostility + 30, 0, 100);
      target.atWar = true;
      this.addEvent(`☣ Cyber attack on ${target.name} succeeded — ${effect.label} (${Math.round(stunSeconds)}s)`, "cyber");
      this.toast(`Cyber strike hit ${target.name}`, "good");
      this.audio?.build?.();
    } else {
      target.hostility = clamp(target.hostility + 15, 0, 100);
      this.addEvent(`☣ Cyber attack on ${target.name} failed — traceback detected`, "cyber");
      this.toast(`Cyber strike on ${target.name} failed`, "bad");
      this.audio?.click?.();
    }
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
    return zone;
  }

  startResearch() {
    if (!this.started || this.over || !this.player) return;
    if (this.player.nuclearCapable) return;
    if (this.player.researchActive) return;
    if (this.player.treasury < this.player.researchCost) {
      this.toast("Insufficient treasury for a nuclear program", "bad");
      return;
    }
    this.player.treasury -= this.player.researchCost;
    this.player.researchActive = true;
    this.player.researchProgress = 0;
    this.addEvent("Nuclear program initiated. Warhead assembly begins.", "info");
    this.toast("Nuclear program initiated", "gold");
    this.audio?.build?.();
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
    }
  }

  end(victory, text) {
    if (this.over) return;
    this.over = true;
    this.victory = victory;
    this.paused = true;
    this.addEvent(victory ? "GLOBAL DOMINATION ACHIEVED" : "COMMAND COLLAPSED", victory ? "capture" : "nuke");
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
}
