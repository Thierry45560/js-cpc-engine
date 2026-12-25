/**
 * @module CRTC_Controller
 * @description Emulation of the Motorola MC6845 Cathode Ray Tube Controller and compatible variants.
 *
 * Architecture:
 *  - CRTC_Manager   — polymorphic dispatcher; routes all calls to the active CRTC type
 *  - CRTC_Type0     — Hitachi HD6845S  (CPC 464/664, some 6128 units)
 *  - CRTC_Type1     — UM6845R          (most CPC 6128, GX4000)
 *  - CRTC_Type2     — MC6845           (CPC+ internal ASIC)
 *  - CRTC_Type3     — CPC+ advanced ASIC (split screen, HScroll)
 *
 * The active type is selected by CRTC_Manager.P(CRTCTypeX), which copies all
 * type-varying methods into CRTC_Manager for direct dispatch with no virtual call overhead.
 *
 * CRTC Registers R0–R17:
 *  R0  Horizontal Total           — total line width in characters
 *  R1  Horizontal Displayed       — visible character columns
 *  R2  HSync Position             — column at which HSync pulse begins
 *  R3  HSync + VSync Width        — high nibble = VSync width (lines), low nibble = HSync width (chars)
 *  R4  Vertical Total             — total frame height in character rows
 *  R5  Vertical Total Adjust      — extra raster lines appended after the last full character row
 *  R6  Vertical Displayed         — visible character rows
 *  R7  VSync Position             — character row at which VSync fires
 *  R8  Interlace & Skew           — bits 1-0 = interlace mode, bits 5-4 = border skew delay (Type0/3)
 *  R9  Max Raster Address         — raster lines per character row minus one
 *  R10/R11 Cursor Start/End       — not used on CPC
 *  R12/R13 Display Start Address  — high/low bytes of the frame base address in VRAM
 *  R14/R15 Cursor Address         — read-only cursor position
 *  R16/R17 Light Pen Address      — read-only light pen latch
 *
 * JIT monomorphism optimisation:
 *  All scalar properties are initialised to their final runtime types (0 for integers,
 *  false for booleans) rather than null. This allows V8/SpiderMonkey to assign a stable
 *  hidden class to CRTC_Manager at construction time. The CRTC tick runs ~4 million
 *  times per second, so eliminating hidden-class transitions from null→number significantly
 *  reduces deoptimisation overhead on the hot path.
 *  Polymorphic function slots (tick, write, etc.) remain null because their type
 *  (Function) does not change — only their value changes — so the engine can optimise
 *  them via a separate "callable" inline cache.
 */

"use strict";

/**
 * Default CRTC type for each machine model.
 * Values correspond to the radio-button identifiers in the settings modal.
 * 464/664 use the HD6845S (Type1); 6128 uses UM6845R (Type2); CPC+ uses the ASIC (Type3).
 * @type {Object.<string, string>}
 */
const DEFAULT_CRTC = {
    boot_cpc464:   'type1',
    boot_cpc664:   'type1',
    boot_cpc6128:  'type2',
    boot_464plus:  'type3',
    boot_6128plus: 'type3',
    boot_gx4000:   'type3',
};


// ---------------------------------------------------------------------------
// CRTC_Manager — Polymorphic dispatcher
// ---------------------------------------------------------------------------

/**
 * @namespace CRTC_Manager
 * @description Central CRTC object that acts as a polymorphic dispatcher.
 * The active type's methods are copied in wholesale via {@link CRTC_Manager.P},
 * so every call (tick, write, read, etc.) dispatches at the cost of a single
 * property lookup with no intermediate virtual table.
 */
const CRTC_Manager = {

    /** @type {Function|null} Injected callback — feeds a byte to the ASIC unlock sequence. */
    _feedUnlock     : null,
    /** @type {Function|null} Injected getter — returns ASIC horizontal scroll offset (0–7). */
    _getAsicHScroll : null,
    /** @type {Function|null} Injected getter — returns ASIC split-screen trigger line. */
    _getAsicSplitLine: null,
    /** @type {Function|null} Injected getter — returns ASIC split-screen start address high byte. */
    _getAsicSsaHigh : null,
    /** @type {Function|null} Injected getter — returns ASIC split-screen start address low byte. */
    _getAsicSsaLow  : null,
    /** @type {Function|null} Injected getter — returns ASIC soft-scroll control register. */
    _getAsicSscr    : null,
    /** @type {Function|null} Injected callback — renders the ASIC split-screen segment. */
    _renderAsicSplit: null,

    /** @type {number} Active machine model index (2 = CPC 6128, 4–5 = CPC+). */
    machineType: 2,

    /**
     * Wires dependencies from the central bus into this module.
     * @param {Object} bus - Dependency container built by CPC_Bus.
     * @param {number}   [bus.machineType]       - Active machine model index.
     * @param {Function} [bus.feedUnlock]        - ASIC unlock-sequence feeder.
     * @param {Function} [bus.getAsicHScroll]    - ASIC HScroll getter.
     * @param {Function} [bus.getAsicSplitLine]  - ASIC split-screen line getter.
     * @param {Function} [bus.getAsicSsaHigh]    - ASIC split-screen address high getter.
     * @param {Function} [bus.getAsicSsaLow]     - ASIC split-screen address low getter.
     * @param {Function} [bus.getAsicSscr]       - ASIC soft-scroll control getter.
     * @param {Function} [bus.renderAsicSplit]   - ASIC split-screen renderer.
     */
    link(bus) {
        if ('machineType'    in bus) this.machineType      = bus.machineType;
        if (bus.feedUnlock)           this._feedUnlock      = bus.feedUnlock;
        if (bus.getAsicHScroll)       this._getAsicHScroll  = bus.getAsicHScroll;
        if (bus.getAsicSplitLine)     this._getAsicSplitLine = bus.getAsicSplitLine;
        if (bus.getAsicSsaHigh)       this._getAsicSsaHigh  = bus.getAsicSsaHigh;
        if (bus.getAsicSsaLow)        this._getAsicSsaLow   = bus.getAsicSsaLow;
        if (bus.getAsicSscr)          this._getAsicSscr     = bus.getAsicSscr;
        if (bus.renderAsicSplit)      this._renderAsicSplit  = bus.renderAsicSplit;
    },

    /**
     * CRTC register file R0–R17.
     * Each type defines a `crtcMasks` array that is AND-ed with written values
     * to discard unimplemented bits per the hardware spec.
     * @type {Uint8Array}
     */
    registers        : new Uint8Array(18),

    /** @type {number} Index of the currently selected CRTC register (0–31). */
    selectedRegister : 0,

    /**
     * Latched copy of R4 (Vertical Total) captured at the start of each character row.
     * Types 0/2/3 snapshot R4/R5/R9 at row start so mid-frame writes take effect next frame.
     * @type {number}
     */
    r4_vt  : 0,
    /**
     * Latched copy of R5 (Vertical Total Adjust) — extra raster lines after the last full row.
     * @type {number}
     */
    r5_vta : 0,
    /**
     * Latched copy of R9 (Max Raster Address) — raster lines per character row minus one.
     * @type {number}
     */
    r9_mra : 0,

    /**
     * R4 value captured when the beam entered the last character (C0 == R0).
     * Type1 (UM6845R) compares C9/R9 and C4/R4 at C0 == R0 *before* an OUT issued
     * during that same character takes effect: a write landing on C0 == R0 must
     * not change the line that is ending. Types 0/2 already use their latched
     * r4_vt/r9_mra mirrors for that purpose.
     * @type {number}
     */
    endR4   : 0,
    /** @type {number} R9 captured on entering the last character (see endR4). */
    endR9   : 0,
    /** @type {boolean} Type1: VMA reloaded from R12/R13 during R4=0 adjustment. */
    vmaAdjFromR12 : false,
    /** @type {boolean} Type2: current line recognized as the last line of the frame. */
    c2LastLine : false,
    /** @type {boolean} Type2: last-line condition may still be evaluated during this line. */
    c2LastLineMgmt : false,
    /** @type {boolean} Type2: last-line condition was true at the last char of previous HSYNC. */
    c2PrevLastLine : false,
    /** @type {boolean} Type0: current line recognized as the last line of the frame. */
    c0LastLine : false,
    /** @type {boolean} Type0: last-line state sampled at C0 == 0 before C0 == 1 updates. */
    c0LastLineAt0 : false,
    /** @type {boolean} Type0: vertical adjustment (R5) active/first adjustment line. */
    c0Addl : false,
    /** @type {boolean} Type0: vertical adjustment was already running before this line. */
    c0AddlRunning : false,
    /** @type {number|null} Type0: previous R4 when written on C0 == R0. */
    c0LateR4 : null,
    /** @type {boolean} Type0: R9 written on C0 == R0. */
    c0LateR9 : false,
    /** @type {boolean} Type0: current frame parity (false = even, true = odd). */
    c0ParityFrame : false,
    /** @type {boolean} Type0: anticipated next frame parity (PariteR6). */
    c0ParityR6 : false,
    /** @type {boolean} Type0: mid-line VSync pending on an even interlace frame. */
    c0MidVsync : false,
    /** @type {boolean} Type0: one extra interlace scanline is being emitted. */
    c0InterlaceExtraLine : false,
    /** @type {boolean} Type0: IVM comparison active for the current line (latched at C0=0). */
    c0IvmState : false,
    /** @type {Function|null} Type0: effective maximum C9 value for the current mode. */
    c0MaxC9 : null,
    /** @type {Function|null} Type0: post-vcc-increment parity/VSync helper. */
    c0AfterVccIncrement : null,
    /**
     * True when the comparison of the ending line was made before an OUT that
     * lands on C0 == R0 (see endR4). Only the last line of a frame behaves that
     * way; on any other line an OUT issued during the last character is seen by
     * the end-of-line comparison, as on the real UM6845R.
     * @type {boolean}
     */
    lineEndLatched : false,

    /**
     * Vertical Character Counter — counts complete character rows (0 → R4).
     * Triggers VSync when it matches R7.
     * @type {number}
     */
    vcc         : 0,
    /**
     * Raw Vertical Line Counter as maintained by the CRTC hardware (0 → R9).
     * @type {number}
     */
    vlc_crtc    : 0,
    /**
     * Adjusted VLC used by the display pipeline.
     * On Type3, this is (vlc_crtc + asicHScroll) & 31 to implement vertical soft-scroll.
     * @type {number}
     */
    vlc         : 0,
    /**
     * Vertical Total Adjust Counter — counts the extra raster lines defined by R5.
     * @type {number}
     */
    vtac_counter: 0,
    /**
     * VSync duration counter — counts raster lines inside the vertical sync pulse.
     * Reset when it matches the VSync width field of R3.
     * @type {number}
     */
    vsc_counter : 0,
    /**
     * Horizontal Character Counter — counts character clocks per line (0 → R0).
     * @type {number}
     */
    hcc_counter : 0,
    /**
     * HSync pulse width counter — counts character clocks inside the horizontal sync pulse.
     * @type {number}
     */
    hsyncCounter: 0,

    /** @type {boolean} True while the beam is in the vertical blanking interval (VTA phase). */
    vblankActive : false,
    /** @type {boolean} True while the vertical sync pulse is asserted. */
    vsyncActive  : false,
    /** @type {boolean} True while the horizontal sync pulse is asserted. */
    hsyncActive  : false,
    /**
     * Interlace mode selection from R8 bits 1–0.
     * 0 = no interlace, 1 = interlace sync only, 3 = interlace sync+video.
     * @type {number}
     */
    interlaceMode: 0,

    /**
     * Computed border flag — true when the beam is in the border (non-display) region.
     * Supplied to the Gate Array to determine pixel vs. border colour output.
     * @type {boolean}
     */
    border : false,
    /** @type {boolean} True when the beam is within the vertical display window (vcc < R6). */
    vdisp  : false,
    /** @type {boolean} True when the beam is within the horizontal display window (hcc < R1). */
    hdisp  : false,
    /** @type {boolean} Border pipeline delay register — 1-clock-delayed border signal (Type0/3 skew). */
    border1: false,
    /** @type {boolean} Border pipeline delay register — 2-clock-delayed border signal. */
    border2: false,
    /** @type {boolean} Border pipeline delay register — 3-clock-delayed border signal. */
    border3: false,

    /**
     * Frame base address latched at the start of each frame (R12<<8 | R13).
     * Used to reset `maRow` at the beginning of every new display frame.
     * @type {number}
     */
    startAddress: 0,
    /**
     * Current VRAM address of the character being rendered in this clock cycle.
     * Increments each character clock; used by GateArray to fetch pixel data.
     * @type {number}
     */
    maRow       : 0,
    /**
     * Half the horizontal total (R0 >> 1) — pre-computed to avoid a shift on every tick.
     * Used as a fast midpoint reference for split-screen address comparisons.
     * @type {number}
     */
    charWidth   : 0,

    /**
     * Type-specific internal state variable 1 (integer).
     * Semantics differ per CRTC type; kept in CRTC_Manager for the monomorphic shape.
     * @type {number}
     */
    internalState1: 0,
    /**
     * Type-specific internal state variable 2 (boolean).
     * @type {boolean}
     */
    internalState2: false,
    /**
     * Type-specific internal state variable 3 (integer).
     * @type {number}
     */
    internalState3: 0,

    /**
     * Type3/4 register I/O delay: one microsecond between the OUT and the
     * effective register update. Writes are queued by `writePort` and flushed
     * at the end of the next character tick.
     * @type {boolean}
     */
    crtcIoDelay   : false,
    /** @type {number[]} Pending select/write port operations for delayed I/O. */
    _crtcIoPending: [],
    /**
     * Type1 RFD (Rupture For Dummies) state: when set, the video address is
     * reloaded from R12/R13 at the start of every raster line.
     * @type {boolean}
     */
    rfdActive     : false,
    /** True when the last tick wrapped the line at C0 == R0 (for RFD timing). */
    _tickWrappedToR0: false,

    /**
     * Per-register write-mask array injected by the active CRTC type.
     * Bits set to 0 are read-only or unimplemented on that hardware variant.
     * @type {Uint8Array|null}
     */
    crtcMasks     : null,
    /** @type {Function|null} Active type's register-select handler. */
    select        : null,
    /** @type {Function|null} Active type's register-write handler. */
    write         : null,
    /** @type {Function|null} Active type's register-read handler. */
    read          : null,
    /** @type {Function|null} Active type's status-port read handler. */
    status        : null,
    /** @type {Function|null} Active type's vertical-counter advancement routine. */
    updateVertical: null,
    /** @type {Function|null} Active type's custom read handler (Type3 extended reads). */
    customReadHandler   : null,
    /** @type {Function|null} Active type's per-character-clock tick routine. */
    tick          : null,
    /** @type {Function|null} Active type's HSync width update routine. */
    updateHsync   : null,
    /** @type {Function|null} Active type's HSync trigger check routine. */
    checkHsync    : null,
    /** @type {Function|null} Active type's border/skew computation routine. */
    renderBorder  : null,

    /**
     * Refreshes the debugger UI panel with current register and counter values.
     * Highlights the selected register and active sync/border flags.
     */
    updateUI() {
        for (let i = 0; i <= 17; i++) {
            const cellule = document.querySelector(`#crtc_r${i}`);
            if (!cellule) continue;
            cellule.textContent = toHex8(this.registers[i]);
            cellule.classList.remove("dasm-selected");
        }
        document.querySelector(`#crtc_r${this.selectedRegister}`)?.classList.add("dasm-selected");

        const compteurs = {
            "#crtc_vcc"  : this.vcc,
            "#crtc_vlc"  : this.vlc_crtc,
            "#crtc_vsc"  : this.vsc_counter,
            "#crtc_vtac" : this.vtac_counter,
            "#crtc_hcc"  : this.hcc_counter,
            "#crtc_hsc"  : this.hsyncCounter,
        };
        for (const selecteur in compteurs) {
            const cellule = document.querySelector(selecteur);
            if (cellule) cellule.textContent = toHex8(compteurs[selecteur]);
        }

        const surligner = (selecteur, actif) => {
            const cellule = document.querySelector(selecteur);
            if (!cellule) return;
            cellule.classList.toggle("dasm-selected", !!actif);
        };
        surligner("#crtc_hsc",  this.hsyncActive);
        surligner("#crtc_vsc",  this.vsyncActive);
        surligner("#crtc_vtac", this.vblankActive);

        const bordure = document.querySelector("#border");
        if (bordure) bordure.checked = !!this.border;
    },

    /**
     * Resets all CRTC registers and internal counters to power-on state.
     * Called on machine reset and when loading a snapshot.
     */
    reset() {
        this.registers.fill(0);
        this.selectedRegister = 0;
        this.vlc = this.vlc_crtc = this.vcc = 0;
        this.r9_mra = this.r5_vta = this.r4_vt = 0;
        this.vblankActive = false;
        this.vtac_counter = 0;
        this.vsyncActive  = false;
        this.vsc_counter  = 0;
        this.hcc_counter  = 0;
        this.hsyncCounter = 0;
        this.hsyncActive  = false;
        this.interlaceMode = 0;
        this.border = this.border1 = this.border2 = this.border3 = false;
        this.vdisp = this.hdisp = false;
        this.maRow = this.internalState1 = this.startAddress = 0;
        this.internalState2 = false;
        this.internalState3 = 0;
        this.endR4 = this.endR9 = 0;
        this.lineEndLatched = false;
        this.vmaAdjFromR12 = false;
        this.c2LastLine = false;
        this.c2LastLineMgmt = false;
        this.c2PrevLastLine = false;
        this.c0LastLine = false;
        this.c0LastLineAt0 = false;
        this.c0Addl = false;
        this.c0AddlRunning = false;
        this.c0LateR4 = null;
        this.c0LateR9 = false;
        this.c0ParityFrame = false;
        this.c0ParityR6 = false;
        this.c0MidVsync = false;
        this.c0InterlaceExtraLine = false;
        this.c0IvmState = false;
        this.rfdActive = false;
        this._tickWrappedToR0 = false;
        this._crtcIoPending.length = 0;
    },

    /**
     * Handles Z80 IN instructions targeting the CRTC address range.
     * Address bits 9–8 select the operation:
     *   0x02 (bit 1 set) → status port read
     *   0x03 (bits 1–0 set) → data register read
     * @param {number} addr - 16-bit I/O address.
     * @returns {number|null} Register value or null if address not decoded.
     */
    readPort(addr) {
        switch ((addr >>> 8) & 0x43) {
            case 2: return this.status();
            case 3: return this.read();
        }
        return null;
    },

    /**
     * Handles Z80 OUT instructions targeting the CRTC address range.
     * Address bits 9–8 select the operation:
     *   0x00 → select register (address register write)
     *   0x01 → write data to selected register
     * @param {number} addr - 16-bit I/O address.
     * @param {number} data - 8-bit value to write.
     */
    writePort(addr, data) {
        const op = (addr >>> 8) & 0x43;
        if (op !== 0 && op !== 1) return;
        if (this.crtcIoDelay) {
            this._crtcIoPending.push(op, data);
            return;
        }
        if (op === 0) this.select(data);
        else          this.write(data);
    },

    /**
     * Activates a CRTC type by copying all of its variant methods into this object.
     * After this call, tick/write/read/etc. dispatch directly to the chosen implementation
     * with no extra indirection, keeping the call site monomorphic.
     * @param {Object} crtcType - One of CRTC_Type0, CRTC_Type1, CRTC_Type2, or CRTC_Type3.
     */
    P(crtcType) {
        this.crtcMasks     = crtcType.crtcMasks;
        this.select        = crtcType.select;
        this.write         = crtcType.write;
        this.read          = crtcType.read;
        this.status        = crtcType.status;
        this.updateVertical = crtcType.updateVertical;
        this.customReadHandler    = crtcType.customReadHandler;
        this.tick          = crtcType.tick;
        this.updateHsync   = crtcType.updateHsync;
        this.checkHsync    = crtcType.checkHsync;
        this.renderBorder  = crtcType.renderBorder;
        this.c0MaxC9 = crtcType.c0MaxC9 || null;
        this.c0AfterVccIncrement = crtcType.c0AfterVccIncrement || null;
        this.crtcIoDelay = (crtcType === CRTC_Type3);
        this._crtcIoPending.length = 0;
    }
};


// ---------------------------------------------------------------------------
// CRTC_Type0 — Hitachi HD6845S
// ---------------------------------------------------------------------------
//
// Found in CPC 464 and some CPC 664/6128 units.
// Key characteristics:
//   - R3 high nibble controls VSync width (programmable, unlike Type1/2).
//   - Border skew pipeline: R8 bits 5–4 delay the border flag by 0–2 character clocks,
//     or force the border permanently (value 3).
//   - Register mirrors r4_vt/r5_vta/r9_mra are snapshotted at the end of each frame
//     so that mid-frame writes to R4/R5/R9 take effect on the following frame.
//   - Readable registers: R12–R17 only.

/**
 * @namespace CRTC_Type0
 * @description Hitachi HD6845S CRTC variant — CPC 464/664.
 */
const CRTC_Type0 = {

    /**
     * Per-register write masks. Bits set to 0 are unimplemented on this hardware.
     * @type {Uint8Array}
     */
    crtcMasks: new Uint8Array([255, 255, 255, 255, 127, 31, 127, 127, 243, 31, 127, 31, 63, 255, 63, 255, 63, 255]),

    /**
     * Selects the active register and, on CPC+ machines, feeds the byte to the ASIC
     * unlock sequence (which monitors CRTC select writes for its magic pattern).
     * @param {number} val - Value written to the CRTC address port; bits 4–0 select R0–R17.
     */
    select(val) {
        this.selectedRegister = val & 31;
        if (this.machineType >= 4) this._feedUnlock(val);
    },

    /**
     * Effective maximum C9 value. In Type0 IVM with an even R9 (R9 = N-2),
     * C9 only counts the lines of the current frame parity, so the hardware
     * comparison is (C9 * 2) | parity == R9 | parity, i.e. C9 reaches R9 / 2.
     * @returns {number}
     */
    c0MaxC9() {
        const r9 = this.registers[9];
        return ((this.registers[8] & 3) === 3 && (r9 & 1) === 0) ? (r9 >>> 1) : r9;
    },

    /**
     * Updates frame-parity anticipation and VSync gating after C4 is incremented.
     */
    c0AfterVccIncrement() {
        if (this.vcc === this.registers[6]) {
            this.vdisp = true;
            this.c0ParityR6 = !this.c0ParityFrame;
        }
        if (this.vcc === this.registers[7] && this.vsc_counter === 0) {
            if ((this.registers[8] & 3) !== 0) {
                if (this.c0ParityFrame) this.c0MidVsync = true;
                else this.vsyncActive = true;
            } else {
                this.vsyncActive = true;
            }
        }
    },

    /**
     * Writes a value to the currently selected register, masked by `crtcMasks`.
     * Side effects:
     *   - R0: updates `charWidth` pre-computation (R0 >> 1).
     *   - R6: immediately asserts `vdisp` if `vcc` already equals the new R6.
     *   - R7: immediately asserts `vsyncActive` if `vcc` matches the new R7.
     *   - R8: updates `interlaceMode` from bits 1–0.
     * @param {number} val - 8-bit value to write.
     */
    write(val) {
        const reg = this.selectedRegister;
        const oldVal = reg < 18 ? this.registers[reg] : 0;
        if (reg < 18) {
            this.registers[reg] = val & this.crtcMasks[reg];
        }
        const newVal = reg < 18 ? this.registers[reg] : 0;
        switch (reg) {
            case 0: this.charWidth = this.registers[0] >>> 1; break;
            case 6: if (this.vcc === this.registers[6]) this.vdisp = true;  break;
            case 7:
                // In interlace modes VSync is gated by the line start/parity;
                // writing R7 equal to the current C4 does not fire it immediately.
                if ((this.registers[8] & 3) === 0 && this.vcc === this.registers[7]) this.vsyncActive = true;
                break;
            case 8: this.interlaceMode = val & 1; break;
        }
        if (reg === 5 && newVal === 0 && this.c0Addl && !this.c0AddlRunning) {
            // Setting R5 to 0 on the last line cancels the pending adjustment.
            // Once an adjustment line is running, the write is compared normally
            // with C9+1, so C9 can wrap around until it reaches the new R5.
            this.c0Addl = false;
            this.c0AddlRunning = false;
            this.c0LastLine = (this.vcc === this.registers[4] && this.vlc_crtc === this.c0MaxC9());
        }
        if (reg === 4 || reg === 9) {
            const h = this.hcc_counter;
            // Last Line is still evaluated on C0 == 0 and C0 == 1.
            if (h < 2) {
                if (!this.c0Addl && this.c0LastLineAt0 && h === 1
                    && ((reg === 4 && newVal !== this.vcc) || (reg === 9 && newVal !== this.vlc_crtc))) {
                    // Changing R4/R9 on C0 == 1 of a last line starts vertical adjustment.
                    this.c0Addl = true;
                    this.c0AddlRunning = false;
                    this.c0LastLine = false;
                } else if (!this.c0Addl) {
                    this.c0LastLine = (this.vcc === this.registers[4] && this.vlc_crtc === this.c0MaxC9());
                }
            } else if (h === this.registers[0]) {
                // Writes landing on the final character have special late effects.
                if (reg === 4) this.c0LateR4 = oldVal;
                else this.c0LateR9 = true;
            }
        }
    },

    /**
     * Reads a register value. Type0 exposes only R12–R17.
     * All other register indices return 0.
     * @returns {number} Register value or 0 for write-only/unimplemented registers.
     */
    read() {
        switch (this.selectedRegister) {
            case 12: case 13: case 14: case 15: case 16: case 17:
                return this.registers[this.selectedRegister];
            default: return 0;
        }
    },

    /**
     * Status port read — Type0 does not implement a status port.
     * @returns {null}
     */
    status() { return null; },

    /**
     * Advances all vertical counters at the end of each horizontal line.
     * Sequence:
     *   1. Increment VSync counter; deassert VSync when it reaches R3[7:4].
     *   2. Detect VTA entry (vlc_crtc == r9_mra && vcc == r4_vt) and activate vblank.
     *   3. On VTA completion (vtac_counter == r5_vta): reset frame, reload startAddress.
     *   4. Otherwise, if vlc_crtc == R9: advance to the next character row (increment vcc).
     *   5. Snapshot R4/R5/R9 mirrors for use in the next row.
     */
    updateVertical() {
        if (this.vsyncActive) {
            this.vsc_counter = (this.vsc_counter + 1) & 15;
            if (this.vsc_counter === (this.registers[3] >>> 4)) {
                this.vsyncActive = false;
                this.vsc_counter = 0;
            }
        }
        let resetFrame = false;
        const maxC9 = this.c0MaxC9();
        const extraInterlace = ((this.registers[8] & 3) !== 0) && !this.c0ParityR6;
        if (this.c0InterlaceExtraLine) {
            // The extra interlace line of an even frame has just elapsed.
            this.c0InterlaceExtraLine = false;
            this.c0Addl = false;
            resetFrame = true;
        } else if (this.c0Addl) {
            if (this.c0LateR9 && !this.c0AddlRunning
                && this.vcc === this.registers[4]) {
                // R9 written on C0 == R0: C4 increments once and C9 increments,
                // unless R4 was also changed on that position (C4<>R4 then).
                this.vcc = (this.vcc + 1) & 127;
                this.vlc_crtc = (this.vlc_crtc + 1) & 31;
                this.c0AfterVccIncrement();
            } else {
                const r4 = (this.c0LateR4 !== null) ? this.c0LateR4 : this.registers[4];
                if (this.vcc === r4) {
                    if (this.vlc_crtc === maxC9) {
                        this.vlc_crtc = 0;
                        if (this.registers[5] === 0) {
                            if (extraInterlace) {
                                this.c0InterlaceExtraLine = true;
                            } else {
                                resetFrame = true;
                                this.c0Addl = false;
                            }
                        } else {
                            this.vcc = (this.vcc + 1) & 127;
                            this.c0AfterVccIncrement();
                        }
                    } else {
                        this.vlc_crtc = (this.vlc_crtc + 1) & 31;
                    }
                } else {
                    const nextC9 = (this.vlc_crtc + 1) & 31;
                    if (nextC9 === this.registers[5]) {
                        if (extraInterlace) {
                            this.c0InterlaceExtraLine = true;
                        } else {
                            resetFrame = true;
                            this.c0Addl = false;
                        }
                    } else {
                        this.vlc_crtc = nextC9;
                    }
                }
            }
        } else if (this.c0LastLine) {
            resetFrame = true;
        } else {
            const targetIvm = (this.registers[8] & 3) === 3;
            // Internal c0ParityFrame is true for a pair (even) frame.
            const par = this.c0ParityFrame ? 0 : 1;
            let advance = false;
            if (targetIvm !== this.c0IvmState) {
                if (targetIvm) {
                    // Entering IVM: the line where R8 passes to 3 compares raw C9
                    // with (R9 or ParityFrame); an odd parity can make it overflow.
                    advance = (this.vlc_crtc === ((this.registers[9] | par) & 31));
                } else {
                    // Leaving IVM: compare C9.VMA with R9 without parity.
                    advance = ((((this.vlc_crtc * 2) | par) & 31) === this.registers[9]);
                }
                this.c0IvmState = targetIvm;
            } else if (targetIvm) {
                advance = ((((this.vlc_crtc * 2) | par) & 31)
                    === ((this.registers[9] | par) & 31));
            } else {
                advance = (this.vlc_crtc === this.registers[9]);
            }
            if (advance) {
                this.vlc_crtc = 0;
                this.vcc = (this.vcc + 1) & 127;
                this.c0AfterVccIncrement();
            } else {
                this.vlc_crtc = (this.vlc_crtc + 1) & 31;
            }
        }

        if (resetFrame) {
            this.c0ParityFrame = this.c0ParityR6;
            this.c0InterlaceExtraLine = false;
            this.c0MidVsync = false;
            this.vlc_crtc     = 0;
            this.startAddress = (this.registers[12] << 8) | this.registers[13];
            this.vdisp        = (this.registers[6] === 0);
            if (this.vcc !== 0) {
                this.vcc = 0;
                this.c0AfterVccIncrement();
            }
        }
        this.c0AddlRunning = this.c0Addl;
        this.c0LateR4 = null;
        this.c0LateR9 = false;
        this.vblankActive = this.c0Addl;
        this.vtac_counter = 0;

        // Evaluate Last Line at C0 == 0 for the new line.
        this.c0LastLine = (this.vcc === this.registers[4] && this.vlc_crtc === maxC9);
        this.c0LastLineAt0 = this.c0LastLine;
        this.maRow  = this.startAddress;
        this.r4_vt  = this.registers[4];
        this.r5_vta = this.registers[5];
        this.r9_mra = this.registers[9];
        this.vlc    = this.vlc_crtc;
    },

    /**
     * Advances the CRTC by one character clock.
     * At hcc == R0: calls updateVertical(), resets hcc to 0, clears hdisp.
     * In interlace sync+video mode (R8 bits 1-0 == 3): also fires VSync when vlc_crtc == 0.
     * Otherwise: increments hcc and advances the VRAM address (maRow).
     * At hcc == R1: asserts hdisp (beam enters the horizontal display window).
     */
    tick() {
        // Compare with >= (like Type3/4): when R0 is lowered while C0 is at
        // or past the new value (PHX outro DistoScroll), the line must wrap on
        // the next character clock instead of running to 255.
        if (this.hcc_counter >= this.registers[0]) {
            this.updateVertical();
            this.hcc_counter = 0;
            this.hdisp = false;
        } else {
            this.hcc_counter = (this.hcc_counter + 1) & 255;
            this.maRow = (this.maRow + 1) & 0x3FFF;
        }
        if (this.c0MidVsync && this.hcc_counter === (this.registers[0] >> 1)) {
            this.vsyncActive = true;
            this.c0MidVsync = false;
        }
        if (this.hcc_counter === 1) {
            if (!this.c0Addl) {
                const maxC9 = this.c0MaxC9();
                this.c0LastLine = (this.vcc === this.registers[4] && this.vlc_crtc === maxC9);
            }
        } else if (this.hcc_counter === 2) {
            if (!this.c0Addl && this.c0LastLine) {
                const maxC9 = this.c0MaxC9();
                const interlaceLine = ((this.registers[8] & 3) !== 0) && !this.c0ParityR6
                    && (this.vcc === this.registers[4] && this.vlc_crtc === maxC9);
                if (this.registers[5] > 0 || interlaceLine) {
                    this.c0Addl = true;
                    this.c0AddlRunning = false;
                    this.c0LastLine = false;
                }
            }
        }
        if (this.hcc_counter === this.registers[1]) this.hdisp = true;
    },

    /**
     * Updates the row start address and propagates the border signal through
     * a 3-stage shift register to implement the R8 skew delay.
     * R8 bits 5–4:
     *   0x00 — border with no delay (border = border1)
     *   0x10 — 1-clock delay       (border = border2)
     *   0x20 — 2-clock delay       (border = border3)
     *   0x30 — force border always (border = true)
     */
    renderBorder() {
        if (this.hcc_counter === this.registers[1] && this.vlc_crtc === this.c0MaxC9()) {
            this.startAddress = this.maRow;
        }
        this.border3 = this.border2;
        this.border2 = this.border1;
        this.border1 = this.hdisp || this.vdisp;

        switch (this.registers[8] & 0x30) {
            case 0x00: this.border = this.border1; break;
            case 0x10: this.border = this.border2; break;
            case 0x20: this.border = this.border3; break;
            case 0x30: this.border = true;          break;
        }
    },

    /**
     * Increments the HSync width counter and deasserts HSync when the pulse
     * duration (R3 bits 3–0) has elapsed.
     */
    updateHsync() {
        if (this.hsyncActive) {
            this.hsyncCounter = (this.hsyncCounter + 1) & 15;
            if (this.hsyncCounter === (this.registers[3] & 15)) this.hsyncActive = false;
        }
    },

    /**
     * Asserts HSync if hcc reaches R2 + 1, HSync is not already active, and the
     * programmed width (R3 bits 3–0) is non-zero (width 0 disables HSync).
     *
     * Type 0 needs its HSYNC one character clock later than Types 1/2/3 here.
     * The Gate Array counts its 52-line raster interrupt on this pulse's falling
     * edge, so the offset moves that interrupt by one character as well: with
     * the pulse starting at R2, Circles' own auto-detected setting for CRTC 0
     * (algorithm 0, exact timing, tolerant HSYNC) receives its interrupt one
     * character early and the frame collapses — the demo then needs its "T+1"
     * option. Starting one character later makes the demo run with its default
     * setting; the pulse width itself is unchanged.
     */
    checkHsync() {
        if (this.hcc_counter === ((this.registers[2] + 1) & 255) && !this.hsyncActive && (this.registers[3] & 15) !== 0) {
            this.hsyncActive  = true;
            this.hsyncCounter = 0;
        }
    }
};


// ---------------------------------------------------------------------------
// CRTC_Type1 — UM6845R
// ---------------------------------------------------------------------------
//
// The most common CRTC found in CPC 6128 machines.
// Differences from Type0:
//   - R3 is masked to 4 bits; the VSync width is fixed at 16 lines (counter wraps at 0).
//   - Readable registers: R14–R17 only; R31 returns null (floating bus).
//   - status() returns vdisp in bit 5, used by some software for display timing.
//   - updateVertical: startAddress is NOT snapshotted; it is recalculated from R12/R13
//     whenever vcc == 0 (Type1 reloads the start address every new frame).
//   - tick: interlace mode calls updateVertical twice per line.

/**
 * @namespace CRTC_Type1
 * @description UM6845R CRTC variant — most CPC 6128 units and GX4000.
 */
const CRTC_Type1 = {

    /**
     * Per-register write masks. R3 is limited to 4 bits on this variant.
     * @type {Uint8Array}
     */
    crtcMasks: new Uint8Array([255, 255, 255, 15, 127, 31, 127, 127, 3, 31, 127, 31, 63, 255, 63, 255, 63, 255]),

    /**
     * Selects the active register and feeds ASIC unlock on CPC+ machines.
     * @param {number} val - Address port value; bits 4–0 index R0–R17.
     */
    select(val) {
        this.selectedRegister = val & 31;
        if (this.machineType >= 4) this._feedUnlock(val);
    },

    /**
     * Writes to the selected register with Type1 masks applied.
     * Side effects match Type0 (R0 charWidth, R6 vdisp, R7 vsync, R8 interlace).
     * @param {number} val - 8-bit data value.
     */
    write(val) {
        const reg = this.selectedRegister;
        const oldVal = reg < 18 ? this.registers[reg] : 0;
        if (reg < 18) {
            this.registers[reg] = val & this.crtcMasks[reg];
        }
        switch (reg) {
            case 0: this.charWidth = this.registers[0] >>> 1; break;
            case 6: if (this.vcc === this.registers[6]) this.vdisp = true; break;
            case 7: if (this.vcc === this.registers[7]) this.vsyncActive = true; break;
            case 8: this.interlaceMode = val & 1; break;
        }
        // RFD on CRTC 1: R5 updated from 0 to a non-zero value at C0 == R0.
        // The write can land just after the wrap in the I/O phase of the tick.
        if (reg === 5 && oldVal === 0 && this.registers[5] !== 0
            && (this.hcc_counter === this.registers[0]
                || (this.hcc_counter === 0 && this._tickWrappedToR0))) {
            this.rfdActive = true;
        }
    },

    /**
     * Reads a register value. Type1 exposes R14–R17; R31 returns null (undriven bus).
     * @returns {number|null} Register value, 0 for write-only registers, or null for R31.
     */
    read() {
        switch (this.selectedRegister) {
            case 14: case 15: case 16: case 17: return this.registers[this.selectedRegister];
            case 31: return null;
            default: return 0;
        }
    },

    /**
     * Status port read — returns `vdisp` in bit 5.
     * Bit 5 is used by some games to detect the visible display area for timing purposes.
     * @returns {number} Status byte with bit 5 = vdisp.
     */
    status() { return this.vdisp << 5; },

    /**
     * Advances vertical counters at end of each horizontal line.
     * Type1 difference: VSync width counter wraps naturally at 0 (4-bit counter, no
     * comparison against R3 high nibble — VSync pulse is always 16 lines).
     * startAddress is recalculated from R12/R13 only when vcc transitions to 0,
     * rather than being snapshotted at frame end like Type0/2.
     */
    updateVertical() {
        const r4 = this.lineEndLatched ? this.endR4 : this.registers[4];
        const r9 = this.lineEndLatched ? this.endR9 : this.registers[9];
        if (this.vsyncActive) {
            this.vsc_counter = (this.vsc_counter + 1) & 15;
            if (this.vsc_counter === 0) { this.vsyncActive = false; this.vsc_counter = 0; }
        }
        if (this.vblankActive) {
            this.vtac_counter = (this.vtac_counter + 1) & 31;
        } else if (this.vlc_crtc === r9 && this.vcc === r4) {
            this.vblankActive = true;
            this.vtac_counter = 0;
        }
        if (this.vblankActive && this.vtac_counter === this.registers[5]) {
            this.vblankActive = false;
            this.vlc_crtc     = 0;
            this.rfdActive    = false;
            this.vdisp        = (this.registers[6] === 0);
            if (this.vcc !== 0) {
                this.vcc = 0;
                if (this.vcc === this.registers[7] && this.vsc_counter === 0) this.vsyncActive = true;
            }
        } else if (this.vlc_crtc === this.registers[9]) {
            // Last-line detection above keeps the latched R4/R9 for a write on
            // C0 == R0, but the C9 -> C4 count uses the current R9 value.
            this.vlc_crtc = 0;
            this.vcc = (this.vcc + 1) & 127;
            if (this.vcc === this.registers[6]) this.vdisp = true;
            if (this.vcc === this.registers[7] && this.vsc_counter === 0) this.vsyncActive = true;
        } else {
            this.vlc_crtc = (this.vlc_crtc + 1) & 31;
        }
        // When additional management starts from C4=0 (R4=0), VMA is still
        // reloaded from R12/R13 during the C4=1 adjustment lines instead of
        // VMA' (startAddress), unless R4 was written > 0 on C0 == R0.
        this.vmaAdjFromR12 = this.vblankActive && this.vcc === 1 && this.registers[4] === 0;
        this.maRow = (this.vcc === 0 || this.vmaAdjFromR12 || this.rfdActive)
            ? ((this.registers[12] << 8) | this.registers[13])
            : this.startAddress;
        this.vlc = this.vlc_crtc;
    },

    /**
     * Per-character-clock tick for Type1.
     * In interlace mode (R8 == 3), updateVertical is called twice per line to simulate
     * the doubled field rate, and an extra VSync check is performed.
     */
    tick() {
        this._tickWrappedToR0 = false;
        // Type1: lowering R0 below C0 must wrap on the next tick (same as Type0/3).
        if (this.hcc_counter >= this.registers[0]) {
            this.updateVertical();
            if (this.registers[8] === 3) {
                this.updateVertical();
                if (this.vlc_crtc === 0 && this.vcc === this.registers[7] && this.vsc_counter === 0) {
                    this.vsyncActive = true;
                }
            }
            this.hcc_counter = 0;
            this.hdisp = false;
            this._tickWrappedToR0 = true;
        } else {
            this.hcc_counter = (this.hcc_counter + 1) & 255;
            this.maRow = (this.maRow + 1) & 0x3FFF;
            if (this.hcc_counter === this.registers[0]) {
                this.lineEndLatched = (this.vcc === this.registers[4] && this.vlc_crtc === this.registers[9]);
                if (this.lineEndLatched) {
                    this.endR4 = this.registers[4];
                    this.endR9 = this.registers[9];
                }
            }
        }
        if (this.hcc_counter === this.registers[1]) this.hdisp = true;
    },

    /**
     * Updates row start address and border signal for Type1.
     * Type1 has no skew pipeline — the border signal is updated immediately:
     * border = hdisp OR vdisp OR (R6 == 0, meaning no vertical display area defined).
     */
    renderBorder() {
        if (this.hcc_counter === this.registers[1] && this.vlc_crtc === this.registers[9]
            && !this.vmaAdjFromR12) {
            this.startAddress = this.maRow;
        }
        this.border = this.hdisp || this.vdisp || (this.registers[6] === 0);
        this._tickWrappedToR0 = false;
    },

    /**
     * Increments HSync width counter; deasserts HSync when it reaches R3 (full 8 bits).
     */
    updateHsync() {
        if (this.hsyncActive) {
            this.hsyncCounter = (this.hsyncCounter + 1) & 15;
            if (this.hsyncCounter === this.registers[3]) this.hsyncActive = false;
        }
    },

    /**
     * Triggers HSync at hcc == R2 if not already active and R3 != 0.
     */
    checkHsync() {
        if (this.hcc_counter === this.registers[2] && !this.hsyncActive && this.registers[3] !== 0) {
            this.hsyncActive  = true;
            this.hsyncCounter = 0;
        }
    }
};


// ---------------------------------------------------------------------------
// CRTC_Type2 — MC6845 (CPC+ internal ASIC)
// ---------------------------------------------------------------------------
//
// Used as the internal CRTC in CPC+ machines.
// Differences from Type0:
//   - Register masks match Type1 (R3 limited to 4 bits).
//   - Readable registers: R14–R17 only (no R12/R13 read access, no R31 null).
//   - VSync trigger requires !hsyncActive: VSync cannot start while HSync is active.
//   - tick: hdisp is initialised to hsyncActive at line start instead of false,
//     meaning a line beginning mid-HSync carries over the prior HSync state.
//   - R4/R5/R9 mirrors are snapshotted (like Type0, unlike Type1).

/**
 * @namespace CRTC_Type2
 * @description MC6845 CRTC variant — CPC+ internal ASIC.
 */
const CRTC_Type2 = {

    /**
     * Per-register write masks — same as Type1.
     * @type {Uint8Array}
     */
    crtcMasks: new Uint8Array([255, 255, 255, 15, 127, 31, 127, 127, 3, 31, 127, 31, 63, 255, 63, 255, 63, 255]),

    /**
     * Selects the active register and feeds ASIC unlock on CPC+ machines.
     * @param {number} val - Address port value; bits 4–0 index R0–R17.
     */
    select(val) {
        this.selectedRegister = val & 31;
        if (this.machineType >= 4) this._feedUnlock(val);
    },

    /**
     * Writes to the selected register.
     * @param {number} val - 8-bit data value.
     */
    write(val) {
        if (this.selectedRegister < 18) {
            this.registers[this.selectedRegister] = val & this.crtcMasks[this.selectedRegister];
        }
        switch (this.selectedRegister) {
            case 0: this.charWidth = this.registers[0] >>> 1; break;
            case 6: if (this.vcc === this.registers[6]) this.vdisp = true; break;
            case 7: if (this.vcc === this.registers[7]) this.vsyncActive = true; break;
            case 8: this.interlaceMode = val & 1; break;
        }
        // CRTC 2 last-line re-evaluation on R4/R9 updates (§12.4.1).
        // Once armed during a line, Last Line can no longer be cancelled.
        if (this.selectedRegister === 4 || this.selectedRegister === 9) {
            const cond = (this.vcc === this.registers[4] && this.vlc_crtc === this.registers[9]);
            if (this.selectedRegister === 4 && this.hcc_counter === 0) {
                if (this.c2LastLineMgmt) this.c2LastLine = cond;
            } else if (this.c2LastLineMgmt && !this.c2LastLine && !(this.selectedRegister === 9 && this.hcc_counter === 0)) {
                this.c2LastLine = cond;
            }
        }
    },

    /**
     * Reads a register value. Type2 exposes only R14–R17.
     * @returns {number} Register value or 0 for unreadable registers.
     */
    read() {
        switch (this.selectedRegister) {
            case 14: case 15: case 16: case 17: return this.registers[this.selectedRegister];
            default: return 0;
        }
    },

    /**
     * Status port read — Type2 does not implement a status port.
     * @returns {null}
     */
    status() { return null; },

    /**
     * Advances vertical counters at end of each horizontal line.
     * Type2 difference: VSync is only triggered when !hsyncActive, preventing
     * a race condition that occurs when HSync and the VSync trigger position coincide.
     * R4/R5/R9 mirrors are snapshotted at frame end (same as Type0).
     */
    updateVertical() {
        const curLast = this.c2LastLine;
        if (this.vsyncActive) {
            this.vsc_counter = (this.vsc_counter + 1) & 15;
            if (this.vsc_counter === (this.registers[3] >>> 4)) {
                this.vsyncActive = false;
                this.vsc_counter = 0;
            }
        }
        if (this.vblankActive) {
            this.vtac_counter = (this.vtac_counter + 1) & 31;
        }
        if (this.vblankActive && this.vtac_counter === this.registers[5]) {
            this.vblankActive = false;
            this.vlc_crtc     = 0;
            this.startAddress = (this.registers[12] << 8) | this.registers[13];
            this.vdisp        = (this.registers[6] === 0);
            if (this.vcc !== 0) {
                this.vcc = 0;
                if (this.vcc === this.registers[7] && this.vsc_counter === 0 && !this.hsyncActive) {
                    this.vsyncActive = true;
                }
            }
        } else if (curLast && !this.vblankActive) {
            // Once vertical adjustment is active, Last Line must not re-arm
            // and cancel it when C9 reaches the updated R9 (e.g. R5=0).
            if (this.registers[5] > 0) {
                if (!this.vblankActive) {
                    this.vblankActive = true;
                    this.vtac_counter = 0;
                }
                if (this.vlc_crtc === this.registers[9]) {
                    this.vlc_crtc = 0;
                    this.vcc = (this.vcc + 1) & 127;
                    if (this.vcc === this.registers[6]) this.vdisp = true;
                    if (this.vcc === this.registers[7] && this.vsc_counter === 0 && !this.hsyncActive) {
                        this.vsyncActive = true;
                    }
                } else {
                    this.vlc_crtc = (this.vlc_crtc + 1) & 31;
                }
            } else {
                this.vlc_crtc     = 0;
                this.startAddress = (this.registers[12] << 8) | this.registers[13];
                this.vdisp        = (this.registers[6] === 0);
                if (this.vcc !== 0) {
                    this.vcc = 0;
                    if (this.vcc === this.registers[7] && this.vsc_counter === 0 && !this.hsyncActive) {
                        this.vsyncActive = true;
                    }
                }
            }
        } else if (this.vlc_crtc === this.registers[9]) {
            this.vlc_crtc = 0;
            this.vcc = (this.vcc + 1) & 127;
            if (this.vcc === this.registers[6]) this.vdisp = true;
            if (this.vcc === this.registers[7] && this.vsc_counter === 0 && !this.hsyncActive) {
                this.vsyncActive = true;
            }
        } else {
            this.vlc_crtc = (this.vlc_crtc + 1) & 31;
        }
        // Evaluate Last Line at C0 == 0 for the new line. The comparison uses
        // the counters just reached and the current registers; a Last Line
        // condition still true on the last character of the previous HSYNC
        // (Previous Last Line), or an HSYNC starting on C0 == 0, prevents
        // arming it.
        this.c2LastLine = (this.vcc === this.registers[4] && this.vlc_crtc === this.registers[9]
            && !this.c2PrevLastLine && this.registers[2] !== 0);
        this.c2LastLineMgmt = !(this.vcc === 0 && this.vlc_crtc === 0) && !this.c2PrevLastLine;
        this.maRow  = this.startAddress;
        this.r4_vt  = this.registers[4];
        this.r5_vta = this.registers[5];
        this.r9_mra = this.registers[9];
        this.vlc    = this.vlc_crtc;
    },

    /**
     * Per-character-clock tick for Type2.
     * Type2 difference: at line start, hdisp is initialised to the current hsyncActive
     * state rather than false. This reflects the MC6845's behaviour when a line boundary
     * coincides with an active HSync pulse.
     */
    tick() {
        if (this.hcc_counter === this.registers[0]) {
            this.updateVertical();
            if (this.registers[8] === 3) {
                this.updateVertical();
                if (this.vlc_crtc === 0 && this.vcc === this.registers[7]
                    && this.vsc_counter === 0 && !this.hsyncActive) {
                    this.vsyncActive = true;
                }
            }
            this.hcc_counter = 0;
            this.hdisp = this.hsyncActive;
        } else {
            this.hcc_counter = (this.hcc_counter + 1) & 255;
            this.maRow = (this.maRow + 1) & 0x3FFF;
        }
        // CRTC 2 evaluates Previous Last Line on the last character of HSYNC
        // (C0 = R2 + R3 - 1), provided an HSYNC occurs (R3 != 0).
        if (this.registers[3] !== 0
            && this.hcc_counter === ((this.registers[2] + this.registers[3] - 1) & 255)) {
            if (this.vcc === this.registers[4] && this.vlc_crtc === this.registers[9]) {
                this.c2PrevLastLine = true;
            } else {
                this.c2PrevLastLine = false;
                this.c2LastLineMgmt = true;
            }
        }
        if (this.hcc_counter === this.registers[1]) this.hdisp = true;
    },

    /**
     * Updates row start address and border signal for Type2.
     * No skew pipeline — border = hdisp OR vdisp, identical to Type1 but without
     * the R6==0 special case.
     */
    renderBorder() {
        if (this.hcc_counter === this.registers[1] && this.vlc_crtc === this.registers[9]) {
            this.startAddress = this.maRow;
        }
        this.border = this.hdisp || this.vdisp;
    },

    /**
     * Increments HSync counter; deasserts HSync when it equals R3 (full 8 bits on Type2).
     */
    updateHsync() {
        if (this.hsyncActive) {
            this.hsyncCounter = (this.hsyncCounter + 1) & 15;
            if (this.hsyncCounter === this.registers[3]) this.hsyncActive = false;
        }
    },

    /**
     * Triggers HSync at hcc == R2 if not already active and R3 != 0.
     */
    checkHsync() {
        if (this.hcc_counter === this.registers[2] && !this.hsyncActive && this.registers[3] !== 0) {
            this.hsyncActive  = true;
            this.hsyncCounter = 0;
        }
    }
};


// ---------------------------------------------------------------------------
// CRTC_Type3 — CPC+ advanced ASIC (split screen, HScroll)
// ---------------------------------------------------------------------------
//
// Used in CPC 464+ and GX4000.
// Extended features beyond Type0/2:
//   - read(): exposes hardware beam-position status bits (not just register values).
//     The lower 3 bits of the selected register index are used as an operation selector,
//     returning horizontal/vertical counters and sync status flags.
//   - HScroll: vlc = (vlc_crtc + asicHScroll) & 31. The ASIC soft-scroll register shifts
//     the effective raster line, implementing smooth vertical scrolling.
//   - Split screen: when vcc<<3 | vlc_crtc matches the ASIC split-line register, maRow and
//     startAddress are redirected to the ASIC split-screen start address (SSA).
//   - renderBorder: adds the Type0 3-stage skew pipeline, plus resets HScroll at hcc==0
//     when the ASIC soft-scroll control register (SSCR) is set.
//   - updateVertical: calls _renderAsicSplit() at each character-row boundary.

/**
 * @namespace CRTC_Type3
 * @description CPC+ advanced ASIC CRTC variant — split screen and horizontal soft-scroll.
 */
const CRTC_Type3 = {

    /**
     * Per-register write masks — same as Type0 (R3 high nibble is used for VSync width).
     * @type {Uint8Array}
     */
    crtcMasks: new Uint8Array([255, 255, 255, 255, 127, 31, 127, 127, 243, 31, 127, 31, 63, 255, 63, 255, 63, 255]),

    /**
     * Selects the active register and feeds ASIC unlock on CPC+ machines.
     * @param {number} val - Address port value; bits 4–0 index R0–R17.
     */
    select(val) {
        this.selectedRegister = val & 31;
        if (this.machineType >= 4) this._feedUnlock(val);
    },

    /**
     * Writes to the selected register.
     * R7: on CRTC 3/4 VSync starts when C4 = R7 with C9 = 0 and C0 = 0. On
     * CRTC 4 (classic CPC Type 3) writing R7 with the current C4 starts VSync
     * immediately regardless of C9/C0 (CPCEC crtc_table_send case 7); on the
     * CRTC 3 of CPC+ machines the write still needs C0 = C9 = 0 (PHX outro).
     * @param {number} val - 8-bit data value.
     */
    write(val) {
        if (this.selectedRegister < 18) {
            this.registers[this.selectedRegister] = val & this.crtcMasks[this.selectedRegister];
        }
        switch (this.selectedRegister) {
            case 0: this.charWidth = this.registers[0] >>> 1; break;
            case 6: if (this.vcc === this.registers[6]) this.vdisp = true; break;
            case 7:
                if (!this.vsyncActive && this.vcc === this.registers[7]
                    && (this.machineType < 4
                        || (this.hcc_counter === 0 && this.vlc_crtc === 0))) {
                    this.vsyncActive = true;
                    this.vsc_counter = 0;
                }
                break;
            case 8: this.interlaceMode = val & 1; break;
        }
    },

    /**
     * Extended read — returns beam-position status, indexed by (selectedRegister & 7):
     *   0 → R16 high byte (light pen address)
     *   1 → R17 low byte  (light pen address)
     *   2 → Horizontal status byte:
     *         bit 5 = VSync not at end of pulse
     *         bit 4 = HSync not at end of pulse
     *         bit 3 = hcc != R2 (not at HSync position)
     *         bit 2 = hcc != R1 (not at display end)
     *         bit 1 = hcc != R0/2 (not at half-total)
     *         bit 0 = hcc == R0 (at total)
     *   3 → Vertical status byte:
     *         bit 7 = vlc_crtc == 0 (top of character row)
     *         bit 5 = vlc_crtc != R9 (not at bottom of character row)
     *   4-7 → R12, R13, R14, R15
     * @returns {number} Status or register value.
     */
    read() {
        switch (this.selectedRegister & 7) {
            case 0: return this.registers[16];
            case 1: return this.registers[17];
            case 2: {
                const vsOk = (!this.vsyncActive || this.vsc_counter !== (this.registers[3] >>> 4));
                const hsOk = (!this.hsyncActive || this.hsyncCounter !== (this.registers[3] & 15));
                return (vsOk << 5) | (hsOk << 4)
                     | ((this.hcc_counter !== this.registers[2]) << 3)
                     | ((this.hcc_counter !== this.registers[1]) << 2)
                     | ((this.hcc_counter !== (this.registers[0] >>> 1)) << 1)
                     | (this.hcc_counter === this.registers[0] ? 1 : 0);
            }
            case 3: return ((this.vlc_crtc === 0) << 7) | ((this.vlc_crtc !== this.registers[9]) << 5);
            case 4: return this.registers[12];
            case 5: return this.registers[13];
            case 6: return this.registers[14];
            case 7: return this.registers[15];
        }
    },

    /**
     * Status port read — aliases the extended read() for Type3.
     * @returns {number} Same as read().
     */
    status() { return this.read(); },

    /**
     * Advances vertical counters at end of each horizontal line.
     * Type3 calls _renderAsicSplit() at every character-row boundary to allow
     * the ASIC split-screen manager to redirect the video address when the
     * configured split line is reached.
     * R4/R5/R9 mirrors are snapshotted (same as Type0/2).
     */
    updateVertical() {
        if (this.vsyncActive) {
            this.vsc_counter = (this.vsc_counter + 1) & 15;
            if (this.vsc_counter === (this.registers[3] >>> 4)) {
                this.vsyncActive = false;
                this.vsc_counter = 0;
            }
        }
        // CRTC 3/4 compares C9 with R9 using >= (not equality): lowering R9
        // below the current C9 makes C9 wrap to 0 on the next line instead of
        // overflowing to 31 (Compendium §10.3.4.1).
        if (this.vblankActive) {
            this.vtac_counter = (this.vtac_counter + 1) & 31;
        } else if (this.vlc_crtc >= this.registers[9] && this.vcc === this.registers[4]) {
            this.vblankActive = true;
            this.vtac_counter = 0;
        }
        if (this.vblankActive && this.vtac_counter === this.registers[5]) {
            this.vblankActive = false;
            this.vlc_crtc     = 0;
            this.startAddress = (this.registers[12] << 8) | this.registers[13];
            this.vdisp        = (this.registers[6] === 0);
            if (this.vcc !== 0) {
                this.vcc = 0;
                if (this.vcc === this.registers[7] && this.vsc_counter === 0) this.vsyncActive = true;
            }
        } else if (this.vlc_crtc >= this.registers[9]) {
            this.vlc_crtc = 0;
            // CRTC 3/4: C4 is not incremented during vertical total adjust.
            if (!this.vblankActive) {
                this.vcc = (this.vcc + 1) & 127;
                if (this.vcc === this.registers[6]) this.vdisp = true;
                if (this.vcc === this.registers[7] && this.vsc_counter === 0) this.vsyncActive = true;
            }
        } else {
            this.vlc_crtc = (this.vlc_crtc + 1) & 31;
        }
        // CRTC 3/4: VSync starts when C4 = R7 on C9 = 0 (C0 = 0 at the next
        // line start), including C4 = R7 = 0 after the frame wrap
        // (Compendium §16.4.4; no re-entrance lock on Type 3/4, §16.3).
        if (!this.vsyncActive && !this.vblankActive
            && this.vcc === this.registers[7] && this.vlc_crtc === 0) {
            this.vsyncActive = true;
            this.vsc_counter = 0;
        }
        this.maRow  = this.startAddress;
        this.r4_vt  = this.registers[4];
        this.r5_vta = this.registers[5];
        this.r9_mra = this.registers[9];
        this._renderAsicSplit();
    },

    /**
     * Per-character-clock tick for Type3.
     * After the standard hcc/vcc update:
     *   - Applies ASIC HScroll: vlc = (vlc_crtc + asicHScroll) & 31.
     *   - Checks for split-screen trigger: if (vcc<<3 | vlc_crtc) == asicSplitLine,
     *     redirects maRow and startAddress to the ASIC split-screen start address.
     */
    tick() {
        if (this.registers[0] === 0) {
            // R0=0 on CRTC 3/4: C0 stays at 0 and the vertical counters are
            // not advanced until R0 becomes non-zero again (Compendium §13.5
            // and §13.8; the demo uses this as a 1 µs C0=0 hold).
            this.hcc_counter = 0;
        } else if (this.hcc_counter >= this.registers[0]) {
            // CRTC 3/4 compares C0 with R0 using >= (Compendium §10.3.4.1,
            // CPCEC crtc_table_send): lowering R0 below the current C0 must
            // wrap on the next clock instead of running to 255 (PHX outro).
            this.updateVertical();
            if ((this.registers[8] & 3) === 3) {
                this.updateVertical();
                if (this.vlc_crtc === 0 && this.vcc === this.registers[7] && this.vsc_counter === 0) {
                    this.vsyncActive = true;
                }
            }
            this.hcc_counter = 0;
            this.hdisp = false;
        } else {
            this.hcc_counter = (this.hcc_counter + 1) & 255;
            this.maRow = (this.maRow + 1) & 0x3FFF;
        }

        this.vlc = (this.vlc_crtc + this._getAsicHScroll()) & 31;

        if (this.hcc_counter === this.registers[1]) {
            this.hdisp = true;
            if (this._getAsicSplitLine() !== 0) {
                if ((this.vcc << 3 | this.vlc_crtc) === this._getAsicSplitLine()) {
                    this.maRow = this.startAddress = (this._getAsicSsaHigh() << 8) | this._getAsicSsaLow();
                }
            }
        }

        // CRTC 3/4 register I/O is delayed by one microsecond: apply the
        // operations queued by writePort during the previous tick.
        if (this._crtcIoPending.length !== 0) {
            const pending = this._crtcIoPending;
            this._crtcIoPending = [];
            for (let i = 0; i < pending.length; i += 2) {
                if (pending[i] === 0) this.select(pending[i + 1]);
                else this.write(pending[i + 1]);
            }
        }
    },

    /**
     * Updates row start address, 3-stage skew pipeline, and ASIC HScroll reset for Type3.
     * At hcc == 0: if the ASIC soft-scroll control register (SSCR) is set, returns true
     * to signal the display pipeline to reset the horizontal scroll offset.
     * R8 bits 5–4 control the skew delay (same as Type0).
     * @returns {boolean|undefined} True if ASIC HScroll should be reset this clock; undefined otherwise.
     */
    renderBorder() {
        if (this.hcc_counter === this.registers[1] && this.vlc === this.registers[9]) {
            this.startAddress = this.maRow;
        }
        this.border3 = this.border2;
        this.border2 = this.border1;
        this.border1 = this.hdisp || this.vdisp;

        if (this.hcc_counter === 0 && this._getAsicSscr() === 1) return true;

        switch (this.registers[8] & 0x30) {
            case 0x00: this.border = this.border1; break;
            case 0x10: this.border = this.border2; break;
            case 0x20: this.border = this.border3; break;
            case 0x30: this.border = true;          break;
        }
    },

    /**
     * Increments HSync counter; deasserts HSync when it reaches R3 bits 3–0.
     */
    updateHsync() {
        if (this.hsyncActive) {
            this.hsyncCounter = (this.hsyncCounter + 1) & 15;
            if (this.hsyncCounter === (this.registers[3] & 15)) this.hsyncActive = false;
        }
    },

    /**
     * Triggers HSync at hcc == R2 if not already active and R3 bits 3–0 != 0.
     */
    checkHsync() {
        if (this.hcc_counter === this.registers[2] && !this.hsyncActive && (this.registers[3] & 15) !== 0) {
            this.hsyncActive  = true;
            this.hsyncCounter = 0;
        }
    }
};
