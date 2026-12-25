"use strict";

/**
 * @file Lightgun.js
 * @module CPC_LIGHTGUN
 *
 * Emulation of the Amstrad CPC light guns, driven by the mouse (or a finger):
 * the pointer aims, a click pulls the trigger.
 *
 * Two devices share the same code path:
 *
 *   - Amstrad Magnum Light Phaser (CPC 464/664/6128, expansion port)
 *       Light sensor -> CRTC LPEN input: the current CRTC memory address is
 *       latched into R16/R17. The trigger is polled by the game through port
 *       #FBFE: D7 is wired to LPEN when the trigger is released, and the data
 *       bus keeps toggling, so R16/R17 are refreshed continuously. The game
 *       reads R17, pulses the port (#7F then #80), reads R17 again: a change
 *       means "not pressed", an unchanged value means "pressed" (LPEN then
 *       only fires when the beam crosses the aim point).
 *
 *   - Trojan Light Phazer (CPC+/GX4000, AUX socket)
 *       Same light-pen latch, trigger wired to Joystick Fire 2
 *       (keyboard matrix row 9, bit 4).
 *
 * The renderer reports every character cell as the emulated beam draws it;
 * when the trigger is held and the cell contains the aim point, the cell's
 * CRTC address is latched exactly as the photodiode would latch it. This
 * gives the hardware's own resolution (one character cell) without any
 * screen-coordinate guesswork.
 *
 * Only the Trojan is wired to the joystick: its trigger presses Fire 2 in
 * the matrix so games that poll the joystick see the click. The Magnum is
 * not connected to the joystick at all and must leave Fire 2 untouched.
 */
const CPC_LIGHTGUN = (() => {
    /** Port the Magnum uses to poll its trigger. */
    const MAGNUM_PORT = 0xFBFE;
    /**
     * Characters between the cell under the aim point and the address the
     * Magnum actually latches. The gun's photodiode and the Gate Array's
     * video pipeline both lag the beam, and the games were calibrated on that
     * lag: Billy the Kid subtracts exactly 3 from the latched address
     * (`LD A,H / AND 03 / LD DE,3 / SBC HL,DE` at 0x82A0) before turning it
     * into a screen column. Reporting the drawn cell itself therefore put
     * every shot three cells (48 px) to the left of the sight, which the
     * player had to compensate by aiming 20–60 px right of the target.
     */
    const MAGNUM_LAG = 3;
    /** Joystick Fire 2 in the CPC keyboard matrix (Trojan trigger). */
    const FIRE2 = Object.freeze({ line: 9, bit: 4 });
    /** Cookie remembering whether the player enabled the lightgun. */
    const PREF_COOKIE = "lightgun";

    /** @returns {boolean} Saved lightgun choice, enabled by default. */
    function readPreference() {
        try {
            if (typeof getCookie === "function") return getCookie(PREF_COOKIE) !== "false";
            if (typeof document === "undefined") return true;
            const prefix = PREF_COOKIE + "=";
            for (const part of document.cookie.split(";")) {
                const trimmed = part.trimStart();
                if (trimmed.startsWith(prefix)) return trimmed.slice(prefix.length) !== "false";
            }
        } catch (e) { /* storage unavailable */ }
        return true;
    }

    /** @param {boolean} enabled */
    function writePreference(enabled) {
        try {
            if (typeof setCookie === "function") {
                setCookie(PREF_COOKIE, !!enabled, 365);
                return;
            }
            if (typeof document === "undefined") return;
            const expires = new Date(Date.now() + 365 * 86_400_000).toUTCString();
            document.cookie = `${PREF_COOKIE}=${!!enabled}; expires=${expires}; path=/`;
        } catch (e) { /* storage unavailable */ }
    }

    // Canvas visible area and render-buffer geometry. `Video_Hardware` renders
    // into a 783-pixel-wide buffer and blits it at x = -15, so the canvas shows
    // buffer columns 15..782.
    const VISIBLE_WIDTH  = 768;
    const VISIBLE_HEIGHT = 272;
    const BUFFER_PITCH   = 783;
    const BUFFER_MARGIN  = 15;

    const gun = {
        /** @type {boolean} Lightgun mode enabled for the current game. */
        enabled: false,
        /** @type {"magnum"|"trojan"|null} Gun advertised by the game page. */
        kind: null,
        /** @type {boolean} Trigger currently held. */
        trigger: false,
        /** @type {number} Aim point, in visible canvas pixels. */
        x: -1,
        y: -1,
        /** @type {number} Last CRTC address latched into R16/R17. */
        address: 0,
        /** @type {HTMLCanvasElement|null} Visible canvas (may be hidden under WebGPU). */
        canvas: null,
        /** @type {boolean} True when Fire 2 was already held by the user. */
        fireWasDown: false,
        /** @type {boolean} Guards listener installation. */
        started: false,
        /** @type {boolean} Guards header-button binding. */
        buttonBound: false,
    };

    /** @returns {Object|null} Active CRTC. */
    function getCrtc() {
        return (typeof CRTC_Manager !== "undefined") ? CRTC_Manager : null;
    }

    /** @returns {Object|null} Emulated keyboard. */
    function getKeyboard() {
        return (typeof CPC_INPUT !== "undefined") ? CPC_INPUT.keyboard : null;
    }

    /**
     * Latches a CRTC memory address into the light-pen registers R16/R17.
     * @param {number} address 14-bit CRTC address.
     * @returns {void}
     */
    function latch(address) {
        const crtc = getCrtc();
        if (!crtc) return;
        const ma = address & 0x3FFF;
        gun.address = ma;
        crtc.registers[16] = (ma >>> 8) & 0x3F;
        crtc.registers[17] = ma & 0xFF;
    }

    /** @returns {number} CRTC address currently fetched by the beam. */
    function beamAddress() {
        const crtc = getCrtc();
        return crtc ? (crtc.maRow & 0x3FFF) : 0;
    }

    /** @returns {boolean} True when the active gun is wired to joystick Fire 2. */
    function isTrojan() {
        return typeof gun.kind === "string" && gun.kind.toLowerCase() === "trojan";
    }

    /** Presses Fire 2 without stealing a button the user already holds. */
    function pressFire() {
        if (!isTrojan()) return;
        const keyboard = getKeyboard();
        if (!keyboard) return;
        gun.fireWasDown = (keyboard.matrix[FIRE2.line] & (1 << FIRE2.bit)) === 0;
        if (!gun.fireWasDown) keyboard.pressKey(FIRE2.line, FIRE2.bit);
    }

    /** Releases Fire 2 only if the Trojan lightgun pressed it. */
    function releaseFire() {
        if (!isTrojan() || gun.fireWasDown) return;
        const keyboard = getKeyboard();
        if (keyboard) keyboard.releaseKey(FIRE2.line, FIRE2.bit);
    }

    /** Shows/hides and highlights the header toggle of supported games. */
    function syncButton() {
        if (typeof document === "undefined") return;
        const button = document.getElementById("btn-lightgun");
        if (!button) return;
        if (!gun.buttonBound) {
            button.addEventListener("click", () => setEnabled(!gun.enabled));
            gun.buttonBound = true;
        }
        button.style.display = gun.kind ? "" : "none";
        button.classList.toggle("active", gun.enabled);
        button.setAttribute("aria-pressed", gun.enabled ? "true" : "false");
    }

    /**
     * Applies the aiming cursor to the visible canvas, the optional WebGPU
     * overlay and the surrounding emulator area.
     * @returns {void}
     */
    function applyCursor() {
        if (typeof document === "undefined") return;
        const cursor = gun.enabled ? "crosshair" : "";
        // `touch-action: none` lets a finger drag aim instead of scrolling the
        // page under the lightgun; it is only set while the gun is active.
        const touchAction = gun.enabled ? "none" : "";
        for (const id of ["emulator-area", "screen", "screen-gpu"]) {
            const node = document.getElementById(id);
            if (!node) continue;
            node.style.cursor = cursor;
            node.style.touchAction = touchAction;
        }
    }

    /**
     * Converts a pointer event to visible-canvas pixels.
     * @param {PointerEvent} event
     * @returns {{x:number, y:number}|null} `null` when the pointer is outside.
     */
    function canvasPoint(event) {
        const canvas = gun.canvas;
        if (!canvas || typeof canvas.getBoundingClientRect !== "function") return null;
        const rect = canvas.getBoundingClientRect();
        if (!rect.width || !rect.height) return null;
        if (event.clientX < rect.left || event.clientX > rect.right ||
            event.clientY < rect.top  || event.clientY > rect.bottom) {
            return null;
        }
        const x = Math.floor((event.clientX - rect.left) * VISIBLE_WIDTH  / rect.width);
        const y = Math.floor((event.clientY - rect.top)  * VISIBLE_HEIGHT / rect.height);
        if (x < 0 || x >= VISIBLE_WIDTH || y < 0 || y >= VISIBLE_HEIGHT) return null;
        return { x, y };
    }

    /** @param {PointerEvent} event */
    function onPointerMove(event) {
        if (!gun.enabled) return;
        const point = canvasPoint(event);
        if (!point) return;
        gun.x = point.x;
        gun.y = point.y;
    }

    /** @param {PointerEvent} event */
    function onPointerDown(event) {
        if (!gun.enabled) return;
        if (event.button !== undefined && event.button !== 0) return;
        const point = canvasPoint(event);
        if (!point) return;
        gun.x = point.x;
        gun.y = point.y;
        setTrigger(true);
    }

    /** Releases the trigger wherever the button comes back up. */
    function onPointerUp() {
        setTrigger(false);
    }

    /**
     * Installs the pointer listeners once. Listening on `window` rather than on
     * the canvas is deliberate: when WebGPU is active, a second canvas
     * (#screen-gpu) sits on top of #screen and receives the pointer events.
     */
    function bindEvents() {
        if (gun.started || typeof window === "undefined") return;
        window.addEventListener("pointermove", onPointerMove, { passive: true });
        window.addEventListener("pointerdown", onPointerDown, { passive: true });
        window.addEventListener("pointerup", onPointerUp, { passive: true });
        window.addEventListener("pointercancel", onPointerUp, { passive: true });
        window.addEventListener("blur", onPointerUp);
        gun.started = true;
    }

    /**
     * Starts the device. Safe to call more than once (ROM reload, reset).
     * @param {HTMLCanvasElement} [canvas] Visible canvas, defaults to #screen.
     * @returns {void}
     */
    function init(canvas) {
        if (canvas) gun.canvas = canvas;
        else if (typeof document !== "undefined") gun.canvas = document.getElementById("screen");
        bindEvents();

        // A game page advertises its gun through window.JSCPC_GAME.
        const game = (typeof window !== "undefined") ? window.JSCPC_GAME : null;
        if (game && game.lightgun) {
            gun.kind = game.lightgun;
            gun.enabled = readPreference();
        }
        syncButton();
        applyCursor();
    }

    /**
     * Enables or disables lightgun mode.
     * @param {boolean} value
     * @returns {void}
     */
    function setEnabled(value) {
        gun.enabled = !!value;
        writePreference(gun.enabled);
        if (!gun.enabled) setTrigger(false);
        syncButton();
        applyCursor();
    }

    /**
     * Sets the gun model advertised by the page (controls the UI toggle).
     * @param {"magnum"|"trojan"|null} kind
     * @returns {void}
     */
    function setKind(kind) {
        // Leave no Fire 2 press behind when the Trojan is replaced by another
        // gun: the matrix line is only driven while a Trojan is active.
        if (isTrojan() && !gun.fireWasDown) {
            const keyboard = getKeyboard();
            if (keyboard) keyboard.releaseKey(FIRE2.line, FIRE2.bit);
        }
        gun.kind = kind || null;
        gun.fireWasDown = false;
        syncButton();
    }

    /**
     * Presses or releases the trigger. Also used by pointer handlers and
     * available to a future gamepad mapping.
     * @param {boolean} pressed
     * @returns {void}
     */
    function setTrigger(pressed) {
        const next = !!pressed && gun.enabled;
        if (next === gun.trigger) return;
        gun.trigger = next;
        if (next) pressFire();
        else releaseFire();
    }

    /**
     * Called by the Gate Array for every rendered 16-pixel character cell.
     * Latches the cell address when the beam crosses the aim point with the
     * trigger held — the exact behaviour of the photodiode.
     *
     * @param {number} pixelIndex Buffer index of the first rendered pixel.
     * @param {number} ma         CRTC memory address of that cell.
     * @returns {void}
     */
    /**
     * Bounds of the picture actually drawn by the game, in visible-canvas
     * pixels. Outside them the border carries no meaningful CRTC address, so
     * a shot there is pulled back to the nearest picture cell: the games use
     * edge shots to calibrate and expect them to report the picture edges.
     *
     * @returns {{x0:number,y0:number,x1:number,y1:number}} Inclusive bounds.
     */
    function pictureBounds() {
        const rect = (typeof Video_Hardware !== "undefined") ? Video_Hardware.activeRect : null;
        if (rect && rect.w >= 128 && rect.h >= 64) {
            return {
                x0: Math.max(0, rect.x),
                y0: Math.max(0, rect.y),
                x1: Math.min(VISIBLE_WIDTH  - 1, rect.x + rect.w - 1),
                y1: Math.min(VISIBLE_HEIGHT - 1, rect.y + rect.h - 1),
            };
        }
        return { x0: 0, y0: 0, x1: VISIBLE_WIDTH - 1, y1: VISIBLE_HEIGHT - 1 };
    }

    /**
     * Returns the aim point clamped to the visible picture.
     * @returns {{x:number, y:number}}
     */
    function aimInsidePicture() {
        const b = pictureBounds();
        return {
            x: Math.min(Math.max(gun.x, b.x0), b.x1),
            y: Math.min(Math.max(gun.y, b.y0), b.y1),
        };
    }

    /**
     * Called by the Gate Array for every rendered character cell.
     *
     * Trigger released: D7 is wired to LPEN and the data bus keeps toggling,
     * so the CRTC light-pen latch is refreshed continuously. Games rely on
     * that: they read R17, pulse the port, read R17 again, and a *changed*
     * value means "released". Keeping the latch frozen between two polls
     * would make them believe the trigger is held and fire on their own, so
     * the address follows the beam for as long as the trigger is up.
     *
     * Trigger held: only the photodiode drives LPEN, which happens exactly
     * when the beam crosses the aim point — that address must stay latched
     * until the game reads it.
     *
     * @param {number} pixelIndex Buffer index of the first rendered pixel.
     * @param {number} ma         CRTC memory address of that cell.
     * @returns {void}
     */
    function sample(pixelIndex, ma) {
        if (!gun.enabled) return;
        if (!gun.trigger) { latch(ma); return; }
        if (gun.x < 0 || gun.y < 0) return;
        const aim    = aimInsidePicture();
        const target = aim.y * BUFFER_PITCH + BUFFER_MARGIN + aim.x;
        // The address handed to the game is the one the hardware would have
        // latched, i.e. MAGNUM_LAG characters past the cell under the sight.
        if (pixelIndex <= target && target < pixelIndex + 16) latch((ma + MAGNUM_LAG) & 0x3FFF);
    }

    /**
     * Emulates the Magnum trigger poll. Games pulse D7 through this port (#7F
     * then #80) and compare R17 before and after. While the trigger is up the
     * data bus line keeps feeding LPEN, so each pulse — and, through sample(),
     * each drawn cell — refreshes R16/R17: the two reads differ and the game
     * sees "released". Latching on every write also covers the games that only
     * send the falling edge and never write #80.
     *
     * With the trigger pressed, LPEN is driven by the photodiode only, and port
     * writes latch nothing: R17 keeps the address captured under the aim point.
     * The game then reads the same value twice and knows the trigger is held.
     *
     * A released trigger must on the contrary hand back a *different* address
     * on every poll, otherwise the game mistakes the unchanged R17 for a press
     * and keeps firing on its own. The beam moves during the two writes but a
     * poll aligned on the same raster position each frame can land on the same
     * address, so the value is stepped when it would repeat.
     *
     * @param {number} addr 16-bit I/O port address.
     * @param {number} [data] Value written to the port (D7 is the LPEN source).
     * @returns {boolean} `true` when the write targeted the lightgun.
     */
    function writePort(addr, data) {
        if (!gun.enabled || addr !== MAGNUM_PORT) return false;
        if (!gun.trigger) {
            const ma = beamAddress();
            latch(ma === gun.address ? (ma + 1) & 0x3FFF : ma);
        }
        return true;
    }

    /**
     * Releases the trigger and forgets the latched position. Called on reset.
     * The enabled state and the game's gun model are kept.
     * @returns {void}
     */
    function reset() {
        setTrigger(false);
        gun.address = 0;
    }

    return Object.freeze({
        init,
        reset,
        setEnabled,
        setKind,
        setTrigger,
        sample,
        writePort,
        get enabled() { return gun.enabled; },
        get kind()    { return gun.kind; },
        get trigger() { return gun.trigger; },
        get address() { return gun.address; },
        get aim()     { return { x: gun.x, y: gun.y }; },
    });
})();
