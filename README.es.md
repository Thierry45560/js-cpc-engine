# JS-CPC Engine 🚀
### Motor de emulación Amstrad CPC / CPC+ / GX4000 en JavaScript

[Français](README.md) · [English](README.uk.md) · **Español**

**JS-CPC** es un motor de emulación escrito en JavaScript moderno, sin compilación ni
WebAssembly. Emula un Amstrad CPC 464, 664, 6128, un CPC+ (464+/6128+) y un GX4000:
CPU Z80, CRTC (4 tipos), Gate Array, ASIC del CPC+, AY-3-8912, disquetera, cinta, cartuchos,
teclado y joystick.

El motor es **modular**: el Z80, el AY o el controlador de disquete pueden extraerse y
reutilizarse por separado, y el emulador completo se integra en cualquier sitio web en unas
pocas líneas — véase la sección **Integrar el emulador en su sitio**.

Este repositorio contiene **solo el motor y sus dependencias**. El sitio
[www.js-cpc.fr](https://www.js-cpc.fr) (páginas, catálogos, ROMs, discos, miniaturas) no está
versionado aquí.

---

## 🖼️ Integrar el emulador en su sitio

La forma más sencilla de ofrecer un Amstrad CPC jugable en su página: **sin instalación y sin
escribir ningún script**. La pantalla sola la sirve `play.html`, pensada para mostrarse en un
iframe (o una ventana).

### Generador de código

👉 **[www.js-cpc.fr/embed.html](https://www.js-cpc.fr/embed.html)** — también en
[francés](https://www.js-cpc.fr/embed.html) y
[español](https://www.js-cpc.fr/es/embed.html).

Elija la máquina, la anchura y un juego opcional: la página muestra la URL, las dimensiones y
dos fragmentos listos para copiar — un **iframe incrustado** y un **botón de ventana flotante**.

### Iframe incrustado

```html
<iframe
  src="https://www.js-cpc.fr/play.html?game=https%3A%2F%2Fejemplo.com%2Fjuego.dsk&cpctype=2&width=640"
  width="640"
  height="445"
  style="border:0;display:block;max-width:100%;height:auto;aspect-ratio:783/544"
  title="JS-CPC — emulador Amstrad CPC"
  loading="lazy"
  allow="autoplay; fullscreen"
  allowfullscreen></iframe>
```

Sin `game`, el iframe arranca en el BASIC del modelo elegido: el visitante puede cargar su
propio disco o escribir un programa.

### Parámetros de URL de `play.html`

| Parámetro | Valores | Función |
| :--- | :--- | :--- |
| `game` | URL **absoluta** (`.dsk`, `.sna`, `.cpr`) | Medio cargado al arrancar. Su servidor debe permitir CORS. |
| `cpctype` | `0` = CPC 464 · `1` = CPC 664 · `2` = CPC 6128 · `4` = CPC 6128+ | Máquina emulada. Por defecto: CPC 6128. |
| `width` | 200 a 1600 (por defecto `640`) | Anchura de la pantalla en píxeles; la altura sigue la proporción del CPC. |
| `crop` | `1` | Recorta a la zona activa del CPC, sin overscan (proporción 640/400). |
| `ui` | `0` · `1` | Barra de controles de solo texto en la parte superior (disquete, reset, sonido, pantalla completa), superpuesta a la imagen para no añadir altura. Aparece al pasar el ratón por la parte superior, con el foco y al tocar; `0` la quita para una pantalla desnuda. Por defecto: visible. |
| `lang` | `fr`, `en`, `es` | Idioma del aviso «Haz clic para jugar». |

Notas de integración:

- **CORS**: un archivo servido desde otro dominio debe responder con
  `Access-Control-Allow-Origin`. Aloje el `.dsk` en el mismo dominio para evitar ajustes.
- **Sonido**: los navegadores bloquean el audio antes de una interacción. El sonido arranca
  con el primer clic dentro del iframe; no hay nada que programar.
- **Controles**: la barra ofrece disquete, reset, sonido y pantalla completa. El reset pide un
  segundo clic (o una pulsación larga) y confirma con un mensaje corto. El iframe debe llevar
  `allow="autoplay; fullscreen"` para que funcione el botón de pantalla completa. Si
  falta, una pantalla completa de reserva llena igualmente toda la ventana (Escape para salir).
- **Teclado**: sigue el clic en el iframe. Las flechas y la barra espaciadora los captura el
  emulador en cuanto el iframe tiene el foco.

### Botón de ventana flotante

Para abrir el emulador sobre la página, sin barra de direcciones, cargue el script de
integración y llame a `JSCPCFloat.open(url, anchura, altura)`:

```html
<button type="button"
        onclick="JSCPCFloat.open('https://www.js-cpc.fr/play.html?cpctype=2', 640, 445)">
  Jugar
</button>
<script src="https://www.js-cpc.fr/js/ui/pages/embed-float.js"></script>
```

El script también está en este repositorio:
[`SRC/ui/pages/embed-float.js`](SRC/ui/pages/embed-float.js).

---

## ✨ Puntos fuertes

### 🚀 Rendimiento

- **Velocidad bruta**: la demo *Batman Forever* supera los **400 FPS**, sin WebAssembly.
- **Sin compilación**: ni Make, ni CMake, ni transpilador; el código se lee y se modifica en
  cualquier navegador.
- **Optimizado para el JIT**: estructuras simples, sin asignaciones por fotograma, bucle de
  emulación desacoplado del renderizado (Canvas 2D o WebGPU).

### 🎯 Precisión

- **ZEXALL**: el núcleo Z80 supera las 67 pruebas de conformidad (registros, banderas,
  opcodes documentados y no documentados).
- **CRTC**: se emulan las cuatro variantes (HD6845S, UM6845R, MC6845, ASIC), incluidas sus
  diferencias de sincronización horizontal.
- **CPC+ / GX4000**: ASIC completo (paleta de 4096 colores, sprites 16×16, DMA, scroll),
  arranque desde el cartucho de sistema (FR, UK, ES) o un cartucho de juego `.CPR`.
- **Periféricos**: FDC µPD765, AMSDOS, cinta, snapshots `.SNA`, impresora Centronics.

### 🏗️ Arquitectura modular

| Módulo | Función |
| :--- | :--- |
| `core/cpu/Z80.js` | Procesador Z80 completo y autónomo |
| `core/audio/AY38910.js` | AY-3-8912 (utilizable en MSX, Spectrum, arcade) |
| `core/peripherals/FDC_Controller.js` | Controlador de disquete NEC µPD765 |
| `core/video/*` | CRTC, Gate Array, ASIC, renderizado de píxeles |
| `adapters/graphics/*` | Canvas 2D, WebGPU y filtros (Sharp Bilinear, CRT, antiescalera) |

---

## 🛠️ Especificaciones

| Componente | Detalles |
| :--- | :--- |
| **CPU** | Zilog Z80 (ZEXALL 67/67) |
| **Vídeo** | Gate Array, ASIC del CPC+, CRTC tipos 0–3, Canvas 2D / WebGPU |
| **Audio** | AY-3-8912 mediante Web Audio API (estéreo ABC o mono) |
| **Memoria** | 64 / 128 KB, ampliación de 512 KB, banking del CPC+ |
| **Periféricos** | PPI 8255, FDC, teclado 10×8, joystick, impresora |
| **Formatos** | `.dsk`, `.sna`, `.cpr`, `.cdt`/`.wav`, `.zip` |
| **Máquinas** | CPC 464, 664, 6128, 464+, 6128+, GX4000 |

---

## 📂 Estructura del repositorio

```text
SRC/
├── core/
│   ├── cpu/          # Z80 (ZEXALL)
│   ├── audio/        # AY-3-8910
│   ├── video/        # MC6845, Gate Array, ASIC, Display
│   ├── memory/       # RAM/ROM, banking, carga de firmwares
│   ├── peripherals/  # FDC, DSK, cinta, teclado, snapshots, cartuchos
│   └── system/       # Config, Emulator_Core, Emulator_Setup, loader
├── adapters/         # Canvas 2D, WebGPU, DOM, Web Audio
├── tools/            # Analizadores y utilidades (ZIP, formato, desensamblador)
├── libs/             # Dependencias de terceros (inflate, JSZip)
└── ui/               # Páginas e integración (cpc-blank, play, embed-float, i18n)
examples/cpc-minimal.html   # página mínima, lista de referencia de <script>
scripts/sync-site.mjs       # SRC/ → site/js/ (espejo del sitio web)
```

`SRC/` es la **única copia editada a mano**: las páginas del sitio cargan sus scripts por rutas
relativas (`js/core/cpu/Z80.js`) y consumen por tanto un espejo `site/js/`, fuera de este
repositorio. Para trabajar en el sitio:

```bash
node scripts/sync-site.mjs           # SRC/ → site/js/
node scripts/sync-site.mjs --check   # comprueba que el espejo es idéntico
```

---

## 🚀 Inicio rápido (autoalojado)

El motor funciona con **singletons globales** cargados en un orden estricto de dependencias; no
expone una API `import`. [`examples/cpc-minimal.html`](examples/cpc-minimal.html) da la lista
ordenada de etiquetas `<script>` y un ejemplo completo.

### 1. Elementos DOM necesarios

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
<!-- + los campos ocultos indicados en examples/cpc-minimal.html -->
```

`Emulator_Setup.js`, cargado al final, llama a `AppMain.reset()` y luego a
`AppMain.loadInitialRoms()` en cuanto el DOM está listo: el prompt BASIC aparece sin más
código, siempre que estén presentes los archivos `ROM/`.

### 2. Cargar un disco, un snapshot o un cartucho

```javascript
var xhr = new XMLHttpRequest();
xhr.open('GET', '/DSK/miJuego.dsk', true);
xhr.responseType = 'arraybuffer';

xhr.onload = function () {
    if (xhr.status !== 200 && xhr.status !== 0) return;
    var data = new Uint8Array(xhr.response);

    // Disco .DSK → unidad A
    Floppy_Drive_A.diskImage = DSK_Parser.parseFile(data);
    CPC_INPUT.keyboard.autotype('RUN"miJuego.bas\r');   // escritura sincronizada con los frames

    // Snapshot .SNA
    // SNA_Parser.parseFile(data);
    // Emulator_Core.resumeEmulator();

    // Cartucho CPC+ .CPR (juego)
    // window.files['AUTOLOAD/juego.cpr'] = data;
    // window.currentCprPath = 'AUTOLOAD/juego.cpr';
    // Emulator_Core.hardReset();
};
xhr.send();
```

### 3. Controlar el emulador

```javascript
Emulator_Core.pauseEmulator();
Emulator_Core.resumeEmulator();
Emulator_Core.hardReset();      // relee #snapshot (modelo) y recarga las ROMs
Config_Manager.setVolume(80);   // 0–100
toggleTurbo();                  // ×20, audio desactivado automáticamente
```

### 4. Sonido

Los navegadores bloquean un `AudioContext` antes de una interacción. `UI_Manager.bindSoundButton()`
(llamado por `Emulator_Setup.js`) prepara la reanudación en el primer gesto. En una página sin
ese botón:

```javascript
UI_Manager.bindAudioResume('pointerdown keydown');
// o, desde su propio manejador:
await Audio_Output.Resume();
Emulator_Core.resumeEmulator();
```

### 5. Árbol `ROM/` esperado

```text
ROM/
├── english/  464.ROM  664.ROM  6128.ROM  BASIC1-0.ROM  BASIC1-1.ROM  CPC_PLUS.CPR
├── french/   …  CPC_PLUS.CPR
├── spanish/  …  CPC_PLUS.CPR
├── 6128P.ROM          ← OS del CPC+ (raíz, sin copia por idioma)
├── AMSDOS_0.5.ROM
└── AMSDOS_0.7.ROM     ← AMSDOS de los CPC+
```

El idioma del firmware se lee en la cookie `firmware` (`english` por defecto): elige la carpeta
de ROMs **y** el cartucho de sistema del CPC+ (`CPC_PLUS.CPR` de esa carpeta). Cambiar el
firmware desde la ventana de configuración recarga la página — el firmware inyecta código y
modifica el estado global de decenas de objetos, que un cambio en caliente dejaba incoherente.

---

## 🛠️ Uso con Node.js — sin navegador

Para catalogación o herramientas de línea de comandos, los analizadores se extraen del motor:
no hacen falta ROM, ni canvas, ni audio para leer un `.DSK`, un `.SNA` o un `.CPR`. Estos
módulos son scripts clásicos (declaran un global, sin `export`): no se importan, se evalúan
(`vm.runInThisContext` con un `filename`).

---

## ✅ Conformidad Z80

[ZEXALL](https://github.com/agn453/ZEXALL) es la referencia de conformidad del Z80: 67 pruebas
que cubren todos los opcodes, banderas y comportamientos documentados o no. El núcleo del
motor supera **67/67, 0 errores** (5 764 195 500 instrucciones, 14 116 426 828 T-states).

ZEXALL comprueba la *semántica* (registros, banderas, memoria), no la *duración*: el recuento
de T-states sigue un modelo de ciclos internos propio del motor, suficiente para pilotar el
CRTC y la pantalla.

---

## 🌐 Demostración

La implementación completa, con interfaz, catálogo e integraciones:

👉 **[www.js-cpc.fr](https://www.js-cpc.fr)** — generador de integración:
**[embed.html](https://www.js-cpc.fr/embed.html)**

---

## 📜 Licencia

Proyecto bajo licencia **MIT**: los módulos de CPU, audio, vídeo y periféricos pueden
reutilizarse libremente en sus propios proyectos.

Las ROMs de Amstrad (firmware, BASIC, AMSDOS, cartuchos de sistema) no se distribuyen en este
repositorio: Amstrad autoriza su redistribución con emuladores, pero debe obtener los archivos
y respetar la licencia que los acompaña.

---

> **¿Por qué JS-CPC?** Para integrar un Amstrad CPC completo en una página web — iframe,
> ventana o motor embebido — sin WebAssembly, sin compilación y sin dependencias pesadas.
