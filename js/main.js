import { loadWorld } from "./data.js";
import { GlobeRenderer } from "./globe.js";
import { AudioManager } from "./audio.js";
import { UIController } from "./ui.js";
import { Game } from "./game.js";

const canvas = document.getElementById("globe");
const loading = document.getElementById("loading");
const loadingSub = document.getElementById("loading-sub");

let world = null;
let renderer = null;
let audio = null;
let game = null;
let ui = null;
let lastTime = null;

function init() {
  audio = new AudioManager();

  loadWorld((status) => {
    if (loadingSub) loadingSub.textContent = status;
  })
    .then((w) => {
      world = w;
      renderer = new GlobeRenderer(canvas, world);

      game = new Game(world, renderer, ui, audio);
      ui = new UIController(game, renderer, audio, world);
      game.ui = ui;

      renderer.onPick = (hit) => {
        if (game.started && !game.over) game.setTarget(hit);
      };

      renderer.onZoneSelect = (centerLat, centerLon, radiusDeg) => {
        if (game.started && !game.over) game.addDefenseZone(centerLat, centerLon, radiusDeg);
      };

      if (loading) loading.classList.add("hidden");

      lastTime = performance.now();
      requestAnimationFrame(loop);
    })
    .catch((err) => {
      console.error("Failed to load world data:", err);
      if (loadingSub) loadingSub.textContent = "Failed to load data. Serve over HTTP (e.g. python3 -m http.server).";
    });
}

function loop(now) {
  if (!lastTime) lastTime = now;
  const dt = Math.min((now - lastTime) / 1000, 0.1);
  lastTime = now;

  if (renderer) renderer.render(game, dt);

  if (game && game.started && !game.over) {
    if (!game.paused) {
      game.update(dt * game.speed);
    }
    if (ui) {
      ui.update(game, dt);
      ui.updateActionBar(game);
    }
  } else if (ui && game && game.started && game.over) {
    if (ui) ui.update(game, dt);
  }

  requestAnimationFrame(loop);
}

window.addEventListener("DOMContentLoaded", init);
