"use strict";

/**
 * @module Emulator_Core
 * @description Main emulation loop, pause/resume control, hard reset, turbo mode,
 * and single-step debugging for the CPC emulator.
 *
 * Load order (index.html):
 *   1. Utils.js          — setCookie, getCookie, startTimer, throwError
 *   2. Config.js         — Config_Manager
 *   3. Emulator_Core.js  — this file
 *   4. Emulator_Setup.js — AppMain + bootstrap DOMContentLoaded
 *
 * Dependencies:
 *   Config_Manager, CPU_Z80, Palette_Colors, Display_Sync_Manager,
 *   CRTC_Manager, IO_Manager, TapeController, Audio_Output,
 *   ASIC_DMA_Controller, Machine_Type (global), window.statusElement (global)
 */

// ---------------------------------------------------------------------------
// Main-loop state variables
// ---------------------------------------------------------------------------

/** Whether the emulator is paused. */
let isPaused = true;

/**
 * @type {Set<string>} Snapshot IDs that represent a clean boot (no SNA to load).
 * When the selected snapshot is in this set, hardReset() skips SNA parsing.
 */
const BOOT_IDS = new Set([
  "boot_cpc464", "boot_cpc664", "boot_cpc6128",
  "boot_464plus", "boot_6128plus", "boot_gx4000"
]);


// ---------------------------------------------------------------------------
// Turbo mode — CPU loop via MessageChannel, display via requestAnimationFrame
//
// Why MessageChannel instead of setInterval(fn, 0)?
//   setInterval enforces a minimum ~4 ms delay (≤ 250 calls/sec).
//   MessageChannel tasks are processed in the microtask queue at ~0.1 ms
//   intervals, yielding roughly ×40 more CPU iterations per second.
//
// Why requestAnimationFrame for display?
//   In turbo mode, display() would be called hundreds of times per second.
//   putImageData() is expensive (GPU upload). We decouple it from the CPU
//   loop: rAF requests at most one frame per host refresh, rendered in full
//   from frame start to frame end and uploaded only at that boundary
//   (synchronised with the monitor's VSync, with no mixed frames).
// ---------------------------------------------------------------------------

/** @type {MessagePort|null} MessageChannel port 1 (sends messages to itself via port 2). */
let _turboMcPort1     = null;
/** @type {MessagePort|null} MessageChannel port 2 (bounces messages back to port 1). */
let _turboMcPort2     = null;
/** @type {number|null} requestAnimationFrame handle for the turbo render loop. */
let _turboRafId       = null;
/** @type {Function|null} Original Video_Hardware.display() saved before turbo patches it. */
let _turboOrigDisplay = null;
/** @type {boolean} Set by the rAF loop when the host display wants a fresh frame. */
let _turboFrameRequested = false;
/** @type {number} Cumulative virtual frame count rendered in turbo mode (for stats). */
let virtualFrameCount = 0;

// Module references cached once for executeTicks() (avoids global lookups at
// every instruction). Initialised lazily on the first call.
let _hpPal = null, _hpDsm = null, _hpCrtc = null, _hpZ80 = null;
let _hpIo = null, _hpTape = null, _hpAudio = null, _hpCfg = null;


/**
 * Starts the turbo loop: Z80 runs at maximum speed on a MessageChannel
 * micro-task loop while the screen is refreshed at up to 60 Hz via rAF.
 *
 * Patch strategy for display():
 *   - The original display() is saved in _turboOrigDisplay.
 *   - The replacement fills the pixel buffer (internal state consistency)
 *     but only uploads (putImageData / GPU) at end-of-frame boundaries.
 *   - The rAF callback requests one complete frame per host refresh; frames
 *     not requested are skipped entirely (skipVideo), so the canvas never
 *     shows scanlines assembled from two different moments.
 *   - turboStop() restores the original display().
 */
function turboStart() {
  const mc = new MessageChannel();
  _turboMcPort1 = mc.port1;
  _turboMcPort2 = mc.port2;

  mc.port1.onmessage = () => {
    if (!Config_Manager.turboMode) return;
    Emulator_Core.loopFast();
    mc.port2.postMessage(null);
  };
  mc.port2.postMessage(null);

  _turboOrigDisplay = Video_Hardware.display;
  // Skip the rest of the frame in progress so only complete frames are shown.
  Video_Hardware.skipVideo = true;
  _turboFrameRequested = true;

  const upload = (vh) => {
    const gpu = window._cpcGpuRenderer;
    if (gpu) {
      gpu.uploadAndDisplay(vh.imageData);
    } else {
      vh.canvasCtx.putImageData(vh.imageData, -15, 0);
    }
    vh.notifyFrame();
  };

  Video_Hardware.display = function () {
    virtualFrameCount++;
    this.frameCounter++;

    const start = Math.max(this.pixelIndex, Display_Sync_Manager.lineBufferOffset);
    this.pixelBuffer32.fill(this.opaqueAlpha, start < 0 ? 0 : start);

    if (!this.skipVideo) {
      // A complete frame has just been rendered from frame start to here:
      // upload it so the canvas never shows a mix of two frames.
      upload(this);
      // Keep rendering only if the host asked for another frame meanwhile.
      this.skipVideo = !_turboFrameRequested;
    } else if (_turboFrameRequested) {
      // Current frame may be partial (turbo started mid-frame or skipped):
      // render the next complete frame instead of showing pieces of this one.
      this.skipVideo = false;
    }
    _turboFrameRequested = false;
  };

  const rafLoop = () => {
    if (!Config_Manager.turboMode) return;
    // Request one complete frame; it is uploaded at its end-of-frame boundary.
    _turboFrameRequested = true;
    _turboRafId = requestAnimationFrame(rafLoop);
  };
  _turboRafId = requestAnimationFrame(rafLoop);
}

/**
 * Stops the turbo loop cleanly: tears down the MessageChannel, cancels the
 * rAF render loop, and restores the original display() implementation.
 */
function turboStop() {
  if (_turboMcPort1) { _turboMcPort1.onmessage = null; _turboMcPort1 = null; }
  _turboMcPort2 = null;
  if (_turboRafId !== null) { cancelAnimationFrame(_turboRafId); _turboRafId = null; }
  _turboFrameRequested = false;
  Video_Hardware.skipVideo = false;
  if (_turboOrigDisplay) {
    Video_Hardware.display = _turboOrigDisplay;
    _turboOrigDisplay = null;
  }
}

/**
 * Status-bar label for the current speed selection.
 * @returns {string}
 */
function turboStatusText() {
  const speed = Config_Manager.turboSpeed;
  if (speed === 100) return "Running";
  const label = Config_Manager.turboSpeedLabel();
  return (speed > 0 && speed < 100) ? `⏪ ${label}` : `⚡ TURBO ${label}`;
}

/**
 * Changes the turbo speed selection: 50, 100, 200, 400, or 0 for Max
 * (uncapped MessageChannel loop).
 *
 * 50/100/200/400 use wall-clock pacing scaled by the chosen factor, so the
 * selected speed is honoured exactly and sounds/video stay in normal mode.
 * Max uses the uncapped turbo loop with rAF-throttled display.
 * When changed while running the active loop is replaced immediately; while
 * paused the choice is applied on the next resumeEmulator() call.
 *
 * @param {number|string} speed - Target percentage or "max".
 * @returns {void}
 */
function setTurboSpeed(speed) {
  let s = (speed === "max" || speed === 0) ? 0 : parseInt(speed, 10);
  if (![0, 50, 100, 200, 400].includes(s)) s = 100;

  Config_Manager.turboSpeed = s;
  Config_Manager.turboMode  = (s === 0 && !isPaused);
  if (typeof setCookie === "function" &&
      (typeof Config_Manager.isConsoleMode !== "function" || Config_Manager.isConsoleMode())) {
    setCookie("turbospeed", s === 0 ? "max" : String(s), 365);
  }

  if (!isPaused) {
    turboStop();
    if (_emulationLoopTimer) { clearInterval(_emulationLoopTimer); _emulationLoopTimer = null; }

    if (s === 0) {
      turboStart();
    } else {
      _emulationLoopTimer = Config_Manager.limitSpeed
        ? setInterval(Emulator_Core.loopFast, 10)
        : setInterval(Emulator_Core.loopFast,  1);
      resetPacing();
    }
  }
  if (!isPaused && window.statusElement) {
    window.statusElement.innerHTML = turboStatusText();
  }
}


// ---------------------------------------------------------------------------
// Emulator_Core
// ---------------------------------------------------------------------------

/** @type {number|null} Handle for the main emulation loop interval. */
let _emulationLoopTimer = null;

/** @type {number|null} Handle for the FPS update interval. */
let _fpsUpdateTimer = null;

// ---------------------------------------------------------------------------
// Wall-clock pacing of the main loop
//
// Why not a fixed chunk per setInterval tick?
//   `setInterval(fn, 10)` does not fire every 10.0 ms: each callback is
//   scheduled relative to the previous one, and the browser adds its own
//   latency (clamped minimum, timer coalescing, busy compositor). Measured in
//   Firefox: ~10.5 ms per tick. With a fixed 10 000 T-state chunk the emulator
//   therefore ran at 10 000 / 10.5 ms ≈ 952 000 T-states/s instead of the
//   nominal 1 000 000, i.e. 47.5 fps instead of 50 — and every host hiccup
//   (key auto-repeat, GC, audio) permanently lowered the count instead of
//   being caught up on the next tick.
//
// How it works:
//   Each call measures the time actually elapsed since the previous one and
//   emulates exactly the T-states that are due over that interval. A short
//   stall is caught up on the following ticks; a long one (background tab) is
//   capped by MAX_CATCHUP_TICKS — both the per-call chunk and the accumulated
//   backlog — so the emulator neither freezes the UI replaying several seconds
//   at once nor runs above nominal speed for minutes once the tab is back.
// ---------------------------------------------------------------------------

/** Emulated T-states per real second when speed is limited (50 fps × 20 000). */
const NOMINAL_TICKS_PER_SECOND = 1_000_000;

/** Emulated T-states a single call may catch up on after a stall (50 ms). */
const MAX_CATCHUP_TICKS = 50_000;

/** @type {number} performance.now() of the previous paced call (0 = unset). */
let _pacingLastTime = 0;

/** @type {number} Fractional T-states accumulated but not emulated yet. */
let _pacingDebt = 0;

/**
 * Restarts the pacing clock from now, discarding any accumulated delay.
 * Called whenever the loop is (re)started: resuming after a pause, leaving
 * turbo mode, or resetting the machine must not replay the time spent paused.
 *
 * @returns {void}
 */
function resetPacing() {
  _pacingLastTime = 0;
  _pacingDebt = 0;
}

const Emulator_Core = {

  /**
   * `true` while the emulator is paused. Read by the toolbar Run/Pause button,
   * which chooses between `resumeEmulator()` and `pauseEmulator()`.
   *
   * @returns {boolean} `true` when paused, `false` when running.
   */
  get isPaused() { return isPaused; },

  /** @type {number} Accumulated T-state count since the last reset. */
  tStates: 0,

  // -- Main loop -------------------------------------------------------------

  /**
   * Emulates the T-states that are due and is called periodically by setInterval.
   * Speed-limited mode: the chunk is derived from the wall-clock time elapsed
   * since the previous call (≈ 1000 T-states per ms, i.e. 50 fps), capped at
   * MAX_CATCHUP_TICKS so a long stall cannot freeze the UI while replaying it.
   * Uncapped mode: 10 000 T-states per call, as fast as the timer allows.
   * Turbo mode:  200 000 T-states per call (×20 multiplier to saturate the JS engine).
   */
  loopFast() {
    const core = Emulator_Core;
    const z80  = CPU_Z80;
    let chunk;

    if (Config_Manager.turboMode) {
      chunk = 200_000;
    } else if (Config_Manager.limitSpeed) {
      // Wall-clock paced: emulate what the elapsed real time is worth.
      const now = (typeof performance !== "undefined" && performance.now)
        ? performance.now()
        : Date.now();
      if (_pacingLastTime === 0) {
        _pacingLastTime = now;
        return;
      }
      const elapsed = now - _pacingLastTime;
      _pacingLastTime = now;
      // A negative elapsed time means the clock was adjusted: start over.
      if (elapsed <= 0) { _pacingDebt = 0; return; }

      const speedFactor = (Config_Manager.turboSpeed > 0) ? (Config_Manager.turboSpeed / 100) : 1;
      _pacingDebt += elapsed * (NOMINAL_TICKS_PER_SECOND / 1000) * speedFactor;
      // Cap the backlog itself, not only the chunk: a background tab throttles
      // this timer to ~1 Hz, so a few minutes away leave a debt of hundreds of
      // millions of T-states. Capping only the chunk replayed that debt at
      // MAX_CATCHUP_TICKS per 10 ms tick — 5× nominal speed, i.e. ~250 fps for
      // over a minute after returning to the tab — instead of discarding it.
      if (_pacingDebt > MAX_CATCHUP_TICKS) _pacingDebt = MAX_CATCHUP_TICKS;
      chunk = Math.floor(_pacingDebt);
      if (chunk < 1) return;   // less than one T-state due yet
      _pacingDebt -= chunk;
    } else {
      const speedFactor = (Config_Manager.turboSpeed > 0) ? (Config_Manager.turboSpeed / 100) : 1;
      chunk = Math.max(1, Math.floor(10_000 * speedFactor));
    }

    const target = core.tStates + chunk;
    // Optional breakpoint checker installed by the console debugger. It is
    // null while no breakpoint is set: the hot loop pays one comparison.
    const pointArret = window.JSCPC_BP_CHECK || null;
    // Input replay hook: called before each instruction while a replay is
    // active so recorded matrix changes land at their exact T-state.
    const replayTick = window.JSCPC_REPLAY_TICK || null;
    while (core.tStates < target) {
      // A breakpoint stops the chunk before its instruction executes.
      if (pointArret !== null && pointArret(z80.regPC)) break;
      if (replayTick !== null) replayTick();
      z80.exec();
    }
  },

  /**
   * Simulates exactly `count` additional T-states, driving all CPC subsystems
   * in the correct hardware order for each clock cycle:
   *
   *   1. Gate Array pixel clock and display sync
   *   2. Z80 memory/I/O contention arbitration
   *   3. CRTC HSync generation and border rendering
   *   4. Tape motor and bit stream (every 8 T-states)
   *   5. PSG audio sample generation (every 8 T-states; skipped when sound is
   *      off and in turbo speeds >100% or Max, unless "Keep sound in turbo" is
   *      enabled — 50% slow motion keeps normal audio)
   *   6. ASIC DMA channel execution (CPC+ only)
   *
   * Two inner loops exist to avoid the DMA branch on standard CPC models,
   * keeping the hot path as tight as possible.
   *
   * Fusing the four adjacent CRTC calls into a single entry point was tried and
   * measured: it is ~20 % slower on the CRTC portion alone, because the four
   * property loads still happen inside the fused method — only the call is
   * added. Do not re-attempt it without a measurement.
   *
   * @param {number} count - Number of T-states to simulate.
   */
  executeTicks(count) {
    if (_hpPal === null) {
      _hpPal   = Palette_Colors;
      _hpDsm   = Display_Sync_Manager;
      _hpCrtc  = CRTC_Manager;
      _hpZ80   = CPU_Z80;
      _hpIo    = IO_Manager;
      _hpTape  = TapeController;
      _hpAudio = Audio_Output;
      _hpCfg   = Config_Manager;
    }
    const pal   = _hpPal;
    const dsm   = _hpDsm;
    const crtc  = _hpCrtc;
    const z80   = _hpZ80;
    const io    = _hpIo;
    const tape  = _hpTape;
    const audio = _hpAudio;
    const cfg   = _hpCfg;
    // Audio is silenced in turbo speeds (>100% or Max) unless the user opted
    // to keep it in the settings panel. 50% slow motion keeps normal audio.
    const playAudio = cfg.soundEnabled &&
      (!(cfg.turboSpeed === 0 || cfg.turboSpeed > 100) || cfg.turboKeepSound);
    const isDma = (Machine_Type >= 4);
    const dma   = isDma ? ASIC_DMA_Controller : null;

    let t     = this.tStates;
    const end = t + count;

    if (!isDma) {
      while (t < end) {
        pal.tick();
        // Display_Sync_Manager.tick() inlined: pure arithmetic, called per µs.
        dsm.phaseAccumulator += 128;
        if (dsm.phaseAccumulator >= dsm.adjCyclesPerFrame) dsm.phaseAccumulator -= dsm.adjCyclesPerFrame;
        dsm.frameAccumulator += 256;
        if (dsm.frameAccumulator >= dsm.adjCyclesPerFrame) {
          dsm.frameAccumulator -= dsm.adjCyclesPerFrame;
          dsm.updateLineOffsets();
        }
        if (crtc.hsyncActive) crtc.updateHsync();

        switch (z80.ioWriteState) {
          case 0: crtc.tick(); break;
          case 1: io.triggerIO(z80.ioWriteAddr, z80.ioWriteVal); crtc.tick(); break;
          case 2: crtc.tick(); io.triggerIO(z80.ioWriteAddr, z80.ioWriteVal); break;
        }

        crtc.renderBorder();
        crtc.checkHsync();
        pal.checkInterrupts();

        if ((t & 7) === 0) {
          tape.tick();
          // `playAudio` is computed once per call: reading flags on each of the
          // 125 000 calls per emulated second was pure overhead.
          if (playAudio) audio.executeTicks();
        }

        t++;
      }

    } else {
      while (t < end) {
        pal.tick();
        dsm.phaseAccumulator += 128;
        if (dsm.phaseAccumulator >= dsm.adjCyclesPerFrame) dsm.phaseAccumulator -= dsm.adjCyclesPerFrame;
        dsm.frameAccumulator += 256;
        if (dsm.frameAccumulator >= dsm.adjCyclesPerFrame) {
          dsm.frameAccumulator -= dsm.adjCyclesPerFrame;
          dsm.updateLineOffsets();
        }
        if (crtc.hsyncActive) crtc.updateHsync();

        switch (z80.ioWriteState) {
          case 0: crtc.tick(); break;
          case 1: io.triggerIO(z80.ioWriteAddr, z80.ioWriteVal); crtc.tick(); break;
          case 2: crtc.tick(); io.triggerIO(z80.ioWriteAddr, z80.ioWriteVal); break;
        }

        crtc.renderBorder();
        crtc.checkHsync();
        pal.checkInterrupts();

        if ((t & 7) === 0) {
          tape.tick();
          if (playAudio) audio.executeTicks();
        }

        dma.tick();
        t++;
      }
    }

    this.tStates = t;
  },

  // -- Reset -----------------------------------------------------------------

  /**
   * Resets all emulator subsystems in the correct dependency order.
   * Called by hardReset() after Machine_Type and configuration are applied.
   */
  reset() {
    this.tStates = 0;
    resetPacing();
    Display_Sync_Manager.reset();
    ROM_Manager.reset();
    Memory_Manager.reset();
    Palette_Colors.reset();
    ASIC_DMA_Controller.init();
    PriManager.reset();
    ASIC_Manager.reset();
    CPU_Z80.reset();
    CRTC_Manager.reset();
    PPI_8255.reset();
    CPC_INPUT.inputExpansion.reset();
    PSG_Sound_AY38910.reset();
    Audio_Output.reset();
    CPC_INPUT.keyboard.init();
    if (typeof CPC_LIGHTGUN !== "undefined") CPC_LIGHTGUN.reset();
    TapeController.reset();
    Floppy_Controller_FDC.reset();
  },

  // -- Emulation control -----------------------------------------------------

  /**
   * Resumes emulation from a paused state.
   * Updates the Run/Pause button label, starts the FPS timer, and launches
   * either the turbo MessageChannel loop or the standard setInterval loop.
   */
  resumeEmulator() {
    document.querySelectorAll("#button-step, #button-stepover").forEach((b) => {
      b.classList.remove("button");
      b.classList.add("disabled-button");
    });

    const run = document.querySelector("#button-run");
    if (run) {
      run.innerHTML = '<i class="fas fa-pause"></i> Pause';
    }

    document.querySelectorAll("#button-run, #button-reset").forEach((b) => {
      b.classList.remove("disabled-button");
      b.classList.add("button");
    });

    if (Config_Manager.turboSpeed === 0) {
      Config_Manager.turboMode = true;
      turboStart();
    } else {
      Config_Manager.turboMode = false;
      if (!_emulationLoopTimer) {
        _emulationLoopTimer = Config_Manager.limitSpeed
          ? setInterval(this.loopFast, 10)
          : setInterval(this.loopFast,  1);
      }
    }

    isPaused = false;

    const logo = document.querySelector("#logo");
    if ((logo?.getClientRects().length ?? 0) > 0) {
      logo.style.display = 'none';
      const ecran = document.querySelector("#screen");
      if (ecran) ecran.style.display = '';
    }

    Video_Hardware.frameCounter = 0;
    resetPacing();
    startTimer();
    window.statusElement.innerHTML = turboStatusText();
    if (!_fpsUpdateTimer) {
      _fpsUpdateTimer = setInterval(this.updateFps, 1_000);
    }
  },

  /**
   * Pauses emulation: stops the CPU loop and FPS timer, updates the UI, and
   * optionally opens the debugger if its checkbox is active.
   */
  pauseEmulator() {
    Config_Manager.turboMode = false;

    const run = document.querySelector("#button-run");
    if (run) {
      run.innerHTML = '<i class="fas fa-play"></i> Run';
    }

    document.querySelectorAll("#button-run, #button-reset, #button-step, #button-stepover")
      .forEach((b) => {
        b.classList.remove("disabled-button");
        b.classList.add("button");
      });

    turboStop();
    if (_emulationLoopTimer) { clearInterval(_emulationLoopTimer); _emulationLoopTimer = null; }
    if (_fpsUpdateTimer) { clearInterval(_fpsUpdateTimer); _fpsUpdateTimer = null; }
    resetPacing();
    isPaused = true;
    window.statusElement.innerHTML = "Paused";

    launch_debugger();
  },

  // -- Single-step debugging -------------------------------------------------

  /**
   * Executes exactly one Z80 instruction and refreshes the debugger view.
   */
  tick() {
    CPU_Z80.exec();
    launch_debugger();
  },

  /**
   * Executes Z80 instructions until the program counter advances past the
   * current instruction (step-over behaviour for CALL / DJNZ / etc.).
   */
  stepOver() {
    const startPC = CPU_Z80.regPC;
    do { CPU_Z80.exec(); } while (CPU_Z80.regPC === startPC);
    launch_debugger();
  },

  // -- Hard reset ------------------------------------------------------------

  /**
   * Performs a full hard reset of the emulator.
   *
   * Sequence:
   *   1. Pause the running emulator.
   *   2. Determine Machine_Type from the snapshot selector value.
   *   3. Push Machine_Type to all subsystems (push model — no global reads in modules).
   *   4. Call reset() to reinitialise all subsystems.
   *   5. Re-apply configuration (CRTC type, palette, etc.).
   *   6. Load the CPR cartridge ROM for CPC+ models.
   *   7. Load the selected SNA file (if any) and resume or open the debugger.
   */
  hardReset() {
    this.pauseEmulator();

    const val        = document.querySelector("#snapshot")?.value;
    const isBootMode = !val || val === "none" || BOOT_IDS.has(val);

    const hasCprCartridge = !!(
      window.currentCprPath &&
      window.files?.[window.currentCprPath]
    );

    switch (val) {
      case "boot_cpc464":   Machine_Type = 0; break;
      case "boot_cpc664":   Machine_Type = 1; break;
      case "boot_cpc6128":  Machine_Type = 2; break;
      case "boot_464plus":  Machine_Type = hasCprCartridge ? 5 : 0; break;
      // The 6128+ has no internal firmware: it always boots from the system
      // cartridge (see getSystemCartPath()), so it stays a CPC+ even when no
      // game cartridge is mounted.
      case "boot_6128plus": Machine_Type = 4; break;
      // The GX4000 uses the same ASIC hardware as the 6128 Plus: selecting it
      // gives that machine with a console label. The mounted CPR cartridge is
      // preferred below; without one, the system cartridge keeps it bootable.
      case "boot_gx4000":   Machine_Type = 4; break;
      default:
        if (!isBootMode) Machine_Type = 2;
        break;
    }

    ROM_Manager.machineType          = Machine_Type;
    Memory_Manager.machineType       = Machine_Type;
    Video_Hardware.machineType       = Machine_Type;
    Palette_Colors.machineType       = Machine_Type;
    CRTC_Manager.machineType         = Machine_Type;
    ASIC_Manager.machineType         = Machine_Type;
    ASIC_DMA_Controller.machineType  = Machine_Type;
    PPI_8255.machineType             = Machine_Type;
    IO_Manager.machineType           = Machine_Type;

    this.reset();

    // The machine's own CRTC is only a default: once the user has picked a
    // variant (a `crtc` cookie exists), a hard reset must keep that choice
    // instead of silently falling back to the 6128 default. CPC+ models are
    // the exception — their ASIC only works with CRTC type 3.
    const keepSavedCrtc = Config_Manager.crtcSaved && Machine_Type < 4;
    if (!keepSavedCrtc) {
      if (Machine_Type === 2) {
        const type1 = document.querySelector("input[type=radio][name=crtc][value=type1]");
        if (type1) type1.checked = true;
      } else if (Machine_Type >= 4) {
        const type3 = document.querySelector("input[type=radio][name=crtc][value=type3]");
        if (type3) type3.checked = true;
      }
    }

    Config_Manager.applyConfiguration();

    if (Machine_Type >= 4) {
      const gameCprPath = (window.currentCprPath && window.files?.[window.currentCprPath])
        ? window.currentCprPath
        : null;
      const isGx4000WithoutCart = val === "boot_gx4000" && !gameCprPath;

      if (isGx4000WithoutCart) {
        // The GX4000 has no BASIC and no built-in system cartridge: without a
        // game cartridge it must boot from the Plus OS alone (sign-on screen,
        // waiting for a cartridge), not from CPC_PLUS.CPR which exposes BASIC.
        ROM_Manager.lowerRom.clear();
        ROM_Manager.upperRoms.fill(null);
        ROM_Manager.currentUpperRom = null;
        if (typeof getRomListForMachine === "function" && typeof _injectRom === "function") {
          for (const path of getRomListForMachine(val, Config_Manager?.language)) {
            const data = window.files?.[path];
            if (data) _injectRom(path, data);
          }
        }
      } else {
        const cprPath = gameCprPath || (typeof getSystemCartPath === "function"
          ? getSystemCartPath(Config_Manager?.language)
          : "ROM/english/CPC_PLUS.CPR");

        if (window.files?.[cprPath]) {
          CPR_Parser.parseFile(window.files[cprPath]);
          ROM_Manager.selectAsicRom(0);
          // Power-on default: logical ROM 0 maps to cartridge page 1 (BASIC).
          ROM_Manager.selectRom(0);
        } else {
          console.error(`[hardReset] CPC+ - CPR not found: ${cprPath}`);
        }
      }
    } else {
      // Leaving a CPC+ model leaves the cartridge page 0 as the active lower
      // ROM (selectAsicRom). Re-arming only the upper ROMs then kept the
      // machine executing the cartridge OS with the classic BASIC/AMSDOS: it
      // locked up, and a reset did not help because reset() never restores the
      // lower ROM. Re-inject the firmware of the selected model from the images
      // already cached in `window.files` (the short-circuit paths do not reload
      // them), which also covers switching straight from one classic model to
      // another.
      // Snapshots keep the ROMs they were saved with, so only machine boots
      // re-arm the firmware images.
      if (isBootMode && typeof getRomListForMachine === "function" && typeof _injectRom === "function") {
        // Drop the previous machine's ROMs first: an AMSDOS left over from a
        // 6128 would otherwise still be present when switching to a 464, and
        // `RUN"` would keep looking for a disk instead of the cassette.
        ROM_Manager.lowerRom.clear();
        ROM_Manager.upperRoms.fill(null);
        for (const path of getRomListForMachine(val, Config_Manager?.language)) {
          const data = window.files?.[path];
          if (data) _injectRom(path, data);
        }
      }
      ROM_Manager.loadROMs();
    }

    // Drives, tape and cartridge follow the model's built-in hardware, plus
    // the session-only presence overrides from the settings panel.
    Config_Manager.applyPeripheralVisibility();

    const launch = () => {
      const ecran = document.querySelector("#screen");
      if (ecran) ecran.style.display = '';
      document.querySelectorAll("#logo, #browser-nfo")
        .forEach((n) => { n.style.display = 'none'; });
      document.querySelector("#checkbox-debugger")?.checked
        ? launch_debugger()
        : Emulator_Core.resumeEmulator();
    };

    if (isBootMode) {
      launch();
    } else {
      if (files[val]) {
        SNA_Parser.parseFile(files[val]);
      } else {
        console.warn(`[hardReset] SNA not found: ${val} - booting ROM defaults`);
      }
      launch();
    }
  },

  /**
   * Callback invoked after an externally loaded SNA file has been read.
   * Parses the snapshot and either opens the debugger or resumes normal emulation.
   * @param {ArrayBuffer} data - Raw SNA file bytes.
   */
  loadSnaCallback(data) {
    SNA_Parser.parseFile(data);
    document.querySelector("#checkbox-debugger")?.checked
      ? launch_debugger()
      : Emulator_Core.resumeEmulator();
  },

  /**
   * Refreshes the FPS counter in the status bar.
   * Computes virtual FPS from Video_Hardware.frameCounter and elapsed wall time.
   * In turbo mode, also displays the selected speed label, the measured
   * percentage of nominal 50 Hz speed and the virtual FPS.
   */
  updateFps() {
    const elapsed    = getElapsedTime();
    const virtualFps = Math.round(1000 * Video_Hardware.frameCounter / elapsed);
    const speedPercent = Math.round((virtualFps / 50) * 100);

    const speed = Config_Manager.turboSpeed;
    if (speed === 100) {
      window.statusElement.innerHTML = `Running @ ${virtualFps} fps`;
    } else {
      const label  = Config_Manager.turboSpeedLabel();
      const prefix = (speed > 0 && speed < 100) ? `⏪ ${label}` : `⚡ TURBO ${label}`;
      window.statusElement.innerHTML = `${prefix}: ${speedPercent}% (${virtualFps} v-fps)`;
    }

    Video_Hardware.frameCounter = 0;
    startTimer();
  },
};
