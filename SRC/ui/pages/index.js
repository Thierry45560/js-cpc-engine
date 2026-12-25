/**
 * @file        index.js
 * @description Home page script: dynamic footer year and a random
 *              CPC/Z80/Amstrad quote.
 * @author      Thierry MAIGNAN
 * @project     JS-CPC V2 — Amstrad in your browser
 */

'use strict';

/* Dynamic footer year */
document.getElementById('footer-year').textContent = new Date().getFullYear();

/* 50 random CPC / Z80 / Amstrad quotes */
var PHRASES = [
    '10 PRINT "HELLO, WORLD!" : GOTO 10',
    'RUN"BATMAN.BAS',
    'Le Z80 possède 158 instructions — l\'8080 n\'en avait que 78.',
    'LOAD""',
    'Alan Sugar a vendu ses premiers autoradios à 14 ans depuis son marché.',
    'MODE 0 : 160x200 pixels, 16 couleurs simultanées.',
    'MODE 1 : 320x200 pixels, 4 couleurs simultanées.',
    'MODE 2 : 640x200 pixels, 2 couleurs simultanées.',
    'Le CPC 6128 possède exactement 65 536 octets de RAM utilisateur.',
    'MOVE 200,200 : DRAW 300,300',
    'Le registre alternatif AF\' est invisible mais sauve des cycles.',
    'PRINT HEX$(65535) : \' Résultat : FFFF',
    'DIM A(10) : FOR I=1 TO 10 : A(I)=I*I : NEXT I',
    'La puce AY-3-8912 du CPC génère 3 canaux sonores + 3 canaux bruit.',
    'SOUND 1,200,100,15',
    'Le CPC 464 est sorti en France le 1er juin 1984.',
    'MERGE"BASIC.BAS',
    'Le CPC+ intègre un ASIC capable de gérer des sprites matériels.',
    'INK 0,0 : INK 1,26 : PAPER 0 : PEN 1',
    'Plus de 3 millions de CPC vendus en Europe entre 1984 et 1990.',
    'CALL &BC0E : \' Appel ROM BASIC — lance une commande système.',
    'Le Z80 peut adresser 64 Ko de mémoire directement (bus 16 bits).',
    'Amstrad a racheté Sinclair Research en 1986 pour 5 millions de livres.',
    'POKE &C000, 85 : PEEK(&C000) retourne 85.',
    'Le CPC génère une interruption toutes les 52 lignes de balayage.',
    'OPENIN"DATA.DAT" : LINE INPUT#9, L$ : CLOSEIN',
    'La fréquence d\'horloge du Z80 dans le CPC est de 4 MHz exactement.',
    'BORDER 26 : \' Change la couleur du bord en vert.',
    'Le CPC 6128 dispose de deux banques RAM de 64 Ko commutables.',
    'REM -- JS-CPC V2 : 100% JavaScript, 0 plugin requis.',
    'IX et IY sont les registres d\'index 16 bits exclusifs au Z80.',
    'CHAIN MERGE"PART2.BAS",1000',
    'Le format DSK est un standard d\'image de disquette 3 pouces CPC.',
    'SPEED KEY 50,30 : \' Répétition clavier rapide.',
    'Le CRTC (6845) contrôle la génération vidéo du CPC frame par frame.',
    'CLEAR : \' Réinitialise toutes les variables BASIC.',
    'Amstrad a vendu 1 million de CPC 464 en seulement 6 mois.',
    'RESUME NEXT : \' Reprend l\'exécution après une erreur.',
    'Le bus Z80 est cadencé par le CRTC — le CPU est suspendu pendant l\'accès vidéo.',
    'AFTER 50,1 GOSUB 1000 : \' Timer software CPC BASIC.',
    'La palette complète du CPC propose 27 couleurs uniques.',
    'DEFINT A-Z : \' Force tous les entiers — BASIC plus rapide.',
    'Le CPC 6128 Plus introduit 4096 couleurs via son ASIC.',
    'TAG : TAGOFF : \' Mode texte graphique du CPC.',
    'Le Z80 exécute en moyenne 1 million d\'instructions par seconde à 4 MHz.',
    'SYMBOL AFTER 240 : \' Redéfinit les caractères utilisateur.',
    'Alan Sugar est devenu Lord Sugar par décret royal en 2009.',
    'EVERY 100,2 GOSUB 500 : \' Interruption périodique BASIC.',
    'Le GX4000 est la seule console de jeux produite par Amstrad (1990).',
    'DRAW TO ANGLE 90,100 : \' Tracé relatif en mode Logo.'
];

/* English quotes, used on /en/ (same order, translated where needed) */
var PHRASES_EN = [
    '10 PRINT "HELLO, WORLD!" : GOTO 10',
    'RUN"BATMAN.BAS',
    'The Z80 has 158 instructions — the 8080 had only 78.',
    'LOAD""',
    'Alan Sugar sold his first car radios at 14 from his market stall.',
    'MODE 0: 160x200 pixels, 16 colours at once.',
    'MODE 1: 320x200 pixels, 4 colours at once.',
    'MODE 2: 640x200 pixels, 2 colours at once.',
    'The CPC 6128 has exactly 65,536 bytes of user RAM.',
    'MOVE 200,200 : DRAW 300,300',
    'The alternate AF\' register is invisible but saves precious cycles.',
    'PRINT HEX$(65535) : \' Result: FFFF',
    'DIM A(10) : FOR I=1 TO 10 : A(I)=I*I : NEXT I',
    'The CPC\'s AY-3-8912 chip provides 3 tone channels + 3 noise channels.',
    'SOUND 1,200,100,15',
    'The CPC 464 was released in the UK in June 1984.',
    'MERGE"BASIC.BAS',
    'The CPC+ includes an ASIC able to drive hardware sprites.',
    'INK 0,0 : INK 1,26 : PAPER 0 : PEN 1',
    'More than 3 million CPCs sold in Europe between 1984 and 1990.',
    'CALL &BC0E : \' ROM BASIC call — runs a system command.',
    'The Z80 can address 64 KB of memory directly (16-bit bus).',
    'Amstrad bought Sinclair Research in 1986 for £5 million.',
    'POKE &C000, 85 : PEEK(&C000) returns 85.',
    'The CPC fires an interrupt every 52 scanlines.',
    'OPENIN"DATA.DAT" : LINE INPUT#9, L$ : CLOSEIN',
    'The Z80 clock in the CPC runs at exactly 4 MHz.',
    'BORDER 26 : \' Turns the border green.',
    'The CPC 6128 has two switchable 64 KB RAM banks.',
    'REM -- JS-CPC V2: 100% JavaScript, 0 plugins required.',
    'IX and IY are the 16-bit index registers exclusive to the Z80.',
    'CHAIN MERGE"PART2.BAS",1000',
    'The DSK format is the standard 3-inch CPC disk image.',
    'SPEED KEY 50,30 : \' Fast keyboard repeat.',
    'The CRTC (6845) drives the CPC\'s video generation frame by frame.',
    'CLEAR : \' Resets every BASIC variable.',
    'Amstrad sold 1 million CPC 464s in just 6 months.',
    'RESUME NEXT : \' Resumes execution after an error.',
    'The Z80 bus is clocked by the CRTC — the CPU is paused during video access.',
    'AFTER 50,1 GOSUB 1000 : \' CPC BASIC software timer.',
    'The full CPC palette offers 27 unique colours.',
    'DEFINT A-Z : \' Forces all integers — faster BASIC.',
    'The CPC 6128 Plus introduces 4096 colours through its ASIC.',
    'TAG : TAGOFF : \' The CPC\'s graphic text mode.',
    'The Z80 runs about 1 million instructions per second at 4 MHz.',
    'SYMBOL AFTER 240 : \' Redefines user characters.',
    'Alan Sugar became Lord Sugar by royal decree in 2009.',
    'EVERY 100,2 GOSUB 500 : \' Periodic BASIC interrupt.',
    'The GX4000 is the only games console Amstrad ever produced (1990).',
    'DRAW TO ANGLE 90,100 : \' Relative plotting in Logo mode.'
];

var PHRASES_ES = [
    "10 PRINT \"HELLO, WORLD!\" : GOTO 10",
    "RUN\"BATMAN.BAS",
    "El Z80 tiene 158 instrucciones — el 8080 solo tenía 78.",
    "LOAD\"\"",
    "Alan Sugar vendió sus primeros autorradios con 14 años desde su puesto de mercado.",
    "MODE 0: 160x200 píxeles, 16 colores simultáneos.",
    "MODE 1: 320x200 píxeles, 4 colores simultáneos.",
    "MODE 2: 640x200 píxeles, 2 colores simultáneos.",
    "El CPC 6128 tiene exactamente 65.536 bytes de RAM de usuario.",
    "MOVE 200,200 : DRAW 300,300",
    "El registro alternativo AF' es invisible pero ahorra ciclos.",
    "PRINT HEX$(65535) : ' Resultado: FFFF",
    "DIM A(10) : FOR I=1 TO 10 : A(I)=I*I : NEXT I",
    "El chip AY-3-8912 del CPC genera 3 canales de tono + 3 de ruido.",
    "SOUND 1,200,100,15",
    "El CPC 464 se lanzó en Francia el 1 de junio de 1984.",
    "MERGE\"BASIC.BAS",
    "El CPC+ incorpora un ASIC capaz de gestionar sprites por hardware.",
    "INK 0,0 : INK 1,26 : PAPER 0 : PEN 1",
    "Más de 3 millones de CPC vendidos en Europa entre 1984 y 1990.",
    "CALL &BC0E : ' Llamada a la ROM BASIC — ejecuta un comando del sistema.",
    "El Z80 puede direccionar 64 KB de memoria directamente (bus de 16 bits).",
    "Amstrad compró Sinclair Research en 1986 por 5 millones de libras.",
    "POKE &C000, 85 : PEEK(&C000) devuelve 85.",
    "El CPC genera una interrupción cada 52 líneas de barrido.",
    "OPENIN\"DATA.DAT\" : LINE INPUT#9, L$ : CLOSEIN",
    "El reloj del Z80 en el CPC funciona a exactamente 4 MHz.",
    "BORDER 26 : ' Cambia el borde a verde.",
    "El CPC 6128 dispone de dos bancos de RAM de 64 KB conmutables.",
    "REM -- JS-CPC V2: 100% JavaScript, 0 plugins necesarios.",
    "IX e IY son los registros de índice de 16 bits exclusivos del Z80.",
    "CHAIN MERGE\"PART2.BAS\",1000",
    "El formato DSK es el estándar de imagen de disquete de 3 pulgadas del CPC.",
    "SPEED KEY 50,30 : ' Repetición rápida del teclado.",
    "El CRTC (6845) controla la generación de vídeo del CPC fotograma a fotograma.",
    "CLEAR : ' Reinicia todas las variables BASIC.",
    "Amstrad vendió 1 millón de CPC 464 en solo 6 meses.",
    "RESUME NEXT : ' Reanuda la ejecución tras un error.",
    "El bus del Z80 está sincronizado por el CRTC — la CPU se detiene durante el acceso a vídeo.",
    "AFTER 50,1 GOSUB 1000 : ' Temporizador software de BASIC del CPC.",
    "La paleta completa del CPC ofrece 27 colores únicos.",
    "DEFINT A-Z : ' Fuerza todos los enteros — BASIC más rápido.",
    "El CPC 6128 Plus introduce 4096 colores gracias a su ASIC.",
    "TAG : TAGOFF : ' Modo de texto gráfico del CPC.",
    "El Z80 ejecuta una media de 1 millón de instrucciones por segundo a 4 MHz.",
    "SYMBOL AFTER 240 : ' Redefine los caracteres de usuario.",
    "Alan Sugar se convirtió en Lord Sugar por decreto real en 2009.",
    "EVERY 100,2 GOSUB 500 : ' Interrupción periódica de BASIC.",
    "El GX4000 es la única consola de juegos que Amstrad produjo (1990).",
    "DRAW TO ANGLE 90,100 : ' Trazado relativo en modo Logo."
];

if (document.documentElement.lang === 'en') {
    PHRASES = PHRASES_EN;
} else if (document.documentElement.lang === 'es') {
    PHRASES = PHRASES_ES;
}

/**
 * Shows a random quote in the "Le CPC a la parole" block, with an opacity
 * transition.
 */
function showRandomPrompt() {
    var idx  = Math.floor(Math.random() * PHRASES.length);
    var text = PHRASES[idx];
    var el   = document.getElementById('prompt-content');

    el.style.opacity = 0;
    setTimeout(function () {
        el.textContent      = text;
        el.style.transition = 'opacity 0.4s ease';
        el.style.opacity    = 1;
    }, 150);
}

/* -- Affichage initial ----------------------------------------- */
showRandomPrompt();
