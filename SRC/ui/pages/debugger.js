/**
 * @file        debugger.js
 * @description CPC debugger panels: alternate registers, I/R/IM/IFF,
 *              disassembler, breakpoints, hexadecimal memory editor,
 *              CRTC, Gate Array and PSG state and, on CPC+, the ASIC and
 *              its 16 hardware sprites.
 * @author      Thierry MAIGNAN
 * @project     JS-CPC V2 — L'Amstrad dans votre navigateur
 */

'use strict';

/* Status texts shared with cpc-blank.js ("State" bar). */
window.JSCPC_CONSOLE_TEXTS = (function () {
    var fr = { ready: 'Prêt', running: 'En cours', paused: 'Pause', breakpoint: 'Point d’arrêt : ' };
    var en = { ready: 'Ready', running: 'Running', paused: 'Paused', breakpoint: 'Breakpoint: ' };
    var es = { ready: 'Listo', running: 'En marcha', paused: 'Pausa', breakpoint: 'Punto de interrupción: ' };
    var lang = (document.documentElement.lang || 'fr').slice(0, 2);
    return lang === 'en' ? en : (lang === 'es' ? es : fr);
}());

var Debugger_Panels = (function () {

    /* ── Labels ────────────────────────────────────────────────── */

    var TEXTES = {
        fr: {
            alt:           'Registres alternés',
            disasm:        'Désassembleur',
            disasmHint:    'Cliquez sur une ligne pour poser ou retirer un point d’arrêt.',
            bp:            'Points d’arrêt',
            bpAddress:     'Adresse du point d’arrêt (hexadécimal)',
            bpAdd:         'Ajouter',
            noBp:          'Aucun point d’arrêt.',
            remove:        'Retirer',
            memory:        'Mémoire (hexadécimal)',
            memAddress:    'Adresse mémoire (hexadécimal)',
            memPrev:       'Page précédente',
            memNext:       'Page suivante',
            memByte:       'Octet',
            crtc:          'CRTC',
            ga:            'Gate Array',
            psg:           'PSG AY-3-8910',
            asic:          'ASIC / Sprites (CPC+)',
            mode:          'Mode',
            pen:           'Stylo',
            border:        'Bordure',
            locked:        'verrouillé',
            unlocked:      'déverrouillé',
            yes:           'oui',
            no:            'non',
            dma:           'DMA',
            sprites:       'Sprites',
            panels:        'Panneaux'
        },
        en: {
            alt:           'Alternate registers',
            disasm:        'Disassembler',
            disasmHint:    'Click a line to set or clear a breakpoint.',
            bp:            'Breakpoints',
            bpAddress:     'Breakpoint address (hex)',
            bpAdd:         'Add',
            noBp:          'No breakpoints.',
            remove:        'Remove',
            memory:        'Memory (hexadecimal)',
            memAddress:    'Memory address (hex)',
            memPrev:       'Previous page',
            memNext:       'Next page',
            memByte:       'Byte',
            crtc:          'CRTC',
            ga:            'Gate Array',
            psg:           'AY-3-8910 PSG',
            asic:          'ASIC / Sprites (CPC+)',
            mode:          'Mode',
            pen:           'Pen',
            border:        'Border',
            locked:        'locked',
            unlocked:      'unlocked',
            yes:           'yes',
            no:            'no',
            dma:           'DMA',
            sprites:       'Sprites',
            panels:        'Panels'
        },
        es: {
            alt:           'Registros alternos',
            disasm:        'Desensamblador',
            disasmHint:    'Haz clic en una línea para poner o quitar un punto de interrupción.',
            bp:            'Puntos de interrupción',
            bpAddress:     'Dirección del punto de interrupción (hex)',
            bpAdd:         'Añadir',
            noBp:          'Ningún punto de interrupción.',
            remove:        'Quitar',
            memory:        'Memoria (hexadecimal)',
            memAddress:    'Dirección de memoria (hex)',
            memPrev:       'Página anterior',
            memNext:       'Página siguiente',
            memByte:       'Byte',
            crtc:          'CRTC',
            ga:            'Gate Array',
            psg:           'PSG AY-3-8910',
            asic:          'ASIC / Sprites (CPC+)',
            mode:          'Modo',
            pen:           'Pluma',
            border:        'Borde',
            locked:        'bloqueado',
            unlocked:      'desbloqueado',
            yes:           'sí',
            no:            'no',
            dma:           'DMA',
            sprites:       'Sprites',
            panels:        'Paneles'
        }
    };

    var lang = (document.documentElement.lang || 'fr').slice(0, 2);
    var T = TEXTES[lang] || TEXTES.fr;

    /* ── State ─────────────────────────────────────────────────── */

    var construit = false;

    /** Breakpoints, as 16-bit logical addresses. @type {Set<number>} */
    var points = new Set();

    /**
     * Address to let through once: after a halt, "Run" must execute the
     * current instruction instead of stopping again.
     * @type {number}
     */
    var passerUneFois = -1;

    /** First address shown by the memory editor (aligned on 8). */
    var memBase = 0;

    /** Panels hidden by the user through the "Panels" menu. */
    var panneauxCaches = new Set();

    /** Last known "CPC+ machine" state, to refresh the ASIC panel. */
    var dernierPlus = null;

    /* ── Small DOM helpers ────────────────────────────────────── */

    /**
     * Creates a debugger card with its title.
     * @param {string} titre Panel label.
     * @param {string} icone Font Awesome class (e.g. "fa-code").
     * @returns {HTMLElement}
     */
    function carte(titre, icone) {
        var card = document.createElement('div');
        card.className = 'card debug-card';
        var h3 = document.createElement('h3');
        h3.innerHTML = '<i class="fas ' + icone + '"></i> ' + titre;
        card.appendChild(h3);
        return card;
    }

    /**
     * Writes a value into an element, if present.
     * @param {string} id
     * @param {string|number} valeur
     */
    function texte(id, valeur) {
        var el = document.getElementById(id);
        if (el) el.textContent = valeur;
    }

    /* ── Alternate registers ──────────────────────────────────── */

    function construireRegistresAlternes() {
        var card = document.querySelector('#debugger .debug-card');
        if (!card || document.getElementById('regAF2')) return;

        var block = document.createElement('div');
        block.className = 'debug-extra';
        block.innerHTML =
            '<div class="debug-section-title">' + T.alt + '</div>' +
            '<div class="reg-grid">' +
                '<div class="reg-item"><span>AF\'</span><b id="regAF2">0000</b></div>' +
                '<div class="reg-item"><span>BC\'</span><b id="regBC2">0000</b></div>' +
                '<div class="reg-item"><span>DE\'</span><b id="regDE2">0000</b></div>' +
                '<div class="reg-item"><span>HL\'</span><b id="regHL2">0000</b></div>' +
            '</div>' +
            '<div class="reg-grid debug-regs-4">' +
                '<div class="reg-item"><span>I</span><b id="regI">00</b></div>' +
                '<div class="reg-item"><span>R</span><b id="regR">00</b></div>' +
                '<div class="reg-item"><span>IM</span><b id="regIM">0</b></div>' +
                '<div class="reg-item"><span>IFF</span><b id="regIFF">0/0</b></div>' +
            '</div>';
        card.appendChild(block);
    }

    /* ── Disassembler ─────────────────────────────────────────── */

    function construireDesassembleur(ancre) {
        var card = carte(T.disasm, 'fa-code');
        var hint = document.createElement('div');
        hint.className = 'debug-hint';
        hint.textContent = T.disasmHint;
        card.appendChild(hint);

        var zone = document.createElement('div');
        zone.id = 'z80_disasm';
        zone.className = 'disasm';
        card.appendChild(zone);

        ancre.parentNode.insertBefore(card, ancre);

        zone.addEventListener('click', function (e) {
            var ligne = e.target.closest ? e.target.closest('.disasm-ligne') : null;
            if (!ligne) return;
            var adresse = parseInt(ligne.getAttribute('data-adresse'), 10);
            if (!isFinite(adresse)) return;
            basculerPoint(adresse & 0xFFFF);
        });
    }

    /* ── Breakpoints ──────────────────────────────────────────── */

    function construirePointsArret(ancre) {
        var card = carte(T.bp, 'fa-map-pin');
        card.insertAdjacentHTML('beforeend',
            '<div class="bp-add-row">' +
                '<input id="bp-address" class="debug-input" maxlength="4" ' +
                       'placeholder="0000" spellcheck="false" aria-label="' + T.bpAddress + '">' +
                '<button id="bp-add" class="button" type="button">' + T.bpAdd + '</button>' +
            '</div>' +
            '<div id="bp-list" class="bp-list" aria-live="polite"></div>');
        ancre.parentNode.insertBefore(card, ancre);

        var champ = document.getElementById('bp-address');
        var bouton = document.getElementById('bp-add');

        function ajouterDepuisChamp() {
            if (!champ) return;
            var valeur = parseInt(champ.value, 16);
            if (!isFinite(valeur)) { champ.value = ''; return; }
            points.add(valeur & 0xFFFF);
            champ.value = '';
            rafraichirPoints();
            invaliderDesassembleur();
        }

        if (bouton) bouton.addEventListener('click', ajouterDepuisChamp);
        if (champ) {
            champ.addEventListener('keydown', function (e) {
                if (e.key === 'Enter') { e.preventDefault(); ajouterDepuisChamp(); }
            });
        }

        var liste = document.getElementById('bp-list');
        if (liste) {
            liste.addEventListener('click', function (e) {
                var boutonRetrait = e.target.closest ? e.target.closest('.bp-remove') : null;
                if (!boutonRetrait) return;
                var adresse = parseInt(boutonRetrait.getAttribute('data-addr'), 10);
                if (isFinite(adresse)) basculerPoint(adresse);
            });
        }

        rafraichirPoints();
    }

    /** Redraws the breakpoint list. */
    function rafraichirPoints() {
        var liste = document.getElementById('bp-list');
        if (!liste) return;

        if (!points.size) {
            liste.innerHTML = '<div class="debug-empty">' + T.noBp + '</div>';
            armerVerification();
            return;
        }

        var triees = Array.from(points).sort(function (a, b) { return a - b; });
        var html = '';
        triees.forEach(function (adresse) {
            html += '<div class="bp-row">' +
                        '<code>' + toHex16(adresse) + '</code>' +
                        '<button type="button" class="bp-remove" data-addr="' + adresse + '" ' +
                                'title="' + T.remove + '" aria-label="' + T.remove + ' ' + toHex16(adresse) + '">✕</button>' +
                    '</div>';
        });
        liste.innerHTML = html;
        armerVerification();
    }

    /**
     * Sets or clears a breakpoint.
     * @param {number} adresse
     */
    function basculerPoint(adresse) {
        var a = adresse & 0xFFFF;
        if (points.has(a)) points.delete(a);
        else points.add(a);
        passerUneFois = -1;
        rafraichirPoints();
        invaliderDesassembleur();
        if (typeof CPU_Z80 !== 'undefined' && typeof CPU_Z80.updateUI === 'function') {
            CPU_Z80.updateUI();
        }
    }

    /** Forces the disassembler to redraw its window. */
    function invaliderDesassembleur() {
        if (typeof CodeAtPC !== 'undefined' && typeof CodeAtPC.invalider === 'function') {
            CodeAtPC.invalider();
        }
    }

    /* ── Memory editor ────────────────────────────────────────── */

    function construireMemoire(ancre) {
        var card = carte(T.memory, 'fa-table');
        card.insertAdjacentHTML('beforeend',
            '<div class="mem-toolbar">' +
                '<button id="mem-prev" class="button" type="button" aria-label="' + T.memPrev + '" title="' + T.memPrev + '">◀</button>' +
                '<input id="mem-address" class="debug-input" maxlength="4" value="' + toHex16(memBase) + '" ' +
                       'spellcheck="false" aria-label="' + T.memAddress + '">' +
                '<button id="mem-next" class="button" type="button" aria-label="' + T.memNext + '" title="' + T.memNext + '">▶</button>' +
            '</div>' +
            '<div id="mem-grid" class="mem-grid"></div>');
        ancre.parentNode.insertBefore(card, ancre);

        var grille = document.getElementById('mem-grid');
        if (grille) {
            grille.addEventListener('input', function (e) {
                var champ = e.target;
                if (!champ.classList || !champ.classList.contains('mem-byte')) return;
                champ.value = champ.value.replace(/[^0-9a-fA-F]/g, '').slice(0, 2);
            });
            grille.addEventListener('change', function (e) {
                var champ = e.target;
                if (!champ.classList || !champ.classList.contains('mem-byte')) return;
                ecrireOctet(champ);
            });
            grille.addEventListener('keydown', function (e) {
                if (e.key === 'Enter' && e.target.classList.contains('mem-byte')) {
                    e.preventDefault();
                    e.target.blur();
                }
            });
        }

        var champAdresse = document.getElementById('mem-address');
        if (champAdresse) {
            champAdresse.addEventListener('change', function () {
                var valeur = parseInt(champAdresse.value, 16);
                if (isFinite(valeur)) memBase = (valeur & 0xFFF8);
                champAdresse.value = toHex16(memBase);
                construireGrilleMemoire();
            });
        }

        var precedent = document.getElementById('mem-prev');
        var suivant   = document.getElementById('mem-next');
        if (precedent) precedent.addEventListener('click', function () { deplacerMemoire(-128); });
        if (suivant)   suivant.addEventListener('click',   function () { deplacerMemoire(128); });

        construireGrilleMemoire();
    }

    /**
     * Moves the memory window by steps of 128 bytes.
     * @param {number} delta
     */
    function deplacerMemoire(delta) {
        memBase = ((memBase + delta) & 0xFFFF) & 0xFFF8;
        var champ = document.getElementById('mem-address');
        if (champ) champ.value = toHex16(memBase);
        construireGrilleMemoire();
    }

    /** (Re)builds the 16 rows × 8 bytes grid. */
    function construireGrilleMemoire() {
        var grille = document.getElementById('mem-grid');
        if (!grille) return;

        var html = '';
        for (var ligne = 0; ligne < 16; ligne++) {
            var base = (memBase + ligne * 8) & 0xFFFF;
            html += '<div class="mem-row"><span class="mem-addr">' + toHex16(base) + '</span>';
            for (var i = 0; i < 8; i++) {
                var adresse = (base + i) & 0xFFFF;
                var valeur  = (typeof ROM_Manager !== 'undefined')
                              ? toHex8(ROM_Manager.readMemory(adresse)) : '00';
                html += '<input class="mem-byte" type="text" maxlength="2" spellcheck="false" ' +
                            'inputmode="text" data-addr="' + adresse + '" value="' + valeur + '" ' +
                            'aria-label="' + T.memByte + ' ' + toHex16(adresse) + '">';
            }
            html += '</div>';
        }
        grille.innerHTML = html;
        grille.setAttribute('data-base', String(memBase));
    }

    /**
     * Writes the entered value into emulated memory.
     * @param {HTMLInputElement} champ
     */
    function ecrireOctet(champ) {
        var adresse = parseInt(champ.getAttribute('data-addr'), 10);
        var valeur  = parseInt(champ.value, 16);
        if (!isFinite(adresse)) return;
        if (!isFinite(valeur)) {
            champ.value = (typeof ROM_Manager !== 'undefined')
                          ? toHex8(ROM_Manager.readMemory(adresse)) : '00';
            return;
        }
        if (typeof ROM_Manager !== 'undefined') {
            ROM_Manager.writeMemory(adresse, valeur & 0xFF);
        }
        champ.value = toHex8(valeur & 0xFF);
    }

    /** Refreshes the bytes without interrupting an ongoing edit. */
    function rafraichirMemoire() {
        var grille = document.getElementById('mem-grid');
        if (!grille) return;
        if (grille.getAttribute('data-base') !== String(memBase)) {
            construireGrilleMemoire();
            return;
        }
        if (typeof ROM_Manager === 'undefined') return;

        var champs = grille.querySelectorAll('.mem-byte');
        for (var i = 0; i < champs.length; i++) {
            var champ = champs[i];
            if (document.activeElement === champ) continue;
            var adresse = parseInt(champ.getAttribute('data-addr'), 10);
            if (!isFinite(adresse)) continue;
            var hex = toHex8(ROM_Manager.readMemory(adresse));
            if (champ.value !== hex) champ.value = hex;
        }
    }

    /* ── CRTC ─────────────────────────────────────────────────── */

    function construireCrtc(ancre) {
        var card = carte(T.crtc, 'fa-tv');
        var html = '<div class="reg-grid crtc-grid">';
        for (var i = 0; i < 18; i++) {
            html += '<div class="reg-item"><span>R' + i + '</span><b id="crtc_r' + i + '">00</b></div>';
        }
        html += '</div>' +
            '<div class="debug-counters">' +
                '<span>VCC <b id="crtc_vcc">00</b></span>' +
                '<span>VLC <b id="crtc_vlc">00</b></span>' +
                '<span>VSC <b id="crtc_vsc">00</b></span>' +
                '<span>VTA <b id="crtc_vtac">00</b></span>' +
                '<span>HCC <b id="crtc_hcc">00</b></span>' +
                '<span>HSC <b id="crtc_hsc">00</b></span>' +
            '</div>';
        card.insertAdjacentHTML('beforeend', html);
        ancre.parentNode.insertBefore(card, ancre);
    }

    /* ── Gate Array ───────────────────────────────────────────── */

    function construireGateArray(ancre) {
        var card = carte(T.ga, 'fa-palette');
        var encres = '';
        for (var i = 0; i <= 16; i++) {
            encres += '<span class="ga-ink" id="ga_ink_' + i + '" title="' +
                      (i === 16 ? T.border : 'Pen ' + i) + '">--</span>';
        }
        card.insertAdjacentHTML('beforeend',
            '<div class="debug-counters">' +
                '<span>' + T.mode + ' <b id="ga_mode">0</b></span>' +
                '<span>' + T.pen + ' <b id="ga_pen">0</b></span>' +
                '<span>' + T.border + ' <b id="ga_border">00</b></span>' +
            '</div>' +
            '<div class="ga-inks">' + encres + '</div>');
        ancre.parentNode.insertBefore(card, ancre);
    }

    /* ── PSG ──────────────────────────────────────────────────── */

    function construirePsg(ancre) {
        var card = carte(T.psg, 'fa-wave-square');
        var html = '<div class="reg-grid psg-grid">';
        for (var i = 0; i < 16; i++) {
            html += '<div class="reg-item"><span>R' + i + '</span><b id="psg_r' + i + '">00</b></div>';
        }
        html += '</div>';
        card.insertAdjacentHTML('beforeend', html);
        ancre.parentNode.insertBefore(card, ancre);
    }

    /* ── ASIC / sprites (CPC+) ────────────────────────────────── */

    function construireAsic(ancre) {
        var card = carte(T.asic, 'fa-dragon');
        card.id = 'card-asic';

        var html =
            '<div class="debug-counters">' +
                '<span>ASIC <b id="asic_state">—</b></span>' +
                '<span>RAM <b id="asic_ram">—</b></span>' +
                '<span>PRI <b id="asic_pri">00</b></span>' +
                '<span>IVR <b id="asic_ivr">51</b></span>' +
                '<span>Split <b id="asic_split">00</b></span>' +
                '<span>SSA <b id="asic_ssa">0000</b></span>' +
                '<span>Scroll <b id="asic_sscr">00</b></span>' +
                '<span>DCSR <b id="asic_dcsr">00</b></span>' +
            '</div>' +
            '<div class="debug-counters">' +
                '<span>' + T.dma + ' 0 <b id="dma0">0000</b></span>' +
                '<span>' + T.dma + ' 1 <b id="dma1">0000</b></span>' +
                '<span>' + T.dma + ' 2 <b id="dma2">0000</b></span>' +
            '</div>' +
            '<div class="debug-section-title">' + T.sprites + '</div>' +
            '<div class="asic-sprites">' +
                '<div class="sprite-row sprite-head"><span>#</span><span>X</span><span>Y</span><span>MX</span><span>MY</span></div>';

        for (var i = 0; i < 16; i++) {
            html += '<div class="sprite-row">' +
                        '<span>' + i + '</span>' +
                        '<b id="spr_x_' + i + '">0</b>' +
                        '<b id="spr_y_' + i + '">0</b>' +
                        '<b id="spr_mx_' + i + '">0</b>' +
                        '<b id="spr_my_' + i + '">0</b>' +
                    '</div>';
        }
        html += '</div>';

        card.insertAdjacentHTML('beforeend', html);
        ancre.parentNode.insertBefore(card, ancre);
    }

    /* ── Refreshes ────────────────────────────────────────────── */

    function rafraichirCrtc() {
        if (typeof CRTC_Manager !== 'undefined' && typeof CRTC_Manager.updateUI === 'function') {
            CRTC_Manager.updateUI();
        }
    }

    function rafraichirGateArray() {
        if (typeof Palette_Colors === 'undefined') return;
        var ga = Palette_Colors;
        texte('ga_mode', ga.romConfig);
        texte('ga_pen', ga.selectedPen === 16 ? T.border : ga.selectedPen);

        var bordure = ga.hwColorValues[16];
        texte('ga_border', bordure < 0 ? '--' : toHex8(bordure));

        for (var i = 0; i <= 16; i++) {
            var cellule = document.getElementById('ga_ink_' + i);
            if (!cellule) continue;
            var valeur = ga.hwColorValues[i];
            cellule.textContent = valeur < 0 ? '--' : toHex8(valeur);
            cellule.classList.toggle('is-selected', i === ga.selectedPen);
        }
    }

    function rafraichirPsg() {
        if (typeof UI_Manager !== 'undefined' && typeof UI_Manager.updatePSG === 'function') {
            UI_Manager.updatePSG();
        }
    }

    function rafraichirAsic() {
        var plus = (typeof window.Machine_Type !== 'undefined' && window.Machine_Type >= 4);
        if (plus !== dernierPlus) {
            dernierPlus = plus;
            appliquerPanneaux();
        }
        if (!plus || typeof ASIC_Manager === 'undefined') return;

        var a = ASIC_Manager;
        texte('asic_state', a.asicLocked ? T.locked : T.unlocked);
        texte('asic_ram', (typeof ROM_Manager !== 'undefined' && ROM_Manager.asicRamEnabled) ? T.yes : T.no);
        texte('asic_pri', toHex8(a.asicPri));
        texte('asic_ivr', toHex8(a.asicIvr));
        texte('asic_split', toHex8(a.asicSplitLine));
        texte('asic_ssa', toHex16((a.asicSsaHigh << 8) | a.asicSsaLow));
        texte('asic_sscr', toHex8((a.asicSscr << 7) | (a.asicHScroll << 4) | a.asicVScroll));

        var dma = (typeof ASIC_DMA_Controller !== 'undefined') ? ASIC_DMA_Controller : null;
        if (dma) {
            texte('asic_dcsr', toHex8(dma.statusControl || 0));
            if (dma.channels) {
                for (var c = 0; c < 3; c++) {
                    var canal = dma.channels[c];
                    texte('dma' + c, canal ? toHex16(canal.pointer) : '0000');
                }
            }
        }

        if (typeof PriManager === 'undefined' || !PriManager.id) return;
        for (var s = 0; s < 16; s++) {
            var sprite = PriManager.id[s];
            if (!sprite) continue;
            texte('spr_x_' + s, sprite.x);
            texte('spr_y_' + s, sprite.y);
            texte('spr_mx_' + s, sprite.magX);
            texte('spr_my_' + s, sprite.magY);
        }
    }

    /* ── Panel visibility menu ────────────────────────────────── */

    /**
     * Top-level cards of the left column, in display order.
     * @returns {HTMLElement[]}
     */
    function cartesDebug() {
        var aside = document.getElementById('debugger');
        var cartes = [];
        if (!aside) return cartes;
        for (var i = 0; i < aside.children.length; i++) {
            var el = aside.children[i];
            if (el.classList && el.classList.contains('card')) cartes.push(el);
        }
        return cartes;
    }

    /**
     * Title of a card, without the Font Awesome icon.
     * @param {HTMLElement} card
     * @returns {string}
     */
    function libelleCarte(card) {
        var titre = card.querySelector('h3');
        return titre ? titre.textContent.trim() : '';
    }

    /**
     * Does the panel exist on the current machine? Only the ASIC depends on
     * the model (CPC+ and GX4000).
     * @param {HTMLElement} card
     * @returns {boolean}
     */
    function carteDisponible(card) {
        if (card.id === 'card-asic') {
            return (typeof window.Machine_Type !== 'undefined' && window.Machine_Type >= 4);
        }
        return true;
    }

    /** Applies the menu state to all cards and their checkboxes. */
    function appliquerPanneaux() {
        var cartes = cartesDebug();
        for (var i = 0; i < cartes.length; i++) {
            var card = cartes[i];
            var dispo = carteDisponible(card);
            card.hidden = !dispo || panneauxCaches.has(card);

            var coche = document.getElementById('panel-' + i);
            if (!coche) continue;
            coche.checked = !panneauxCaches.has(card);
            coche.disabled = !dispo;
            if (coche.parentNode) coche.parentNode.hidden = !dispo;
        }
    }

    /** Builds the "Panels" menu at the top of the left column. */
    function installerMenuPanneaux() {
        var aside = document.getElementById('debugger');
        if (!aside || document.getElementById('debug-panels-toggle')) return;

        var cartes = cartesDebug();
        if (!cartes.length) return;

        var barre = document.createElement('div');
        barre.className = 'debug-panels';

        var bouton = document.createElement('button');
        bouton.type = 'button';
        bouton.id = 'debug-panels-toggle';
        bouton.className = 'debug-panels-toggle';
        bouton.setAttribute('aria-expanded', 'false');
        bouton.setAttribute('aria-controls', 'debug-panels-menu');
        bouton.innerHTML =
            '<i class="fas fa-sliders-h" aria-hidden="true"></i>' +
            '<span>' + T.panels + '</span>' +
            '<i class="fas fa-chevron-down" aria-hidden="true"></i>';
        barre.appendChild(bouton);

        var menu = document.createElement('div');
        menu.id = 'debug-panels-menu';
        menu.className = 'debug-panels-menu';
        menu.hidden = true;

        cartes.forEach(function (card, i) {
            var ligne = document.createElement('label');
            var coche = document.createElement('input');
            coche.type = 'checkbox';
            coche.id = 'panel-' + i;
            coche.checked = true;
            coche.addEventListener('change', function () {
                if (coche.checked) panneauxCaches.delete(card);
                else panneauxCaches.add(card);
                appliquerPanneaux();
            });

            var libelle = document.createElement('span');
            libelle.textContent = libelleCarte(card);

            ligne.appendChild(coche);
            ligne.appendChild(libelle);
            menu.appendChild(ligne);
        });

        barre.appendChild(menu);
        aside.insertBefore(barre, aside.firstChild);

        bouton.addEventListener('click', function () {
            var ouvert = bouton.getAttribute('aria-expanded') === 'true';
            bouton.setAttribute('aria-expanded', String(!ouvert));
            menu.hidden = ouvert;
        });

        aside.addEventListener('keydown', function (e) {
            if (e.key !== 'Escape' || menu.hidden) return;
            menu.hidden = true;
            bouton.setAttribute('aria-expanded', 'false');
            bouton.focus();
        });

        appliquerPanneaux();
    }

    /* ── Breakpoints: CPU interception ────────────────────────── */

    /**
     * Installs (or removes) the checker polled by Emulator_Core.loopFast
     * before each instruction. CPU_Z80 is sealed (Object.seal): its exec
     * method cannot be wrapped, hence this global entry point.
     */
    function armerVerification() {
        if (!points.size) {
            window.JSCPC_BP_CHECK = null;
            return;
        }
        window.JSCPC_BP_CHECK = function (pc) {
            if (!points.size) { window.JSCPC_BP_CHECK = null; return false; }

            // Lets the address we just resumed from through once.
            if (pc === passerUneFois) { passerUneFois = -1; return false; }

            if (points.has(pc & 0xFFFF)) {
                passerUneFois = pc & 0xFFFF;
                surPointArret(pc & 0xFFFF);
                return true;
            }
            return false;
        };
    }

    /**
     * Pauses the emulator on a breakpoint and announces it in the bar.
     * @param {number} pc
     */
    function surPointArret(pc) {
        if (typeof Emulator_Core !== 'undefined' && typeof Emulator_Core.pauseEmulator === 'function') {
            Emulator_Core.pauseEmulator();
        }
        var t = window.JSCPC_CONSOLE_TEXTS;
        var message = (t ? t.breakpoint : 'Breakpoint: ') + toHex16(pc);
        if (window.statusElement) window.statusElement.textContent = message;
        else texte('status', message);
    }

    /* ── Keyboard shortcuts ───────────────────────────────────── */

    /** Replaces the breakpoint message with the "paused" state after a step. */
    function annoncerPause() {
        var t = window.JSCPC_CONSOLE_TEXTS;
        var message = t ? t.paused : 'Pause';
        if (window.statusElement) window.statusElement.textContent = message;
        else texte('status', message);
    }

    function installerRaccourcis() {
        // Capture on window: F7/F8/F9 are also CPC matrix keys in Keyboard.js.
        // Stopping the event here keeps the debugger shortcut from typing into
        // the emulated machine.
        window.addEventListener('keydown', function (e) {
            if (e.ctrlKey || e.altKey || e.metaKey) return;

            var cible = e.target || {};
            var balise = (cible.tagName || '').toLowerCase();
            if (balise === 'input' || balise === 'textarea' || balise === 'select' ||
                cible.isContentEditable) return;

            var core = (typeof Emulator_Core !== 'undefined') ? Emulator_Core : null;

            if (e.key === 'F7' || e.key === 'F8' || e.key === 'F9') {
                e.preventDefault();
                e.stopPropagation();
            }

            if (e.key === 'F7' && !e.shiftKey) {
                if (!core) return;
                if (!core.isPaused) core.pauseEmulator();
                if (typeof CPU_Z80 !== 'undefined') CPU_Z80.exec();
                if (typeof launch_debugger === 'function') launch_debugger();
                annoncerPause();
            } else if (e.key === 'F8') {
                e.preventDefault();
                if (!core) return;
                if (!core.isPaused) core.pauseEmulator();
                core.stepOver();
                annoncerPause();
            } else if (e.key === 'F9') {
                e.preventDefault();
                if (!core) return;
                if (core.isPaused) core.resumeEmulator();
                else core.pauseEmulator();
            }
        }, true);
    }

    /* ── Initialisation ───────────────────────────────────────── */

    function init() {
        if (construit) return;

        var aside = document.getElementById('debugger');
        if (!aside || !document.getElementById('regAF')) return;
        if (typeof toHex8 !== 'function' || typeof toHex16 !== 'function') return;

        construit = true;

        construireRegistresAlternes();

        var snapshotCard = aside.querySelector('.snapshot-card');
        if (snapshotCard) {
            construireDesassembleur(snapshotCard);
            construirePointsArret(snapshotCard);
            construireMemoire(snapshotCard);
            construireCrtc(snapshotCard);
            construireGateArray(snapshotCard);
            construirePsg(snapshotCard);
            construireAsic(snapshotCard);
        }

        installerMenuPanneaux();
        armerVerification();
        installerRaccourcis();

        // A step from a breakpoint must replace "Breakpoint: XXXX" by the
        // paused state. The click handler runs after the emulator's own.
        ['#button-step', '#button-stepover'].forEach(function (selecteur) {
            var bouton = document.querySelector(selecteur);
            if (bouton) bouton.addEventListener('click', function () { setTimeout(annoncerPause, 0); });
        });

        maj();
    }

    /**
     * Refreshes all panels. Called by CPU_Z80.updateUI (single-step,
     * breakpoints) and every 500 ms by cpc-blank.js.
     * @returns {void}
     */
    function maj() {
        if (!construit) return;
        rafraichirCrtc();
        rafraichirGateArray();
        rafraichirPsg();
        rafraichirAsic();
        rafraichirMemoire();
    }

    /**
     * Does a breakpoint exist at this address?
     * @param {number} adresse
     * @returns {boolean}
     */
    function hasBreakpoint(adresse) {
        return points.has(adresse & 0xFFFF);
    }

    /**
     * Signature of the breakpoint list, used by the disassembler cache to
     * know when to redraw.
     * @returns {string}
     */
    function breakpointKey() {
        return Array.from(points).sort(function (a, b) { return a - b; }).join(',');
    }

    if (document.readyState === 'loading' || document.readyState === 'interactive') {
        document.addEventListener('DOMContentLoaded', init, { once: true });
    } else {
        init();
    }

    return {
        maj: maj,
        hasBreakpoint: hasBreakpoint,
        breakpointKey: breakpointKey
    };
}());
