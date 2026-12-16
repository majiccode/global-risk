# GLOBAL RISK — Orbital Command

A real-time, Risk-style world-domination strategy game rendered as a 3D globe viewed from space. Pick a real nation, launch conventional and nuclear missiles, watch great-circle flight paths and explosions, defend against AI interceptors/retaliation, and conquer 60% of world population to win.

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
| Click a nation | Designate a strike target |
| Double-click a nation | Focus camera on it |
| Space | Pause / resume |
| 1 | Conventional strike |
| 2 | Nuclear strike |
| F | Focus target |
| B | Build missile |
| N | Build warhead |
| Esc | Clear target |

## Gameplay
- **Win:** control 60% of world population
- **Lose:** lose every nation under your command
- **Economy:** treasury grows from GDP of controlled nations (modified by integrity)
- **Combat:** conventional missiles weaken; nuclear strikes devastate, raise tension, and can trigger retaliation / global nuclear war
- **Defense:** nations may launch interceptors to destroy incoming missiles

## Project structure
```
index.html        # UI shell (all DOM panels/overlays)
css/style.css     # dark glassmorphism UI
js/geo.js         # sphere math, projection, formatting
js/data.js        # asset loading, country/city construction
js/globe.js       # Canvas globe renderer + interactions + missiles/scars
js/game.js        # simulation, economy, AI, combat, win/lose
js/audio.js       # Web Audio synthesized sound effects
js/ui.js          # UIController: HUD, start screen, logs, alerts, toasts, hotkeys
js/main.js        # bootstrap + requestAnimationFrame loop
assets/           # runtime data (JSON/GeoJSON)
tools/            # data build script
```

## Notes
- Nuclear powers may retaliate when struck. Two nukes or tension ≥ 82% triggers global nuclear war.
- Capturing a nuclear nation grants a fraction of its warheads (if you are nuclear-capable).
- All gameplay outcomes are fictional; data sources are real-world approximations.
