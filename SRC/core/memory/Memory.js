"use strict";

/**
 * @module Memory
 * @description RAM management, memory banking (64 KB + up to 4 MB expansion), and ROM switching.
 *
 * CPC memory architecture:
 *   - 4 pages of 16 KB → Bank[0..3] (absolute offsets into ramData)
 *   - Lower ROM (page 0) / Upper ROM (page 3) switchable via the Gate Array
 *   - CPC 6128 / CPC+: extended banking up to 576 KB
 *   - CPC+: 4 KB ASIC RAM mapped at page 1 (0x4000–0x4FFF)
 *
 * Performance notes:
 *   - `ROM_Manager.readMemory`: Uint8Array access never returns `undefined`
 *     for in-bounds indices, so defensive checks were removed from the hot path.
 *   - `Memory_Manager.lowerRom` uses a Map instead of a sparse Array(256)
 *     because only 2–3 slots are ever populated (BASIC=0, AMSDOS=7).
 *   - `updateBanking`: bankBase is computed only inside the `case` branches
 *     that actually need it; case 0 (the default/most common path) is free.
 */

// ---------------------------------------------------------------------------
// Memory_Manager
// ---------------------------------------------------------------------------

/**
 * @namespace Memory_Manager
 * @description Manages the physical 576 KB RAM array and the 4-page banking
 * window that the Z80 sees as a flat 64 KB address space.
 */
const Memory_Manager = {

    /**
     * Active machine type (0=464, 1=664, 2=6128, 4=6128+, 5=464+).
     * Controls whether extended banking modes are available.
     * @type {number}
     */
    machineType : 2,

    /**
     * Whether a RAM expansion (512 KB or 4 MB) is installed.
     * Enables banking modes that address extra 64 KB banks.
     * @type {boolean}
     */
    ramExpansion: false,

    /**
     * Installed expansion size in KB (0 = none, 512 = Dk'tronics, 4096 = RAM7/Yarek).
     * A 4 MB card additionally decodes A10–A8 to reach 64 banks of 64 KB.
     * @type {number}
     */
    ramSizeKB: 0,

    /**
     * Injects configuration from the host application.
     * @param {Object} bus
     * @param {number} [bus.machineType]
     * @param {boolean} [bus.ramExpansion]
     * @param {number}  [bus.ramSizeKB]
     */
    link(bus) {
        if ('machineType'  in bus) this.machineType  = bus.machineType;
        if ('ramExpansion' in bus) this.ramExpansion = bus.ramExpansion;
        if ('ramSizeKB'    in bus) this.ramSizeKB    = bus.ramSizeKB;
    },

    /**
     * Full RAM buffer: 4 160 KB (4 259 840 bytes) to accommodate the base
     * 64 KB plus up to sixty-four 64 KB expansion banks (4 MB card).
     * Allocated at full size up front because GateArray keeps a reference to
     * this array for video fetches (`getRamArrayRef()`).
     * @type {Uint8Array}
     */
    ramData: new Uint8Array(65536 * 65),

    /**
     * Absolute byte offsets of the four 16 KB pages within `ramData`.
     * Bank[n] is OR-ed with the 14-bit page offset to produce the physical address.
     * @type {Int32Array}
     */
    Bank: new Int32Array(4),

    /**
     * Raw banking configuration (4 entries, mirroring the last OUT &7Fxx value).
     * @type {Int32Array}
     */
    memoryBanks: new Int32Array(4),

    /**
     * Last banking command byte written to the memory mapper port.
     * Kept so snapshots can restore the exact paging layout.
     * @type {number}
     */
    bankingRegister: 0,

    /**
     * Resets RAM to all zeros and restores the default linear banking layout.
     */
    reset() {
        this.ramData.fill(0);
        this.Bank[0] = 0;
        this.Bank[1] = 16384;
        this.Bank[2] = 32768;
        this.Bank[3] = 49152;
        this.memoryBanks.fill(0);
        this.bankingRegister = 0;
        if (typeof ROM_Manager !== 'undefined') ROM_Manager.refreshPageTables();
    },

    /**
     * Processes a Z80 OUT to the memory mapper port.
     * The value qualifies when bits 7:6 = 11; the port window depends on the
     * card (A15=0 for 512 KB, A15..A11=01111 for the extended 4 MB standard).
     * @param {number} port  - 16-bit port address.
     * @param {number} value - 8-bit data byte from the Z80.
     */
    writePort(port, value) {
        if ((value >>> 6) !== 3) return;

        if (this.ramSizeKB >= 4096) {
            // Extended standard (RAM7/Yarek): the card decodes A15..A11 = 01111
            // (ports &78xx–&7Fxx); A10–A8 hold the high bank-number bits.
            if ((port & 0xF800) === 0x7800) this.updateBanking(value, port);
        } else if ((port & 0x8000) === 0) {
            // Dk'tronics-compatible cards decode A15 = 0 only.
            this.updateBanking(value, port);
        }
    },

    /**
     * Resolves the 64 KB expansion bank selected by a banking byte.
     * Below 4 MB only bits 5:3 are used. On a 4 MB card, the high bits come
     * from A10–A8 in inverted form (port &7Fxx = block 0, &78xx = block 7).
     * @param {number} value - Banking command byte.
     * @param {number} port  - 16-bit port address the byte was written to.
     * @returns {number} Bank index (0–7, or 0–63 on a 4 MB card).
     */
    expansionBank(value, port) {
        const low = (value >>> 3) & 7;
        if (this.ramSizeKB < 4096) return low;
        return low | ((((port >>> 8) ^ 0xFF) & 7) << 3);
    },

    /**
     * Byte offset of the 64 KB expansion bank selected by a banking byte.
     *
     * A CPC 6128 / 6128+ always owns a second 64 KB bank, selected as bank 0
     * even when no expansion card is installed: it is the first 64 KB after the
     * base one, hence `bank * 65536 + 65536` in both cases. Only the bank number
     * differs (bits 5:3 of `value`, plus A10–A8 on a 4 MB card).
     * Returning 0 without an expansion card made the 6128's extra bank alias
     * the base 64 KB, so 128 KB demos (Batman, PhX) failed their RAM test.
     *
     * @param {number} value - Banking command byte.
     * @param {number} port  - Port the byte was written to (extended 4 MB banking).
     * @returns {number} Absolute byte offset within `ramData`.
     */
    expansionBase(value, port) {
        const bank = this.ramExpansion ? this.expansionBank(value, port) : 0;
        return bank * 65536 + 65536;
    },

    /**
     * Reconfigures the four Bank[] offsets according to a Gate Array banking byte.
     *
     * Modes (value & 7):
     *   0 — Standard linear: pages 0–3 map to the base 64 KB.
     *   1 — Page 3 mapped to an expansion bank; pages 0–2 stay linear.
     *   2 — All four pages mapped to a single expansion bank (64 KB block).
     *   3 — Pages 0 and 1 normal; page 1 mapped to base+48 KB, page 3 to expansion.
     *   4–7 — Page 1 mapped to a specific 16 KB slot within an expansion bank;
     *          all other pages stay at their linear positions.
     *
     * When ramExpansion is true, bits 5:3 of `value` select the low part of the
     * 64 KB bank number; on a 4 MB card A10–A8 supply its high bits (0–63).
     * The bank offset is always bank * 65536 + 65536.
     *
     * @param {number} value - Banking command byte (bits 7:6 = 11 already verified).
     * @param {number} [port] - Port the byte was written to (extended 4 MB banking).
     */
    updateBanking(value, port = 0x7F00) {
        this.bankingRegister = value & 0xFF;

        // Machine 64 Ko (sans extension) : la banque supplémentaire du 6128
        // n'est pas accessible, le mappage reste linéaire.
        if (this.ramSizeKB === 64) {
            this.Bank[0] = 0;
            this.Bank[1] = 16384;
            this.Bank[2] = 32768;
            this.Bank[3] = 49152;
            if (typeof ROM_Manager !== 'undefined') ROM_Manager.refreshPageTables();
            return;
        }

        if (this.machineType !== 2 && this.machineType !== 4 && !this.ramExpansion) return;

        switch (value & 7) {
            case 0:
                this.Bank[0] = 0;      this.Bank[1] = 16384;
                this.Bank[2] = 32768;  this.Bank[3] = 49152;
                break;
            case 1: {
                const bankBase = this.expansionBase(value, port);
                this.Bank[0] = 0;      this.Bank[1] = 16384;
                this.Bank[2] = 32768;  this.Bank[3] = bankBase | 49152;
                break;
            }
            case 2: {
                const bankBase = this.expansionBase(value, port);
                this.Bank[0] = bankBase;           this.Bank[1] = bankBase | 16384;
                this.Bank[2] = bankBase | 32768;   this.Bank[3] = bankBase | 49152;
                break;
            }
            case 3: {
                const bankBase = this.expansionBase(value, port);
                this.Bank[0] = 0;      this.Bank[1] = 49152;
                this.Bank[2] = 32768;  this.Bank[3] = bankBase | 49152;
                break;
            }
            default: {
                const bankBase = this.expansionBase(value, port);
                this.Bank[0] = 0;
                this.Bank[1] = bankBase | ((value & 3) << 14);
                this.Bank[2] = 32768;
                this.Bank[3] = 49152;
            }
        }
        if (typeof ROM_Manager !== 'undefined') ROM_Manager.refreshPageTables();
    },

    /**
     * Reads one byte from RAM at the given page and 14-bit offset.
     * @param {number} page   - Page index (0–3).
     * @param {number} offset - 14-bit offset within the page (0–16383).
     * @returns {number} 8-bit value.
     */
    readRam(page, offset) {
        return this.ramData[this.Bank[page] | offset];
    },

    /**
     * Writes one byte to RAM at the given page and 14-bit offset.
     * @param {number} page   - Page index (0–3).
     * @param {number} offset - 14-bit offset within the page (0–16383).
     * @param {number} value  - 8-bit value to write.
     */
    writeRam(page, offset, value) {
        this.ramData[this.Bank[page] | offset] = value;
    },
};


// ---------------------------------------------------------------------------
// ROM_Manager
// ---------------------------------------------------------------------------

/**
 * @namespace ROM_Manager
 * @description Manages lower ROM (OS), upper ROM (BASIC/AMSDOS/expansions),
 * CPC+ cartridge ROM slots, and the Gate Array ROM enable flags.
 *
 * ROM data is injected via {@link ROM_Manager.loadLowerRom} and
 * {@link ROM_Manager.loadUpperRom} — this module has no knowledge of
 * the network or filesystem.
 */
const ROM_FF_PAGE = new Uint8Array(16384).fill(0xFF);

const ROM_Manager = {

    /** @type {Function|null} Notifies the Gate Array of a ROM config change. */
    _updatePaletteRom: null,
    /** @type {Function|null} Reads a byte from the ASIC RAM region. */
    _readAsic        : null,
    /** @type {Function|null} Writes a byte to the ASIC RAM region. */
    _writeAsic       : null,

    /** @type {number} */
    machineType : 2,
    /** @type {boolean} */
    ramExpansion: false,

    /**
     * Injects external dependencies.
     * @param {Object} bus
     * @param {number}   [bus.machineType]
     * @param {boolean}  [bus.ramExpansion]
     * @param {Function} [bus.updatePaletteRom]
     * @param {Function} [bus.readAsic]
     * @param {Function} [bus.writeAsic]
     */
    link(bus) {
        if ('machineType'      in bus) this.machineType        = bus.machineType;
        if ('ramExpansion'     in bus) this.ramExpansion       = bus.ramExpansion;
        if (bus.updatePaletteRom)      this._updatePaletteRom  = bus.updatePaletteRom;
        if (bus.readAsic)              this._readAsic           = bus.readAsic;
        if (bus.writeAsic)             this._writeAsic          = bus.writeAsic;
        this.refreshPageTables();
    },

    /**
     * Upper-ROM data indexed by slot number.
     * A Map is used because only 2–3 slots are populated (0=BASIC, 7=AMSDOS),
     * avoiding 256 wasted `undefined` entries from a sparse Array.
     * @type {Map<number, Uint8Array>}
     */
    lowerRom: new Map(),

    /**
     * Array of 32 upper ROM slots for CPC+ cartridges.
     * Indexed by ROM number (0–31); null = slot empty.
     * @type {(Uint8Array|null)[]}
     */
    upperRoms: new Array(32),

    /** Currently selected upper ROM slot index (0–31). @type {number} */
    selectedUpperRom: 0,
    /** Whether the upper ROM (page 3) is visible to the Z80. @type {boolean} */
    upperRomEnabled : true,
    /** Whether the lower ROM (page 0) is visible to the Z80. @type {boolean} */
    lowerRomEnabled : true,
    /** Page mapping for the lower ROM (0 = page 0, 1 = page 1, etc.). @type {number} */
    romMapping      : 0,
    /** Whether the CPC+ ASIC RAM is mapped over page 1. @type {boolean} */
    asicRamEnabled  : false,
    /**
     * Last CPC+ cartridge select byte written, kept so snapshots can restore
     * the exact cartridge bank and page mapping.
     * @type {number}
     */
    asicRomSelect   : 0,
    /** Binary data of the currently active lower ROM. @type {Uint8Array|null} */
    currentLowerRom : null,
    /** Binary data of the currently active upper ROM. @type {Uint8Array|null} */
    currentUpperRom : null,
    /**
     * Last Gate Array ROM configuration byte written (ROM enable flags +
     * screen mode). Kept so snapshots can restore the exact value.
     * @type {number}
     */
    configRegister  : 0,

    /**
     * Cached page tables for the Z80 memory hot path.
     * rdArr[p] / rdBase[p] describe how page p is read; wrArr[p] / wrBase[p]
     * describe writes. A null array means the CPC+ ASIC callback is used.
     * Rebuilt whenever banking, ROM enables or ROM selection changes.
     * @type {(Uint8Array|null)[]}
     */
    rdArr: [null, null, null, null],
    /** @type {Int32Array} */ rdBase: new Int32Array(4),
    /** @type {(Uint8Array|null)[]} */
    wrArr: [null, null, null, null],
    /** @type {Int32Array} */ wrBase: new Int32Array(4),

    /**
     * Rebuilds the four-page read/write lookup tables from the current ROM
     * enables, ROM selection, ASIC RAM flag and RAM banking offsets.
     */
    refreshPageTables() {
        const ram  = Memory_Manager.ramData;
        const bank = Memory_Manager.Bank;
        const rdArr = this.rdArr, rdBase = this.rdBase;
        const wrArr = this.wrArr, wrBase = this.wrBase;

        for (let p = 0; p < 4; p++) {
            rdArr[p] = ram; rdBase[p] = bank[p];
            wrArr[p] = ram; wrBase[p] = bank[p];
        }
        // Lowest priority first so the order matches the old if-chain:
        // ASIC RAM < lower ROM < upper ROM for reads.
        if (this.asicRamEnabled) {
            rdArr[1] = null; wrArr[1] = null;
        }
        if (this.lowerRomEnabled) {
            const p = this.romMapping;
            if (p >= 0 && p < 4) {
                rdArr[p] = this.currentLowerRom || ROM_FF_PAGE;
                rdBase[p] = 0;
            }
        }
        if (this.upperRomEnabled) {
            rdArr[3] = this.currentUpperRom || ROM_FF_PAGE;
            rdBase[3] = 0;
        }
    },

    /**
     * Loads the lower (OS) ROM image.
     * @param {Uint8Array} data - ROM binary contents.
     */
    loadLowerRom(data) {
        this.currentLowerRom = data;
        this.refreshPageTables();
    },

    /**
     * Loads an upper ROM image into the given slot.
     * @param {number}    slot - Slot number (0 = BASIC, 7 = AMSDOS, …).
     * @param {Uint8Array} data - ROM binary contents.
     */
    loadUpperRom(slot, data) {
        // Both containers are kept in sync: classic CPCs read the ROM slots from
        // `lowerRom` (a Map), while CPC+ models read `upperRoms` (the array
        // also filled by the CPR cartridge parser). Writing only one of them made
        // the 6128+ boot with no BASIC ROM.
        this.lowerRom.set(slot, data);
        this.upperRoms[slot & 31] = data;
        this.refreshPageTables();
    },

    /**
     * Activates the ROMs that were previously loaded.
     * Calls {@link ROM_Manager.selectRom} with the currently selected slot.
     */
    loadROMs() {
        this.selectRom(this.selectedUpperRom);
    },

    /**
     * Resets ROM manager state to power-on defaults.
     * Does not clear the loaded ROM data.
     */
    reset() {
        this.selectedUpperRom   = 0;
        this.upperRomEnabled    = true;
        this.lowerRomEnabled    = true;
        this.romMapping         = 0;
        this.asicRamEnabled     = false;
                this.asicRomSelect      = 0;
        this.configRegister     = 0;
        this.refreshPageTables();
    },

    /**
     * Processes a Z80 OUT to the ROM select port (A13=0).
     * @param {number} port  - 16-bit port address.
     * @param {number} value - Upper ROM slot index (0–31).
     */
    writePort(port, value) {
        if ((port & 0x2000) === 0) {
            this.selectRom(value);
        }
    },

    /**
     * Selects the lower ROM slot for a CPC+ cartridge (CPR format).
     * Bits 2:0 of `slot` index the cartridge ROM bank.
     * Bits 4:3 of `slot` control the page mapping mode;
     * mapping 3 enables ASIC RAM in place of the lower ROM.
     * @param {number} slot - Cartridge slot identifier byte.
     */
    selectAsicRom(slot) {
        this.asicRomSelect   = slot & 0xFF;
        this.currentLowerRom = this.upperRoms[slot & 7];
        this.romMapping      = (slot >>> 3) & 3;

        if (this.romMapping === 3) {
            this.romMapping     = 0;
            this.asicRamEnabled = true;
        } else {
            this.asicRamEnabled = false;
        }
        this.refreshPageTables();
    },

    /**
     * Updates ROM enable flags from a Gate Array control byte.
     * Bits 3:2 of `value` disable upper/lower ROM respectively when set.
     * @param {number} value - Gate Array ROM config byte.
     */
    updateRomConfig(value) {
        this.configRegister = value & 0xFF;
        this._updatePaletteRom(value & 3);
        this.upperRomEnabled = (value & 0x08) === 0;
        this.lowerRomEnabled = (value & 0x04) === 0;
        this.refreshPageTables();
    },

    /**
     * Selects the active upper ROM.
     * On classic CPC: slot 7 = AMSDOS, any other slot = BASIC (slot 0).
     * On CPC+ (machineType ≥ 4): the logical ROM number is translated to a
     * cartridge page (0 → 1 for BASIC, 7 → 3 for AMSDOS, bit 7 → physical page).
     * @param {number} slot - Logical ROM number (0–255).
     */
    selectRom(slot) {
        this.selectedUpperRom = slot;

        if (this.machineType >= 4) {
            // CPC+ ROM-select translation for the system cartridge:
            //   logical 7 (AMSDOS) -> physical page 3
            //   bit 7 set          -> physical page slot & 31
            //   any other logical  -> physical page 1 (BASIC)
            const page = (slot & 0x80) ? (slot & 31)
                       : (slot === 7   ? 3
                       : 1);
            this.currentUpperRom = this.upperRoms[page] || null;
        } else {
            this.currentUpperRom = this.lowerRom.get(slot === 7 ? 7 : 0) || null;
        }
        this.refreshPageTables();
    },

    /**
     * Reads one byte from the Z80 address space, applying ROM overlays.
     *
     * Priority (highest to lowest):
     *   1. Upper ROM (page 3) when `upperRomEnabled`.
     *   2. Lower ROM (page `romMapping`) when `lowerRomEnabled`.
     *   3. ASIC RAM (page 1) when `asicRamEnabled`.
     *   4. Physical RAM via Memory_Manager.
     *
     * Returns 0xFF when a ROM slot is enabled but contains no data,
     * matching real hardware floating-bus behaviour.
     *
     * @param {number} addr - 16-bit Z80 address.
     * @returns {number} 8-bit value.
     */
    readMemory(addr) {
        const page = (addr >>> 14) & 3;
        const arr  = this.rdArr[page];
        const off  = addr & 0x3FFF;
        if (arr !== null) return arr[this.rdBase[page] | off];
        return this._readAsic(off);
    },

    /**
     * Writes one byte to the Z80 address space.
     * When ASIC RAM is mapped over page 1, writes are redirected there;
     * otherwise the write goes to physical RAM.
     * ROMs are read-only and silently ignore writes.
     * @param {number} addr  - 16-bit Z80 address.
     * @param {number} value - 8-bit value to write.
     */
    writeMemory(addr, value) {
        const page = (addr >>> 14) & 3;
        const arr  = this.wrArr[page];
        const off  = addr & 0x3FFF;
        if (arr !== null) arr[this.wrBase[page] | off] = value;
        else this._writeAsic(off, value);
    },
};
