# GLOBAL RISK — Orbital Command

A real-time, Risk-style world-domination strategy game rendered as a 3D globe viewed from space. Pick a real nation, grow an economy, trade commodities, research seven technology branches, run cyber and espionage operations, forge alliances and fuse influence — or launch conventional, cruise, drone, hypersonic, EMP, nuclear and biological strikes. Rival powers trade, spy, ally, absorb neighbours and retaliate on their own.

## Tech stack
- Vanilla JavaScript ES modules, HTML5 Canvas 2D (no Three.js / no build step)
- Real-world data: Natural Earth borders & cities, World Bank population & GDP (2023), SIPRI nuclear forces (2024)

## Data
All runtime data is prebuilt into `assets/` by `tools/build-data.mjs`:
- `world-data.json` — merged countries + cities + population + GDP + military + nuclear stockpiles
- `countries.geojson` — Natural Earth 1:110m admin boundaries

Rebuild data:
```
node tools/build-data.mjs
```

## Run (HTTP required)

Browsers block `fetch()` on `file://`, so serve over localhost:

```
python3 -m http.server 8080
```
Then open: `http://localhost:8080`

## Controls
| Input | Action |
|---|---|
| Drag | Rotate the globe |
| Scroll | Zoom in/out |
| Click a nation | Designate a target |
| Double-click a nation | Focus camera on it |
| Space | Pause / resume |
| 1 | Conventional strike |
| 2 | Nuclear strike |
| F | Focus target |
| B | Build conventional missile |
| N | Build nuclear warhead |
| I | Launch interceptor |
| C | Launch cyber operation (default op) |
| V | Build interceptor |
| Esc | Clear target |

## Gameplay
- **Win:** control 60% of world population, 60% of global GDP, or 60% of nations in your pocket (owned, absorbed or 80%+ influenced)
- **Lose:** lose every nation under your command
- **Economy:** treasury grows from controlled GDP (modified by integrity). Invest to raise long-term growth. Trade oil, natural gas, rare earths, uranium and food; our trade panel shows production, demand, stock and active deals, and AI powers may accept, decline or counteroffer deals.
- **Technology:** seven level-3 branches — Nuclear, Defense, Cyber, Bio, Espionage, Industry and Weapons.
- **Combat:** conventional, cruise, drone swarm, hypersonic, EMP, nuclear and biological weapons differ in cost, build time, damage, interception and escalation. Build as many interceptors or weapons as your treasury allows (no artificial stock or queue caps); bio weapons cause outbreaks and global condemnation.
- **War & neutrality:** attacking a nation triggers retaliation from it, its neighbours and allies — but countries with active trade deals with you may stay neutral to protect the relationship. Build trade ties before a strike to isolate your target.
- **Diplomacy & influence:** propose alliances, truces and peace; send aid; demand tribute. Influence grows through aid, trade, alliances, espionage and proximity, and absorbs a nation at 100%. The globe tints toward the strongest patron's colour. AI powers will not attack an uninvolved player, but trade partners or allies under attack may send a Call for Help event that you can answer or ignore.
- **Covert action:** build spy networks and run espionage operations (steal secrets/funds, sabotage, influence, incite unrest, coup) after unlocking Intelligence Agency. Cyber ops include grid, finance, water, disinfo, military C2 and data exfiltration.
- **Events log:** the bell in the top-right tracks every event with unread count, category filters and response buttons (accept/decline/counter/defer or contextual reactions).
- **Defense:** nations may launch interceptors to destroy incoming missiles; ABM zones and Iron Dome can auto-intercept.

## Project structure
```
index.html        # UI shell (all DOM panels/overlays)
css/style.css     # dark glassmorphism UI
js/geo.js         # sphere math, projection, formatting
js/data.js        # asset loading, country/city construction
js/sim/content.js # commodities, weapons, cyber/espionage ops, tech tree, offer types
js/globe.js       # Canvas globe renderer + influence tint + weapon visuals/scars
js/game.js        # simulation, economy/trade, AI, combat, diplomacy, win/lose
js/audio.js       # Web Audio synthesized sound effects
js/ui.js          # UIController: HUD, start screen, logs, alerts, toasts, hotkeys
js/main.js        # bootstrap + requestAnimationFrame loop
assets/           # runtime data (JSON/GeoJSON)
tools/            # data build script
```

## Notes
- Nuclear powers may retaliate when struck. Two nukes or tension ≥ 82% triggers global nuclear war.
- Capturing a nuclear nation grants a fraction of its warheads (if you are nuclear-capable).
- Deferred offers stay open for a short window; check the Events bell for incoming AI proposals, trade offers, cyber alerts and espionage reports.
- Commodity endowments are curated in `tools/build-data.mjs` and jittered per game.
- All gameplay outcomes are fictional; data sources are real-world approximations.
