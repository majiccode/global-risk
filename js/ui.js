import { AudioManager } from "./audio.js";
import { formatPop, formatMoney, formatMoneyB, formatNum, formatDistanceKm, flagEmoji } from "./geo.js";
import { TECH_TREE, WEAPONS, STRIKE_WEAPON_IDS, CYBER_OPS, ESPIONAGE_OPS, COMMODITIES } from "./sim/content.js";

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
    this.eventsFilter = "all";
    this._panelAccum = 0;
    this._openDialogs = new Set();
    this._dialogResumeOnClose = false;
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
      "btn-help", "btn-sound", "btn-restart", "btn-diplomacy", "btn-events",
      "events-badge", "events-panel", "events-close", "event-filters", "events-list",
      "diplomacy-panel", "diplomacy-close", "diplomacy-list",
      "tech-panel", "tech-close", "tech-content",
      "target-panel", "target-close", "target-flag", "target-eyebrow", "target-name", "target-sub",
      "target-integrity-val", "target-integrity-bar", "target-pop", "target-gdp", "target-mil",
      "target-nukes", "target-defense", "target-distance", "target-owner-line",
      "target-relation", "target-influence-val", "target-influence-bar", "target-spy-val", "target-spy-bar",
      "target-trade-section", "target-trade-note", "target-trade-deals", "target-trade-commodity", "target-trade-direction", "target-trade-qty", "btn-target-propose-trade",
      "btn-conventional", "conv-meta", "btn-nuke", "nuke-meta", "btn-launch-interceptor", "int-meta", "btn-launch-cyber", "cyber-meta", "btn-focus",
      "btn-cruise", "cruise-meta", "btn-drones", "drones-meta", "btn-hypersonic", "hypersonic-meta", "btn-emp", "emp-meta", "btn-bio", "bio-meta",
      "btn-propose-alliance", "ally-meta", "btn-propose-truce", "truce-meta", "btn-offer-peace", "peace-meta",
      "btn-send-aid", "aid-meta", "btn-demand-tribute", "tribute-meta",
      "cyber-ops-grid", "cyber-cap-label", "spy-ops-grid", "spy-network-label", "btn-build-spy", "build-spy-cost",
      "btn-build-missile", "build-missile-cost", "btn-build-interceptor", "build-interceptor-cost", "btn-build-nuke", "build-nuke-cost",
      "btn-research", "research-cost", "zoom-value", "btn-economy", "btn-arsenal",
      "economy-panel", "economy-close", "commodities-list", "btn-invest", "invest-cost", "trade-deals-list",
      "trade-target", "trade-commodity", "trade-direction", "trade-qty", "btn-propose-trade",
      "arsenal-panel", "arsenal-close", "arsenal-grid", "build-queue-list",
      "alerts", "toasts",
      "help-panel", "help-close",
      "end-screen", "end-kicker", "end-title", "end-text", "end-pop", "end-nations", "end-nukes", "end-missiles", "end-intercepted", "end-hit", "end-cas-inf", "end-cas-suf", "end-cap-loss", "end-cyber", "end-gdp", "end-pocket", "end-bio", "end-covert", "end-trade", "end-absorbed", "end-restart",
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
        if (this._hasOpenDialog()) return;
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
        this._setDialogOpen("help", true);
        this.audio?.play?.("click");
      });
    }
    const helpClose = this.el["help-close"];
    if (helpClose) {
      helpClose.addEventListener("click", () => {
        this.el["help-panel"].classList.add("hidden");
        this._setDialogOpen("help", false);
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

    const startScreen = this.el["start-screen"];
    if (startScreen) {
      startScreen.addEventListener("pointerdown", () => {
        this.audio?.init?.();
        this.audio?.ensure?.();
        this.audio?.startMusic?.("menu");
      }, { once: true });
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

    // Diplomacy actions on target
    const bindDiplomacy = (id, fn) => {
      const btn = this.el[id];
      if (!btn) return;
      btn.addEventListener("click", () => {
        const c = this.game.getSelectedCountry();
        if (!c) return;
        fn(c);
        this.refreshTarget(this.game);
        if (!this.el["diplomacy-panel"].classList.contains("hidden")) this._renderDiplomacyList();
        this.audio?.play?.("click");
      });
    };
    bindDiplomacy("btn-propose-alliance", (c) => this.game.proposeAlliance(c.iso3));
    bindDiplomacy("btn-propose-truce", (c) => this.game.proposeTruce(c.iso3));
    bindDiplomacy("btn-offer-peace", (c) => this.game.proposePeace(c.iso3));
    bindDiplomacy("btn-send-aid", (c) => this.game.sendAid(c.iso3));
    bindDiplomacy("btn-demand-tribute", (c) => this.game.demandTribute(c.iso3));

    // Events log
    const btnEvents = this.el["btn-events"];
    if (btnEvents) {
      btnEvents.addEventListener("click", () => {
        const hidden = this.el["events-panel"].classList.contains("hidden");
        if (hidden) this._openEvents();
        else this._closeEvents();
        this.audio?.play?.("click");
      });
    }
    const eventsClose = this.el["events-close"];
    if (eventsClose) {
      eventsClose.addEventListener("click", () => {
        this._closeEvents();
        this.audio?.play?.("click");
      });
    }
    const eventFilters = this.el["event-filters"];
    if (eventFilters) {
      eventFilters.addEventListener("click", (e) => {
        const btn = e.target.closest("button[data-filter]");
        if (!btn) return;
        this.eventsFilter = btn.dataset.filter;
        eventFilters.querySelectorAll("button").forEach((b) => b.classList.toggle("active", b === btn));
        this._renderEvents();
        this.audio?.play?.("click");
      });
    }
    const eventsList = this.el["events-list"];
    if (eventsList) {
      eventsList.addEventListener("click", (e) => {
        const btn = e.target.closest("button[data-event-id]");
        if (!btn || btn.disabled) return;
        const res = this.game.respondToEvent(parseInt(btn.dataset.eventId, 10), btn.dataset.responseId);
        if (res?.message) this.toast(res.message, res.ok ? "good" : "bad");
        this.refreshEvents();
        if (this.game.target) this.refreshTarget(this.game);
        this.audio?.play?.("click");
      });
    }

    // Economy & arsenal panels
    const btnEconomy = this.el["btn-economy"];
    if (btnEconomy) {
      btnEconomy.addEventListener("click", () => {
        if (this.el["economy-panel"].classList.contains("hidden")) this._openEconomy();
        else this._closeEconomy();
        this.audio?.play?.("click");
      });
    }
    const economyClose = this.el["economy-close"];
    if (economyClose) {
      economyClose.addEventListener("click", () => {
        this._closeEconomy();
        this.audio?.play?.("click");
      });
    }
    const btnArsenal = this.el["btn-arsenal"];
    if (btnArsenal) {
      btnArsenal.addEventListener("click", () => {
        if (this.el["arsenal-panel"].classList.contains("hidden")) this._openArsenal();
        else this._closeArsenal();
        this.audio?.play?.("click");
      });
    }
    const arsenalClose = this.el["arsenal-close"];
    if (arsenalClose) {
      arsenalClose.addEventListener("click", () => {
        this._closeArsenal();
        this.audio?.play?.("click");
      });
    }
    const investBtn = this.el["btn-invest"];
    if (investBtn) {
      investBtn.addEventListener("click", () => {
        this.game.investEconomy();
        this._renderEconomy();
        this.audio?.play?.("build");
      });
    }
    const proposeTrade = this.el["btn-propose-trade"];
    if (proposeTrade) {
      proposeTrade.addEventListener("click", () => {
        const targetIso = this.el["trade-target"]?.value;
        const commodity = this.el["trade-commodity"]?.value || "oil";
        const direction = this.el["trade-direction"]?.value || "import";
        const qty = Math.max(5, Math.min(100, parseInt(this.el["trade-qty"]?.value, 10) || 20));
        if (this.el["trade-qty"]) this.el["trade-qty"].value = qty;
        if (!targetIso) { this.toast("Select a trade partner", "bad"); return; }
        const offer = this.game.proposeTradeDeal(targetIso, commodity, direction, qty);
        if (!offer) { this.toast("Trade proposal failed", "bad"); return; }
        const partner = this.game.countryByIso.get(targetIso);
        this.toast(`Trade proposal sent to ${partner?.name || targetIso}`, "good");
        this._renderEconomy();
        this.audio?.play?.("click");
      });
    }
    const tradeDealsList = this.el["trade-deals-list"];
    if (tradeDealsList) {
      tradeDealsList.addEventListener("click", (e) => {
        const btn = e.target.closest("button[data-deal-id]");
        if (!btn) return;
        this.game.cancelTradeDeal(parseInt(btn.dataset.dealId, 10), this.game.playerIso, "player_cancelled");
        this._renderEconomy();
        this.audio?.play?.("click");
      });
    }
    const arsenalGrid = this.el["arsenal-grid"];
    if (arsenalGrid) {
      arsenalGrid.addEventListener("click", (e) => {
        const btn = e.target.closest("button[data-build-weapon]");
        if (!btn || btn.disabled) return;
        this.game.queueBuild(btn.dataset.buildWeapon);
        this._renderArsenal();
        this.updateActionBar(this.game);
        this.audio?.play?.("build");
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
    const newWeapons = [
      ["btn-cruise", "cruise", "launch"],
      ["btn-drones", "drones", "launch"],
      ["btn-hypersonic", "hypersonic", "launch"],
      ["btn-emp", "emp", "launch"],
      ["btn-bio", "bio", "launch"],
    ];
    for (const [id, weaponId, sound] of newWeapons) {
      const btn = this.el[id];
      if (!btn) continue;
      btn.addEventListener("click", () => {
        this.game.launchPlayerStrike(weaponId);
        this.refreshTarget(this.game);
        this.audio?.play?.(sound);
      });
    }
    const cyberGrid = this.el["cyber-ops-grid"];
    if (cyberGrid) {
      cyberGrid.addEventListener("click", (e) => {
        const btn = e.target.closest("button[data-cyber-op]");
        if (!btn || btn.disabled) return;
        const c = this.game.getSelectedCountry();
        if (!c) return;
        const res = this.game.launchCyberOp(c.iso3, btn.dataset.cyberOp);
        if (res?.message) this.toast(res.message, res.ok ? "good" : "bad");
        this.refreshTarget(this.game);
        this.audio?.play?.("click");
      });
    }
    const spyGrid = this.el["spy-ops-grid"];
    if (spyGrid) {
      spyGrid.addEventListener("click", (e) => {
        const btn = e.target.closest("button[data-spy-op]");
        if (!btn || btn.disabled) return;
        const c = this.game.getSelectedCountry();
        if (!c) return;
        const res = this.game.runEspionageOp(c.iso3, btn.dataset.spyOp);
        if (res?.message) this.toast(res.message, res.ok ? "good" : "bad");
        this.refreshTarget(this.game);
        this.audio?.play?.("click");
      });
    }
    const buildSpy = this.el["btn-build-spy"];
    if (buildSpy) {
      buildSpy.addEventListener("click", () => {
        const c = this.game.getSelectedCountry();
        if (!c) return;
        this.game.buildSpyNetwork(c.iso3);
        this.refreshTarget(this.game);
        this.audio?.play?.("click");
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
    const proposeTargetTrade = this.el["btn-target-propose-trade"];
    if (proposeTargetTrade) {
      proposeTargetTrade.addEventListener("click", () => {
        const c = this.game.getSelectedCountry();
        if (!c) return;
        const partnerIso = c.owner || c.iso3;
        const commodity = this.el["target-trade-commodity"]?.value || "oil";
        const direction = this.el["target-trade-direction"]?.value || "import";
        const qty = Math.max(5, Math.min(100, parseInt(this.el["target-trade-qty"]?.value, 10) || 20));
        if (this.el["target-trade-qty"]) this.el["target-trade-qty"].value = qty;
        const offer = this.game.proposeTradeDeal(partnerIso, commodity, direction, qty);
        if (!offer) { this.toast("Trade proposal failed", "bad"); return; }
        const partner = this.game.countryByIso.get(partnerIso);
        this.toast(`Trade proposal sent to ${partner?.name || partnerIso}`, "good");
        this.refreshTarget(this.game);
        if (!this.el["economy-panel"]?.classList.contains("hidden")) this._renderEconomy();
        this.audio?.play?.("click");
      });
    }
    const targetTradeDeals = this.el["target-trade-deals"];
    if (targetTradeDeals) {
      targetTradeDeals.addEventListener("click", (e) => {
        const btn = e.target.closest("button[data-deal-id]");
        if (!btn) return;
        this.game.cancelTradeDeal(parseInt(btn.dataset.dealId, 10), this.game.playerIso, "player_cancelled");
        this.refreshTarget(this.game);
        if (!this.el["economy-panel"]?.classList.contains("hidden")) this._renderEconomy();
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
        if (!this._hasOpenDialog()) {
          this.game.togglePause();
          this._refreshPauseButton();
        }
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
    this.audio?.startMusic?.("game");
  }

  _returnToStart() {
    this.audio?.stopSiren?.();
    this.audio?.startMusic?.("menu");
    this._openDialogs = new Set();
    this._dialogResumeOnClose = false;
    this.game.reset();
    this.el["end-screen"].classList.add("hidden");
    this.el["hud"].classList.add("hidden");
    this.el["target-panel"].classList.add("hidden");
    this.el["events-panel"]?.classList.add("hidden");
    this.el["economy-panel"]?.classList.add("hidden");
    this.el["arsenal-panel"]?.classList.add("hidden");
    this.el["tech-panel"]?.classList.add("hidden");
    this.el["diplomacy-panel"]?.classList.add("hidden");
    this.eventsFilter = "all";
    this.el["event-filters"]?.querySelectorAll("button").forEach((b) => b.classList.toggle("active", b.dataset.filter === "all"));
    this._updateEventBadge();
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
    this._openDialogs = new Set();
    this._dialogResumeOnClose = false;
    this._refreshPauseButton();
    this.update(game, 0);
    this.refreshTarget(game);
    this.updateActionBar(game);
    this._updateEventBadge();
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
    const p = game.player;
    const targetC = c;
    const ownerLine = this.el["target-owner-line"];
    if (isPlayer) {
      ownerLine.textContent = "Territory under your command — cannot strike.";
      ownerLine.className = "target-owner-line friendly";
    } else if (c.isAbsorbed && owner) {
      ownerLine.textContent = `Absorbed into ${owner.name}`;
      ownerLine.className = "target-owner-line hostile";
    } else {
      const att = c.lastAttacker ? game.countryByIso.get(c.lastAttacker) : null;
      ownerLine.textContent = att ? `Last struck by ${att.name}` : "Uncontested";
      ownerLine.className = "target-owner-line";
    }

    // relation, influence and spy network
    const relState = game.getRelationState(p.iso3, c.iso3);
    this.el["target-relation"].textContent = relState.toUpperCase();
    this.el["target-relation"].style.color =
      relState === "allied" ? "var(--green)" : relState === "hostile" ? "var(--red)" : relState === "ceasefire" ? "var(--amber)" : "var(--text)";
    const influence = Math.round(game.getInfluence(p.iso3, c));
    this.el["target-influence-val"].textContent = `${influence}%`;
    this.el["target-influence-bar"].style.width = `${influence}%`;
    const spyStrength = Math.round(c.spyNetworks?.get(p.iso3) || 0);
    this.el["target-spy-val"].textContent = `${spyStrength}%`;
    this.el["target-spy-bar"].style.width = `${spyStrength}%`;

    // weapon states
    const weaponButtons = [
      ["btn-conventional", "conv-meta", "conventional"],
      ["btn-cruise", "cruise-meta", "cruise"],
      ["btn-drones", "drones-meta", "drones"],
      ["btn-hypersonic", "hypersonic-meta", "hypersonic"],
      ["btn-emp", "emp-meta", "emp"],
      ["btn-nuke", "nuke-meta", "nuclear"],
      ["btn-bio", "bio-meta", "bio"],
    ];
    for (const [id, metaId, weaponId] of weaponButtons) {
      const btn = this.el[id];
      const metaEl = this.el[metaId];
      const def = WEAPONS[weaponId];
      if (!btn || !def) continue;
      const cost = weaponId === "nuclear" ? p.nukeCost : game.weaponCost(weaponId);
      const need = weaponId === "nuclear" && p.mirv ? 3 : 1;
      const stock = p[def.stockField] || 0;
      const cd = game.cooldowns[weaponId] || 0;
      const techOk = !def.requiresTech || game.hasTech(def.requiresTech.branch, def.requiresTech.level);
      const nukeOk = !def.requiresNuke || p.nuclearCapable;
      btn.disabled = isPlayer || stock < need || cd > 0 || !techOk || !nukeOk;
      let note;
      if (!nukeOk) note = "needs nuclear program";
      else if (!techOk) note = `needs ${TECH_TREE[def.requiresTech.branch]?.[def.requiresTech.level]?.name || "tech"}`;
      else if (cd > 0) note = `cooldown ${Math.ceil(cd)}s`;
      else {
        const integrity = def.damage?.integrity || [0, 0];
        const avg = Math.round((integrity[0] + integrity[1]) / 2);
        note = `~${avg} dmg`;
      }
      if (metaEl) {
        metaEl.textContent = `${stock}${weaponId === "nuclear" && p.mirv ? " MIRV×3" : ""} · ${formatMoney(cost)} · ${note}`;
      }
    }

    // interceptor launch
    const intBtn = this.el["btn-launch-interceptor"];
    const incoming = game.getIncomingPlayerMissiles();
    if (intBtn) {
      intBtn.disabled = p.interceptors < 1 || incoming.length === 0;
      const eta = incoming.length > 0
        ? Math.max(0, incoming[0].duration - incoming[0].progress * incoming[0].duration)
        : 0;
      this.el["int-meta"].textContent = `${Math.floor(p.interceptors)} · ETA ${Math.ceil(eta)}s`;
    }

    // diplomacy buttons
    const diploIds = ["btn-propose-alliance", "btn-propose-truce", "btn-offer-peace", "btn-send-aid", "btn-demand-tribute"];
    if (isPlayer) {
      for (const id of diploIds) {
        const b = this.el[id];
        if (b) {
          b.classList.add("hidden");
          b.style.display = "none";
        }
      }
    } else {
      const allyBtn = this.el["btn-propose-alliance"];
      const truceBtn = this.el["btn-propose-truce"];
      const peaceBtn = this.el["btn-offer-peace"];
      const aidBtn = this.el["btn-send-aid"];
      const tributeBtn = this.el["btn-demand-tribute"];
      const allied = relState === "allied";
      const ceasefire = relState === "ceasefire";
      const atWar = c.atWar || c.hostility > 0 || relState === "hostile";
      const show = (el, visible) => {
        if (!el) return;
        el.classList.remove("hidden");
        el.style.display = visible ? "" : "none";
      };
      show(allyBtn, !allied);
      show(truceBtn, !allied && !ceasefire);
      show(peaceBtn, atWar || ceasefire);
      show(aidBtn, true);
      show(tributeBtn, !allied);
      if (allyBtn) this.el["ally-meta"].textContent = "mutual defense pact";
      if (truceBtn) this.el["truce-meta"].textContent = "non-aggression pact";
      if (peaceBtn) {
        peaceBtn.disabled = ceasefire;
        this.el["peace-meta"].textContent = ceasefire ? "ceasefire active" : "end hostilities";
      }
      if (aidBtn) {
        const aidEstimate = Math.max(5e9, Math.min(60e9, p.treasury * 0.04));
        this.el["aid-meta"].textContent = `${formatMoney(aidEstimate)} · +influence`;
      }
      if (tributeBtn) this.el["tribute-meta"].textContent = "extract funds";
    }

    this._renderTargetTrade(game, c);
    this._renderTargetOps(game, c);
  }

  _renderTargetTrade(game, c) {
    const section = this.el["target-trade-section"];
    const dealsEl = this.el["target-trade-deals"];
    const noteEl = this.el["target-trade-note"];
    const commSel = this.el["target-trade-commodity"];
    const proposeBtn = this.el["btn-target-propose-trade"];
    if (!section || !dealsEl) return;
    const p = game.player;
    const partnerIso = c.owner || c.iso3;
    if (!p || partnerIso === p.iso3) {
      section.classList.add("hidden");
      return;
    }
    section.classList.remove("hidden");
    const partner = game.countryByIso.get(partnerIso);
    if (noteEl) {
      noteEl.textContent = `${flagEmoji(partner?.meta?.iso2 || partnerIso)} ${partner?.name || partnerIso}`;
    }
    if (commSel && commSel.options.length === 0) {
      commSel.innerHTML = COMMODITIES.map(
        (com) => `<option value="${com.id}">${this._escape(com.name)}</option>`
      ).join("");
    }
    if (proposeBtn) {
      proposeBtn.disabled = !partner || partner.owner === p.iso3;
    }

    const impOwner = (iso) => game.countryByIso.get(iso)?.owner || iso;
    const deals = (game.tradeDeals || []).filter((d) => {
      if (!d.active) return false;
      const imp = impOwner(d.importerIso);
      const exp = impOwner(d.exporterIso);
      return (
        (imp === p.iso3 && exp === partnerIso) ||
        (exp === p.iso3 && imp === partnerIso)
      );
    });
    if (deals.length === 0) {
      dealsEl.innerHTML = `<div class="trade-empty">No active trade deals with ${this._escape(partner?.name || partnerIso)}.</div>`;
      return;
    }
    dealsEl.innerHTML = deals.map((d) => {
      const imp = game.countryByIso.get(d.importerIso);
      const exp = game.countryByIso.get(d.exporterIso);
      const playerImporting = impOwner(d.importerIso) === p.iso3;
      const other = playerImporting ? exp : imp;
      const comm = COMMODITIES.find((x) => x.id === d.commodity);
      const remaining = Math.max(0, Math.ceil(d.until - game.time));
      return `
        <div class="trade-row">
          <div class="trade-name">
            <b>${this._escape(comm?.name || d.commodity)} · ${playerImporting ? "IMPORT" : "EXPORT"} ${d.qty}</b>
            <small>${playerImporting ? "from" : "to"} ${this._escape(other?.name || (playerImporting ? d.exporterIso : d.importerIso))} · ${remaining}s left</small>
          </div>
          <div class="trade-val">${formatMoney(d.pricePerSec)}/s</div>
          <button class="cancel-deal" data-deal-id="${d.id}">CANCEL</button>
        </div>
      `;
    }).join("");
  }

  _renderTargetOps(game, c) {
    const p = game.player;
    const isFriendly = c.owner === p.iso3;
    const cyberGrid = this.el["cyber-ops-grid"];
    const cyberCap = this.el["cyber-cap-label"];
    if (cyberCap) {
      cyberCap.textContent = p.cyberCapable ? "ONLINE" : "OFFLINE";
      cyberCap.style.color = p.cyberCapable ? "var(--green)" : "var(--red)";
    }
    if (cyberGrid) {
      const frag = document.createDocumentFragment();
      for (const op of CYBER_OPS) {
        const cost = p.cyberCost * op.costMult;
        const until = p.opCooldowns?.cyber?.[op.id] || 0;
        const cd = Math.max(0, until - game.time);
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "op-btn";
        btn.dataset.cyberOp = op.id;
        btn.disabled = !p.cyberCapable || isFriendly || p.treasury < cost || cd > 0;
        btn.title = op.desc;
        const status = cd > 0 ? `Recharging ${Math.ceil(cd)}s` : `${formatMoney(cost)} · ${op.desc}`;
        btn.innerHTML = `<b>${op.icon} ${this._escape(op.name)}</b><small>${this._escape(status)}</small>`;
        frag.appendChild(btn);
      }
      cyberGrid.innerHTML = "";
      cyberGrid.appendChild(frag);
    }

    const spyGrid = this.el["spy-ops-grid"];
    const spyLabel = this.el["spy-network-label"];
    const buildSpyBtn = this.el["btn-build-spy"];
    const spyCostEl = this.el["build-spy-cost"];
    const network = c.spyNetworks?.get(p.iso3) || 0;
    const unlocked = game.hasTech("espionage", 1);
    if (spyLabel) spyLabel.textContent = `NETWORK ${Math.round(network)}%`;
    if (buildSpyBtn) {
      buildSpyBtn.disabled = !unlocked || isFriendly || p.treasury < p.spyCost;
      if (spyCostEl) spyCostEl.textContent = unlocked ? `(${formatMoney(p.spyCost)})` : "· requires Espionage L1";
    }
    if (spyGrid) {
      const frag = document.createDocumentFragment();
      for (const op of ESPIONAGE_OPS) {
        const cost = p.spyCost * op.costMult;
        const until = p.opCooldowns?.spy?.[op.id] || 0;
        const cd = Math.max(0, until - game.time);
        const reqMet = network >= op.networkReq;
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "op-btn";
        btn.dataset.spyOp = op.id;
        btn.disabled = !unlocked || isFriendly || !reqMet || p.treasury < cost || cd > 0;
        btn.title = op.desc;
        const status = !unlocked
          ? "Requires Intelligence Agency"
          : cd > 0
            ? `Recharging ${Math.ceil(cd)}s`
            : !reqMet
              ? `Needs ${op.networkReq}% network · ${formatMoney(cost)}`
              : `${formatMoney(cost)} · net ${op.networkReq}% · ${Math.round(op.baseChance * 100)}%`;
        btn.innerHTML = `<b>${this._escape(op.name)}</b><small>${this._escape(status)}</small>`;
        frag.appendChild(btn);
      }
      spyGrid.innerHTML = "";
      spyGrid.appendChild(frag);
    }
  }

  /* ---------- Dialog pause management ---------- */

  _hasOpenDialog() {
    return !!(this._openDialogs && this._openDialogs.size > 0);
  }

  _setDialogOpen(id, open) {
    if (!this._openDialogs) this._openDialogs = new Set();
    const wasEmpty = this._openDialogs.size === 0;
    if (open) this._openDialogs.add(id);
    else this._openDialogs.delete(id);
    const isEmpty = this._openDialogs.size === 0;
    if (wasEmpty && !isEmpty) {
      this._dialogResumeOnClose = this.game && !this.game.paused;
      if (this.game?.started && !this.game.over) this.game.paused = true;
      this._refreshPauseButton();
    } else if (!wasEmpty && isEmpty) {
      if (this.game?.started && !this.game.over && this._dialogResumeOnClose) this.game.paused = false;
      this._dialogResumeOnClose = false;
      this._refreshPauseButton();
    }
  }

  /* ---------- Events log ---------- */

  onEvent() {
    this._updateEventBadge();
    if (this.el["events-panel"] && !this.el["events-panel"].classList.contains("hidden")) {
      this._renderEvents();
    }
  }

  refreshEvents() {
    this._renderEvents();
    this._updateEventBadge();
  }

  _updateEventBadge() {
    const badge = this.el["events-badge"];
    if (!badge || !this.game?.getUnreadEventCount) return;
    const n = this.game.getUnreadEventCount();
    if (n > 0) {
      badge.textContent = n > 99 ? "99+" : String(n);
      badge.classList.remove("hidden");
    } else {
      badge.textContent = "0";
      badge.classList.add("hidden");
    }
  }

  _openEvents() {
    this.el["events-panel"].classList.remove("hidden");
    this._setDialogOpen("events", true);
    this.game.markAllEventsRead?.();
    this._renderEvents();
    this._updateEventBadge();
  }

  _closeEvents() {
    this.el["events-panel"].classList.add("hidden");
    this._setDialogOpen("events", false);
  }

  _renderEvents() {
    const list = this.el["events-list"];
    if (!list || !this.game) return;
    const filter = this.eventsFilter || "all";
    const filterMap = {
      diplomacy: ["diplomacy", "offer", "threat"],
      trade: ["trade"],
      war: ["war", "alert"],
      cyber: ["cyber"],
      espionage: ["espionage"],
      system: ["system", "intel"],
    };
    const labels = {
      diplomacy: "DIPLOMACY",
      offer: "OFFER",
      trade: "TRADE",
      war: "WAR",
      alert: "ALERT",
      cyber: "CYBER",
      espionage: "ESPIONAGE",
      system: "SYSTEM",
      intel: "INTEL",
      threat: "THREAT",
    };
    const finalStatuses = new Set(["accepted", "declined", "expired", "acknowledged"]);
    const events = (this.game.events || []).filter((e) => {
      if (e.toIso && e.toIso !== this.game.playerIso) return false;
      if (filter === "all") return true;
      return (filterMap[filter] || []).includes(e.category);
    });
    if (events.length === 0) {
      list.innerHTML = `<div class="event-empty">No events in this category yet.</div>`;
      return;
    }
    const frag = document.createDocumentFragment();
    for (const ev of events) {
      const item = document.createElement("div");
      item.className = `event-item sev-${ev.severity || "info"}${ev.read ? "" : " unread"}`;
      const cats = labels[ev.category] || (ev.category || "SYSTEM").toUpperCase();
      const mins = Math.floor((ev.time || 0) / 60);
      const secs = Math.floor((ev.time || 0) % 60);
      const timeStr = `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
      const main = ev.body || ev.text || "";
      const title = ev.title && ev.title !== main ? ev.title : "";
      const actionable = Array.isArray(ev.responses) && ev.responses.length > 0 && !finalStatuses.has(ev.status);
      let html = `
        <div class="event-head">
          <span class="event-cat">${this._escape(cats)}</span>
          ${ev.status ? `<span>${this._escape(String(ev.status).toUpperCase())}</span>` : ""}
          <span class="event-time">${timeStr}</span>
        </div>
      `;
      if (title) html += `<div class="event-title">${this._escape(title)}</div>`;
      if (main) html += `<div class="event-text">${this._escape(main)}</div>`;
      if (actionable) {
        html += `<div class="event-responses">`;
        for (const r of ev.responses) {
          html += `<button class="event-response" data-event-id="${ev.id}" data-response-id="${this._escape(r.id)}">${this._escape(r.label || r.id)}</button>`;
        }
        html += `</div>`;
      } else if (ev.responseResult) {
        html += `<div class="event-result">${this._escape(ev.responseResult)}</div>`;
      } else if (ev.status === "expired") {
        html += `<div class="event-result">Expired without a response.</div>`;
      }
      item.innerHTML = html;
      frag.appendChild(item);
    }
    list.innerHTML = "";
    list.appendChild(frag);
  }

  /* ---------- Economy panel ---------- */

  _openEconomy() {
    this.el["economy-panel"].classList.remove("hidden");
    this._setDialogOpen("economy", true);
    this._renderEconomy();
  }

  _closeEconomy() {
    this.el["economy-panel"].classList.add("hidden");
    this._setDialogOpen("economy", false);
  }

  _renderEconomy() {
    if (!this.game.player) return;
    const p = this.game.player;
    const summary = this.game.getPlayerResourceSummary?.() || [];
    const commEl = this.el["commodities-list"];
    if (commEl) {
      commEl.innerHTML = summary.map((c) => {
        const net = c.net || 0;
        const cls = net > 0.05 ? "pos" : net < -0.05 ? "neg" : "";
        const trade = c.trade >= 0 ? `+${c.trade}` : `${c.trade}`;
        return `
          <div class="commodity-row">
            <div class="commodity-name">
              <b>${this._escape(c.name)}</b>
              <small>Prod ${c.production.toFixed(1)} · Demand ${c.demand.toFixed(0)} · Trade ${trade} · Stock ${Math.round(c.stock)} · ${this._escape(c.desc || "")}</small>
            </div>
            <div class="commodity-val ${cls}">${net >= 0 ? "+" : ""}${net.toFixed(1)}/s</div>
          </div>
        `;
      }).join("");
    }
    const investCost = Math.max(15e9, Math.min(250e9, p.missileCost * 2 + (p.investLevel || 0) * 4e9));
    const investBtn = this.el["btn-invest"];
    if (investBtn) {
      investBtn.disabled = p.treasury < investCost;
      if (this.el["invest-cost"]) this.el["invest-cost"].textContent = `Lv ${p.investLevel || 0} · ${formatMoney(investCost)}`;
    }

    const dealsEl = this.el["trade-deals-list"];
    if (dealsEl) {
      const deals = (this.game.tradeDeals || []).filter((d) => {
        if (!d.active) return false;
        const imp = this.game.countryByIso.get(d.importerIso);
        const exp = this.game.countryByIso.get(d.exporterIso);
        return d.importerIso === p.iso3 || d.exporterIso === p.iso3 || imp?.owner === p.iso3 || exp?.owner === p.iso3;
      });
      if (deals.length === 0) {
        dealsEl.innerHTML = `<div class="trade-empty">No active trade deals involving your territory.</div>`;
      } else {
        dealsEl.innerHTML = deals.map((d) => {
          const imp = this.game.countryByIso.get(d.importerIso);
          const exp = this.game.countryByIso.get(d.exporterIso);
          const playerImporting = d.importerIso === p.iso3 || imp?.owner === p.iso3;
          const other = playerImporting ? exp : imp;
          const comm = COMMODITIES.find((c) => c.id === d.commodity);
          const remaining = Math.max(0, Math.ceil(d.until - this.game.time));
          return `
            <div class="trade-row">
              <div class="trade-name">
                <b>${this._escape(comm?.name || d.commodity)} · ${playerImporting ? "IMPORT" : "EXPORT"} ${d.qty}</b>
                <small>${playerImporting ? "from" : "to"} ${this._escape(other?.name || (playerImporting ? d.exporterIso : d.importerIso))} · ${remaining}s left</small>
              </div>
              <div class="trade-val">${formatMoney(d.pricePerSec)}/s</div>
              <button class="cancel-deal" data-deal-id="${d.id}">CANCEL</button>
            </div>
          `;
        }).join("");
      }
    }

    const targetSel = this.el["trade-target"];
    if (targetSel) {
      const partners = this.game.countries
        .filter((c) => c.iso3 !== p.iso3 && c.owner === c.iso3)
        .sort((a, b) => a.name.localeCompare(b.name));
      const sig = partners.map((c) => c.iso3).join(",");
      const prev = targetSel.value;
      if (this._tradeTargetsSig !== sig) {
        this._tradeTargetsSig = sig;
        targetSel.innerHTML = partners.length
          ? partners.map((c) => `<option value="${c.iso3}">${flagEmoji(c.meta.iso2 || c.iso3)} ${this._escape(c.name)}</option>`).join("")
          : `<option value="">No partners</option>`;
        if (prev && [...targetSel.options].some((o) => o.value === prev)) targetSel.value = prev;
      }
    }
    const commSel = this.el["trade-commodity"];
    if (commSel && commSel.options.length === 0) {
      commSel.innerHTML = COMMODITIES.map((c) => `<option value="${c.id}">${this._escape(c.name)}</option>`).join("");
    }
  }

  /* ---------- Arsenal panel ---------- */

  _openArsenal() {
    this.el["arsenal-panel"].classList.remove("hidden");
    this._setDialogOpen("arsenal", true);
    this._renderArsenal();
  }

  _closeArsenal() {
    this.el["arsenal-panel"].classList.add("hidden");
    this._setDialogOpen("arsenal", false);
  }

  _renderArsenal() {
    if (!this.game.player) return;
    const p = this.game.player;
    const grid = this.el["arsenal-grid"];
    if (grid) {
      const rows = [];
      for (const id of STRIKE_WEAPON_IDS) {
        const def = WEAPONS[id];
        if (!def) continue;
        const check = this.game.canBuildWeapon(id);
        const queued = (p.buildQueue || []).filter((q) => q.weaponId === id).length;
        const cost = this.game.weaponCost(id);
        const stock = p[def.stockField] || 0;
        const note = queued
          ? `${queued} in queue · ${def.desc}`
          : check.ok
            ? def.desc
            : `${check.reason} · ${def.desc}`;
        rows.push(`
          <div class="arsenal-row">
            <div class="arsenal-name">
              <b>${def.icon || ""} ${this._escape(def.name)}</b>
              <small>${stock} in stock · ${this._escape(note)}</small>
            </div>
            <div class="arsenal-val">${formatMoney(cost)}</div>
            <button data-build-weapon="${id}" class="${queued ? "queued" : ""}" ${check.ok ? "" : "disabled"} title="${this._escape(check.ok ? def.desc : check.reason)}">${queued ? `QUEUED${queued > 1 ? " ×" + queued : ""}` : "BUILD"}</button>
          </div>
        `);
      }
      const intCost = p.interceptorCost;
      const intCheck = p.treasury < intCost
        ? { ok: false, reason: "Insufficient treasury" }
        : { ok: true, reason: "" };
      rows.push(`
        <div class="arsenal-row">
          <div class="arsenal-name">
            <b>↟ Missile Interceptor</b>
            <small>${Math.floor(p.interceptors)} in stock · ${intCheck.ok ? "Shoots down incoming missiles" : intCheck.reason}</small>
          </div>
          <div class="arsenal-val">${formatMoney(intCost)}</div>
          <button data-build-weapon="interceptor" ${intCheck.ok ? "" : "disabled"}>BUILD</button>
        </div>
      `);
      grid.innerHTML = rows.join("");
    }
    const queueEl = this.el["build-queue-list"];
    if (queueEl) {
      const queue = p.buildQueue || [];
      if (queue.length === 0) {
        queueEl.innerHTML = `<div class="trade-empty">Production queue empty.</div>`;
      } else {
        queueEl.innerHTML = queue.map((item, idx) => {
          const pct = Math.max(0, Math.min(100, (1 - item.remaining / item.total) * 100));
          const status = idx === 0 ? `Building · ${Math.max(0, item.remaining).toFixed(1)}s left` : "Waiting";
          return `
            <div class="queue-row">
              <div class="trade-name">
                <b>${this._escape(item.name)}</b>
                <small>${status}</small>
              </div>
              <div class="bar-bg"><div class="bar-fill domination" style="width:${pct}%"></div></div>
              <div class="trade-val">${Math.round(pct)}%</div>
            </div>
          `;
        }).join("");
      }
    }
  }

  /* ---------- Diplomacy panel ---------- */

  _openDiplomacy() {
    this.el["diplomacy-panel"].classList.remove("hidden");
    this._setDialogOpen("diplomacy", true);
    this._renderDiplomacyList();
  }

  _closeDiplomacy() {
    this.el["diplomacy-panel"].classList.add("hidden");
    this._setDialogOpen("diplomacy", false);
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
    this._setDialogOpen("tech", true);
    // Activate the requested tab
    const tabs = this.el.hud?.querySelectorAll?.(".tech-tab") || [];
    tabs.forEach((t) => t.classList.toggle("active", t.dataset.branch === branch));
    this._renderTechPanel(branch);
  }

  _closeTechPanel() {
    this.el["tech-panel"].classList.add("hidden");
    this._setDialogOpen("tech", false);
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
      const cost = this.game.techCost(tdef);
      row.innerHTML = `
        <div class="tech-info">
          <div class="tech-name">${tdef.name} <span class="tech-level">L${lvl}</span></div>
          <div class="tech-desc">${tdef.desc}</div>
          <div class="tech-meta">${isResearched ? "RESEARCHED" : isResearching ? `RESEARCHING ${progress}%` : `COST ${formatMoney(cost)} · ${tdef.time}s`}</div>
        </div>
        <div class="tech-actions">
          ${isResearched
            ? '<span style="color:var(--green);font-family:var(--mono);font-size:9px;">DONE</span>'
            : isResearching
              ? `<button class="tech-btn researching" disabled>RESEARCHING…</button>`
              : isNext
                ? `<button class="tech-btn" data-branch="${branch}" data-level="${lvl}">START ${formatMoney(cost)}</button>`
                : '<span style="color:var(--dim);font-family:var(--mono);font-size:9px;">LOCKED</span>'}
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
    this.el["stat-interceptors"].textContent = Math.floor(p.interceptors);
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
    this.audio?.setMusicIntensity?.(game.tension / 100);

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

    // Periodic panel / target refresh
    this._panelAccum = (this._panelAccum || 0) + (dt || 0);
    if (this._panelAccum >= 0.8) {
      this._panelAccum = 0;
      this._updateEventBadge();
      if (!this.el["economy-panel"]?.classList.contains("hidden")) this._renderEconomy();
      if (!this.el["arsenal-panel"]?.classList.contains("hidden")) this._renderArsenal();
      if (game.target) this.refreshTarget(game);
    }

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
    if (bi) bi.disabled = p.treasury < p.interceptorCost;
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
    if (this.el["end-gdp"]) this.el["end-gdp"].textContent = `${((game.player.gdpShare || 0) * 100).toFixed(1)}%`;
    if (this.el["end-pocket"]) this.el["end-pocket"].textContent = `${((game.player.pocketShare || 0) * 100).toFixed(1)}%`;
    if (this.el["end-bio"]) this.el["end-bio"].textContent = s.bioUsed || 0;
    if (this.el["end-covert"]) this.el["end-covert"].textContent = s.espionageOps || 0;
    if (this.el["end-trade"]) this.el["end-trade"].textContent = s.tradeDealsFormed || 0;
    if (this.el["end-absorbed"]) this.el["end-absorbed"].textContent = s.absorbedNations || 0;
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
