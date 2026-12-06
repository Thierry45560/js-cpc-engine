/**
 * @file        play.js
 * @description Écran seul du CPC, destiné à être intégré dans un autre site
 *              (iframe ou fenêtre). Lit ?width= et ?crop=1 (recadrage sur la
 *              zone active, sans overscan), applique le ratio CPC et indique
 *              à l'utilisateur que le clavier suit le clic.
 * @author      Thierry MAIGNAN
 * @project     JS CPC V2 — L'Amstrad dans votre Navigateur
 * @depends     game.js (lecture de ?game= et ?cpctype=), Emulator_Setup.js
 */

'use strict';

(function () {

    /* Ratio d'affichage du CPC : le buffer 783 × 272 est affiché en 783 × 544
       (pixels doublés verticalement), soit 544 / 783 ≈ 0,695. */
    var RATIO = 544 / 783;

    var DEFAULT_WIDTH = 640;
    var MIN_WIDTH     = 200;
    var MAX_WIDTH     = 1600;

    var params = new URLSearchParams(window.location.search);
    var canvas = document.getElementById('screen');
    var hint   = document.getElementById('play-hint');
    var viewport = document.getElementById('screen-viewport');

    // ?crop=1 : affiche uniquement la zone active du CPC (pas d'overscan).
    var CROP = params.get('crop') === '1';

    // ?lang=en|es : indication traduite quand le lecteur est intégré depuis une
    // page anglaise ou espagnole (sans paramètre, la page reste en français).
    var HINTS = {
        fr: 'Cliquez pour jouer',
        en: 'Click to play',
        es: 'Haz clic para jugar'
    };
    var lang = params.get('lang');
    if (lang && HINTS[lang]) {
        document.documentElement.lang = lang;
        if (hint) hint.textContent = HINTS[lang];
    }

    var width = parseInt(params.get('width'), 10);
    if (!isFinite(width)) width = DEFAULT_WIDTH;
    width = Math.max(MIN_WIDTH, Math.min(MAX_WIDTH, Math.round(width)));

    /**
     * Applique la largeur demandée, en réduisant l'échelle si la fenêtre
     * (ou l'iframe) est plus petite. La hauteur suit le ratio CPC.
     * @returns {void}
     */
    var lastLayoutKey = '';

    /**
     * Previent le calque WebGPU (s'il est actif) que la boîte du canevas a
     * changé : son syncSize() est branché sur l'événement resize.
     * @returns {void}
     */
    function notifyGpu() {
        var key = [canvas.style.width, canvas.style.height,
                   canvas.style.left, canvas.style.top,
                   viewport ? viewport.style.width : '',
                   viewport ? viewport.style.height : ''].join('|');
        if (key === lastLayoutKey) return;
        lastLayoutKey = key;
        window.dispatchEvent(new Event('resize'));
    }

    function layout() {
        if (!canvas) return;
        var availW     = window.innerWidth  || width;
        var availH     = window.innerHeight || Math.round(width * RATIO);
        var rect       = (CROP && typeof Video_Hardware !== 'undefined')
                         ? Video_Hardware.activeRect : null;

        // Recadrage sur l'image active : la fenêtre prend la taille de la zone
        // affichée et le canevas est décalé pour masquer l'overscan.
        if (rect && rect.w > 0 && rect.h > 0) {
            var fullW = Video_Hardware.width - 15;
            var fullH = Video_Hardware.height;
            // Chaque ligne du CPC est affichée sur deux pixels de haut (272 → 544).
            var activeH  = rect.h * 2;
            // La boîte garde le ratio annoncé au générateur (640:400). Quand la
            // ligne de caractères vide a été retirée, l'image remplit la boîte
            // (moins de 5 % d'étirement) au lieu de laisser une bande de bordure.
            var nominalH = rect.w * (400 / 640);
            var boxH     = (activeH > nominalH || nominalH - activeH > 16)
                           ? activeH : nominalH;
            var scale = Math.min(width / rect.w, availW / rect.w, availH / boxH);

            if (isFinite(scale) && scale > 0) {
                // Positionnement en ligne : le recadrage doit fonctionner même
                // avec une feuille de styles en cache (ancienne version).
                if (viewport) {
                    viewport.classList.add('is-cropped');
                    viewport.style.position = 'relative';
                    viewport.style.display  = 'block';
                    viewport.style.overflow = 'hidden';
                    viewport.style.flex     = 'none';
                    viewport.style.width    = (rect.w * scale) + 'px';
                    viewport.style.height   = (boxH * scale) + 'px';
                }
                // Le canevas est exprimé en pourcentage de la fenêtre de
                // recadrage : les décalages restent proportionnels quelle que
                // soit la résolution (pas de valeurs en pixels négatifs).
                canvas.style.position = 'absolute';
                canvas.style.width  = (fullW / rect.w * 100).toFixed(3) + '%';
                canvas.style.height = (fullH / rect.h * 100).toFixed(3) + '%';
                canvas.style.left   = (-rect.x / rect.w * 100).toFixed(3) + '%';
                canvas.style.top    = (-rect.y / rect.h * 100).toFixed(3) + '%';
                notifyGpu();
                return;
            }
        }

        if (viewport) {
            viewport.classList.remove('is-cropped');
            viewport.style.position = '';
            viewport.style.display  = '';
            viewport.style.overflow = '';
            viewport.style.flex     = '';
            viewport.style.width    = '';
            viewport.style.height   = '';
        }
        canvas.style.position = '';
        canvas.style.left   = '';
        canvas.style.top    = '';

        var baseHeight = Math.round(width * RATIO);
        var scale      = Math.min(1, availW / width, availH / baseHeight);

        canvas.style.width  = Math.max(1, Math.round(width * scale)) + 'px';
        canvas.style.height = Math.max(1, Math.round(baseHeight * scale)) + 'px';
        notifyGpu();
    }

    layout();
    window.addEventListener('resize', layout);
    window.addEventListener('orientationchange', layout);
    // La zone active est publiée par l'émulateur après le démarrage : on la
    // suit sans repeindre à chaque frame (le recadrage est stable par jeu).
    if (CROP) setInterval(layout, 500);

    /**
     * Donne le focus clavier au document (indispensable dans une iframe)
     * et efface l'indication affichée par-dessus l'écran.
     * @returns {void}
     */
    function focusPlayer() {
        if (hint) hint.classList.add('is-hidden');
        try { window.focus(); } catch (e) { /* silencieux */ }
    }

    ['pointerdown', 'touchstart', 'keydown'].forEach(function (type) {
        document.addEventListener(type, focusPlayer, { once: true, passive: true });
    });

    if (canvas) canvas.addEventListener('click', focusPlayer);

}());
