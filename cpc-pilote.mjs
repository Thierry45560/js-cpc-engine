#!/usr/bin/env node
/**
 * cpc-pilote.mjs — pilote en ligne de commande du moteur JS-CPC, sans interface
 * par défaut, ou avec la Console CPC locale en mode interface (--interface canvas|webgpu).
 *
 * Un seul fichier, à placer à la racine du moteur (à côté de js/, ROM/ et DSK/).
 * Toutes les actions sont données en options et s'exécutent dans l'ordre écrit :
 * charger une disquette, taper une commande, attendre, appuyer sur une touche,
 * courir jusqu'à un point d'arrêt (PC, registre, opcode, mémoire), dumper les
 * registres, prendre une capture d'écran, extraire les sprites et le son…
 *
 * Deux façons de s'en servir :
 *   - une seule ligne : la machine démarre, exécute les actions, s'arrête ;
 *   - un CPC virtuel dans un fichier (--cpc jeu.cpc) : on crée la machine une
 *     fois, puis chaque commande reprend le CPC là où il en était et le
 *     réenregistre — charger une disquette, taper une commande, attendre,
 *     appuyer sur une touche, capturer… comme sur un vrai CPC.
 *
 * Exemples :
 *   node cpc-pilote.mjs --cpc jeu.cpc --new --dsk DSK/PHX.DSK
 *   node cpc-pilote.mjs --cpc jeu.cpc --type 'RUN"PHX.\r' --wait 10
 *   node cpc-pilote.mjs --cpc jeu.cpc --key Space:300 --until-pc BE35 --dump --screenshot ecran.ppm
 *   node cpc-pilote.mjs --dsk DSK/1942.DSK --type 'RUN"1942\r' --wait 8 \
 *        --bp-pc 4000 --bp-mem C000=00 --run --timeout 20 --dump
 *
 * Node 18+ requis. Aucune dépendance.
 */
import fs from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';
import zlib from 'node:zlib';
import http from 'node:http';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const screenDaemonMode = args.includes('--screen-daemon');

// ---------------------------------------------------------------------------
//  Aide
// ---------------------------------------------------------------------------

const USAGE = `cpc-pilote.mjs — pilote JS-CPC sans interface (Node 18+)

SYNOPSIS
  node cpc-pilote.mjs [options de machine] [actions...]
  node cpc-pilote.mjs --cpc FICHIER [options/actions...]
  node cpc-pilote.mjs --help            (ou -h, ou --cpc help)

PRINCIPE
  Le pilote est un outil en ligne de commande, sans fenêtre et sans session interactive :
  chaque lancement exécute les options et actions dans l'ordre exact où elles sont écrites,
  puis s'arrête et rend la main (code 0 si tout va bien, 2 si un --run avec point d'arrêt
  atteint --timeout sans l'atteindre, 1 en cas d'erreur d'option ou de fichier).
  Deux usages :
    1) ponctuel : une seule commande enchaîne tout (charger une disquette, taper, attendre,
       point d'arrêt, dump, capture) ; la machine repart de zéro à chaque lancement.
    2) persistant : --cpc jeu.cpc crée une machine complète dans un fichier ; chaque commande
       reprend ce CPC exactement là où il en était et le réenregistre à la fin. On travaille
       comme sur un vrai CPC, une commande à la fois.
  Les options de machine et --timeout sont globales (où qu'elles soient placées) ; les autres
  options sont des actions exécutées dans l'ordre de la ligne de commande.
  Sans option, le pilote affiche cette aide et quitte.

CPC VIRTUEL PERSISTANT (--cpc)
  --cpc FICHIER           fichier d'état de la machine : créé s'il n'existe pas, sinon repris
                          tel quel (mémoire, CPU, écran, palette, PSG, disquettes insérées,
                          clavier, file de saisie et temps émulé). L'état est réécrit
                          automatiquement en fin de commande.
  --new                   repart d'une machine neuve et remplace le fichier (avec les options
                          de machine et --dsk fournies) ; nécessite --cpc.
  --no-save               ne réécrit pas le fichier d'état en fin de commande (observation
                          seule) ; nécessite --cpc.
  Note : avec --cpc, --rom/--layout/--machine/--cpr/--crtc ne servent qu'à la création ou avec
  --new ; ils sont ignorés (avec avertissement) quand le fichier d'état existe déjà.

BINAIRES HÔTE ET SYMBOLES
  --load-bin FICHIER[,ADR][:EXEC][:H][:PHYS]
                          charge un binaire de l'hôte en RAM (écriture mémoire du Z80, donc
                          bien en RAM même si une ROM est visible). ADR est une adresse
                          hexadécimale ou un label --sym. :EXEC place PC à EXEC après charge.
                          Sans ADR (ou avec :H), lit l'en-tête AMSDOS (128 octets) et prend
                          l'adresse et la longueur du fichier. Si H est le premier champ
                          après la virgule (FICHIER,H:EXEC), ADR est omis et EXEC suit.
                          :PHYS écrit dans la RAM physique linéaire (ADR est alors un offset
                          physique, utile sous une ROM ou dans les banques 128/512/4096 Ko).
                          Exemples : --load-bin jeu.bin,4000:4000 · --load-bin jeu.bin
                          · --load-bin jeu.bin,4000:H · --load-bin jeu.bin,H:main
                          · --load-bin ecran.bin,C000:PHYS
  --save-bin FICHIER,ADR,LONGUEUR[:PHYS]
                          extrait LONGUEUR octets de la mémoire vers un fichier binaire brut.
                          Par défaut vue CPU (64 Ko) ; :PHYS lit la RAM physique linéaire.
                          Exemples : --save-bin ecran.bin,C000,4000 · --save-bin bank1.bin,4000,4000:PHYS
  --sym FICHIER           charge un fichier de symboles simple (LABEL = HEX, LABEL EQU HEX,
                          DEF LABEL #HEX, LABEL: HEX ; préfixes 0x, $, &, # ; commentaires ;
                          //). Utilisable partout où une adresse est attendue : --bp-pc main_loop,
                          --bp-w player_x, --disasm draw_sprite, --peek score, --poke var=00,
                          --jmp start, --trace 4000-400F, --load-bin jeu.bin,start:start.
                          Les labels apparaissent dans --history, --disasm et les messages
                          d'arrêt. Plusieurs --sym sont cumulables.

MACHINE (options globales, prises en compte à la création)
  --rom LANGUE            firmware : english (défaut), french, spanish
  --layout US|FR|ES       disposition du clavier (défaut selon la langue du firmware)
  --machine 6128|plus     6128 (défaut) ou CPC+ (464+/6128+) ; --cpr implique plus
  --crtc TYPE             variante de CRTC émulée : 0, type0 ou hd6845s (HD6845S) ;
                          1, type1 ou um6845r (UM6845R, défaut du 6128) ;
                          2, type2 ou mc6845 (MC6845) ;
                          3, type3 ou asic (ASIC CPC+, défaut avec --machine plus / --cpr).
                          Option de machine : fixée à la création / avec --new, conservée
                          dans l'état --cpc et réappliquée par --restart.
  --ram N                 mémoire vive : 64, 128, 512 ou 4096 Ko (défaut 128).
                          64 = 64 Ko linéaire ; 128 = 6128 sans extension ;
                          512 = extension Dk'tronics ; 4096 = 4 Mo. Autres valeurs refusées.
  --cpr FICHIER           cartouche CPC+ à insérer (implique un CPC+)
  --dsk FICHIER           disquette dans le lecteur A (au démarrage, ou insérée à cet endroit
                          de la ligne de commande avec --cpc)
  --dsk-b FICHIER         disquette dans le lecteur B (même fonctionnement)
  --no-joystick           désactive le joystick ; flèches = touches CPC (Ctrl/Alt = tir)
  --quiet                 masque les lignes de progression (les résultats demandés restent)

INTERFACE VIDÉO LOCALE (MIROIR DE L'ÉMULATEUR CLI)
  --interface [MODE]      ouvre une fenêtre flottante (Chrome/Edge en mode application, repli
                          navigateur) qui affiche l'état vidéo de l'émulateur piloté par
                          cette commande. Se combine avec --cpc et les actions ; se ferme
                          avec la fenêtre. En mode interface, l'émulation est cadencée à la
                          vitesse réelle pour suivre le jeu (--wait 10 dure 10 s réelles).
                          MODE : canvas (Canvas 2D forcé), webgpu (WebGPU) ou auto (défaut :
                          WebGPU si le navigateur le permet, sinon Canvas 2D). Alias --ui.
  --port N                port TCP local du serveur d'interface (défaut 8777)
  --no-open               n'ouvre pas la fenêtre (affiche seulement l'URL du miroir)

SORTIE VIDÉO PERSISTANTE (COMME L'ÉCRAN D'UN VRAI CPC)
  --output-screen on      démarre une sortie vidéo persistante (démon détaché) et ouvre la
                          fenêtre. Ensuite, chaque commande CLI sans option affiche son
                          écran dans la même fenêtre : rien à rallumer. Pendant une
                          commande, l'émulation est cadencée à la vitesse réelle.
  --output-screen off     arrête la sortie vidéo et son serveur (la fenêtre se ferme ou
                          affiche « sortie vidéo arrêtée »).
  output_screen:on|off    même chose en argument direct : node cpc-pilote.mjs output_screen:on
  --screen-port N         port TCP du démon de sortie vidéo (défaut 8788)
  --screen-no-open        n'ouvre pas la fenêtre (affiche l'URL)
  La fenêtre vidéo reçoit le clavier : flèches, lettres, chiffres, Ctrl, Alt, Shift.
  Cliquez dans la fenêtre, jouez, puis F5 pour arrêter ; --scenario-save écrit alors
  la partie jouée en scénario, rejouable avec --scenario.
  La fenêtre joue aussi le son du CPC. F6 coupe et remet le son ; le son se coupe
  seul quand la simulation s'arrête ou se met en pause.
                          La fenêtre est minimale : seulement l'image, sans barre de menu
                          ni barre d'adresse ; son titre donne le temps émulé et PC.
                          Dans la fenêtre, F5 interrompt la simulation en cours ; la
                          fenêtre et la sortie vidéo restent actives.
                          L'image est affichée avec une hauteur doublée (pixels du CPC
                          rectangulaires) : un écran de 768x272 occupe 768x544 à l'écran.

TEMPS ÉMULÉ ET EXÉCUTION
  --wait SECONDES         avance de SECONDES secondes émulées, de façon déterministe ; les
                          saisies --type/--key en cours sont tapées pendant ce temps
  --run                   exécute jusqu'au prochain point d'arrêt ou jusqu'à --timeout
                          (sans point d'arrêt : avance simplement de --timeout secondes)
  --until-pc ADRESSE      raccourci : --bp-pc ADRESSE puis --run
  --cont, --resume        reprend après un point d'arrêt : exécute l'instruction courante
                          puis repart en --run (le point d'arrêt sur le PC de départ est ignoré)
  --ticks N, --tstates N  exécute exactement N T-states émulés (sans point d'arrêt)
  --frames N              avance de N trames vidéo complètes (synchro trame, sans point
                          d'arrêt) ; idéal pour tester scroll, sprites, IRQ trame par trame
  --until-vbl             raccourci : --bp-vbl puis --run (s'arrête à la prochaine VBL)
  --timeout SECONDES      durée max de chaque --run / --cont / --until-pc (défaut 30)
  --step [N]              exécute N instructions Z80 (défaut 1) et affiche la suivante
  --jmp ADRESSE           place le PC à ADRESSE (saut immédiat, sans exécuter)

CLAVIER ET JOYSTICK
  --type TEXTE            met TEXTE en file de saisie clavier (AutoType) ; \\r = Entrée,
                          \\n = nouvelle ligne, \\\\ = antislash ; tapé pendant les --wait
  --enter                 appuie sur Entrée (équivaut à --type '\\r')
  --key NOM[:MS]          appuie sur NOM pendant MS millisecondes émulées (défaut 100) ;
                          attend la fin d'un --type précédent avant d'appuyer
  --keydown NOM           maintient NOM enfoncé
  --keyup NOM             relâche NOM
  Noms de touches : noms KeyboardEvent.code (KeyA, Digit1, Enter, F1, Numpad8…) ou alias
  UP, DOWN, LEFT, RIGHT, SPACE, ENTER, ESC, TAB, BACKSPACE, DEL, COPY, FIRE1 (Ctrl),
  FIRE2 (Alt), SHIFT ; ou position brute de la matrice LINE:BIT (ex. 9:4).

SCÉNARIO JSON (format js-cpc-scenario, lisible et modifiable à la main)
  --scenario FICHIER      exécute le fichier, dans l'ordre, à cet endroit de la ligne de
                          commande. Le fichier décrit toute la mise en route.
  Forme conseillée : mise en route puis touches par trame :
    {"format":"js-cpc-scenario","version":2,
     "note":"Touches jouées à la main, ligne:colonne",
     "presteps":[["--dsk","DSK/WONDER.DSK"],["--type","RUN\\"WONDER\\n"],
                ["--wait","20"]],
     "steps":[[1001,"keydown","9:0"],[1060,"keyup","9:0"]]}
  presteps  options CLI exécutées d'abord (--dsk, --type, --wait…), comme une ligne de
            commande ; une étape est un tableau d'arguments ou une chaîne seule.
  steps     [TRAME, "keydown"|"keyup", "LIGNE:COLONNE"] : les trames sont comptées
            depuis le démarrage de la machine (presteps compris) ; TRAME accepte aussi "frame1200". LIGNE:COLONNE est la position
            brute du clavier CPC (ligne 0-9, colonne = bit 0-7) ; un nom de touche
            (KeyA, SPACE, FIRE1…) est aussi accepté.
  after     trames à exécuter après la dernière touche (facultatif, pour voir la fin).
  Forme simple, sans trame : "steps":[["--dsk","DSK/WONDER.DSK"],["--wait","20"],
  ["--key","Digit1:300"]] — les options sont exécutées telles quelles.
  Aucun snapshot : la machine démarre à froid et le résultat est déterministe. Un programme
  peut écrire ce JSON pour tester un jeu ou une démo. Les chemins sont relatifs au dossier
  courant. Un scénario ne peut pas en charger un autre.

REPLAY CLAVIER (format js-cpc-replay de l'interface)
  --replay FICHIER        charge un replay clavier JSON puis le rejoue immédiatement
  --replay-load FICHIER   charge un replay sans le lancer
  --replay-play           rejoue le replay chargé (restaure le snapshot de départ s'il existe)
  --replay-stop           arrête l'enregistrement ou la relecture en cours
  --replay-record         démarre l'enregistrement des transitions clavier/joystick
  --replay-save FICHIER   arrête l'enregistrement et l'écrit en JSON (touches seulement,
                          sans snapshot : l'état de départ vient de la machine courante)
  --replay-info           affiche l'état du replay courant (état, durée, événements)
  --scenario-save FICHIER arrête l'enregistrement et l'écrit en scénario js-cpc-scenario :
                          chaque touche est datée par sa trame, les options de démarrage
                          déjà passées deviennent les « presteps ». Le fichier se rejoue
                          depuis un CPC éteint avec --scenario.
  Les actions --wait, --run, --ticks, --frames et --step injectent les événements aux
  T-states enregistrés. Un replay venu de l'interface (bouton Replay) contient son snapshot
  de départ : --replay/--replay-play le restaure avant la relecture. Un replay écrit par
  --replay-save n'en a plus : pour rejouer une partie depuis un CPC éteint, utilisez
  --scenario-save (scénario) ou décrivez un scénario à la main (--scenario).

DÉBOGAGE ET INSPECTION
  --dump                  état complet : Z80 (registres alternés, I/R/IM/IFF), pile, CRTC,
                          Gate Array, palette, PSG, sprites ASIC
  --regs                  liste les registres Z80 (A, F, BC, DE, HL, IX, IY, SP, PC…)
  --reg REG=VALEUR        modifie un registre : A, F, AF, BC, DE, HL, IX, IY, SP, PC, I, R,
                          IM, IFF1, IFF2, AF', BC', DE', HL' (ex. --reg A=42 --reg PC=4000)
  --disasm [ADRESSE[:N]]  désassemble N instructions (défaut : N=8 au PC)
  --peek ADR[:N]          lit la mémoire (vue CPU) : 1 octet ou N octets (alias --mem)
  --peek DÉBUT-FIN        lit une plage mémoire incluse (ex. --peek C000-C0FF)
  --poke ADR=V1,V2,…      écrit des octets en mémoire à partir de ADR (ex. --poke 4000=3E,42,C9)
  --poke DÉBUT-FIN=V      remplit la plage mémoire avec V (ex. --poke C000-C0FF=00)
  --peek-phys ADR[:N]     lit la RAM physique linéaire (sans banques ni ROM visibles) :
                          ADR[:N] ou DÉBUT-FIN, sur 0 à RAM-1 (64 Ko à 4 Mo)
  --poke-phys ADR=V1,…    écrit dans la RAM physique linéaire (mêmes formes que --poke)
  --asic-ram [ADR[:N]]    lit la mémoire/registres ASIC (CPC+) : ADR[:N] ou tout (0000-0FFF)
  --asic-ram DÉBUT-FIN    lit une plage ASIC incluse
  --asic-poke ADR=V1,…    écrit dans l'espace ASIC (sprites, palette, registres)
  --sprite-list           liste les 16 sprites ASIC (position, taille, actif/inactif)
  --sprite-set N,x=V,y=V,magx=V,magy=V  modifie les attributs d'un sprite ASIC (0-15)
  --sprites PREFIX        extrait les sprites ASIC actifs : PREFIX.txt + PREFIX-spriteN.ppm
  --trace DÉBUT-FIN[:MAX] modificateur du prochain --wait/--run : journalise les accès
                          mémoire du Z80 dans la plage (défaut MAX 200)
  --trace-io[=PORT[:MAX]] modificateur du prochain --wait/--run/--ticks : journalise les
                          accès E/S IN/OUT (port et valeur) ; =PORT filtre un port
  --trace-limit N         limite le nombre d'entrées affichées des traces (défaut 200)
  --history N             modificateur du prochain --wait/--run : affiche les N dernières
                          instructions exécutées avant l'arrêt (compatible avec --trace)

POINTS D'ARRÊT
  --bp-pc ADRESSE         s'arrête quand PC = ADRESSE
  --bp-reg REG=VALEUR     s'arrête selon REG (A,F,B,C,D,E,H,L,AF,BC,DE,HL,IX,IY,SP,I,R,IM,
                          AF',BC',DE',HL') ; opérateurs acceptés : =, !=, <, <=, >, >= et &
                          (ex. --bp-reg SP<B000, --bp-reg A&01, --bp-reg D!=0)
  --bp-op CODE            s'arrête quand le premier octet à PC = CODE (ex. 76 = HALT)
  --bp-mem ADRESSE=VALEUR s'arrête quand l'octet mémoire (vue CPU) vaut VALEUR
  --bp-mem DÉBUT-FIN=VALEUR  s'arrête quand un octet de la plage vaut VALEUR
  --bp-w ADR[-FIN][=VAL]  watchpoint : s'arrête après l'instruction qui écrit dans la plage
                          (si VAL est donné, seulement quand la nouvelle valeur vaut VAL) ;
                          affiche le PC, l'ancienne et la nouvelle valeur
                          --bp-w C000:change ignore les écritures identiques (nouvelle = ancienne) ;
                          --bp-w C000&01 filtre sur les bits du masque (s'arrête si un bit
                          du masque est à 1 ; avec =VAL, compare valeur & masque) ;
                          :change et &M se combinent (ex. --bp-w 4000-40FF&80:change).
  --bp-r ADR[-FIN][=VAL]  watchpoint : s'arrête après l'instruction qui lit dans la plage
                          (si VAL est donné, seulement quand la valeur lue vaut VAL ; masque
                          et :change acceptés de la même façon)
  --bp-mem : scanne toute la plage [DÉBUT..FIN] à chaque instruction ; pour surveiller une
  plage un peu large, préférez --bp-w / --bp-r (crochets d'accès, sans parcours complet).
  --bp-out PORT[=VAL]     s'arrête après une écriture sur le port E/S (ex. 7F00 Gate Array,
                          BC00/BD00 CRTC, F400 PPI, FA7E FDC, DF00 PSG)
  --bp-in PORT[=VAL]      s'arrête après une lecture sur le port E/S
  --bp-vbl                s'arrête au début de la prochaine trame vidéo (VBL)
  --bp-count N            ne s'arrête qu'au N-ième passage du/des point(s) d'arrêt en attente
                          (défaut 1 ; s'applique aussi à --bp-vbl, --bp-w, --bp-out…)
  Plusieurs points : le premier satisfait arrête. --bp-pc/--bp-reg/--bp-op/--bp-mem/--bp-w/
  --bp-r/--bp-out/--bp-in/--bp-vbl/--bp-count ne valent que pour le --run / --until-pc suivant
  (ou --cont), puis sont oubliés.
  --bp-add COND           ajoute un point d'arrêt permanent, conservé dans l'état --cpc et
                          actif pour tous les --run/--cont/--until-pc. Formes :
                          pc=C6E5 | op=F3 | mem=C000=0F | mem=C000-C0FF=0F | A=42 | SP<B000
                          | write=C000 | write=C000-C0FF | read=C000 | out=7F00=0F | in=7F00
  --bp-list               liste les points d'arrêt permanents (index et condition)
  --bp-del N              supprime le point permanent d'index N (index de --bp-list)
  --bp-clear              supprime tous les points d'arrêt permanents

SORTIES ET FICHIERS
  --screenshot FICHIER[:x,y,w,h]  capture d'écran PPM ou PNG (défaut 768x272, recadrage optionnel)
  --audio FICHIER[:S]     enregistre S secondes émulées du PSG en WAV (défaut 5)
  --ym FICHIER[:S]        enregistre S secondes du PSG au format YM5 (alias --ay)
  --save FICHIER          sauvegarde un snapshot .sna
  --load FICHIER          recharge un snapshot .sna (relance depuis ce point)
  --restart               redémarre la machine (ROM + disquettes insérées, comme au lancement)
  --dsk-new FICHIER[:A|B] crée une disquette vierge formatée et l'insère (lecteur A par défaut)
  --dsk-list [A|B]        liste le catalogue de la disquette du lecteur A ou B
  --dsk-put [A:|B:]NOM,ADR,LONGUEUR[,H[,EXEC]]
                          écrit NOM sur la disquette depuis la mémoire (adresses et longueur
                          hexadécimales ou labels --sym) ; H ajoute un en-tête AMSDOS
                          exécutable avec EXEC comme adresse d'exécution (défaut : ADR)
  --screen-hash           calcule le CRC32 de l'écran visible (768x272) et indique s'il est
                          uniformément vide, sans écrire de fichier (test CI / régression)
  --dsk-save FICHIER[:A|B]  enregistre la disquette du lecteur au format .dsk

SORTIE STRUCTURÉE (--json) ET CODES DE SORTIE
  --json                  émet une ligne JSON par action au lieu du texte pour : --regs,
                          --run/--wait/--cont/--until-pc/--frames, --dump, --disasm, --peek,
                          --peek-phys, --poke, --poke-phys, --asic-ram, --asic-poke,
                          --save-bin, --load-bin, --screen-hash, --screenshot, --sprites,
                          --save, --load, --dsk-new, --dsk-put, --dsk-list, --dsk-save,
                          --audio, --ym, --bp-add/--bp-list/--bp-del/--bp-clear, --sprite-list,
                          --replay/--replay-load/--replay-play/--replay-stop/--replay-record/
                          --replay-save/--replay-info.
                          L'événement --run contient hit, reason, missed, pc, tStates, seconds,
                          deltaTStates, deltaSeconds, deltaInstructions, frameCounter,
                          framesElapsed, screen (CRC32 + vide), breakpoint, event (watchpoint
                          ou E/S), et history/trace/traceIo s'ils sont demandés. reason vaut
                          breakpoint, ticks, frames, wait ou timeout. --dump et --screenshot
                          incluent le hash d'écran. Les lignes de progression sont masquées ;
                          les erreurs restent sur stderr.
  Codes de sortie : 0 = OK ou point d'arrêt atteint ; 2 = un --run/--cont/--until-pc avec
  point(s) d'arrêt a atteint --timeout sans les déclencher ; 1 = erreur d'option ou fichier.

NOMBRES
  Adresses, codes et valeurs : HEXADÉCADÉRAL, 0x, $, & ou # facultatif, suffixe h accepté,
  casse indifférente. Les labels chargés par --sym sont acceptés comme adresses.
  Secondes et millisecondes : décimal (ex. 1.5). Les plages DÉBUT-FIN sont incluses.

ARRÊT
  Le pilote s'arrête seul à la fin des actions (code 0, ou 2 si un point d'arrêt attendu a
  expiré) et réécrit l'état --cpc s'il y en a un.
  Une option invalide affiche un message et termine avec le code 1.
  Pendant une exécution longue (--run/--wait/--ticks), Ctrl+C interrompt immédiatement le
  pilote ; l'état --cpc n'est alors pas réécrit. Pour le conserver, découpez en commandes
  plus courtes (--timeout) ou utilisez --save avant les actions longues.

EXEMPLES
  # Aide complète
  node cpc-pilote.mjs --help
  node cpc-pilote.mjs

  # Ponctuel : disquette, commande tapée, attente, capture
  node cpc-pilote.mjs --dsk DSK/PHX.DSK --type 'RUN"PHX.\\r' --wait 10 --screenshot ecran.ppm

  # CPC virtuel persistant : une commande par étape
  node cpc-pilote.mjs --cpc jeu.cpc --new --dsk DSK/PHX.DSK
  node cpc-pilote.mjs --cpc jeu.cpc --type 'RUN"PHX.\\r' --wait 10
  node cpc-pilote.mjs --cpc jeu.cpc --key Space:300 --wait 5 --screenshot ecran.ppm
  node cpc-pilote.mjs --cpc jeu.cpc --bp-pc BE35 --run --dump
  node cpc-pilote.mjs --cpc jeu.cpc --cont --timeout 5 --regs
  node cpc-pilote.mjs --cpc jeu.cpc --restart

  # Débogueur : points d'arrêt permanents, trace, historique, registres, mémoire
  node cpc-pilote.mjs --cpc jeu.cpc --ram 512 --bp-add pc=BE35 --bp-add A=42 --bp-list
  node cpc-pilote.mjs --cpc jeu.cpc --run --timeout 10 --regs --peek C000:16 --disasm
  node cpc-pilote.mjs --cpc jeu.cpc --poke C000=01,02 --reg SP=BF00 --jmp 4000 --ticks 50000
  node cpc-pilote.mjs --dsk DSK/1942.DSK --type 'RUN"1942\\r' --wait 4 --trace C000-C0FF:8 --wait 1
  node cpc-pilote.mjs --bp-mem C000=00 --history 6 --run --timeout 10

  # CPC+ : cartouche, ASIC, sprites, audio YM
  node cpc-pilote.mjs --cpr monjeu.cpr --wait 3 --sprite-list --sprites sortie/sprites --ym musique.ym:10
  node cpc-pilote.mjs --cpc jeu.cpc --asic-ram 2400:40 --asic-poke 0000=0F

  # Fabriquer une disquette et un fichier exécutable AMSDOS
  node cpc-pilote.mjs --cpc jeu.cpc --dsk-new disquette.dsk \\
       --poke 4000=3E,42,C9 --dsk-put JEU.BIN,4000,3,H --dsk-list --dsk-save copie.dsk

  # Binaire hôte, symboles, watchpoint et JSON
  node cpc-pilote.mjs --sym jeu.sym --load-bin jeu.bin,start:start --bp-w player_x --run --json
  node cpc-pilote.mjs --load-bin jeu.bin,H:main --regs --json
  node cpc-pilote.mjs --dsk DSK/JEU.DSK --bp-pc main_loop --run --timeout 5 --json

  # Ports E/S : Gate Array, CRTC, PPI, FDC, PSG
  node cpc-pilote.mjs --cpc jeu.cpc --bp-out 7F00=0F --run --json
  node cpc-pilote.mjs --cpc jeu.cpc --trace-io=7F00:20 --wait 1

  # Snapshot : sauvegarder puis reprendre
  node cpc-pilote.mjs --dsk DSK/PHX.DSK --type 'RUN"PHX.\\r' --wait 8 --save etat.sna
  node cpc-pilote.mjs --load etat.sna --history 16 --until-pc 4000 --dump

  # Interface vidéo locale : miroir de l'écran de l'émulateur piloté par le CLI
  node cpc-pilote.mjs --dsk DSK/PHX.DSK --type 'RUN"PHX.\\r' --wait 5 --interface canvas --port 8777
  node cpc-pilote.mjs --cpc jeu.cpc --wait 3 --ui webgpu

  # Replay clavier : enregistrer une partie puis la rejouer depuis un CPC éteint
  node cpc-pilote.mjs --dsk DSK/PHX.DSK --type 'RUN"PHX.\\r' --wait 3 \\
       --replay-record --key Space:300 --wait 5 --scenario-save partie.json
  node cpc-pilote.mjs --scenario partie.json --wait 8 --screenshot apres.png

  # Ancien format js-cpc-replay (touches datées en T-states, sans trame)
  node cpc-pilote.mjs --dsk DSK/PHX.DSK --replay-record --wait 3 --key Space:300 \\
       --replay-save partie-replay.json
  node cpc-pilote.mjs --replay partie-replay.json --wait 8

  # Scénario JSON : tout le lancement dans le fichier (aucune commande à retenir)
  node cpc-pilote.mjs --scenario wonder-niveau1.json
  node cpc-pilote.mjs --scenario scenario.json --screenshot fin.png
  node cpc-pilote.mjs --scenario scenario.json --screen-hash   # test de non-régression`;

if (args.length === 0 || args.includes('--help') || args.includes('-h')
    || (args.length === 2 && args[0] === '--cpc' && args[1].toLowerCase() === 'help')) {
    console.log(USAGE);
    process.exit(0);
}

// ---------------------------------------------------------------------------
//  Petits utilitaires
// ---------------------------------------------------------------------------

function fail(msg) {
    console.error(`[cpc-pilote] ${msg}`);
    process.exit(1);
}

function hex(v, n = 4) {
    return (v >>> 0).toString(16).toUpperCase().padStart(n, '0');
}

// ---------------------------------------------------------------------------
//  Mode interface locale — miroir vidéo de l'émulateur headless
// ---------------------------------------------------------------------------

// Le moteur n'est chargé qu'après le démarrage du serveur : tant qu'il n'est pas prêt,
// les requêtes d'image reçoivent 204 et la fenêtre affiche « En attente du moteur… ».
let interfaceEngineReady = false;
let interfaceFinished = false;
let interfaceFrameCache = { crc: -1, seq: 0, png: null };

// En mode interface, l'émulation est freinée à la vitesse réelle : sans cela, un
// --wait de 10 s se termine en une fraction de seconde et la fenêtre ne montre
// que l'image finale au lieu du déroulement du jeu.
const interfacePacing = { enabled: false };
const PACING_SLICE_TICKS = 20_000; // 20 ms émulées entre deux respirations
const SCREEN_PUSH_MS = 60; // intervalle minimal entre deux envois d'image à la fenêtre
const sleepMs = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const VIEWER_HTML = String.raw`<!DOCTYPE html>
<html lang="fr">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>JS-CPC — sortie vidéo</title>
<style>
html, body { margin: 0; height: 100%; background: #000; overflow: hidden; }
body { display: flex; align-items: center; justify-content: center; }
/* Fenetre minimale : uniquement l'image, sans barre ni texte. */
#screen { display: block; width: auto; height: auto; max-width: 100vw; max-height: 100vh; image-rendering: pixelated; background: #000; }
</style>
</head>
<body>
<canvas id="screen" width="768" height="544"></canvas>
<script>
(function () {
  var params = new URLSearchParams(location.search);
  var mode = (params.get("renderer") || "auto").toLowerCase();
  var canvas = document.getElementById("screen");
  var renderer = null;

  // Les pixels du CPC sont deux fois plus hauts que larges : la fenetre affiche
  // l'image d'origine avec une hauteur doublee (768x272 devient 768x544).
  function fitCanvas(bitmap) {
    var w = bitmap.width, h = bitmap.height * 2;
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
  }

  function createCanvas2D() {
    var ctx = canvas.getContext("2d");
    return {
      kind: "Canvas 2D",
      draw: function (bitmap) {
        fitCanvas(bitmap);
        ctx.imageSmoothingEnabled = false;
        ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      }
    };
  }

  async function createWebGPU() {
    if (!navigator.gpu) return null;
    var adapter = await navigator.gpu.requestAdapter();
    if (!adapter) return null;
    var device = await adapter.requestDevice();
    var context = canvas.getContext("webgpu");
    if (!context) return null;
    var format = navigator.gpu.getPreferredCanvasFormat();
    context.configure({ device: device, format: format, alphaMode: "opaque" });
    var sampler = device.createSampler({ magFilter: "nearest", minFilter: "nearest" });
    var code =
      "struct VOut { @builtin(position) pos: vec4f, @location(0) uv: vec2f };\n" +
      "@vertex fn vs(@builtin(vertex_index) i: u32) -> VOut {\n" +
      "  var p = array<vec2f,3>(vec2f(-1.0,-1.0), vec2f(3.0,-1.0), vec2f(-1.0,3.0));\n" +
      "  var uv = array<vec2f,3>(vec2f(0.0,1.0), vec2f(2.0,1.0), vec2f(0.0,-1.0));\n" +
      "  var o: VOut; o.pos = vec4f(p[i], 0.0, 1.0); o.uv = uv[i]; return o;\n" +
      "}\n" +
      "@group(0) @binding(0) var samp: sampler;\n" +
      "@group(0) @binding(1) var tex: texture_2d<f32>;\n" +
      "@fragment fn fs(in: VOut) -> @location(0) vec4f { return textureSample(tex, samp, in.uv); }";
    var shader = device.createShaderModule({ code: code });
    var pipeline = device.createRenderPipeline({
      layout: "auto",
      vertex: { module: shader, entryPoint: "vs" },
      fragment: { module: shader, entryPoint: "fs", targets: [{ format: format }] },
      primitive: { topology: "triangle-list" }
    });
    // La texture garde la taille native de l'image ; le triangle plein ecran
    // l'etire sur toute la toile, donc sur la hauteur doublee.
    var tex = null, texW = 0, texH = 0, bindGroup = null;
    function ensureTexture(w, h) {
      if (tex && texW === w && texH === h) return;
      if (tex) tex.destroy();
      tex = device.createTexture({
        size: [w, h, 1],
        format: "rgba8unorm",
        usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT
      });
      texW = w; texH = h;
      bindGroup = device.createBindGroup({
        layout: pipeline.getBindGroupLayout(0),
        entries: [{ binding: 0, resource: sampler }, { binding: 1, resource: tex.createView() }]
      });
    }
    return {
      kind: "WebGPU",
      draw: function (bitmap) {
        var w = bitmap.width, h = bitmap.height;
        fitCanvas(bitmap);
        ensureTexture(w, h);
        device.queue.copyExternalImageToTexture({ source: bitmap }, { texture: tex }, [w, h]);
        var encoder = device.createCommandEncoder();
        var pass = encoder.beginRenderPass({ colorAttachments: [{
          view: context.getCurrentTexture().createView(),
          loadOp: "clear", clearValue: { r: 0, g: 0, b: 0, a: 1 }, storeOp: "store"
        }] });
        pass.setPipeline(pipeline); pass.setBindGroup(0, bindGroup); pass.draw(3); pass.end();
        device.queue.submit([encoder.finish()]);
      }
    };
  }

  async function initRenderer() {
    if (mode === "webgpu" || mode === "gpu" || mode === "auto") {
      try {
        var gpu = await createWebGPU();
        if (gpu) { renderer = gpu; return; }
      } catch (e) { console.warn("[webgpu]", e); }
    }
    renderer = createCanvas2D();
  }

  // -- Son ---------------------------------------------------------------
  // Le pilote envoie des morceaux PCM signés 16 bits, deux canaux. La fenêtre
  // les joue avec 120 ms d'avance pour absorber les à-coups du serveur local.
  var audio = {
    ctx: null, gain: null, rate: 44100, since: -1, next: 0,
    muted: false, lastChunkAt: 0, sources: []
  };

  // Chrome n'autorise le son qu'après un clic : la fenêtre en a déjà besoin
  // pour recevoir le clavier, le même clic sert donc à activer le son.
  function startAudio() {
    if (audio.ctx) {
      if (audio.ctx.state === "suspended") audio.ctx.resume();
      return;
    }
    var AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    try { audio.ctx = new AC(); } catch (e) { return; }
    audio.gain = audio.ctx.createGain();
    audio.gain.gain.value = audio.muted ? 0 : 1;
    audio.gain.connect(audio.ctx.destination);
    if (audio.ctx.state === "suspended") audio.ctx.resume();
  }

  // Coupe nette : arrête les morceaux déjà programmés (note tenue, jeu en pause).
  function cutAudio() {
    for (var i = 0; i < audio.sources.length; i++) {
      try { audio.sources[i].stop(); } catch (e) {}
    }
    audio.sources.length = 0;
    audio.next = 0;
    audio.lastChunkAt = 0;
  }

  function toggleMute() {
    audio.muted = !audio.muted;
    if (audio.muted) cutAudio();
    if (audio.gain) audio.gain.gain.value = audio.muted ? 0 : 1;
    if (audio.ctx && !audio.muted) audio.ctx.resume();
  }

  function playChunk(buffer, rate) {
    var frames = buffer.byteLength >> 2;   // 2 octets x 2 canaux
    if (!frames || !audio.ctx) return;
    var pcm = new Int16Array(buffer, 0, frames * 2);
    var ab = audio.ctx.createBuffer(2, frames, rate);
    var left = ab.getChannelData(0), right = ab.getChannelData(1);
    for (var i = 0; i < frames; i++) {
      left[i] = pcm[i * 2] / 32768;
      right[i] = pcm[i * 2 + 1] / 32768;
    }
    var src = audio.ctx.createBufferSource();
    src.buffer = ab;
    src.connect(audio.gain);
    var now = audio.ctx.currentTime;
    var start = audio.next > now ? audio.next : now + 0.12;
    if (start > now + 0.6) start = now + 0.12;   // retard accumulé : on se recale
    audio.next = start + ab.duration;
    src.start(start);
    src.onended = function () {
      var i = audio.sources.indexOf(src);
      if (i >= 0) audio.sources.splice(i, 1);
    };
    audio.sources.push(src);
    audio.lastChunkAt = Date.now();
  }

  async function pollAudio() {
    if (audio.ctx) {
      try {
        var res = await fetch("/__video/audio.pcm?since=" + audio.since, { cache: "no-store" });
        if (res.status === 200) {
          var seq = Number(res.headers.get("X-Audio-Seq"));
          var rate = Number(res.headers.get("X-Audio-Rate")) || 44100;
          var buf = await res.arrayBuffer();
          if (seq > audio.since) audio.since = seq;
          audio.rate = rate;
          if (!audio.muted) playChunk(buf, rate);
        }
      } catch (e) {}
    }
    setTimeout(pollAudio, 60);
  }

  // Plus de son pendant 400 ms : la simulation est arrêtée ou en pause, on coupe
  // pour ne pas laisser une note tenue sonner indéfiniment.
  setInterval(function () {
    if (audio.ctx && audio.sources.length && audio.lastChunkAt && Date.now() - audio.lastChunkAt > 400) cutAudio();
  }, 100);

  var since = -1;
  async function pollFrames() {
    try {
      var res = await fetch("/__video/frame.png?since=" + since, { cache: "no-store" });
      if (res.status === 200) {
        var seqHeader = res.headers.get("X-Frame-Seq");
        if (seqHeader !== null) since = Number(seqHeader);
        var blob = await res.blob();
        var bitmap = await createImageBitmap(blob);
        renderer.draw(bitmap);
        if (bitmap.close) bitmap.close();
      }
    } catch (e) {}
    setTimeout(pollFrames, 33);
  }

  async function pollStatus() {
    try {
      var res = await fetch("/__video/status", { cache: "no-store" });
      var s = await res.json();
      document.title = (!s.ready
        ? (s.message || "En attente de commande…")
        : "JS-CPC · T=" + Number(s.seconds).toFixed(2) + " s · PC=" + s.pc)
        + (audio.muted ? " · son coupé" : "");
    } catch (e) {
      document.title = "JS-CPC · serveur arrêté";
    }
  }

  async function stopSimulation() {
    try {
      await fetch("/__video/control", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "stop" })
      });
      document.title = "JS-CPC · arrêt demandé…";
      cutAudio();
    } catch (e) {}
  }

  // Touches du CPC envoyées au CLI : flèches, lettres, chiffres, Ctrl/Alt/Shift…
  var GAME_KEY = /^(Arrow|Key|Digit|Numpad|Control|Shift|Alt|Space$|Enter$|Tab$|Escape$|Backspace$)/;
  function sendKey(code, down) {
    fetch("/__video/control", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "key", key: code, down: down })
    }).catch(function () {});
  }
  function releaseAll() {
    for (var i = 0; i < pressed.length; i++) sendKey(pressed[i], false);
    pressed.length = 0;
  }
  var pressed = [];
  document.addEventListener("keydown", function (ev) {
    if (ev.key === "F5") { ev.preventDefault(); stopSimulation(); return; }
    if (ev.key === "F6") { ev.preventDefault(); toggleMute(); return; }
    startAudio();
    if (!GAME_KEY.test(ev.code)) return;
    ev.preventDefault();
    if (pressed.indexOf(ev.code) < 0) pressed.push(ev.code);
    sendKey(ev.code, true);
  });
  document.addEventListener("keyup", function (ev) {
    if (!GAME_KEY.test(ev.code)) return;
    ev.preventDefault();
    var i = pressed.indexOf(ev.code);
    if (i >= 0) pressed.splice(i, 1);
    sendKey(ev.code, false);
  });
  window.addEventListener("blur", releaseAll);
  window.addEventListener("beforeunload", releaseAll);

  document.addEventListener("click", startAudio);

  initRenderer().then(function () {
    pollFrames();
    pollAudio();
    pollStatus();
    setInterval(pollStatus, 1000);
  });
})();
</script>
</body>
</html>`;

function openInBrowser(url) {
    try {
        let cmd, cmdArgs;
        if (process.platform === 'win32') { cmd = 'cmd'; cmdArgs = ['/c', 'start', '', url]; }
        else if (process.platform === 'darwin') { cmd = 'open'; cmdArgs = [url]; }
        else { cmd = 'xdg-open'; cmdArgs = [url]; }
        const child = spawn(cmd, cmdArgs, { detached: true, stdio: 'ignore', windowsHide: true });
        child.on('error', () => console.error(`[interface] navigateur non lancé ; ouvrez ${url}`));
        child.unref();
    } catch (e) {
        console.error(`[interface] navigateur non lancé (${e.message}) ; ouvrez ${url}`);
    }
}

/** Cherche un navigateur Chromium capable d'ouvrir une fenêtre autonome (--app). */
function findAppBrowser() {
    const candidates = [];
    if (process.platform === 'win32') {
        const bases = [
            process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Google', 'Chrome', 'Application', 'chrome.exe'),
            process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
            process.env.PROGRAMFILES && path.join(process.env.PROGRAMFILES, 'Google', 'Chrome', 'Application', 'chrome.exe'),
            process.env.PROGRAMFILES && path.join(process.env.PROGRAMFILES, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
            process.env['PROGRAMFILES(X86)'] && path.join(process.env['PROGRAMFILES(X86)'], 'Google', 'Chrome', 'Application', 'chrome.exe'),
            process.env['PROGRAMFILES(X86)'] && path.join(process.env['PROGRAMFILES(X86)'], 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
        ];
        for (const p of bases) if (p) candidates.push(p);
    } else if (process.platform === 'darwin') {
        candidates.push(
            '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
            '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
            '/Applications/Chromium.app/Contents/MacOS/Chromium',
        );
    } else {
        candidates.push('google-chrome', 'chromium', 'chromium-browser', 'microsoft-edge', 'brave-browser');
    }
    for (const exe of candidates) {
        try { if (fs.existsSync(exe)) return exe; } catch (e) { /* chemin invalide */ }
    }
    return null;
}

/** Ouvre une fenêtre flottante sans onglets ni barre d'adresse (Chrome/Edge --app). */
function openInAppWindow(url) {
    const exe = findAppBrowser();
    if (!exe) return null;
    let profileDir = null;
    try { profileDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cpc-interface-')); } catch (e) { /* profil jetable facultatif */ }
    // Fenetre minimale : juste la toile 768x544 (hauteur doublee) et son cadre.
    const appArgs = [
        `--app=${url}`,
        '--window-size=784,590',
        '--no-first-run',
        '--no-default-browser-check',
        '--disable-features=Translate',
    ];
    if (profileDir) appArgs.push(`--user-data-dir=${profileDir}`);
    let child;
    try {
        child = spawn(exe, appArgs, { stdio: 'ignore', detached: true });
    } catch (e) {
        if (profileDir) { try { fs.rmSync(profileDir, { recursive: true, force: true }); } catch (e2) { /* ignore */ } }
        return null;
    }
    // La commande CLI doit rendre la main tout de suite : la fenêtre vit sa vie.
    if (typeof child.unref === 'function') child.unref();
    const cleanup = () => {
        if (!profileDir) return;
        setTimeout(() => {
            try { fs.rmSync(profileDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); }
            catch (e) { /* profil temporaire laissé si verrouillé */ }
        }, 400);
    };
    return { child, cleanup, exe };
}

/** Ferme le serveur et les connexions HTTP encore ouvertes. */
async function closeInterfaceServer(server) {
    await new Promise((resolve) => {
        server.close(() => resolve());
        if (typeof server.closeAllConnections === 'function') server.closeAllConnections();
    });
}

// ---------------------------------------------------------------------------
//  Sortie vidéo persistante (démon) — la fenêtre survit aux commandes CLI
// ---------------------------------------------------------------------------

/** Refuse les requêtes venues d'un autre site (Origin) ou d'un nom d'hôte détourné (Host). */
function isLocalRequest(req) {
    const local = /^(127\.0\.0\.1|localhost)(:\d+)?$/i;
    const { host, origin } = req.headers;
    if (host && !local.test(host)) return false;
    return !origin || (origin.startsWith('http://') && local.test(origin.slice(7)));
}

function readRequestBody(req, limit = 8 * 1024 * 1024) {
    return new Promise((resolve, reject) => {
        const chunks = [];
        let size = 0;
        req.on('data', (chunk) => {
            size += chunk.length;
            if (size > limit) { reject(new Error('corps trop volumineux')); req.destroy(); return; }
            chunks.push(chunk);
        });
        req.on('end', () => resolve(Buffer.concat(chunks)));
        req.on('error', reject);
    });
}

/** Démon : garde la dernière image et l'état poussés par les commandes CLI. */
async function runScreenDaemon(port) {
    let png = null;
    let frameSeq = 0;
    let stopSeq = 0;
    let keySeq = 0;
    // Son : morceaux PCM 16 bits signés, deux canaux entrelacés (L, R).
    let audioChunks = []; // { seq, data }
    let audioSeq = 0;
    let audioRate = 44100;
    const keyQueue = []; // touches envoyées par la fenêtre : { seq, key, down }
    let lastViewerAt = 0;
    let status = { ready: false, running: false, message: 'en attente de commande' };
    const server = http.createServer(async (req, res) => {
        if (!isLocalRequest(req)) { res.writeHead(403); res.end('Forbidden'); return; }
        let pathname = '/';
        let search = new URLSearchParams();
        try {
            const u = new URL(req.url || '/', 'http://127.0.0.1');
            pathname = decodeURIComponent(u.pathname);
            search = u.searchParams;
        } catch (e) {
            res.writeHead(400); res.end('Bad Request'); return;
        }
        const isGet = req.method === 'GET' || req.method === 'HEAD';
        // Seule la fenêtre (page et images) compte comme spectateur : les requêtes
        // d'état des commandes CLI ne doivent pas faire croire qu'elle est ouverte.
        if (isGet && (pathname === '/' || pathname === '/index.html' || pathname === '/__video/frame.png')) {
            lastViewerAt = Date.now();
        }
        if (pathname === '/' || pathname === '/index.html') {
            const body = Buffer.from(VIEWER_HTML, 'utf8');
            res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Content-Length': body.length, 'Cache-Control': 'no-store' });
            res.end(req.method === 'HEAD' ? undefined : body);
            return;
        }
        if (pathname === '/__video/status') {
            const body = Buffer.from(JSON.stringify({
                daemon: true,
                ready: !!png,
                viewer: Date.now() - lastViewerAt < 6000,
                frameSeq,
                stopSeq,
                ...status,
            }), 'utf8');
            res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': body.length, 'Cache-Control': 'no-store' });
            res.end(req.method === 'HEAD' ? undefined : body);
            return;
        }
        if (pathname === '/__video/frame.png') {
            if (!png) { res.writeHead(204, { 'Cache-Control': 'no-store' }); res.end(); return; }
            const since = Number(search.get('since'));
            if (Number.isFinite(since) && since === frameSeq) {
                res.writeHead(204, { 'Cache-Control': 'no-store', 'X-Frame-Seq': String(frameSeq) });
                res.end();
                return;
            }
            res.writeHead(200, { 'Content-Type': 'image/png', 'Content-Length': png.length, 'Cache-Control': 'no-store', 'X-Frame-Seq': String(frameSeq) });
            res.end(req.method === 'HEAD' ? undefined : png);
            return;
        }
        if (pathname === '/__video/audio.pcm') {
            const since = Number(search.get('since'));
            const list = Number.isFinite(since) ? audioChunks.filter((c) => c.seq > since) : audioChunks.slice();
            if (Number.isFinite(since)) {
                while (audioChunks.length && audioChunks[0].seq <= since) audioChunks.shift();
            }
            if (!list.length) {
                res.writeHead(204, { 'Cache-Control': 'no-store' });
                res.end();
                return;
            }
            const data = Buffer.concat(list.map((c) => c.data));
            res.writeHead(200, {
                'Content-Type': 'application/octet-stream',
                'Content-Length': data.length,
                'Cache-Control': 'no-store',
                'X-Audio-Seq': String(list[list.length - 1].seq),
                'X-Audio-Rate': String(audioRate),
                'X-Audio-Channels': '2',
            });
            res.end(data);
            return;
        }
        if (pathname === '/__video/control') {
            if (isGet) {
                const sinceKey = Number(search.get('sinceKey'));
                const keys = Number.isFinite(sinceKey) ? keyQueue.filter((k) => k.seq > sinceKey) : [];
                if (Number.isFinite(sinceKey)) {
                    while (keyQueue.length && keyQueue[0].seq <= sinceKey) keyQueue.shift();
                }
                const body = Buffer.from(JSON.stringify({ stopSeq, keySeq, keys }), 'utf8');
                res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': body.length, 'Cache-Control': 'no-store' });
                res.end(req.method === 'HEAD' ? undefined : body);
                return;
            }
            if (req.method === 'POST') {
                try {
                    const raw = await readRequestBody(req, 64 * 1024);
                    const data = raw.length ? JSON.parse(raw.toString('utf8')) : {};
                    if (data && data.action === 'stop') stopSeq++;
                    if (data && data.action === 'key' && typeof data.key === 'string') {
                        keyQueue.push({ seq: ++keySeq, key: data.key.slice(0, 40), down: !!data.down });
                        if (keyQueue.length > 256) keyQueue.splice(0, keyQueue.length - 256);
                    }
                } catch (e) { /* corps invalide : ignorer */ }
                const body = Buffer.from(JSON.stringify({ stopSeq, keySeq }), 'utf8');
                res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': body.length, 'Cache-Control': 'no-store' });
                res.end(body);
                return;
            }
        }
        if (pathname === '/__video/push' && req.method === 'POST') {
            try {
                const raw = await readRequestBody(req);
                const data = JSON.parse(raw.toString('utf8'));
                if (typeof data.png === 'string' && data.png.length > 0) {
                    png = Buffer.from(data.png, 'base64');
                    frameSeq++;
                }
                if (typeof data.audio === 'string' && data.audio.length > 0) {
                    const pcm = Buffer.from(data.audio, 'base64');
                    const rate = Number(data.audioRate);
                    if (Number.isFinite(rate) && rate > 0) audioRate = rate;
                    if (pcm.length >= 4) {
                        audioChunks.push({ seq: ++audioSeq, data: pcm });
                        // Le démon ne garde qu'environ deux secondes : une fenêtre
                        // en retard se recale au lieu de jouer un vieux son.
                        if (audioChunks.length > 32) audioChunks.splice(0, audioChunks.length - 32);
                    }
                }
                if (data.status && typeof data.status === 'object') status = data.status;
                const body = Buffer.from(JSON.stringify({ frameSeq }), 'utf8');
                res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': body.length, 'Cache-Control': 'no-store' });
                res.end(body);
            } catch (e) {
                res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
                res.end('Bad Request');
            }
            return;
        }
        if (pathname === '/__video/shutdown' && req.method === 'POST') {
            status = { ready: !!png, running: false, message: 'sortie vidéo arrêtée' };
            res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
            res.end(JSON.stringify({ ok: true }));
            setTimeout(() => { server.close(); }, 100);
            return;
        }
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Not Found');
    });
    server.once('error', () => process.exit(0)); // port déjà pris : un démon écoute déjà
    server.listen(port, '127.0.0.1');
    await new Promise((resolve) => server.once('listening', resolve));
    await new Promise((resolve) => server.once('close', resolve));
}

if (screenDaemonMode) {
    const pi = args.indexOf('--port');
    const port = pi >= 0 && args[pi + 1] ? Number(args[pi + 1]) : 8788;
    await runScreenDaemon(Number.isFinite(port) && port > 0 ? port : 8788);
    process.exit(0);
}

/** Requête HTTP courte vers le démon de sortie vidéo (null si absent). */
function screenHttp(method, urlPath, body, timeout = 800) {
    return new Promise((resolve) => {
        const req = http.request({
            host: '127.0.0.1',
            port: screenOpts.port,
            path: urlPath,
            method,
            headers: body ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) } : undefined,
            timeout,
        }, (res) => {
            const chunks = [];
            res.on('data', (c) => chunks.push(c));
            res.on('end', () => {
                const buffer = Buffer.concat(chunks);
                let json = null;
                if ((res.headers['content-type'] || '').includes('application/json')) {
                    try { json = JSON.parse(buffer.toString('utf8')); } catch (e) { /* réponse non JSON */ }
                }
                resolve({ status: res.statusCode, json, buffer });
            });
        });
        req.on('timeout', () => { req.destroy(); resolve(null); });
        req.on('error', () => resolve(null));
        if (body) req.write(body);
        req.end();
    });
}

async function screenDaemonStatus() {
    const r = await screenHttp('GET', '/__video/status', null, 400);
    return r && r.json && r.json.daemon ? r.json : null;
}

/** Démarre le démon détaché s'il ne tourne pas déjà ; il survit aux commandes. */
async function startScreenDaemon() {
    if (await screenDaemonStatus()) return true;
    const self = process.argv[1] ? path.resolve(process.argv[1]) : fileURLToPath(import.meta.url);
    try {
        const child = spawn(process.execPath, [self, '--screen-daemon', '--port', String(screenOpts.port)], {
            detached: true, stdio: 'ignore', windowsHide: true, cwd: process.cwd(),
        });
        child.on('error', () => {});
        child.unref();
    } catch (e) {
        return false;
    }
    for (let i = 0; i < 50; i++) {
        await sleepMs(100);
        if (await screenDaemonStatus()) return true;
    }
    return false;
}

function openScreenWindow() {
    if (!screenOpts.open || screenWindowOpened) return;
    screenWindowOpened = true;
    const url = `http://127.0.0.1:${screenOpts.port}/`;
    const app = openInAppWindow(url);
    if (app) {
        console.log(`[screen] fenêtre vidéo : ${path.basename(app.exe)}`);
        app.child.once('error', () => { app.cleanup(); openInBrowser(url); });
        app.child.once('exit', () => app.cleanup());
    } else {
        openInBrowser(url);
        console.log(`[screen] fenêtre vidéo : ${url}`);
    }
}

// ---------------------------------------------------------------------------
//  Son de la fenêtre vidéo : mêmes échantillons que --audio, envoyés au démon
// ---------------------------------------------------------------------------

const screenAudio = { on: false, samples: [], rate: 44100 };

/** Branche le PSG sur un faux nœud AudioWorklet qui garde les échantillons. */
function startScreenAudio() {
    if (screenAudio.on || typeof Audio_Output === 'undefined' || !Audio_Output) return;
    Audio_Output.isInitialized = true;
    Audio_Output._smpThr = 1_000_000 / screenAudio.rate;
    Audio_Output._queue = new Float32Array(Audio_Output._FLUSH_SIZE);
    Audio_Output._qIdx = 0;
    Audio_Output._smpAcc = 0;
    Audio_Output._mixL = Audio_Output._mixR = 0;
    Audio_Output.stereo = false;
    Audio_Output.k = typeof Config_Manager.volume === 'number' ? Config_Manager.volume : 0.75;
    Audio_Output.audioWorkletNode = {
        port: {
            postMessage(msg) {
                if (msg && msg.type === 1 && msg.data) {
                    for (let i = 0; i < msg.data.length; i++) screenAudio.samples.push(msg.data[i]);
                }
            },
        },
    };
    Audio_Output.reset();
    Config_Manager.soundEnabled = true;
    screenAudio.on = true;
}

/** Rend les échantillons accumulés en PCM 16 bits signé, deux canaux entrelacés. */
function flushScreenAudio() {
    const src = screenAudio.samples;
    if (!screenAudio.on || src.length === 0) return null;
    screenAudio.samples = [];
    const n = src.length - (src.length % 2);
    if (n === 0) return null;
    const buf = Buffer.alloc(n * 2);
    for (let i = 0; i < n; i++) {
        const v = Math.max(-1, Math.min(1, src[i]));
        buf.writeInt16LE(Math.round(v * 32767), i * 2);
    }
    return { data: buf, frames: n / 2 };
}

/** Envoie l'image et l'état courants au démon (no-op sans sortie vidéo). */
async function pushScreen(extra = {}) {
    if (!screenActive) return;
    const frame = currentFramePng();
    if (!frame) return;
    lastScreenPush = Date.now();
    // Une image inchangée n'est pas renvoyée : seule la ligne d'état voyage,
    // ce qui raccourcit l'attente entre une commande et son effet à l'écran.
    const withFrame = frame.seq !== lastPushedFrameSeq;
    const body = {
        status: {
            ready: true,
            running: !!extra.running,
            seconds: Emulator_Core.tStates / TICKS_PER_SECOND,
            pc: hex(CPU_Z80.regPC),
            message: extra.message || 'prêt',
        },
    };
    if (withFrame) body.png = frame.png.toString('base64');
    const sound = flushScreenAudio();
    if (sound) {
        body.audio = sound.data.toString('base64');
        body.audioRate = screenAudio.rate;
    }
    const r = await screenHttp('POST', '/__video/push', JSON.stringify(body), 1500);
    if (!r) lastPushedFrameSeq = -1; // envoi perdu : renvoyer l'image au prochain coup
    else if (withFrame) lastPushedFrameSeq = frame.seq;
}

/** Image PNG de l'écran courant (mise en cache tant que l'image ne change pas). */
function currentFramePng() {
    if (!interfaceEngineReady) return null;
    try {
        const vh = Video_Hardware;
        const buf = vh.pixelBuffer32;
        if (!buf) return null;
        const stride = vh.width;
        const w = stride - 15;
        const h = vh.height;
        const rgb = Buffer.alloc(w * h * 3);
        for (let j = 0; j < h; j++) {
            for (let i = 0; i < w; i++) {
                const v = buf[j * stride + (i + 15)];
                const o = (j * w + i) * 3;
                rgb[o] = v & 255;
                rgb[o + 1] = (v >>> 8) & 255;
                rgb[o + 2] = (v >>> 16) & 255;
            }
        }
        const crc = crc32(rgb);
        if (interfaceFrameCache.crc !== crc) {
            interfaceFrameCache = {
                crc,
                seq: interfaceFrameCache.seq + 1,
                png: buildPNG(w, h, rgb),
            };
        }
        return interfaceFrameCache;
    } catch (e) {
        return null;
    }
}

function interfaceStatusData() {
    if (!interfaceEngineReady) {
        return { ready: false, finished: interfaceFinished, frameSeq: interfaceFrameCache.seq };
    }
    try {
        const z = CPU_Z80.getState();
        return {
            ready: true,
            finished: interfaceFinished,
            tStates: Emulator_Core.tStates,
            seconds: Emulator_Core.tStates / TICKS_PER_SECOND,
            pc: hex(z.PC),
            frameSeq: interfaceFrameCache.seq,
        };
    } catch (e) {
        return { ready: false, finished: interfaceFinished, frameSeq: interfaceFrameCache.seq };
    }
}

/** Démarre le miroir vidéo ; la promesse waitClosed se résout à la fermeture de la fenêtre. */
async function startInterfaceServer(opts) {
    const server = http.createServer((req, res) => {
        if (!isLocalRequest(req)) { res.writeHead(403); res.end('Forbidden'); return; }
        if (req.method !== 'GET' && req.method !== 'HEAD') {
            res.writeHead(405, { 'Allow': 'GET, HEAD' });
            res.end('Method Not Allowed');
            return;
        }
        let url;
        let pathname;
        try {
            url = new URL(req.url || '/', 'http://127.0.0.1');
            pathname = decodeURIComponent(url.pathname);
        } catch (e) {
            res.writeHead(400); res.end('Bad Request'); return;
        }
        if (pathname.includes('\0')) { res.writeHead(400); res.end('Bad Request'); return; }
        if (pathname === '/' || pathname === '/index.html') {
            const body = Buffer.from(VIEWER_HTML, 'utf8');
            res.writeHead(200, {
                'Content-Type': 'text/html; charset=utf-8',
                'Content-Length': body.length,
                'Cache-Control': 'no-store',
            });
            if (req.method === 'HEAD') res.end(); else res.end(body);
            return;
        }
        if (pathname === '/__video/frame.png') {
            const frame = currentFramePng();
            if (!frame) {
                res.writeHead(204, { 'Cache-Control': 'no-store' });
                res.end();
                return;
            }
            const since = Number(url.searchParams.get('since'));
            if (Number.isFinite(since) && since === frame.seq) {
                res.writeHead(204, { 'Cache-Control': 'no-store', 'X-Frame-Seq': String(frame.seq) });
                res.end();
                return;
            }
            res.writeHead(200, {
                'Content-Type': 'image/png',
                'Content-Length': frame.png.length,
                'Cache-Control': 'no-store',
                'X-Frame-Seq': String(frame.seq),
            });
            if (req.method === 'HEAD') res.end(); else res.end(frame.png);
            return;
        }
        if (pathname === '/__video/status') {
            const body = Buffer.from(JSON.stringify(interfaceStatusData()), 'utf8');
            res.writeHead(200, {
                'Content-Type': 'application/json; charset=utf-8',
                'Content-Length': body.length,
                'Cache-Control': 'no-store',
            });
            if (req.method === 'HEAD') res.end(); else res.end(body);
            return;
        }
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Not Found');
    });
    await new Promise((resolve, reject) => {
        server.once('error', (err) => reject(new Error(err.code === 'EADDRINUSE'
            ? `le port ${opts.port} est déjà utilisé (choisissez-en un autre avec --port)`
            : err.message)));
        server.listen(opts.port, '127.0.0.1', resolve);
    });
    const renderer = opts.mode === 'canvas2d' ? 'canvas' : opts.mode;
    const query = opts.mode === 'auto' ? '' : `?renderer=${renderer}`;
    const url = `http://127.0.0.1:${opts.port}/${query}`;
    const modeLabel = opts.mode === 'canvas2d' ? 'Canvas 2D forcé'
        : opts.mode === 'webgpu' ? 'WebGPU forcé' : 'auto (WebGPU si disponible, sinon Canvas 2D)';
    console.log(`[interface] miroir vidéo : ${url}`);
    console.log(`[interface] rendu : ${modeLabel}`);
    let serverClosed = false;
    let resolveClosed;
    const waitClosed = new Promise((resolve) => { resolveClosed = resolve; });
    const stop = async () => {
        if (serverClosed) { resolveClosed(); return; }
        serverClosed = true;
        await closeInterfaceServer(server);
        resolveClosed();
    };
    process.once('SIGINT', () => { if (!interfaceFinished) process.exit(130); stop(); });
    process.once('SIGTERM', () => { stop(); });
    if (!opts.open) {
        console.log('[interface] fenêtre non ouverte (--no-open) — Ctrl+C pour quitter');
    } else {
        const app = openInAppWindow(url);
        let launchFailed = false;
        if (app) {
            console.log(`[interface] fenêtre vidéo : ${path.basename(app.exe)} — fermez-la pour terminer`);
            app.child.once('error', () => {
                launchFailed = true;
                app.cleanup();
                console.error('[interface] fenêtre applicative non lancée — repli sur le navigateur');
                openInBrowser(url);
                console.log('[interface] fermez l’onglet puis Ctrl+C pour quitter');
            });
            app.child.once('exit', () => {
                app.cleanup();
                if (!launchFailed) stop();
            });
        } else {
            openInBrowser(url);
            console.log('[interface] fermez l’onglet puis Ctrl+C pour quitter');
        }
    }
    return { waitClosed, stop };
}

/** Nombre hexadécimal (0x, $, & ou # facultatif, suffixe h accepté). */
function hexNum(s, what = 'nombre') {
    let t = String(s).trim();
    if (t.startsWith('$') || t.startsWith('&') || t.startsWith('#')) t = '0x' + t.slice(1);
    else if (/^[0-9a-f]+h$/i.test(t)) t = '0x' + t.slice(0, -1);
    if (!/^(0x)?[0-9a-f]+$/i.test(t)) fail(`${what} invalide : « ${s} » (hexadécimal attendu)`);
    return parseInt(t, 16);
}

// Table de symboles chargée par --sym (LABEL = HEX).
const symbols = new Map();
const symbolsUpper = new Map();
const labelByAddr = new Map();

function loadSymFile(file) {
    const full = path.resolve(process.cwd(), file);
    if (!fs.existsSync(full)) fail(`--sym : fichier introuvable : ${full}`);
    const text = fs.readFileSync(full, 'utf8');
    let count = 0;
    for (const rawLine of text.split(/\r?\n/)) {
        let line = rawLine.replace(/;.*$/, '').replace(/\/\/.*$/, '').trim();
        if (!line || line.startsWith('#')) continue;
        line = line.replace(/^DEF\s+/i, '');
        let m = /^([A-Za-z_.$?@][A-Za-z0-9_.$?@']*)\s+(?:equ\s+)?[=:]?\s*((?:0x|[#&$])?[0-9A-Fa-f]+h?)$/i.exec(line);
        if (!m) m = /^([A-Za-z_.$?@][A-Za-z0-9_.$?@']*)\s*[:=]\s*((?:0x|[#&$])?[0-9A-Fa-f]+h?)$/i.exec(line);
        if (!m) continue;
        const label = m[1];
        if (/^(org|db|dw|defb|defw|include|incbin)$/i.test(label)) continue;
        const value = hexNum(m[2], 'adresse de symbole') & 0xFFFF;
        symbols.set(label, value);
        if (!symbolsUpper.has(label.toUpperCase())) symbolsUpper.set(label.toUpperCase(), value);
        if (!labelByAddr.has(value)) labelByAddr.set(value, label);
        count++;
    }
    return count;
}

function resolveSymbol(name) {
    const k = String(name).trim();
    if (symbols.has(k)) return symbols.get(k);
    return symbolsUpper.get(k.toUpperCase());
}

/** Adresse : hexadécimale ou nom de symbole chargé par --sym. */
function addrNum(s, what = 'adresse') {
    const v = resolveSymbol(s);
    if (v !== undefined) return v & 0xFFFF;
    return hexNum(s, what) & 0xFFFF;
}

function symbolFor(addr) {
    return labelByAddr.get(addr & 0xFFFF);
}

function fmtAddr(addr) {
    const a = addr & 0xFFFF;
    const lab = symbolFor(a);
    return lab ? `${hex(a)} <${lab}>` : hex(a);
}

function parseLoadBinSpec(raw) {
    const s = String(raw).trim();
    const comma = s.indexOf(',');
    const file = comma < 0 ? s : s.slice(0, comma).trim();
    const rest = comma < 0 ? '' : s.slice(comma + 1).trim();
    if (!file) fail('--load-bin attend FICHIER[,ADRESSE][:EXEC][:H][:PHYS]');
    if (!rest) return { file, addrSpec: null, pcSpec: null, useHeader: true, usePhys: false };
    const parts = rest.split(':').map((x) => x.trim()).filter(Boolean);
    let useHeader = false, usePhys = false;
    const tokens = [];
    for (const part of parts) {
        if (/^(?:h|header|amsdos)$/i.test(part)) useHeader = true;
        else if (/^(?:p|phys|physical)$/i.test(part)) usePhys = true;
        else tokens.push(part);
    }
    // FICHIER,ADR[:EXEC][:H] ; ou FICHIER,H[:EXEC] (le premier H remplace ADR).
    const headerFirst = /^(?:h|header|amsdos)(?:$|:)/i.test(rest);
    let addrSpec = null, pcSpec = null;
    if (headerFirst) {
        if (tokens.length > 1) fail(`--load-bin : spécification en trop « ${raw} »`);
        pcSpec = tokens[0] || null;
        useHeader = true;
    } else {
        addrSpec = tokens[0] || null;
        pcSpec = tokens[1] || null;
        if (tokens.length > 2) fail(`--load-bin : spécification en trop « ${raw} »`);
    }
    return { file, addrSpec, pcSpec, useHeader, usePhys };
}

function parseSaveBinSpec(raw) {
    const s = String(raw).trim();
    const parts = s.split(',').map((x) => x.trim());
    if (parts.length < 3 || parts.length > 4) fail(`--save-bin attend FICHIER,ADRESSE,LONGUEUR[:PHYS] (reçu « ${s} »)`);
    const file = parts[0];
    if (!file) fail('--save-bin : nom de fichier manquant');
    const addr = addrNum(parts[1], 'adresse');
    let lenSpec = parts[2];
    let phys = false;
    const lm = /^(.+?):(?:p|phys|physical)$/i.exec(lenSpec);
    if (lm) { lenSpec = lm[1]; phys = true; }
    if (parts[3]) {
        if (/^(?:p|phys|physical)$/i.test(parts[3])) phys = true;
        else fail(`--save-bin : option inconnue « ${parts[3]} » (PHYS pour la RAM physique)`);
    }
    const length = hexNum(lenSpec, 'longueur');
    if (length <= 0) fail('--save-bin : longueur nulle');
    return { file, addr, length, phys };
}

function decNum(s, what = 'nombre') {
    const n = Number(String(s).replace(',', '.'));
    if (!Number.isFinite(n) || n < 0) fail(`${what} invalide : « ${s} »`);
    return n;
}

function unescapeText(s) {
    return String(s).replace(/\\(.)/g, (m, c) => (
        c === 'r' ? '\r' : c === 'n' ? '\n' : c === 't' ? '\t' : c === '\\' ? '\\' : m
    ));
}

/** « fichier:5 » → { file:'fichier', seconds:5 } (le suffixe n'est pris que s'il est numérique). */
function splitFileNumber(s) {
    const m = /^(.*):(\d+(?:\.\d+)?)$/.exec(s);
    return m ? { file: m[1], num: Number(m[2]) } : { file: s, num: null };
}

/** « fichier:A » / « fichier:B » → { file, drive } (lecteur A par défaut). */
function splitFileDrive(s) {
    const m = /^(.*):([AB])$/i.exec(s);
    return m ? { file: m[1], drive: m[2].toUpperCase() } : { file: s, drive: 'A' };
}

const REG_8 = ['A', 'F', 'B', 'C', 'D', 'E', 'H', 'L', 'I', 'R', 'IM', 'IFF1', 'IFF2'];
const REG_ALT8 = ["A'", "F'", "B'", "C'", "D'", "E'", "H'", "L'"];
const REG_16 = ['AF', 'BC', 'DE', 'HL', 'IX', 'IY', 'SP', 'PC', 'WZ'];
const REG_ALT16 = ["AF'", "BC'", "DE'", "HL'"];

function normalizeReg(name) {
    return String(name).trim().toUpperCase().replace(/’/g, "'");
}

function isKnownReg(reg) {
    return REG_8.includes(reg) || REG_16.includes(reg) || REG_ALT16.includes(reg) || REG_ALT8.includes(reg);
}

/** « ADR=VALEUR » / « DÉBUT-FIN=VALEUR » → écriture mémoire (séquence ou remplissage). */
function parsePokeSpec(s, what = '--poke') {
    const eq = s.indexOf('=');
    if (eq < 0) fail(`${what} attend ADRESSE=VALEUR[,VALEUR…] ou DÉBUT-FIN=VALEUR (reçu « ${s} »)`);
    const left = s.slice(0, eq).trim();
    const rawVals = s.slice(eq + 1).split(',').map((x) => x.trim()).filter((x) => x.length > 0);
    if (rawVals.length === 0) fail(`${what} : valeur manquante`);
    const values = rawVals.map((v) => hexNum(v, 'valeur') & 0xFF);
    if (left.includes('-')) {
        const [a, b] = left.split('-');
        const lo = addrNum(a, 'adresse');
        const hi = addrNum(b, 'adresse');
        if (hi < lo) fail(`${what} : plage inversée ${left}`);
        return { lo, hi, values: [values[0]], fill: true };
    }
    return { lo: addrNum(left, 'adresse'), hi: null, values, fill: false };
}

function parseRegBpSpec(raw) {
    const s = String(raw).trim();
    const m = /^([^=!<>&]+?)\s*(!=|<=|>=|=|<|>|&)\s*(.+)$/.exec(s);
    if (!m) fail(`point d'arrêt registre invalide : « ${raw} » (ex. A=42, SP<B000, A!=0, D&01)`);
    const reg = normalizeReg(m[1]);
    if (!isKnownReg(reg)) fail(`point d'arrêt : registre inconnu « ${reg} »`);
    const op = m[2];
    const value = hexNum(m[3], 'valeur');
    const width = REG_16.includes(reg) || REG_ALT16.includes(reg) ? 4 : 2;
    return { kind: 'reg', reg, op, value, label: `reg ${reg}${op}${hex(value, width)}` };
}

function parseWatchSpec(raw, kind, what = 'watchpoint') {
    let spec = String(raw).trim();
    let change = false;
    const cp = /^change\s*[:=]\s*(.+)$/i.exec(spec);
    if (cp) { change = true; spec = cp[1].trim(); }
    if (/(?::change|,change)$/i.test(spec)) {
        change = true;
        spec = spec.replace(/(?::change|,change)$/i, '').trim();
    }
    let zone = spec;
    let value = null;
    let mask = null;
    const eq = zone.indexOf('=');
    if (eq >= 0) {
        value = hexNum(zone.slice(eq + 1), 'valeur') & 0xFF;
        zone = zone.slice(0, eq).trim();
    }
    const amp = zone.indexOf('&', zone.startsWith('&') ? 1 : 0);
    if (amp > 0) {
        mask = hexNum(zone.slice(amp + 1), 'masque') & 0xFF;
        zone = zone.slice(0, amp).trim();
        if (mask === 0) fail(`${what} : masque nul`);
    }
    let lo, hi;
    if (zone.includes('-')) {
        const [a, b] = zone.split('-');
        lo = addrNum(a, 'adresse');
        hi = addrNum(b, 'adresse');
    } else {
        lo = hi = addrNum(zone, 'adresse');
    }
    if (hi < lo) fail(`${what} : plage inversée ${zone}`);
    const lbl = kind === 'write' ? 'write' : 'read';
    const addrTxt = lo === hi ? hex(lo) : `${hex(lo)}-${hex(hi)}`;
    const maskTxt = mask === null ? '' : `&${hex(mask, 2)}`;
    const valTxt = value === null ? '' : '=' + hex(value, 2);
    return {
        kind, lo, hi, value, mask, change,
        label: `${lbl} ${addrTxt}${maskTxt}${valTxt}${change ? ':change' : ''}`,
    };
}

function parsePortBpSpec(raw, kind) {
    const s = String(raw).trim();
    const eq = s.indexOf('=');
    const port = addrNum(eq < 0 ? s : s.slice(0, eq), 'port') & 0xFFFF;
    const value = eq < 0 ? null : hexNum(s.slice(eq + 1), 'valeur') & 0xFF;
    return { kind, port, value, label: `${kind} ${hex(port)}${value === null ? '' : '=' + hex(value, 2)}` };
}

/** « pc=C6E5 », « op=F3 », « mem=C000=0F », « reg=A=42 », « A=42 », « write=C000 », « out=7F00=0F » → point d'arrêt. */
function parseBpSpec(raw) {
    const s = String(raw).trim();
    let m;
    if (/^vbl$/i.test(s)) {
        return { kind: 'vbl', label: 'vbl' };
    }
    if ((m = /^pc\s*[:=]\s*(.+)$/i.exec(s))) {
        const addr = addrNum(m[1], 'adresse');
        return { kind: 'pc', value: addr, label: `pc=${fmtAddr(addr)}` };
    }
    if ((m = /^op(?:code)?\s*[:=]\s*(.+)$/i.exec(s))) {
        const code = hexNum(m[1], 'opcode') & 0xFF;
        return { kind: 'op', value: code, label: `opcode ${hex(code, 2)}` };
    }
    if ((m = /^mem\s*[:=]\s*(.+)$/i.exec(s))) {
        return parseBpMemSpec(m[1]);
    }
    if ((m = /^(?:w|write)\s*[:=]\s*(.+)$/i.exec(s))) {
        return parseWatchSpec(m[1], 'write', 'point d\'arrêt écriture');
    }
    if ((m = /^(?:r|read)\s*[:=]\s*(.+)$/i.exec(s))) {
        return parseWatchSpec(m[1], 'read', 'point d\'arrêt lecture');
    }
    if ((m = /^out\s*[:=]\s*(.+)$/i.exec(s))) {
        return parsePortBpSpec(m[1], 'out');
    }
    if ((m = /^in\s*[:=]\s*(.+)$/i.exec(s))) {
        return parsePortBpSpec(m[1], 'in');
    }
    const rest = (m = /^reg\s*[:=]\s*(.+)$/i.exec(s)) ? m[1] : s;
    return parseRegBpSpec(rest);
}

function parseBpMemSpec(spec) {
    const eq = spec.indexOf('=');
    if (eq < 0) fail(`point d'arrêt mémoire invalide : « ${spec} » (attendu ADRESSE=VALEUR ou DÉBUT-FIN=VALEUR)`);
    const zone = spec.slice(0, eq).trim();
    const value = hexNum(spec.slice(eq + 1), 'valeur') & 0xFF;
    if (zone.includes('-')) {
        const [a, b] = zone.split('-');
        const lo = addrNum(a, 'adresse');
        const hi = addrNum(b, 'adresse');
        if (hi < lo) fail(`point d'arrêt mémoire : plage inversée ${zone}`);
        return { kind: 'mem', lo, hi, value, label: `mem ${hex(lo)}-${hex(hi)}=${hex(value, 2)}` };
    }
    const lo = addrNum(zone, 'adresse');
    return { kind: 'mem', lo, hi: lo, value, label: `mem ${hex(lo)}=${hex(value, 2)}` };
}

// ---------------------------------------------------------------------------
//  Lecture des options → options machine + liste d'actions ordonnées
// ---------------------------------------------------------------------------

const machineOpts = {
    rom: 'english', layout: null, machine: '6128', cpr: null, crtc: null, ramKB: 128,
    dskA: null, dskB: null, joystick: true, quiet: false,
};
const RAM_SIZES = [64, 128, 512, 4096];
const CRTC_KEYS = ['type0', 'type1', 'type2', 'type3'];
const CRTC_ALIASES = {
    '0': 'type0', type0: 'type0', hd6845s: 'type0', hd6845: 'type0', '6845s': 'type0',
    '1': 'type1', type1: 'type1', um6845r: 'type1', um6845: 'type1', '6845r': 'type1',
    '2': 'type2', type2: 'type2', mc6845: 'type2', '6845': 'type2',
    '3': 'type3', type3: 'type3', asic: 'type3', 'cpc+': 'type3', plus: 'type3',
};
const CRTC_LABELS = {
    type0: 'type0/HD6845S', type1: 'type1/UM6845R', type2: 'type2/MC6845', type3: 'type3/ASIC CPC+',
};
const INTERFACE_MODES = {
    auto: 'auto', canvas: 'canvas2d', canvas2d: 'canvas2d', '2d': 'canvas2d',
    webgpu: 'webgpu', gpu: 'webgpu',
};

function parseInterfaceMode(raw) {
    const v = String(raw).trim().toLowerCase();
    if (!INTERFACE_MODES[v]) {
        fail(`--interface : canvas, webgpu ou auto attendu (reçu « ${raw} »)`);
    }
    return INTERFACE_MODES[v];
}

function parseCrtcSpec(raw) {
    const v = String(raw).trim().toLowerCase();
    if (!CRTC_ALIASES[v]) {
        fail(`--crtc : 0..3 attendu (ou type0..type3, hd6845s, um6845r, mc6845, asic) — reçu « ${raw} »`);
    }
    return CRTC_ALIASES[v];
}

/** Anciens états approximatifs → palier natif le plus proche. */
function normalizeRamKB(v) {
    const n = Number(v);
    if (RAM_SIZES.includes(n)) return n;
    if (n === 256) return 512;
    if (n === 1024 || n === 2048) return 4096;
    return 128;
}
let runTimeout = 30;
let jsonMode = false;
let breakpointMissed = false;
const interfaceOpts = { mode: null, port: 8777, open: true };
const screenOpts = { port: 8788, open: true };
let screenActive = false;
let screenAborted = false;
let screenStopSeq = 0;
let screenKeySeq = 0;
let lastScreenPush = 0;
let lastPushedFrameSeq = -1; // évite de renvoyer une image identique
let screenWindowOpened = false;
const actions = [];
const fileOpts = { path: null, forceNew: false, noSave: false };
const explicitMachineOpts = new Set();
let pendingBps = [];
let pendingBpCount = null; // --bp-count : nombre de passages avant arrêt (prochain --run/--cont/--until-pc)
let savedBps = []; // points d'arrêt permanents (--bp-add), sauvegardés dans l'état --cpc
let pendingMods = { trace: null, traceIo: null, historyN: 0, traceLimit: null };

function takeBpCount() {
    const n = pendingBpCount;
    pendingBpCount = null;
    return n;
}

function takeMods() {
    const m = pendingMods;
    pendingMods = { trace: null, traceIo: null, historyN: 0, traceLimit: null };
    return m;
}

// ---------------------------------------------------------------------------
//  Scénario JSON (--scenario)
//  Deux formes, reconnues au contenu :
//   - options CLI à plat : "steps": [["--dsk","..."],["--wait","2"]]
//   - mise en route + touches par trame :
//       "presteps": [« options »], "steps": [[TRAME,"keydown","9:0"]]
// ---------------------------------------------------------------------------

// Blocs de touches à exécuter, dans l'ordre où les scénarios apparaissent.
const scenarioBlocks = [];

/** Numéro de trame : 1200, "1200" ou "frame1200". */
function parseScenarioFrame(v, n) {
    if (typeof v === 'number' && Number.isFinite(v)) {
        if (v < 0) fail(`--scenario : étape ${n} : trame négative (${v})`);
        return Math.round(v);
    }
    const m = /^(?:frame)?\s*(\d+)$/i.exec(String(v).trim());
    if (!m) fail(`--scenario : étape ${n} : numéro de trame attendu (reçu « ${v} »)`);
    return Number(m[1]);
}

/** Lit un scénario : options à exécuter, étapes de touches et fin. */
function readScenario(file) {
    const full = path.resolve(process.cwd(), file);
    if (!fs.existsSync(full)) fail(`--scenario : fichier introuvable : ${full}`);
    let data;
    try {
        data = JSON.parse(fs.readFileSync(full, 'utf8'));
    } catch (e) {
        fail(`--scenario : JSON invalide (${full}) : ${e.message}`);
    }
    if (data && data.format !== undefined && data.format !== 'js-cpc-scenario') {
        if (data.format === 'js-cpc-replay') {
            fail(`--scenario : ce fichier est un replay clavier (js-cpc-replay). Écrivez un scénario js-cpc-scenario (voir le README), ou lancez-le avec --replay à la même étape du démarrage : ${full}`);
        }
        fail(`--scenario : format « js-cpc-scenario » attendu (reçu « ${data.format} »)`);
    }
    const steps = data && data.steps;
    if (!Array.isArray(steps)) fail(`--scenario : champ « steps » attendu (tableau) : ${full}`);
    const presteps = data.presteps;
    if (presteps !== undefined && !Array.isArray(presteps)) {
        fail(`--scenario : champ « presteps » attendu (tableau) : ${full}`);
    }

    // Forme par trames si « presteps » existe ou si chaque étape commence par un numéro.
    const byFrame = presteps !== undefined
        || steps.every((s) => Array.isArray(s) && /^(?:frame)?\s*\d+$/i.test(String(s[0]).trim()));

    // Options CLI : les presteps, ou toutes les étapes de la forme à plat.
    const args = [];
    const addOption = (a, n) => {
        if (typeof a !== 'string' && typeof a !== 'number') {
            fail(`--scenario : étape ${n} invalide (arguments textuels attendus : ["--wait", "2"])`);
        }
        const s = String(a);
        if (s === '--scenario' || s.startsWith('--scenario=') || s === '--scenario-steps') {
            fail('--scenario : un scénario ne peut pas en charger un autre');
        }
        args.push(s);
    };
    for (const group of (byFrame ? [presteps || []] : [steps])) {
        for (let n = 0; n < group.length; n++) {
            const step = group[n];
            for (const a of (Array.isArray(step) ? step : [step])) addOption(a, n + 1);
        }
    }

    // Étapes de touches : [TRAME, "keydown"|"keyup", "LIGNE:COLONNE"].
    const keys = [];
    if (byFrame) {
        let last = 0;
        for (let n = 0; n < steps.length; n++) {
            const step = steps[n];
            if (!Array.isArray(step) || step.length !== 3) {
                fail(`--scenario : étape ${n + 1} : [TRAME, "keydown"|"keyup", "LIGNE:COLONNE"] attendu`);
            }
            const frame = parseScenarioFrame(step[0], n + 1);
            const what = String(step[1]).trim().toLowerCase();
            if (what !== 'keydown' && what !== 'keyup') {
                fail(`--scenario : étape ${n + 1} : action « keydown » ou « keyup » attendue (reçu « ${step[1]} »)`);
            }
            const key = String(step[2]).trim();
            const pos = /^(\d+):(\d+)$/.exec(key);
            if (pos) {
                if (Number(pos[1]) > 9 || Number(pos[2]) > 7) {
                    fail(`--scenario : étape ${n + 1} : position « ${key} » hors limites (ligne 0-9, colonne 0-7)`);
                }
            } else if (!key) {
                fail(`--scenario : étape ${n + 1} : touche vide`);
            }
            if (frame < last) {
                fail(`--scenario : étape ${n + 1} : trame ${frame} avant la trame ${last} (l'ordre doit être croissant)`);
            }
            last = frame;
            keys.push({ frame, action: what, key });
        }
    }

    let after = 0;
    if (data.after !== undefined) {
        after = Math.max(0, Math.round(decNum(String(data.after), 'champ « after »')));
    }
    return { args, keys, after };
}

// Développé avant le pré-scan des symboles : un scénario peut charger --sym.
if (args.some((a) => a === '--scenario' || a.startsWith('--scenario='))) {
    const expanded = [];
    for (let si = 0; si < args.length; si++) {
        const a = args[si];
        if (a === '--scenario' || a.startsWith('--scenario=')) {
            const file = a === '--scenario' ? args[++si] : a.slice('--scenario='.length);
            if (!file) fail("l'option --scenario attend une valeur");
            if (scenarioBlocks.length) fail('--scenario : un seul scénario à trames par commande');
            const sc = readScenario(file);
            expanded.push(...sc.args);
            if (sc.keys.length) {
                scenarioBlocks.push({ keys: sc.keys, after: sc.after });
                expanded.push('--scenario-steps');
            }
        } else {
            expanded.push(a);
        }
    }
    args.length = 0;
    args.push(...expanded);
}

// --sym est chargé avant l'analyse pour que les labels soient utilisables
// partout (--bp-pc main_loop, --disasm draw_sprite, --peek score…).
for (let si = 0; si < args.length; si++) {
    if (args[si] === '--sym') {
        if (si + 1 >= args.length) fail("l'option --sym attend une valeur");
        loadSymFile(args[++si]);
    } else if (args[si].startsWith('--sym=')) {
        loadSymFile(args[si].slice('--sym='.length));
    }
}

for (let i = 0; i < args.length; i++) {
    let arg = args[i];
    let inline = null;
    if (arg.startsWith('--') && arg.includes('=')) {
        const k = arg.indexOf('=');
        inline = arg.slice(k + 1);
        arg = arg.slice(0, k);
    }
    const val = () => {
        if (inline !== null) return inline;
        if (i + 1 >= args.length) fail(`l'option ${arg} attend une valeur`);
        return args[++i];
    };
    const flag = () => {
        if (inline !== null) fail(`l'option ${arg} ne prend pas de valeur`);
    };

    switch (arg) {
        // ---- machine -----------------------------------------------------
        case '--cpc': fileOpts.path = val(); break;
        case '--new': flag(); fileOpts.forceNew = true; break;
        case '--no-save': flag(); fileOpts.noSave = true; break;
        case '--rom': {
            const v = val().toLowerCase();
            if (!['english', 'french', 'spanish'].includes(v)) fail(`--rom : english, french ou spanish (reçu « ${v} »)`);
            machineOpts.rom = v;
            explicitMachineOpts.add('--rom');
            break;
        }
        case '--layout': {
            const v = val().toUpperCase();
            if (!['US', 'FR', 'ES'].includes(v)) fail(`--layout : US, FR ou ES (reçu « ${v} »)`);
            machineOpts.layout = v;
            explicitMachineOpts.add('--layout');
            break;
        }
        case '--machine': {
            const v = val().toLowerCase();
            if (v !== '6128' && v !== 'plus') fail(`--machine : 6128 ou plus (reçu « ${v} »)`);
            machineOpts.machine = v;
            explicitMachineOpts.add('--machine');
            break;
        }
        case '--ram': {
            const n = parseInt(val(), 10);
            if (!RAM_SIZES.includes(n)) fail(`--ram : 64, 128, 512 ou 4096 (reçu « ${n} »)`);
            machineOpts.ramKB = n;
            explicitMachineOpts.add('--ram');
            break;
        }
        case '--crtc': {
            machineOpts.crtc = parseCrtcSpec(val());
            explicitMachineOpts.add('--crtc');
            break;
        }
        case '--cpr':  machineOpts.cpr = val(); explicitMachineOpts.add('--cpr'); break;
        case '--dsk': {
            machineOpts.dskA = val();
            actions.push({ type: 'dsk', drive: 'A', file: machineOpts.dskA });
            break;
        }
        case '--dsk-b': {
            machineOpts.dskB = val();
            actions.push({ type: 'dsk', drive: 'B', file: machineOpts.dskB });
            break;
        }
        case '--dsk-new': {
            const { file, drive } = splitFileDrive(val());
            actions.push({ type: 'dskNew', file, drive });
            break;
        }
        case '--dsk-save': {
            const { file, drive } = splitFileDrive(val());
            actions.push({ type: 'dskSave', file, drive });
            break;
        }
        case '--dsk-list': {
            let drive = 'A';
            if (inline !== null) drive = inline.toUpperCase();
            else if (args[i + 1] && /^[AB]$/i.test(args[i + 1])) drive = args[++i].toUpperCase();
            if (drive !== 'A' && drive !== 'B') fail('--dsk-list : lecteur A ou B attendu');
            actions.push({ type: 'dskList', drive });
            break;
        }
        case '--dsk-put': {
            let s = val();
            let drive = 'A';
            const dm = /^([AB]):(.*)$/i.exec(s);
            if (dm) { drive = dm[1].toUpperCase(); s = dm[2]; }
            const parts = s.split(',');
            if (parts.length < 3 || parts.length > 5) fail(`--dsk-put attend [A:|B:]NOM,ADRESSE,LONGUEUR[,H[,EXEC]] (reçu « ${s} »)`);
            const name = parts[0].trim();
            const addr = addrNum(parts[1], 'adresse');
            const length = hexNum(parts[2], 'longueur');
            if (length <= 0) fail('--dsk-put : longueur nulle');
            if (addr + length > 0x10000) fail('--dsk-put : la plage dépasse 64 Ko');
            let header = false;
            let execAddr = null;
            if (parts.length >= 4) {
                const opt = parts[3].trim().toLowerCase();
                if (opt !== 'h' && opt !== 'header' && opt !== 'amsdos') fail(`--dsk-put : option inconnue « ${parts[3]} » (H pour en-tête AMSDOS)`);
                header = true;
            }
            if (parts.length === 5) execAddr = addrNum(parts[4], "adresse d'exécution");
            if (header && length > 0xFF00) fail('--dsk-put : fichier trop grand pour un en-tête AMSDOS (64 Ko max)');
            actions.push({ type: 'dskPut', drive, name, addr, length, header, execAddr });
            break;
        }
        case '--no-joystick': flag(); machineOpts.joystick = false; break;
        case '--quiet': flag(); machineOpts.quiet = true; break;
        case '--output-screen':
        case '--output_screen':
        case '--screen': {
            const v = val().toLowerCase();
            if (v === 'on' || v === '1' || v === 'true') actions.push({ type: 'screenOn' });
            else if (v === 'off' || v === '0' || v === 'false') actions.push({ type: 'screenOff' });
            else fail(`--output-screen : on ou off attendu (reçu « ${v} »)`);
            break;
        }
        case '--screen-port': screenOpts.port = Math.round(decNum(val(), 'port de sortie vidéo')); break;
        case '--screen-no-open': flag(); screenOpts.open = false; break;
        case '--interface':
        case '--ui': {
            let modeRaw = inline;
            if (modeRaw === null && args[i + 1] && !args[i + 1].startsWith('--')) modeRaw = args[++i];
            interfaceOpts.mode = parseInterfaceMode(modeRaw === null ? 'auto' : modeRaw);
            break;
        }
        case '--port': {
            const n = parseInt(val(), 10);
            if (!Number.isInteger(n) || n < 1 || n > 65535) fail(`--port : port 1..65535 attendu (reçu « ${n} »)`);
            interfaceOpts.port = n;
            break;
        }
        case '--no-open': flag(); interfaceOpts.open = false; break;
        case '--json': flag(); jsonMode = true; break;
        case '--sym': val(); break; // déjà chargé par le pré-scan
        case '--load-bin': actions.push({ type: 'loadBin', ...parseLoadBinSpec(val()) }); break;

        // ---- exécution ---------------------------------------------------
        case '--wait': {
            const seconds = decNum(val(), 'durée de --wait');
            actions.push({ type: 'run', label: 'wait', maxSeconds: seconds, bps: [], ...takeMods() });
            break;
        }
        case '--run': {
            flag();
            actions.push({ type: 'run', label: 'run', useTimeout: true, includeSaved: true, bps: pendingBps.slice(), bpCount: takeBpCount(), ...takeMods() });
            pendingBps = [];
            break;
        }
        case '--cont':
        case '--resume': {
            flag();
            actions.push({ type: 'run', label: 'cont', useTimeout: true, includeSaved: true, skipOne: true, bps: pendingBps.slice(), bpCount: takeBpCount(), ...takeMods() });
            pendingBps = [];
            break;
        }
        case '--until-pc': {
            const addr = addrNum(val(), 'adresse');
            pendingBps.push({ kind: 'pc', value: addr, label: `pc=${fmtAddr(addr)}` });
            actions.push({ type: 'run', label: 'run', useTimeout: true, includeSaved: true, bps: pendingBps.slice(), bpCount: takeBpCount(), ...takeMods() });
            pendingBps = [];
            break;
        }
        case '--until-vbl': {
            flag();
            pendingBps.push({ kind: 'vbl', label: 'vbl' });
            actions.push({ type: 'run', label: 'run', useTimeout: true, includeSaved: true, bps: pendingBps.slice(), bpCount: takeBpCount(), ...takeMods() });
            pendingBps = [];
            break;
        }
        case '--frames': {
            const n = Math.max(1, Math.round(decNum(val(), 'nombre de trames')));
            actions.push({ type: 'run', label: 'frames', frames: n, bps: [], ...takeMods() });
            break;
        }
        // Option interne : le bloc de touches d'un scénario par trames.
        case '--scenario-steps': {
            flag();
            const block = scenarioBlocks.shift();
            if (!block) fail('--scenario-steps : option interne réservée à --scenario');
            actions.push({ type: 'scenarioSteps', steps: block.keys, after: block.after });
            break;
        }
        case '--ticks':
        case '--tstates': {
            const n = Math.max(1, Math.round(decNum(val(), 'nombre de T-states')));
            actions.push({ type: 'run', label: 'ticks', ticks: n, bps: [], ...takeMods() });
            break;
        }
        case '--jmp': actions.push({ type: 'jmp', addr: addrNum(val(), 'adresse') }); break;
        case '--timeout': runTimeout = decNum(val(), 'durée de --timeout'); break; // globale, dernier gagne
        case '--step': {
            const n = inline !== null ? decNum(inline, 'nombre de pas') : (args[i + 1] && /^\d+$/.test(args[i + 1]) ? decNum(args[++i]) : 1);
            actions.push({ type: 'step', count: Math.max(1, Math.round(n)) });
            break;
        }

        // ---- points d'arrêt ----------------------------------------------
        case '--bp-pc': {
            const addr = addrNum(val(), 'adresse');
            pendingBps.push({ kind: 'pc', value: addr, label: `pc=${fmtAddr(addr)}` });
            break;
        }
        case '--bp-reg': pendingBps.push(parseRegBpSpec(val())); break;
        case '--bp-op': {
            const code = hexNum(val(), 'opcode');
            pendingBps.push({ kind: 'op', value: code & 0xFF, label: `opcode ${hex(code & 0xFF, 2)}` });
            break;
        }
        case '--bp-mem': pendingBps.push(parseBpMemSpec(val())); break;
        case '--bp-w': pendingBps.push(parseWatchSpec(val(), 'write', '--bp-w')); break;
        case '--bp-r': pendingBps.push(parseWatchSpec(val(), 'read', '--bp-r')); break;
        case '--bp-out': pendingBps.push(parsePortBpSpec(val(), 'out')); break;
        case '--bp-in': pendingBps.push(parsePortBpSpec(val(), 'in')); break;
        case '--bp-vbl': flag(); pendingBps.push({ kind: 'vbl', label: 'vbl' }); break;
        case '--bp-count': {
            pendingBpCount = Math.max(1, Math.round(decNum(val(), 'compteur de passages')));
            break;
        }
        case '--bp-add': {
            const bp = parseBpSpec(val());
            actions.push({ type: 'bpAdd', bp });
            break;
        }
        case '--bp-list': flag(); actions.push({ type: 'bpList' }); break;
        case '--bp-del': {
            const parts = val().split(',').map((x) => x.trim()).filter(Boolean);
            if (parts.length === 0) fail('--bp-del attend un index');
            const idxs = parts.map((x) => {
                const n = Number(x);
                if (!Number.isInteger(n) || n < 0) fail(`--bp-del : index invalide « ${x} »`);
                return n;
            });
            actions.push({ type: 'bpDel', idxs });
            break;
        }
        case '--bp-clear': flag(); actions.push({ type: 'bpClear' }); break;
        case '--history': {
            const n = Math.max(1, Math.round(decNum(val(), 'taille de --history')));
            pendingMods.historyN = n;
            break;
        }
        case '--trace': {
            const s = val();
            const m = /^([^-]+)-([^:]+)(?::(\d+))?$/.exec(s);
            if (!m) fail(`--trace attend DÉBUT-FIN[:MAX] (reçu « ${s} »)`);
            pendingMods.trace = {
                lo: addrNum(m[1], 'début de plage'),
                hi: addrNum(m[2], 'fin de plage'),
                max: m[3] ? Math.max(1, Number(m[3])) : (pendingMods.traceLimit || 200),
            };
            if (pendingMods.trace.hi < pendingMods.trace.lo) fail(`--trace : plage inversée ${s}`);
            break;
        }
        case '--trace-io': {
            let port = null;
            let max = pendingMods.traceLimit || 200;
            if (inline !== null) {
                const m = /^([0-9a-fx$&]*)(?::(\d+))?$/i.exec(inline.trim());
                if (!m || (!m[1] && !m[2])) fail(`--trace-io attend [PORT][:MAX] (reçu « ${inline} »)`);
                if (m[1]) port = addrNum(m[1], 'port') & 0xFFFF;
                if (m[2]) max = Math.max(1, Number(m[2]));
            }
            pendingMods.traceIo = { port, max };
            break;
        }
        case '--trace-limit': {
            const n = Math.max(1, Math.round(decNum(val(), 'limite de trace')));
            pendingMods.traceLimit = n;
            if (pendingMods.trace) pendingMods.trace.max = n;
            if (pendingMods.traceIo) pendingMods.traceIo.max = n;
            break;
        }

        // ---- clavier -----------------------------------------------------
        case '--type': actions.push({ type: 'type', text: unescapeText(val()) }); break;
        case '--enter': flag(); actions.push({ type: 'key', name: 'Enter', holdMs: 100 }); break;
        case '--key': {
            const s = val();
            const c = s.lastIndexOf(':');
            let name = s, holdMs = 100;
            if (c > 0 && /^\d+(?:\.\d+)?$/.test(s.slice(c + 1))) {
                name = s.slice(0, c);
                holdMs = decNum(s.slice(c + 1), 'durée de --key');
            }
            actions.push({ type: 'key', name, holdMs });
            break;
        }
        case '--keydown': actions.push({ type: 'keydown', name: val() }); break;
        case '--keyup':   actions.push({ type: 'keyup', name: val() }); break;
        case '--replay': actions.push({ type: 'replayLoad', file: val(), autoplay: true }); break;
        case '--replay-load': actions.push({ type: 'replayLoad', file: val(), autoplay: false }); break;
        case '--replay-play': flag(); actions.push({ type: 'replayPlay' }); break;
        case '--replay-stop': flag(); actions.push({ type: 'replayStop' }); break;
        case '--replay-record': flag(); actions.push({ type: 'replayRecord' }); break;
        case '--replay-save': actions.push({ type: 'replaySave', file: val() }); break;
        case '--scenario-save': actions.push({ type: 'scenarioSave', file: val() }); break;
        case '--replay-info': flag(); actions.push({ type: 'replayInfo' }); break;

        // ---- registres et mémoire ------------------------------------------
        case '--regs': flag(); actions.push({ type: 'regs' }); break;
        case '--reg':
        case '--set-reg': {
            const s = val();
            const eq = s.indexOf('=');
            if (eq < 0) fail(`${arg} attend REG=VALEUR (reçu « ${s} »)`);
            const reg = normalizeReg(s.slice(0, eq));
            if (!isKnownReg(reg)) fail(`${arg} : registre inconnu « ${reg} »`);
            const value = hexNum(s.slice(eq + 1), 'valeur');
            actions.push({ type: 'setReg', reg, value });
            break;
        }
        case '--peek':
        case '--mem': {
            const s = val().trim();
            const range = /^([^:]+)-([^:]+)$/.exec(s);
            if (range && resolveSymbol(s) === undefined) {
                const lo = addrNum(range[1], 'adresse');
                const hi = addrNum(range[2], 'adresse');
                if (hi < lo) fail(`${arg} : plage inversée ${s}`);
                actions.push({ type: 'peek', addr: lo, count: hi - lo + 1 });
            } else {
                const m = /^([^:]+)(?::(\d+))?$/.exec(s);
                if (!m) fail(`${arg} attend ADRESSE[:N] ou DÉBUT-FIN (reçu « ${s} »)`);
                const addr = addrNum(m[1], 'adresse');
                const count = m[2] ? Math.max(1, decNum(m[2], 'nombre')) : 1;
                actions.push({ type: 'peek', addr, count });
            }
            break;
        }
        case '--poke': {
            const p = parsePokeSpec(val(), '--poke');
            actions.push({ type: 'poke', ...p });
            break;
        }
        case '--peek-phys': {
            const sp = val().trim();
            const range = /^([^:]+)-([^:]+)$/.exec(sp);
            if (range) {
                const lo = hexNum(range[1], 'adresse physique');
                const hi = hexNum(range[2], 'adresse physique');
                if (hi < lo) fail(`--peek-phys : plage inversée ${sp}`);
                actions.push({ type: 'physPeek', addr: lo, count: hi - lo + 1 });
            } else {
                const m = /^([^:]+)(?::(\d+))?$/.exec(sp);
                if (!m) fail(`--peek-phys attend ADRESSE[:N] ou DÉBUT-FIN (reçu « ${sp} »)`);
                const addr = hexNum(m[1], 'adresse physique');
                const count = m[2] ? Math.max(1, decNum(m[2], 'nombre')) : 1;
                actions.push({ type: 'physPeek', addr, count });
            }
            break;
        }
        case '--poke-phys': {
            const p = parsePokeSpec(val(), '--poke-phys');
            actions.push({ type: 'physPoke', ...p });
            break;
        }
        case '--asic-ram': {
            let spec = null;
            if (inline !== null) spec = inline;
            else if (args[i + 1] && !args[i + 1].startsWith('--')) spec = args[++i];
            if (spec === null) {
                actions.push({ type: 'asicPeek', addr: 0, count: 0x1000 });
            } else {
                const range = /^([0-9a-fx$]+)-([0-9a-fx$]+)$/i.exec(spec.trim());
                if (range) {
                    const lo = hexNum(range[1], 'adresse');
                    const hi = hexNum(range[2], 'adresse');
                    if (hi < lo) fail(`--asic-ram : plage inversée ${spec}`);
                    actions.push({ type: 'asicPeek', addr: lo, count: hi - lo + 1 });
                } else {
                    const m = /^([^:]+)(?::(\d+))?$/.exec(spec.trim());
                    if (!m) fail(`--asic-ram attend ADRESSE[:N] (reçu « ${spec} »)`);
                    const addr = hexNum(m[1], 'adresse');
                    const count = m[2] ? Math.max(1, decNum(m[2], 'nombre')) : 1;
                    actions.push({ type: 'asicPeek', addr, count });
                }
            }
            break;
        }
        case '--asic-poke': {
            const p = parsePokeSpec(val(), '--asic-poke');
            actions.push({ type: 'asicPoke', ...p });
            break;
        }
        case '--sprite-list':
        case '--sprites-list': flag(); actions.push({ type: 'spriteList' }); break;
        case '--sprite-set': {
            const s = val();
            const parts = s.split(',').map((x) => x.trim()).filter(Boolean);
            if (parts.length < 2) fail('--sprite-set attend N,x=V,y=V,magx=V,magy=V');
            const index = Number(parts[0].replace(/^#/, ''));
            if (!Number.isInteger(index) || index < 0 || index > 15) fail('--sprite-set : index de sprite 0 à 15 attendu');
            const fields = {};
            for (const p of parts.slice(1)) {
                const eq = p.indexOf('=');
                if (eq < 0) fail(`--sprite-set : champ invalide « ${p} »`);
                const k = p.slice(0, eq).trim().toLowerCase();
                const v = hexNum(p.slice(eq + 1), 'valeur');
                if (!['x', 'y', 'magx', 'magy'].includes(k)) fail(`--sprite-set : champ inconnu « ${k} » (x, y, magx, magy)`);
                fields[k] = v;
            }
            actions.push({ type: 'spriteSet', index, fields });
            break;
        }

        // ---- sorties -----------------------------------------------------
        case '--dump': flag(); actions.push({ type: 'dump' }); break;
        case '--disasm': {
            let spec = inline;
            if (spec === null && args[i + 1] && !args[i + 1].startsWith('--')) spec = args[++i];
            if (spec === null) {
                actions.push({ type: 'disasm', addr: null, count: 8 });
            } else {
                const m = /^([^:]+)(?::(\d+))?$/.exec(spec.trim());
                if (!m) fail(`--disasm attend ADRESSE[:N] (reçu « ${spec} »)`);
                actions.push({ type: 'disasm', addr: addrNum(m[1], 'adresse'), count: m[2] ? Math.max(1, Number(m[2])) : 8 });
            }
            break;
        }
        case '--screenshot': {
            const s = val();
            const m = /^(.*):(\d+),(\d+),(\d+),(\d+)$/.exec(s);
            if (m) {
                actions.push({ type: 'screenshot', file: m[1], crop: { x: +m[2], y: +m[3], w: +m[4], h: +m[5] } });
            } else {
                actions.push({ type: 'screenshot', file: s, crop: null });
            }
            break;
        }
        case '--sprites': actions.push({ type: 'sprites', prefix: val() }); break;
        case '--audio': {
            const s = val();
            const { file, num } = splitFileNumber(s);
            actions.push({ type: 'audio', file, seconds: num === null ? 5 : num });
            break;
        }
        case '--ym':
        case '--ay': {
            const s = val();
            const { file, num } = splitFileNumber(s);
            actions.push({ type: 'ym', file, seconds: num === null ? 5 : num });
            break;
        }
        case '--save-bin': actions.push({ type: 'saveBin', ...parseSaveBinSpec(val()) }); break;
        case '--screen-hash': flag(); actions.push({ type: 'screenHash' }); break;
        case '--save': actions.push({ type: 'save', file: val() }); break;
        case '--load': actions.push({ type: 'load', file: val() }); break;
        case '--restart': flag(); actions.push({ type: 'restart' }); break;

        default: {
            const m = /^output[_-]screen:(on|off|1|0|true|false)$/i.exec(arg);
            if (m) {
                const on = /^(on|1|true)$/i.test(m[1]);
                actions.push({ type: on ? 'screenOn' : 'screenOff' });
                break;
            }
            fail(`option inconnue : ${arg} (voir --help)`);
        }
    }
}

if (fileOpts.forceNew && !fileOpts.path) fail('--new nécessite --cpc FICHIER');
if (fileOpts.noSave && !fileOpts.path) fail('--no-save nécessite --cpc FICHIER');

if (pendingBps.length > 0) {
    console.error('[cpc-pilote] attention : des points d\'arrêt ne sont suivis d\'aucun --run / --until-pc et seront ignorés.');
}

let interfaceHandle = null;
if (interfaceOpts.mode) {
    try {
        interfaceHandle = await startInterfaceServer(interfaceOpts);
    } catch (e) {
        fail(`--interface : ${e.message}`);
    }
}

// ---------------------------------------------------------------------------
//  Stubs navigateur minimaux (le moteur est prévu pour un navigateur)
// ---------------------------------------------------------------------------

globalThis.window = globalThis;
globalThis.alert = (m) => console.warn('[alert]', m);
globalThis.addEventListener = () => {};
globalThis.requestAnimationFrame = () => 0;
globalThis.cancelAnimationFrame = () => {};
globalThis.location = { reload() {} };
Object.defineProperty(globalThis, 'navigator', { value: { language: 'en-US' }, configurable: true });
globalThis.UI_Manager = new Proxy({}, { get: () => () => {} });

const stubEl = () => ({
    style: {},
    classList: { add() {}, remove() {}, contains() { return false; } },
    addEventListener() {}, appendChild() {}, insertAdjacentHTML() {},
    querySelector() { return null; },
});

globalThis.document = {
    readyState: 'complete',
    body: { classList: { contains() { return false; } }, appendChild() {}, removeChild() {} },
    documentElement: { lang: 'fr' },
    head: { appendChild() {} },
    activeElement: null,
    hasFocus: () => true,
    cookie: '',
    addEventListener() {}, removeEventListener() {},
    querySelector() { return null; }, querySelectorAll() { return []; },
    getElementById() { return null; },
    createElement: stubEl,
};

// ---------------------------------------------------------------------------
//  Chargement du moteur (mêmes fichiers que la Console CPC, sans interface)
// ---------------------------------------------------------------------------

const ENGINE_FILES = [
    'tools/Tools_Formatters.js', 'tools/ZipTools.js', 'tools/Z80Disassembler.js',
    'core/cpu/Z80.js', 'core/memory/Memory.js', 'core/memory/RomLoader.js',
    'core/system/PPI_8255.js', 'core/audio/AY38910.js',
    'core/video/MC6845.js', 'core/video/ASIC.js', 'core/video/GateArray.js', 'core/video/Display.js',
    'core/peripherals/cpc-keyboard-map.js', 'core/peripherals/Keyboard.js',
    'core/peripherals/Lightgun.js', 'core/peripherals/Printer.js',
    'core/peripherals/DSK_Parser.js', 'core/peripherals/FDC_Controller.js',
    'core/peripherals/Tape.js', 'core/peripherals/Snapshot.js', 'core/peripherals/Cartouche.js',
    'core/bus/IO_Bus.js', 'adapters/webaudio/WebAudioHost.js', 'core/bus/CPC_Bus.js',
    'core/system/Config.js', 'core/system/Emulator_Core.js',
];

// Sur le site, le moteur est dans js/ ; dans le dépôt GitHub, dans SRC/.
const ENGINE_DIR = ['js', 'SRC'].map((d) => path.join(ROOT, d))
    .find((d) => fs.existsSync(d)) || path.join(ROOT, 'js');

for (const f of ENGINE_FILES) {
    const full = path.join(ENGINE_DIR, f);
    if (!fs.existsSync(full)) fail(`fichier moteur introuvable : ${full}`);
    vm.runInThisContext(fs.readFileSync(full, 'utf8'), { filename: f });
}

// Initialisation headless (équivalent de AppMain.init, sans DOM).
const imageData = { data: new Uint8ClampedArray(783 * 272 * 4), width: 783, height: 272 };
Video_Hardware.init({
    getContext: () => ({ createImageData: () => imageData, fillStyle: '', putImageData() {}, fillRect() {} }),
});
PriManager.init();
ASIC_Manager.init();
Palette_Colors.init();
Floppy_Drive_A.ledElement = stubEl();
Floppy_Drive_B.ledElement = stubEl();

Config_Manager.monitorPalette = Video_Hardware.paletteColor;
Config_Manager.brandId = 7;
Config_Manager.language = machineOpts.rom;
Config_Manager.soundEnabled = false;
Config_Manager.limitSpeed = false;
Config_Manager.turboSpeed = 100;
Config_Manager.volume = 0.75;
Config_Manager.ramSizeKB = 0;
Config_Manager.ramExpansion = false;
Config_Manager.joystickEnabled = machineOpts.joystick;
Memory_Manager.ramSizeKB = 0;
Memory_Manager.ramExpansion = false;
ROM_Manager.ramExpansion = false;

// ---------------------------------------------------------------------------
//  Accès mémoire et registres
// ---------------------------------------------------------------------------

const read8 = (a) => ROM_Manager.readMemory(a & 0xFFFF);
const TICKS_PER_SECOND = 1_000_000; // un tick = 1 µs émulée (voir la boucle d'émulation)

const log = (...a) => { if (!machineOpts.quiet && !jsonMode) console.log(...a); };
const out = (...a) => console.log(...a);

function applyMachineType(mt) {
    globalThis.Machine_Type = mt;
    ROM_Manager.machineType = mt;
    Memory_Manager.machineType = mt;
    Video_Hardware.machineType = mt;
    Palette_Colors.machineType = mt;
    CRTC_Manager.machineType = mt;
    ASIC_Manager.machineType = mt;
    ASIC_DMA_Controller.machineType = mt;
    PPI_8255.machineType = mt;
    IO_Manager.machineType = mt;
}

const layoutForRom = { english: 'US', french: 'FR', spanish: 'ES' };

function insertDisk(file, drive) {
    if (!file) return;
    const full = path.resolve(process.cwd(), file);
    if (!fs.existsSync(full)) fail(`disquette introuvable : ${full}`);
    drive.diskImage = DSK_Parser.parseFile(new Uint8Array(fs.readFileSync(full)));
    drive.fileName = path.basename(full);
    drive.MediaIn = true;
    drive.ready = true;
    if (drive.trackId !== undefined) drive.trackId = 0;
    if (drive.currentSectorIdx !== undefined) drive.currentSectorIdx = 0;
}

/** Configuration machine effective pour une nouvelle machine. */
function currentConfig() {
    const plus = machineOpts.machine === 'plus' || !!machineOpts.cpr;
    return {
        rom: machineOpts.rom,
        layout: machineOpts.layout || layoutForRom[machineOpts.rom],
        machine: plus ? 'plus' : '6128',
        crtc: machineOpts.crtc || (plus ? 'type3' : 'type1'),
        cpr: machineOpts.cpr ? path.resolve(process.cwd(), machineOpts.cpr) : null,
        joystick: machineOpts.joystick,
        ramKB: machineOpts.ramKB,
        dskA: actions.find((a) => a.type === 'dsk' && a.drive === 'A')?.file ?? null,
        dskB: actions.find((a) => a.type === 'dsk' && a.drive === 'B')?.file ?? null,
    };
}

/** Complète une configuration lue dans un fichier d'état. */
function normalizeConfig(m) {
    const src = m && typeof m === 'object' ? m : {};
    const rom = ['english', 'french', 'spanish'].includes(src.rom) ? src.rom : 'english';
    const machine = src.machine === 'plus' ? 'plus' : '6128';
    return {
        rom,
        layout: ['US', 'FR', 'ES'].includes(src.layout) ? src.layout : layoutForRom[rom],
        machine,
        crtc: CRTC_KEYS.includes(src.crtc) ? src.crtc : (machine === 'plus' ? 'type3' : 'type1'),
        cpr: src.cpr ? String(src.cpr) : null,
        joystick: src.joystick !== false,
        ramKB: normalizeRamKB(src.ramKB),
    };
}

let activeCrtcType = 'type1';

function boot(config, opts = {}) {
    const plus = config.machine === 'plus' || !!config.cpr;
    applyMachineType(plus ? 4 : 2);
    const crtcKey = CRTC_KEYS.includes(config.crtc) ? config.crtc : (plus ? 'type3' : 'type1');
    const crtcImpl = { type0: CRTC_Type0, type1: CRTC_Type1, type2: CRTC_Type2, type3: CRTC_Type3 }[crtcKey];
    activeCrtcType = crtcKey;

    const romDir = path.join(ROOT, 'ROM', config.rom);
    const rom = (p) => new Uint8Array(fs.readFileSync(p));
    const amsdos = path.join(ROOT, 'ROM', 'AMSDOS_0.5.ROM');

    ROM_Manager.lowerRom.clear?.();
    ROM_Manager.upperRoms.fill(null);

    for (const d of [Floppy_Drive_A, Floppy_Drive_B]) {
        d.diskImage = null;
        d.MediaIn = false;
        d.ready = false;
        d.trackId = 0;
        d.currentSectorIdx = 0;
        d.fileName = 'disk.dsk';
        d.isDirty = false;
    }

    if (plus) {
        const lower = path.join(ROOT, 'ROM', '6128P.ROM');
        const ams = path.join(ROOT, 'ROM', 'AMSDOS_0.7.ROM');
        for (const p of [lower, path.join(romDir, 'BASIC1-1.ROM'), ams]) {
            if (!fs.existsSync(p)) fail(`ROM introuvable : ${p}`);
        }
        ROM_Manager.loadLowerRom(rom(lower));
        ROM_Manager.loadUpperRom(0, rom(path.join(romDir, 'BASIC1-1.ROM')));
        ROM_Manager.loadUpperRom(7, rom(ams));
        const cart = config.cpr
            ? config.cpr
            : path.join(romDir, 'CPC_PLUS.CPR');
        Emulator_Core.reset();
        if (fs.existsSync(cart)) {
            CPR_Parser.parseFile(rom(cart));
        } else if (opts.tolerateMissingCart) {
            log(`[cpc] cartouche introuvable : ${cart} (ROMs reprises de l'état)`);
        } else {
            fail(`cartouche introuvable : ${cart}`);
        }
        ROM_Manager.selectAsicRom(0);
        ROM_Manager.selectRom(0);
    } else {
        const lower = path.join(romDir, '6128.ROM');
        const basic = path.join(romDir, 'BASIC1-1.ROM');
        for (const p of [lower, basic, amsdos]) {
            if (!fs.existsSync(p)) fail(`ROM introuvable : ${p}`);
        }
        ROM_Manager.loadLowerRom(rom(lower));
        ROM_Manager.loadUpperRom(0, rom(basic));
        ROM_Manager.loadUpperRom(7, rom(amsdos));
        Emulator_Core.reset();
        ROM_Manager.loadROMs();
    }
    CRTC_Manager.P(crtcImpl);

    // Taille mémoire : 6128 = 128 Ko de base ; au-delà, carte d'extension.
    // Paliers natifs du moteur : 64 Ko (linéaire), 128 Ko (sans extension),
    // 512 Ko (Dk'tronics, banques 64 Ko) et 4 Mo (banque étendue A10-A8).
    const ramKB = config.ramKB || 128;
    const engineRamKB = ramKB === 64 ? 64
        : ramKB >= 4096 ? 4096
        : ramKB > 128 ? 512 : 0;
    Memory_Manager.ramSizeKB = engineRamKB;
    Memory_Manager.ramExpansion = ramKB > 128;
    ROM_Manager.ramExpansion = ramKB > 128;
    Config_Manager.ramSizeKB = engineRamKB;
    Config_Manager.ramExpansion = ramKB > 128;

    Config_Manager.language = config.rom;
    Config_Manager.monitorPalette = Video_Hardware.paletteColor;
    Config_Manager.joystickEnabled = config.joystick !== false;
    CPC_INPUT.keyboard.setLayout(config.layout || layoutForRom[config.rom]);
    CPC_INPUT.keyboard.cancelAutotype();

    Floppy_Drive_A.ready = true;
    Floppy_Drive_B.ready = false;
    insertDisk(config.dskA, Floppy_Drive_A);
    insertDisk(config.dskB, Floppy_Drive_B);
    if (config.dskB) Floppy_Drive_B.ready = true;

    log(`[machine] CPC ${plus ? '+' : '6128'} · ${ramKB} Ko · ROM ${config.rom} · clavier ${CPC_INPUT.keyboard.layout} · CRTC ${CRTC_LABELS[crtcKey]}`
        + (config.dskA ? ` · A: ${path.basename(config.dskA)}` : '')
        + (config.dskB ? ` · B: ${path.basename(config.dskB)}` : ''));
}

// ---------------------------------------------------------------------------
//  Exécution
// ---------------------------------------------------------------------------

function runTicks(ticks) {
    const end = Emulator_Core.tStates + ticks;
    while (Emulator_Core.tStates < end) {
        replayTick();
        CPU_Z80.exec();
    }
}

function readReg(name) {
    const z = CPU_Z80;
    switch (name) {
        case 'A': return z.r8[7];
        case 'F': return z.r8[6];
        case 'B': return z.r8[1];
        case 'C': return z.r8[0];
        case 'D': return z.r8[3];
        case 'E': return z.r8[2];
        case 'H': return z.r8[5];
        case 'L': return z.r8[4];
        case 'AF': return z.r16[3];
        case 'BC': return z.r16[0];
        case 'DE': return z.r16[1];
        case 'HL': return z.r16[2];
        case "AF'": return z.alt16[3];
        case "BC'": return z.alt16[0];
        case "DE'": return z.alt16[1];
        case "HL'": return z.alt16[2];
        case 'IX': return z.idxRegs[0];
        case 'IY': return z.idxRegs[1];
        case 'SP': return z.regSP;
        case 'PC': return z.regPC;
        case 'WZ': return z.regWZ;
        case 'I': return z.regI;
        case 'R': return z.regR;
        case 'IM': return z.regIM;
        case 'IFF1': return z.iff1;
        case 'IFF2': return z.iff2;
        case "A'": return z.alt8[7];
        case "F'": return z.alt8[6];
        case "B'": return z.alt8[1];
        case "C'": return z.alt8[0];
        case "D'": return z.alt8[3];
        case "E'": return z.alt8[2];
        case "H'": return z.alt8[5];
        case "L'": return z.alt8[4];
        default: return undefined;
    }
}

function writeReg(name, value) {
    const z = CPU_Z80;
    const v8 = value & 0xFF;
    const v16 = value & 0xFFFF;
    const R8 = { A: 7, F: 6, B: 1, C: 0, D: 3, E: 2, H: 5, L: 4 };
    const R8ALT = { "A'": 7, "F'": 6, "B'": 1, "C'": 0, "D'": 3, "E'": 2, "H'": 5, "L'": 4 };
    const R16 = { AF: 3, BC: 0, DE: 1, HL: 2 };
    const R16ALT = { "AF'": 3, "BC'": 0, "DE'": 1, "HL'": 2 };
    if (name in R8) { z.r8[R8[name]] = v8; return; }
    if (name in R8ALT) { z.alt8[R8ALT[name]] = v8; return; }
    if (name in R16) { z.r16[R16[name]] = v16; return; }
    if (name in R16ALT) { z.alt16[R16ALT[name]] = v16; return; }
    switch (name) {
        case 'IX': z.idxRegs[0] = v16; return;
        case 'IY': z.idxRegs[1] = v16; return;
        case 'SP': z.regSP = v16; return;
        case 'PC': z.regPC = v16; return;
        case 'WZ': z.regWZ = v16; return;
        case 'I': z.regI = v8; return;
        case 'R': z.regR = v8; return;
        case 'IM': z.regIM = value & 7; return;
        case 'IFF1': z.iff1 = value & 1; return;
        case 'IFF2': z.iff2 = value & 1; return;
    }
    fail(`registre inconnu : ${name}`);
}

function compareCondition(v, op, target) {
    switch (op || '=') {
        case '=': return v === target;
        case '!=': return v !== target;
        case '<': return v < target;
        case '<=': return v <= target;
        case '>': return v > target;
        case '>=': return v >= target;
        case '&': return (v & target) !== 0;
        default: return v === target;
    }
}

function bpMatch(bp, pc) {
    switch (bp.kind) {
        case 'pc': return pc === bp.value;
        case 'op': return read8(pc) === bp.value;
        case 'reg': {
            const v = readReg(bp.reg);
            if (v === undefined) fail(`registre inconnu : ${bp.reg}`);
            return compareCondition(v, bp.op, bp.value);
        }
        case 'mem': {
            for (let a = bp.lo; a <= bp.hi; a++) if (read8(a) === bp.value) return true;
            return false;
        }
    }
    return false;
}

function watchMatches(bp, val, old) {
    if (bp.change && old !== undefined && old !== null && val === old) return false;
    if (bp.mask !== null && bp.mask !== undefined) {
        if (bp.value !== null && bp.value !== undefined) return (val & bp.mask) === (bp.value & bp.mask);
        return (val & bp.mask) !== 0;
    }
    return bp.value === null || bp.value === undefined || bp.value === val;
}

function disasmData(addr, count) {
    return Z80Disassembler.desassembler((a) => read8(a), addr, count).map((l) => ({
        address: l.adresse,
        addressHex: hex(l.adresse),
        symbol: symbolFor(l.adresse) || null,
        bytes: l.octets.trim(),
        text: l.texte,
    }));
}

function historyData(asked) {
    const remplis = CPU_Z80.historiqueRemplis;
    const start = Math.max(0, remplis - asked);
    const entries = [];
    for (let i = start; i < remplis; i++) {
        const addr = CPU_Z80.adresseExecutee(i);
        const ins = Z80Disassembler.decoderUne((a) => read8(a), addr);
        entries.push({
            address: addr,
            addressHex: hex(addr),
            symbol: symbolFor(addr) || null,
            bytes: Array.from(ins.octets),
            bytesHex: ins.octets.map((b) => hex(b, 2)).join(' '),
            text: ins.texte,
        });
    }
    return entries;
}

function nextPowerOfTwo(n) {
    let p = 2;
    while (p < n) p *= 2;
    return p;
}

function printHistory(asked) {
    const entries = historyData(asked);
    out(`[historique] ${entries.length} dernière(s) instruction(s) exécutée(s) :`);
    for (const e of entries) {
        out(`  ${fmtAddr(e.address)} : ${e.bytesHex.padEnd(11)} ${e.text}`);
    }
}

async function executeRun(action) {
    const bps = [...(action.bps || []), ...(action.includeSaved ? savedBps : [])]
        .map((bp) => ({ ...bp, remaining: Math.max(1, Math.round(bp.count || action.bpCount || 1)) }));
    const trace = action.trace;
    const traceIo = action.traceIo;
    const historyN = action.historyN || 0;
    const useTrace = !!trace;
    const useHistory = historyN > 0;
    if (useHistory) CPU_Z80.activerHistorique(nextPowerOfTwo(historyN));

    const memWatchBps = bps.filter((bp) => bp.kind === 'read' || bp.kind === 'write');
    const ioBps = bps.filter((bp) => bp.kind === 'in' || bp.kind === 'out');
    const needIoHook = ioBps.length > 0 || !!traceIo;
    const needTraceHook = useTrace || memWatchBps.length > 0 || needIoHook;

    let tracePc = CPU_Z80.regPC;
    let pendingEvent = null;
    let traceCount = 0;
    let traceEntries = [];
    let traceIoCount = 0;
    let traceIoEntries = [];

    if (needTraceHook) {
        CPU_Z80.brancherTrace({
            m1(pc) { tracePc = pc; },
            oldValue(addr) {
                const page = (addr >>> 14) & 3;
                if (page === 1 && ROM_Manager.asicRamEnabled) return ASIC_Manager.read(addr & 0x3FFF) & 0xFF;
                return Memory_Manager.ramData[(Memory_Manager.Bank[page] | (addr & 0x3FFF))] & 0xFF;
            },
            read(addr, val) {
                if (useTrace && addr >= trace.lo && addr <= trace.hi) {
                    traceCount++;
                    if (traceEntries.length < trace.max) traceEntries.push({ pc: tracePc, kind: 'L', addr, value: val });
                }
                for (const bp of memWatchBps) {
                    if (bp.kind !== 'read' || addr < bp.lo || addr > bp.hi) continue;
                    if (!watchMatches(bp, val, undefined)) continue;
                    if (!pendingEvent) pendingEvent = { bp, kind: 'read', addr, value: val, pc: tracePc };
                    break;
                }
            },
            write(addr, val, old) {
                if (useTrace && addr >= trace.lo && addr <= trace.hi) {
                    traceCount++;
                    if (traceEntries.length < trace.max) traceEntries.push({ pc: tracePc, kind: 'W', addr, value: val });
                }
                for (const bp of memWatchBps) {
                    if (bp.kind !== 'write' || addr < bp.lo || addr > bp.hi) continue;
                    if (!watchMatches(bp, val, old)) continue;
                    if (!pendingEvent) pendingEvent = { bp, kind: 'write', addr, value: val, old: old === undefined ? null : old, pc: tracePc };
                    break;
                }
            },
        });
    }

    const origReadIO = CPU_Z80._readIO;
    const origTriggerIO = IO_Manager.triggerIO;
    if (needIoHook) {
        const handleIo = (kind, port, value, pc) => {
            if (traceIo && (traceIo.port === null || port === traceIo.port)) {
                traceIoCount++;
                if (traceIoEntries.length < traceIo.max) traceIoEntries.push({ pc, dir: kind === 'out' ? 'OUT' : 'IN', port, value });
            }
            for (const bp of ioBps) {
                if (bp.kind !== kind || port !== bp.port) continue;
                if (bp.value !== null && bp.value !== value) continue;
                if (!pendingEvent) pendingEvent = { bp, kind, port, value, pc, addr: port };
                break;
            }
        };
        CPU_Z80._readIO = (addr) => {
            const v = origReadIO(addr);
            handleIo('in', addr & 0xFFFF, v & 0xFF, tracePc);
            return v;
        };
        IO_Manager.triggerIO = function (addr, data, skipCrtc) {
            handleIo('out', addr & 0xFFFF, data & 0xFF, tracePc);
            return origTriggerIO.call(IO_Manager, addr, data, skipCrtc);
        };
    }

    const cleanupHooks = () => {
        if (needTraceHook) CPU_Z80.detacherTrace();
        if (needIoHook) {
            CPU_Z80._readIO = origReadIO;
            IO_Manager.triggerIO = origTriggerIO;
        }
    };

    const isTicks = action.ticks !== undefined;
    const isFrames = action.frames !== undefined;
    const maxSeconds = action.useTimeout ? runTimeout : action.maxSeconds;
    const startTStates = Emulator_Core.tStates;
    let instructionCount = 0;
    const limit = isTicks
        ? startTStates + Math.round(action.ticks)
        : (isFrames ? startTStates : startTStates + Math.round(maxSeconds * TICKS_PER_SECOND));
    const frameStart = Video_Hardware.frameCounter;
    const targetFrame = isFrames ? frameStart + action.frames : null;
    let lastFrameSeen = frameStart;
    // --cont : exécute l'instruction courante puis repart ; le point d'arrêt
    // situé sur le PC de départ ne doit pas se redéclencher aussitôt.
    const skipPc = action.skipOne ? CPU_Z80.regPC : -1;
    let skipPcPending = skipPc >= 0;
    if (action.skipOne) {
        replayTick();
        CPU_Z80.exec();
        instructionCount++;
    }
    let hit = null;
    let hitEvent = null;
    // Cadence réelle (mode interface) : point de départ et prochaine respiration.
    const paceStart = Date.now();
    let nextPaceT = startTStates + PACING_SLICE_TICKS;
    for (;;) {
        if (pendingEvent) {
            const evBp = pendingEvent.bp;
            if (evBp.remaining > 1) {
                evBp.remaining--;
                pendingEvent = null;
                continue;
            }
            hit = evBp;
            hitEvent = pendingEvent;
            break;
        }
        if (isFrames && Video_Hardware.frameCounter >= targetFrame) break;
        const pc = CPU_Z80.regPC;
        const skipHere = skipPcPending && pc === skipPc;
        if (skipPcPending && !skipHere) skipPcPending = false;
        if (!skipHere) {
            for (let i = 0; i < bps.length; i++) {
                const bp = bps[i];
                if (bp.kind === 'reg' && readReg(bp.reg) === undefined) {
                    cleanupHooks();
                    fail(`registre inconnu : ${bp.reg}`);
                }
                if (bp.kind === 'read' || bp.kind === 'write' || bp.kind === 'in' || bp.kind === 'out') continue;
                let matched = false;
                if (bp.kind === 'vbl') {
                    if (Video_Hardware.frameCounter !== lastFrameSeen) {
                        lastFrameSeen = Video_Hardware.frameCounter;
                        matched = true;
                    }
                } else {
                    matched = bpMatch(bp, pc);
                }
                if (matched) {
                    if (bp.remaining > 1) { bp.remaining--; continue; }
                    hit = bp;
                    break;
                }
            }
        }
        if (hit) break;
        if (!isFrames && Emulator_Core.tStates >= limit) break;
        replayTick();
        CPU_Z80.exec();
        instructionCount++;
        if (interfacePacing.enabled && Emulator_Core.tStates >= nextPaceT) {
            const emulatedMs = (Emulator_Core.tStates - startTStates) / (TICKS_PER_SECOND / 1000);
            const wait = paceStart + emulatedMs - Date.now();
            if (wait > 0) await sleepMs(wait);
            nextPaceT = Emulator_Core.tStates + PACING_SLICE_TICKS;
            if (screenActive) {
                if (Date.now() - lastScreenPush >= SCREEN_PUSH_MS) await pushScreen({ running: true, message: 'simulation en cours' });
                const c = await screenHttp('GET', `/__video/control?since=${screenStopSeq}&sinceKey=${screenKeySeq}`, null, 400);
                if (c && c.json) {
                    if (Array.isArray(c.json.keys) && c.json.keys.length) applyLiveKeys(c.json.keys);
                    if (Number.isFinite(c.json.keySeq)) screenKeySeq = c.json.keySeq;
                    if (c.json.stopSeq > screenStopSeq) {
                        screenStopSeq = c.json.stopSeq;
                        screenAborted = true;
                        break;
                    }
                }
            }
        }
    }

    cleanupHooks();

    const t = Emulator_Core.tStates;
    const pcNow = CPU_Z80.regPC;
    const deltaTStates = t - startTStates;
    const deltaInstructions = instructionCount;
    const frameCounterNow = Video_Hardware.frameCounter;
    const framesElapsed = frameCounterNow - frameStart;
    const timedOut = !hit && !isTicks && !isFrames;
    const missedBreakpoint = !hit && !isTicks && !isFrames && bps.length > 0;
    if (missedBreakpoint) breakpointMissed = true;

    const describeEvent = (ev) => {
        if (!ev) return '';
        if (ev.kind === 'write') {
            return `W ${fmtAddr(ev.addr)} : ${ev.old === null ? '??' : hex(ev.old, 2)} -> ${hex(ev.value, 2)}`;
        }
        if (ev.kind === 'read') return `R ${fmtAddr(ev.addr)} => ${hex(ev.value, 2)}`;
        if (ev.kind === 'out') return `OUT ${hex(ev.port)} <= ${hex(ev.value, 2)}`;
        if (ev.kind === 'in') return `IN ${hex(ev.port)} => ${hex(ev.value, 2)}`;
        return '';
    };

    let historyEntries = null;
    if (useHistory) historyEntries = historyData(historyN);

    if (action.quiet) {
        // Avance silencieuse : les scénarios par trames affichent leurs propres lignes.
    } else if (jsonMode) {
        const reason = hit ? 'breakpoint' : isTicks ? 'ticks' : isFrames ? 'frames' : (bps.length > 0 ? 'timeout' : (action.label === 'wait' ? 'wait' : 'timeout'));
        const result = {
            type: 'run',
            label: action.label,
            hit: !!hit,
            reason,
            missed: missedBreakpoint,
            timedOut: !hit && !isTicks && !isFrames && action.label !== 'wait',
            pc: pcNow,
            pcHex: hex(pcNow),
            pcSymbol: symbolFor(pcNow) || null,
            tStates: t,
            seconds: Number((t / TICKS_PER_SECOND).toFixed(6)),
            deltaTStates,
            deltaSeconds: Number((deltaTStates / TICKS_PER_SECOND).toFixed(6)),
            deltaInstructions,
            frameCounter: frameCounterNow,
            framesElapsed,
            screen: screenHashInfo(),
            breakpoint: hit ? hit.label : null,
            breakpointKind: hit ? hit.kind : null,
            event: hitEvent ? {
                kind: hitEvent.kind,
                pc: hitEvent.pc,
                pcHex: hex(hitEvent.pc),
                pcSymbol: symbolFor(hitEvent.pc) || null,
                ...(hitEvent.addr !== undefined ? { address: hitEvent.addr, addressHex: hex(hitEvent.addr), addressSymbol: symbolFor(hitEvent.addr) || null } : {}),
                ...(hitEvent.port !== undefined ? { port: hitEvent.port, portHex: hex(hitEvent.port) } : {}),
                ...(hitEvent.old !== undefined ? { oldValue: hitEvent.old } : {}),
                value: hitEvent.value,
                valueHex: hex(hitEvent.value, 2),
            } : null,
        };
        if (useHistory) result.history = historyEntries;
        if (useTrace) {
            result.trace = {
                lo: trace.lo, hi: trace.hi,
                count: traceCount,
                truncated: traceCount > traceEntries.length,
                entries: traceEntries.map((e) => ({
                    pc: e.pc, pcHex: hex(e.pc), pcSymbol: symbolFor(e.pc) || null,
                    kind: e.kind, address: e.addr, addressHex: hex(e.addr),
                    value: e.value, valueHex: hex(e.value, 2),
                })),
            };
        }
        if (traceIo) {
            result.traceIo = {
                port: traceIo.port,
                count: traceIoCount,
                truncated: traceIoCount > traceIoEntries.length,
                entries: traceIoEntries,
            };
        }
        out(JSON.stringify(result));
    } else {
        const stats = ` · ΔT=${deltaTStates} T · ${deltaInstructions} instr.`;
        if (hit) {
            const evText = describeEvent(hitEvent);
            out(`[bp] ${hit.label} atteint : PC=${fmtAddr(pcNow)} T=${t} (${(t / TICKS_PER_SECOND).toFixed(2)} s)${stats}${evText ? ' — ' + evText : ''}`);
        } else if (isTicks) {
            log(`[ticks] ${action.ticks} T-states → PC=${hex(pcNow)} T=${t}${stats}`);
        } else if (isFrames) {
            log(`[frames] ${action.frames} trame(s) → PC=${hex(pcNow)} T=${t}${stats} · frame=${frameCounterNow}`);
        } else if (bps.length > 0) {
            out(`[bp] aucun point d'arrêt atteint après ${maxSeconds} s (PC=${hex(pcNow)} T=${t})${stats}`);
        } else {
            log(`[${action.label}] ${maxSeconds} s → PC=${hex(pcNow)} T=${t}${stats}`);
        }

        if (useHistory) printHistory(historyN);

        if (useTrace) {
            if (traceCount === 0) {
                out(`[trace] aucun accès dans ${hex(trace.lo)}-${hex(trace.hi)}`);
            } else {
                out(`[trace] ${traceCount} accès dans ${hex(trace.lo)}-${hex(trace.hi)}`);
                for (const e of traceEntries) {
                    out(`  ${hex(e.pc)} ${e.kind} ${hex(e.addr)} ${e.kind === 'L' ? '=>' : '<='} ${hex(e.value, 2)}`);
                }
                if (traceCount > traceEntries.length) out(`  … ${traceCount - traceEntries.length} accès non affichés`);
            }
        }
        if (traceIo) {
            const scope = traceIo.port === null ? 'tous les ports' : `port ${hex(traceIo.port)}`;
            if (traceIoCount === 0) {
                out(`[trace-io] aucun accès E/S (${scope})`);
            } else {
                out(`[trace-io] ${traceIoCount} accès E/S (${scope})`);
                for (const e of traceIoEntries) {
                    out(`  ${hex(e.pc)} ${e.dir.padEnd(3)} ${hex(e.port)} ${e.dir === 'OUT' ? '<=' : '=>'} ${hex(e.value, 2)}`);
                }
                if (traceIoCount > traceIoEntries.length) out(`  … ${traceIoCount - traceIoEntries.length} accès non affichés`);
            }
        }
    }

    if (useHistory) CPU_Z80.desactiverHistorique();
    return hit;
}

// ---------------------------------------------------------------------------
//  Clavier
// ---------------------------------------------------------------------------

const KEY_ALIASES = {
    UP: 'ArrowUp', DOWN: 'ArrowDown', LEFT: 'ArrowLeft', RIGHT: 'ArrowRight',
    SPACE: 'Space', ENTER: 'Enter', RETURN: 'Enter', ESC: 'Escape',
    TAB: 'Tab', BACKSPACE: 'Backspace', DEL: 'Delete', COPY: 'Insert',
    FIRE: 'ControlLeft', FIRE1: 'ControlLeft', FIRE2: 'AltLeft',
    SHIFT: 'ShiftLeft', CTRL: 'ControlLeft',
};

const heldKeys = new Map();

function resolveKey(name) {
    if (/^\d+:\d+$/.test(name)) {
        const [line, bit] = name.split(':').map(Number);
        if (line < 0 || line > 9 || bit < 0 || bit > 7) fail(`position matrice invalide : ${name}`);
        return [{ line, bit }];
    }
    const code = KEY_ALIASES[name.toUpperCase()] || name;
    const pos = CPC_INPUT.keyboard.translateCode(code);
    if (!pos) fail(`touche inconnue : « ${name} » (voir --help)`);
    return [pos];
}

function pressPositions(positions) {
    for (const p of positions) CPC_INPUT.keyboard.pressKey(p.line, p.bit);
}

// Libère une touche dans l'ordre inverse de l'appui (utile si SHIFT est partagé).
function releasePositionsReverse(positions) {
    for (let i = positions.length - 1; i >= 0; i--) CPC_INPUT.keyboard.releaseKey(positions[i].line, positions[i].bit);
}

function keyDown(name) {
    if (heldKeys.has(name)) return;
    const positions = resolveKey(name);
    heldKeys.set(name, positions);
    pressPositions(positions);
}

function keyUp(name) {
    const positions = heldKeys.get(name);
    if (!positions) return;
    heldKeys.delete(name);
    releasePositionsReverse(positions);
}

function keyTap(name, holdMs) {
    const positions = resolveKey(name);
    pressPositions(positions);
    runTicks(Math.max(1, Math.round(holdMs * 1000)));
    releasePositionsReverse(positions);
}

/** Position matrice d'un nom de touche, ou null (touche inconnue : on ignore). */
function resolveLiveKey(name) {
    if (/^\d+:\d+$/.test(name)) {
        const [line, bit] = name.split(':').map(Number);
        return line < 0 || line > 9 || bit < 0 || bit > 7 ? null : { line, bit };
    }
    const code = KEY_ALIASES[name.toUpperCase()] || name;
    return CPC_INPUT.keyboard.translateCode(code) || null;
}

/** Applique les touches envoyées par la fenêtre vidéo (appui/relâchement). */
function applyLiveKeys(events) {
    for (const ev of events) {
        const name = ev && ev.key;
        if (!name) continue;
        if (ev.down) {
            if (heldKeys.has(name)) continue;
            const pos = resolveLiveKey(name);
            if (!pos) continue;
            heldKeys.set(name, [pos]);
            pressPositions([pos]);
        } else {
            keyUp(name);
        }
    }
}

/**
 * Termine la frappe AutoType en cours avant une touche explicite.
 * `--type 'run"jeu' --key Enter` doit se lire « taper le texte, puis appuyer sur
 * Entrée » : sans cette attente, la touche part au début de la frappe et le
 * BASIC ne la voit pas.
 */
function flushAutoType(maxSeconds = 10) {
    const kb = CPC_INPUT.keyboard;
    const end = Emulator_Core.tStates + Math.round(maxSeconds * TICKS_PER_SECOND);
    while (kb.isAutotyping() && !screenAborted && Emulator_Core.tStates < end) {
        runTicks(PACING_SLICE_TICKS);
    }
}

// ---------------------------------------------------------------------------
//  Replay clavier (Input_Replay du moteur, format js-cpc-replay)
// ---------------------------------------------------------------------------

function replayApi() {
    if (typeof Input_Replay === 'undefined' || !Input_Replay) {
        fail('replay clavier indisponible : Input_Replay absent du moteur chargé');
    }
    return Input_Replay;
}

/** Crochet appelé avant chaque instruction, comme Emulator_Core. */
function replayTick() {
    if (typeof window !== 'undefined' && typeof window.JSCPC_REPLAY_TICK === 'function') {
        window.JSCPC_REPLAY_TICK();
    }
}

function replayInfoData() {
    const R = replayApi();
    return {
        state: R.state,
        recording: R.state === 'recording',
        replaying: R.state === 'replaying',
        events: R.events.length,
        duration: R.duration,
        durationSeconds: Number((R.duration / 1000000).toFixed(6)),
        hasRecording: R.hasRecording,
        hasSnapshot: !!R.snapshot,
        startT: R.startT,
    };
}

function startReplayPlayback() {
    const R = replayApi();
    if (!R.hasRecording) fail('aucun replay chargé ou enregistré à rejouer');
    // En mode CLI, l'émulation n'est pas pilotée par la boucle navigateur :
    // neutraliser resumeEmulator() pour éviter d'armer un setInterval moteur.
    const origResume = Emulator_Core.resumeEmulator;
    Emulator_Core.resumeEmulator = () => {};
    let ok = false;
    try {
        ok = R.replay();
    } finally {
        Emulator_Core.resumeEmulator = origResume;
    }
    if (!ok) fail('replay impossible');
    // Le snapshot de départ est un SNA v3 : remettre le modèle et le CRTC en phase
    // comme le fait --load.
    if (typeof Machine_Type !== 'undefined') {
        applyMachineType(Machine_Type);
        if (Machine_Type >= 4 && CRTC_Manager.P) {
            CRTC_Manager.P(CRTC_Type3);
            activeCrtcType = 'type3';
        }
    }
}

function replayLoadFile(file, autoplay) {
    const full = path.resolve(process.cwd(), file);
    if (!fs.existsSync(full)) fail(`--replay : fichier introuvable : ${full}`);
    let data;
    try {
        data = JSON.parse(fs.readFileSync(full, 'utf8'));
    } catch (e) {
        fail(`--replay : JSON invalide (${full}) : ${e.message}`);
    }
    const R = replayApi();
    if (!R.load(data)) fail(`--replay : format invalide (js-cpc-replay attendu) : ${full}`);
    if (autoplay) startReplayPlayback();
    return { file, ...replayInfoData(), playing: R.state === 'replaying' };
}

function replaySaveFile(file) {
    const R = replayApi();
    if (R.state === 'recording') R.stopRecording();
    if (!R.hasRecording) fail('aucun enregistrement de replay à sauvegarder');
    const data = R.serialize();
    // Pas de snapshot dans le fichier : un replay ne garde que les touches.
    // L'état de départ se refait avec un scénario (--scenario).
    delete data.snapshot;
    const full = path.resolve(process.cwd(), file);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, JSON.stringify(data) + '\n', 'utf8');
    return { file, ...replayInfoData(), savedEvents: data.events.length };
}

// Options de la ligne de commande recopiées dans « presteps » d'un scénario enregistré.
const SCENARIO_START_OPTIONS = new Set([
    '--cpc', '--new', '--rom', '--machine', '--ram', '--crtc', '--cpr',
    '--layout', '--no-joystick', '--frames', '--dsk', '--dsk-b', '--type', '--wait', '--key', '--keydown', '--keyup', '--enter',
]);

/** Options de démarrage déjà passées, avant le lancement de l'enregistrement. */
function scenarioPresteps() {
    const argv = process.argv.slice(2);
    const steps = [];
    for (let i = 0; i < argv.length; i++) {
        const eq = argv[i].startsWith('--') ? argv[i].indexOf('=') : -1;
        const a = eq < 0 ? argv[i] : argv[i].slice(0, eq);
        // Les touches jouées après ce point sont datées en trames : pas de doublon ici.
        if (a === '--replay-record' || a === '--replay' || a === '--replay-load') break;
        if (!SCENARIO_START_OPTIONS.has(a)) continue;
        if (a === '--new' || a === '--enter' || a === '--no-joystick') { steps.push([a]); continue; }
        if (eq >= 0) steps.push([a, argv[i].slice(eq + 1)]);
        else if (i + 1 < argv.length) steps.push([a, argv[++i]]);
    }
    return steps;
}

/** Écrit l'enregistrement courant en scénario js-cpc-scenario (touches datées en trames). */
function scenarioSaveFile(file) {
    const R = replayApi();
    if (R.state === 'recording') R.stopRecording();
    if (!R.hasRecording) fail('aucun enregistrement à écrire en scénario');
    const data = R.serialize();
    const events = Array.isArray(data.events) ? data.events : [];
    const frames = Array.isArray(data.frames) ? data.frames : [];
    if (events.length === 0) fail('--scenario-save : aucune touche enregistrée');
    if (frames.length !== events.length) {
        fail('--scenario-save : cet enregistrement ne contient pas de numéro de trame. '
            + 'Utilisez --replay-save pour le format js-cpc-replay.');
    }

    // [TRAME, "keydown"|"keyup", "LIGNE:COLONNE"]
    const steps = [];
    let last = 0;
    for (let i = 0; i < events.length; i++) {
        const e = events[i];
        const frame = Math.max(last, Math.max(0, Math.round(Number(frames[i]) || 0)));
        last = frame;
        steps.push([frame, e[3] ? 'keydown' : 'keyup', `${e[1]}:${e[2]}`]);
    }
    const endFrame = Math.max(last, Math.round(Number(data.endFrame) || 0));
    const presteps = scenarioPresteps();
    const lines = [
        '{',
        '  "format": "js-cpc-scenario",',
        '  "version": 2,',
        `  "title": ${JSON.stringify('Partie enregistrée le ' + new Date().toISOString().slice(0, 10))},`,
        `  "note": ${JSON.stringify('Touches jouées à la main dans la fenêtre vidéo. Les trames sont comptées depuis le démarrage de la machine, presteps compris ; aucune image de départ (snapshot).')},`,
        Array.isArray(presteps) && presteps.length
            ? '  "presteps": [\n' + presteps.map((p) => '    ' + JSON.stringify(p)).join(',\n') + '\n  ],'
            : '  "presteps": [],',
        '  "steps": [\n' + steps.map((s) => '    ' + JSON.stringify(s)).join(',\n') + '\n  ],',
        `  "after": ${endFrame - last}`,
        '}',
    ];
    const full = path.resolve(process.cwd(), file);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, lines.join('\n') + '\n', 'utf8');
    return { file, ...replayInfoData(), savedSteps: steps.length, endFrame, after: endFrame - last };
}

// ---------------------------------------------------------------------------
//  Dump de l'état
// ---------------------------------------------------------------------------

function dumpData() {
    const z = CPU_Z80.getState();
    const t = Emulator_Core.tStates;
    const ici = Z80Disassembler.decoderUne((a) => read8(a), z.PC);
    const sp = z.SP;
    const stackBytes = [0, 1, 2, 3].map((i) => read8(sp + i));
    const pressed = [];
    if (typeof CPC_INPUT !== 'undefined') {
        Array.from(CPC_INPUT.keyboard.matrix).forEach((row, line) => {
            if (row !== 0xFF) pressed.push({ line, row, rowHex: hex(row, 2) });
        });
    }
    const sprites = PriManager.id.map((s, i) => {
        const sx = s.magX === 1 ? 1 : s.magX === 2 ? 2 : s.magX === 3 ? 4 : 0;
        const sy = s.magY === 1 ? 1 : s.magY === 2 ? 2 : s.magY === 3 ? 4 : 0;
        return { index: i, active: s.magX !== 0 && s.magY !== 0, x: s.x, y: s.y, magX: s.magX, magY: s.magY, width: 16 * sx, height: 16 * sy };
    });
    return {
        type: 'dump',
        tStates: t,
        seconds: Number((t / TICKS_PER_SECOND).toFixed(6)),
        cpu: z,
        pcSymbol: symbolFor(z.PC) || null,
        instruction: { bytes: Array.from(ici.octets), bytesHex: ici.octets.map((b) => hex(b, 2)).join(' '), text: ici.texte },
        stack: { bytes: stackBytes, top: read8(sp) | (read8(sp + 1) << 8) },
        crtc: {
            type: activeCrtcType,
            registers: Array.from(CRTC_Manager.registers),
            startAddress: CRTC_Manager.startAddress,
            vcc: CRTC_Manager.vcc,
            vlc: CRTC_Manager.vlc_crtc,
            hcc: CRTC_Manager.hcc_counter,
        },
        gateArray: {
            mode: Video_Hardware.renderMode,
            pen: Palette_Colors.selectedPen,
            romConfig: ROM_Manager.configRegister,
            banking: Memory_Manager.bankingRegister,
            banks: Array.from(Memory_Manager.Bank).map((b) => b / 16384),
            frame: Video_Hardware.frameCounter,
        },
        palette: Array.from(Palette_Colors.hwColorIndex.slice(0, 17)),
        psg: Array.from(PSG_Sound_AY38910.Regs_Main),
        keys: pressed,
        sprites,
        screen: screenHashInfo(),
        memory: {
            ramKB: bootConfig.ramKB,
            bankingRegister: Memory_Manager.bankingRegister,
            banks: Array.from(Memory_Manager.Bank).map((b) => b / 16384),
            lowerRomEnabled: !!ROM_Manager.lowerRomEnabled,
            upperRomEnabled: !!ROM_Manager.upperRomEnabled,
            asicRamEnabled: !!ROM_Manager.asicRamEnabled,
        },
    };
}

function dumpState() {
    if (jsonMode) { out(JSON.stringify(dumpData())); return; }
    const z = CPU_Z80.getState();
    const t = Emulator_Core.tStates;
    out('==== ÉTAT ====');
    out(`T=${t} (${(t / TICKS_PER_SECOND).toFixed(3)} s)  PC=${hex(z.PC)} SP=${hex(z.SP)} AF=${hex(z.AF)} BC=${hex(z.BC)} DE=${hex(z.DE)} HL=${hex(z.HL)}`);
    out(`IX=${hex(z.IX)} IY=${hex(z.IY)} AF'=${hex(z.AF_alt)} BC'=${hex(z.BC_alt)} DE'=${hex(z.DE_alt)} HL'=${hex(z.HL_alt)}`);
    out(`I=${hex(z.I, 2)} R=${hex(z.R, 2)} IM=${z.IM} IFF1=${z.iff1} IFF2=${z.iff2} HALT=${z.halted} WZ=${hex(z.WZ)}`);

    const ici = Z80Disassembler.decoderUne((a) => read8(a), z.PC);
    out(`PC -> ${ici.octets.map((b) => hex(b, 2)).join(' ').padEnd(11)} ${ici.texte}`);

    const sp = z.SP;
    out(`pile : ${[0, 1, 2, 3].map((i) => hex(read8(sp + i), 2)).join(' ')} -> ${hex(read8(sp) | (read8(sp + 1) << 8))}`);

    out(`CRTC (${CRTC_LABELS[activeCrtcType] || activeCrtcType}) : ` + Array.from(CRTC_Manager.registers).map((v, i) => `R${i}=${hex(v, 2)}`).join(' '));
    out(`CRTC : start=${hex(CRTC_Manager.startAddress)} vcc=${CRTC_Manager.vcc} vlc=${CRTC_Manager.vlc_crtc} hcc=${CRTC_Manager.hcc_counter}`);
    out(`GA : mode=${Video_Hardware.renderMode} pen=${Palette_Colors.selectedPen} romcfg=${hex(ROM_Manager.configRegister, 2)}`
        + ` banking=${hex(Memory_Manager.bankingRegister, 2)} banks=[${Array.from(Memory_Manager.Bank).map((b) => b / 16384).join(',')}]`
        + ` frame=${Video_Hardware.frameCounter}`);
    out('Palette (index 12 bits) : ' + Array.from(Palette_Colors.hwColorIndex.slice(0, 17)).map((v) => hex(v, 3)).join(' '));
    out('PSG : ' + Array.from(PSG_Sound_AY38910.Regs_Main).map((v, i) => `R${i}=${hex(v, 2)}`).join(' '));
    if (typeof CPC_INPUT !== 'undefined') {
        const m = Array.from(CPC_INPUT.keyboard.matrix);
        const pressed = m.map((row, line) => row === 0xFF ? null : `L${line}=${hex(row, 2)}`).filter(Boolean);
        out('Touches : ' + (pressed.length ? pressed.join(' ') : 'aucune'));
    }

    const actifs = PriManager.id.map((s, i) => ({ i, ...s })).filter((s) => s.magX && s.magY);
    out('Sprites ASIC : ' + (actifs.length
        ? actifs.map((s) => `#${s.i}@(${s.x},${s.y})x${s.magX}/${s.magY}`).join(' ')
        : 'aucun'));
}

// ---------------------------------------------------------------------------
//  Débogueur : registres, mémoire, ASIC, sprites
// ---------------------------------------------------------------------------

function printRegs() {
    const z = CPU_Z80.getState();
    if (jsonMode) {
        out(JSON.stringify({ type: 'regs', ...z, pcSymbol: symbolFor(z.PC) || null }));
        return;
    }
    out(`A=${hex(z.A, 2)} F=${hex(z.F, 2)} B=${hex(z.B, 2)} C=${hex(z.C, 2)} D=${hex(z.D, 2)} E=${hex(z.E, 2)} H=${hex(z.H, 2)} L=${hex(z.L, 2)}`);
    out(`AF=${hex(z.AF)} BC=${hex(z.BC)} DE=${hex(z.DE)} HL=${hex(z.HL)} IX=${hex(z.IX)} IY=${hex(z.IY)} SP=${hex(z.SP)} PC=${hex(z.PC)}`);
    out(`AF'=${hex(z.AF_alt)} BC'=${hex(z.BC_alt)} DE'=${hex(z.DE_alt)} HL'=${hex(z.HL_alt)} I=${hex(z.I, 2)} R=${hex(z.R, 2)} IM=${z.IM} IFF1=${z.iff1} IFF2=${z.iff2} WZ=${hex(z.WZ)} HALT=${z.halted}`);
}

function printHexDump(addr, count, reader, base = 16) {
    if (count <= 0) return;
    for (let off = 0; off < count; off += 16) {
        const lineN = Math.min(16, count - off);
        const bytes = [];
        let ascii = '';
        for (let i = 0; i < lineN; i++) {
            const v = reader(addr + off + i) & 0xFF;
            bytes.push(hex(v, 2));
            ascii += v >= 0x20 && v <= 0x7E ? String.fromCharCode(v) : '.';
        }
        out(`  ${hex(addr + off)} : ${bytes.join(' ').padEnd(47)}  |${ascii}|`);
    }
}

function readAmsdosHeader(buf) {
    if (buf.length < 128) return null;
    if (buf[0] !== 0 || (buf[18] !== 0 && buf[18] !== 2)) return null;
    let sum = 0;
    for (let i = 0; i < 67; i++) sum = (sum + buf[i]) & 0xFFFF;
    if ((buf[67] | (buf[68] << 8)) !== sum) return null;
    return {
        type: buf[18],
        load: buf[21] | (buf[22] << 8),
        length: buf[64] | (buf[65] << 8) | (buf[66] << 16),
        exec: buf[26] | (buf[27] << 8),
    };
}

function doLoadBin(action) {
    const full = path.resolve(process.cwd(), action.file);
    if (!fs.existsSync(full)) fail(`--load-bin : fichier introuvable : ${full}`);
    const buf = fs.readFileSync(full);
    const useHeader = action.useHeader || action.addrSpec === null;
    let addr;
    let offset = 0;
    let length = buf.length;
    if (action.addrSpec !== null) addr = addrNum(action.addrSpec, 'adresse de chargement');
    if (useHeader) {
        const h = readAmsdosHeader(buf);
        if (!h) fail(`--load-bin : ${action.file} n'a pas d'en-tête AMSDOS valide (précisez ADRESSE)`);
        offset = 128;
        if (action.addrSpec === null) addr = h.load;
        length = h.length > 0 && h.length <= buf.length - 128 ? h.length : buf.length - 128;
    }
    if (length <= 0) fail('--load-bin : fichier binaire vide');
    const phys = !!action.usePhys;
    const max = phys ? ramBytes() : 0x10000;
    if (addr + length > max) fail(`--load-bin : la plage ${hex(addr)}+${length} dépasse ${phys ? 'la RAM physique' : '64 Ko'}`);
    for (let i = 0; i < length; i++) {
        if (phys) writePhys(addr + i, buf[offset + i]);
        else ROM_Manager.writeMemory(addr + i, buf[offset + i]);
    }
    let pc = null;
    if (action.pcSpec !== null) {
        pc = addrNum(action.pcSpec, "adresse d'exécution");
        CPU_Z80.regPC = pc;
    }
    const info = {
        type: 'loadBin', file: action.file, address: addr, length,
        endAddress: addr + length - 1, headerUsed: useHeader, pc, physical: phys,
    };
    if (jsonMode) out(JSON.stringify(info));
    else {
        log(`[load-bin] ${action.file} : ${length} octet(s) → ${hex(addr)}-${hex(addr + length - 1)}`
            + `${useHeader ? ' (en-tête AMSDOS)' : ''}${phys ? ' (RAM physique)' : ''}${pc !== null ? ` · PC=${fmtAddr(pc)}` : ''}`);
    }
}

function doPoke(lo, hi, values, fill, writer, what, jsonType = what) {
    if (fill) {
        for (let a = lo; a <= hi; a++) writer(a, values[0]);
        if (jsonMode) out(JSON.stringify({ type: jsonType, address: lo, endAddress: hi, count: hi - lo + 1, value: values[0], fill: true }));
        else out(`[${what}] ${hi - lo + 1} octet(s) à ${hex(values[0], 2)} dans ${hex(lo)}-${hex(hi)}`);
    } else {
        for (let i = 0; i < values.length; i++) writer((lo + i) & 0xFFFF, values[i]);
        const end = (lo + values.length - 1) & 0xFFFF;
        if (jsonMode) out(JSON.stringify({ type: jsonType, address: lo, endAddress: end, count: values.length, bytes: values, fill: false }));
        else out(`[${what}] ${values.length} octet(s) écrit(s) en ${hex(lo)}${values.length > 1 ? '-' + hex(end) : ''}`);
    }
}

function ramBytes() {
    return Math.max(64, (bootConfig && bootConfig.ramKB) || 128) * 1024;
}

function readPhys(a) {
    return Memory_Manager.ramData[a] & 0xFF;
}

function writePhys(a, v) {
    Memory_Manager.ramData[a] = v & 0xFF;
}

function doPhysPeek(action) {
    const max = ramBytes();
    if (action.addr + action.count > max) {
        fail(`--peek-phys : la plage ${hex(action.addr)}:${action.count} dépasse la RAM physique (${max} octets)`);
    }
    const bytes = [];
    for (let i = 0; i < action.count; i++) bytes.push(readPhys(action.addr + i));
    if (jsonMode) {
        out(JSON.stringify({
            type: 'peekPhys', address: action.addr, addressHex: hex(action.addr),
            count: action.count, bytes, hex: bytes.map((b) => hex(b, 2)).join(' '),
            ramBytes: max,
        }));
    } else {
        out(`[peek-phys] ${hex(action.addr)}:${action.count} octet(s) (RAM physique, ${max} octets)`);
        printHexDump(action.addr, action.count, readPhys);
    }
}

function doSaveBin(action) {
    const max = action.phys ? ramBytes() : 0x10000;
    if (action.addr + action.length > max) {
        fail(`--save-bin : la plage ${hex(action.addr)}+${action.length} dépasse ${action.phys ? 'la RAM physique' : '64 Ko'}`);
    }
    const buf = Buffer.alloc(action.length);
    for (let i = 0; i < action.length; i++) {
        buf[i] = action.phys ? readPhys(action.addr + i) : read8(action.addr + i);
    }
    const full = path.resolve(process.cwd(), action.file);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, buf);
    const info = {
        type: 'saveBin', file: action.file, address: action.addr,
        endAddress: action.addr + action.length - 1, length: action.length, physical: action.phys,
    };
    if (jsonMode) out(JSON.stringify(info));
    else log(`[save-bin] ${action.file} : ${action.length} octet(s) depuis ${hex(action.addr)}-${hex(action.addr + action.length - 1)}${action.phys ? ' (RAM physique)' : ''}`);
}

function printAsicRam(addr, count) {
    if (addr < 0 || addr + count > 0x3000) fail(`--asic-ram : plage ${hex(addr)}:${count} hors de l'espace ASIC (0000-2FFF)`);
    const bytes = [];
    for (let i = 0; i < count; i++) bytes.push(ASIC_Manager.read(addr + i) & 0xFF);
    if (jsonMode) {
        out(JSON.stringify({
            type: 'asicRam', address: addr, addressHex: hex(addr), count, bytes,
            hex: bytes.map((b) => hex(b, 2)).join(' '),
        }));
        return;
    }
    out(`[asic-ram] ${hex(addr)}:${count} octet(s)`);
    printHexDump(addr, count, (o) => ASIC_Manager.read(o));
}

function spritesData() {
    return PriManager.id.map((s, i) => {
        const actif = s.magX !== 0 && s.magY !== 0;
        const sx = s.magX === 1 ? 1 : s.magX === 2 ? 2 : s.magX === 3 ? 4 : 0;
        const sy = s.magY === 1 ? 1 : s.magY === 2 ? 2 : s.magY === 3 ? 4 : 0;
        return { index: i, active: actif, x: s.x, y: s.y, magX: s.magX, magY: s.magY, width: 16 * sx, height: 16 * sy };
    });
}

function listSprites() {
    const rows = spritesData();
    if (jsonMode) { out(JSON.stringify({ type: 'spriteList', sprites: rows })); return; }
    out('[sprites] 16 sprites ASIC :');
    for (const s of rows) {
        out(`  #${String(s.index).padStart(2)} ${s.active ? 'actif  ' : 'inactif'} x=${hex(s.x)} y=${hex(s.y)} magX=${s.magX} magY=${s.magY} taille=${s.width}x${s.height}`);
    }
}

// ---------------------------------------------------------------------------
//  Disquettes : création, catalogue, écriture de fichiers, export .dsk
// ---------------------------------------------------------------------------

const DSK_SECTOR_SIZE = 512;
const DSK_TRACKS = 40;
const DSK_SIDES = 1;
const DSK_SECTORS_PER_TRACK = 9;
const DSK_BLOCK_SIZE = 1024;
const DSK_TOTAL_BLOCKS = DSK_TRACKS * DSK_SIDES * DSK_SECTORS_PER_TRACK / 2; // 180 blocs de 1 Ko

function makeBlankDisk() {
    const disk = {
        creatorName: 'cpc-pilote          ',
        numTracks: DSK_TRACKS,
        numSides: DSK_SIDES,
        trackData: [],
    };
    for (let t = 0; t < DSK_TRACKS; t++) {
        disk.trackData[t] = [];
        const track = {
            trackNumber: t,
            sideNumber: 0,
            sectorSize: 2,
            numSectors: DSK_SECTORS_PER_TRACK,
            gap3Length: 78,
            filler: 0xE5,
            sectors: [],
        };
        for (let s = 0; s < DSK_SECTORS_PER_TRACK; s++) {
            track.sectors.push({
                readOffset: 0,
                trackId: t,
                sideId: 0,
                id: 0xC1 + s,
                size: 2,
                st1: 0,
                st2: 0,
                data: [new Uint8Array(DSK_SECTOR_SIZE).fill(0xE5)],
            });
        }
        disk.trackData[t][0] = track;
    }
    return disk;
}

/** Sérialise un disque parsé en fichier DSK (format standard si homogène, sinon étendu). */
function serializeDisk(disk) {
    if (!disk || !Array.isArray(disk.trackData)) fail('disquette invalide');
    const nT = disk.numTracks;
    const nS = disk.numSides;
    const blocks = [];
    let uniform = true;
    let uniformSectors = null;
    let uniformGap = null;
    let uniformFiller = null;
    let uniformSize = null;
    for (let t = 0; t < nT; t++) {
        for (let s = 0; s < nS; s++) {
            const tr = disk.trackData[t] && disk.trackData[t][s];
            if (!tr) { blocks.push(null); uniform = false; continue; }
            const n = tr.sectors.length;
            const dataOffset = n > 29 ? 512 : 256;
            let dataLen = 0;
            for (const sec of tr.sectors) dataLen += sec.data.reduce((a, d) => a + d.length, 0);
            const rawSize = dataOffset + dataLen;
            const padded = Math.ceil(rawSize / 256) * 256;
            const buf = new Uint8Array(padded);
            buf.set(Buffer.from('Track-Info\r\n', 'latin1'), 0);
            buf[16] = t & 0xFF;
            buf[17] = s & 0xFF;
            buf[18] = 0;
            buf[19] = 0;
            buf[20] = tr.sectorSize !== undefined ? tr.sectorSize : (tr.sectors[0] ? tr.sectors[0].size : 2);
            buf[21] = n;
            buf[22] = tr.gap3Length & 0xFF;
            buf[23] = tr.filler & 0xFF;
            let off = dataOffset;
            for (let i = 0; i < n; i++) {
                const sec = tr.sectors[i];
                const dOff = 24 + i * 8;
                buf[dOff] = sec.trackId & 0xFF;
                buf[dOff + 1] = sec.sideId & 0xFF;
                buf[dOff + 2] = sec.id & 0xFF;
                buf[dOff + 3] = sec.size & 0xFF;
                buf[dOff + 4] = sec.st1 & 0xFF;
                buf[dOff + 5] = sec.st2 & 0xFF;
                const declared = sec.data.reduce((a, d) => a + d.length, 0);
                buf[dOff + 6] = declared & 0xFF;
                buf[dOff + 7] = (declared >>> 8) & 0xFF;
                for (const copy of sec.data) {
                    buf.set(copy, off);
                    off += copy.length;
                }
            }
            blocks.push({ buf, rawSize, padded });
            if (!uniformSectors) uniformSectors = n;
            if (n !== uniformSectors) uniform = false;
            if (uniformGap === null) uniformGap = tr.gap3Length;
            if (uniformFiller === null) uniformFiller = tr.filler;
            if (uniformSize === null) uniformSize = tr.sectors[0] ? tr.sectors[0].size : 2;
            if (tr.gap3Length !== uniformGap || tr.filler !== uniformFiller) uniform = false;
            for (const sec of tr.sectors) {
                if (sec.size !== uniformSize || sec.data.length !== 1 || sec.data[0].length !== (128 << sec.size)) uniform = false;
            }
        }
    }
    if (uniform && blocks.length && blocks.every((b) => b && b.rawSize === blocks[0].rawSize)) {
        const trackSize = blocks[0].rawSize;
        const total = 256 + blocks.length * trackSize;
        const out = new Uint8Array(total);
        out.set(Buffer.from('MV - CPCEMU Disk-File\r\nDisk-Info\r\n', 'latin1'), 0);
        out[48] = nT;
        out[49] = nS;
        out[50] = trackSize & 0xFF;
        out[51] = (trackSize >>> 8) & 0xFF;
        let off = 256;
        for (const b of blocks) {
            out.set(b.buf.subarray(0, trackSize), off);
            off += trackSize;
        }
        return out;
    }
    // Format étendu : table de taille par piste en octet (unités de 256).
    const totalTracks = nT * nS;
    let total = 256;
    for (const b of blocks) total += b ? b.padded : 0;
    const out = new Uint8Array(total);
    out.set(Buffer.from('EXTENDED CPC DSK File\r\nDisk-Info\r\n', 'latin1'), 0);
    out[48] = nT;
    out[49] = nS;
    for (let i = 0; i < totalTracks; i++) {
        const b = blocks[i];
        out[52 + i] = b ? Math.ceil(b.padded / 256) & 0xFF : 0;
    }
    let off = 256;
    for (const b of blocks) {
        if (!b) continue;
        out.set(b.buf, off);
        off += b.padded;
    }
    return out;
}

/** Secteurs de la disquette en ordre logique (piste, face, numéro de secteur croissant). */
function diskLinearSectors(disk) {
    const list = [];
    for (let t = 0; t < disk.numTracks; t++) {
        for (let s = 0; s < disk.numSides; s++) {
            const tr = disk.trackData[t] && disk.trackData[t][s];
            if (!tr || !Array.isArray(tr.sectors)) continue;
            const sorted = tr.sectors.slice().sort((a, b) => (a.id & 0x3F) - (b.id & 0x3F) || a.id - b.id);
            for (const sec of sorted) list.push(sec);
        }
    }
    return list;
}

/** Pistes réservées selon le format, reconnu au premier secteur de la piste 0. */
function diskGeometry(disk) {
    const first = disk.trackData[0] && disk.trackData[0][0];
    const ids = first && first.sectors ? first.sectors.map((s) => s.id) : [];
    const reserved = { 0xC1: 0, 0x41: 2, 0x01: 1 }[Math.min(...ids)];
    if (reserved === undefined || disk.numSides !== 1) {
        fail('format de disquette non pris en charge (DATA, SYSTEM ou IBM simple face attendu)');
    }
    let skip = 0;
    for (let t = 0; t < reserved; t++) skip += disk.trackData[t]?.[0]?.sectors.length ?? 0;
    return { skip };
}

function diskDirBytes(disk) {
    const sectors = diskLinearSectors(disk).slice(diskGeometry(disk).skip);
    if (sectors.length < 4) fail('disquette non formatée : secteur de répertoire manquant');
    const dir = new Uint8Array(2048);
    for (let i = 0; i < 4; i++) {
        const d = sectors[i].data && sectors[i].data[0];
        if (!d || d.length < 512) fail('secteur de répertoire invalide');
        dir.set(d.subarray(0, 512), i * 512);
    }
    const totalBlocks = Math.min(DSK_TOTAL_BLOCKS, Math.floor(sectors.length / 2));
    return { dir, sectors, totalBlocks };
}

function parseDosName(raw) {
    let s = String(raw).trim().toUpperCase();
    let base = s, ext = '';
    const dot = s.lastIndexOf('.');
    if (dot >= 0) { base = s.slice(0, dot); ext = s.slice(dot + 1); }
    base = base.replace(/\s+/g, ' ').trim();
    ext = ext.trim();
    if (base.length === 0 || base.length > 8) fail(`nom de fichier invalide « ${raw} » (1 à 8 caractères avant le point)`);
    if (ext.length > 3) fail(`extension invalide « ${raw} » (3 caractères max)`);
    if (!/^[A-Z0-9$#@!%&'()\-{}^_`~ ]+$/.test(base) || !/^[A-Z0-9$#@!%&'()\-{}^_`~ ]*$/.test(ext)) {
        fail(`nom de fichier invalide « ${raw} »`);
    }
    return { base: base.padEnd(8, ' '), ext: ext.padEnd(3, ' '), display: `${base}.${ext || ''}`.replace(/\.$/, '') };
}

function entryName(entry) {
    const base = Buffer.from(entry.slice(1, 9)).toString('latin1').replace(/\0/g, ' ');
    const ext = Buffer.from(entry.slice(9, 12)).toString('latin1').replace(/\0/g, ' ');
    return `${base.trim()}.${ext.trim()}`.replace(/\.$/, '');
}

function listDiskFiles(disk) {
    const { dir, totalBlocks } = diskDirBytes(disk);
    const files = [];
    const seen = new Map();
    for (let e = 0; e < 64; e++) {
        const en = dir.subarray(e * 32, e * 32 + 32);
        if (en[0] === 0xE5) continue;
        const user = en[0];
        if (user > 15) continue;
        const base = Buffer.from(en.slice(1, 9)).toString('latin1').replace(/\0/g, ' ').trim();
        const ext = Buffer.from(en.slice(9, 12)).toString('latin1').replace(/\0/g, ' ').trim();
        if (!/^[A-Z0-9(*+][A-Z0-9 .\-_()+!*&$#@%']*$/.test(base)) continue;
        if (ext && !/^[A-Z0-9$#@!%&'()\-{}^_`~ ]*$/.test(ext)) continue;
        const recs = en[15];
        if (recs > 128) continue;
        let validBlocks = true;
        for (let i = 16; i < 32; i++) {
            const b = en[i];
            if (b !== 0 && (b < 2 || b >= totalBlocks)) { validBlocks = false; break; }
        }
        if (!validBlocks) continue;
        const key = `${user}:${base}.${ext}`;
        const prev = seen.get(key);
        const size = recs * 128;
        if (prev) prev.size += size;
        else {
            const item = { name: `${base}${ext ? '.' + ext : ''}`, base, ext, size, extents: 1 };
            seen.set(key, item);
            files.push(item);
        }
    }
    return files;
}

function doDskNew(file, driveName) {
    const full = path.resolve(process.cwd(), file);
    if (fs.existsSync(full)) fail(`--dsk-new : ${file} existe déjà (supprimez-le ou choisissez un autre nom)`);
    const disk = makeBlankDisk();
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, serializeDisk(disk));
    const drive = driveName === 'B' ? Floppy_Drive_B : Floppy_Drive_A;
    drive.diskImage = disk;
    drive.fileName = path.basename(full);
    drive.MediaIn = true;
    drive.ready = true;
    drive.trackId = 0;
    drive.currentSectorIdx = 0;
    drive.isDirty = false;
    if (drive === Floppy_Drive_B) Floppy_Drive_B.ready = true;
    if (jsonMode) {
        out(JSON.stringify({ type: 'dskNew', file, drive: driveName, tracks: DSK_TRACKS, sectorsPerTrack: DSK_SECTORS_PER_TRACK, sectorSize: DSK_SECTOR_SIZE }));
    } else {
        log(`[dsk-new] ${file} (40 pistes, 9 secteurs de 512 octets, 180 Ko) → lecteur ${driveName}`);
    }
}

function driveForLetter(letter) {
    return letter === 'B' ? Floppy_Drive_B : Floppy_Drive_A;
}

function doDskList(letter) {
    const drive = driveForLetter(letter);
    if (!drive.diskImage || !drive.MediaIn) {
        if (jsonMode) out(JSON.stringify({ type: 'dskList', drive: letter, mounted: false, files: [] }));
        else out(`[dsk-list] lecteur ${letter} : aucune disquette`);
        return;
    }
    const files = listDiskFiles(drive.diskImage).map((f) => ({ name: f.name, size: f.size, extents: f.extents }));
    if (jsonMode) {
        out(JSON.stringify({ type: 'dskList', drive: letter, mounted: true, file: drive.fileName || null, files }));
        return;
    }
    out(`[dsk-list] lecteur ${letter} (${drive.fileName}) : ${files.length} fichier(s)`);
    for (const f of files) out(`  ${f.name.padEnd(12)} ${String(f.size).padStart(6)} octets`);
}

function doDskSave(file, letter) {
    const drive = driveForLetter(letter);
    if (!drive.diskImage || !drive.MediaIn || !drive.diskImage.trackData) fail(`--dsk-save : aucune disquette dans le lecteur ${letter}`);
    const full = path.resolve(process.cwd(), file);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    const data = serializeDisk(drive.diskImage);
    fs.writeFileSync(full, data);
    if (jsonMode) out(JSON.stringify({ type: 'dskSave', file, drive: letter, bytes: data.length }));
    else out(`[dsk-save] ${file} — lecteur ${letter}, ${data.length} octets`);
}

function buildAmsdosHeader(base, ext, addr, length, type = 2, execAddr = addr) {
    const h = new Uint8Array(128);
    h[0] = 0;
    for (let i = 0; i < 8; i++) h[1 + i] = base.charCodeAt(i) & 0xFF;
    for (let i = 0; i < 3; i++) h[9 + i] = ext.charCodeAt(i) & 0xFF;
    h[16] = 0;
    h[17] = 0;
    h[18] = type;
    h[19] = length & 0xFF;
    h[20] = (length >>> 8) & 0xFF;
    h[21] = addr & 0xFF;
    h[22] = (addr >>> 8) & 0xFF;
    h[23] = 0xFF;
    h[24] = length & 0xFF;
    h[25] = (length >>> 8) & 0xFF;
    h[26] = execAddr & 0xFF;
    h[27] = (execAddr >>> 8) & 0xFF;
    h[64] = length & 0xFF;
    h[65] = (length >>> 8) & 0xFF;
    h[66] = (length >>> 16) & 0xFF;
    let sum = 0;
    for (let i = 0; i < 67; i++) sum = (sum + h[i]) & 0xFFFF;
    h[67] = sum & 0xFF;
    h[68] = (sum >>> 8) & 0xFF;
    return h;
}

function doDskPut(letter, rawName, addr, length, withHeader = false, execAddr = null) {
    const drive = driveForLetter(letter);
    if (!drive.diskImage || !drive.MediaIn) fail(`--dsk-put : aucune disquette dans le lecteur ${letter}`);
    const disk = drive.diskImage;
    const { base, ext, display } = parseDosName(rawName);
    const exec = execAddr === null ? addr : execAddr;
    const headerBytes = withHeader ? buildAmsdosHeader(base, ext, addr, length, 2, exec) : null;
    const totalLength = length + (headerBytes ? 128 : 0);
    const { dir, sectors, totalBlocks } = diskDirBytes(disk);
    const used = new Set();
    const freeEntries = [];
    for (let e = 0; e < 64; e++) {
        const en = dir.subarray(e * 32, e * 32 + 32);
        if (en[0] === 0xE5) { freeEntries.push(e); continue; }
        const enBase = Buffer.from(en.slice(1, 9)).toString('latin1');
        const enExt = Buffer.from(en.slice(9, 12)).toString('latin1');
        // Un fichier du même nom est écrasé : on libère ses blocs.
        if (enBase.padEnd(8, ' ') === base && enExt.padEnd(3, ' ') === ext) {
            en.fill(0xE5);
            freeEntries.push(e);
            continue;
        }
        for (let i = 16; i < 32; i++) if (en[i] !== 0) used.add(en[i]);
    }
    freeEntries.sort((a, b) => a - b);
    const blocksNeeded = Math.ceil(totalLength / DSK_BLOCK_SIZE);
    const extentsNeeded = Math.ceil(blocksNeeded / 16);
    if (extentsNeeded > freeEntries.length) fail(`--dsk-put : pas assez d'entrées de répertoire libres (${freeEntries.length} pour ${extentsNeeded})`);
    const freeBlocks = [];
    for (let b = 2; b < totalBlocks; b++) if (!used.has(b)) freeBlocks.push(b);
    if (blocksNeeded > freeBlocks.length) fail(`--dsk-put : pas assez de place sur la disquette (${blocksNeeded} blocs nécessaires, ${freeBlocks.length} libres)`);
    const allocated = freeBlocks.slice(0, blocksNeeded);
    // Écrit les données dans les blocs alloués (1 Ko = 2 secteurs de 512 octets).
    for (let bi = 0; bi < blocksNeeded; bi++) {
        const block = allocated[bi];
        const sec0 = sectors[block * 2];
        const sec1 = sectors[block * 2 + 1];
        if (!sec0 || !sec1 || !sec0.data[0] || !sec1.data[0]) fail(`--dsk-put : bloc ${block} absent de la disquette`);
        for (let k = 0; k < 1024; k++) {
            const pos = bi * 1024 + k;
            let v = 0x00;
            if (pos < totalLength) {
                if (headerBytes && pos < 128) v = headerBytes[pos];
                else v = read8((addr + pos - (headerBytes ? 128 : 0)) & 0xFFFF);
            }
            const sec = k < 512 ? sec0 : sec1;
            sec.data[0][k & 511] = v;
        }
    }
    // Entrées de répertoire : un extent = 16 blocs max, 128 enregistrements de 128 octets.
    for (let e = 0; e < extentsNeeded; e++) {
        const slot = freeEntries[e];
        const en = dir.subarray(slot * 32, slot * 32 + 32);
        en.fill(0);
        en[0] = 0;
        for (let i = 0; i < 8; i++) en[1 + i] = base.charCodeAt(i);
        for (let i = 0; i < 3; i++) en[9 + i] = ext.charCodeAt(i);
        en[12] = e;
        en[13] = 0;
        en[14] = 0;
        const chunkBlocks = allocated.slice(e * 16, e * 16 + 16);
        const chunkBytes = Math.max(0, Math.min(16384, totalLength - e * 16384));
        en[15] = Math.min(128, Math.ceil(chunkBytes / 128));
        for (let i = 0; i < chunkBlocks.length; i++) en[16 + i] = chunkBlocks[i];
    }
    for (let i = 0; i < 4; i++) sectors[i].data[0].set(dir.subarray(i * 512, i * 512 + 512));
    drive.isDirty = true;
    if (jsonMode) {
        out(JSON.stringify({
            type: 'dskPut', drive: letter, name: display, address: addr, length,
            execAddress: withHeader ? exec : null, header: withHeader, blocks: blocksNeeded,
        }));
    } else {
        log(`[dsk-put] ${display} : ${length} octets depuis ${hex(addr)}${headerBytes ? ` + en-tête AMSDOS (exec ${hex(exec)})` : ''} → lecteur ${letter} (${blocksNeeded} bloc(s))`);
    }
}

// ---------------------------------------------------------------------------
//  Captures : PPM/PNG, sprites, audio WAV
// ---------------------------------------------------------------------------

function argbComponents(v) {
    return [v & 255, (v >>> 8) & 255, (v >>> 16) & 255];
}

function writePPM(file, w, h, rgb) {
    const header = Buffer.from(`P6\n${w} ${h}\n255\n`);
    fs.mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
    fs.writeFileSync(file, Buffer.concat([header, rgb]));
}

let CRC32_TABLE = null;
function crc32(buf) {
    if (!CRC32_TABLE) {
        CRC32_TABLE = new Uint32Array(256);
        for (let n = 0; n < 256; n++) {
            let c = n;
            for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
            CRC32_TABLE[n] = c >>> 0;
        }
    }
    let c = 0xFFFFFFFF;
    for (let i = 0; i < buf.length; i++) c = CRC32_TABLE[(c ^ buf[i]) & 0xFF] ^ (c >>> 8);
    return (c ^ 0xFFFFFFFF) >>> 0;
}

function pngChunk(type, data) {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length, 0);
    const t = Buffer.from(type, 'ascii');
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(Buffer.concat([t, data])), 0);
    return Buffer.concat([len, t, data, crc]);
}

function buildPNG(w, h, rgb) {
    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(w, 0);
    ihdr.writeUInt32BE(h, 4);
    ihdr[8] = 8; // 8 bits par canal
    ihdr[9] = 2; // RGB
    ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
    const raw = Buffer.alloc(h * (1 + w * 3));
    for (let y = 0; y < h; y++) {
        const o = y * (1 + w * 3);
        raw[o] = 0; // filtre None
        rgb.copy(raw, o + 1, y * w * 3, (y + 1) * w * 3);
    }
    return Buffer.concat([
        Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]),
        pngChunk('IHDR', ihdr),
        pngChunk('IDAT', zlib.deflateSync(raw, { level: 6 })),
        pngChunk('IEND', Buffer.alloc(0)),
    ]);
}

function writePNG(file, w, h, rgb) {
    const png = buildPNG(w, h, rgb);
    fs.mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
    fs.writeFileSync(file, png);
}

function screenHashInfo() {
    const buf = Video_Hardware.pixelBuffer32;
    const stride = Video_Hardware.width;
    const w = stride - 15;
    const h = Video_Hardware.height;
    const rgb = Buffer.alloc(w * h * 3);
    for (let j = 0; j < h; j++) {
        for (let i = 0; i < w; i++) {
            const v = buf[j * stride + (i + 15)];
            const o = (j * w + i) * 3;
            rgb[o] = v & 255;
            rgb[o + 1] = (v >>> 8) & 255;
            rgb[o + 2] = (v >>> 16) & 255;
        }
    }
    let empty = true;
    const r0 = rgb[0], g0 = rgb[1], b0 = rgb[2];
    for (let i = 3; i < rgb.length; i += 3) {
        if (rgb[i] !== r0 || rgb[i + 1] !== g0 || rgb[i + 2] !== b0) { empty = false; break; }
    }
    const crc = crc32(rgb);
    return { crc32: crc, crc32Hex: hex(crc, 8), empty, width: w, height: h };
}

function saveScreenshot(file, crop) {
    const buf = Video_Hardware.pixelBuffer32;
    const stride = Video_Hardware.width;
    const fullW = Video_Hardware.width - 15; // colonnes 15..782 = 768 px visibles
    const fullH = Video_Hardware.height;

    let x = 0, y = 0, w = fullW, h = fullH;
    if (crop) {
        x = crop.x; y = crop.y; w = crop.w; h = crop.h;
        if (w <= 0 || h <= 0) fail(`--screenshot : dimensions invalides ${w}x${h}`);
        if (x < 0 || y < 0 || x + w > fullW || y + h > fullH) {
            fail(`--screenshot : zone ${x},${y},${w},${h} hors de l'écran ${fullW}x${fullH}`);
        }
    }

    const rgb = Buffer.alloc(w * h * 3);
    for (let j = 0; j < h; j++) {
        for (let i = 0; i < w; i++) {
            const v = buf[(y + j) * stride + (x + i + 15)];
            const o = (j * w + i) * 3;
            rgb[o] = v & 255;
            rgb[o + 1] = (v >>> 8) & 255;
            rgb[o + 2] = (v >>> 16) & 255;
        }
    }
    const crc = crc32(rgb);
    let empty = true;
    for (let i = 3; i < rgb.length; i += 3) {
        if (rgb[i] !== rgb[0] || rgb[i + 1] !== rgb[1] || rgb[i + 2] !== rgb[2]) { empty = false; break; }
    }
    const png = /\.png$/i.test(file);
    if (png) writePNG(file, w, h, rgb);
    else writePPM(file, w, h, rgb);
    if (jsonMode) {
        out(JSON.stringify({
            type: 'screenshot', file, width: w, height: h, format: png ? 'PNG' : 'PPM',
            crc32: crc, crc32Hex: hex(crc, 8), empty,
        }));
    } else {
        out(`[screenshot] ${file} (${w}x${h}, ${png ? 'PNG' : 'PPM'})`);
    }
}

function saveSprites(prefix) {
    const pal = Video_Hardware.hwPalette;
    const active = [];
    const report = [];
    const files = [];

    for (let i = 0; i < PriManager.id.length; i++) {
        const s = PriManager.id[i];
        if (!s.magX || !s.magY) continue;
        active.push(i);

        const sx = s.magX === 1 ? 1 : s.magX === 2 ? 2 : 4;
        const sy = s.magY === 1 ? 1 : s.magY === 2 ? 2 : 4;
        const w = 16 * sx, h = 16 * sy;

        report.push(`# Sprite ${i} : x=${s.x} y=${s.y} magX=${s.magX} (x${sx}) magY=${s.magY} (x${sy})`);
        for (let row = 0; row < 16; row++) {
            let line = '';
            for (let col = 0; col < 16; col++) {
                const pen = s.priBuffer[row * 16 + col] & 0x0F;
                line += pen === 0 ? '.' : '0123456789ABCDEF'[pen];
            }
            report.push(line);
        }
        report.push('');

        const rgb = Buffer.alloc(w * h * 3);
        for (let row = 0; row < 16; row++) {
            for (let col = 0; col < 16; col++) {
                const pen = s.priBuffer[row * 16 + col] & 0x0F;
                if (pen === 0) continue; // transparent -> noir
                const [r, g, b] = argbComponents(pal[16 + pen]);
                for (let dy = 0; dy < sy; dy++) {
                    for (let dx = 0; dx < sx; dx++) {
                        const o = ((row * sy + dy) * w + (col * sx + dx)) * 3;
                        rgb[o] = r; rgb[o + 1] = g; rgb[o + 2] = b;
                    }
                }
            }
        }
        const file = `${prefix}-sprite${i}.ppm`;
        writePPM(file, w, h, rgb);
        files.push(file);
    }

    fs.mkdirSync(path.dirname(path.resolve(`${prefix}.txt`)), { recursive: true });
    const header = active.length
        ? `# ${active.length} sprite(s) ASIC actif(s) — ${new Date().toISOString()}\n\n`
        : `# aucun sprite ASIC actif — ${new Date().toISOString()}\n`;
    fs.writeFileSync(`${prefix}.txt`, header + report.join('\n') + '\n');
    files.unshift(`${prefix}.txt`);

    if (jsonMode) {
        out(JSON.stringify({ type: 'sprites', prefix, count: active.length, indices: active, files }));
    } else {
        out(`[sprites] ${prefix}.txt`
            + (active.length ? ` + ${active.length} image(s) ${prefix}-spriteN.ppm` : ' (aucun sprite ASIC actif)'));
    }
}

function saveAudio(file, seconds) {
    if (seconds <= 0) fail('--audio : durée invalide');
    const SR = 44100;
    const samples = []; // flottants entrelacés L/R
    let total = 0;

    // Branche Audio_Output sur un faux nœud AudioWorklet pour capter les
    // échantillons au lieu de les envoyer à un haut-parleur.
    const saved = {
        isInitialized: Audio_Output.isInitialized,
        node: Audio_Output.audioWorkletNode,
        queue: Audio_Output._queue,
        thr: Audio_Output._smpThr,
        k: Audio_Output.k,
        stereo: Audio_Output.stereo,
        sound: Config_Manager.soundEnabled,
    };

    Audio_Output.isInitialized = true;
    Audio_Output._smpThr = 1_000_000 / SR;
    Audio_Output._queue = new Float32Array(Audio_Output._FLUSH_SIZE);
    Audio_Output._qIdx = 0;
    Audio_Output._smpAcc = 0;
    Audio_Output._mixL = Audio_Output._mixR = 0;
    Audio_Output.stereo = false;
    Audio_Output.k = typeof Config_Manager.volume === 'number' ? Config_Manager.volume : 0.75;
    Audio_Output.audioWorkletNode = {
        port: {
            postMessage(msg) {
                if (msg && msg.type === 1 && msg.data) {
                    for (let i = 0; i < msg.data.length; i++) samples.push(msg.data[i]);
                    total += msg.data.length;
                }
            },
        },
    };
    Audio_Output.reset();
    Config_Manager.soundEnabled = true;

    try {
        runTicks(Math.round(seconds * TICKS_PER_SECOND));
        // Vide le reste du tampon de sortie (non encore envoyé au worklet).
        if (Audio_Output._qIdx > 0) {
            for (let i = 0; i < Audio_Output._qIdx; i++) samples.push(Audio_Output._queue[i]);
            total += Audio_Output._qIdx;
        }
    } finally {
        Config_Manager.soundEnabled = saved.sound;
        Audio_Output.isInitialized = saved.isInitialized;
        Audio_Output.audioWorkletNode = saved.node;
        Audio_Output._queue = saved.queue;
        Audio_Output._smpThr = saved.thr;
        Audio_Output.k = saved.k;
        Audio_Output.stereo = saved.stereo;
        Audio_Output.reset();
    }

    const frames = Math.floor(total / 2);
    const dataBytes = frames * 4; // 16 bits, 2 canaux
    const wav = Buffer.alloc(44 + dataBytes);
    wav.write('RIFF', 0);
    wav.writeUInt32LE(36 + dataBytes, 4);
    wav.write('WAVE', 8);
    wav.write('fmt ', 12);
    wav.writeUInt32LE(16, 16);
    wav.writeUInt16LE(1, 20);      // PCM
    wav.writeUInt16LE(2, 22);      // stéréo
    wav.writeUInt32LE(SR, 24);
    wav.writeUInt32LE(SR * 4, 28); // octets par seconde
    wav.writeUInt16LE(4, 32);      // alignement
    wav.writeUInt16LE(16, 34);     // bits par échantillon
    wav.write('data', 36);
    wav.writeUInt32LE(dataBytes, 40);

    let peak = 0;
    for (let i = 0; i < frames; i++) {
        let l = samples[i * 2] || 0;
        let r = samples[i * 2 + 1] || 0;
        peak = Math.max(peak, Math.abs(l), Math.abs(r));
        l = Math.max(-1, Math.min(1, l));
        r = Math.max(-1, Math.min(1, r));
        wav.writeInt16LE(Math.round(l * 32767), 44 + i * 4);
        wav.writeInt16LE(Math.round(r * 32767), 44 + i * 4 + 2);
    }

    fs.mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
    fs.writeFileSync(file, wav);
    const peakDb = Number((20 * Math.log10(peak || 1e-9)).toFixed(2));
    if (jsonMode) {
        out(JSON.stringify({ type: 'audio', file, frames, seconds: Number((frames / SR).toFixed(4)), sampleRate: SR, peakDb }));
    } else {
        out(`[audio] ${file} — ${frames} trames, ${(frames / SR).toFixed(2)} s à ${SR} Hz, crête ${peakDb.toFixed(1)} dBFS`);
    }
}

function saveYm(file, seconds) {
    if (seconds <= 0) fail('--ym : durée invalide');
    const frames = Math.max(1, Math.round(seconds * 50));
    const FRAME_TICKS = 20000; // 1/50 s à 1 MHz
    const regs = new Uint8Array(frames * 16);
    // Réécrire R13 relance l'enveloppe : le format YM note FF quand la machine ne l'a pas fait.
    const psg = PSG_Sound_AY38910;
    const writeRegister = psg.Write_Register;
    let envWritten = false;
    psg.Write_Register = function (val) {
        if (this.Sel_Reg_Index === 13) envWritten = true;
        return writeRegister.call(this, val);
    };
    try {
        for (let f = 0; f < frames; f++) {
            envWritten = false;
            runTicks(FRAME_TICKS);
            const o = f * 16;
            for (let r = 0; r < 14; r++) regs[o + r] = psg.Regs_Main[r] & 0xFF;
            if (f > 0 && !envWritten) regs[o + 13] = 0xFF;
        }
    } finally {
        psg.Write_Register = writeRegister;
    }
    const head = Buffer.alloc(34);
    head.write('YM5!', 0, 'ascii');
    head.write('LeOnArD!', 4, 'ascii');
    head.writeUInt32BE(frames, 12);
    head.writeUInt32BE(0, 16);          // attributs : non entrelacé
    head.writeUInt16BE(0, 20);          // pas de digidrum
    head.writeUInt32BE(1000000, 22);    // horloge AY du CPC (1 MHz)
    head.writeUInt16BE(50, 26);         // cadence des trames
    head.writeUInt32BE(0, 28);          // boucle au début
    head.writeUInt16BE(0, 32);          // données supplémentaires
    const meta = Buffer.from('cpc-pilote\0cpc-pilote\0Genere par cpc-pilote.mjs\0', 'latin1');
    const end = Buffer.from('End!', 'ascii');
    const outBuf = Buffer.concat([head, meta, Buffer.from(regs), end]);
    fs.mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
    fs.writeFileSync(file, outBuf);
    if (jsonMode) {
        out(JSON.stringify({ type: 'ym', file, frames, seconds: Number((frames / 50).toFixed(4)), clockHz: 1000000 }));
    } else {
        out(`[ym] ${file} — ${frames} trames à 50 Hz (${(frames / 50).toFixed(2)} s), YM5, horloge 1 MHz`);
    }
}

function saveSna(file) {
    const data = SNA_Parser.saveFile();
    if (!data) fail('sauvegarde SNA impossible');
    fs.mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
    fs.writeFileSync(file, data);
    if (jsonMode) out(JSON.stringify({ type: 'save', file, bytes: data.length }));
    else out(`[save] ${file} (${data.length} octets)`);
}

function loadSna(file) {
    const full = path.resolve(process.cwd(), file);
    if (!fs.existsSync(full)) fail(`snapshot introuvable : ${full}`);
    if (Floppy_Drive_A.ledElement) Floppy_Drive_A.ledElement = stubEl();
    SNA_Parser.parseFile(new Uint8Array(fs.readFileSync(full)));
    applyMachineType(Machine_Type);
    if (Machine_Type >= 4 && CRTC_Manager.P) {
        CRTC_Manager.P(CRTC_Type3);
        activeCrtcType = 'type3';
    }
    if (jsonMode) {
        out(JSON.stringify({ type: 'load', file, pc: CPU_Z80.regPC, machine: Machine_Type, tStates: Emulator_Core.tStates }));
    } else {
        out(`[load] ${file} — PC=${hex(CPU_Z80.regPC)} machine=${Machine_Type} T=${Emulator_Core.tStates}`);
    }
}

// ---------------------------------------------------------------------------
//  CPC virtuel dans un fichier : sérialisation de toute la machine
// ---------------------------------------------------------------------------

const STATE_MAGIC = 'CPCSTATE1\n';
const STATE_FORMAT = 'cpc-pilote-state';
const STATE_VERSION = 1;
const TA_CLASSES = {
    Uint8Array, Int8Array, Uint8ClampedArray, Int16Array, Uint16Array,
    Int32Array, Uint32Array, Float32Array, Float64Array,
};

/** Encode une valeur JS (tableau typé en base64, objets simples récursifs). */
function encodeValue(v, seen = new Set()) {
    if (v === null || typeof v === 'number' || typeof v === 'boolean' || typeof v === 'string') return v;
    if (typeof v !== 'object') return null;
    if (ArrayBuffer.isView(v)) {
        if (!TA_CLASSES[v.constructor.name]) return null;
        return {
            __ta: v.constructor.name,
            d: Buffer.from(v.buffer, v.byteOffset, v.byteLength).toString('base64'),
        };
    }
    if (seen.has(v)) return null;
    seen.add(v);
    try {
        if (Array.isArray(v)) {
            return v.map((x) => (typeof x === 'function' || typeof x === 'undefined' ? null : encodeValue(x, seen)));
        }
        const proto = Object.getPrototypeOf(v);
        if (proto !== Object.prototype && proto !== null) return null;
        const out = {};
        for (const k of Object.keys(v)) {
            const x = v[k];
            if (typeof x === 'function' || typeof x === 'undefined') continue;
            out[k] = encodeValue(x, seen);
        }
        return out;
    } finally {
        seen.delete(v);
    }
}

/** Décode récursivement un état : reconstruit les tableaux typés. */
function decodeValue(v) {
    if (Array.isArray(v)) return v.map(decodeValue);
    if (v && typeof v === 'object') {
        if (typeof v.__ta === 'string') {
            const C = TA_CLASSES[v.__ta];
            if (!C) fail(`type de tableau inconnu dans l'état : ${v.__ta}`);
            const buf = Buffer.from(v.d, 'base64');
            const tmp = new C(buf.buffer, buf.byteOffset, Math.floor(buf.byteLength / C.BYTES_PER_ELEMENT));
            const out = new C(tmp.length);
            out.set(tmp);
            return out;
        }
        const out = {};
        for (const k of Object.keys(v)) out[k] = decodeValue(v[k]);
        return out;
    }
    return v;
}

/** Capture les champs de données d'un objet (liens et fonctions exclus). */
function captureFields(obj, skip = []) {
    const out = {};
    for (const k of Object.keys(obj)) {
        if (skip.includes(k)) continue;
        const v = obj[k];
        if (typeof v === 'function' || typeof v === 'undefined') continue;
        if (Array.isArray(v) && v.some((x) => typeof x === 'function')) continue;
        out[k] = encodeValue(v);
    }
    return out;
}

/** Réinjecte des champs capturés dans l'objet vivant, en préservant ses liens. */
function restoreValue(cur, val) {
    if (val === null || typeof val !== 'object') return val;
    if (ArrayBuffer.isView(val)) {
        if (ArrayBuffer.isView(cur) && cur.constructor === val.constructor && cur.length === val.length) {
            cur.set(val);
            return cur;
        }
        return val;
    }
    if (Array.isArray(val)) {
        if (!Array.isArray(cur)) return val;
        cur.length = val.length;
        for (let i = 0; i < val.length; i++) cur[i] = restoreValue(cur[i], val[i]);
        return cur;
    }
    if (!cur || typeof cur !== 'object' || ArrayBuffer.isView(cur) || Array.isArray(cur)) return val;
    for (const k of Object.keys(val)) cur[k] = restoreValue(cur[k], val[k]);
    return cur;
}

function applyFields(target, data) {
    if (!data || typeof data !== 'object') return;
    for (const k of Object.keys(data)) target[k] = restoreValue(target[k], data[k]);
}

function captureRom() {
    const m = ROM_Manager;
    return {
        lowerRom: [...m.lowerRom.entries()].map(([slot, data]) => [slot, encodeValue(data)]),
        upperRoms: encodeValue(m.upperRoms),
        currentLowerRom: encodeValue(m.currentLowerRom),
        currentUpperRom: encodeValue(m.currentUpperRom),
        selectedUpperRom: m.selectedUpperRom,
        upperRomEnabled: m.upperRomEnabled,
        lowerRomEnabled: m.lowerRomEnabled,
        romMapping: m.romMapping,
        asicRamEnabled: m.asicRamEnabled,
        asicRomSelect: m.asicRomSelect,
        configRegister: m.configRegister,
    };
}

function restoreRom(rom) {
    const m = ROM_Manager;
    m.lowerRom.clear();
    for (const [slot, data] of rom.lowerRom || []) m.lowerRom.set(slot, data);
    for (let i = 0; i < m.upperRoms.length; i++) {
        m.upperRoms[i] = rom.upperRoms && rom.upperRoms[i] ? rom.upperRoms[i] : null;
    }
    m.currentLowerRom = rom.currentLowerRom || null;
    m.currentUpperRom = rom.currentUpperRom || null;
    m.selectedUpperRom = rom.selectedUpperRom;
    m.upperRomEnabled = rom.upperRomEnabled;
    m.lowerRomEnabled = rom.lowerRomEnabled;
    m.romMapping = rom.romMapping;
    m.asicRamEnabled = rom.asicRamEnabled;
    m.asicRomSelect = rom.asicRomSelect;
    m.configRegister = rom.configRegister;
    m.refreshPageTables();
}

const FDC_STATE_KEYS = [
    'st0', 'st1', 'st2', 'selectedHead', 'selectedDrive', 'nonDmaMode',
    'headLoadTime', 'headUnloadTime', 'stepRate', 'bytesToRead', 'fdc_sk',
    'fdc_mfm', 'fdc_mt', 'debugMessage', 'fdcBufferIndex', 'isDeletedData',
    'motorOn', 'fdcPhase', 'driveState', 'dataRegister', 'nextByteAt',
    'seekBusy', 'seekTarget', 'seekBusyUntil', 'gapTicks', 'writeStartTicks',
    'cmdBuffer', 'resBuffer', 'currentTrackData', 'currentSectorData',
];

function captureFdc() {
    const F = Floppy_Controller_FDC;
    const fields = {};
    for (const k of FDC_STATE_KEYS) fields[k] = encodeValue(F[k]);
    let commandKey = null;
    if (F.fdcCurrentCommand) {
        for (const k of Object.keys(F)) {
            if (k !== 'fdcCurrentCommand' && F[k] === F.fdcCurrentCommand) { commandKey = k; break; }
        }
    }
    return { fields, commandKey, activeDrive: F.activeDrive ? F.activeDrive.name : null };
}

function restoreFdc(fdc) {
    const F = Floppy_Controller_FDC;
    applyFields(F, fdc.fields);
    F.fdcCurrentCommand = fdc.commandKey ? (F[fdc.commandKey] || null) : null;
    F.activeDrive = fdc.activeDrive === 'driveb' ? Floppy_Drive_B
        : fdc.activeDrive === 'drivea' ? Floppy_Drive_A : null;
}

const DRIVE_STATE_KEYS = [
    'diskImage', 'trackId', 'currentSectorIdx', 'MediaIn', 'ready',
    'writeProtected', 'activityLed', 'fileName', 'isDirty',
];

function captureDrive(drive) {
    const out = {};
    for (const k of DRIVE_STATE_KEYS) out[k] = encodeValue(drive[k]);
    return out;
}

/** Rattache la piste/secteur courants du FDC aux objets de la disquette restaurée. */
function rebindFdcToDisk() {
    const F = Floppy_Controller_FDC;
    const drive = F.activeDrive;
    const img = drive && drive.diskImage;
    if (!img || !F.currentTrackData || !Array.isArray(img.trackData)) return;
    const tr = F.currentTrackData;
    let found = null;
    for (const sides of img.trackData) {
        if (!Array.isArray(sides)) continue;
        for (const t of sides) {
            if (t && t.trackNumber === tr.trackNumber && t.sideNumber === tr.sideNumber) { found = t; break; }
        }
        if (found) break;
    }
    if (!found) return;
    F.currentTrackData = found;
    const cs = F.currentSectorData;
    if (cs && Array.isArray(found.sectors)) {
        const match = found.sectors.find((s) => s && s.trackId === cs.trackId
            && s.sideId === cs.sideId && s.id === cs.id && s.readOffset === cs.readOffset);
        if (match) F.currentSectorData = match;
    }
}

function captureKeyboard() {
    const kb = CPC_INPUT.keyboard;
    return {
        matrix: encodeValue(kb.matrix),
        layout: kb.layout,
        modifiers: encodeValue(kb.modifiers),
        pressedPositions: [...kb._pressedPositions.entries()]
            .map(([code, pos]) => [code, pos.map((p) => ({ line: p.line, bit: p.bit }))]),
        autoType: encodeValue(CPC_INPUT.autoType.getState()),
    };
}

function restoreKeyboard(kb) {
    const K = CPC_INPUT.keyboard;
    K.setLayout(kb.layout);
    K.matrix.set(kb.matrix);
    for (const name of Object.keys(K.modifiers)) K.modifiers[name] = !!kb.modifiers[name];
    K._pressedPositions.clear();
    for (const [code, pos] of kb.pressedPositions || []) {
        K._pressedPositions.set(code, pos.map((p) => ({ line: p.line, bit: p.bit })));
    }
    CPC_INPUT.autoType.setState(kb.autoType);
}

function captureState(config) {
    return {
        format: STATE_FORMAT,
        version: STATE_VERSION,
        savedAt: new Date().toISOString(),
        machine: {
            rom: config.rom,
            layout: CPC_INPUT.keyboard.layout,
            machine: config.machine,
            crtc: config.crtc || activeCrtcType,
            cpr: config.cpr || null,
            joystick: config.joystick !== false,
            ramKB: config.ramKB || 128,
        },
        tStates: Emulator_Core.tStates,
        cpu: captureFields(CPU_Z80, [
            '_ga', 'regBuffer', 'r16', 'altBuffer', 'alt16', 'onInstruction', 'trace',
            'historiquePc', 'historiqueTaille', 'historiqueMasque', 'historiqueIdx', 'historiqueRemplis',
            'opcodes', 'opcodesCB', 'opcodesED', 'opcodesDDFD', 'opcodesDDFDCB',
        ]),
        memory: {
            ramData: encodeValue(Memory_Manager.ramData),
            Bank: encodeValue(Memory_Manager.Bank),
            memoryBanks: encodeValue(Memory_Manager.memoryBanks),
            bankingRegister: Memory_Manager.bankingRegister,
        },
        rom: captureRom(),
        crtc: captureFields(CRTC_Manager, ['machineType', 'customReadHandler']),
        palette: captureFields(Palette_Colors, ['machineType', '_crtc', '_dsm', '_vh', '_asic']),
        video: captureFields(Video_Hardware, [
            'machineType', '_crtc', '_dsm', '_pri', '_palette', 'canvasCtx', 'imageData', 'monitorPalette',
        ]),
        sync: captureFields(Display_Sync_Manager, []),
        asic: captureFields(ASIC_Manager, ['machineType', '_updateAsicUI']),
        dma: captureFields(ASIC_DMA_Controller, ['machineType']),
        pri: captureFields(PriManager, []),
        psg: captureFields(PSG_Sound_AY38910, ['_bus', '_ppi']),
        ppi: captureFields(PPI_8255, ['machineType']),
        fdc: captureFdc(),
        drives: { A: captureDrive(Floppy_Drive_A), B: captureDrive(Floppy_Drive_B) },
        keyboard: captureKeyboard(),
        inputExpansion: captureFields(CPC_INPUT.inputExpansion, []),
        heldKeys: [...heldKeys.keys()],
        breakpoints: encodeValue(savedBps),
    };
}

function applyState(rawState) {
    if (!rawState || rawState.format !== STATE_FORMAT || rawState.version !== STATE_VERSION) {
        fail('fichier d\'état CPC invalide ou version non prise en charge');
    }
    const s = decodeValue(rawState);
    applyFields(Memory_Manager, s.memory);
    restoreRom(s.rom);
    applyFields(CRTC_Manager, s.crtc);
    applyFields(Palette_Colors, s.palette);
    applyFields(Video_Hardware, s.video);
    applyFields(Display_Sync_Manager, s.sync);
    applyFields(ASIC_Manager, s.asic);
    applyFields(ASIC_DMA_Controller, s.dma);
    applyFields(PriManager, s.pri);
    applyFields(PSG_Sound_AY38910, s.psg);
    applyFields(PPI_8255, s.ppi);
    restoreFdc(s.fdc);
    applyFields(Floppy_Drive_A, s.drives.A);
    applyFields(Floppy_Drive_B, s.drives.B);
    rebindFdcToDisk();
    restoreKeyboard(s.keyboard);
    applyFields(CPC_INPUT.inputExpansion, s.inputExpansion);
    heldKeys.clear();
    for (const name of s.heldKeys || []) heldKeys.set(name, resolveKey(name));
    applyFields(CPU_Z80, s.cpu);
    Emulator_Core.tStates = s.tStates;
    Config_Manager.monitorPalette = Video_Hardware.paletteColor;
    savedBps = Array.isArray(s.breakpoints) ? s.breakpoints : [];
}

function saveStateFile(file, state) {
    const json = JSON.stringify(state);
    const packed = zlib.gzipSync(Buffer.from(json, 'utf8'));
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, Buffer.concat([Buffer.from(STATE_MAGIC, 'utf8'), packed]));
    fs.renameSync(tmp, file);
}

function readStateFile(file) {
    const buf = fs.readFileSync(file);
    const magic = Buffer.from(STATE_MAGIC, 'utf8');
    if (buf.length < magic.length || !buf.subarray(0, magic.length).equals(magic)) {
        fail(`${file} n'est pas un état CPC virtuel (créé par --cpc)`);
    }
    try {
        return JSON.parse(zlib.gunzipSync(buf.subarray(magic.length)).toString('utf8'));
    } catch (e) {
        fail(`état CPC illisible (${file}) : ${e.message}`);
    }
}

// ---------------------------------------------------------------------------
//  Démarrage et déroulé du scénario
// ---------------------------------------------------------------------------

let stateFilePath = null;
let loadedState = null;
let bootConfig = currentConfig();

if (fileOpts.path) {
    stateFilePath = path.resolve(process.cwd(), fileOpts.path);
    if (fs.existsSync(stateFilePath) && !fileOpts.forceNew) {
        loadedState = readStateFile(stateFilePath);
        bootConfig = normalizeConfig(loadedState.machine);
        if (explicitMachineOpts.size > 0) {
            console.error(`[cpc-pilote] options machine ignorées (${[...explicitMachineOpts].join(', ')}) : `
                + `l'état ${fileOpts.path} fixe déjà la machine.`);
        }
    } else if (fileOpts.forceNew && fs.existsSync(stateFilePath)) {
        loadedState = null;
    }
}

boot(bootConfig, { tolerateMissingCart: !!loadedState });

if (loadedState) {
    applyState(loadedState);
    const t = Emulator_Core.tStates;
    log(`[cpc] machine chargée : ${fileOpts.path} — CPC ${bootConfig.machine === 'plus' ? '+' : '6128'}`
        + ` · ${(t / TICKS_PER_SECOND).toFixed(2)} s · PC=${hex(CPU_Z80.regPC)}`
        + (Floppy_Drive_A.MediaIn ? ` · A: ${Floppy_Drive_A.fileName}` : ''));
} else if (stateFilePath) {
    log(`[cpc] nouvelle machine : ${fileOpts.path} — CPC ${bootConfig.machine === 'plus' ? '+' : '6128'}`);
}
interfaceEngineReady = true;
screenActive = !!(await screenDaemonStatus());
if (screenActive) {
    const c = await screenHttp('GET', '/__video/control', null, 400);
    if (c && c.json) {
        if (Number.isFinite(c.json.stopSeq)) screenStopSeq = c.json.stopSeq;
        if (Number.isFinite(c.json.keySeq)) screenKeySeq = c.json.keySeq;
    }
    await pushScreen({ message: 'prêt' });
}
if (screenActive) startScreenAudio();
interfacePacing.enabled = !!interfaceHandle || screenActive;

for (const action of actions) {
    // Après un arrêt par F5, on laisse passer --replay-save : la partie jouée est gardée.
    if (screenAborted && action.type !== 'replaySave' && action.type !== 'scenarioSave') break;
    switch (action.type) {
        case 'dsk': {
            const drive = action.drive === 'B' ? Floppy_Drive_B : Floppy_Drive_A;
            insertDisk(action.file, drive);
            if (drive === Floppy_Drive_B) Floppy_Drive_B.ready = true;
            log(`[dsk] lecteur ${action.drive} : ${path.basename(action.file)}`);
            break;
        }

        case 'dskNew':
            doDskNew(action.file, action.drive);
            break;

        case 'dskList':
            doDskList(action.drive);
            break;

        case 'dskSave':
            doDskSave(action.file, action.drive);
            break;

        case 'dskPut':
            doDskPut(action.drive, action.name, action.addr, action.length, action.header, action.execAddr);
            break;

        case 'loadBin':
            doLoadBin(action);
            break;

        case 'saveBin':
            doSaveBin(action);
            break;

        case 'bpAdd':
            savedBps.push(action.bp);
            if (jsonMode) out(JSON.stringify({ type: 'bpAdd', index: savedBps.length - 1, breakpoint: action.bp }));
            else log(`[bp] ajouté #${savedBps.length - 1} : ${action.bp.label}`);
            break;

        case 'bpList':
            if (jsonMode) {
                out(JSON.stringify({ type: 'bpList', breakpoints: savedBps.map((bp, i) => ({ index: i, ...bp })) }));
            } else if (savedBps.length === 0) out('[bp] aucun point d\'arrêt permanent');
            else {
                out(`[bp] ${savedBps.length} point(s) d'arrêt permanent(s) :`);
                savedBps.forEach((bp, i) => out(`  #${i} ${bp.label}`));
            }
            break;

        case 'bpDel': {
            let removed = 0;
            for (const idx of [...action.idxs].sort((a, b) => b - a)) {
                if (idx >= savedBps.length) { console.error(`[cpc-pilote] --bp-del : index ${idx} inexistant`); continue; }
                savedBps.splice(idx, 1);
                removed++;
            }
            if (jsonMode) out(JSON.stringify({ type: 'bpDel', removed, remaining: savedBps.length }));
            else log(`[bp] ${removed} point(s) d'arrêt supprimé(s)`);
            break;
        }

        case 'bpClear':
            savedBps = [];
            if (jsonMode) out(JSON.stringify({ type: 'bpClear', remaining: 0 }));
            else log('[bp] tous les points d\'arrêt permanents supprimés');
            break;

        case 'jmp': {
            const old = CPU_Z80.regPC;
            CPU_Z80.regPC = action.addr;
            log(`[jmp] PC=${hex(old)} → ${hex(CPU_Z80.regPC)}`);
            break;
        }

        case 'regs':
            printRegs();
            break;

        case 'setReg': {
            const old = readReg(action.reg);
            writeReg(action.reg, action.value);
            const width = REG_16.includes(action.reg) || REG_ALT16.includes(action.reg) ? 4 : 2;
            log(`[reg] ${action.reg}=${hex(action.value & (width === 4 ? 0xFFFF : 0xFF), width)} (était ${hex(old, width)})`);
            break;
        }

        case 'peek': {
            if (action.addr + action.count > 0x10000) fail(`--peek : la plage dépasse 64 Ko (${hex(action.addr)}:${action.count})`);
            if (jsonMode) {
                const bytes = [];
                for (let i = 0; i < action.count; i++) bytes.push(read8(action.addr + i));
                out(JSON.stringify({
                    type: 'peek', address: action.addr, addressHex: hex(action.addr),
                    addressSymbol: symbolFor(action.addr) || null,
                    count: action.count, bytes,
                    hex: bytes.map((b) => hex(b, 2)).join(' '),
                }));
            } else {
                out(`[peek] ${hex(action.addr)}:${action.count} octet(s)`);
                printHexDump(action.addr, action.count, read8);
            }
            break;
        }

        case 'poke':
            doPoke(action.lo, action.hi, action.values, action.fill, (a, v) => ROM_Manager.writeMemory(a, v), 'poke');
            break;

        case 'physPeek':
            doPhysPeek(action);
            break;

        case 'physPoke': {
            const max = ramBytes();
            if (action.fill && action.hi >= max) fail('--poke-phys : plage hors de la RAM physique');
            if (!action.fill && action.lo + action.values.length > max) fail('--poke-phys : plage hors de la RAM physique');
            doPoke(action.lo, action.hi, action.values, action.fill, writePhys, 'poke-phys', 'physPoke');
            break;
        }

        case 'asicPeek':
            printAsicRam(action.addr, action.count);
            break;

        case 'asicPoke':
            if (action.fill && action.hi >= 0x3000) fail('--asic-poke : plage hors de l\'espace ASIC');
            if (!action.fill && action.lo + action.values.length > 0x3000) fail('--asic-poke : plage hors de l\'espace ASIC');
            doPoke(action.lo, action.hi, action.values, action.fill, (a, v) => ASIC_Manager.write(a, v), 'asic-poke', 'asicPoke');
            break;

        case 'spriteList':
            listSprites();
            break;

        case 'spriteSet': {
            const s = PriManager.id[action.index];
            const changed = [];
            for (const [k, v] of Object.entries(action.fields)) {
                if (k === 'x') { s.x = v & 0x3FF; changed.push(`x=${hex(s.x)}`); }
                else if (k === 'y') { s.y = v & 0x3FF; changed.push(`y=${hex(s.y)}`); }
                else if (k === 'magx') { s.magX = v & 3; changed.push(`magX=${s.magX}`); }
                else if (k === 'magy') { s.magY = v & 3; changed.push(`magY=${s.magY}`); }
            }
            log(`[sprite] #${action.index} ${changed.join(' ')}`);
            break;
        }

        case 'ym':
            saveYm(path.resolve(process.cwd(), action.file), action.seconds);
            break;

        case 'run':
            await executeRun(action);
            if (screenAborted) {
                log('[screen] simulation arrêtée (F5) — commande interrompue');
                break;
            }
            break;

        case 'step': {
            for (let i = 0; i < action.count; i++) { replayTick(); CPU_Z80.exec(); }
            const ins = Z80Disassembler.decoderUne((a) => read8(a), CPU_Z80.regPC);
            log(`[step] ${action.count} instruction(s) → PC=${hex(CPU_Z80.regPC)}  ${ins.texte}`);
            break;
        }

        case 'type': {
            CPC_INPUT.keyboard.typeString(action.text);
            const shown = action.text.replace(/\r/g, '\\r').replace(/\n/g, '\\n');
            log(`[type] « ${shown} » (${CPC_INPUT.keyboard.isAutotyping() ? 'en file' : 'rien à taper'})`);
            break;
        }

        case 'key': {
            flushAutoType();
            keyTap(action.name, action.holdMs);
            log(`[key] ${action.name} ${action.holdMs} ms → PC=${hex(CPU_Z80.regPC)}`);
            break;
        }

        case 'keydown': {
            flushAutoType();
            keyDown(action.name);
            log(`[keydown] ${action.name}`);
            break;
        }

        case 'keyup': {
            keyUp(action.name);
            log(`[keyup] ${action.name}`);
            break;
        }

        case 'scenarioSteps': {
            const total = action.steps.length;
            for (let n = 0; n < total; n++) {
                const st = action.steps[n];
                const cur = Video_Hardware.frameCounter;
                if (st.frame > cur) {
                    await executeRun({ type: 'run', label: 'frames', frames: st.frame - cur, bps: [], quiet: true });
                    if (screenAborted) break;
                } else if (st.frame < cur && n === 0) {
                    log(`[scenario] trame ${st.frame} déjà passée (trame ${cur}) : appliquée aussitôt`);
                }
                if (st.action === 'keydown') {
                    flushAutoType();
                    keyDown(st.key);
                } else {
                    keyUp(st.key);
                }
                log(`[scenario] trame ${Video_Hardware.frameCounter} · ${st.action} ${st.key} · ${n + 1}/${total} → PC=${hex(CPU_Z80.regPC)}`);
            }
            if (action.after > 0 && !screenAborted) {
                await executeRun({ type: 'run', label: 'frames', frames: action.after, bps: [], quiet: true });
            }
            const frameNow = Video_Hardware.frameCounter;
            log(`[scenario] fin : trame ${frameNow} · T=${Emulator_Core.tStates} · PC=${hex(CPU_Z80.regPC)}`);
            if (jsonMode) {
                out(JSON.stringify({
                    type: 'scenario',
                    keys: total,
                    frame: frameNow,
                    tStates: Emulator_Core.tStates,
                    seconds: Number((Emulator_Core.tStates / TICKS_PER_SECOND).toFixed(6)),
                    pc: CPU_Z80.regPC,
                    pcHex: hex(CPU_Z80.regPC),
                    screen: screenHashInfo(),
                }));
            }
            break;
        }

        case 'replayLoad': {
            const result = replayLoadFile(action.file, action.autoplay);
            if (jsonMode) {
                out(JSON.stringify({ type: action.autoplay ? 'replay' : 'replayLoad', ...result }));
            } else if (action.autoplay) {
                log(`[replay] ${action.file} chargé et relecture lancée — ${result.events} entrée(s), ${result.durationSeconds.toFixed(2)} s`);
            } else {
                log(`[replay] ${action.file} chargé — ${result.events} entrée(s), ${result.durationSeconds.toFixed(2)} s`);
            }
            break;
        }

        case 'replayPlay': {
            startReplayPlayback();
            const info = replayInfoData();
            if (jsonMode) out(JSON.stringify({ type: 'replayPlay', ...info }));
            else log(`[replay] relecture lancée — ${info.events} entrée(s), ${info.durationSeconds.toFixed(2)} s`);
            break;
        }

        case 'replayStop': {
            const R = replayApi();
            if (R.state === 'recording') R.stopRecording();
            else if (R.state === 'replaying') R.stopReplay();
            const info = replayInfoData();
            if (jsonMode) out(JSON.stringify({ type: 'replayStop', ...info }));
            else log(`[replay] arrêté — ${info.events} entrée(s), ${info.durationSeconds.toFixed(2)} s`);
            break;
        }

        case 'replayRecord': {
            replayApi().startRecording();
            const info = replayInfoData();
            if (jsonMode) out(JSON.stringify({ type: 'replayRecord', ...info }));
            else log('[replay] enregistrement démarré');
            break;
        }

        case 'replaySave': {
            const result = replaySaveFile(action.file);
            if (jsonMode) out(JSON.stringify({ type: 'replaySave', ...result }));
            else log(`[replay] sauvegardé : ${action.file} — ${result.savedEvents} entrée(s), ${result.durationSeconds.toFixed(2)} s`);
            break;
        }

        case 'scenarioSave': {
            const result = scenarioSaveFile(action.file);
            if (jsonMode) out(JSON.stringify({ type: 'scenarioSave', ...result }));
            else log(`[scénario] écrit : ${action.file} — ${result.savedSteps} étape(s), after ${result.after}`);
            break;
        }

        case 'replayInfo': {
            const info = replayInfoData();
            if (jsonMode) out(JSON.stringify({ type: 'replayInfo', ...info }));
            else out(`[replay] état=${info.state} · ${info.events} entrée(s) · ${info.durationSeconds.toFixed(2)} s`
                + `${info.hasSnapshot ? ' · snapshot de départ' : ' · sans snapshot'}`);
            break;
        }

        case 'dump':
            dumpState();
            break;

        case 'screenOn': {
            screenActive = await startScreenDaemon();
            if (!screenActive) fail(`sortie vidéo : serveur local non démarré (port ${screenOpts.port})`);
            interfacePacing.enabled = true;
            const st = await screenDaemonStatus();
            if (st && st.viewer) screenWindowOpened = true; // une fenêtre suit déjà
            openScreenWindow();
            lastPushedFrameSeq = -1; // le démon repart sans image
            await pushScreen({ message: 'sortie vidéo active' });
            log(`[screen] sortie vidéo active sur http://127.0.0.1:${screenOpts.port}/`);
            break;
        }

        case 'screenOff': {
            const r = await screenHttp('POST', '/__video/shutdown', '{}', 800);
            screenActive = false;
            log(r ? '[screen] sortie vidéo arrêtée' : '[screen] aucune sortie vidéo active');
            break;
        }

        case 'screenHash': {
            const info = screenHashInfo();
            if (jsonMode) out(JSON.stringify({ type: 'screenHash', ...info }));
            else out(`[screen-hash] CRC32=${info.crc32Hex} · ${info.empty ? 'écran vide' : 'écran non vide'} (${info.width}x${info.height})`);
            break;
        }

        case 'disasm': {
            const addr = action.addr === null ? CPU_Z80.regPC : action.addr;
            const rows = disasmData(addr, action.count);
            if (jsonMode) {
                out(JSON.stringify({ type: 'disasm', address: addr, addressHex: hex(addr), instructions: rows }));
            } else {
                for (const l of rows) {
                    out(`  ${fmtAddr(l.address)} : ${l.bytes.padEnd(11)} ${l.text}`);
                }
            }
            break;
        }

        case 'screenshot':
            saveScreenshot(path.resolve(process.cwd(), action.file), action.crop);
            break;

        case 'sprites':
            saveSprites(action.prefix);
            break;

        case 'audio':
            saveAudio(path.resolve(process.cwd(), action.file), action.seconds);
            break;

        case 'save':
            saveSna(path.resolve(process.cwd(), action.file));
            break;

        case 'load':
            loadSna(action.file);
            break;

        case 'restart': {
            for (const name of [...heldKeys.keys()]) keyUp(name);
            const keep = [Floppy_Drive_A, Floppy_Drive_B].map((d) => ({
                diskImage: d.diskImage,
                fileName: d.fileName,
                writeProtected: d.writeProtected,
                MediaIn: d.MediaIn,
                isDirty: d.isDirty,
            }));
            boot(bootConfig, { tolerateMissingCart: !!loadedState });
            [Floppy_Drive_A, Floppy_Drive_B].forEach((d, i) => {
                const k = keep[i];
                if (!k.diskImage) return;
                d.diskImage = k.diskImage;
                d.fileName = k.fileName;
                d.writeProtected = k.writeProtected;
                d.MediaIn = true;
                d.ready = true;
                d.isDirty = k.isDirty;
            });
            heldKeys.clear();
            log('[restart] machine redémarrée');
            break;
        }
    }
    if (screenActive && !jsonMode) {
        await pushScreen({ message: screenAborted ? 'simulation arrêtée (F5)' : 'prêt' });
    }
}

if (stateFilePath && !fileOpts.noSave) {
    saveStateFile(stateFilePath, captureState(bootConfig));
    const t = Emulator_Core.tStates;
    log(`[cpc] état enregistré : ${fileOpts.path} — ${(t / TICKS_PER_SECOND).toFixed(2)} s · PC=${hex(CPU_Z80.regPC)}`);
}

if (screenActive) {
    await pushScreen({ message: screenAborted ? 'simulation arrêtée (F5)' : 'prêt' });
}

if (interfaceHandle) {
    interfaceFinished = true;
    await interfaceHandle.waitClosed;
}

if (breakpointMissed) process.exitCode = 2;
