"use strict";

/**
 * @module Emulator_Setup
 * @description Browser bootstrap for the JS CPC emulator.
 *
 * Responsibilities:
 *   - Global utility functions: cookie helpers, elapsed-time timer, error handler.
 *   - AppMain: browser compatibility check, singleton sealing, subsystem init,
 *     ROM preload, and initial hard reset.
 *   - DOMContentLoaded: DOM wiring, UI binding, synchronous bootstrap, then
 *     an optional asynchronous WebGPU upgrade that does not block startup.
 *   - _installWebGPUAsync: post-boot WebGPU canvas overlay with size tracking.
 *
 * Load order (index.html):
 *   1. Utils.js          — (this file now contains the utilities inline)
 *   2. Config.js         — Config_Manager
 *   3. Emulator_Core.js  — Emulator_Core, turboStart/Stop, toggleTurbo
 *   4. Emulator_Setup.js — this file
 */

// ---------------------------------------------------------------------------
// Global utility functions
// ---------------------------------------------------------------------------

/**
 * Writes a browser cookie with an optional expiry.
 * @param {string} name   - Cookie name.
 * @param {*}      value  - Cookie value (stringified automatically).
 * @param {number} [days] - Lifetime in days; omit for a session cookie.
 */
const setCookie = (name, value, days) => {
  let expires = "";
  if (days) {
    const date = new Date();
    date.setTime(date.getTime() + days * 86_400_000);
    expires = `; expires=${date.toGMTString()}`;
  }
  document.cookie = `${name}=${value}${expires}; path=/`;
};

/**
 * Reads a browser cookie by name.
 * @param  {string}      name - Cookie name to look up.
 * @returns {string|null}      Cookie value, or null if not found.
 */
const getCookie = (name) => {
  const prefix = `${name}=`;
  for (let part of document.cookie.split(";")) {
    part = part.trimStart();
    if (part.startsWith(prefix)) return part.slice(prefix.length);
  }
  return null;
};

/** @type {number} Timestamp (ms) recorded by the most recent startTimer() call. */
let lastTimerTimestamp = 0;

/** Records the current wall-clock time for subsequent getElapsedTime() calls. */
const startTimer     = () => { lastTimerTimestamp = Date.now(); };

/**
 * Returns the number of milliseconds since the last startTimer() call.
 * Used by the FPS counter to measure one-second intervals.
 * @returns {number} Elapsed milliseconds.
 */
const getElapsedTime = () => Date.now() - lastTimerTimestamp;

/**
 * Installs a no-op console shim on browsers that expose no console object
 * (primarily legacy IE without DevTools open).
 */
const initConsoleStub = () => {
  if (typeof console === "undefined") {
    const noop = () => {};
    window.console = { log: noop, info: noop, warn: noop, error: noop, debug: noop };
  }
};

/**
 * Handles emulator errors: shows an alert for non-breakpoint messages,
 * then pauses the emulator and activates the debugger when debugMode is on.
 * @param {string} message - Error description, or "breakpoint" for silent pause.
 */
const throwError = (message) => {
  if (message !== "breakpoint") alert(message);
  if (Config_Manager.debugMode) {
    breakpoint = true;
    Emulator_Core.pauseEmulator();
  }
};


// ---------------------------------------------------------------------------
// AppMain — browser compatibility, sealing, and boot sequence
// ---------------------------------------------------------------------------

/**
 * @namespace AppMain
 * @description Orchestrates the emulator startup sequence: feature detection,
 * object sealing for JIT optimisation, subsystem initialisation, file preload,
 * and the initial hard reset.
 */
const AppMain = {

  /**
   * Verifies that all required browser APIs are available (Canvas 2D, ES5,
   * XMLHttpRequest Level 2, FileReader with readAsArrayBuffer).
   * Displays a user-readable error list and returns false on any failure.
   * @returns {boolean} true if the browser is compatible, false otherwise.
   */
  checkCompatibility() {
    const canvas = document.getElementById("screen");
    let ok = Video_Hardware.init(canvas);
    const journal = () => document.querySelector("#error-log");

    if (typeof Object.seal === "undefined") {
      journal()?.insertAdjacentHTML("beforeend", "<p>Your browser doesn't support ECMAScript5.</p>");
      ok = false;
    }
    if (typeof XMLHttpRequest === "undefined") {
      journal()?.insertAdjacentHTML("beforeend", "<p>Your browser doesn't support AJAX XMLHttpRequest.</p>");
      ok = false;
    } else {
      const xhr = new XMLHttpRequest();
      if (typeof xhr.response === "undefined") {
        journal()?.insertAdjacentHTML("beforeend", "<p>Your browser doesn't support AJAX XMLHttpRequest Level2.</p>");
        ok = false;
      }
    }
    if (typeof FileReader === "undefined") {
      journal()?.insertAdjacentHTML("beforeend", "<p>Your browser doesn't support HTML5 File API.</p>");
      ok = false;
    } else if (typeof new FileReader().readAsArrayBuffer === "undefined") {
      journal()?.insertAdjacentHTML("beforeend", "<p>Your browser doesn't support HTML5 File API: readAsArrayBuffer().</p>");
      ok = false;
    }
    if (!ok) {
      const log = journal();
      if (log) {
        log.insertAdjacentHTML("afterbegin", "<div>JS CPC won't work on this browser:</div><ul>");
        log.insertAdjacentHTML("beforeend", "</ul>");
        log.style.display = '';
      }
    }
    return ok;
  },

  /**
   * Calls Object.seal() on every emulator singleton.
   * Sealing freezes the object's property set so the JS engine can assign
   * a stable hidden class, eliminating dictionary-mode lookups on the hot path.
   * Note: sealed objects can still have their existing properties mutated.
   */
  sealObjects() {
    const singletons = [
      Floppy_Drive_A, Floppy_Drive_B, Tape_Recorder, Cart_Drive,
      ASIC_Manager, AppMain, IO_Manager, Video_Hardware, Config_Manager,
      Emulator_Core, CRTC_Manager, CRTC_Type0, CRTC_Type1, CRTC_Type2,
      CRTC_Type3, ASIC_DMA_Controller, PriManager, Palette_Colors,
      CPC_INPUT, CPC_INPUT.keyboard, CPC_INPUT.inputExpansion, CPC_INPUT.autoType, ROM_Manager, Memory_Manager, CPR_Parser,
      DSK_Parser, SNA_Parser, WAV_Parser, PPI_8255,
      PSG_Sound_AY38910, TapeController, Display_Sync_Manager,
      Audio_Output, CPU_Z80,
    ];
    singletons.forEach(Object.seal);
  },

  /**
   * Initialises subsystems that require explicit setup before sealing.
   * Called by reset() before sealObjects().
   */
  init() {
    PriManager.init();
    ASIC_Manager.init();
    Palette_Colors.init();
    TapeController.init();
  },

  /**
   * Full bootstrap sequence:
   *   1. init() — subsystem pre-seal setup.
   *   2. sealObjects() — freeze property sets for JIT.
   *   3. initConsoleStub() — shim console on IE.
   *   4. Config_Manager.init() — apply persisted preferences.
   *   5. Video_Hardware.reset() — clear frame buffer.
   *   6. preloadFiles() — load any bundled assets.
   *   7. ROM_Manager.loadROMs() — fetch and patch CPC firmware ROMs.
   */
  reset() {
    this.init();
    this.sealObjects();
    initConsoleStub();
    Config_Manager.init();
    Video_Hardware.reset();
    this.preloadFiles();
    ROM_Manager.loadROMs();

    if (!Config_Manager.debugMode) {
      window.addEventListener("resize", () => UI_Manager.resizeCanvas());
      UI_Manager.resizeCanvas();
    }
  },

  /** Placeholder for preloading bundled assets (DSK images, cartridges, etc.). */
  preloadFiles() {},

  /**
   * Reads the firmware language cookie, selects the default machine model from
   * the snapshot selector, then fetches all required ROM files before triggering
   * the first hardReset().
   *
   * The ROM list is determined by getRomListForMachine() (defined in the page
   * script). Once all ROMs are loaded the status bar shows "Starting…" and
   * hardReset() is called.
   */
  loadInitialRoms() {
    // Use the firmware chosen by `Config_Manager` (cookie, or the language
    // detected from the browser): the keyboard layout is derived from that same
    // choice, so loading the ROMs from the raw cookie alone booted an English
    // ROM with a French AZERTY layout (AutoRun then typed "RUN3...").
    let lang = (typeof Config_Manager !== "undefined") ? Config_Manager.language : null;
    if (!["english", "french", "spanish"].includes(lang)) {
      lang = (typeof getCookie === "function") ? getCookie("firmware") : null;
    }
    if (!["english", "french", "spanish"].includes(lang)) {
      const detectedLayout = CPC_INPUT.detectLayoutFromNavigatorLanguage();
      lang = ({ US: "english", FR: "french", ES: "spanish" })[detectedLayout] || "english";
    }

    const selecteur = document.querySelector("#snapshot");
    let machine = selecteur?.value || "boot_cpc6128";
    if (!machine || machine === "none") machine = "boot_cpc6128";
    if (selecteur) selecteur.value = machine;

    // Same rule as hardReset(): a saved CRTC choice wins over the machine default.
    if (!Config_Manager.crtcSaved && typeof DEFAULT_CRTC !== "undefined" && DEFAULT_CRTC[machine]) {
      const crtcVal = DEFAULT_CRTC[machine];
      const radio = document.querySelector("input[type=radio][name=crtc][value=" + crtcVal + "]");
      if (radio) radio.checked = true;
    }
    if (machine === "boot_6128plus" || machine === "boot_464plus") {
      const cart = document.querySelector("#fieldset-cart");
      if (cart) cart.style.display = '';
    }

    const filesToLoad = (typeof getRomListForMachine === "function")
      ? getRomListForMachine(machine, lang) : [];

    // A CPC+ has no internal firmware: hardReset() boots it from the system
    // cartridge, which it reads from `window.files` under this exact key.
    // Only the machine-selector handler used to fetch it, so a boot through
    // ?cpctype=4 (or any page load already set to a Plus model) started a
    // 6128 instead, with "CPR not found" in the console. A CPR is not a ROM,
    // so it must not go through loadRomFile() (which would inject it as the
    // lower ROM).
    const CPR_PATH = (typeof getSystemCartPath === "function")
      ? getSystemCartPath(lang) : "ROM/english/CPC_PLUS.CPR";
    const needsCpr = (machine === "boot_6128plus" || machine === "boot_464plus")
      && !window.files?.[CPR_PATH];

    const barre = document.querySelector("#status");
    if (barre) barre.textContent = "Loading ROMs…";
    const total = filesToLoad.length + (needsCpr ? 1 : 0);
    let loaded = 0;

    function onRomLoaded() {
      loaded++;
      if (loaded >= total) {
        const b = document.querySelector("#status");
        if (b) b.textContent = "Starting…";
        Emulator_Core.hardReset();
      }
    }

    if (needsCpr) {
      window.files = window.files || {};
      const req = new XMLHttpRequest();
      req.open("GET", CPR_PATH, true);
      req.responseType = "arraybuffer";
      req.onload = function () {
        if (req.status === 200 || req.status === 0) {
          window.files[CPR_PATH] = new Uint8Array(req.response);
        } else {
          console.error(`[loadInitialRoms] CPR load failed: ${CPR_PATH} (HTTP ${req.status})`);
        }
        onRomLoaded();
      };
      req.onerror = function () {
        console.error(`[loadInitialRoms] Network error: ${CPR_PATH}`);
        onRomLoaded();
      };
      req.send();
    }

    if (filesToLoad.length === 0) {
      if (!needsCpr) Emulator_Core.hardReset();
    } else {
      filesToLoad.forEach(path => loadRomFile(path, onRomLoaded));
    }
  },
};


// ---------------------------------------------------------------------------
// Bootstrap — synchronous startup followed by optional async WebGPU upgrade
// ---------------------------------------------------------------------------

(function () {
    function demarrer() {

    UI_Manager.init();

    if (!AppMain.checkCompatibility()) return;

    // Filters need the WebGPU shader: the selector stays disabled until the
    // asynchronous upgrade below either succeeds or definitively fails.
    _syncFilterSelector("pending");

    window.statusElement = document.getElementById("status");
    Floppy_Drive_A.ledElement    = document.getElementById("drivea-led");
    Floppy_Drive_B.ledElement    = document.getElementById("driveb-led");
    Tape_Recorder.counterElement = document.getElementById("tape-counter");

    UI_Manager.blurFormControls();
    UI_Manager.bindMainButtons();
    UI_Manager.bindSettingsPanel();
    UI_Manager.bindSoundButton();
    UI_Manager.bindSnapshotSelector();
    UI_Manager.bindFloppyDrives();
    UI_Manager.bindTape();
    UI_Manager.bindKeyboard();
    UI_Manager.bindSnapshot();
    UI_Manager.bindCartridge();

    if (!Config_Manager.debugMode) {
            window.addEventListener("resize", () => UI_Manager.resizeCanvas());
        UI_Manager.resizeCanvas();
    }

    // Synchronous bootstrap — emulator starts in Canvas 2D mode.
    AppMain.reset();
    AppMain.loadInitialRoms();

    // Asynchronous WebGPU upgrade — attempted after the emulator is running.
    //
    // Why after reset()?
        //   _installWebGPUAsync is async (Promise-based). Making the boot function
        //   async would move its errors into an unhandled promise rejection, so we
        //   keep reset() and loadInitialRoms() synchronous. By deferring the WebGPU
        //   path we guarantee Canvas 2D startup regardless of GPU availability.
    //
    // Why it works after Object.seal():
    //   seal() prevents new properties but allows existing ones to be mutated.
    //   Video_Hardware.display is already declared, so it can be replaced.
    //
    if (typeof WebGPURenderer !== "undefined" && navigator.gpu) {
        _installWebGPUAsync();
    } else {
        _syncFilterSelector("canvas2d");
    }
    };

    // Replacement for `$(document).ready(fn)`.
    // `demarrer` is declared inside the IIFE, so the guard is placed here too.
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', demarrer, { once: true });
    } else {
        demarrer();
    }
})();


// ---------------------------------------------------------------------------
// _syncFilterSelector — video filter selector state
// ---------------------------------------------------------------------------

/**
 * Reflects the active rendering backend on the page's video-filter selector.
 *
 * The selector (`#btn-filter`) is present on game.html, the generated
 * jeux/*.html pages and cpc-blank.html. Post-processing filters live in the
 * WebGPU fragment shader, so the control is disabled and explained when the
 * emulator falls back to Canvas 2D.
 *
 * @param {"pending"|"webgpu"|"canvas2d"} state - Backend selected at boot.
 * @returns {void}
 */
function _syncFilterSelector(state) {
    const select = document.getElementById("btn-filter");
    if (!select) return;

    const noticeId = "filter-notice";
    const notice   = document.getElementById(noticeId);

    if (state === "webgpu") {
        select.disabled = false;
        select.title    = "Filtre vidéo";
        if (notice) notice.remove();

        // Apply the page's default now that the shader pipeline exists.
        const gpu = window._cpcGpuRenderer;
        if (gpu && typeof gpu.setFilter === "function") {
            const value = parseFloat(select.value);
            if (typeof gpu.getFilter !== "function" || gpu.getFilter() !== value) {
                gpu.setFilter(value);
            }
        }
        return;
    }

    select.disabled = true;

    if (state === "pending") {
        select.title = jscpcT("Filtre vidéo — initialisation du rendu GPU…");
        return;
    }

    // Canvas 2D fallback: no shader, hence no filter.
    select.title = jscpcT("Filtres vidéo indisponibles : rendu Canvas 2D actif");
    if (!notice) {
        const span = document.createElement("span");
        span.id          = noticeId;
        span.textContent = jscpcT("Canvas 2D — filtres indisponibles");
        span.style.cssText = "font-size:.7rem;color:#f9e2af;opacity:.85;align-self:center;";
        select.parentNode.insertBefore(span, select.nextSibling);
    }
}


// ---------------------------------------------------------------------------
// _installWebGPUAsync — post-boot WebGPU canvas overlay
// ---------------------------------------------------------------------------

/**
 * Attempts to initialise a WebGPU renderer and overlay its canvas on top of
 * the existing Canvas 2D screen. If initialisation fails the overlay is removed
 * and the emulator continues on Canvas 2D unaffected.
 *
 * Overlay sizing strategy:
 *   The CPC framebuffer (Video_Hardware.width × Video_Hardware.height) is
 *   uploaded as a texture, and the GPU canvas backbuffer runs at the *displayed*
 *   size × devicePixelRatio. That gives one fragment per real screen pixel, so
 *   the post-processing filters (CRT scanlines, sharp bilinear, AI smooth) have
 *   room to resample. CSS size and backbuffer are kept in sync with the Canvas 2D
 *   element via syncSize(), called on window resize, fullscreenchange, and after
 *   every UI_Manager.resizeCanvas().
 *
 * display() patch:
 *   The original Video_Hardware.display() is replaced with a version that fills
 *   the pixel buffer and calls gpu.uploadAndDisplay() instead of putImageData().
 *   The Canvas 2D element is hidden (visibility:hidden) so the GPU canvas shows.
 */
function _installWebGPUAsync() {
    const canvas2d = document.getElementById("screen");
    if (!canvas2d) { _syncFilterSelector("canvas2d"); return; }

    const vh = Video_Hardware;

    const gpuCanvas = document.createElement("canvas");
    gpuCanvas.id = "screen-gpu";

    gpuCanvas.width  = vh.width;
    gpuCanvas.height = vh.height;

    gpuCanvas.style.position       = "absolute";
    gpuCanvas.style.zIndex         = "10";
    // The backbuffer is already at device-pixel resolution: let the browser
    // map it 1:1 instead of stretching it again with nearest-neighbour.
    gpuCanvas.style.imageRendering = "auto";

    canvas2d.parentNode.insertBefore(gpuCanvas, canvas2d.nextSibling);

    const gpu = new WebGPURenderer();

    // Le tampon fait vh.width px mais Display.display() en rogne 15 à gauche
    // (putImageData à -15) : la texture GPU ne garde que l'image visible.
    const CROP_X = 15;
    gpu.init(gpuCanvas, canvas2d, vh.width - CROP_X, vh.height, vh.width, CROP_X).then(function (ok) {
        if (!ok) { gpuCanvas.remove(); _syncFilterSelector("canvas2d"); return; }

        const origDisplay = vh.display;
        vh.display = function () {
            const start = Math.max(this.pixelIndex, this._getLineBufferOffset());
            this.pixelBuffer32.fill(this.opaqueAlpha, start < 0 ? 0 : start);
            this.frameCounter++;
            gpu.uploadAndDisplay(this.imageData);
        };

        canvas2d.style.visibility = "hidden";
        window._cpcGpuRenderer = gpu;
        _syncFilterSelector("webgpu");

        /**
         * Synchronises the GPU canvas position and CSS size with the Canvas 2D
         * element after any layout change (resize, fullscreen toggle).
         */
        function syncSize() {
            // Backbuffer = displayed size × devicePixelRatio (one fragment per
            // real pixel), CSS size = the Canvas 2D box so both stay aligned.
            // Capped at 4× the framebuffer size: past that the extra fragments
            // cost more than they add, since the source is only vh.width × vh.height.
            const MAX_SCALE = 4;
            const cssW = Math.max(1, canvas2d.offsetWidth);
            const cssH = Math.max(1, canvas2d.offsetHeight);
            const scale = Math.min(
                window.devicePixelRatio || 1,
                2,
                (vh.width  * MAX_SCALE) / cssW,
                (vh.height * MAX_SCALE) / cssH
            );
            const w = Math.max(1, Math.round(cssW * scale));
            const h = Math.max(1, Math.round(cssH * scale));
            if (gpuCanvas.width  !== w) gpuCanvas.width  = w;
            if (gpuCanvas.height !== h) gpuCanvas.height = h;

            gpuCanvas.style.top    = canvas2d.offsetTop + "px";
            gpuCanvas.style.left   = canvas2d.offsetLeft + "px";
            gpuCanvas.style.width  = cssW + "px";
            gpuCanvas.style.height = cssH + "px";
        }

        window.addEventListener("resize", syncSize);

        if (typeof UI_Manager !== "undefined" && UI_Manager.resizeCanvas) {
            const _oldResize = UI_Manager.resizeCanvas.bind(UI_Manager);
            UI_Manager.resizeCanvas = function() {
                _oldResize();
                syncSize();
            };
        }

        syncSize();
        document.addEventListener("fullscreenchange", () => setTimeout(syncSize, 100));
    }).catch(function (e) {
        // Remove the overlay even when initialisation fails: a leftover
        // `#screen-gpu` canvas would swallow the clicks on the page, and
        // the fallback to Canvas 2D must always be available.
        console.warn("[WebGPU] Initialisation impossible — Canvas 2D conservé : " + (e && e.message));
        gpuCanvas.remove();
        _syncFilterSelector("canvas2d");
    });
}
