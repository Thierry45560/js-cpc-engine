# JS-CPC Engine 🚀
### Amstrad CPC / CPC+ / GX4000 emulation engine in JavaScript

[Français](README.md) · **English** · [Español](README.es.md)

**JS-CPC** is an emulation engine written in modern JavaScript, with no build step and no
WebAssembly. It emulates an Amstrad CPC 464, 664, 6128, a CPC+ (464+/6128+) and a GX4000:
Z80 CPU, CRTC (4 types), Gate Array, CPC+ ASIC, AY-3-8912, floppy drive, tape, cartridges,
keyboard and joystick.

The engine is **modular**: the Z80, the AY or the floppy controller can be extracted and
reused on their own, and the whole emulator can be embedded in any website in a few lines —
see the **Embed the emulator on your site** section.

This repository contains **the engine, the command-line driver, the Amstrad ROMs and
their dependencies**. The website [www.js-cpc.fr](https://www.js-cpc.fr) (pages, catalogues,
disks, thumbnails) is not versioned here.

---

## 📥 Getting the code from GitHub

Requirements: [Git](https://git-scm.com/) and [Node.js 18 or later](https://nodejs.org/).
No npm dependency to install.

```bash
git clone https://github.com/Thierry45560/js-cpc-engine.git
cd js-cpc-engine
node cpc-pilote.mjs --help
```

To update an existing clone:

```bash
cd js-cpc-engine
git pull
```

Without Git, use the **Code → Download ZIP** button on GitHub, unzip the archive and open the
extracted folder.

The repository contains the engine (`SRC/`), the driver (`cpc-pilote.mjs`) and the Amstrad
ROMs in `ROM/` (redistributed under Amstrad's permission, see
[`ROM/README.md`](ROM/README.md)). Disks, snapshots and the website are not versioned:
provide your own disk images (for example in `DSK/`).

---

## 🖼️ Embed the emulator on your site

The easiest way to offer a playable Amstrad CPC on your page: **no installation, no script to
write**. The bare screen is served by `play.html`, designed to be shown in an iframe (or a
window).

### Code generator

👉 **[www.js-cpc.fr/embed.html](https://www.js-cpc.fr/embed.html)** — also in
[French](https://www.js-cpc.fr/embed.html) and
[Spanish](https://www.js-cpc.fr/es/embed.html).

Pick the machine, the width and an optional game: the page prints the URL, the dimensions and
two ready-to-copy snippets — an **iframe embed** and a **floating-window button**.

### iframe embed

```html
<iframe
  src="https://www.js-cpc.fr/play.html?game=https%3A%2F%2Fexample.com%2Fgame.dsk&cpctype=2&width=640"
  width="640"
  height="445"
  style="border:0;display:block;max-width:100%;height:auto;aspect-ratio:783/544"
  title="JS-CPC — Amstrad CPC emulator"
  loading="lazy"
  allow="autoplay; fullscreen"
  allowfullscreen></iframe>
```

Without `game`, the iframe boots the BASIC of the selected model: the visitor can then load
their own disk or type a program.

### `play.html` URL parameters

| Parameter | Values | Purpose |
| :--- | :--- | :--- |
| `game` | **Absolute** URL (`.dsk`, `.sna`, `.cpr`) | Media loaded at start-up. Its host must allow CORS. |
| `cpctype` | `0` = CPC 464 · `1` = CPC 664 · `2` = CPC 6128 · `4` = CPC 6128+ | Emulated machine. Default: CPC 6128. |
| `width` | 200 to 1600 (default `640`) | Screen width in pixels; the height follows the CPC ratio. |
| `crop` | `1` | Crops to the active CPC area, without overscan (640/400 ratio). |
| `ui` | `0` · `1` | Text-only control bar at the top of the screen (disk, reset, sound, full screen), overlaid on the picture so it adds no height. Revealed on hover over the top of the screen, on focus and on tap; `0` removes it for a bare screen. Default: shown. |
| `lang` | `fr`, `en`, `es` | Language of the "Click to play" hint. |

Integration notes:

- **CORS**: a file served from another domain must answer with
  `Access-Control-Allow-Origin`. Host the `.dsk` on the same domain to avoid any setup.
- **Sound**: browsers block audio before a gesture. Sound starts on the first click inside the
  iframe; nothing to code.
- **Controls**: the bar offers disk, reset, sound and full screen. Reset needs a second click
  (or a long press) and confirms with a short message. The iframe needs
  `allow="autoplay; fullscreen"` for the full-screen button to work. Without it, a
  fallback full screen still fills the whole window (Escape to leave).
- **Keyboard**: it follows the click in the embed. Arrow keys and space are captured by the
  emulator as soon as the embed has focus.

### Floating-window button

To open the emulator above the page, without an address bar, load the integration script and
call `JSCPCFloat.open(url, width, height)`:

```html
<button type="button"
        onclick="JSCPCFloat.open('https://www.js-cpc.fr/play.html?cpctype=2', 640, 445)">
  Play
</button>
<script src="https://www.js-cpc.fr/js/ui/pages/embed-float.js"></script>
```

---

## ✨ Highlights

### 🚀 Performance

- **Raw speed**: the *Batman Forever* demo runs above **400 FPS**, without WebAssembly.
- **No build**: no Make, CMake or transpiler; the code is readable and editable in any browser.
- **JIT-friendly**: simple structures, no per-frame allocation, emulation loop decoupled from
  rendering (Canvas 2D or WebGPU).

### 🎯 Accuracy

- **ZEXALL**: the Z80 core passes all 67 conformance tests (registers, flags, documented and
  undocumented opcodes).
- **CRTC**: all four variants are emulated (HD6845S, UM6845R, MC6845, ASIC), including their
  horizontal synchronisation differences.
- **CPC+ / GX4000**: complete ASIC (4096-colour palette, 16×16 sprites, DMA, scroll), boot
  from the system cartridge (FR, UK, ES) or a game cartridge `.CPR`.
- **Peripherals**: µPD765 FDC, AMSDOS, tape, `.SNA` snapshots, Centronics printer.

### 🏗️ Modular architecture

| Module | Role |
| :--- | :--- |
| `core/cpu/Z80.js` | Complete, standalone Z80 processor |
| `core/audio/AY38910.js` | AY-3-8912 (usable for MSX, Spectrum, arcade) |
| `core/peripherals/FDC_Controller.js` | NEC µPD765 floppy disk controller |
| `core/video/*` | CRTC, Gate Array, ASIC, pixel rendering |
| `adapters/graphics/*` | Canvas 2D, WebGPU and filters (Sharp Bilinear, CRT, anti-staircase) |

---

## 🛠️ Specifications

| Component | Details |
| :--- | :--- |
| **CPU** | Zilog Z80 (ZEXALL 67/67) |
| **Video** | Gate Array, CPC+ ASIC, CRTC types 0–3, Canvas 2D / WebGPU |
| **Audio** | AY-3-8912 through the Web Audio API (ABC stereo or mono) |
| **Memory** | 64 / 128 KB, 512 KB and 4 MB expansions, CPC+ banking |
| **Peripherals** | PPI 8255, FDC, 10×8 keyboard, joystick, printer |
| **Formats** | `.dsk`, `.sna`, `.cpr`, `.cdt`/`.wav`, `.zip` |
| **Machines** | CPC 464, 664, 6128, 464+, 6128+, GX4000 |

---

## 📂 Repository layout

```text
cpc-pilote.mjs              # headless CLI driver (Node 18+, no dependencies)
SRC/
├── core/
│   ├── cpu/          # Z80 (ZEXALL)
│   ├── audio/        # AY-3-8910
│   ├── video/        # MC6845, Gate Array, ASIC, Display
│   ├── memory/       # RAM/ROM, banking, firmware loading
│   ├── peripherals/  # FDC, DSK, tape, keyboard, lightgun, snapshots, cartridges
│   └── system/       # Config, Emulator_Core, Emulator_Setup, loader
├── adapters/         # Canvas 2D, WebGPU, DOM, Web Audio
├── tools/            # Parsers and utilities (ZIP, formatting, disassembler)
├── libs/             # Third-party dependencies (inflate, JSZip)
└── ui/               # Pages and integration (cpc-blank, debugger, play, embed-float, i18n)
examples/cpc-minimal.html   # minimal page, reference <script> list
examples/wonder-boy-*.cmd   # record a game / replay it (Windows)
scripts/sync-site.mjs       # SRC/ → site/js/ (website mirror)
ROM/                        # Amstrad ROMs (firmware, BASIC, AMSDOS, CPC+) — see ROM/README.md
```

`SRC/` is the **only hand-edited copy**: the website pages load their scripts through relative
paths (`js/core/cpu/Z80.js`) and therefore consume a `site/js/` mirror, kept out of this
repository. To work on the site:

```bash
node scripts/sync-site.mjs           # SRC/ → site/js/
node scripts/sync-site.mjs --check   # verifies the mirror is identical
```

---

## 🚀 Quick start (self-hosted)

The engine relies on **global singletons** loaded in a strict dependency order; it exposes no
`import` API. [`examples/cpc-minimal.html`](examples/cpc-minimal.html) gives the ordered list
of `<script>` tags and a complete example.

### 1. Required DOM elements

```html
<canvas id="screen" width="768" height="272"></canvas>
<span id="status"></span>
<span id="drivea-led"></span><span id="driveb-led"></span>
<span id="tape-counter"></span>
<select id="snapshot">
  <option value="boot_cpc6128" selected>CPC 6128</option>
  <option value="boot_cpc464">CPC 464</option>
  <option value="boot_6128plus">CPC 6128+</option>
</select>
<!-- + the hidden fields listed in examples/cpc-minimal.html -->
```

`Emulator_Setup.js`, loaded last, calls `AppMain.reset()` then `AppMain.loadInitialRoms()` as
soon as the DOM is ready: the BASIC prompt appears with no extra code, provided the `ROM/`
files are present.

### 2. Load a disk, a snapshot or a cartridge

```javascript
var xhr = new XMLHttpRequest();
xhr.open('GET', '/DSK/myGame.dsk', true);
xhr.responseType = 'arraybuffer';

xhr.onload = function () {
    if (xhr.status !== 200 && xhr.status !== 0) return;
    var data = new Uint8Array(xhr.response);

    // .DSK disk → drive A
    Floppy_Drive_A.diskImage = DSK_Parser.parseFile(data);
    CPC_INPUT.keyboard.autotype('RUN"myGame.bas\r');   // typed in sync with frames

    // .SNA snapshot
    // SNA_Parser.parseFile(data);
    // Emulator_Core.resumeEmulator();

    // CPC+ .CPR cartridge (game)
    // window.files['AUTOLOAD/game.cpr'] = data;
    // window.currentCprPath = 'AUTOLOAD/game.cpr';
    // Emulator_Core.hardReset();
};
xhr.send();
```

### 3. Control the emulator

```javascript
Emulator_Core.pauseEmulator();
Emulator_Core.resumeEmulator();
Emulator_Core.hardReset();      // re-reads #snapshot (model) and reloads the ROMs
Config_Manager.setVolume(80);   // 0–100
toggleTurbo();                  // ×20, audio disabled automatically
```

### 4. Sound

Browsers block an `AudioContext` before a user gesture. `UI_Manager.bindSoundButton()` (called
by `Emulator_Setup.js`) arms the resume on the first gesture. On a page without that button:

```javascript
UI_Manager.bindAudioResume('pointerdown keydown');
// or, from your own handler:
await Audio_Output.Resume();
Emulator_Core.resumeEmulator();
```

### 5. Expected `ROM/` tree

```text
ROM/
├── english/  464.ROM  664.ROM  6128.ROM  BASIC1-0.ROM  BASIC1-1.ROM  CPC_PLUS.CPR
├── french/   …  CPC_PLUS.CPR
├── spanish/  …  CPC_PLUS.CPR
├── 6128P.ROM          ← CPC+ OS (root, no per-language copy)
├── AMSDOS_0.5.ROM
└── AMSDOS_0.7.ROM     ← AMSDOS for the CPC+
```

The firmware language comes from the `firmware` cookie (`english` by default): it selects the
ROM folder **and** the CPC+ system cartridge (`CPC_PLUS.CPR` of that folder). Changing the
firmware from the settings window reloads the page — the firmware injects code and changes
global state across dozens of objects, which used to be left inconsistent on a hot switch.

The ROMs in this folder are included in the repository under Amstrad's permission — see
[`ROM/README.md`](ROM/README.md).

---

## 🛠️ Node.js usage — without a browser

The whole engine runs in Node: no browser, no canvas, no WebAudio, no build step and no
dependency to install. `cpc-pilote.mjs` loads the same files as the website (`SRC/`, or `js/`
when it exists) and drives them from the terminal. This is the mode for workshop scripts,
servers and continuous integration (GitHub Actions), where there is no screen.

The driver does three things:

- **catalogue**: read a `.DSK` without starting a game;
- **capture**: write the picture of a game after N seconds, as a PNG;
- **check**: replay a recorded game and compare the screen CRC32.

The parsers can also be used outside the engine: no ROM, no canvas and no audio are needed to
read a `.DSK`, `.SNA` or `.CPR`. These modules are classic scripts (they declare a global,
without `export`): they are not imported, they are evaluated (`vm.runInThisContext` with a
`filename`).

### Read a disk, without starting a game

```bash
node cpc-pilote.mjs --dsk DSK/WONDER.DSK --dsk-list
```

```text
[dsk-list] lecteur A (WONDER.DSK) : 4 fichier(s)
  WONDER.BAS      768 octets
  WONDER0.BIN   11264 octets
  WONDER1.BIN   37888 octets
  WONDER2.BIN   12544 octets
```

The driver messages are in French; here they mean “drive A (WONDER.DSK): 4 files”, then one
line per file with its size. Even without a display the machine boots fully: ROM, BASIC,
AMSDOS, floppy controller, then the disk goes into drive A.

### A game in one command: disk, key, wait, capture

```bash
node cpc-pilote.mjs --dsk DSK/WONDER.DSK --type 'RUN"WONDER\n' --wait 20 --screenshot screen.png
```

`--screenshot` writes a 768×272 PNG (`screen.ppm` when the requested extension is `.ppm`).
The CLI follows real time: `--wait 20` lasts about 20 seconds. For long work, split the run
into several commands and keep the machine in a `--cpc` file.

```bash
# A virtual CPC kept in a file from one command to the next
node cpc-pilote.mjs --cpc game.cpc --new --dsk DSK/PHX.DSK
node cpc-pilote.mjs --cpc game.cpc --type 'RUN"PHX.\r' --wait 10
node cpc-pilote.mjs --cpc game.cpc --bp-pc BE35 --run --dump
```

Each command reloads the state, applies its options in the order written, then writes the state
back: the machine continues exactly where the previous command left it.

### A game in a JSON scenario

The driver can open a minimal video window (Chrome or Edge) that takes the keyboard: arrows,
letters, digits, Ctrl, Alt, Shift. Play by hand, then **F5** stops the simulation and
`--scenario-save FILE` writes the game to a **scenario** file. That file holds only the
keys, no machine state: the start-up options already passed become `presteps`, and each key
is dated by its frame. `--scenario FILE` then replays the game from a switched-off CPC, with
nothing to type. (`--replay-save` keeps the old `js-cpc-replay` format, dated in T-states,
which `--replay` reads.)
The window also plays the CPC sound: **F6** mutes and unmutes it, and the sound stops
by itself when the simulation stops or pauses.

To replay a game from a switched-off CPC, describe the whole start-up in a
**scenario** `js-cpc-scenario`: a readable JSON, editable by hand, that a program can also
write to test a game or a demo. It has two parts: `presteps` for the start-up, `steps` for the
keys dated in frames.

```json
{
  "format": "js-cpc-scenario",
  "version": 2,
  "note": "Keys played by hand, line:column",
  "presteps": [
    ["--dsk", "DSK/WONDER.DSK"],
    ["--type", "RUN\"WONDER\n"],
    ["--wait", "20"]
  ],
  "steps": [
    [1012, "keydown", "Digit1"],
    [1028, "keyup", "Digit1"],
    [1228, "keydown", "9:3"]
  ],
  "after": 1504
}
```

- `presteps`: command-line options, run first.
- `steps`: `[FRAME, "keydown"|"keyup", "LINE:COLUMN"]`. Frame 0 is the start of the scenario;
  `FRAME` also accepts `"frame1200"`. `LINE:COLUMN` is the raw CPC keyboard position (line
  0-9, column 0-7); a key name (`Digit1`, `SPACE`, `FIRE1`…) also works.
- `after`: the frames run after the last key (optional).

```bash
node cpc-pilote.mjs --scenario wonder-niveau1.json --screen-hash
# [screen-hash] CRC32=96E840BC · écran non vide (768x272)
```

The keys are dated in frames, as when you play in the video window: there is no launch command
to remember, and the same scenario always gives the same CRC32. So it is a regression test:
change the engine, run it again, compare the hash.

`wonder-niveau1.json` is the complete example: 3 presteps and 312 key steps for round 1 of Wonder
Boy, with no snapshot. The short form still works: `steps` then holds flat options
(`["--wait", "20"]`, `["--key", "Digit1:300"]`).

Two ready-to-run launchers (Windows):
[`examples/wonder-boy-enregistrer.cmd`](examples/wonder-boy-enregistrer.cmd) records the keys,
and [`examples/wonder-boy-rejouer.cmd`](examples/wonder-boy-rejouer.cmd) replays the scenario.
On Linux or macOS, use the `node` lines above. The recorder only loads the disk: type
`RUN"WONDER`, Enter and `1` yourself in the window, and those keys are recorded like the
others. The replay types them again, so nothing is pressed twice.

### Development and debugging — the `cpc-pilote.mjs` command-line driver

```bash
node cpc-pilote.mjs --help
```

Prints every option and a few examples. `node cpc-pilote.mjs` with no option also prints the
help.

Development and debugging tools: breakpoints (PC, register, opcode, memory), single-stepping,
disassembly, memory read/write, access tracing, instruction history, registers, snapshots and
sprite/sound extraction.

Recent options for assisted development: `--crtc TYPE` selects the CRTC variant
(`0`/HD6845S, `1`/UM6845R, `2`/MC6845, `3`/CPC+ ASIC; default `type1` on 6128,
`type3` on CPC+), kept in the `--cpc` state. `--load-bin FILE[,ADDR][:EXEC][:H][:PHYS]``--load-bin FILE[,ADDR][:EXEC][:H][:PHYS]` loads a
host binary into RAM (address or label; `:PHYS` = physical RAM) and
`--save-bin FILE,ADDR,LENGTH[:PHYS]` extracts a memory region as raw binary. `--sym FILE`
loads `LABEL = HEX` symbols (`0x`, `$`, `&`, `#` prefixes, `DEF LABEL #HEX` form)
usable as addresses everywhere. `--bp-w` / `--bp-r` are memory watchpoints (`:change`
ignores identical writes, `&mask` filters bits) and `--bp-out` / `--bp-in` are I/O port
breakpoints (`--trace-io` traces I/O accesses). For frame-by-frame work: `--frames N`,
`--until-vbl`, `--bp-vbl` and `--bp-count N` (Nth hit). `--peek-phys` / `--poke-phys`
access linear physical RAM, `--screen-hash` computes the visible screen CRC32 and
`--screenshot screen.png` writes a native PNG; `--dsk-put` accepts `H[,EXEC]` for an
execution address separate from the load address. `--json` covers every action (one JSON
line per action) and the `--run` event includes `deltaTStates`, `deltaInstructions`,
`framesElapsed` and the screen hash; the exit code is `2` when a `--run` with a breakpoint
reaches `--timeout` without hitting it.

The driver **is not an interactive program**: each run executes the options in the order they
are written, then stops and returns to the shell. `--run` is not required to start: it only
asks to run until the next breakpoint or `--timeout` (30 emulated seconds by default). Without
`--run`, only `--wait`, `--key`, `--ticks`… advance the machine.

Stopping cleanly: the driver stops by itself at the end of the command (and rewrites the
`--cpc` state file if any); an option error exits with a non-zero status. During a long run,
**Ctrl+C** interrupts it immediately, but the `--cpc` state is then not rewritten — split the
work into shorter commands to keep it.

The driver looks for the engine in `js/` if present (website), otherwise in `SRC/` (this
repository). It reads ROMs from `ROM/` at the repository root, where they are already
provided.

With `--json`, every action writes one JSON line instead of text, ready for a script to read;
`--screen-hash` is meant for CI tests, and the exit code is `2` when a `--run` with a
breakpoint reaches `--timeout` without hitting it.

Full reference (breakpoints, memory, ASIC, sprites, YM/WAV audio, snapshots, disk creation…):
`node cpc-pilote.mjs --help`.

---

## ✅ Z80 conformance

[ZEXALL](https://github.com/agn453/ZEXALL) is the Z80 reference test suite: 67 tests covering
every opcode, flag and documented or undocumented behaviour. The engine's core passes
**67/67, 0 errors** (5,764,195,500 instructions, 14,116,426,828 T-states).

ZEXALL checks *semantics* (registers, flags, memory), not *duration*: the T-state counting
follows the engine's own internal-cycle model, which is enough to drive the CRTC and the
display.

---

## 🌐 Live demo

The complete implementation, with its interface, catalogue and integrations:

👉 **[www.js-cpc.fr](https://www.js-cpc.fr)** — embed generator:
**[embed.html](https://www.js-cpc.fr/embed.html)**

---

## 📜 Licence

Released under the **MIT** licence: the CPU, audio, video and peripheral modules can be freely
reused in your own projects.

The Amstrad ROMs (firmware, BASIC, AMSDOS, system cartridges) are included in `ROM/` under the
permission granted by Amstrad plc to emulator authors (Cliff Lawson, 1999): copyright messages
are left unaltered, no charge is made for the ROMs, and Amstrad retains its copyright. Part of
the CPC ROM code (Locomotive BASIC, AMSDOS) is copyright Locomotive Software. See
[`ROM/README.md`](ROM/README.md) for the full quote. Games, disks, tapes and snapshots are not
distributed in this repository.

---

> **Why JS-CPC?** To put a complete Amstrad CPC in a web page — iframe embed, pop-up window or
> embedded engine — without WebAssembly, without a build step and without heavy dependencies.
