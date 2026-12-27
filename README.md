# JS-CPC Engine 🚀
### Moteur d'émulation Amstrad CPC / CPC+ / GX4000 en JavaScript

**Français** · [English](README.uk.md) · [Español](README.es.md)

**JS-CPC** est un moteur d'émulation écrit en JavaScript moderne, sans compilation ni
WebAssembly. Il émule un Amstrad CPC 464, 664, 6128, un CPC+ (464+/6128+) et un GX4000 :
CPU Z80, CRTC (4 types), Gate Array, ASIC CPC+, AY-3-8912, lecteur de disquette, cassette,
cartouches, clavier et joystick.

Le moteur est **modulaire** : le Z80, l'AY ou le contrôleur de disquette peuvent être
extraits et réutilisés seuls, et l'émulateur entier s'intègre dans n'importe quel site
en quelques lignes — voir la section **Intégrer l'émulateur sur votre site**.

Ce dépôt contient **le moteur, le pilote en ligne de commande, les ROMs Amstrad et leurs
dépendances**. Le site [www.js-cpc.fr](https://www.js-cpc.fr) (pages, catalogues, disquettes,
miniatures) n'est pas versionné ici.

---

## 📥 Récupérer le code depuis GitHub

Prérequis : [Git](https://git-scm.com/) et [Node.js 18 ou plus](https://nodejs.org/).
Aucune dépendance npm à installer.

```bash
git clone https://github.com/Thierry45560/js-cpc-engine.git
cd js-cpc-engine
node cpc-pilote.mjs --help
```

Pour mettre à jour une copie déjà clonée :

```bash
cd js-cpc-engine
git pull
```

Sans Git, sur GitHub, bouton **Code → Download ZIP**, puis décompressez l'archive et
placez-vous dans le dossier obtenu.

Le dépôt contient le moteur (`SRC/`), le pilote (`cpc-pilote.mjs`) et les ROMs Amstrad dans
`ROM/` (redistribuées sous la permission d'Amstrad, voir [`ROM/README.md`](ROM/README.md)).
Les disquettes, snapshots et le site ne sont pas versionnés : fournissez vos propres
images de disquette (par exemple dans `DSK/`).

---

## 🖼️ Intégrer l'émulateur sur votre site

C'est le moyen le plus simple de proposer un Amstrad CPC jouable sur votre page :
**aucune installation, aucun script à écrire**. L'écran seul est servi par `play.html`,
conçu pour être affiché dans une iframe (ou une fenêtre).

### Générateur de code

👉 **[www.js-cpc.fr/embed.html](https://www.js-cpc.fr/embed.html)** — versions
[anglaise](https://www.js-cpc.fr/en/embed.html) et
[espagnole](https://www.js-cpc.fr/es/embed.html).

Choisissez la machine, la largeur, un jeu éventuel : la page affiche l'URL, les dimensions
et deux extraits prêts à copier — un **encart iframe** et un **bouton « fenêtre volante »**.

### Encart iframe

```html
<iframe
  src="https://www.js-cpc.fr/play.html?game=https%3A%2F%2Fexemple.com%2Fjeu.dsk&cpctype=2&width=640"
  width="640"
  height="445"
  style="border:0;display:block;max-width:100%;height:auto;aspect-ratio:783/544"
  title="JS-CPC — émulateur Amstrad CPC"
  loading="lazy"
  allow="autoplay; fullscreen"
  allowfullscreen></iframe>
```

Sans `game`, l'iframe démarre sur le BASIC du modèle choisi : le visiteur peut alors
charger sa propre disquette ou taper son programme.

### Paramètres d'URL de `play.html`

| Paramètre | Valeurs | Rôle |
| :--- | :--- | :--- |
| `game` | URL **absolue** (`.dsk`, `.sna`, `.cpr`) | Média chargé au démarrage. Le serveur qui l'héberge doit autoriser le CORS. |
| `cpctype` | `0` = CPC 464 · `1` = CPC 664 · `2` = CPC 6128 · `4` = CPC 6128+ | Machine émulée. Par défaut : CPC 6128. |
| `width` | 200 à 1600 (défaut `640`) | Largeur de l'écran en pixels ; la hauteur suit le ratio CPC. |
| `crop` | `1` | Recadre sur la zone active du CPC, sans overscan (ratio 640/400). |
| `ui` | `0` · `1` | Bandeau de contrôles en texte, en haut de l'écran (disquette, reset, son, plein écran), superposé à l'image : il n'ajoute aucune hauteur. Révélé au survol du haut de l'écran, au focus et au tap ; `0` le retire pour un écran nu. Défaut : affiché. |
| `lang` | `fr`, `en`, `es` | Langue de l'indication « Cliquez pour jouer ». |

Notes d'intégration :

- **CORS** : un fichier servi depuis un autre domaine doit répondre avec
  `Access-Control-Allow-Origin`. Hébergez le `.dsk` sur le même domaine pour éviter tout réglage.
- **Son** : les navigateurs bloquent l'audio avant une interaction. Le son démarre au premier
  clic dans l'iframe ; rien à coder.
- **Contrôles** : la barre propose disquette, reset, son et plein écran. Le reset demande
  un second clic (ou un appui long) et confirme par un message court. L'iframe doit porter
  `allow="autoplay; fullscreen"` pour que le bouton plein écran fonctionne. À défaut,
  un plein écran de secours remplit quand même toute la fenêtre (Échap pour en sortir).
- **Clavier** : il suit le clic dans l'encart. Les flèches et la barre d'espace sont capturées
  par l'émulateur dès que l'encart a le focus.

### Bouton « fenêtre volante »

Pour ouvrir l'émulateur au-dessus de la page, sans barre d'adresse, chargez le script
d'intégration puis appelez `JSCPCFloat.open(url, largeur, hauteur)` :

```html
<button type="button"
        onclick="JSCPCFloat.open('https://www.js-cpc.fr/play.html?cpctype=2', 640, 445)">
  Jouer
</button>
<script src="https://www.js-cpc.fr/js/ui/pages/embed-float.js"></script>
```

---

## ✨ Points forts

### 🚀 Performance

- **Vitesse brute** : la démo *Batman Forever* tourne à plus de **400 FPS**, sans WebAssembly.
- **Zéro build** : pas de Make, CMake ni transpileur ; le code est lisible et modifiable dans
  n'importe quel navigateur.
- **Code optimisé pour le JIT** : structures simples, pas d'allocation par frame, boucle
  d'émulation découplée du rendu (Canvas 2D ou WebGPU).

### 🎯 Précision

- **ZEXALL** : le cœur Z80 passe les 67 tests de conformité (registres, drapeaux, opcodes
  documentés et non documentés).
- **CRTC** : les quatre variantes sont émulées (HD6845S, UM6845R, MC6845, ASIC), y compris
  leurs différences de synchronisation horizontale.
- **CPC+ / GX4000** : ASIC complet (palette 4096 couleurs, sprites 16×16, DMA, scroll),
  démarrage depuis la cartouche système (FR, UK, ES) ou une cartouche de jeu `.CPR`.
- **Périphériques** : FDC µPD765, AMSDOS, cassette, snapshot `.SNA`, imprimante Centronics.

### 🏗️ Architecture modulaire

| Module | Rôle |
| :--- | :--- |
| `core/cpu/Z80.js` | Processeur Z80 complet et autonome |
| `core/audio/AY38910.js` | AY-3-8912 (utilisable pour MSX, Spectrum, arcade) |
| `core/peripherals/FDC_Controller.js` | Contrôleur de disquette NEC µPD765 |
| `core/video/*` | CRTC, Gate Array, ASIC, rendu des pixels |
| `adapters/graphics/*` | Canvas 2D, WebGPU et filtres (Sharp Bilinear, CRT, anti-escalier) |

---

## 🛠️ Spécifications

| Composant | Détails |
| :--- | :--- |
| **CPU** | Zilog Z80 (ZEXALL 67/67) |
| **Vidéo** | Gate Array, ASIC CPC+, CRTC types 0–3, Canvas 2D / WebGPU |
| **Audio** | AY-3-8912 via Web Audio API (stéréo ABC ou mono) |
| **Mémoire** | 64 / 128 Ko, extension 512 Ko et 4 Mo, banking CPC+ |
| **Périphériques** | PPI 8255, FDC, clavier 10×8, joystick, imprimante |
| **Formats** | `.dsk`, `.sna`, `.cpr`, `.cdt`/`.wav`, `.zip` |
| **Machines** | CPC 464, 664, 6128, 464+, 6128+, GX4000 |

---

## 📂 Structure du dépôt

```text
cpc-pilote.mjs              # pilote CLI sans interface (Node 18+, aucune dépendance)
SRC/
├── core/
│   ├── cpu/          # Z80 (ZEXALL)
│   ├── audio/        # AY-3-8910
│   ├── video/        # MC6845, Gate Array, ASIC, Display
│   ├── memory/       # RAM/ROM, banking, chargement des firmwares
│   ├── peripherals/  # FDC, DSK, cassette, clavier, lightgun, snapshots, cartouches
│   └── system/       # Config, Emulator_Core, Emulator_Setup, loader
├── adapters/         # Canvas 2D, WebGPU, DOM, Web Audio
├── tools/            # Parseurs et utilitaires (ZIP, formatage, désassembleur)
├── libs/             # Dépendances tierces (inflate, JSZip)
└── ui/               # Pages et intégration (cpc-blank, debugger, play, embed-float, i18n)
examples/cpc-minimal.html   # page minimale, liste de référence des <script>
examples/wonder-boy-*.cmd   # enregistrer une partie / la rejouer (Windows)
scripts/sync-site.mjs       # SRC/ → site/js/ (miroir du site web)
ROM/                        # ROMs Amstrad (firmware, BASIC, AMSDOS, CPC+) — voir ROM/README.md
```

`SRC/` est la **seule copie éditée à la main** : les pages du site chargent leurs scripts
par des chemins relatifs (`js/core/cpu/Z80.js`) et consomment donc un miroir `site/js/`,
hors dépôt. Pour travailler sur le site :

```bash
node scripts/sync-site.mjs           # SRC/ → site/js/
node scripts/sync-site.mjs --check   # vérifie que le miroir est identique
```

---

## 🚀 Démarrage rapide (auto-hébergé)

Le moteur fonctionne par **singletons globaux** chargés dans un ordre strict de dépendances ;
il n'expose pas d'API `import`. [`examples/cpc-minimal.html`](examples/cpc-minimal.html)
donne la liste ordonnée des balises `<script>` et un exemple complet.

### 1. Éléments DOM requis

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
<!-- + les champs cachés listés dans examples/cpc-minimal.html -->
```

`Emulator_Setup.js`, chargé en dernier, appelle `AppMain.reset()` puis
`AppMain.loadInitialRoms()` dès que le DOM est prêt : le prompt BASIC apparaît sans autre
code, pour peu que les fichiers `ROM/` soient présents.

### 2. Charger une disquette, un snapshot ou une cartouche

```javascript
var xhr = new XMLHttpRequest();
xhr.open('GET', '/DSK/monJeu.dsk', true);
xhr.responseType = 'arraybuffer';

xhr.onload = function () {
    if (xhr.status !== 200 && xhr.status !== 0) return;
    var data = new Uint8Array(xhr.response);

    // Disquette .DSK → lecteur A
    Floppy_Drive_A.diskImage = DSK_Parser.parseFile(data);
    CPC_INPUT.keyboard.autotype('RUN"monJeu.bas\r');   // frappe synchronisée sur les frames

    // Snapshot .SNA
    // SNA_Parser.parseFile(data);
    // Emulator_Core.resumeEmulator();

    // Cartouche CPC+ .CPR (jeu)
    // window.files['AUTOLOAD/jeu.cpr'] = data;
    // window.currentCprPath = 'AUTOLOAD/jeu.cpr';
    // Emulator_Core.hardReset();
};
xhr.send();
```

### 3. Contrôler l'émulateur

```javascript
Emulator_Core.pauseEmulator();
Emulator_Core.resumeEmulator();
Emulator_Core.hardReset();      // relit #snapshot (modèle) et recharge les ROMs
Config_Manager.setVolume(80);   // 0–100
toggleTurbo();                  // ×20, audio coupé automatiquement
```

### 4. Son

Les navigateurs interdisent un `AudioContext` avant interaction. `UI_Manager.bindSoundButton()`
( appelé par `Emulator_Setup.js`) arme la reprise au premier geste. Sur une page sans ce
bouton :

```javascript
UI_Manager.bindAudioResume('pointerdown keydown');
// ou, depuis votre propre gestionnaire :
await Audio_Output.Resume();
Emulator_Core.resumeEmulator();
```

### 5. Arborescence `ROM/` attendue

```text
ROM/
├── english/  464.ROM  664.ROM  6128.ROM  BASIC1-0.ROM  BASIC1-1.ROM  CPC_PLUS.CPR
├── french/   …  CPC_PLUS.CPR
├── spanish/  …  CPC_PLUS.CPR
├── 6128P.ROM          ← OS CPC+ (racine, pas de copie par langue)
├── AMSDOS_0.5.ROM
└── AMSDOS_0.7.ROM     ← AMSDOS des CPC+
```

La langue du firmware est lue dans le cookie `firmware` (`english` par défaut) : elle choisit
le dossier de ROMs **et** la cartouche système du CPC+ (`CPC_PLUS.CPR` de ce dossier). Changer
de firmware depuis la fenêtre de configuration recharge la page — le firmware injecte du code
et modifie l'état global de dizaines d'objets, qu'un rechargement à chaud laissait incohérent.

---

## 🛠️ Usage Node.js — sans navigateur

Le moteur entier tourne dans Node : pas de navigateur, pas de canvas, pas de WebAudio, pas de
build, aucune dépendance à installer. `cpc-pilote.mjs` charge les mêmes fichiers que le site
(`SRC/`, ou `js/` s'il existe) et les pilote depuis le terminal. C'est le mode des scripts
d'atelier, des serveurs et de l'intégration continue (GitHub Actions), là où il n'y a pas
d'écran.

Le pilote sert à trois choses :

- **cataloguer** : lire un `.DSK` sans lancer de jeu ;
- **capturer** : produire l'image d'un jeu après N secondes, en PNG ;
- **vérifier** : rejouer une partie enregistrée et comparer le CRC32 de l'écran.

Les parseurs s'extraient aussi du moteur : aucune ROM, aucun canvas, aucun audio n'est
nécessaire pour lire un `.DSK`, un `.SNA` ou un `.CPR`. Ces modules sont des scripts
classiques (ils déclarent un global, sans `export`) : ils ne s'importent pas, ils s'évaluent
(`vm.runInThisContext` avec un `filename`).

### Lire une disquette, sans lancer de jeu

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

Même sans affichage, la machine démarre complètement : ROM, BASIC, AMSDOS, contrôleur de
disquette, puis la disquette est insérée dans le lecteur A.

### Un jeu en une commande : disquette, touche, attente, capture

```bash
node cpc-pilote.mjs --dsk DSK/WONDER.DSK --type 'RUN"WONDER\n' --wait 20 --screenshot ecran.png
```

`--screenshot` écrit un PNG de 768×272 (`ecran.ppm` si l'extension demandée est `.ppm`).
Le mode CLI suit le temps réel : `--wait 20` dure environ 20 secondes. Pour un travail long,
découpez la partie en plusieurs commandes et gardez la machine dans un fichier `--cpc`.

```bash
# Un CPC virtuel conservé dans un fichier d'une commande à l'autre
node cpc-pilote.mjs --cpc jeu.cpc --new --dsk DSK/PHX.DSK
node cpc-pilote.mjs --cpc jeu.cpc --type 'RUN"PHX.\r' --wait 10
node cpc-pilote.mjs --cpc jeu.cpc --bp-pc BE35 --run --dump
```

Chaque commande relit l'état, applique ses options dans l'ordre écrit, puis réécrit l'état :
la machine continue exactement là où la commande précédente l'a laissée.

### Une partie dans un scénario JSON

Le pilote peut ouvrir une fenêtre vidéo minimale (Chrome ou Edge) qui reçoit le clavier :
flèches, lettres, chiffres, Ctrl, Alt, Shift. On joue à la main, puis **F5** arrête la
simulation et `--scenario-save FICHIER` écrit la partie dans un fichier **scénario**. Ce
fichier ne garde que les touches, aucun état de machine : les options de démarrage déjà
passées deviennent `presteps`, chaque touche est datée par sa trame. `--scenario FICHIER`
rejoue alors la partie depuis un CPC éteint, sans rien retaper. (`--replay-save` garde
l'ancien format `js-cpc-replay`, daté en T-states, que `--replay` relit.)
La fenêtre joue aussi le son du CPC : **F6** coupe et remet le son, qui se coupe seul quand
la simulation s'arrête ou se met en pause.

Pour rejouer une partie depuis un CPC éteint, on décrit toute la mise en route dans un
**scénario** `js-cpc-scenario` : un JSON lisible, modifiable à la main, qu'un programme peut
aussi écrire pour tester un jeu ou une démo. Il a deux parties : `presteps` pour la mise en
route, `steps` pour les touches datées en trames.

```json
{
  "format": "js-cpc-scenario",
  "version": 2,
  "note": "Touches jouées à la main, ligne:colonne",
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

- `presteps` : des options de la ligne de commande, exécutées d'abord.
- `steps` : `[TRAME, "keydown"|"keyup", "LIGNE:COLONNE"]`. La trame 0 est le début du
  scénario ; `TRAME` accepte aussi `"frame1200"`. `LIGNE:COLONNE` est la position brute du
  clavier CPC (ligne 0-9, colonne 0-7) ; un nom de touche (`Digit1`, `SPACE`, `FIRE1`…)
  marche aussi.
- `after` : les trames jouées après la dernière touche (facultatif).

```bash
node cpc-pilote.mjs --scenario wonder-niveau1.json --screen-hash
# [screen-hash] CRC32=96E840BC · écran non vide (768x272)
```

Les touches sont datées en trames, comme quand on joue dans la fenêtre vidéo : aucune commande
de lancement à retenir, et le même scénario redonne toujours le même CRC32. C'est donc un test
de non-régression : changez le moteur, relancez, comparez le hash.

`wonder-niveau1.json` est l'exemple complet : 3 presteps et 312 étapes de touches pour la manche 1 de
Wonder Boy, sans snapshot. La forme courte reste acceptée : `steps` contient alors des options
à plat (`["--wait", "20"]`, `["--key", "Digit1:300"]`).

Deux lanceurs prêts à l'emploi (Windows) :
[`examples/wonder-boy-enregistrer.cmd`](examples/wonder-boy-enregistrer.cmd) pour capturer les
touches et [`examples/wonder-boy-rejouer.cmd`](examples/wonder-boy-rejouer.cmd) pour rejouer le
scénario. Sur Linux ou macOS, ce sont les lignes `node` ci-dessus. L'enregistreur ne charge que
la disquette : tapez vous-même `RUN"WONDER`, Entrée puis `1` dans la fenêtre, et ces touches sont
enregistrées avec les autres. Le rejeu les refait, donc rien n'est tapé deux fois.

### Développement et débogage — pilote en ligne de commande `cpc-pilote.mjs`

```bash
node cpc-pilote.mjs --help
```

Affiche toutes les options et quelques exemples. `node cpc-pilote.mjs` sans option affiche
aussi l'aide.

Outils de développement et de débogage : points d'arrêt (PC, registre, opcode, mémoire),
pas à pas, désassemblage, lecture/écriture mémoire, trace des accès, historique des
instructions, registres, snapshots et extraction de sprites/son.

Options récentes pour le développement assisté : `--crtc TYPE` choisit la variante de CRTC
(`0`/HD6845S, `1`/UM6845R, `2`/MC6845, `3`/ASIC CPC+ ; défaut `type1` sur 6128,
`type3` sur CPC+), conservée dans l'état `--cpc`. `--load-bin FICHIER[,ADR][:EXEC][:H][:PHYS]``--load-bin FICHIER[,ADR][:EXEC][:H][:PHYS]`
charge un binaire de l'hôte en RAM (adresse ou label ; `:PHYS` = RAM physique) et
`--save-bin FICHIER,ADR,LONGUEUR[:PHYS]` extrait une zone mémoire en binaire brut.
`--sym FICHIER` charge des symboles `LABEL = HEX` (préfixes `0x`, `$`, `&`, `#`, forme
`DEF LABEL #HEX`) utilisables comme adresses partout. `--bp-w` / `--bp-r` sont des
watchpoints mémoire (suffixe `:change` pour ignorer les écritures identiques, `&masque`
pour filtrer sur les bits) et `--bp-out` / `--bp-in` des points d'arrêt sur les ports E/S
(`--trace-io` trace les accès E/S). Pour le travail image par image : `--frames N`,
`--until-vbl`, `--bp-vbl` et `--bp-count N` (N-ième passage). `--peek-phys` /
`--poke-phys` accèdent à la RAM physique linéaire, `--screen-hash` calcule le CRC32 de
l'écran visible et `--screenshot ecran.png` produit un PNG natif ; `--dsk-put` accepte
`H[,EXEC]` pour une adresse d'exécution distincte de l'adresse de chargement. `--json`
couvre toutes les actions (une ligne JSON par action) et l'événement `--run` inclut
`deltaTStates`, `deltaInstructions`, `framesElapsed` et le hash d'écran ; le code de sortie
vaut `2` lorsqu'un `--run` avec point d'arrêt atteint `--timeout` sans l'atteindre.

Le pilote **n'est pas un programme interactif** : chaque lancement exécute les options dans
l'ordre où elles sont écrites, puis s'arrête et rend la main. `--run` n'est pas obligatoire
pour démarrer : il demande seulement d'exécuter jusqu'au prochain point d'arrêt ou jusqu'à
`--timeout` (30 secondes émulées par défaut). Sans `--run`, seules `--wait`, `--key`,
`--ticks`… font avancer la machine.

Pour arrêter proprement : le pilote s'arrête seul en fin de commande (et réécrit l'état
`--cpc` s'il y en a un) ; une erreur d'option le termine avec un code non nul. Pendant une
exécution longue, **Ctrl+C** l'interrompt immédiatement, mais l'état `--cpc` n'est alors pas
réécrit — découpez le travail en commandes plus courtes pour le conserver.

Le pilote cherche le moteur dans `js/` s'il existe (site), sinon dans `SRC/` (ce dépôt).
Il lit les ROMs dans `ROM/` à la racine, où elles sont déjà fournies dans ce dépôt.

Avec `--json`, chaque action écrit une ligne JSON au lieu du texte, prête à être lue par un
script ; `--screen-hash` est prévu pour les tests CI et le code de sortie vaut `2` quand un
`--run` avec point d'arrêt atteint `--timeout` sans le toucher.

Référence complète (points d'arrêt, mémoire, ASIC, sprites, audio YM/WAV, snapshots,
création de disquettes…) : `node cpc-pilote.mjs --help`.

---

## ✅ Conformité Z80

[ZEXALL](https://github.com/agn453/ZEXALL) est la référence de conformité du Z80 : 67 tests
couvrant tous les opcodes, drapeaux et comportements documentés ou non. Le cœur du moteur
passe **67/67, 0 erreur** (5 764 195 500 instructions, 14 116 426 828 T-states).

ZEXALL contrôle la *sémantique* (registres, drapeaux, mémoire), pas la *durée* : le comptage
des T-states suit un modèle de cycles internes propre au moteur, suffisant pour piloter le
CRTC et l'affichage.

---

## 🌐 Démo

L'implémentation complète, avec interface, catalogue et intégrations :

👉 **[www.js-cpc.fr](https://www.js-cpc.fr)** — générateur d'intégration :
**[embed.html](https://www.js-cpc.fr/embed.html)**

---

## 📜 Licence

Projet sous licence **MIT** : les modules CPU, audio, vidéo et périphériques peuvent être
réutilisés librement dans vos propres projets.

Les ROMs Amstrad (firmware, BASIC, AMSDOS, cartouches système) sont incluses dans `ROM/`
sous la permission donnée par Amstrad plc aux auteurs d'émulateurs (Cliff Lawson, 1999) :
les messages de copyright ne sont pas modifiés, aucune somme n'est demandée pour les ROMs,
et Amstrad conserve son copyright. Une partie du code CPC (Locomotive BASIC, AMSDOS) est
copyright Locomotive Software. Voir [`ROM/README.md`](ROM/README.md) pour la citation
complète. Les jeux, disquettes, cassettes et snapshots ne sont pas distribués dans ce dépôt.

---

> **Pourquoi JS-CPC ?** Pour intégrer un Amstrad CPC complet dans une page web — encart
> iframe, fenêtre ou moteur embarqué — sans WebAssembly, sans build et sans dépendance
> lourde.
