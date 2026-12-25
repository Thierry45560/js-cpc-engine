"use strict";

/**
 * @module Config_Manager
 * @description Manages user preferences for the CPC emulator: persistence via browser
 * cookies, application of settings to all subsystems, volume control, and FPS display.
 *
 * Load order (index.html):
 *   1. Utils.js          — setCookie, getCookie, startTimer, throwError
 *   2. Config.js         — this file
 *   3. Emulator_Core.js  — main emulation loop
 *   4. Emulator_Setup.js — AppMain + bootstrap DOMContentLoaded
 *
 * Dependencies:
 *   Reads  : setCookie, getCookie (Utils.js globals)
 *   Calls  : Floppy_Drive_A/B, CPC_INPUT, ROM_Manager, Video_Hardware,
 *             Palette_Colors, Audio_Output, CRTC_Manager, Tape_Recorder,
 *             Memory_Manager, Config_Manager (self-reference for callbacks)
 */
const Config_Manager = {

  /** @type {boolean} Developer mode — breakpoints active when true. */
  debugMode:           false,
  /** @type {boolean} Cap emulation speed to real-time 50 Hz when true. */
  limitSpeed:          true,
  /** @type {boolean} Uncapped Max turbo loop active (turboSpeed === 0 while running). */
  turboMode:           false,
  /** @type {number} Selected speed percentage: 50, 100, 200, 400, or 0 for Max (uncapped). */
  turboSpeed:          100,
  /** @type {boolean} Keep audio output active while a turbo speed (>100% or Max) is selected. */
  turboKeepSound:      false,
  /** @type {boolean} Digital joystick remapping enabled. */
  joystickEnabled:     true,
  /** @type {boolean} Audio output active. */
  soundEnabled:        false,
  /** @type {number|null} Normalised volume [0.0–1.0] on a logarithmic perceptual curve. */
  volume:              null,
  /** @type {number|null} Brand identifier: 4=AWA, 5=Schneider, 7=Amstrad. */
  brandId:             null,
  /** @type {string|null} Active firmware locale: "english" | "french" | "spanish". */
  language:            null,
  /** @type {Array|null} Active monitor palette reference (colour / green / gray). */
  monitorPalette:      null,
  /** @type {Function|null} Audio mixing function: Audio_Output.Mono or Audio_Output.Stereo. */
  audioOutputFunction: null,
  /** @type {boolean|null} RAM expansion present (512 KB or 4 MB). */
  ramExpansion:        null,
  /** @type {number|null} Installed expansion size in KB (0 / 512 / 4096). */
  ramSizeKB:           null,
  /** @type {string|null} Active CRTC variant: "type0" | "type1" | "type2" | "type3". */
  crtcType:            null,
  /**
   * @type {boolean} True when the CRTC variant comes from a `crtc` cookie
   * (an explicit user choice) rather than from a machine default. Hard reset
   * and machine boot read it to avoid overwriting the saved choice.
   */
  crtcSaved:           false,

  // ---------------------------------------------------------------------------
  // Lifecycle
  // ---------------------------------------------------------------------------

  /**
   * Primary initialisation: sets default volume, marks both floppy drives as
   * ready, then loads persisted settings and applies them to all subsystems.
   */
  init() {
    this.setVolume(75);
    Floppy_Drive_A.MediaIn = true;
    Floppy_Drive_B.MediaIn = true;
    Floppy_Drive_A.ready   = true;
    this.loadConfiguration();
    this.initRamOptions();
    this.applyConfiguration();
  },

  /**
   * True only on the full console pages (body.pro-mode: the FR/EN/ES
   * emulator pages with the visible settings panel). Game and play pages
   * must not inherit nor persist the console options (sound/mute, RAM
   * extension, turbo, auto-run, forced peripherals, ...).
   * @returns {boolean}
   */
  isConsoleMode() {
    return typeof document !== "undefined" && !!document.body &&
      !!document.body.classList &&
      document.body.classList.contains("pro-mode");
  },

  /**
   * Keeps the two RAM expansion checkboxes mutually exclusive: the CPC has
   * either 512 KB or 4 MB, never both. Ticking one clears the other.
   * Does nothing on pages that only expose #ram-option.
   */
  initRamOptions() {
    const ram  = document.querySelector("#ram-option");
    const ram4 = document.querySelector("#ram4-option");
    if (!ram || !ram4) return;
    ram.addEventListener("change",  () => { if (ram.checked)  ram4.checked = false; });
    ram4.addEventListener("change", () => { if (ram4.checked) ram.checked  = false; });
  },

  // ---------------------------------------------------------------------------
  // Persistence (cookies)
  // ---------------------------------------------------------------------------

  /**
   * Serialises the current UI radio/checkbox state to cookies (365-day expiry).
   * Called when the user confirms the settings panel.
   */
  saveConfiguration() {
    if (!this.isConsoleMode()) return;
    const radio = (name) => document.querySelector(`input[type=radio][name=${name}]:checked`)?.value;
    const coche = (sel) => document.querySelector(sel)?.checked;
    setCookie("brand",    radio("brand"),    365);
    setCookie("firmware", radio("firmware"), 365);
    setCookie("monitor",  radio("monitor"),  365);
    setCookie("audio",    radio("audio"),    365);
    setCookie("crtc",     radio("crtc"),     365);
    // Drive, tape and second-drive options are deliberately NOT saved: they
    // describe the current machine's hardware and must reset with the page.
    // Auto-run is a console preference too: once disabled in the settings
    // panel it must stay disabled after a reload.
    const autorun = document.querySelector("#autorun-option");
    if (autorun) setCookie("autorun", autorun.checked, 365);
    // Only one expansion can be installed: "ram" is true for the 512 KB option
    // alone, "ram4" for the 4 MB one. Pages that predate the 4 MB control only
    // expose #ram-option and therefore always store the 512 KB choice.
    const ramKB = coche("#ram4-option") ? 4096 : (coche("#ram-option") ? 512 : 0);
    setCookie("ram",      ramKB === 512,  365);
    setCookie("ram4",     ramKB === 4096, 365);
    setCookie("sound",    Config_Manager.soundEnabled, 365);
    setCookie("joystick", Config_Manager.joystickEnabled, 365);
    setCookie("turbospeed", Config_Manager.turboSpeed === 0 ? "max" : String(Config_Manager.turboSpeed), 365);
    const turboSound = document.querySelector("#turbo-sound-option");
    if (turboSound) setCookie("turbosound", turboSound.checked, 365);
  },

  /**
   * Restores persisted preferences from cookies and ticks the corresponding
   * radio buttons / checkboxes in the settings panel.
   * Invalid or absent cookie values fall back to safe defaults.
   */
  loadConfiguration() {
    let val;
    // Console options (mute, RAM extension, turbo, auto-run, forced
    // peripherals, hardware radios) only apply on the console pages. Game and
    // play pages run with the defaults below and never read these cookies.
    const consoleMode = this.isConsoleMode();

    // Set the `checked` property (not the attribute): it is the real state
    // of the control, even if the user already toggled it.
    const cocher = (selecteur) => {
      const radio = document.querySelector(selecteur);
      if (radio) radio.checked = true;
    };

    val = consoleMode ? getCookie("brand") : null;
    if (!["awa", "schneider", "amstrad"].includes(val)) val = "amstrad";
    cocher(`input[type=radio][name=brand][value=${val}]`);

    val = consoleMode ? getCookie("firmware") : null;
    if (!["english", "french", "spanish"].includes(val)) {
      const detectedLayout = CPC_INPUT.detectLayoutFromNavigatorLanguage();
      val = ({ US: "english", FR: "french", ES: "spanish" })[detectedLayout];
    }
    // The resolved choice is the single source of truth for the firmware: ROM
    // loading (`AppMain.loadInitialRoms`) and AutoType both read it, so a panel
    // without a firmware radio cannot leave them out of sync.
    this.language = val;
    cocher(`input[type=radio][name=firmware][value=${val}]`);

    val = consoleMode ? getCookie("monitor") : null;
    if (!["colour", "green", "grayscale"].includes(val)) val = "colour";
    cocher(`input[type=radio][name=monitor][value=${val}]`);

    val = consoleMode ? getCookie("audio") : null;
    if (!["mono", "stereo"].includes(val)) val = "stereo";
    cocher(`input[type=radio][name=audio][value=${val}]`);

    val = consoleMode ? getCookie("crtc") : null;
    this.crtcSaved = ["type0", "type1", "type2", "type3"].includes(val);
    if (!this.crtcSaved) val = "type1";
    this.crtcType = val;
    cocher(`input[type=radio][name=crtc][value=${val}]`);

    const ram    = document.querySelector("#ram-option");
    const ram4   = document.querySelector("#ram4-option");
    // No cookie yet (first visit) keeps auto-run enabled on console pages;
    // game and play pages always force it on.
    const autorun = document.querySelector("#autorun-option");
    if (autorun) autorun.checked = consoleMode ? (getCookie("autorun") !== "false") : true;
    if (ram)    ram.checked    = consoleMode && getCookie("ram")    === "true";
    if (ram4)   ram4.checked   = consoleMode && getCookie("ram4")   === "true";
    if (ram4?.checked && ram) ram.checked = false;
    // Forced peripherals are console-only overrides.
    if (!consoleMode) {
      const tape   = document.querySelector("#tape-option");
      const floppy = document.querySelector("#floppy-option");
      const drive2 = document.querySelector("#drive2-option");
      if (tape)   tape.checked   = false;
      if (floppy) floppy.checked = false;
      if (drive2) drive2.checked = false;
    }
    this.joystickEnabled = consoleMode ? (getCookie("joystick") !== "false") : true;

    if (!consoleMode) {
      this.turboSpeed     = 100;
      this.turboKeepSound = false;
      this.soundEnabled   = true;
    } else {
      val = getCookie("turbospeed");
      if (!["50", "100", "200", "400", "max"].includes(val)) val = "100";
      this.turboSpeed = (val === "max") ? 0 : parseInt(val, 10);
      this.turboKeepSound = getCookie("turbosound") === "true";
    }
    const turboSound = document.querySelector("#turbo-sound-option");
    if (turboSound) turboSound.checked = this.turboKeepSound;
  },

  /**
   * Peripherals fitted to the active CPC model.
   *
   *   464 (0)      : cassette deck
   *   664 (1)      : 3-inch disk drive
   *   6128 (2)     : 3-inch disk drive
   *   6128+ (4)    : 3-inch disk drive and cartridge slot
   *   464+ (5)     : cassette deck and cartridge slot
   *   GX4000       : cartridge slot only (console profile)
   *
   * @returns {{ tape: boolean, floppy: boolean, cart: boolean }}
   */
  machinePeripherals() {
    const val = document.querySelector("#snapshot")?.value || "";
    if (val === "boot_gx4000") return { tape: false, floppy: false, cart: true };
    // Before the first boot the selector is empty: loadInitialRoms() falls
    // back to the CPC 6128, so use that profile instead of flashing the 464
    // panels for one frame.
    const model = (val === "" && Machine_Type === 0) ? 2 : Machine_Type;
    return {
      tape:   model === 0 || model === 5,
      floppy: model === 1 || model === 2 || model === 4,
      cart:   model >= 4,
    };
  },

  /**
   * Shows the drive, tape and cartridge panels that the active model actually
   * has, then applies the three presence overrides from the settings panel.
   *
   * The overrides are session-only (never written to cookies):
   *   #tape-option   — add a cassette deck to a model without one;
   *   #floppy-option — add the disk drive to a model without one;
   *   #drive2-option — add a second drive (B) when a drive is present.
   *
   * Used by applyConfiguration() and after every hard reset.
   * @returns {void}
   */
  applyPeripheralVisibility() {
    const machine = this.machinePeripherals();
    const hasTape   = machine.tape   || !!document.querySelector("#tape-option")?.checked;
    const hasFloppy = machine.floppy || !!document.querySelector("#floppy-option")?.checked;
    const hasDriveB = hasFloppy && !!document.querySelector("#drive2-option")?.checked;

    Tape_Recorder.ready  = hasTape;
    Floppy_Drive_B.ready = hasDriveB;

    const display = (selector, show) => {
      const element = document.querySelector(selector);
      if (element) element.style.display = show ? '' : 'none';
    };
    display("#fieldset-drivea", hasFloppy);
    display("#fieldset-driveb", hasDriveB);
    display("#fieldset-tape", hasTape);
    display("#fieldset-cart", machine.cart);

    if (!hasTape) document.querySelector("#tape-stop")?.click();
  },

  /**
   * Reads the current UI radio/checkbox state and configures all emulator
   * subsystems accordingly:
   *   - Brand ID (AWA / Schneider / Amstrad)
   *   - Firmware locale and ROM set
   *   - Monitor palette (colour / green phosphor / grayscale)
   *   - Audio mixing mode (mono / stereo)
   *   - CRTC type (0–3) via polymorphic dispatch
   *   - Drive, tape and cartridge presence for the active model
   *   - RAM expansion size (none / 512 KB / 4 MB)
   */
  applyConfiguration() {
    const radio = (name) => document.querySelector(`input[type=radio][name=${name}]:checked`)?.value;

    const brandMap = { awa: 4, schneider: 5, amstrad: 7 };
    const brand    = radio("brand");
    this.brandId   = brandMap[brand];
    if (this.brandId === undefined) alert("[Error] default case triggered in config_update()");

    // Fall back to the choice resolved by `loadConfiguration()` when the panel
    // has no firmware radio: the keyboard layout follows the same value.
    const firmware = radio("firmware") || this.language;
    if (["english", "french", "spanish"].includes(firmware)) {
      // Firmware active before the change.
      // Read before overwriting `this.language`, otherwise the comparison
      // would always be equal and the reload would never happen.
      const firmwareActif = this.language;
      this.language = firmware;
      CPC_INPUT.keyboard.setLayout(({ english: "US", french: "FR", spanish: "ES" })[firmware]);

      // Firmware change: write the cookie first, then reload the page so that
      // the JavaScript context is rebuilt from scratch.
      if (firmwareActif && firmwareActif !== firmware) {
        if (this.isConsoleMode()) setCookie("firmware", firmware, 365);

        // Drop the ROM images cached by path so the new machine does not
        // start again with the previous ones.
        if (typeof window !== "undefined" && window.files) window.files = {};

        location.reload();
        return;
      }

      ROM_Manager.loadROMs();
    } else {
      alert("[Error] default case triggered in config_update()");
    }

    const paletteMap = {
      colour:    Video_Hardware.paletteColor,
      green:     Video_Hardware.paletteGreen,
      grayscale: Video_Hardware.paletteGray,
    };
    const monitor = radio("monitor");
    this.monitorPalette = paletteMap[monitor];
    if (!this.monitorPalette) alert("[Error] default case triggered in config_update()");
    this.updatePalette();

    const audioMap = { mono: Audio_Output.Mono, stereo: Audio_Output.Stereo };
    const audio    = radio("audio");
    this.audioOutputFunction = audioMap[audio];
    if (!this.audioOutputFunction) alert("[Error] default case triggered in config_update()");
    // `executeTicks()` mixes inline at 125 kHz and reads this boolean instead
    // of calling `audioOutputFunction` on every PSG tick.
    Audio_Output.stereo = (audio === "stereo");

    const crtcMap = {
      type0: CRTC_Type0, type1: CRTC_Type1,
      type2: CRTC_Type2, type3: CRTC_Type3,
    };
    const crtcType = radio("crtc") || this.crtcType;
    if (crtcMap[crtcType]) {
      this.crtcType = crtcType;
      CRTC_Manager.P(crtcMap[crtcType]);
    } else {
      alert("[Error] default case triggered in config_update()");
    }

    this.applyPeripheralVisibility();

    const turboSound = document.querySelector("#turbo-sound-option");
    if (turboSound) this.turboKeepSound = turboSound.checked;

    // A single choice, expressed by two exclusive checkboxes.
    const ram512 = document.querySelector("#ram-option");
    const ram4   = document.querySelector("#ram4-option");
    this.ramSizeKB    = ram4?.checked ? 4096 : (ram512?.checked ? 512 : 0);
    this.ramExpansion = this.ramSizeKB > 0;
    if (ram512) ram512.checked = this.ramSizeKB === 512;
    if (ram4)   ram4.checked   = this.ramSizeKB === 4096;
    Memory_Manager.ramSizeKB    = this.ramSizeKB;
    Memory_Manager.ramExpansion = this.ramExpansion;
    ROM_Manager.ramExpansion    = this.ramExpansion;
    this.updateMemoryConfig();
  },

  // ---------------------------------------------------------------------------
  // Palette & memory helpers
  // ---------------------------------------------------------------------------

  /**
   * Rebuilds the 32-entry hardware palette by mapping each logical colour index
   * through the active monitor filter (colour / green phosphor / grayscale).
   * Must be called whenever the monitor type or Gate Array palette changes.
   */
  updatePalette() {
    for (let i = 0; i < 32; i++) {
      Video_Hardware.hwPalette[i] =
        Config_Manager.monitorPalette[Palette_Colors.hwColorIndex[i]];
    }
  },

  /**
   * Resets the memory bank map to a state consistent with the current RAM
   * expansion setting, preventing out-of-range bank selects on standard CPC
   * models after the expansion is toggled off.
   */
  updateMemoryConfig() {
    if (!Memory_Manager.memoryBanks) {
      Memory_Manager.memoryBanks = new Int32Array(4);
    }

    if (!this.ramExpansion) {
      if (Machine_Type === 2 || Machine_Type === 4) {
        for (let i = 0; i <= 3; i++) {
          Memory_Manager.memoryBanks[i] &= 0x1FFFF;
        }
      } else {
        Memory_Manager.memoryBanks[0] = 0;
        Memory_Manager.memoryBanks[1] = 16384;
        Memory_Manager.memoryBanks[2] = 32768;
        Memory_Manager.memoryBanks[3] = 49152;
      }
    }
  },

  // ---------------------------------------------------------------------------
  // Volume
  // ---------------------------------------------------------------------------

  /**
   * Applies a volume level using a perceptual logarithmic curve (power of 2).
   * Raw slider position 0–100 maps to a gain of [0.0–1.0] where the midpoint
   * (50) gives 0.25 — roughly matching the ear's equal-loudness contour.
   * @param {number} rawValue - Slider position in the range [0, 100].
   */
  setVolume(rawValue) {
    let v = parseFloat(rawValue);
    if (isNaN(v)) v = 75;
    v = Math.max(0, Math.min(100, v));
    this.volume = Math.pow(v / 100, 2);
    if (typeof Audio_Output !== "undefined") Audio_Output.k = this.volume;
    const slider = document.getElementById("sound-volume");
    if (slider) slider.value = v;
  },

  /**
   * Attaches native HTML5 `input` and `change` listeners to the volume slider
   * element (#sound-volume). Safe to call before Audio_Output is initialised.
   */
  initVolumeSlider() {
    const slider = document.getElementById("sound-volume");
    if (!slider) return;
    slider.value = 75;
    const onSliderChange = () => {
      let v = parseFloat(slider.value);
      if (isNaN(v)) { v = 75; slider.value = 75; }
      Config_Manager.volume = Math.pow(v / 100, 2);
      if (typeof Audio_Output !== "undefined") Audio_Output.k = Config_Manager.volume;
    };
    slider.addEventListener("input",  onSliderChange);
    slider.addEventListener("change", onSliderChange);
  },

  // ---------------------------------------------------------------------------
  // FPS display
  // ---------------------------------------------------------------------------

  /**
   * Refreshes the FPS counter in the status bar.
   * Scheduled by `setInterval` at 1-second intervals (fpsUpdateTimer).
   * In turbo mode the display shows the selected speed label and the measured
   * virtual FPS.
   */
  updateFps() {
    const elapsed = getElapsedTime();
    const fps     = Math.round(1000 * Video_Hardware.frameCounter / elapsed);
    window.statusElement.innerHTML = Config_Manager.turboSpeed !== 100
      ? `⚡ TURBO ${Config_Manager.turboSpeedLabel()} @ ${fps} fps`
      : `Running @ ${fps} fps`;
    Video_Hardware.frameCounter = 0;
    startTimer();
  },

  /**
   * Human-readable label for the selected turbo speed.
   * @returns {string} `"50%"`, `"100%"`, `"200%"`, `"400%"` or `"Max"`.
   */
  turboSpeedLabel() {
    return this.turboSpeed === 0 ? "Max" : this.turboSpeed + "%";
  },
};
