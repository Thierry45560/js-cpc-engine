/**
 * @file UI_DOM.js
 * @module UI_Manager
 *
 * Single point of contact between the JS-CPC emulator and the DOM.
 *
 * All DOM interactions live here — no other emulator module touches the DOM
 * directly, keeping core modules (AY38910, Memory, Display, …) purely logical
 * and reusable outside the browser.
 *
 * jQuery -> native DOM migration (2026-10): this file no longer depends on
 * jQuery. Conventions:
 *   - `document.querySelector` / `querySelectorAll` for selectors;
 *   - `?` (optional chaining) where jQuery was null-tolerant
 *     (`$('#absent').text(x)` did nothing, no SelectorError);
 *   - `addEventListener` for events, removing the previous listener when the
 *     code rebinds the same element;
 *   - `classList` for classes, `textContent` for text;
 *   - Web Animations API (`element.animate`) for appearances.
 *
 * Responsibilities:
 *   - Per-subsystem UI updates (PSG, ROM, memory, debugger, …)
 *   - Canvas resize
 *   - Event binding for buttons, radios, and checkboxes
 *   - Settings panel management
 *   - Compatibility error display
 *   - FPS measurement and display
 *
 * Convention: all functions are either prefixed `UI_` or are methods of
 * the `UI_Manager` singleton object.
 */

"use strict";

// ---------------------------------------------------------------------------
// DOM helpers — native equivalents of the few jQuery uses with no direct match
// ---------------------------------------------------------------------------

/**
 * Shows or hides a collection of elements with an opacity transition.
 * Replaces `$(sel).fadeIn(ms)` / `$(sel).fadeOut(ms)`.
 *
 * The animation currently running is cancelled first (jQuery behaviour), and
 * an element already in the requested state is left untouched.
 *
 * The state is read from the COMPUTED style, not from the inline style: the
 * stylesheet hides the modals (`.modal { display: none }`) without any inline
 * value, so `noeud.style.display` would always read as an empty string.
 *
 */
const DISPLAY_PAR_TAG = new Map([
    ['SPAN', 'inline'], ['A', 'inline'], ['B', 'inline'], ['I', 'inline'],
    ['EM', 'inline'], ['STRONG', 'inline'], ['LABEL', 'inline'],
    ['BUTTON', 'inline-block'], ['IMG', 'inline-block'], ['INPUT', 'inline-block'],
]);

/**
 * Display value to set to make an element visible, per tag type.
 *
 * Useful when the `display: none` comes from the STYLESHEET: clearing the
 * inline style does not override it, so an explicit value is required.
 * `'block'` fits every container, which is the case here (modals and the
 * printer output).
 *
 * @param {HTMLElement} noeud Element to make visible.
 * @returns {string} `display` value to write as an inline style.
 */
function displayInitial(noeud) {
    return DISPLAY_PAR_TAG.get(noeud.tagName) || 'block';
}

/**
 * @param {string} selecteur CSS selector (may match several elements).
 * @param {boolean} afficher `true` to appear, `false` to disappear.
 * @param {number} ms Duration of the transition, in milliseconds.
 * @returns {void}
 */
function animer(selecteur, afficher, ms) {
    document.querySelectorAll(selecteur).forEach((noeud) => {
        for (const precedente of noeud.getAnimations()) precedente.cancel();

        // The computed style, not `style.display`: it is the only source that
        // sees a `display: none` coming from the stylesheet.
        const dejaVisible = getComputedStyle(noeud).display !== 'none';
        if (afficher === dejaVisible) return;   // already in the requested state

        // To appear, the element must be rendered *before* animating, otherwise
        // the transition starts from a non-displayed element (hence no size).
        // Clearing the inline style is not enough against a CSS hide, so the
        // display matching the element type is set instead.
        if (afficher) noeud.style.display = displayInitial(noeud);
        const cible = afficher
            ? [{ opacity: 0 }, { opacity: 1 }]
            : [{ opacity: 1 }, { opacity: 0 }];
        const anim = noeud.animate(cible, { duration: ms, fill: 'forwards' });
        if (!afficher) anim.onfinish = () => { noeud.style.display = 'none'; };
    });
}

/**
 * Listener registry for this module: it allows listeners to be **removed**,
 * which `$().off()` did and `addEventListener` cannot (the function reference
 * must be kept). Pages that want to neutralise a generic button call
 * `UI_Manager.detach(selecteur)`.
 *
 * @type {WeakMap<EventTarget, Map<string, Function>>}
 */
const _ecouteursUI = new WeakMap();

/**
 * Binds a listener with replacement: any previous listener of the same type
 * on the same target is removed first (equivalent of
 * `$(sel).off(ev).on(ev, fn)`).
 *
 * @param {EventTarget} cible Element, `document` or `window`.
 * @param {string} type Event name, without the `on` prefix.
 * @param {Function} fn The listener to (re)bind.
 * @returns {void}
 */
function brancher(cible, type, fn) {
    if (!cible) return;
    let table = _ecouteursUI.get(cible);
    if (!table) { table = new Map(); _ecouteursUI.set(cible, table); }
    const ancien = table.get(type);
    if (ancien) cible.removeEventListener(type, ancien);
    table.set(type, fn);
    cible.addEventListener(type, fn);
}

/**
 * Removes every listener installed by `brancher()` on a target.
 *
 * @param {EventTarget} cible Element, `document` or `window`.
 * @returns {void}
 */
function detacher(cible) {
    const table = _ecouteursUI.get(cible);
    if (!table) return;
    for (const [type, fn] of table) cible.removeEventListener(type, fn);
    table.clear();
}

/**
 * Toggles the icon class of a button (an `<i>` child, Font Awesome style).
 *
 * @param {Element|null} bouton Button to update.
 * @param {string} ancien Class to remove.
 * @param {string} nouveau Class to add.
 * @returns {void}
 */
function basculerIcone(bouton, ancien, nouveau) {
    const icone = bouton?.querySelector('i');
    if (!icone) return;
    icone.classList.remove(ancien);
    icone.classList.add(nouveau);
}

// ---------------------------------------------------------------------------
// Shared DOM references — populated once in UI_Manager.init()
// ---------------------------------------------------------------------------
const UI_Manager = {

    /** @type {HTMLElement|null} Status bar element. */
    statusEl         : null,
    /** @type {HTMLElement|null} Drive A activity LED element. */
    driveLedA        : null,
    /** @type {HTMLElement|null} Drive B activity LED element. */
    driveLedB        : null,
    /** @type {HTMLElement|null} Tape counter display element. */
    tapeCounterEl    : null,
    /** @type {HTMLElement|null} Main emulator canvas element. */
    canvasEl         : null,

    // ---------------------------------------------------------------------------
    // Initialisation
    // ---------------------------------------------------------------------------

    /**
     * Queries and wires all required DOM elements.
     * Must be called once the DOM is ready, before `AppMain.reset()`.
     *
     * Also injects LED and counter references into the peripheral modules
     * so they can update the UI without touching the DOM themselves.
     *
     * @returns {void}
     */
    init() {
        this.statusEl      = document.getElementById("status");
        this.driveLedA     = document.getElementById("drivea-led");
        this.driveLedB     = document.getElementById("driveb-led");
        this.tapeCounterEl = document.getElementById("tape-counter");
        this.canvasEl      = document.getElementById("screen");

        Floppy_Drive_A.ledElement    = this.driveLedA;
        Floppy_Drive_B.ledElement    = this.driveLedB;
        Tape_Recorder.counterElement = this.tapeCounterEl;
        this.bindScreenWindowButton();
        this.bindReplayTools();
    },

    // ---------------------------------------------------------------------------
    // UI update — PSG
    // ---------------------------------------------------------------------------

    /**
     * Refreshes all 16 PSG register display cells and highlights the
     * currently selected register index.
     *
     * @returns {void}
     */
    updatePSG() {
        const psg = PSG_Sound_AY38910;
        for (let i = 0; i <= 15; i++) {
            const cellule = document.querySelector(`#psg_r${i}`);
            if (!cellule) continue;
            cellule.textContent = toHex8(psg.Regs_Main[i]);
            cellule.classList.remove("dasm-selected");
        }
        if (psg.Sel_Reg_Index <= 15) {
            document.querySelector(`#psg_r${psg.Sel_Reg_Index}`)?.classList.add("dasm-selected");
        }
    },

    // ---------------------------------------------------------------------------
    // UI update — Memory / ROM
    // ---------------------------------------------------------------------------

    /**
     * Refreshes the four memory bank mapping select elements.
     *
     * @returns {void}
     */
    updateMemoryMapping() {
        for (let i = 0; i <= 3; i++) {
            const select = document.querySelector(`#pal_mapping_${i}`);
            if (!select) continue;
            select.value =
                `Page ${Memory_Manager.Bank[i] >>> 16} / Bank ${(Memory_Manager.Bank[i] >>> 14) & 3}`;
        }
    },

    /**
     * Synchronises the lower/upper ROM enable checkboxes and the upper ROM
     * bank number display with the current ROM_Manager state.
     *
     * @returns {void}
     */
    updateRomStatus() {
        const rom = ROM_Manager;
        // `.checked` (property) rather than the attribute: it is the real
        // state of a checkbox and stays correct after an interaction.
        const lr = document.querySelector("#gatearray_lr");
        const ur = document.querySelector("#gatearray_ur");
        if (lr) lr.checked = rom.lowerRomEnabled;
        if (ur) ur.checked = rom.upperRomEnabled;
        const banque = document.querySelector("#gatearray_ur_bank");
        if (banque) banque.textContent = toHex8(rom.selectedUpperRom);
    },

    // ---------------------------------------------------------------------------
    // Canvas and resize
    // ---------------------------------------------------------------------------

    /**
     * Resizes the canvas placeholder to fill the available window area
     * while preserving the CPC aspect ratio.
     *
     * @returns {void}
     */
    resizeCanvas() {
        const size = this.calculateCanvasSize();
        const cadre = document.querySelector("#screen-placeholder");
        if (!cadre) return;
        cadre.style.width  = size.width + 'px';
        cadre.style.height = size.height + 'px';
    },

    /**
     * Computes the largest canvas dimensions that fit inside the current
     * window while maintaining the CPC aspect ratio (≈ 1.36).
     *
     * Enforces a minimum size of 739.84 × 544 px.
     *
     * @returns {{ width: number, height: number }} Pixel dimensions to apply.
     */
    calculateCanvasSize() {
        const aw = window.innerWidth  - 22;
        const ah = window.innerHeight - 127;
        const RATIO = 1.36;
        const MIN_W = 739.84, MIN_H = 544;

        if (aw < MIN_W || ah < MIN_H) return { width: MIN_W, height: MIN_H };
        if (aw / ah < RATIO)          return { width: aw,     height: aw / RATIO };
        return                               { width: ah * RATIO, height: ah };
    },

    // ---------------------------------------------------------------------------
    // Compatibility error display
    // ---------------------------------------------------------------------------

    /**
     * Appends a single error message to the error log element.
     *
     * @param {string} message - Human-readable error description.
     * @returns {void}
     */
    showCompatError(message) {
        document.querySelector("#error-log")?.insertAdjacentHTML("beforeend", `<p>${message}</p>`);
    },

    /**
     * Prepends a header to the error log and makes it visible.
     *
     * @param {string[]} errors - Array of compatibility error messages.
     * @returns {void}
     */
    showCompatErrors(errors) {
        const journal = document.querySelector("#error-log");
        if (!journal) return;
        journal.insertAdjacentHTML(
            "afterbegin",
            "<div>JS-CPC won't work on this browser:</div><ul>"
        );
        journal.insertAdjacentHTML("beforeend", "</ul>");
        journal.style.display = '';
    },

    // ---------------------------------------------------------------------------
    // FPS display
    // ---------------------------------------------------------------------------

    /**
     * Legacy status-bar FPS helper, unused by the current pages (the live
     * counter is Config_Manager.updateFps / Emulator_Core.updateFps).
     *
     * @param {number}  fps       - Measured frame rate.
     * @param {boolean} turboMode - Whether the emulator is running in turbo mode.
     * @returns {void}
     */
    updateFps(fps, turboMode) {
        if (!this.statusEl) return;
        this.statusEl.innerHTML = turboMode
            ? `⚡ TURBO @ ${fps} fps`
            : `Running @ ${fps} fps`;
    },

    /**
     * Sets arbitrary text in the status bar.
     *
     * @param {string} text - Content to display (HTML allowed).
     * @returns {void}
     */
    setStatus(text) {
        if (this.statusEl) this.statusEl.innerHTML = text;
    },

    // ---------------------------------------------------------------------------
    // Main button bindings
    // ---------------------------------------------------------------------------

    /**
     * Attaches click handlers to the main emulator control buttons:
     * Run/Pause, Reset, Step, Step-Over, and Joystick toggle.
     *
     * @returns {void}
     */
    bindMainButtons() {
        const clicSiActif = (selecteur, action) => {
            const bouton = document.querySelector(selecteur);
            if (!bouton) return;
            brancher(bouton, 'click', function () {
                if (this.classList.contains("button")) action();
            });
        };
        brancher(document.querySelector('#button-run'), 'click', function () {
            if (this.classList.contains('button')) {
                if (Emulator_Core.isPaused) {
                    Emulator_Core.resumeEmulator();
                } else {
                    Emulator_Core.pauseEmulator();
                }
            }
        });
        clicSiActif("#button-reset",   () => Emulator_Core.hardReset());
        clicSiActif("#button-step",    () => { CPU_Z80.exec(); launch_debugger(); });
        clicSiActif("#button-stepover",() => Emulator_Core.stepOver());

        const joy = document.querySelector("#checkbox-joystick");
        if (joy) {
            const consoleMode = (typeof Config_Manager !== 'undefined' &&
                typeof Config_Manager.isConsoleMode === 'function')
                ? Config_Manager.isConsoleMode() : true;
            const joystickOn = (consoleMode && typeof getCookie === "function")
                ? (getCookie("joystick") !== "false") : true;
            if (typeof Config_Manager !== 'undefined') Config_Manager.joystickEnabled = joystickOn;
            joy.classList.toggle("active", joystickOn);
            joy.setAttribute("aria-pressed", joystickOn ? "true" : "false");
            if (typeof jscpcT === 'function') {
                joy.setAttribute("title", jscpcT(joystickOn ? "Joystick clavier (actif)" : "Joystick clavier (désactivé)"));
            }
            brancher(joy, 'click', function () {
                Config_Manager.joystickEnabled = !Config_Manager.joystickEnabled;
                this.classList.toggle("active");
                this.setAttribute("aria-pressed", Config_Manager.joystickEnabled ? "true" : "false");
                if (typeof jscpcT === 'function') {
                    this.setAttribute("title", jscpcT(Config_Manager.joystickEnabled ? "Joystick clavier (actif)" : "Joystick clavier (désactivé)"));
                }
                if (consoleMode && typeof setCookie === 'function') {
                    setCookie("joystick", Config_Manager.joystickEnabled, 365);
                }
            });
        }
    },

    // ---------------------------------------------------------------------------
    // Event detachment (used by pages that replace generic bindings)
    // ---------------------------------------------------------------------------

    /**
     * Removes every listener this module attached to the matching element.
     * Replaces the `$('#id').off('click')` idiom used by the game page.
     *
     * @param {string} selecteur CSS selector of the target element.
     * @returns {void}
     */
    detach(selecteur) {
        const noeud = document.querySelector(selecteur);
        if (noeud) detacher(noeud);
    },

    // ---------------------------------------------------------------------------
    // Settings panel
    // ---------------------------------------------------------------------------

    /**
     * Attaches open/close handlers to the settings panel overlay.
     * Opening pauses the emulator; closing saves and applies the configuration
     * before resuming.
     *
     * @returns {void}
     */
    bindSettingsPanel() {
        // Settings are console-only: game and play pages embed a hidden copy
        // of the panel in ghost-ui and must not expose or apply it.
        if (typeof Config_Manager !== 'undefined' &&
            typeof Config_Manager.isConsoleMode === 'function' &&
            !Config_Manager.isConsoleMode()) return;
        const ouvrir = document.querySelector("#checkbox-settings");
        const fermer = document.querySelector("#settings-close");
        const voile  = document.querySelector("#option-panel-overlay");
        if (ouvrir) {
            brancher(ouvrir, 'click', () => {
                Emulator_Core.pauseEmulator();
                animer("#option-panel-overlay, #option-panel", true, 200);
            });
        }
        if (fermer) {
            brancher(fermer, 'click', () => {
                Config_Manager.saveConfiguration();
                Config_Manager.applyConfiguration();
                animer("#option-panel-overlay, #option-panel", false, 200);
                Emulator_Core.resumeEmulator();
            });
        }
        if (voile) {
            brancher(voile, 'click', () => {
                animer("#option-panel-overlay, #option-panel", false, 200);
                Emulator_Core.resumeEmulator();
            });
        }
    },

    // ---------------------------------------------------------------------------
    // Sound button
    // ---------------------------------------------------------------------------

    /**
     * Sets the initial icon state and attaches a click handler that toggles
     * audio output on/off. On console pages the initial state is read from the
     * `sound` cookie; game and play pages always start with sound on.
     *
     * When sound is enabled, the first user gesture also arms
     * `bindAudioResume()`: the audio context cannot be created at load time
     * (autoplay policy), so without it the page stays silent until the user
     * manually toggles sound off and on again.
     *
     * @returns {void}
     */
    bindSoundButton() {
        const consoleMode = (typeof Config_Manager !== 'undefined' &&
            typeof Config_Manager.isConsoleMode === 'function')
            ? Config_Manager.isConsoleMode() : true;
        if (consoleMode) {
            const _soundCookie = getCookie("sound");
            Config_Manager.soundEnabled = (_soundCookie !== "false");
        } else {
            // Game / play pages always start with sound on; the console's
            // muted preference does not carry over.
            Config_Manager.soundEnabled = true;
        }

        if (Config_Manager.soundEnabled) {
            document.querySelector("#checkbox-sound")?.classList.add("active");
            basculerIcone(document.querySelector("#checkbox-sound"), "fa-volume-mute", "fa-volume-up");

            // Sound is on by default, so the audio context must be created on
            // the FIRST user gesture: an `AudioContext` opened outside a
            // gesture stays "suspended" and `Audio_Output.executeTicks()`
            // produces nothing until `init()` has completed.
            UI_Manager.bindAudioResume("pointerdown touchstart keydown");
        } else {
            document.querySelector("#checkbox-sound")?.classList.remove("active");
            basculerIcone(document.querySelector("#checkbox-sound"), "fa-volume-up", "fa-volume-mute");
        }

        brancher(document.querySelector("#checkbox-sound"), 'click', async function () {
            if (Config_Manager.soundEnabled) {
                Config_Manager.soundEnabled = false;
                if (consoleMode) setCookie("sound", false, 365);
                this.classList.remove("active");
                basculerIcone(this, "fa-volume-up", "fa-volume-mute");
            } else {
                await Audio_Output.Resume();
                Config_Manager.soundEnabled = true;
                if (consoleMode) setCookie("sound", true, 365);
                this.classList.add("active");
                basculerIcone(this, "fa-volume-mute", "fa-volume-up");
            }
        });
    },

    // ---------------------------------------------------------------------------
    // Snapshot / machine selector
    // ---------------------------------------------------------------------------

    /**
     * Binds the machine/snapshot selector dropdown.
     * On change, resolves the ROM file paths for the selected machine, loads
     * any missing ROMs via XHR, and triggers a hard reset.
     *
     * @returns {void}
     */
    bindSnapshotSelector() {
        const selecteur = document.querySelector("#snapshot");
        // A machine requested through ?cpctype= (embed/play pages) must survive
        // this reset: AppMain.loadInitialRoms() reads the selector afterwards.
        const wanted  = window._cpcTypeMachine;
        const hasWanted = !!(selecteur && wanted && Array.prototype.some.call(
            selecteur.options, (option) => option.value === wanted));
        if (selecteur) selecteur.value = hasWanted ? wanted : "none";
        const debug = document.querySelector("#checkbox-debugger");
        if (debug) debug.checked = false;

        brancher(selecteur, 'change', function () {
            this.blur();
            const val = this.value;
            if (!val || val === "none") return;

            const ROM_PATH = "ROM/";
            const lang = (typeof Config_Manager !== "undefined" && Config_Manager.language)
                ? Config_Manager.language
                : "english";

            const getFilesForMachine = (machineVal) => {
                const p = `${ROM_PATH}${lang}/`;
                if (machineVal === "boot_6128plus") {
                    return [typeof getSystemCartPath === "function"
                        ? getSystemCartPath(lang) : `${ROM_PATH}english/CPC_PLUS.CPR`];
                }
                switch (machineVal) {
                    case "boot_gx4000":   return [`${ROM_PATH}6128P.ROM`];
                    case "boot_cpc464":
                    case "boot_464plus":  return [`${p}464.ROM`,  `${p}BASIC1-0.ROM`];
                    case "boot_cpc664":   return [`${p}664.ROM`,  `${p}BASIC664.ROM`, `${ROM_PATH}AMSDOS_0.5.ROM`];
                    case "boot_cpc6128":  return [`${p}6128.ROM`, `${p}BASIC1-1.ROM`, `${ROM_PATH}AMSDOS_0.5.ROM`];
                    default:              return [];
                }
            };

            const filesToLoad = getFilesForMachine(val);

            if (filesToLoad.every((p) => window.files?.[p])) {
                Emulator_Core.hardReset();
                return;
            }

            window.files = window.files || {};
            let loadedCount = 0;

            filesToLoad.forEach((path) => {
                const req = new XMLHttpRequest();
                req.open("GET", path, true);
                req.responseType = "arraybuffer";
                req.onload = () => {
                    if (req.status === 200 || req.status === 0) {
                        window.files[path] = new Uint8Array(req.response);
                    }
                    if (++loadedCount >= filesToLoad.length) {
                        Emulator_Core.hardReset();
                    }
                };
                req.send();
            });
        });
    },

    // ---------------------------------------------------------------------------
    // Miscellaneous helpers
    // ---------------------------------------------------------------------------

    /**
     * Prevents form controls (buttons, radios, checkboxes) from retaining
     * visible focus after interaction, keeping keyboard input clean for the
     * emulator.
     *
     * @returns {void}
     */
    blurFormControls() {
        // The original jQuery selector `":button, :radio, :submit, :checkbox"`
        // covered `<button>` **and** `<input type=button|submit|reset>`, plus
        // the three checkbox types. The types are therefore listed explicitly
        // rather than using "button, input", which would also catch text
        // input fields.
        const types = ["button", "reset", "submit", "radio", "checkbox"];
        document.querySelectorAll(
            "button, " + types.map((t) => `input[type=${t}]`).join(", ")
        ).forEach((noeud) => brancher(noeud, 'focus', function () { this.blur(); }));
    },

    /**
     * Shows or hides peripheral panels (drive B, tape) based on the current
     * option checkboxes.
     *
     * @returns {void}
     */
    updateDrivePanels() {
        if (typeof Config_Manager !== "undefined" &&
            typeof Config_Manager.applyPeripheralVisibility === "function") {
            Config_Manager.applyPeripheralVisibility();
        }
    },

    /**
     * Toggles the cartridge panel visibility based on the active machine type.
     *
     * @param {boolean} show - `true` to reveal the panel, `false` to hide it.
     * @returns {void}
     */
    toggleCartPanel(show) {
        const cart = document.querySelector("#fieldset-cart");
        if (cart) cart.style.display = show ? '' : 'none';
    },

    /**
     * Makes the emulator canvas visible and hides the splash logo.
     *
     * @returns {void}
     */
    showEmulatorScreen() {
        const ecran = document.querySelector("#screen");
        if (ecran) ecran.style.display = '';
        document.querySelectorAll("#logo, #browser-nfo")
            .forEach((noeud) => { noeud.style.display = 'none'; });
    },

    /**
     * Updates Run/Pause, Step, and Step-Over button states to reflect
     * whether the emulator is currently running or paused.
     *
     * @param {boolean} running - `true` if the emulator is actively running.
     * @returns {void}
     */
    setRunningState(running) {
        // `setRunningState` is called on every transition: `#button-run` is
        // rebound each time, so the previous listener is removed first
        // (equivalent of jQuery's `.off('click')`).
        const run = document.querySelector("#button-run");
        const etapes = document.querySelectorAll("#button-step, #button-stepover");
        const autres = document.querySelectorAll("#button-run, #button-reset");

        if (running) {
            etapes.forEach((n) => {
                n.classList.remove("button");
                n.classList.add("disabled-button");
            });
            if (run) {
                run.innerHTML = '<span class="guifx2">2 </span>Pause';
                brancher(run, 'click', function () {
                    if (this.classList.contains("button")) Emulator_Core.pauseEmulator();
                });
            }
            autres.forEach((n) => {
                n.classList.remove("disabled-button");
                n.classList.add("button");
            });
        } else {
            if (run) {
                run.innerHTML = '<span class="guifx2">d </span> Resume';
                brancher(run, 'click', function () {
                    if (this.classList.contains("button")) Emulator_Core.resumeEmulator();
                });
            }
            document.querySelectorAll("#button-run, #button-reset, #button-step, #button-stepover")
                .forEach((n) => {
                    n.classList.remove("disabled-button");
                    n.classList.add("button");
                });
        }
    },

    // ---------------------------------------------------------------------------
    // Cookie-based configuration persistence
    // ---------------------------------------------------------------------------

    /**
     * Reads the current UI control values and persists them as cookies
     * (1-year expiry).
     *
     * @returns {void}
     */
    saveConfigToCookies() {
        const radio = (name) => document.querySelector(`input[type=radio][name=${name}]:checked`)?.value;
        const coche = (sel) => document.querySelector(sel)?.checked;
        setCookie("brand",    radio("brand"),    365);
        setCookie("firmware", radio("firmware"), 365);
        setCookie("monitor",  radio("monitor"),  365);
        setCookie("audio",    radio("audio"),    365);
        setCookie("crtc",     radio("crtc"),     365);
        // Drive and tape presence are session-only: never persisted.
        // The two expansions are exclusive: "ram" means the 512 KB option only.
        const ramKB = coche("#ram4-option") ? 4096 : (coche("#ram-option") ? 512 : 0);
        setCookie("ram",      ramKB === 512,  365);
        setCookie("ram4",     ramKB === 4096, 365);
        setCookie("sound",    Config_Manager.soundEnabled, 365);
    },

    /**
     * Restores the emulator configuration from cookies and updates the
     * corresponding radio buttons and checkboxes.
     *
     * Falls back to sane defaults when a cookie value is missing or invalid.
     *
     * @returns {void}
     */
    loadConfigFromCookies() {
        let val;

        // `.checked` (property): the `checked` attribute would not be enough,
        // since the user may have changed the checkbox meanwhile.
        const cocher = (selecteur) => {
            const radio = document.querySelector(selecteur);
            if (radio) radio.checked = true;
        };

        val = getCookie("brand");
        if (!["awa", "schneider", "amstrad"].includes(val)) val = "amstrad";
        cocher(`input[type=radio][name=brand][value=${val}]`);

        val = getCookie("firmware");
        if (!["english", "french", "spanish"].includes(val)) val = "spanish";
        cocher(`input[type=radio][name=firmware][value=${val}]`);

        val = getCookie("monitor");
        if (!["colour", "green", "grayscale"].includes(val)) val = "colour";
        cocher(`input[type=radio][name=monitor][value=${val}]`);

        val = getCookie("audio");
        if (!["mono", "stereo"].includes(val)) val = "stereo";
        cocher(`input[type=radio][name=audio][value=${val}]`);

        val = getCookie("crtc");
        if (!["type0", "type1", "type2", "type3"].includes(val)) val = "type1";
        cocher(`input[type=radio][name=crtc][value=${val}]`);

        const ram    = document.querySelector("#ram-option");
        const ram4   = document.querySelector("#ram4-option");
        if (ram)    ram.checked    = getCookie("ram")    === "true";
        if (ram4)   ram4.checked   = getCookie("ram4")   === "true";
        if (ram4?.checked && ram) ram.checked = false;
    },

    /**
     * Reads the current state of all configuration controls and returns it
     * as a plain object.
     *
     * @returns {{ brand: string, firmware: string, monitor: string,
     *             audio: string, crtcType: string, floppy: boolean,
     *             tape: boolean, drive2: boolean, ram: boolean, ram4: boolean }}
     *          Current UI configuration.
     */
    readConfigFromUI() {
        const radio = (name) => document.querySelector(`input[type=radio][name=${name}]:checked`)?.value;
        const coche = (sel) => document.querySelector(sel)?.checked;
        return {
            brand    : radio("brand"),
            firmware : radio("firmware"),
            monitor  : radio("monitor"),
            audio    : radio("audio"),
            crtcType : radio("crtc"),
            floppy   : coche("#floppy-option"),
            tape     : coche("#tape-option"),
            drive2   : coche("#drive2-option"),
            ram      : coche("#ram-option"),
            ram4     : coche("#ram4-option"),
        };
    },

    /**
     * Shows or hides the drive B and tape panels according to the provided
     * configuration, and updates the corresponding peripheral ready flags.
     *
     * Visibility now depends on the model's built-in hardware as well as the
     * `floppy` / `tape` / `drive2` overrides, so the shared Config_Manager
     * helper is the single source of truth.
     *
     * @returns {void}
     */
    applyDriveVisibility() {
        if (typeof Config_Manager !== "undefined" &&
            typeof Config_Manager.applyPeripheralVisibility === "function") {
            Config_Manager.applyPeripheralVisibility();
        }
    },

    /**
     * Forces the CRTC type radio button selection to match the active machine type.
     * CPC 664 (type 2) → CRTC type 1; CPC Plus / GX4000 (type ≥ 4) → CRTC type 3.
     *
     * @param {number} machineType - Numeric machine type identifier.
     * @returns {void}
     */
    forceCrtcRadio(machineType) {
        const valeur = machineType === 2 ? 'type1' : (machineType >= 4 ? 'type3' : null);
        if (!valeur) return;
        const radio = document.querySelector(`input[type=radio][name=crtc][value=${valeur}]`);
        if (radio) radio.checked = true;
    },

    // ---------------------------------------------------------------------------
    // Floppy drive bindings
    // ---------------------------------------------------------------------------

    /**
     * Wires all DOM events for floppy drives A and B:
     * file input change, eject button, and new blank disk button.
     *
     * @returns {void}
     */
    bindFloppyDrives() {
        window.files = window.files || {};

        brancher(document.querySelector('#drivea-input'), 'change', function (e) {
            handleDiskUpload(e.target.files[0], Floppy_Drive_A, 'drivea-filename', 'drivea-eject', 'drivea-programs');
        });

        brancher(document.querySelector('#drivea-eject'), 'click', function () {
            if (Floppy_Drive_A.isDirty) {
                if (confirm((window.jscpcT || (s => s))("La disquette a été modifiée. Voulez-vous la sauvegarder avant l'éjection ?"))) {
                    downloadDisk(Floppy_Drive_A);
                }
            }
            Floppy_Drive_A.diskImage = null;
            Floppy_Drive_A.isDirty   = false;
            const nom = document.querySelector('#drivea-filename');
            if (nom) nom.textContent = (window.jscpcT || (s => s))('Vide');
            const liste = document.querySelector('#drivea-programs');
            if (liste) { liste.style.display = 'none'; liste.replaceChildren(); }
            this.classList.remove('button');
            this.classList.add('disabled-button');
            const input = document.querySelector('#drivea-input');
            if (input) input.value = '';
        });

        brancher(document.querySelector('#drivea-new'), 'click', function () {
            mountBlankDSK(Floppy_Drive_A, 'drivea-filename', 'drivea-eject');
        });

        brancher(document.querySelector('#driveb-input'), 'change', function (e) {
            handleDiskUpload(e.target.files[0], Floppy_Drive_B, 'driveb-filename', 'driveb-eject', 'driveb-programs');
        });

        brancher(document.querySelector('#driveb-eject'), 'click', function () {
            if (Floppy_Drive_B.isDirty) {
                if (confirm((window.jscpcT || (s => s))("La disquette a été modifiée. Voulez-vous la sauvegarder avant l'éjection ?"))) {
                    downloadDisk(Floppy_Drive_B);
                }
            }
            Floppy_Drive_B.diskImage = null;
            Floppy_Drive_B.isDirty   = false;
            const nom = document.querySelector('#driveb-filename');
            if (nom) nom.textContent = (window.jscpcT || (s => s))('Vide');
            const liste = document.querySelector('#driveb-programs');
            if (liste) { liste.style.display = 'none'; liste.replaceChildren(); }
            this.classList.remove('button');
            this.classList.add('disabled-button');
            const input = document.querySelector('#driveb-input');
            if (input) input.value = '';
        });

        brancher(document.querySelector('#driveb-new'), 'click', function () {
            mountBlankDSK(Floppy_Drive_B, 'driveb-filename', 'driveb-eject');
        });
    },

    // ---------------------------------------------------------------------------
    // Tape bindings
    // ---------------------------------------------------------------------------

    /**
     * Wires DOM events for the tape deck: file load, new blank tape, and save.
     *
     * @returns {void}
     */
    bindTape() {
        brancher(document.querySelector('#tape-input'), 'change', function () {
            const file = this.files[0];
            if (!file) return;
            if (typeof Tape_Recorder === 'undefined' || typeof TapeController === 'undefined') return;
            const reader = new FileReader();
            reader.onload = function (e) {
                const data = new Uint8Array(e.target.result);
                // WAV, CDT or TZX: the dispatcher chooses from the signature.
                const parsed = Tape_File_Parser.parseFile(data);
                if (!parsed) return;
                TapeController.ejectTape();
                Tape_Recorder.diskImage = parsed;
                const nom = document.querySelector('#tape-filename');
                if (nom) nom.textContent = file.name;
                const eject = document.querySelector('#tape-eject');
                eject?.classList.remove('disabled-button');
                eject?.classList.add('button');
                TapeController.setTapeState(TapeController.STATE_STOP);
                analyzeTape(Tape_Recorder.diskImage);
            };
            reader.readAsArrayBuffer(file);
        });

        brancher(document.querySelector('#tape-eject'), 'click', function () {
            if (this.classList.contains('disabled-button')) return;
            if (typeof TapeController === 'undefined') return;
            TapeController.ejectTape();
            Tape_Recorder.diskImage = null;
            const nom = document.querySelector('#tape-filename');
            if (nom) nom.textContent = 'Aucune cassette';
            const input = document.querySelector('#tape-input');
            if (input) input.value = '';
            this.classList.remove('button');
            this.classList.add('disabled-button');
        });

        brancher(document.querySelector('#tape-new'), 'click', function () {
            if (typeof WAV_Parser === 'undefined' || typeof TapeController === 'undefined') return;
            TapeController.ejectTape();
            Tape_Recorder.diskImage = WAV_Parser.createBlankTape(90);
            const nom = document.querySelector('#tape-filename');
            if (nom) nom.textContent = 'Cassette Vierge (90 min)';
            const eject = document.querySelector('#tape-eject');
            eject?.classList.remove('disabled-button');
            eject?.classList.add('button');
            TapeController.setTapeState(TapeController.STATE_STOP);
        });

        brancher(document.querySelector('#tape-save'), 'click', function () {
            if (typeof Tape_Recorder !== 'undefined' && Tape_Recorder.diskImage) {
                downloadTapeAsWav(Tape_Recorder.diskImage);
            }
        });
    },

    // ---------------------------------------------------------------------------
    // Keyboard / AutoType bindings
    // ---------------------------------------------------------------------------

    /**
     * Wires the Auto-Type send and clear buttons, and the mode choice.
     *
     *   - `clavier` (default): the listing is typed key by key, the firmware
     *     tokenises it and manages memory itself;
     *   - `memoire`: the listing is tokenised on the PC side and written as-is
     *     at &0170. Instant, but it overwrites the current program.
     *
     * @returns {void}
     */
    bindKeyboard() {
        brancher(document.querySelector('#autotype-send'), 'click', function () {
            const code = document.querySelector('#autotype-area')?.value;
            if (!code) return;
            if (UI_Manager._modeAutotype() === 'memoire') {
                UI_Manager._transfererEnMemoire(code);
                return;
            }
            CPC_INPUT.keyboard.autotype(code + '\r');
        });

        UI_Manager._brancherModesAutotype();

        brancher(document.querySelector('#autotype-clear'), 'click', function () {
            CPC_INPUT.keyboard.cancelAutotype();
            const zone = document.querySelector('#autotype-area');
            if (zone) zone.value = '';
            UI_Manager._noteAutotype('', '');
        });
    },

    /**
     * Send mode selected in the Auto-Type card.
     * @returns {string} `clavier` (default) or `memoire`.
     */
    _modeAutotype() {
        const coche = document.querySelector('input[name=autotype-mode]:checked');
        return coche ? coche.value : 'clavier';
    },

    /**
     * Listens to the mode radio buttons and keeps the button label in sync.
     * No effect on pages without these controls: game.html only keeps the
     * keyboard mode, used by the auto-run.
     * @returns {void}
     */
    _brancherModesAutotype() {
        document.querySelectorAll('input[name=autotype-mode]').forEach(function (radio) {
            brancher(radio, 'change', function () { UI_Manager._majModeAutotype(); });
        });
        UI_Manager._majModeAutotype();
    },

    /**
     * Adapts the send button label to the selected mode.
     * @returns {void}
     */
    _majModeAutotype() {
        const libelle = document.querySelector('#autotype-send-label');
        if (libelle) {
            libelle.textContent = (UI_Manager._modeAutotype() === 'memoire')
                ? jscpcT('Transférer en mémoire')
                : jscpcT('Injecter dans le CPC');
        }
        UI_Manager._noteAutotype('', '');
    },

    /**
     * Writes a message under the Auto-Type button (result of the last send).
     * @param {string} texte  Message; empty string to clear.
     * @param {string} classe `ok`, `erreur`, or an empty string.
     * @returns {void}
     */
    _noteAutotype(texte, classe) {
        const note = document.querySelector('#autotype-note');
        if (!note) return;
        note.textContent = texte;
        note.className = 'autotype-note' + (classe ? ' ' + classe : '');
    },

    /**
     * Transfers a BASIC listing straight to memory (&0170) instead of typing
     * it key by key.
     *
     * The current program and its variables are overwritten, hence the
     * explicit confirmation. Nothing runs automatically: the user types RUN or
     * LIST, which avoids running a half-checked listing.
     *
     * @param {string} source ASCII listing typed in the Auto-Type area.
     * @returns {void}
     */
    _transfererEnMemoire(source) {
        if (typeof BasicTokenizer === 'undefined' || typeof ROM_Manager === 'undefined') {
            UI_Manager._noteAutotype(jscpcT('Transfert mémoire indisponible.'), 'erreur');
            return;
        }

        const avertissement = jscpcT('Le transfert mémoire écrase le programme BASIC et ses '
            + 'variables. Continuer ?');
        if (!window.confirm(avertissement)) return;

        const resultat = BasicTokenizer.injecter(
            source,
            Machine_Type,
            function (adresse, valeur) { ROM_Manager.writeMemory(adresse, valeur); },
        );

        if (!resultat.ok) {
            const erreur = resultat.erreurs[0];
            const prefixe = erreur.ligne
                ? jscpcF('Échec ligne {line} : ', { line: erreur.ligne })
                : jscpcT('Échec : ');
            UI_Manager._noteAutotype(prefixe + erreur.message, 'erreur');
            return;
        }

        UI_Manager._noteAutotype(
            jscpcF('{lines} ligne(s), {bytes} octets — tapez RUN ou LIST', {
                lines: resultat.lignes,
                bytes: resultat.octets,
            }),
            'ok',
        );
    },

    // ---------------------------------------------------------------------------
    // Snapshot bindings
    // ---------------------------------------------------------------------------

    /**
     * Wires the snapshot capture, load (including ZIP multi-entry handling),
     * ZIP entry selector, and eject buttons.
     *
     * @returns {void}
     */
    bindSnapshot() {
        brancher(document.querySelector('#snapshot-capture'), 'click', function () {
            Snapshot_Manager.takeSnapshot();
        });

        brancher(document.querySelector('#snapshot-input'), 'change', function (e) {
            const file = e.target.files[0];
            if (!file) return;

            const nom = document.querySelector('#snapshot-filename');
            const eject = document.querySelector('#snapshot-eject');
            const liste = document.querySelector('#snapshot-zipselect');
            if (nom) nom.textContent = file.name;
            eject?.classList.remove('disabled-button');

            if (file.name.toLowerCase().endsWith('.zip')) {
                Snapshot_Manager.extractZipEntries(file, snaFiles => {
                    if (!snaFiles || snaFiles.length === 0) {
                        if (nom) nom.textContent = (window.jscpcT || (s => s))('Aucun snapshot');
                        eject?.classList.add('disabled-button');
                        return;
                    }
                    Snapshot_Manager.currentZipEntries = snaFiles;
                    if (snaFiles.length > 1 && liste) {
                        liste.replaceChildren();
                        snaFiles.forEach(f => liste.add(new Option(f.name, f.name)));
                        liste.style.display = '';
                        Snapshot_Manager.loadFromZipEntry(snaFiles[0].entry);
                    } else {
                        if (liste) liste.style.display = 'none';
                        Snapshot_Manager.loadFromZipEntry(snaFiles[0].entry);
                    }
                });
            } else {
                if (liste) liste.style.display = 'none';
                const reader = new FileReader();
                reader.onload = event => Snapshot_Manager.loadSnapshot(event.target.result);
                reader.readAsArrayBuffer(file);
            }
        });

        brancher(document.querySelector('#snapshot-zipselect'), 'change', function () {
            const selectedName = this.value;
            const found = Snapshot_Manager.currentZipEntries &&
                Snapshot_Manager.currentZipEntries.find(f => f.name === selectedName);
            if (found) {
                Snapshot_Manager.loadFromZipEntry(found.entry);
                const nom = document.querySelector('#snapshot-filename');
                if (nom) nom.textContent = selectedName;
            }
        });

        brancher(document.querySelector('#snapshot-eject'), 'click', function () {
            if (this.classList.contains('disabled-button')) return;
            const nom = document.querySelector('#snapshot-filename');
            if (nom) nom.textContent = (window.jscpcT || (s => s))('Aucun snapshot');
            const input = document.querySelector('#snapshot-input');
            if (input) input.value = '';
            const liste = document.querySelector('#snapshot-zipselect');
            if (liste) { liste.style.display = 'none'; liste.replaceChildren(); }
            this.classList.add('disabled-button');
            Snapshot_Manager.ejectSnapshot();
            if (typeof Emulator_Core !== 'undefined') {
                Emulator_Core.pauseEmulator();
            }
        });
    },

    // ---------------------------------------------------------------------------
    // Cartridge bindings
    // ---------------------------------------------------------------------------

    /**
     * Wires the cartridge file input and eject button.
     * Loading a new cartridge file triggers a hard reset automatically.
     *
     * @returns {void}
     */
    bindCartridge() {
        brancher(document.querySelector('#cart-input'), 'change', function (e) {
            const file = e.target.files[0];
            if (!file) return;

            const reader = new FileReader();
            reader.onload = function (event) {
                let data = new Uint8Array(event.target.result);
                let name = file.name;

                // ZIP archive: extract the first CPR cartridge it contains.
                if (data.length > 4 && data[0] === 0x50 && data[1] === 0x4B &&
                    typeof ZIP_Parser !== 'undefined') {
                    try {
                        const zip   = new ZIP_Parser(data);
                        const entry = zip.filelist.find(function (f) {
                            return /\.cpr$/i.test(f.filename);
                        });
                        if (!entry) {
                            alert((window.jscpcT || (s => s))('Aucune cartouche CPR dans cette archive ZIP.'));
                            return;
                        }
                        data = zip.extract(entry.filename);
                        name = entry.filename.split('/').pop();
                    } catch (err) {
                        alert(`[ZIP] ${err.message}`);
                        return;
                    }
                }

                window.currentCprPath = `USER/${name}`;
                window.files          = window.files || {};
                window.files[window.currentCprPath] = data;
                const nom = document.querySelector('#cart-filename');
                if (nom) nom.textContent = name;
                const eject = document.querySelector('#cart-eject');
                eject?.classList.remove('disabled-button');
                eject?.classList.add('button');
                Emulator_Core.hardReset();
            };
            reader.readAsArrayBuffer(file);
        });

        brancher(document.querySelector('#cart-eject'), 'click', function () {
            if (this.classList.contains('disabled-button')) return;
            window.currentCprPath = null;
            const nom = document.querySelector('#cart-filename');
            if (nom) nom.textContent = 'Aucune cartouche';
            this.classList.remove('button');
            this.classList.add('disabled-button');
            const input = document.querySelector('#cart-input');
            if (input) input.value = '';
            Emulator_Core.hardReset();
        });
    },

    // ---------------------------------------------------------------------------
    // Virtual printer bindings
    // ---------------------------------------------------------------------------

    /**
     * Wires the virtual printer clear and output toggle buttons.
     *
     * @returns {void}
     */
    bindPrinter() {
        brancher(document.querySelector('#printer-clear'), 'click', function () {
            if (typeof VirtualPrinter !== 'undefined') VirtualPrinter.clear();
        });

        brancher(document.querySelector('#printer-toggle'), 'click', function () {
            const sortie = document.querySelector('#printer-output');
            const visible = (sortie?.getClientRects().length ?? 0) > 0;
            if (visible) {
                animer('#printer-output', false, 150);
                basculerIcone(this, 'fa-chevron-up', 'fa-chevron-down');
            } else {
                animer('#printer-output', true, 150);
                basculerIcone(this, 'fa-chevron-down', 'fa-chevron-up');
            }
        });
    },

    // ---------------------------------------------------------------------------
    // Turbo button
    // ---------------------------------------------------------------------------

    /**
     * Wires the turbo speed button: clicking it opens a menu with the speed
     * choices 50%, 100%, 200%, 400% and Max. The current choice is reflected on
     * the button (active style, badge and title) and persisted via cookie on
     * console pages.
     *
     * Sound in turbo speeds is controlled by the "Keep sound in turbo mode"
     * settings option (Config_Manager.turboKeepSound), not by muting here.
     *
     * @returns {void}
     */
    bindTurboButton() {
        const turbo = document.querySelector('#button-turbo');
        if (!turbo) return;
        if (typeof setTurboSpeed === 'undefined') return;

        const CHOICES = [
            { value: 50,  label: '50%' },
            { value: 100, label: '100%' },
            { value: 200, label: '200%' },
            { value: 400, label: '400%' },
            { value: 0,   label: 'Max' },
        ];
        const labelFor = (speed) => speed === 0 ? 'Max' : speed + '%';

        let menu = document.getElementById('turbo-menu');
        if (!menu) {
            menu = document.createElement('div');
            menu.id = 'turbo-menu';
            menu.className = 'turbo-menu';
            menu.setAttribute('role', 'menu');
            CHOICES.forEach(({ value, label }) => {
                const item = document.createElement('button');
                item.type = 'button';
                item.className = 'turbo-menu-item';
                item.dataset.speed = String(value);
                item.setAttribute('role', 'menuitemradio');
                item.textContent = label;
                menu.appendChild(item);
            });
            document.body.appendChild(menu);
        }

        const closeMenu = () => menu.classList.remove('open');

        let badge = turbo.querySelector('.turbo-speed-badge');
        if (!badge && turbo.querySelector('i')) {
            badge = document.createElement('span');
            badge.className = 'turbo-speed-badge';
            badge.setAttribute('aria-hidden', 'true');
            turbo.appendChild(badge);
        }

        const syncButton = () => {
            const speed  = Config_Manager.turboSpeed;
            const active = speed !== 100;
            turbo.classList.toggle('turbo-on', active);
            turbo.setAttribute('aria-haspopup', 'true');
            turbo.setAttribute('aria-expanded', menu.classList.contains('open') ? 'true' : 'false');
            turbo.setAttribute('title', 'Turbo ' + labelFor(speed) +
                (active ? ' — cliquer pour changer' : ''));
            if (badge) badge.textContent = active ? labelFor(speed) : '';
            menu.querySelectorAll('.turbo-menu-item').forEach((item) => {
                const on = Number(item.dataset.speed) === speed;
                item.classList.toggle('active', on);
                item.setAttribute('aria-checked', on ? 'true' : 'false');
            });
        };

        if (menu.dataset.bound !== '1') {
            menu.dataset.bound = '1';
            menu.querySelectorAll('.turbo-menu-item').forEach((item) => {
                item.addEventListener('click', (e) => {
                    e.stopPropagation();
                    setTurboSpeed(Number(item.dataset.speed));
                    closeMenu();
                    syncButton();
                });
            });
            document.addEventListener('click', (e) => {
                if (!menu.classList.contains('open')) return;
                if (menu.contains(e.target) || turbo.contains(e.target)) return;
                closeMenu();
                syncButton();
            });
            document.addEventListener('keydown', (e) => {
                if (e.key === 'Escape' && menu.classList.contains('open')) {
                    closeMenu();
                    syncButton();
                }
            });
        }

        brancher(turbo, 'click', function (e) {
            e.stopPropagation();
            if (menu.classList.contains('open')) {
                closeMenu();
            } else {
                const r = turbo.getBoundingClientRect();
                menu.style.left = Math.max(4, Math.min(r.left, window.innerWidth - 96)) + 'px';
                menu.style.top  = (r.bottom + 4) + 'px';
                menu.classList.add('open');
            }
            syncButton();
        });

        syncButton();
    },

    // ---------------------------------------------------------------------------
    // Fullscreen binding
    // ---------------------------------------------------------------------------

    /**
     * Wires the fullscreen toggle button with cross-browser prefixed API support.
     * Updates the button icon to reflect the current fullscreen state.
     *
     * @returns {void}
     */
    bindFullscreen() {
        brancher(document.querySelector('#checkbox-fullscreen'), 'click', function () {
            const isFullscreen = document.fullscreenElement      ||
                               document.mozFullScreenElement   ||
                               document.webkitFullscreenElement;
            if (isFullscreen) {
                const exitFn = document.exitFullscreen ||
                             document.mozCancelFullScreen ||
                             document.webkitExitFullscreen;
                if (exitFn) exitFn.call(document);
                basculerIcone(this, 'fa-compress', 'fa-expand');
            } else {
                const el    = document.getElementById('emulator-area');
                const reqFn = el.requestFullscreen ||
                            el.mozRequestFullScreen ||
                            el.webkitRequestFullscreen;
                if (reqFn) {
                    const p = reqFn.call(el);
                    if (p && p.catch) p.catch(function (e) {
                        console.warn('[Fullscreen] Failed:', e.message);
                    });
                    basculerIcone(this, 'fa-expand', 'fa-compress');
                }
            }
        });
    },

    // ---------------------------------------------------------------------------
    // Game page header bindings
    // ---------------------------------------------------------------------------

    /**
     * Wires the game-page header controls: volume slider, joystick toggle,
     * sound toggle, and fullscreen button.
     *
     * Also synchronises the header fullscreen button with the settings panel
     * fullscreen checkbox so both controls stay in step.
     *
     * @returns {void}
     */
    bindGameHeader() {
        brancher(document.querySelector('#volume-slider-ui'), 'input', function () {
            const val = parseInt(this.value, 10);
            const volume = document.querySelector('#sound-volume');
            if (volume) {
                volume.value = val;
                volume.dispatchEvent(new Event('input'));
            }
            // setVolume() expects the raw slider position (0–100); it applies
            // the perceptual curve itself. Passing val / 100 made the volume
            // almost inaudible after moving this slider.
            if (typeof Config_Manager !== 'undefined' && typeof Config_Manager.setVolume === 'function') {
                Config_Manager.setVolume(val);
            }
        });

        var consoleMode = (typeof Config_Manager !== 'undefined' &&
            typeof Config_Manager.isConsoleMode === 'function')
            ? Config_Manager.isConsoleMode() : false;
        var _joystickOn = (consoleMode && typeof getCookie === 'function')
            ? (getCookie('joystick') !== 'false') : true;
        if (typeof Config_Manager !== 'undefined') Config_Manager.joystickEnabled = _joystickOn;
        const boutonJoystick = document.querySelector('#btn-joystick');
        if (boutonJoystick) {
            boutonJoystick.classList.toggle('disabled', !_joystickOn);
            boutonJoystick.setAttribute('aria-pressed', _joystickOn ? 'true' : 'false');
            boutonJoystick.setAttribute('title', jscpcT(_joystickOn ? 'Joystick clavier (actif)' : 'Joystick clavier (désactivé)'));
        }
        brancher(boutonJoystick, 'click', function () {
            _joystickOn = !_joystickOn;
            if (typeof Config_Manager !== 'undefined') Config_Manager.joystickEnabled = _joystickOn;
            if (consoleMode && typeof setCookie === 'function') setCookie('joystick', _joystickOn, 365);
            const caseJoy = document.querySelector('#checkbox-joystick');
            this.setAttribute('aria-pressed', _joystickOn ? 'true' : 'false');
            if (_joystickOn) {
                caseJoy?.classList.add('active');
                this.classList.remove('disabled');
                this.setAttribute('title', jscpcT('Joystick clavier (actif)'));
            } else {
                caseJoy?.classList.remove('active');
                this.classList.add('disabled');
                this.setAttribute('title', jscpcT('Joystick clavier (désactivé)'));
            }
        });

        // Game / play pages start with sound on: the console's `sound`
        // cookie is a console-only option and must not mute them.
        var _soundOn = (consoleMode && typeof getCookie === 'function')
            ? (getCookie('sound') !== 'false') : true;
        if (typeof Config_Manager !== 'undefined') Config_Manager.soundEnabled = _soundOn;

        const boutonSon = document.querySelector('#btn-sound');
        if (boutonSon) {
            boutonSon.classList.toggle('muted', !_soundOn);
            basculerIcone(boutonSon, _soundOn ? 'fa-volume-mute' : 'fa-volume-up',
                                     _soundOn ? 'fa-volume-up'   : 'fa-volume-mute');
        }

        brancher(boutonSon, 'click', function () {
            _soundOn = !_soundOn;
            if (typeof Config_Manager !== 'undefined') Config_Manager.soundEnabled = _soundOn;
            if (consoleMode && typeof setCookie === 'function') setCookie('sound', _soundOn, 365);
            const caseSon = document.querySelector('#checkbox-sound');
            if (_soundOn) {
                this.classList.remove('muted');
                basculerIcone(this, 'fa-volume-mute', 'fa-volume-up');
                if (typeof Audio_Output !== 'undefined') Audio_Output.Resume().catch(function () {});
                caseSon?.classList.add('active');
                basculerIcone(caseSon, 'fa-volume-mute', 'fa-volume-up');
            } else {
                this.classList.add('muted');
                basculerIcone(this, 'fa-volume-up', 'fa-volume-mute');
                caseSon?.classList.remove('active');
                basculerIcone(caseSon, 'fa-volume-up', 'fa-volume-mute');
            }
        });

        brancher(document.querySelector('#btn-fullscreen'), 'click', function () {
            const el  = document.getElementById('emulator-area');
            const isF = document.fullscreenElement || document.webkitFullscreenElement;
            if (isF) {
                (document.exitFullscreen || document.webkitExitFullscreen).call(document);
                basculerIcone(this, 'fa-compress', 'fa-expand');
            } else {
                const reqFn = el.requestFullscreen || el.webkitRequestFullscreen;
                if (reqFn) reqFn.call(el).catch(function (e) { console.warn('[Fullscreen]', e.message); });
                basculerIcone(this, 'fa-expand', 'fa-compress');
            }
        });

        brancher(document.querySelector('#checkbox-fullscreen'), 'click', function () {
            document.querySelector('#btn-fullscreen')?.click();
        });
    },

    // ---------------------------------------------------------------------------
    // Tape transport bindings (first mount)
    // ---------------------------------------------------------------------------

    /**
     * Wires the tape transport buttons (Play, Record, Rewind, Fast-Forward, Stop)
     * the first time a tape is inserted.
     *
     * Each button checks the current tape position before changing state to
     * avoid requesting an action at a boundary (e.g. play past end-of-tape).
     *
     * Called from `TapeController.setTapeState()` on the STATE_EMPTY → STATE_STOP
     * transition.
     *
     * @param {Object} TC   - TapeController singleton.
     * @param {Object} disk - The currently loaded `Tape_Recorder.diskImage`.
     * @returns {void}
     */
    bindTapeTransport(TC, disk) {
        // The target state is computed at click time, not at binding time.
        const transport = (selecteur, etat) => {
            brancher(document.querySelector(selecteur), 'click', () => {
                TC.setTapeState(typeof etat === 'function' ? etat() : etat);
            });
        };
        const enAvant = (etat) => () => (TC.tapePosition < disk.size - 1 ? etat : TC.STATE_STOP);
        const enArriere = () => (TC.tapePosition > 0 ? TC.STATE_REWIND : TC.STATE_STOP);

        transport('#tape-record',  enAvant(TC.STATE_RECORD));
        transport('#tape-play',    enAvant(TC.STATE_PLAY));
        transport('#tape-rewind',  enArriere);
        transport('#tape-forward', enAvant(TC.STATE_FORWARD));
        transport('#tape-stop',    TC.STATE_STOP);
    },

    // ---------------------------------------------------------------------------
    // Separate video window (WebGPU) and input replay tools
    // ---------------------------------------------------------------------------

    /**
     * Finds the toolbar/header host where an extra icon button can be inserted.
     * Returns the fullscreen button when present so the new button sits just
     * before it.
     * @returns {{host: Element, anchor: Element|null}|null}
     */
    _extraToolAnchor() {
        const fullscreen = document.querySelector('#btn-fullscreen');
        if (fullscreen && fullscreen.parentNode) return { host: fullscreen.parentNode, anchor: fullscreen };
        const config = document.querySelector('#checkbox-fullscreen');
        if (config && config.parentNode) return { host: config.parentNode, anchor: config };
        const toolbar = document.querySelector('.top-toolbar .tool-group, .header-right, .top-toolbar');
        if (toolbar) return { host: toolbar, anchor: null };
        return null;
    },

    /**
     * Injects and wires the "separate screen window" toolbar button.
     * The popup mirrors the current video output through WebGPU when available.
     * @returns {void}
     */
    bindScreenWindowButton() {
        if (typeof CPC_ScreenWindow === 'undefined' || document.getElementById('btn-screen-window')) return;
        const place = this._extraToolAnchor();
        if (!place) return;
        const btn = document.createElement('button');
        btn.id = 'btn-screen-window';
        const inHeader = place.host.classList && place.host.classList.contains('header-right');
        btn.className = inHeader ? 'btn-header' : 'icon-toggle';
        btn.title = 'Écran dans une fenêtre séparée (WebGPU)';
        btn.setAttribute('aria-pressed', 'false');
        btn.innerHTML = '<i class="fas fa-tv"></i>';
        if (place.anchor) place.host.insertBefore(btn, place.anchor);
        else place.host.appendChild(btn);

        const sync = (open) => {
            btn.classList.toggle('active', !!open);
            btn.setAttribute('aria-pressed', open ? 'true' : 'false');
            btn.title = open ? 'Fermer la fenêtre d\'écran séparée'
                             : 'Écran dans une fenêtre séparée (WebGPU)';
        };
        CPC_ScreenWindow.onState = sync;
        brancher(btn, 'click', () => {
            CPC_ScreenWindow.toggle();
            sync(CPC_ScreenWindow.isOpen());
        });
    },

    /**
     * Injects a compact replay panel (record/replay/save/load keyboard and
     * joystick input) and a toolbar button to open it.
     * @returns {void}
     */
    bindReplayTools() {
        if (typeof Input_Replay === 'undefined' || document.getElementById('replay-panel')) return;
        const place = this._extraToolAnchor();
        if (!place) return;
        const inHeader = place.host.classList && place.host.classList.contains('header-right');

        if (!document.getElementById('btn-replay-panel')) {
            const toggle = document.createElement('button');
            toggle.id = 'btn-replay-panel';
            toggle.className = inHeader ? 'btn-header' : 'icon-toggle';
            toggle.title = 'Replay clavier / joystick';
            toggle.innerHTML = '<i class="fas fa-repeat"></i>';
            if (place.anchor) place.host.insertBefore(toggle, place.anchor);
            else place.host.appendChild(toggle);
            brancher(toggle, 'click', () => {
                const panel = document.getElementById('replay-panel');
                if (!panel) return;
                const show = panel.style.display === 'none' || !panel.style.display;
                panel.style.display = show ? '' : 'none';
                toggle.classList.toggle('active', show);
            });
        }

        const panel = document.createElement('div');
        panel.id = 'replay-panel';
        panel.style.cssText = 'position:fixed;right:16px;bottom:16px;z-index:10001;display:none;' +
            'min-width:250px;max-width:300px;padding:12px 14px;border-radius:10px;' +
            'background:#1e1e2e;color:#cdd6f4;border:1px solid #45475a;' +
            'box-shadow:0 10px 28px rgba(0,0,0,.5);font:13px system-ui,sans-serif;';
        panel.innerHTML =
            '<div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:8px">' +
                '<strong style="font-size:.82rem;letter-spacing:.03em">Replay clavier / joystick</strong>' +
                '<button id="replay-close" title="Fermer" style="background:none;border:none;color:#a6adc8;cursor:pointer;font-size:1rem;line-height:1">×</button>' +
            '</div>' +
            '<div style="display:flex;flex-wrap:wrap;gap:6px;margin-bottom:8px">' +
                '<button id="replay-record" style="flex:1 1 100%;padding:7px 10px;border-radius:6px;cursor:pointer;background:#313244;color:#f38ba8;border:1px solid #45475a;font-weight:600">● Enregistrer</button>' +
                '<button id="replay-play" style="flex:1 1 45%;padding:6px 8px;border-radius:6px;cursor:pointer;background:#313244;color:#a6e3a1;border:1px solid #45475a">▶ Rejouer</button>' +
                '<button id="replay-save" style="flex:1 1 45%;padding:6px 8px;border-radius:6px;cursor:pointer;background:#313244;color:#cdd6f4;border:1px solid #45475a">Sauver</button>' +
                '<button id="replay-load" style="flex:1 1 100%;padding:6px 8px;border-radius:6px;cursor:pointer;background:#313244;color:#cdd6f4;border:1px solid #45475a">Charger un replay (.json)</button>' +
            '</div>' +
            '<div id="replay-status" style="font-size:.74rem;color:#a6adc8;line-height:1.35">Aucun enregistrement</div>' +
            '<input id="replay-file" type="file" accept=".json,application/json" style="display:none">';
        document.body.appendChild(panel);

        const recordBtn = panel.querySelector('#replay-record');
        const playBtn   = panel.querySelector('#replay-play');
        const saveBtn   = panel.querySelector('#replay-save');
        const loadBtn   = panel.querySelector('#replay-load');
        const fileInput = panel.querySelector('#replay-file');
        const statusEl  = panel.querySelector('#replay-status');

        const refresh = (message) => {
            const state = Input_Replay.state;
            const recording = state === 'recording';
            const replaying = state === 'replaying';
            recordBtn.textContent = recording ? '■ Arrêter' : '● Enregistrer';
            recordBtn.disabled = replaying;
            recordBtn.style.opacity = replaying ? '.5' : '1';
            playBtn.textContent = replaying ? '■ Arrêter' : '▶ Rejouer';
            playBtn.disabled = recording;
            playBtn.style.opacity = recording ? '.5' : '1';
            saveBtn.disabled = recording || replaying || !Input_Replay.hasRecording;
            saveBtn.style.opacity = saveBtn.disabled ? '.5' : '1';
            if (typeof message === 'string' && message) {
                statusEl.textContent = message;
            } else if (recording) {
                statusEl.textContent = 'Enregistrement des entrées…';
            } else if (replaying) {
                statusEl.textContent = 'Relecture en cours…';
            } else if (Input_Replay.hasRecording) {
                statusEl.textContent = `${Input_Replay.durationSeconds.toFixed(2)} s, ${Input_Replay.events.length} entrée(s)`;
            } else {
                statusEl.textContent = 'Aucun enregistrement';
            }
        };

        Input_Replay.onStatus = (message) => refresh(message);

        brancher(recordBtn, 'click', () => {
            if (Input_Replay.state === 'recording') Input_Replay.stopRecording();
            else Input_Replay.startRecording();
            refresh();
        });
        brancher(playBtn, 'click', () => {
            if (Input_Replay.state === 'replaying') Input_Replay.stopReplay();
            else Input_Replay.replay();
            refresh();
        });
        brancher(saveBtn, 'click', () => { Input_Replay.download(); refresh(); });
        brancher(loadBtn, 'click', () => fileInput.click());
        brancher(fileInput, 'change', () => {
            const file = fileInput.files && fileInput.files[0];
            if (!file) return;
            const reader = new FileReader();
            reader.onload = () => {
                try {
                    const data = JSON.parse(String(reader.result));
                    if (!Input_Replay.load(data)) {
                        statusEl.textContent = 'Fichier replay invalide';
                        return;
                    }
                    refresh();
                } catch (e) {
                    statusEl.textContent = 'Fichier replay invalide : ' + (e && e.message);
                }
            };
            reader.readAsText(file);
            fileInput.value = '';
        });
        brancher(panel.querySelector('#replay-close'), 'click', () => {
            panel.style.display = 'none';
            document.getElementById('btn-replay-panel')?.classList.remove('active');
        });
        refresh();
    },

    // ---------------------------------------------------------------------------
    // Audio context resume on first user gesture
    // ---------------------------------------------------------------------------

    /**
     * Resumes the Web Audio context on the first user interaction event.
     *
     * Called by `bindSoundButton()` when the sound is on at load time: the
     * autoplay policy forbids creating the context without a gesture.
     * `Audio_Output.init()` is idempotent (its `_initPromise` lock returns the
     * pending promise), so a concurrent `Resume()` call never creates a second
     * `AudioContext` nor an unregistered worklet.
     *
     * If the sound is off at the time of the first gesture, nothing is
     * initialised and the listener removes itself: the sound button then calls
     * `Resume()` on re-activation.
     *
     * @param {string|string[]} [events='click'] - Space-separated event list
     *   (for example `'click keydown'`). The listener fires once, then detaches.
     * @returns {void}
     */
    bindAudioResume(events) {
        const types = (events || 'click').split(' ').filter(Boolean);
        const premier = async function () {
            for (const type of types) document.removeEventListener(type, premier);
            if (typeof Audio_Output === 'undefined') return;
            if (typeof Config_Manager !== 'undefined' && !Config_Manager.soundEnabled) return;
            if (Audio_Output.isInitialized) {
                if (Audio_Output.audioContext?.state === 'suspended') {
                    try { await Audio_Output.audioContext.resume(); } catch (e) { /* silent */ }
                }
                return;
            }
            try { await Audio_Output.Resume(); } catch (e) { /* silent */ }
        };
        for (const type of types) document.addEventListener(type, premier, { once: true });
    },
};
