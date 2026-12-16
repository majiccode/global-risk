import { AudioManager } from "./audio.js";
import { formatPop, formatMoney, formatMoneyB, formatNum, formatDistanceKm, flagEmoji } from "./geo.js";
import { TECH_TREE } from "./game.js";

const THREAT_PRESETS = {
  low: { aiAggression: 0.6, aiCooldown: 1.45, playerIncome: 1.22, playerDefense: 1.15, nukeWillingness: 0.55 },
  standard: { aiAggression: 1, aiCooldown: 1, playerIncome: 1, playerDefense: 1, nukeWillingness: 1 },
  high: { aiAggression: 1.45, aiCooldown: 0.7, playerIncome: 0.86, playerDefense: 0.92, nukeWillingness: 1.45 },
};

const THREAT_DESC = {
  low: "Low doctrine. Rivals are cautious, intercept reliably, and rarely escalate.",
  standard: "Standard doctrine. Rivals defend, intercept, and retaliate when provoked.",
  high: "High doctrine. Rivals are aggressive, launch often, and escalate quickly.",
};

export class UIController {
  constructor(game, renderer, audio, world) {
    this.game = game;
    this.renderer = renderer;
    this.audio = audio;
    this.world = world;
    this.el = {};
    this.lastSecond = 0;
    this._bindElements();
    this._bindEvents();
    this._initStartScreen();
    this.el["start-screen"]?.classList.remove("hidden");
  }

  _bindElements() {
    const ids = [
      "loading", "loading-sub", "start-screen", "start-data-meta",
      "threat-segmented", "threat-desc", "nation-search", "random-nation", "nation-grid",
      "hud", "player-flag", "player-name", "player-sub", "player-integrity-val", "player-integrity-bar",
      "stat-treasury", "stat-income", "stat-missiles", "stat-interceptors", "stat-nukes", "stat-nations", "stat-population",
      "domination-pct", "domination-bar", "game-clock", "btn-pause",
      "world-pop-controlled", "defcon-value", "tension-val", "tension-bar",
      "btn-help", "btn-sound", "btn-restart", "btn-diplomacy",
      "diplomacy-panel", "diplomacy-close", "diplomacy-list",
      "tech-panel", "tech-close", "tech-content",
      "target-panel", "target-close", "target-flag", "target-eyebrow", "target-name", "target-sub",
      "target-integrity-val", "target-integrity-bar", "target-pop", "target-gdp", "target-mil",
      "target-nukes", "target-defense", "target-distance", "target-owner-line",
      "btn-conventional", "conv-meta", "btn-nuke", "nuke-meta", "btn-launch-interceptor", "int-meta", "btn-launch-cyber", "cyber-meta", "btn-focus",
      "btn-propose-alliance", "ally-meta", "btn-offer-peace", "peace-meta",
      "btn-build-missile", "build-missile-cost", "btn-build-interceptor", "build-interceptor-cost", "btn-build-nuke", "build-nuke-cost",
      "btn-research", "research-cost", "zoom-value",
      "alerts", "toasts",
      "help-panel", "help-close",
      "end-screen", "end-kicker", "end-title", "end-text", "end-pop", "end-nations", "end-nukes", "end-missiles", "end-intercepted", "end-hit", "end-cas-inf", "end-cas-suf", "end-cap-loss", "end-cyber", "end-restart",
    ];
    for (const id of ids) {
      this.el[id] = document.getElementById(id);
    }
  }

  _bindEvents() {
    // Threat picker
    const seg = this.el["threat-segmented"];
    if (seg) {
      seg.addEventListener("click", (e) => {
        const btn = e.target.closest("button[data-threat]");
        if (!btn) return;
        const key = btn.dataset.threat;
        this._setThreatUI(key);
        if (this.game.started) {
          this.game.threatKey = key;
          this.game.threat = THREAT_PRESETS[key] || THREAT_PRESETS.standard;
        }
        this.audio?.play?.("toggle");
      });
    }

    // Nation search
    const search = this.el["nation-search"];
    if (search) {
      search.addEventListener("input", (e) => this._renderNationGrid(e.target.value));
    }

    // Random nation
    const rnd = this.el["random-nation"];
    if (rnd) {
      rnd.addEventListener("click", () => {
        const playable = this.world.countries.filter((c) => c.meta.playable);
        const pick = playable[Math.floor(Math.random() * playable.length)];
        this._selectNation(pick.iso3);
        this.audio?.play?.("click");
      });
    }

    // Start screen nation selection handled via _renderNationGrid click delegation

    // HUD controls
    const pause = this.el["btn-pause"];
    if (pause) {
      pause.addEventListener("click", () => {
        this.game.togglePause();
        this.audio?.play?.("click");
        this._refreshPauseButton();
      });
    }

    const speeds = this.el.hud?.querySelectorAll?.('[data-speed]') || [];
    speeds.forEach((b) => {
      b.addEventListener("click", () => {
        const sp = parseInt(b.dataset.speed, 10);
        this.game.setSpeed(sp);
        speeds.forEach((x) => x.classList.toggle("active", x === b));
        this.audio?.play?.("click");
      });
    });

    // Top actions
    const help = this.el["btn-help"];
    if (help) {
      help.addEventListener("click", () => {
        this.el["help-panel"].classList.remove("hidden");
        this.audio?.play?.("click");
      });
    }
    const helpClose = this.el["help-close"];
    if (helpClose) {
      helpClose.addEventListener("click", () => {
        this.el["help-panel"].classList.add("hidden");
        this.audio?.play?.("click");
      });
    }

    const soundBtn = this.el["btn-sound"];
    if (soundBtn) {
      soundBtn.addEventListener("click", () => {
        const on = !this.audio.enabled;
        this.audio.setEnabled(on);
        soundBtn.classList.toggle("off", !on);
        this.audio?.play?.("toggle");
      });
    }

    const restart = this.el["btn-restart"];
    if (restart) {
      restart.addEventListener("click", () => {
        this._returnToStart();
        this.audio?.play?.("click");
      });
    }

    // Diplomacy
    const btnDip = this.el["btn-diplomacy"];
    if (btnDip) {
      btnDip.addEventListener("click", () => {
        const hidden = this.el["diplomacy-panel"].classList.contains("hidden");
        if (hidden) {
          this._openDiplomacy();
        } else {
          this._closeDiplomacy();
        }
        this.audio?.play?.("click");
      });
    }
    const dipClose = this.el["diplomacy-close"];
    if (dipClose) {
      dipClose.addEventListener("click", () => {
        this._closeDiplomacy();
        this.audio?.play?.("click");
      });
    }

    // Propose alliance
    const btnAlly = this.el["btn-propose-alliance"];
    if (btnAlly) {
      btnAlly.addEventListener("click", () => {
        const c = this.game.getSelectedCountry();
        if (!c) return;
        this.game.formAlliance(this.game.playerIso, c.iso3);
        this.refreshTarget(this.game);
        if (!this.el["diplomacy-panel"].classList.contains("hidden")) this._renderDiplomacyList();
        this.audio?.play?.("click");
      });
    }

    // Offer peace
    const btnPeace = this.el["btn-offer-peace"];
    if (btnPeace) {
      btnPeace.addEventListener("click", () => {
        const c = this.game.getSelectedCountry();
        if (!c) return;
        this.game.offerCeasefire(this.game.playerIso, c.iso3, 60 + Math.floor(Math.random() * 60));
        this.refreshTarget(this.game);
        if (!this.el["diplomacy-panel"].classList.contains("hidden")) this._renderDiplomacyList();
        this.audio?.play?.("click");
      });
    }

    // Tech panel
    const btnTech = this.el["btn-research"];
    if (btnTech) {
      btnTech.addEventListener("click", () => {
        const hidden = this.el["tech-panel"].classList.contains("hidden");
        if (hidden) {
          this._openTechPanel();
        } else {
          this._closeTechPanel();
        }
        this.audio?.play?.("click");
      });
    }
    const techClose = this.el["tech-close"];
    if (techClose) {
      techClose.addEventListener("click", () => {
        this._closeTechPanel();
        this.audio?.play?.("click");
      });
    }
    const techTabs = this.el.hud?.querySelectorAll?.(".tech-tab") || [];
    techTabs.forEach((tab) => {
      tab.addEventListener("click", () => {
        techTabs.forEach((t) => t.classList.toggle("active", t === tab));
        this._renderTechPanel(tab.dataset.branch);
        this.audio?.play?.("click");
      });
    });
    const techContent = this.el["tech-content"];
    if (techContent) {
      techContent.addEventListener("click", (e) => {
        const btn = e.target.closest(".tech-btn");
        if (!btn) return;
        const branch = btn.dataset.branch;
        const level = parseInt(btn.dataset.level, 10);
        const state = this.game.player.techs[branch];
        if (state.level + 1 !== level) return;
        this.game.startBranchResearch(branch);
        this._renderTechPanel();
        this.audio?.play?.("build");
      });
    }

    // Target panel
    const tClose = this.el["target-close"];
    if (tClose) {
      tClose.addEventListener("click", () => {
        this.game.clearTarget();
        this.audio?.play?.("click");
      });
    }
    const btnConv = this.el["btn-conventional"];
    if (btnConv) {
      btnConv.addEventListener("click", () => {
        this.game.launchPlayerStrike("conventional");
        this.audio?.play?.("launch");
      });
    }
    const btnNuke = this.el["btn-nuke"];
    if (btnNuke) {
      btnNuke.addEventListener("click", () => {
        this.game.launchPlayerStrike("nuke");
        this.audio?.play?.("nukeLaunch");
      });
    }
    const btnFocus = this.el["btn-focus"];
    if (btnFocus) {
      btnFocus.addEventListener("click", () => {
        const c = this.game.getSelectedCountry();
        if (c) this.renderer.focusCountry(c, 2.4);
        this.audio?.play?.("click");
      });
    }

    // Action bar
    const bm = this.el["btn-build-missile"];
    if (bm) {
      bm.addEventListener("click", () => {
        this.game.buildMissile();
        this.audio?.play?.("build");
      });
    }
    const bn = this.el["btn-build-nuke"];
    if (bn) {
      bn.addEventListener("click", () => {
        this.game.buildNuke();
        this.audio?.play?.("build");
      });
    }
    const bi = this.el["btn-build-interceptor"];
    if (bi) {
      bi.addEventListener("click", () => {
        this.game.buildInterceptor();
        this.audio?.play?.("build");
      });
    }
    const li = this.el["btn-launch-interceptor"];
    if (li) {
      li.addEventListener("click", () => {
        this.game.launchPlayerInterceptor();
        this.audio?.play?.("interceptor");
      });
    }
    const lc = this.el["btn-launch-cyber"];
    if (lc) {
      lc.addEventListener("click", () => {
        const c = this.game.getSelectedCountry();
        if (c) this.game.launchCyberAttack(c.iso3);
        this.audio?.play?.("click");
      });
    }
    const br = this.el["btn-research"];
    if (br) {
      br.addEventListener("click", () => {
        this.audio?.play?.("build");
      });
    }

    // End screen
    const er = this.el["end-restart"];
    if (er) {
      er.addEventListener("click", () => {
        this._returnToStart();
        this.audio?.play?.("click");
      });
    }

    // Hotkeys
    window.addEventListener("keydown", (e) => {
      if (e.target.tagName === "INPUT" || e.target.tagName === "TEXTAREA") return;
      const k = e.key.toLowerCase();
      if (k === " ") {
        e.preventDefault();
        this.game.togglePause();
        this._refreshPauseButton();
        this.audio?.play?.("click");
      } else if (k === "1") {
        e.preventDefault();
        this.game.launchPlayerStrike("conventional");
        this.audio?.play?.("launch");
      } else if (k === "2") {
        e.preventDefault();
        this.game.launchPlayerStrike("nuke");
        this.audio?.play?.("nukeLaunch");
      } else if (k === "f") {
        e.preventDefault();
        const c = this.game.getSelectedCountry();
        if (c) this.renderer.focusCountry(c, 2.4);
        this.audio?.play?.("click");
      } else if (k === "b") {
        e.preventDefault();
        this.game.buildMissile();
        this.audio?.play?.("build");
      } else if (k === "n") {
        e.preventDefault();
        this.game.buildNuke();
        this.audio?.play?.("build");
      } else if (k === "i") {
        e.preventDefault();
        this.game.launchPlayerInterceptor();
        this.audio?.play?.("interceptor");
      } else if (k === "c") {
        e.preventDefault();
        const c = this.game.getSelectedCountry();
        if (c) this.game.launchCyberAttack(c.iso3);
        this.audio?.play?.("click");
      } else if (k === "v") {
        e.preventDefault();
        this.game.buildInterceptor();
        this.audio?.play?.("build");
      } else if (k === "escape") {
        this.game.clearTarget();
        this.audio?.play?.("click");
      }
    });
  }

  _setThreatUI(key) {
    const seg = this.el["threat-segmented"];
    if (!seg) return;
    seg.querySelectorAll("button").forEach((b) => {
      b.classList.toggle("active", b.dataset.threat === key);
    });
    const desc = this.el["threat-desc"];
    if (desc) desc.textContent = THREAT_DESC[key] || THREAT_DESC.standard;
  }

  _initStartScreen() {
    this._setThreatUI("standard");
    const meta = this.el["start-data-meta"];
    if (meta && this.world) {
      meta.textContent = `${this.world.totalNations} NATIONS · ${formatPop(this.world.worldPopulation)} PEOPLE`;
    }
    this._renderNationGrid("");
  }

  _renderNationGrid(filter = "") {
    const grid = this.el["nation-grid"];
    if (!grid) return;
    const f = filter.toLowerCase().trim();
    grid.innerHTML = "";
    const list = this.world.countries
      .filter((c) => c.meta.playable)
      .filter((c) => !f || c.name.toLowerCase().includes(f) || c.iso3.toLowerCase().includes(f))
      .sort((a, b) => a.name.localeCompare(b.name));
    const frag = document.createDocumentFragment();
    for (const c of list) {
      const card = document.createElement("button");
      card.className = "nation-card";
      card.type = "button";
      card.dataset.iso3 = c.iso3;
      const meta = c.meta;
      const dots = [];
      if (meta.nukes > 0 || this._isNatoSharing(c.iso3)) dots.push({ cls: "nuclear", title: "Nuclear power" });
      else if (meta.latent) dots.push({ cls: "latent", title: "Latent program" });
      let dotHtml = "";
      for (const d of dots) {
        dotHtml += `<span class="nc-badge ${d.cls}" title="${d.title}"></span>`;
      }
      card.innerHTML = `
        <div class="nc-top">
          <div class="nc-flag">${flagEmoji(meta.iso2 || c.iso3)}</div>
          <div class="nc-name">${this._escape(c.name)}</div>
          <div class="nc-badges">${dotHtml}</div>
        </div>
        <div class="nc-region">${this._escape(meta.region)}</div>
        <div class="nc-stats">
          <div><b>${formatPop(meta.population)}</b> people</div>
          <div><b>${formatMoneyB(meta.gdp)}</b> GDP</div>
          <div><b>${formatNum(meta.militaryPersonnel)}</b> mil.</div>
          <div><b>${meta.powerScore}</b> power</div>
        </div>
        <div class="nc-power" style="width:${Math.min(meta.powerScore, 100)}%"></div>
      `;
      card.addEventListener("click", () => {
        this._selectNation(c.iso3);
        this.audio?.play?.("click");
      });
      frag.appendChild(card);
    }
    grid.appendChild(frag);
  }

  _isNatoSharing(iso3) {
    return ["DEU", "TUR", "ITA", "BEL", "NLD"].includes(iso3);
  }

  _selectNation(iso3) {
    const country = this.world.countries.find((c) => c.iso3 === iso3);
    if (!country) return;
    // Persist threat choice into game presets lookup (mutate game.threat map key)
    const key = this.el["threat-segmented"]?.querySelector("button.active")?.dataset?.threat || "standard";
    this.game.start(iso3, key);
    this.el["start-screen"].classList.add("hidden");
    this.el["hud"].classList.remove("hidden");
    this.renderer.autoRotate = false;
    this.audio?.init?.();
    this.audio?.ensure?.();
  }

  _returnToStart() {
    this.game.reset();
    this.el["end-screen"].classList.add("hidden");
    this.el["hud"].classList.add("hidden");
    this.el["target-panel"].classList.add("hidden");
    this.el["start-screen"].classList.remove("hidden");
    this.renderer.playerIso = null;
    this.renderer.target = null;
    this.renderer.preview = null;
    this.renderer.autoRotate = true;
    this.renderer.flashAmount = 0;
    this.renderer.shake = 0;
    this.renderer.scars = [];
    this.renderer.explosions = [];
    this.el["alerts"].innerHTML = "";
    this._renderNationGrid("");
  }

  /* ---------- lifecycle callbacks used by Game ---------- */

  onGameStart(game) {
    this._refreshPauseButton();
    this.update(game, 0);
    this.refreshTarget(game);
    this.updateActionBar(game);
  }

  refreshTarget(game) {
    const panel = this.el["target-panel"];
    const c = game.getSelectedCountry();
    if (!c || !game.target) {
      panel.classList.add("hidden");
      this.renderer.target = null;
      this.renderer.preview = null;
      return;
    }
    panel.classList.remove("hidden");
    const meta = c.meta;
    const iso2 = meta.iso2 || c.iso3;
    this.el["target-flag"].textContent = flagEmoji(iso2);
    const owner = game.countryByIso.get(c.owner);
    const isPlayer = c.owner === game.playerIso;
    this.el["target-eyebrow"].textContent = isPlayer ? "TARGET: FRIENDLY TERRITORY" : "TARGET DESIGNATED";
    this.el["target-name"].textContent = c.name;
    this.el["target-sub"].textContent = `${meta.capital || ""} · ${meta.region}`;
    this.el["target-integrity-val"].textContent = `${Math.round(c.integrity)}%`;
    this.el["target-integrity-bar"].style.width = `${clamp01(c.integrity / 100) * 100}%`;
    this.el["target-pop"].textContent = formatPop(c.population);
    this.el["target-gdp"].textContent = formatMoney(c.gdp);
    this.el["target-mil"].textContent = formatNum(c.military);
    this.el["target-nukes"].textContent = c.nukes;
    this.el["target-defense"].textContent = (c.defense * 100).toFixed(0) + "%";
    const dist = game.preview
      ? formatDistanceKm(angularDistance(game.preview.fromLat, game.preview.fromLon, game.preview.toLat, game.preview.toLon))
      : "—";
    this.el["target-distance"].textContent = dist;

    // owner line
    const ownerLine = this.el["target-owner-line"];
    if (isPlayer) {
      ownerLine.textContent = "Territory under your command — cannot strike.";
      ownerLine.className = "target-owner-line friendly";
    } else {
      const att = c.lastAttacker ? game.countryByIso.get(c.lastAttacker) : null;
      ownerLine.textContent = att ? `Last struck by ${att.name}` : "Uncontested";
      ownerLine.className = "target-owner-line";
    }

    // weapon costs / disabled
    const conv = this.el["btn-conventional"];
    const nuke = this.el["btn-nuke"];
    const intBtn = this.el["btn-launch-interceptor"];
    const p = game.player;
    const convCost = p.missileCost;
    const nukeCost = p.nukeCost;
    conv.disabled = p.missiles < 1 || game.cooldowns.conventional > 0;
    nuke.disabled = !p.nuclearCapable || p.nukes < 1 || game.cooldowns.nuke > 0;
    this.el["conv-meta"].textContent = `${Math.round(convCost / 1e9)}B · ~10 dmg`;
    this.el["nuke-meta"].textContent = `${Math.round(nukeCost / 1e9)}B · ~50 dmg`;

    // interceptor launch
    const incoming = game.getIncomingPlayerMissiles();
    if (intBtn) {
      intBtn.disabled = p.interceptors < 1 || incoming.length === 0;
      const eta = incoming.length > 0
        ? Math.max(0, incoming[0].duration - incoming[0].progress * incoming[0].duration)
        : 0;
      this.el["int-meta"].textContent = `${p.interceptors} · ETA ${Math.ceil(eta)}s`;
    }

    // cyber attack
    const cyberBtn = this.el["btn-launch-cyber"];
    const targetC = game.getSelectedCountry();
    if (cyberBtn) {
      const canCyber = targetC && targetC.owner !== p.iso3 && p.cyberCapable && p.treasury >= p.cyberCost && game.cooldowns.nuke <= 0;
      cyberBtn.disabled = !canCyber;
      this.el["cyber-meta"].textContent = `${formatMoney(p.cyberCost)} · disrupt ${targetC?.name || ""}`;
    }

    // diplomacy buttons
    const allyBtn = this.el["btn-propose-alliance"];
    const peaceBtn = this.el["btn-offer-peace"];
    if (allyBtn && peaceBtn && targetC && targetC.owner !== p.iso3) {
      const rel = game.getRelationState(p.iso3, targetC.iso3);
      const isAllied = rel === "allied";
      const isCeasefire = rel === "ceasefire";
      allyBtn.classList.toggle("hidden", isAllied);
      peaceBtn.classList.toggle("hidden", !isCeasefire && rel !== "peace");
      // show peace only when at war (hostility > 0 or atWar)
      const atWar = targetC.atWar || targetC.hostility > 0;
      peaceBtn.style.display = atWar ? "" : "none";
      allyBtn.style.display = "";
      this.el["ally-meta"].textContent = "mutual defense pact";
      this.el["peace-meta"].textContent = isCeasefire ? "ceasefire active" : "ceasefire treaty";
    } else if (allyBtn && peaceBtn) {
      allyBtn.style.display = "none";
      peaceBtn.style.display = "none";
    }
  }

  /* ---------- Diplomacy panel ---------- */

  _openDiplomacy() {
    this.el["diplomacy-panel"].classList.remove("hidden");
    this._renderDiplomacyList();
  }

  _closeDiplomacy() {
    this.el["diplomacy-panel"].classList.add("hidden");
  }

  _renderDiplomacyList() {
    const list = this.el["diplomacy-list"];
    if (!list || !this.game.player) return;
    const p = this.game.player;
    list.innerHTML = "";
    const frag = document.createDocumentFragment();
    for (const c of this.game.countries) {
      if (c.iso3 === p.iso3 || c.owner !== c.iso3) continue;
      const rel = this.game.getRelationState(p.iso3, c.iso3);
      const row = document.createElement("div");
      row.className = "diplomacy-row";
      const label =
        rel === "allied" ? "ALLIED" : rel === "ceasefire" ? "CEASEFIRE" : c.atWar || c.hostility > 0 ? "HOSTILE" : "PEACE";
      const badgeClass = rel === "allied" ? "dip-allied" : rel === "ceasefire" ? "dip-ceasefire" : c.atWar || c.hostility > 0 ? "dip-hostile" : "dip-peace";
      row.innerHTML = `
        <div class="dip-info">
          <div class="dip-name">${flagEmoji(c.meta.iso2 || c.iso3)} ${this._escape(c.name)}</div>
          <div class="dip-relation"><span class="dip-badge ${badgeClass}">${label}</span></div>
        </div>
      `;
      frag.appendChild(row);
    }
    list.appendChild(frag);
  }

  /* ---------- Tech research panel ---------- */

  _openTechPanel(branch = "nuclear") {
    this.el["tech-panel"].classList.remove("hidden");
    // Activate the requested tab
    const tabs = this.el.hud?.querySelectorAll?.(".tech-tab") || [];
    tabs.forEach((t) => t.classList.toggle("active", t.dataset.branch === branch));
    this._renderTechPanel(branch);
  }

  _closeTechPanel() {
    this.el["tech-panel"].classList.add("hidden");
  }

  _renderTechPanel(branch = null) {
    const content = this.el["tech-content"];
    if (!content || !this.game.player) return;
    if (!branch) {
      const active = this.el.hud?.querySelector(".tech-tab.active");
      branch = active ? active.dataset.branch : "nuclear";
    }
    const p = this.game.player;
    const state = p.techs[branch];
    const nextLevel = state.level + 1;
    const nextTech = this.game.nextTech(branch);
    content.innerHTML = "";
    const frag = document.createDocumentFragment();

    // Show all levels for this branch
    const levels = 3;
    for (let lvl = 1; lvl <= levels; lvl++) {
      const tdef = TECH_TREE[branch]?.[lvl];
      const isResearched = state.level >= lvl;
      const isNext = lvl === nextLevel;
      const isResearching = p.researchActive && p.researchBranch === branch && lvl === nextLevel;
      const row = document.createElement("div");
      row.className = `tech-row ${isResearched ? "tech-done" : ""} ${isResearching ? "tech-researching" : ""}`;
      const progress = isResearching
        ? Math.round((p.techs[branch].progress / tdef.time) * 100)
        : isResearched
          ? 100
          : 0;
      row.innerHTML = `
        <div class="tech-info">
          <div class="tech-name">${tdef.name} <span class="tech-level">L${lvl}</span></div>
          <div class="tech-desc">${tdef.desc}</div>
          <div class="tech-meta">${isResearched ? "RESEARCHED" : isResearching ? `RESEARCHING ${progress}%` : `COST ${formatMoney(tdef.cost)} · ${tdef.time}s`}</div>
        </div>
        <div class="tech-actions">
          ${isResearched ? '<span style="color:var(--green);font-family:var(--mono);font-size:9px;">DONE</span>' : isResearching ? `<button class="tech-btn researching" disabled>RESEARCHING…</button>` : `<button class="tech-btn" data-branch="${branch}" data-level="${lvl}">START ${formatMoney(tdef.cost)}</button>`}
        </div>
      `;
      frag.appendChild(row);
    }
    content.appendChild(frag);
  }

  /* ---------- per-frame update ---------- */

  update(game, dt) {
    if (!game.player) return;

    const p = game.player;
    const c = game.getPlayerCountry();
    const iso2 = c?.meta?.iso2 || p.iso3;

    // Player header
    this.el["player-flag"].textContent = flagEmoji(iso2);
    this.el["player-name"].textContent = c ? c.name : p.iso3;
    const meta = c ? c.meta : {};
    const subBits = [meta.capital, meta.region, meta.nuclearStatus || ""].filter(Boolean);
    this.el["player-sub"].textContent = subBits.join(" · ");
    this.el["player-integrity-val"].textContent = c ? `${Math.round(c.integrity)}%` : "100%";
    this.el["player-integrity-bar"].style.width = c ? `${clamp01(c.integrity / 100) * 100}%` : "100%";

    // Stats
    this.el["stat-treasury"].textContent = formatMoney(p.treasury);
    this.el["stat-income"].textContent = p.income >= 0 ? `+${formatMoney(p.income)}/s` : `${formatMoney(p.income)}/s`;
    this.el["stat-income"].className = "positive" + (p.income < 0 ? " negative" : "");
    this.el["stat-missiles"].textContent = p.missiles;
    this.el["stat-interceptors"].textContent = p.interceptors;
    this.el["stat-nukes"].textContent = p.nukes;
    this.el["stat-nations"].textContent = p.controlledNations;
    this.el["stat-population"].textContent = formatPop(p.controlledPop);

    // World panel
    this.el["domination-pct"].textContent = (p.domination * 100).toFixed(1) + "%";
    this.el["domination-bar"].style.width = `${Math.min(p.domination * 100, 100)}%`;
    const mins = Math.floor(game.time / 60);
    const secs = Math.floor(game.time % 60);
    this.el["game-clock"].textContent = `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
    this.el["world-pop-controlled"].textContent = `${formatPop(p.controlledPop)} controlled`;
    this.el["defcon-value"].textContent = game.defcon;
    this.el["defcon-value"].className = `defcon-${game.defcon}`;
    this.el["tension-val"].textContent = `${Math.round(game.tension)}%`;
    this.el["tension-bar"].style.width = `${game.tension}%`;
    this.el["tension-bar"].className = "bar-fill tension" + (game.tension > 70 ? " high" : "");

    // Pause button text
    this._refreshPauseButton();

    // Speed highlight
    const speeds = this.el.hud?.querySelectorAll?.('[data-speed]') || [];
    speeds.forEach((b) => b.classList.toggle("active", parseInt(b.dataset.speed, 10) === game.speed));

    // Tech button - always visible, opens tech panel
    const br = this.el["btn-research"];
    if (br) {
      const activeBranch = p.researchBranch || "nuclear";
      const next = this.game.nextTech(activeBranch);
      if (next) {
        br.classList.remove("hidden");
        br.title = `Research: ${next.name} (${activeBranch})`;
      } else {
        br.classList.add("hidden");
      }
      br.classList.toggle("researching", p.researchActive);
    }

    // Action bar costs
    this.el["build-missile-cost"].textContent = formatMoney(p.missileCost);
    this.el["build-nuke-cost"].textContent = formatMoney(p.nukeCost);

    // Zoom readout
    if (this.renderer) {
      this.el["zoom-value"].textContent = `${this.renderer.cam.zoom.toFixed(1)}×`;
    }

    // Event log removed - cleaner UI
    // this._updateIncomingAlerts(game);
  }

  _refreshPauseButton() {
    const b = this.el["btn-pause"];
    if (!b) return;
    b.textContent = this.game.paused ? "▶" : "❚❚";
    b.title = this.game.paused ? "Resume (Space)" : "Pause (Space)";
  }

  updateActionBar(game) {
    const p = game.player;
    const bm = this.el["btn-build-missile"];
    const bi = this.el["btn-build-interceptor"];
    const bn = this.el["btn-build-nuke"];
    if (bm) bm.disabled = p.treasury < p.missileCost;
    if (bi) bi.disabled = p.interceptors >= p.maxInterceptors || p.treasury < p.interceptorCost;
    if (bn) bn.disabled = !p.nuclearCapable || p.treasury < p.nukeCost;
    if (bi) {
      this.el["build-interceptor-cost"].textContent = formatMoney(p.interceptorCost);
    }
  }

  /* ---------- toast ---------- */

  toast(text, type = "") {
    const container = this.el["toasts"];
    if (!container) return;
    const div = document.createElement("div");
    div.className = `toast ${type}`;
    div.textContent = text;
    container.appendChild(div);
    setTimeout(() => {
      div.style.opacity = "0";
      setTimeout(() => div.remove(), 300);
    }, 3000);
  }

  /* ---------- end screen ---------- */

  showEnd(game, victory, text) {
    const panel = this.el["end-screen"];
    panel.classList.remove("hidden");
    this.el["end-kicker"].textContent = victory ? "GLOBAL DOMINATION" : "COMMAND COLLAPSED";
    this.el["end-title"].textContent = victory ? "VICTORY" : "DEFEAT";
    this.el["end-title"].className = victory ? "" : "defeat";
    this.el["end-text"].textContent = text;
    this.el["end-pop"].textContent = `${(game.player.domination * 100).toFixed(1)}%`;
    this.el["end-nations"].textContent = game.player.controlledNations;
    const s = game.getStats();
    this.el["end-nukes"].textContent = s.nukesUsed;
    this.el["end-missiles"].textContent = s.missilesFired;
    this.el["end-intercepted"].textContent = s.missilesIntercepted;
    this.el["end-hit"].textContent = s.missilesHit;
    this.el["end-cas-inf"].textContent = s.casualtiesInflicted.toLocaleString();
    this.el["end-cas-suf"].textContent = s.casualtiesSuffered.toLocaleString();
    this.el["end-cap-loss"].textContent = `${s.captures} / ${s.losses}`;
    this.el["end-cyber"].textContent = `${s.cyberSuccess} / ${s.cyberFailed}`;
  }

  /* ---------- helpers ---------- */

  _escape(s) {
    return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  }
}

function clamp01(v) {
  return Math.max(0, Math.min(1, v));
}

function angularDistance(lat1, lon1, lat2, lon2) {
  const DEG = Math.PI / 180;
  const v1 = { x: Math.cos(lat1 * DEG) * Math.sin(lon1 * DEG), y: Math.sin(lat1 * DEG), z: Math.cos(lat1 * DEG) * Math.cos(lon1 * DEG) };
  const v2 = { x: Math.cos(lat2 * DEG) * Math.sin(lon2 * DEG), y: Math.sin(lat2 * DEG), z: Math.cos(lat2 * DEG) * Math.cos(lon2 * DEG) };
  const d = v1.x * v2.x + v1.y * v2.y + v1.z * v2.z;
  return Math.acos(Math.max(-1, Math.min(1, d)));
}
