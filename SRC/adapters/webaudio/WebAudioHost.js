/**
 * @file WebAudioHost.js
 * @module WebAudioHost
 *
 * Web Audio host for the AY-3-8910 PSG emulation.
 * Contains the AudioWorklet processor (`CPCAudioProcessor`) and the
 * `Audio_Output` driver object.
 *
 * Separating this file from `AY38910.js` lets the PSG chip be used without
 * any Web Audio dependency (unit tests, offline rendering, etc.).
 * No jQuery reference is required.
 *
 * External dependencies injected via `Audio_Output.link(bus)`:
 *   bus.getSoundEnabled()  {boolean}  — whether audio output is enabled
 *   bus.getVolume()        {number}   — master volume [0..1]
 *   bus.getAudioOutput()   {Function} — Mono or Stereo output function
 *   bus.getTapeBitOut()    {number}   — tape signal bit (TapeController)
 *   bus.getMotorRelay()    {boolean}  — tape motor relay state
 *   bus.getTapePlaying()   {boolean}  — true only while a tape is actually playing
 *   bus.psgClock()         {Function} — PSG_Sound_AY38910.Clock_Cycle()
 *   bus.getChanA/B/C()     {number}   — PSG channel output levels
 *
 * Performance notes:
 *
 *   Ring buffer — modulo replaced by bitmask:
 *     BUF_SIZE = 16 384 = 2^14. All `% BUF_SIZE` operations are replaced by
 *     `& BUF_MASK` (0x3FFF). Integer modulo on a non-constant value requires a
 *     hardware divide (2–20 cycles). Bitmask AND is a single-cycle atomic
 *     instruction. This matters in the hot path (`onmessage` write side and
 *     `process` read side), both called at ≈44 100 Hz in the Worklet thread.
 *
 *   Message type — string replaced by integer:
 *     `data.type === 'samples'` / `data.type === 'reset'` required a string
 *     hash + content comparison per message. Replaced by integer constants
 *     (MSG_SAMPLES = 1, MSG_RESET = 2). Integer equality is a single CPU
 *     instruction with no allocation. The same constants are defined in both
 *     the worklet code string and in `Audio_Output` so both sides of the
 *     MessagePort share the same binary protocol.
 *
 * Anti-aliasing:
 *
 *   The PSG is clocked at 125 kHz, but the samples are decimated to the
 *   AudioContext rate (44.1/48 kHz). Decimating a square wave *without*
 *   filtering first folds every harmonic above Nyquist back into the audible
 *   band: a 6 250 Hz tone (tone period 10) has its 5th harmonic at 31.25 kHz,
 *   which aliases to 12.85 kHz at full amplitude — a piercing whistle that no
 *   real CPC produces, because the analogue stage removes those frequencies.
 *   A 4th-order Butterworth low-pass (12 kHz) therefore runs on the *PSG-rate*
 *   signal, before decimation. The 12 kHz biquad in the worklet then only
 *   polishes what is left after the decimation and cannot undo aliasing.
 *
 * Buffer management:
 *
 *   The main thread feeds samples in bursts driven by its pacing timer (about
 *   10 ms per tick, up to 50 ms after a stall), while the audio thread consumes
 *   them continuously. The worklet therefore prefills 40 ms before starting
 *   playback (silence until then; queued samples are kept whole, so short
 *   sounds are delayed, never dropped), keeps the level near that target with
 *   a gentle ±1 % playback-rate adjustment (dead-band ±15 ms, fractional
 *   interpolation), and on overflow discards the oldest stereo frame instead
 *   of the newest so latency stays bounded.
 */

"use strict";

// ---------------------------------------------------------------------------
// MessagePort protocol constants
// Shared between Audio_Output (sender) and CPCAudioProcessor (receiver).
// ---------------------------------------------------------------------------

/** @type {number} Message type: push a batch of interleaved L/R audio samples. */
const MSG_SAMPLES = 1;
/** @type {number} Message type: flush and reset the ring buffer. */
const MSG_RESET   = 2;


// ---------------------------------------------------------------------------
// CPCAudioProcessor — AudioWorklet (runs in the audio thread)
// ---------------------------------------------------------------------------

const WORKLET_CODE = `

const MSG_SAMPLES = 1;
const MSG_RESET   = 2;

class CPCAudioProcessor extends AudioWorkletProcessor {

    constructor() {
        super();

        // Ring buffer — 32 768 floats = 16 384 stereo frames ≈ 370 ms @ 44.1 kHz.
        // BUF_SIZE is a power of two so BUF_MASK can replace all modulo ops.
        this.BUF_SIZE  = 32768;
        this.BUF_MASK  = 32767;     // 0x7FFF = BUF_SIZE - 1
        this.ringBuf   = new Float32Array(this.BUF_SIZE);
        this.wIdx      = 0;         // write index (float, always even: stereo frame)
        this.rIdx      = 0;         // read index (float, always even: stereo frame)
        this.available = 0;         // number of floats currently in the buffer

        // Low-water prefill: playback only starts once this much audio has
        // queued up (40 ms). The host loop feeds samples in bursts (one
        // setInterval tick ≈ 10 ms, up to 50 ms after a stall), so starting
        // at an empty buffer made the first host hiccup drop to silence.
        // While below the target, output stays silent and nothing is dropped:
        // short sounds are queued and played whole once the target is reached.
        this.prefillFloats = Math.round(sampleRate * 0.040) * 2;
        this.playing       = false;
        this.readFrac      = 0;     // fractional position between two frames

        // Gentle level control (dead-band ±15 ms, ±1 % playback rate): keeps
        // the buffer near its target after a stall or clock drift without
        // modulating pitch on normal tick jitter.
        this.deadbandFloats = Math.round(sampleRate * 0.015) * 2;
        this.rateK          = 1 / (sampleRate * 0.8);
        this.MIN_RATE       = 0.99;
        this.MAX_RATE       = 1.01;

        // Independent DC-blocker state per channel
        this.dcL = { x1: 0, y1: 0 };
        this.dcR = { x1: 0, y1: 0 };

        // Independent low-pass filter state per channel
        this.lpL = { x1: 0, x2: 0, y1: 0, y2: 0 };
        this.lpR = { x1: 0, x2: 0, y1: 0, y2: 0 };

        // 2nd-order Butterworth low-pass at 12 kHz / 44.1 kHz
        this.lp = { b0: 0.3303, b1: 0.6606, b2: 0.3303, a1: -0.1454, a2: 0.1753 };

        this.port.onmessage = ({ data }) => {
            if (data.type === ${MSG_SAMPLES}) {
                const d    = data.data;
                const mask = this.BUF_MASK;
                let   w    = this.wIdx;
                let   r    = this.rIdx;
                let   av   = this.available;
                const buf  = this.ringBuf;
                const size = this.BUF_SIZE;

                // Complete stereo frames only, so dropping the oldest frame
                // on overflow never swaps left and right channels.
                for (let i = 0; i + 1 < d.length; i += 2) {
                    if (av >= size) {
                        r = (r + 2) & mask;
                        av -= 2;
                    }
                    buf[w] = d[i];
                    buf[(w + 1) & mask] = d[i + 1];
                    w = (w + 2) & mask;
                    av += 2;
                }
                this.wIdx      = w;
                this.rIdx      = r;
                this.available = av;

            } else if (data.type === ${MSG_RESET}) {
                this.wIdx = this.rIdx = this.available = 0;
                this.readFrac = 0;
                this.playing  = false;
            }
        };
    }

    /**
     * First-order DC-blocker (~3.5 Hz cutoff).
     * Removes any DC offset introduced by the PSG or tape signal.
     * Transfer function: H(z) = (1 - z^-1) / (1 - 0.995 z^-1)
     *
     * @param {number} v - Input sample.
     * @param {Object} s - Filter state { x1, y1 }.
     * @returns {number} Filtered sample.
     */
    _dc(v, s) {
        const o = v - s.x1 + 0.995 * s.y1;
        s.x1 = v; s.y1 = o;
        return o;
    }

    /**
     * Second-order Butterworth low-pass filter (Direct Form II Transposed).
     * Cutoff: 12 kHz at 44.1 kHz sample rate.
     * Attenuates high-frequency aliasing from the 4 MHz PSG clock stepping.
     * Coefficients stored in this.lp: { b0, b1, b2, a1, a2 }.
     *
     * @param {number} v - Input sample.
     * @param {Object} s - Filter state { x1, x2, y1, y2 }.
     * @returns {number} Filtered sample.
     */
    _lp(v, s) {
        const c = this.lp;
        const o = c.b0*v + c.b1*s.x1 + c.b2*s.x2 - c.a1*s.y1 - c.a2*s.y2;
        s.x2 = s.x1; s.x1 = v;
        s.y2 = s.y1; s.y1 = o;
        return o;
    }

    process(inputs, outputs) {
        const out = outputs[0];
        if (!out || !out[0]) return true;

        const mask   = this.BUF_MASK;
        const fmask  = this.BUF_MASK >> 1;   // frame mask (BUF_SIZE / 2 - 1)
        const buf    = this.ringBuf;
        const count  = out[0].length;
        let   r      = this.rIdx >> 1;       // frame index
        let   av     = this.available;

        // Wait for the prefill target before starting playback (and after a
        // reset). The queued samples are kept as-is: nothing is skipped.
        if (!this.playing) {
            if (av >= this.prefillFloats) {
                this.playing = true;
            } else {
                for (let i = 0; i < count; i++) { out[0][i] = 0; out[1][i] = 0; }
                this.rIdx = r << 1;
                this.available = av;
                return true;
            }
        }

        // Gentle rate control, only outside the dead-band: consuming slightly
        // slower refills a low buffer, slightly faster drains a high one.
        const err = av - this.prefillFloats;
        let rate = 1;
        if (err > this.deadbandFloats) {
            rate = 1 + Math.min(this.MAX_RATE - 1, (err - this.deadbandFloats) * this.rateK);
        } else if (err < -this.deadbandFloats) {
            rate = 1 - Math.min(1 - this.MIN_RATE, (-err - this.deadbandFloats) * this.rateK);
        }

        let frac = this.readFrac;
        for (let i = 0; i < count; i++) {
            if (av >= 4) {
                // Linear interpolation between the current frame and the next
                // one smooths the fractional read position (stay near rate 1).
                const b0 = (r << 1) & mask;
                const b1 = ((r + 1) & fmask) << 1;
                const cL = buf[b0],     cR = buf[b0 | 1];
                const nL = buf[b1],     nR = buf[b1 | 1];
                const l  = cL + (nL - cL) * frac;
                const rr = cR + (nR - cR) * frac;
                out[0][i] = this._lp(this._dc(l,  this.dcL), this.lpL);
                out[1][i] = this._lp(this._dc(rr, this.dcR), this.lpR);

                frac += rate;
                const whole = frac | 0;      // floor, rate is always > 0
                frac -= whole;
                r = (r + whole) & fmask;
                av -= whole * 2;
            } else {
                // Starved: emit silence for the missing frames, but keep
                // playing so playback resumes as soon as samples arrive
                // (no extra prefill pause that would delay short sounds).
                out[0][i] = out[1][i] = 0;
            }
        }

        this.rIdx      = r << 1;
        this.readFrac  = frac;
        this.available = av;
        return true;
    }
}
registerProcessor('cpc-audio-processor', CPCAudioProcessor);
`;


// ---------------------------------------------------------------------------
// Anti-alias filter — coefficients and state of the 4th-order Butterworth
// ---------------------------------------------------------------------------

// Both sections are cascaded (Q = 0.5412 then Q = 1.3066) and run at the PSG
// rate (125 kHz) before the decimation to the AudioContext rate.
//
// They live in module constants rather than in `Audio_Output` because the
// filter is evaluated 250 000 times per emulated second (two sections, two
// channels) and reloading five coefficients from an object on every pass cost
// more than the multiplications themselves.
const AA1_B0 = 0.057893, AA1_B1 = 0.115786, AA1_B2 = 0.057893;
const AA1_A1 = -1.080689, AA1_A2 = 0.312260;
const AA2_B0 = 0.072496, AA2_B1 = 0.144992, AA2_B2 = 0.072496;
const AA2_A1 = -1.353288, AA2_A2 = 0.643271;

// Filter state, four coefficients per channel and per section:
//   0-3   left  section 1 (x1, x2, y1, y2)
//   4-7   left  section 2
//   8-11  right section 1
//   12-15 right section 2
const AA_STATE = new Float64Array(16);


// ---------------------------------------------------------------------------
// Audio_Output — timing and PSG → AudioWorklet routing (main thread)
// ---------------------------------------------------------------------------

const Audio_Output = {

    _bus: null,  /** @type {Object|null} Retained for backwards compatibility. */

    // Accessor functions injected via link() — avoid direct property reads
    // to support future hot-swappable bus implementations.
    _getSoundEnabled: null,
    _getVolume      : null,
    _getAudioOutput : null,
    _getTapeBitOut  : null,
    _getMotorRelay  : null,
    _getTapePlaying : null,
    _getChanA       : null,
    _getChanB       : null,
    _getChanC       : null,
    _psgClock       : null,

    /**
     * Injects accessor functions from the emulator bus object.
     * Any accessor not present in `bus` is silently skipped.
     *
     * @param {Object} bus - Bus object exposing getters for each emulator subsystem.
     * @returns {void}
     */
    link(bus) {
        if (bus.getSoundEnabled) this._getSoundEnabled = bus.getSoundEnabled;
        if (bus.getVolume)       this._getVolume       = bus.getVolume;
        if (bus.getAudioOutput)  this._getAudioOutput  = bus.getAudioOutput;
        if (bus.getTapeBitOut)   this._getTapeBitOut   = bus.getTapeBitOut;
        if (bus.getMotorRelay)   this._getMotorRelay   = bus.getMotorRelay;
        if (bus.getTapePlaying)  this._getTapePlaying  = bus.getTapePlaying;
        if (bus.getChanA)        this._getChanA        = bus.getChanA;
        if (bus.getChanB)        this._getChanB        = bus.getChanB;
        if (bus.getChanC)        this._getChanC        = bus.getChanC;
        if (bus.getPsg)          this._psg            = bus.getPsg();
        if (bus.getTapeOffset)   this._getTapeOffset   = bus.getTapeOffset;
        if (bus.psgClock)        this._psgClock        = bus.psgClock;
    },

    /** @type {AudioContext|null} Active Web Audio context. */
    audioContext    : null,
    /** @type {AudioWorkletNode|null} Node running CPCAudioProcessor. */
    audioWorkletNode: null,
    /** @type {boolean} True after a successful `init()` call. */
    isInitialized   : false,

    /** @type {number} Master gain [0..1], updated by Config_Manager.setVolume(). */
    k: 0.75,

    /** @type {number} Last mix produced at the PSG rate by Mono()/Stereo(). */
    _mixL: 0,
    /** @type {number} Last mix produced at the PSG rate by Mono()/Stereo(). */
    _mixR: 0,

    /**
     * `true` when the stereo panorama is selected. Set by `Config_Manager` next
     * to `audioOutputFunction`: `executeTicks()` reads this boolean instead of
     * calling the mix function 125 000 times per second.
     * @type {boolean}
     */
    stereo: false,

    /**
     * Direct PSG reference (AY-3-8910), injected by `link()` when the bus
     * exposes it. Its channel levels are then read as plain properties, which
     * is far cheaper than the three accessor calls it replaces.
     * @type {Object|null}
     */
    _psg: null,

    /**
     * Returns the cassette contribution of the mix: `±0.15` while a tape is
     * actually being read, `0` otherwise. One call per PSG tick instead of the
     * two accessor calls (`getTapePlaying()`, `getTapeBitOut()`) of the
     * fallback path.
     * @type {Function|null}
     */
    _getTapeOffset: null,

    /** @type {number} Sample accumulator for clock-to-sample-rate conversion. */
    _smpAcc: 0,
    /** @type {number} Sample threshold = 1 000 000 / sampleRate (µs per sample). */
    _smpThr: 0,

    /** @type {number} Number of interleaved L+R floats per flush to the Worklet. */
    _FLUSH_SIZE: 512,
    /** @type {Float32Array|null} Pre-allocated output queue buffer. */
    _queue: null,
    /** @type {number} Current write position inside _queue. */
    _qIdx : 0,

    /** @type {Promise|null} Concurrency lock preventing double AudioContext creation. */
    _initPromise: null,

    // ---------------------------------------------------------------------------
    // Initialisation
    // ---------------------------------------------------------------------------

    /**
     * Creates the AudioContext, registers the CPCAudioProcessor worklet via a
     * Blob URL, and connects the AudioWorkletNode to the audio destination.
     *
     * The method is idempotent: a second call while initialisation is in progress
     * returns the same Promise rather than creating a second AudioContext.
     *
     * @returns {Promise<boolean>} `true` on success, `false` on error.
     */
    init: async function () {
        if (this.isInitialized) return true;
        if (this._initPromise) return this._initPromise;
        this._initPromise = (async () => {
        try {
            const AC = window.AudioContext || window.webkitAudioContext;
            this.audioContext = new AC();

            this._smpThr = 1_000_000 / this.audioContext.sampleRate;
            this._queue  = new Float32Array(this._FLUSH_SIZE);
            this._qIdx   = 0;

            // Load worklet via Blob URL — works without an HTTP server.
            const blob = new Blob([WORKLET_CODE], { type: 'application/javascript' });
            const url  = URL.createObjectURL(blob);
            await this.audioContext.audioWorklet.addModule(url);
            URL.revokeObjectURL(url);

            // Pure generator: no input. Declaring numberOfInputs: 0 avoids any
            // browser-specific activation behaviour around an unconnected input.
            this.audioWorkletNode = new AudioWorkletNode(
                this.audioContext,
                'cpc-audio-processor',
                { numberOfInputs: 0, numberOfOutputs: 1, outputChannelCount: [2] }
            );
            this.audioWorkletNode.onprocessorerror = (e) => {
                console.error('[Audio_Output] AudioWorklet processor error', e);
            };
            this.audioWorkletNode.connect(this.audioContext.destination);

            if (this._bus?.volume != null) {
                this.k = this._getVolume();
            }

            this.isInitialized = true;
            return true;
        } catch (e) {
            console.error('[Audio_Output.init]', e);
            return false;
        } finally {
            this._initPromise = null;
        }
        })();
        return this._initPromise;
    },

    /**
     * Ensures the AudioContext is initialised and resumes it if suspended.
     * Must be called from a user-gesture handler to satisfy browser autoplay policy.
     *
     * @returns {Promise<void>}
     */
    Resume: async function () {
        if (!this.isInitialized) await this.init();
        if (this.audioContext?.state === 'suspended') await this.audioContext.resume();
    },

    /**
     * Resets the sample accumulator, flushes the output queue, and instructs
     * the AudioWorklet to clear its ring buffer.
     *
     * @returns {void}
     */
    reset() {
        this._smpAcc = 0;
        this._qIdx   = 0;
        this._mixL = this._mixR = 0;
        AA_STATE.fill(0);
        if (this.audioWorkletNode) {
            this.audioWorkletNode.port.postMessage({ type: MSG_RESET });
        }
    },

    // ---------------------------------------------------------------------------
    // Audio tick — hot path, called 125 000 times/second
    // ---------------------------------------------------------------------------

    /**
     * Advances the PSG clock by one machine cycle (8 µs) and produces an output
     * sample whenever the accumulator crosses the sample period.
     *
     * The mix is computed at the *PSG rate* (125 kHz) and low-pass filtered
     * before the decimation: filtering at 44.1 kHz would be too late, since the
     * harmonics above Nyquist have already folded into the audible band
     * (see the module header).
     *
     * This method is called from the main emulation loop; keep it allocation-free.
     *
     * Everything is inlined on purpose: at 125 000 calls per second, the three
     * channel accessors, the indirect `Mono`/`Stereo` call, the two filter
     * calls and the `_push` call were costing more than the arithmetic they
     * wrap (measured: 19 % of the whole emulation throughput).
     *
     * @returns {void}
     */
    executeTicks() {
        if (!this._getSoundEnabled() || !this.isInitialized) return;

        this._psgClock();

        // -- Mix at the PSG rate --------------------------------------------
        const psg = this._psg;
        const a = psg ? psg.Output_ChanA : this._getChanA();
        const b = psg ? psg.Output_ChanB : this._getChanB();
        const c = psg ? psg.Output_ChanC : this._getChanC();

        let l, r;
        if (this.stereo) {
            l = (a + b * 0.5) / 1.5;
            r = (c + b * 0.5) / 1.5;
        } else {
            l = r = (a + b + c) / 3;
        }

        // Cassette signal: only while a tape is actually being read. The motor
        // relay alone is not enough: port C bit 4 is bit 4 of every PSG data
        // byte, so a sound driver toggles it on each register write.
        let tape;
        if (this._getTapeOffset) {
            tape = this._getTapeOffset();
        } else if (this._getTapePlaying?.()) {
            tape = this._getTapeBitOut() === 1 ? 0.15 : -0.15;
        } else {
            tape = 0;
        }
        if (tape !== 0) { l += tape; r += tape; }

        const gain = this.k;
        l *= gain;
        r *= gain;
        this._mixL = l;
        this._mixR = r;

        // -- 4th-order anti-alias low-pass, Direct Form I -------------------
        const st = AA_STATE;

        // Left, section 1 (state 0-3), then section 2 (state 4-7).
        let x1 = st[0], x2 = st[1], y1 = st[2], y2 = st[3];
        let o = AA1_B0 * l + AA1_B1 * x1 + AA1_B2 * x2 - AA1_A1 * y1 - AA1_A2 * y2;
        st[1] = x1; st[0] = l; st[3] = y1; st[2] = o;
        let x = o;
        x1 = st[4]; x2 = st[5]; y1 = st[6]; y2 = st[7];
        o = AA2_B0 * x + AA2_B1 * x1 + AA2_B2 * x2 - AA2_A1 * y1 - AA2_A2 * y2;
        st[5] = x1; st[4] = x; st[7] = y1; st[6] = o;
        const outL = o;

        // Right, section 1 (state 8-11), then section 2 (state 12-15).
        // In mono the two channels are identical: the left filter output is
        // reused and the right state is mirrored, so switching to stereo later
        // starts from the same values instead of from stale zeros.
        let outR;
        if (!this.stereo) {
            outR = outL;
            st[8]  = st[0]; st[9]  = st[1]; st[10] = st[2]; st[11] = st[3];
            st[12] = st[4]; st[13] = st[5]; st[14] = st[6]; st[15] = st[7];
        } else {
            x1 = st[8]; x2 = st[9]; y1 = st[10]; y2 = st[11];
            o = AA1_B0 * r + AA1_B1 * x1 + AA1_B2 * x2 - AA1_A1 * y1 - AA1_A2 * y2;
            st[9] = x1; st[8] = r; st[11] = y1; st[10] = o;
            x = o;
            x1 = st[12]; x2 = st[13]; y1 = st[14]; y2 = st[15];
            o = AA2_B0 * x + AA2_B1 * x1 + AA2_B2 * x2 - AA2_A1 * y1 - AA2_A2 * y2;
            st[13] = x1; st[12] = x; st[15] = y1; st[14] = o;
            outR = o;
        }

        // -- Decimation to the AudioContext rate ----------------------------
        const acc = this._smpAcc + 8;
        if (acc < this._smpThr) {
            this._smpAcc = acc;
            return;
        }
        this._smpAcc = acc - this._smpThr;

        const q    = this._queue;
        const next = this._qIdx + 2;
        q[next - 2] = outL;
        q[next - 1] = outR;
        if (next >= this._FLUSH_SIZE) {
            this.audioWorkletNode.port.postMessage({
                type: MSG_SAMPLES,
                data: q.slice(0, next),
            });
            this._qIdx = 0;
        } else {
            this._qIdx = next;
        }
    },

    // ---------------------------------------------------------------------------
    // Audio output mix modes
    // ---------------------------------------------------------------------------

    /**
     * Mono mix: averages PSG channels A, B, C and optionally adds the tape
     * signal, then applies the master gain and stores the result for
     * {@link Audio_Output.executeTicks} (which filters and decimates it).
     *
     * @returns {void}
     */
    Mono() {
        let s = (this._getChanA() + this._getChanB() + this._getChanC()) / 3;
        // Only mix the cassette signal while a tape is actually playing. The
        // motor relay alone is not enough: port C bit 4 is bit 4 of every PSG
        // data byte, so a game's sound driver toggles it on each register
        // write. With no tape inserted, that turned the fixed ±0.15 offset
        // into a buzz heard in the background of silent scenes.
        if (this._getTapePlaying?.()) {
            s += this._getTapeBitOut() === 1 ? 0.15 : -0.15;
        }
        s *= this.k;
        this._mixL = this._mixR = s;
    },

    /**
     * Stereo mix using the standard CPC ABC panorama:
     *   Left  = (A + B × 0.5) / 1.5
     *   Right = (C + B × 0.5) / 1.5
     *   Channel B is centred; A is hard-left, C is hard-right.
     *
     * The cassette signal is added equally to both channels while a tape is
     * actually playing. Master gain is applied before the result is stored for
     * {@link Audio_Output.executeTicks}.
     *
     * @returns {void}
     */
    Stereo() {
        let l = (this._getChanA() + this._getChanB() * 0.5) / 1.5;
        let r = (this._getChanC() + this._getChanB() * 0.5) / 1.5;
        // See Mono(): the relay state is not a reliable "tape is playing" flag.
        if (this._getTapePlaying?.()) {
            const tw = this._getTapeBitOut() === 1 ? 0.15 : -0.15;
            l += tw; r += tw;
        }
        l *= this.k;
        r *= this.k;
        this._mixL = l;
        this._mixR = r;
    },

    // ---------------------------------------------------------------------------
    // Internal: batched flush to the AudioWorklet
    // ---------------------------------------------------------------------------

    /**
     * Appends an interleaved L/R sample pair to the output queue.
     * When the queue is full, sends the entire batch to the AudioWorklet
     * via the MessagePort and resets the write index.
     *
     * @param {number} l - Left channel sample [-1..1].
     * @param {number} r - Right channel sample [-1..1].
     * @returns {void}
     */
    _push(l, r) {
        this._queue[this._qIdx++] = l;
        this._queue[this._qIdx++] = r;
        if (this._qIdx >= this._FLUSH_SIZE) {
            this.audioWorkletNode.port.postMessage({
                type: MSG_SAMPLES,
                data: this._queue.slice(0, this._qIdx)
            });
            this._qIdx = 0;
        }
    }
};
