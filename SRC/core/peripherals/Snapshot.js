/**
 * @module Snapshot
 * @description SNA snapshot format parser/serialiser and snapshot manager.
 *
 * Covers:
 *   - SNA_Parser       — parses .SNA files (v1, v2, v3 / CPC+) and serialises to v2
 *   - Snapshot_Manager — loads SNA from raw files or ZIP archives; handles capture
 *   - DOM bindings     — delegated to UI_Manager.bindSnapshot()
 *
 * SNA format summary:
 *   v1: 256-byte header + 64 KB RAM dump
 *   v2: v1 + Machine_Type field + optional chunks
 *   v3: v2 + FDC / CRTC / ASIC state + extended counters + optional chunks
 *   Chunks follow the RAM at offset 256+dumpSize. Parsed chunks:
 *     - "CPC+"          — CPC+ ASIC / DMA state
 *     - "MEM0".."MEM8"  — 64 KB RAM banks, RLE-compressed (0xE5 control byte)
 *
 * Compressed v3 snapshots store 0 in the memory-dump-size field and keep all
 * RAM in MEMn chunks; each bank is 64 KB once decompressed.
 *
 * Global dependencies: Emulator_Core, launch_debugger, JSZip
 */

"use strict";

/**
 * @namespace SNA_Parser
 * @description Parses and serialises Amstrad CPC .SNA snapshot files.
 *
 * The SNA file layout:
 *   Offset   0 –   7  Magic "MV - SNA"
 *   Offset  16       Version (1, 2, or 3)
 *   Offset  17 –  45  Z80 CPU registers
 *   Offset  46 –  63  Gate Array palette (selected pen + 17 hardware colour values)
 *   Offset  64        GA ROM config register
 *   Offset  65        Memory banking register
 *   Offset  66        CRTC selected register
 *   Offset  67 –  84  CRTC R0–R17
 *   Offset  85        Selected upper ROM slot
 *   Offset  86 –  88  PPI Port A / B / C
 *   Offset  89        PPI control byte
 *   Offset  90        PSG selected register
 *   Offset  91 – 106  PSG R0–R15
 *   Offset 107 – 108  Dump size in KB (little-endian)
 *   Offset 109        Machine_Type (v2/v3 only)
 *   Offset 256+       RAM dump, then optional chunks
 */
const SNA_Parser = {

    /**
     * RAM size described by the last SNA read or written, in bytes
     * (64 K, 128 K…). Used by the cumulative disassembler to know how far
     * memory belongs to the program.
     * @type {number}
     */
    dumpSizeBytes: 0,

    /**
     * Parses a SNA file and restores the full emulator state.
     * Validates the magic string and version, then restores CPU registers,
     * Gate Array, CRTC, Memory, PPI, PSG, and RAM in sequence.
     * For v3, also restores FDC, CRTC counters, sync flags, and Gate Array state.
     * Optional chunks (e.g. "CPC+") are parsed at the end.
     * @param {Uint8Array} data - Full SNA file bytes.
     */
    parseFile(data) {
        if (bytesToString(data, 0, 8) !== "MV - SNA") {
            alert("[SNA Parser] Error: Invalid SNA id");
        }

        const version = data[16];
        if (version !== 1 && version !== 2 && version !== 3) {
            alert("[SNA Parser] Error: Invalid snapshot version");
        }

        if ((version === 2 && data[109] > 5) || (version === 3 && data[109] > 6)) {
            alert(`[SNA Parser] Error: CPC model unrecognized in snapshot v${version}`);
        } else {
            Machine_Type = (version === 2 || version === 3) ? data[109] : 2;
        }

        // Z80 registers — layout r8: [C=0, B=1, E=2, D=3, L=4, H=5, F=6, A=7]
        CPU_Z80.r8[6] = data[17]; // F
        CPU_Z80.r8[7] = data[18]; // A
        CPU_Z80.r8[0] = data[19]; // C
        CPU_Z80.r8[1] = data[20]; // B
        CPU_Z80.r8[2] = data[21]; // E
        CPU_Z80.r8[3] = data[22]; // D
        CPU_Z80.r8[4] = data[23]; // L
        CPU_Z80.r8[5] = data[24]; // H
        CPU_Z80.regR  = data[25];
        CPU_Z80.regI  = data[26];
        CPU_Z80.iff1  = data[27];
        CPU_Z80.iff2  = data[28];
        CPU_Z80.idxRegs[0] = read16bitLE(data, 29); // IX
        CPU_Z80.idxRegs[1] = read16bitLE(data, 31); // IY
        CPU_Z80.regSP       = read16bitLE(data, 33);
        CPU_Z80.regPC       = read16bitLE(data, 35);
        CPU_Z80.regIM       = data[37];

        // Alternate register set — same layout as r8
        CPU_Z80.alt8[6] = data[38]; // F'
        CPU_Z80.alt8[7] = data[39]; // A'
        CPU_Z80.alt8[0] = data[40]; // C'
        CPU_Z80.alt8[1] = data[41]; // B'
        CPU_Z80.alt8[2] = data[42]; // E'
        CPU_Z80.alt8[3] = data[43]; // D'
        CPU_Z80.alt8[4] = data[44]; // L'
        CPU_Z80.alt8[5] = data[45]; // H'

        // Gate Array — palette. Values above 31 are not hardware colour
        // indexes (CPC+ ASIC pens) and would leave the pen colour undefined;
        // they are skipped and restored later by the "CPC+" chunk.
        Palette_Colors.selectedPen = data[46];
        for (let i = 0; i <= 16; i++) {
            if (data[47 + i] <= 31) Palette_Colors.setHardwareColor(i, data[47 + i]);
        }
        ROM_Manager.updateRomConfig(data[64]);
        Palette_Colors.applyPaletteMode();

        // Memory banking
        Memory_Manager.updateBanking(data[65]);

        // CRTC — write all R0–R17 through the CRTC write path to trigger side effects
        for (let i = 0; i <= 17; i++) { CRTC_Manager.select(i); CRTC_Manager.write(data[67 + i]); }
        CRTC_Manager.selectedRegister = data[66];
        CRTC_Manager.r4_vt    = CRTC_Manager.registers[4];
        CRTC_Manager.r5_vta   = CRTC_Manager.registers[5];
        CRTC_Manager.r9_mra   = CRTC_Manager.registers[9];

        // ROMs and PPI — the control word is applied first because it clears
        // the port latches; the stored port values are restored afterwards.
        // Unimplemented mode bits (group A bits 6:5, group B bit 2) are masked
        // out: snapshots from other emulators may store arbitrary values there,
        // and restoring one must not raise a "PPI mode not implemented" error.
        ROM_Manager.selectedUpperRom = data[85];
        if (data[89] >>> 7) {
            PPI_8255.writeControlPPI(data[89] & 0x9B);
        } else {
            PPI_8255.dirA = 0; PPI_8255.dirB = 1;
            PPI_8255.dirCLower = 0; PPI_8255.dirCUpper = 0;
            PPI_8255.modeA = 0; PPI_8255.modeB = 0;
        }
        PPI_8255.portA = data[86];
        PPI_8255.portB = data[87];
        PPI_8255.portC = data[88];

        // PSG AY-3-8910
        for (let i = 0; i <= 15; i++) {
            PSG_Sound_AY38910.selectRegisterPSG(i);
            PSG_Sound_AY38910.writeRegisterPSG(data[91 + i]);
        }
        PSG_Sound_AY38910.selectRegisterPSG(data[90]);

        // RAM dump — v3 compressed snapshots write 0 here and carry the RAM
        // in MEM0..MEM8 chunks instead (parsed below).
        const dumpSizeKb = read16bitLE(data, 107);
        if (dumpSizeKb % 64 !== 0 || dumpSizeKb > 576
            || (dumpSizeKb === 0 && version !== 3)) {
            alert("[SNA Parser] Error: Invalid dumpsize");
        }
        const ramBytes = 1024 * dumpSizeKb;
        this.dumpSizeBytes = ramBytes;
        if (ramBytes > 0) {
            const available = Math.max(0, Math.min(ramBytes, data.length - 256));
            if (available < ramBytes) {
                console.warn(`[SNA Parser] RAM dump truncated: ${available}/${ramBytes} bytes`);
            }
            for (let i = 0; i < available; i++) Memory_Manager.ramData[i] = data[256 + i];
        }

        // v3 extended state — FDC, CRTC counters, sync flags, Gate Array
        if (version === 3) {
            Floppy_Controller_FDC.motorOn    = data[156] !== 0;
            Floppy_Drive_A.trackId           = data[157];
            Floppy_Drive_B.trackId           = data[158];

            CRTC_Manager.hcc_counter  = data[169];
            CRTC_Manager.vcc          = data[171];
            CRTC_Manager.vlc_crtc     = data[172];
            CRTC_Manager.vtac_counter = data[173];
            CRTC_Manager.hsyncCounter = data[174];
            Palette_Colors.hsyncCounter = CRTC_Manager.hsyncCounter;
            CRTC_Manager.vsc_counter  = data[175];

            const syncFlags = data[176];
            CRTC_Manager.vsyncActive  = Palette_Colors.vsyncActive  = !!(syncFlags & 1);
            CRTC_Manager.hsyncActive  = Palette_Colors.hsyncActive  = !!(syncFlags & 2);
            CRTC_Manager.vblankActive = !!(syncFlags & 0x80);
            if (CRTC_Manager.vsyncActive) Palette_Colors.interruptDelay = 2 - data[178];

            // Recompute the current CRTC address from the restored register values
            CRTC_Manager.startAddress = ((CRTC_Manager.registers[12] & 63) << 8 | CRTC_Manager.registers[13])
                                       + CRTC_Manager.vcc * CRTC_Manager.registers[1];
            CRTC_Manager.maRow        = CRTC_Manager.startAddress + CRTC_Manager.hcc_counter;

            Palette_Colors.scanlineCounter = data[179];
            Palette_Colors.gaIntStatus     = data[181];
        }

        // Optional chunks following the RAM dump
        let chunkOffset = 256 + ramBytes;
        while (chunkOffset + 8 <= data.length) {
            const consumed = this.parseSnaChunk(data, chunkOffset);
            if (consumed < 8) break;
            chunkOffset += consumed;
        }
    },

    /**
     * Serialises the current emulator state to a SNA byte stream (v2 by default).
     * Produces a 256-byte header followed by either 64 KB or 128 KB of RAM.
     * The layout mirrors parseFile() — same offsets, opposite direction.
     * With `{ version: 3 }` it also writes the v3 extended fields (CRTC
     * counters, sync flags, drive track ids) used by input replay snapshots.
     * @param {{version?: number}} [options] - Serialisation options.
     * @returns {Uint8Array|null} SNA file bytes, or null if serialisation failed.
     */
    saveFile(options) {
        try {
            const version = (options && options.version === 3) ? 3 : 2;
            const dumpSizeKb  = (Memory_Manager.ramData.length >= 131072) ? 128 : 64;
            const dumpSizeB   = dumpSizeKb * 1024;
            this.dumpSizeBytes = dumpSizeB;
            const plusChunk   = (typeof Machine_Type !== 'undefined' && Machine_Type >= 4)
                ? this.buildPlusChunk() : null;
            const sna         = new Uint8Array(256 + dumpSizeB + (plusChunk ? plusChunk.length : 0));
            const dv          = new DataView(sna.buffer);

            // Signature and version
            const sig = "MV - SNA";
            for (let i = 0; i < 8; i++) sna[i] = sig.charCodeAt(i);
            sna[16] = version;

            // Z80 registers
            sna[17] = CPU_Z80.r8[6]; sna[18] = CPU_Z80.r8[7];
            sna[19] = CPU_Z80.r8[0]; sna[20] = CPU_Z80.r8[1];
            sna[21] = CPU_Z80.r8[2]; sna[22] = CPU_Z80.r8[3];
            sna[23] = CPU_Z80.r8[4]; sna[24] = CPU_Z80.r8[5];
            sna[25] = CPU_Z80.regR   & 0xFF;
            sna[26] = CPU_Z80.regI   & 0xFF;
            sna[27] = CPU_Z80.iff1   & 0xFF;
            sna[28] = CPU_Z80.iff2   & 0xFF;
            dv.setUint16(29, CPU_Z80.idxRegs[0], true);
            dv.setUint16(31, CPU_Z80.idxRegs[1], true);
            dv.setUint16(33, CPU_Z80.regSP,       true);
            dv.setUint16(35, CPU_Z80.regPC,       true);
            sna[37] = CPU_Z80.regIM  & 0xFF;

            // Alternate registers
            sna[38] = CPU_Z80.alt8[6]; sna[39] = CPU_Z80.alt8[7];
            sna[40] = CPU_Z80.alt8[0]; sna[41] = CPU_Z80.alt8[1];
            sna[42] = CPU_Z80.alt8[2]; sna[43] = CPU_Z80.alt8[3];
            sna[44] = CPU_Z80.alt8[4]; sna[45] = CPU_Z80.alt8[5];

            // Gate Array — selected pen and hardware colour values.
            // CPC+ ASIC pens keep -1 in hwColorValues; only a valid 0–31
            // hardware colour index is written to the header — the real CPC+
            // palette is carried by the "CPC+" chunk instead.
            sna[46] = Palette_Colors.selectedPen & 0xFF;
            for (let i = 0; i <= 16; i++) {
                const v = Palette_Colors.hwColorValues[i];
                sna[47 + i] = (v >= 0 && v <= 31) ? v : 0;
            }

            // GA ROM config and memory banking registers — the raw bytes last
            // written by the program, so paging and ROM visibility round-trip.
            sna[64] = ROM_Manager.configRegister & 0xFF;
            sna[65] = Memory_Manager.bankingRegister & 0xFF;

            // CRTC registers
            sna[66] = CRTC_Manager.selectedRegister & 0xFF;
            for (let i = 0; i <= 17; i++) {
                sna[67 + i] = (CRTC_Manager.registers[i] !== undefined)
                    ? (CRTC_Manager.registers[i] & 0xFF) : 0;
            }

            // ROMs and PPI
            sna[85] = ROM_Manager.selectedUpperRom & 0xFF;
            sna[86] = PPI_8255.portA & 0xFF;
            sna[87] = PPI_8255.portB & 0xFF;
            sna[88] = PPI_8255.portC & 0xFF;

            // PPI control byte — bit 7=1: mode control word.
            // Encoded exactly as writeControlPPI() decodes it:
            // 1 [modeA:2] [dirA] [dirCLower] [modeB] [dirB] [dirCUpper]
            // Group A/B modes are kept at 0: they are not implemented on CPC,
            // and replaying a non-zero mode would raise an error on restore.
            sna[89] = 0x80
                | ((PPI_8255.dirA      & 0x01) << 4)
                | ((PPI_8255.dirCLower & 0x01) << 3)
                | ((PPI_8255.dirB      & 0x01) << 1)
                |  (PPI_8255.dirCUpper & 0x01);

            // PSG AY-3-8910
            // The AY-3-8910 keeps its state under Regs_Main / Sel_Reg_Index
            // (kept as aliases for older callers that read `registers`).
            const psgRegs = PSG_Sound_AY38910.Regs_Main || PSG_Sound_AY38910.registers;
            sna[90] = (PSG_Sound_AY38910.Sel_Reg_Index ?? PSG_Sound_AY38910.selectedRegister ?? 0) & 0xFF;
            for (let i = 0; i <= 15; i++) {
                sna[91 + i] = (psgRegs && psgRegs[i] !== undefined) ? (psgRegs[i] & 0xFF) : 0;
            }

            // Dump size and machine type
            dv.setUint16(107, dumpSizeKb, true);
            sna[109] = (typeof Machine_Type !== 'undefined') ? (Machine_Type & 0xFF) : 2;

            // v3 extended state — read back by parseFile() when version === 3.
            if (version === 3) {
                sna[156] = Floppy_Controller_FDC.motorOn ? 1 : 0;
                sna[157] = Floppy_Drive_A.trackId & 0xFF;
                sna[158] = Floppy_Drive_B.trackId & 0xFF;
                sna[169] = CRTC_Manager.hcc_counter & 0xFF;
                sna[171] = CRTC_Manager.vcc & 0xFF;
                sna[172] = CRTC_Manager.vlc_crtc & 0xFF;
                sna[173] = CRTC_Manager.vtac_counter & 0xFF;
                sna[174] = CRTC_Manager.hsyncCounter & 0xFF;
                sna[175] = CRTC_Manager.vsc_counter & 0xFF;
                sna[176] = (Palette_Colors.vsyncActive ? 1 : 0)
                         | (Palette_Colors.hsyncActive ? 2 : 0)
                         | (CRTC_Manager.vblankActive ? 0x80 : 0);
                if (Palette_Colors.vsyncActive) {
                    sna[178] = (2 - (Palette_Colors.interruptDelay & 3)) & 0xFF;
                }
                sna[179] = Palette_Colors.scanlineCounter & 0xFF;
                sna[181] = Palette_Colors.gaIntStatus & 0xFF;
            }

            // RAM dump, then the optional "CPC+" chunk
            sna.set(Memory_Manager.ramData.subarray(0, dumpSizeB), 256);
            if (plusChunk) sna.set(plusChunk, 256 + dumpSizeB);

            return sna;

        } catch (err) {
            console.error('[SNA_Parser.saveFile] Error:', err);
            alert('Error capturing snapshot: ' + err.message);
            return null;
        }
    },

    /**
     * Serialises the CPC+ ASIC state as a "CPC+" SNA chunk.
     * The payload mirrors what parseSnaChunk() consumes, so a snapshot taken
     * on a CPC+ restores its ASIC palette, sprites, registers and DMA state.
     * Without it, restoring a CPC+ snapshot loses the 12-bit palette (the
     * screen stays black) because the v2 header only carries GA colours.
     * @returns {Uint8Array} Chunk header ("CPC+", 32-bit LE size) + payload.
     */
    buildPlusChunk() {
        const payload = new Uint8Array(2840);
        let pos = 0;

        // Sprite pixel data: 4096 nibbles packed two per byte (0x0000–0x0FFF)
        for (let i = 0; i < 2048; i++) {
            payload[pos++] = (ASIC_Manager.read(2 * i) << 4) | ASIC_Manager.read(2 * i + 1);
        }

        // Sprite attributes: 16 sprites × 5 words × 8 bytes (4 used, 4 padding)
        let asicAddr = 0x2000;
        for (let s = 0; s < 16; s++) {
            for (let w = 0; w < 5; w++) {
                for (let k = 0; k < 4; k++) payload[pos++] = ASIC_Manager.read(asicAddr + k);
                pos += 4;
                asicAddr += 8;
            }
        }

        // ASIC palette: 32 colours × 2 bytes, then pens 0–15 again because the
        // 96-byte block spans 0x2400–0x245F and wraps onto those pens.
        const paletteStart = pos;
        for (let i = 0; i < 32; i++) {
            payload[pos++] = ASIC_Manager.read(0x2400 + 2 * i);
            payload[pos++] = ASIC_Manager.read(0x2401 + 2 * i);
        }
        payload.set(payload.subarray(paletteStart, paletteStart + 32), pos);
        pos += 32;

        // General registers 0x2800–0x2805
        for (let addr = 0x2800; addr <= 0x2805; addr++) payload[pos++] = ASIC_Manager.read(addr);

        // Lower-ROM select byte, then padding
        payload[pos++] = ROM_Manager.asicRomSelect & 0xFF;
        pos++;

        // Unused registers 0x2808–0x280F
        pos += 8;

        // DMA channel registers (3 × 4 bytes: pointer low/high, prescaler, pad)
        let dmaBase = 0x2C00;
        for (let ch = 0; ch < 3; ch++) {
            payload[pos++] = ASIC_Manager.read(dmaBase);
            payload[pos++] = ASIC_Manager.read(dmaBase + 1);
            payload[pos++] = ASIC_Manager.read(dmaBase + 2);
            pos++;
            dmaBase += 4;
        }
        pos += 3;

        // DMA status/control, then per-channel runtime state
        payload[pos++] = ASIC_DMA_Controller.statusControl & 0xFF;
        for (let ch = 0; ch <= 2; ch++) {
            const c = ASIC_DMA_Controller.channels[ch];
            payload[pos++] = c.loopCount & 0xFF;
            payload[pos++] = (c.loopCount >>> 8) & 0xFF;
            payload[pos++] = c.loopStart & 0xFF;
            payload[pos++] = (c.loopStart >>> 8) & 0xFF;
            payload[pos++] = c.pauseValue & 0xFF;
            payload[pos++] = (c.pauseValue >>> 8) & 0xFF;
            payload[pos++] = c.prescalerCurrent & 0xFF;
        }
        pos++;

        // ASIC lock state, encoded as parseSnaChunk() decodes it (0 = locked),
        // and unlock-sequence position (the parser subtracts 2).
        payload[pos++] = ASIC_Manager.asicLocked ? 0 : 1;
        payload[pos++] = (ASIC_Manager.asicUnlockState + 2) & 0xFF;

        const chunk = new Uint8Array(8 + payload.length);
        const sig   = "CPC+";
        for (let i = 0; i < 4; i++) chunk[i] = sig.charCodeAt(i);
        new DataView(chunk.buffer).setUint32(4, payload.length, true);
        chunk.set(payload, 8);
        return chunk;
    },

    /**
     * Parses one optional SNA chunk starting at `offset` in `data`.
     * "CPC+" and "MEM0".."MEM8" chunks are handled; unknown chunks are
     * logged and skipped.
     *
     * "CPC+" chunk layout:
     *   2048 bytes   — ASIC palette (4-bit pairs packed into bytes)
     *   16 × 40 bytes — sprite attribute blocks (5 words × 4 bytes each)
     *   96 bytes     — ASIC palette registers 0x2400–0x245F
     *   6 bytes      — ASIC general registers 0x2800–0x2805
     *   2 bytes      — ASIC ROM select + 1 padding byte
     *   8 bytes      — registers 0x2808–0x280F (skipped)
     *   12 bytes     — DMA channel registers (3 × 3 bytes + 1 padding)
     *   3 bytes      — DMA channel padding
     *   1 byte       — ASIC DMA status/control
     *   21 bytes     — DMA channel runtime state (3 × 7 bytes)
     *   1 byte       — ASIC lock state (0 = unlocked)
     *   1 byte       — ASIC unlock state machine position
     *
     * "MEM0".."MEM8" chunks each hold one 64 KB RAM bank compressed with a
     * simple RLE scheme (see decodeRle). They take priority over the flat RAM
     * dump, and their presence is what allows the dump-size field to be 0.
     *
     * @param {Uint8Array} data   - Full SNA file bytes.
     * @param {number}     offset - Byte offset of the chunk header in data.
     * @returns {number} Total bytes consumed: chunk payload size + 8 (header).
     */
    parseSnaChunk(data, offset) {
        const chunkId   = bytesToString(data, offset, 4);
        const chunkSize = read32bitLE(data, offset + 4);
        let   pos       = offset + 8;

        if (/^MEM[0-8]$/.test(chunkId)) {
            const bank = chunkId.charCodeAt(3) - 0x30;
            const base = bank * 0x10000;
            if (base + 0x10000 > Memory_Manager.ramData.length) {
                console.warn(`[SNA Parser] MEM chunk ${chunkId} outside RAM`);
            } else if (chunkSize === 0x10000) {
                // Bank stored raw: the compressor gave up on it (RASM, CPCEC).
                const available = Math.max(0, Math.min(0x10000, data.length - pos));
                Memory_Manager.ramData.set(data.subarray(pos, pos + available), base);
                if (available < 0x10000) {
                    console.warn(`[SNA Parser] MEM chunk ${chunkId}: ${available}/65536 raw bytes`);
                }
                this.dumpSizeBytes = Math.max(this.dumpSizeBytes, base + 0x10000);
            } else {
                const written = this.decodeRle(data, pos, chunkSize,
                                               Memory_Manager.ramData, base, 0x10000);
                if (written < 0x10000) {
                    console.warn(`[SNA Parser] MEM chunk ${chunkId}: ${written}/65536 bytes`);
                }
                this.dumpSizeBytes = Math.max(this.dumpSizeBytes, base + 0x10000);
            }
            return chunkSize + 8;
        }

        if (chunkId === "CPC+") {
            for (let i = 0; i < 2048; i++) {
                ASIC_Manager.write(2 * i,     data[pos] >>> 4);
                ASIC_Manager.write(2 * i + 1, data[pos] & 0x0F);
                pos++;
            }

            let asicAddr = 0x2000;
            for (let s = 0; s < 16; s++) {
                for (let w = 0; w < 5; w++) {
                    ASIC_Manager.write(asicAddr,     data[pos]);
                    ASIC_Manager.write(asicAddr + 1, data[pos + 1]);
                    ASIC_Manager.write(asicAddr + 2, data[pos + 2]);
                    ASIC_Manager.write(asicAddr + 3, data[pos + 3]);
                    asicAddr += 8; pos += 8;
                }
            }

            for (let addr = 0x2400; addr <= 0x245F; addr++) {
                ASIC_Manager.write(addr, data[pos]);
                Palette_Colors.applyQueuedColor();
                pos++;
            }
            for (let addr = 0x2800; addr <= 0x2805; addr++) {
                ASIC_Manager.write(addr, data[pos]);
                pos++;
            }

            ROM_Manager.selectAsicRom(data[pos]); pos += 2;

            for (let addr = 0x2808; addr <= 0x280F; addr++) pos++;

            let dmaBase = 0x2C00;
            for (let ch = 0; ch < 3; ch++) {
                ASIC_Manager.write(dmaBase,     data[pos]);
                ASIC_Manager.write(dmaBase + 1, data[pos + 1]);
                ASIC_Manager.write(dmaBase + 2, data[pos + 2]);
                dmaBase += 4; pos += 4;
            }
            pos += 3;

            ASIC_DMA_Controller.statusControl = data[pos]; pos++;
            for (let ch = 0; ch <= 2; ch++) {
                ASIC_DMA_Controller.channels[ch].loopCount        = read16bitLE(data, pos);
                ASIC_DMA_Controller.channels[ch].loopStart        = read16bitLE(data, pos + 2);
                ASIC_DMA_Controller.channels[ch].pauseValue       = read16bitLE(data, pos + 4);
                ASIC_DMA_Controller.channels[ch].prescalerCurrent = data[pos + 6];
                pos += 7;
            }
            pos++;

            ASIC_Manager.asicLocked = (data[pos] === 0); pos++;
            if (data[pos] <= 16) ASIC_Manager.asicUnlockState = Math.max(0, data[pos] - 2);

        } else {
            console.log(`[SNA Parser] Unknown chunk: "${chunkId}"`);
        }

        return chunkSize + 8;
    },

    /**
     * Decompresses one MEMn chunk into the RAM buffer.
     *
     * Encoding (CPC SNA v3): every byte is literal except 0xE5, the control
     * byte. `E5 <count> <value>` repeats <value> <count> times, and `E5 00`
     * is an escaped literal 0xE5. A run never exceeds 255 bytes.
     *
     * @param {Uint8Array} data         - Full SNA file bytes.
     * @param {number}     offset       - First compressed byte (after chunk header).
     * @param {number}     length       - Compressed payload length in bytes.
     * @param {Uint8Array} target       - Destination RAM buffer.
     * @param {number}     targetOffset - Start offset of the 64 KB bank.
     * @param {number}     targetLength - Maximum bytes to write (64 KB).
     * @returns {number} Number of bytes written.
     */
    decodeRle(data, offset, length, target, targetOffset, targetLength) {
        const end   = Math.min(data.length, offset + length);
        const limit = targetOffset + targetLength;
        let   i     = offset;
        let   out   = targetOffset;

        while (i < end && out < limit) {
            const b = data[i++];
            if (b !== 0xE5) { target[out++] = b; continue; }

            if (i >= end) break;
            const count = data[i++];
            if (count === 0) { target[out++] = 0xE5; continue; }
            if (i >= end) break;

            const value = data[i++];
            const stop  = Math.min(limit, out + count);
            while (out < stop) target[out++] = value;
        }
        return out - targetOffset;
    },

    /**
     * Reads the AMSDOS CP/M directory from a parsed DSK image and returns
     * a list of visible files (non-deleted, non-system, extent 0 only).
     * Scans sector IDs 0xC1–0xC4 on track 0 side 0.
     * Each directory entry is 32 bytes; bytes 1–8 = name, 9–11 = extension.
     * Bit 7 of extension byte 1 = read-only; bit 7 of extension byte 2 = system (hidden).
     * @param {Object} dsk - Parsed DSK object with trackData[track][side].sectors.
     * @returns {Array<{name:string, type:string}>} List of visible file entries.
     */
    getDirectory(dsk) {
        if (!dsk || !dsk.trackData || !dsk.trackData[0] || !dsk.trackData[0][0]) return [];

        const track0   = dsk.trackData[0][0];
        const sectors  = track0.sectors;
        const fileList = {};

        sectors.forEach(sector => {
            if (sector.id >= 0xC1 && sector.id <= 0xC4) {
                const data = sector.data[0];
                for (let i = 0; i < data.length; i += 32) {
                    const user = data[i];
                    if (user > 15) continue;

                    const isSystemFile = (data[i + 10] & 0x80) !== 0;
                    if (isSystemFile) continue;

                    // DEL (0x7F) comes from directory artwork ("CATALOG art")
                    // or corrupt entries, not files: hiding it keeps the listing
                    // clean. Bit 7 is ignored, as on hardware.
                    let name = "", ext = "", visible = true;
                    for (let j = 1; j <= 8; j++) {
                        const c = data[i + j] & 0x7F;
                        // DEL is used by "CATALOG art"; other low bytes are
                        // padding (some protected disks use them in real names).
                        if (c === 0x7F) { visible = false; break; }
                        if (c > 0x20) name += String.fromCharCode(c);
                    }
                    if (!visible) continue;

                    for (let j = 9; j <= 11; j++) {
                        const c = data[i + j] & 0x7F; // bit 7 = attribute flag
                        if (c === 0x7F) { visible = false; break; }
                        if (c > 0x20) ext += String.fromCharCode(c);
                    }
                    if (!visible) continue;

                    const fullName = name + "." + ext;
                    const extent   = data[i + 12];

                    if (extent === 0 && name.trim().length > 0) {
                        fileList[fullName] = {
                            name: fullName,
                            type: this.guessFileType(ext)
                        };
                    }
                }
            }
        });
        return Object.values(fileList);
    },
};


// ---------------------------------------------------------------------------
// Snapshot_Manager
// ---------------------------------------------------------------------------

/**
 * @namespace Snapshot_Manager
 * @description High-level snapshot operations: capture, load, eject, and ZIP extraction.
 */
const Snapshot_Manager = {

    /**
     * Byte array of the currently active snapshot, or null if none.
     * @type {Uint8Array|null}
     */
    currentSnapshot:   null,

    /**
     * List of .SNA entries extracted from the most recently opened ZIP archive.
     * @type {Array<{name:string, entry:Object}>|null}
     */
    currentZipEntries: null,

    /**
     * Callback invoked by requestQuickSave() with the captured bytes
     * (null when the capture failed). Set by the Quick Save button / F5
     * shortcut of the game pages before calling requestQuickSave().
     * @type {((sna: Uint8Array|null) => void)|null}
     */
    _quickSaveCallback: null,

    /**
     * Captures the current emulator state, serialises it to SNA v2, and triggers
     * a browser download with a timestamped filename (cpc_HHMMSS.sna).
     * The emulator is paused during serialisation for state consistency.
     */
    takeSnapshot() {
        if (typeof Emulator_Core === 'undefined') {
            alert('Emulator not available.');
            return;
        }

        Emulator_Core.pauseEmulator();
        const snaData = SNA_Parser.saveFile();
        Emulator_Core.resumeEmulator();

        if (!snaData) return;

        const now      = new Date();
        const hh       = String(now.getHours())  .padStart(2, '0');
        const mm       = String(now.getMinutes()).padStart(2, '0');
        const ss       = String(now.getSeconds()).padStart(2, '0');
        const filename = `cpc_${hh}${mm}${ss}.sna`;

        const blob = new Blob([snaData], { type: 'application/octet-stream' });
        const url  = URL.createObjectURL(blob);
        const a    = document.createElement('a');
        a.style.display = 'none';
        a.href          = url;
        a.download      = filename;
        document.body.appendChild(a);
        a.click();
        setTimeout(() => {
            URL.revokeObjectURL(url);
            document.body.removeChild(a);
        }, 100);

        const lbl = document.querySelector('#snapshot-filename');
        if (lbl) lbl.textContent = filename;
        this.currentSnapshot = snaData;

        console.log(`[Snapshot] Saved: ${filename} (${snaData.length} bytes)`);
    },

    /**
     * Captures the current emulator state in memory, without downloading it.
     * Used by the Quick Save button / F5 shortcut: the SNA bytes end up in
     * `_quickSaveCallback` and are restored later by SNA_Parser.parseFile().
     * The emulator is paused during serialisation, as in takeSnapshot().
     *
     * The capture is also written to IndexedDB (Save_Slots) so it survives a
     * tab close, and mirrored into `window._quickSlot` for the F8 path of the
     * game pages.
     *
     * @param {number} [slot=1] - Persistent slot to write (1 … Save_Slots.SLOTS).
     * @returns {Uint8Array|null} Captured SNA bytes, or null on failure.
     */
    requestQuickSave(slot = 1) {
        let snaData = null;

        if (typeof Emulator_Core !== 'undefined' && typeof SNA_Parser !== 'undefined') {
            Emulator_Core.pauseEmulator();
            try {
                snaData = SNA_Parser.saveFile();
            } finally {
                Emulator_Core.resumeEmulator();
            }
            if (snaData) this.currentSnapshot = snaData;
        }

        if (snaData) {
            window._quickSlot = snaData;
            if (typeof Save_Slots !== 'undefined') {
                Save_Slots.save(slot, snaData).catch(function (err) {
                    console.warn('[Save_Slots]', err.message);
                });
            }
        }

        if (typeof this._quickSaveCallback === 'function') {
            this._quickSaveCallback(snaData);
        }
        return snaData;
    },

    /**
     * Loads and applies a SNA snapshot into the running emulator.
     * Performs a full emulator reset before applying the snapshot state.
     * After loading: if the #snapshot-decompile box is ticked, arms the
     * cumulative disassembly (see preparerDecompilation) and runs; otherwise
     * resumes emulation or launches the debugger per #checkbox-debugger.
     * @param {ArrayBuffer|Uint8Array} arrayBuffer - Raw SNA file data.
     * @returns {boolean} True if the snapshot was loaded successfully.
     */
    loadSnapshot(arrayBuffer) {
        try {
            if (typeof SNA_Parser === 'undefined') {
                console.error('[Snapshot] SNA_Parser not available');
                alert("Error: snapshot parser is not available.");
                return false;
            }

            const data = (arrayBuffer instanceof ArrayBuffer)
                ? new Uint8Array(arrayBuffer)
                : arrayBuffer;

            if (typeof Emulator_Core !== 'undefined') {
                Emulator_Core.pauseEmulator();
                Emulator_Core.reset();
            }

            SNA_Parser.parseFile(data);
            this.currentSnapshot = data;

            const decompile = this.preparerDecompilation();

            if (typeof Emulator_Core !== 'undefined') {
                if (decompile) {
                    // Step-by-step analysis keeps the emulator paused and
                    // resumes it itself when done: nothing to do here.
                } else if (document.querySelector('#checkbox-debugger')?.checked) {
                    if (typeof launch_debugger === 'function') launch_debugger();
                } else {
                    Emulator_Core.resumeEmulator();
                }
            }
            return true;

        } catch (error) {
            console.error('[Snapshot] Load error:', error);
            alert('Error loading snapshot: ' + error.message);
            return false;
        }
    },

    /**
     * Applies the "Decompile" choice of the Snapshots card.
     *
     * When checked: the table is cleared, the capture is armed and a
     * step-by-step analysis runs with the emulator paused; at the end the
     * initial state is restored and the emulation resumes automatically.
     * When unchecked: an ongoing capture is stopped, without touching what
     * has already been accumulated.
     *
     * Does nothing when DisassemblyLog is unavailable (game.html /
     * cpc-minimal.html do not embed the tool).
     *
     * @returns {boolean} True when decompilation is running (the caller must
     *          NOT resume the emulator).
     */
    preparerDecompilation() {
        if (typeof DisassemblyLog === 'undefined') return false;

        if (document.querySelector('#snapshot-decompile')?.checked !== true) {
            DisassemblyLog.arreter();
            return false;
        }

        // Give the listing the full SNA memory size, so the export is not
        // limited to the areas actually scanned.
        if (typeof SNA_Parser !== 'undefined' && SNA_Parser.dumpSizeBytes > 0) {
            DisassemblyLog.definirTailleMemoire(SNA_Parser.dumpSizeBytes);
        }

        // Clear the table and start the capture.
        DisassemblyLog.vider();
        DisassemblyLog.demarrer();

        // Step-by-step analysis is provided by the cpc-blank page; on other
        // pages the capture happens during normal execution.
        if (typeof globalThis.Cumulatif !== 'undefined' &&
            typeof globalThis.Cumulatif.analyserPasAPas === 'function') {
            return globalThis.Cumulatif.analyserPasAPas(this.currentSnapshot) === true;
        }
        return false;
    },

    /**
     * Clears references to the active snapshot and its ZIP entries.
     */
    ejectSnapshot() {
        this.currentSnapshot   = null;
        this.currentZipEntries = null;
    },

    /**
     * Reads a ZIP file using JSZip and calls back with the list of .SNA entries it contains.
     * @param {File}     zipFile  - ZIP file selected by the user.
     * @param {Function} callback - Receives Array<{name, entry}> on success, or null on failure.
     */
    extractZipEntries(zipFile, callback) {
        if (typeof JSZip === 'undefined') {
            console.error('[Snapshot] JSZip not available');
            alert("Error: JSZip library is not loaded.");
            return;
        }

        JSZip.loadAsync(zipFile).then(zip => {
            const snaFiles = [];
            zip.forEach((relativePath, zipEntry) => {
                if (!zipEntry.dir && relativePath.toLowerCase().endsWith('.sna')) {
                    snaFiles.push({ name: relativePath, entry: zipEntry });
                }
            });

            if (snaFiles.length === 0) {
                alert("No .SNA files found in the ZIP archive.");
                callback(null);
                return;
            }
            callback(snaFiles);

        }).catch(error => {
            console.error('[Snapshot] ZIP extraction error:', error);
            alert("Error extracting ZIP: " + error.message);
            callback(null);
        });
    },

    /**
     * Loads a SNA file from a JSZip entry object.
     * @param {Object} zipEntry - JSZip ZipObject for the .SNA file.
     */
    loadFromZipEntry(zipEntry) {
        zipEntry.async('arraybuffer').then(arrayBuffer => {
            this.loadSnapshot(arrayBuffer);
        }).catch(error => {
            console.error('[Snapshot] ZIP entry read error:', error);
            alert('Error reading file from ZIP: ' + error.message);
        });
    }
};


// ---------------------------------------------------------------------------
// Save_Slots — persistent snapshots
// ---------------------------------------------------------------------------

/**
 * @namespace Save_Slots
 * @description Keeps quick saves in IndexedDB so they survive a tab close,
 * with several slots per game.
 *
 * Records are keyed by `gameId|slot`. The game id is the media file of the
 * page (`window.JSCPC_GAME.file`, e.g. "PHX.DSK"), so all slots of one game
 * stay grouped, whatever the page language or URL. Pages without a game
 * descriptor fall back to their file name.
 */
const Save_Slots = {

    DB_NAME: 'jscpc-saves',
    STORE:   'slots',
    VERSION: 1,

    /** @type {number} Number of slots offered per game. */
    SLOTS:   5,

    /** @type {IDBDatabase|null} Cached connection. */
    _db: null,

    /**
     * Identifier of the current game.
     * @returns {string}
     */
    gameId() {
        if (window.JSCPC_GAME && window.JSCPC_GAME.file) return String(window.JSCPC_GAME.file);
        const page = (location.pathname.split('/').pop() || 'console');
        return page.replace(/\.html?$/i, '');
    },

    /**
     * Opens (and upgrades) the IndexedDB database.
     * @returns {Promise<IDBDatabase>}
     */
    _open() {
        if (this._db) return Promise.resolve(this._db);
        if (typeof indexedDB === 'undefined') {
            return Promise.reject(new Error('IndexedDB indisponible'));
        }
        const self = this;
        return new Promise(function (resolve, reject) {
            const req = indexedDB.open(self.DB_NAME, self.VERSION);
            req.onupgradeneeded = function () {
                const db = req.result;
                if (!db.objectStoreNames.contains(self.STORE)) {
                    db.createObjectStore(self.STORE, { keyPath: 'key' });
                }
            };
            req.onsuccess = function () { self._db = req.result; resolve(self._db); };
            req.onerror   = function () { reject(req.error); };
        });
    },

    /**
     * Key of a slot for the current game.
     * @param {number} slot
     * @returns {string}
     */
    _key(slot) { return this.gameId() + '|' + slot; },

    /**
     * Stores one snapshot.
     * @param {number} slot  - Slot number (1 … SLOTS).
     * @param {Uint8Array} bytes - SNA bytes.
     * @param {string} [label] - Optional label (media name).
     * @returns {Promise<boolean>}
     */
    save(slot, bytes, label) {
        const self = this;
        const copy = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
        return this._open().then(function (db) {
            return new Promise(function (resolve, reject) {
                const tx = db.transaction(self.STORE, 'readwrite');
                tx.objectStore(self.STORE).put({
                    key:   self._key(slot),
                    game:  self.gameId(),
                    slot:  slot,
                    label: label || null,
                    time:  Date.now(),
                    bytes: copy
                });
                tx.oncomplete = function () { resolve(true); };
                tx.onerror    = function () { reject(tx.error); };
            });
        });
    },

    /**
     * Reads one snapshot.
     * @param {number} slot
     * @returns {Promise<Uint8Array|null>}
     */
    load(slot) {
        const self = this;
        return this._open().then(function (db) {
            return new Promise(function (resolve, reject) {
                const req = db.transaction(self.STORE, 'readonly')
                    .objectStore(self.STORE).get(self._key(slot));
                req.onsuccess = function () {
                    resolve(req.result ? new Uint8Array(req.result.bytes) : null);
                };
                req.onerror = function () { reject(req.error); };
            });
        });
    },

    /**
     * Lists the occupied slots of the current game.
     * @returns {Promise<Array<{slot:number, time:number}>>}
     */
    list() {
        const self = this;
        return this._open().then(function (db) {
            return new Promise(function (resolve, reject) {
                const req = db.transaction(self.STORE, 'readonly')
                    .objectStore(self.STORE).getAll();
                req.onsuccess = function () {
                    const game = self.gameId();
                    resolve((req.result || [])
                        .filter(function (e) { return e.game === game; })
                        .sort(function (a, b) { return a.slot - b.slot; }));
                };
                req.onerror = function () { reject(req.error); };
            });
        });
    },

    /**
     * Deletes one slot of the current game.
     * @param {number} slot
     * @returns {Promise<boolean>}
     */
    remove(slot) {
        const self = this;
        return this._open().then(function (db) {
            return new Promise(function (resolve, reject) {
                const tx = db.transaction(self.STORE, 'readwrite');
                tx.objectStore(self.STORE).delete(self._key(slot));
                tx.oncomplete = function () { resolve(true); };
                tx.onerror    = function () { reject(tx.error); };
            });
        });
    },

    /**
     * Restores the most recent slot into `window._quickSlot`, so F8 works
     * again after the tab was closed and the page reloaded.
     * @returns {Promise<boolean>}
     */
    restoreQuickSlot() {
        return this.list().then(function (entries) {
            if (!entries.length) return false;
            let best = entries[0];
            for (const e of entries) if (e.time > best.time) best = e;
            return Save_Slots.load(best.slot).then(function (bytes) {
                if (!bytes) return false;
                window._quickSlot = bytes;
                return true;
            });
        }).catch(function (err) {
            console.warn('[Save_Slots]', err.message);
            return false;
        });
    }
};


/**
 * @namespace Save_Slots_UI
 * @description Small floating panel listing the persistent save slots.
 * Injected on pages that expose the F5/F8 buttons, so every game sheet gets
 * it without touching the generated pages.
 */
const Save_Slots_UI = {

    /** @type {HTMLElement|null} Panel container. */
    _panel: null,

    /** @type {number} Slot targeted by the next import. */
    _importSlot: 1,

    /**
     * Injects the toggle button and the panel if the page supports quick saves.
     * @returns {void}
     */
    mount() {
        if (document.getElementById('save-slots-toggle')) return;
        if (!document.getElementById('btn-quicksave')) return;

        const toggle = document.createElement('button');
        toggle.id = 'save-slots-toggle';
        toggle.type = 'button';
        toggle.textContent = '💾';
        toggle.title = 'Sauvegardes (F5 / F8) — plusieurs emplacements';
        toggle.setAttribute('aria-label', 'Sauvegardes');
        toggle.style.cssText = 'position:fixed;left:14px;bottom:14px;z-index:9998;' +
            'width:38px;height:38px;border-radius:50%;border:1px solid #444;' +
            'background:#1b1b1b;color:#fff;font-size:17px;cursor:pointer;' +
            'box-shadow:0 2px 8px rgba(0,0,0,.5)';
        toggle.addEventListener('click', function () { Save_Slots_UI.toggle(); });
        document.body.appendChild(toggle);

        const panel = document.createElement('div');
        panel.id = 'save-slots-panel';
        panel.style.cssText = 'position:fixed;left:14px;bottom:60px;z-index:9999;' +
            'width:250px;max-width:calc(100vw - 28px);background:#161616;color:#eee;' +
            'border:1px solid #444;border-radius:10px;padding:10px 12px;display:none;' +
            'font:12px/1.4 system-ui,sans-serif;box-shadow:0 6px 24px rgba(0,0,0,.6)';
        panel.innerHTML = '<div style="display:flex;justify-content:space-between;' +
            'align-items:center;margin-bottom:6px"><strong>Sauvegardes</strong>' +
            '<span id="save-slots-game" style="opacity:.6;font-size:11px"></span></div>' +
            '<div id="save-slots-list"></div>' +
            '<div style="margin-top:8px;opacity:.6;font-size:11px">F5 enregistre, F8 recharge. ' +
            'Les emplacements sont conserves dans le navigateur.</div>';
        document.body.appendChild(panel);
        this._panel = panel;

        const input = document.createElement('input');
        input.type = 'file';
        input.accept = '.sna';
        input.id = 'save-slots-import';
        input.style.display = 'none';
        input.addEventListener('change', function () {
            const file = input.files && input.files[0];
            if (!file) return;
            const reader = new FileReader();
            reader.onload = function (e) {
                Save_Slots.save(Save_Slots_UI._importSlot, new Uint8Array(e.target.result))
                    .then(function () { Save_Slots_UI.refresh(); Save_Slots_UI._info('Slot ' + Save_Slots_UI._importSlot + ' importe'); })
                    .catch(function (err) { Save_Slots_UI._info(err.message, true); });
            };
            reader.readAsArrayBuffer(file);
            input.value = '';
        });
        document.body.appendChild(input);

        this.refresh();
    },

    /** Shows or hides the panel. */
    toggle() {
        if (!this._panel) return;
        const visible = this._panel.style.display !== 'none';
        this._panel.style.display = visible ? 'none' : 'block';
        if (!visible) this.refresh();
    },

    /**
     * Short user feedback: page toast when available, console otherwise.
     * @param {string}  msg
     * @param {boolean} [isError]
     */
    _info(msg, isError) {
        if (typeof window.toast === 'function') window.toast((isError ? '✗ ' : '✔ ') + msg, isError ? 'error' : 'ok');
        else console.log('[Save_Slots]', msg);
    },

    /** Rebuilds the slot list from IndexedDB. */
    refresh() {
        Save_Slots.list().then(function (entries) {
            const bySlot = {};
            for (const e of entries) bySlot[e.slot] = e;

            const game = document.getElementById('save-slots-game');
            if (game) game.textContent = Save_Slots.gameId();

            const list = document.getElementById('save-slots-list');
            if (!list) return;
            list.replaceChildren();

            for (let slot = 1; slot <= Save_Slots.SLOTS; slot++) {
                const entry = bySlot[slot];
                const row = document.createElement('div');
                row.style.cssText = 'display:flex;align-items:center;gap:4px;margin:3px 0';

                const label = document.createElement('span');
                label.style.cssText = 'flex:1;white-space:nowrap;overflow:hidden;text-overflow:ellipsis';
                label.textContent = 'Slot ' + slot + (entry
                    ? ' · ' + new Date(entry.time).toLocaleString()
                    : ' · vide');
                row.appendChild(label);

                const mk = (text, title, fn) => {
                    const b = document.createElement('button');
                    b.type = 'button';
                    b.textContent = text;
                    b.title = title;
                    b.style.cssText = 'background:#2a2a2a;color:#eee;border:1px solid #444;' +
                        'border-radius:5px;padding:2px 6px;cursor:pointer;font-size:12px';
                    b.addEventListener('click', fn);
                    return b;
                };

                row.appendChild(mk('💾', 'Enregistrer dans ce slot', function () {
                    Snapshot_Manager.requestQuickSave(slot);
                    setTimeout(function () { Save_Slots_UI.refresh(); }, 300);
                }));
                row.appendChild(mk('📂', 'Charger ce slot', function () {
                    Save_Slots.load(slot).then(function (bytes) {
                        if (!bytes) { Save_Slots_UI._info('Slot ' + slot + ' vide', true); return; }
                        window._quickSlot = bytes;
                        Snapshot_Manager.loadSnapshot(bytes);
                        Save_Slots_UI._info('Slot ' + slot + ' charge');
                    }).catch(function (err) { Save_Slots_UI._info(err.message, true); });
                }));
                row.appendChild(mk('⬇', 'Exporter en .sna', function () {
                    Save_Slots.load(slot).then(function (bytes) {
                        if (!bytes) { Save_Slots_UI._info('Slot ' + slot + ' vide', true); return; }
                        const a = document.createElement('a');
                        const url = URL.createObjectURL(new Blob([bytes], { type: 'application/octet-stream' }));
                        a.href = url;
                        a.download = Save_Slots.gameId().replace(/\.[^.]+$/, '') + '-slot' + slot + '.sna';
                        document.body.appendChild(a);
                        a.click();
                        setTimeout(function () { URL.revokeObjectURL(url); a.remove(); }, 100);
                    });
                }));
                row.appendChild(mk('⬆', 'Importer un .sna dans ce slot', function () {
                    Save_Slots_UI._importSlot = slot;
                    document.getElementById('save-slots-import')?.click();
                }));
                row.appendChild(mk('🗑', 'Supprimer ce slot', function () {
                    Save_Slots.remove(slot).then(function () { Save_Slots_UI.refresh(); });
                }));

                list.appendChild(row);
            }
        }).catch(function (err) {
            const list = document.getElementById('save-slots-list');
            if (list) list.textContent = 'IndexedDB indisponible : ' + err.message;
        });
    }
};


// ---------------------------------------------------------------------------
// DOM bindings
// ---------------------------------------------------------------------------

(function () {
    function demarrer() {
    UI_Manager.bindSnapshot();

    // Persistent saves: the panel exists only on pages that provide F5/F8
    // (game sheets, demos, console).
    if (document.getElementById('btn-quicksave')) {
        Save_Slots.restoreQuickSlot();
        Save_Slots_UI.mount();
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
