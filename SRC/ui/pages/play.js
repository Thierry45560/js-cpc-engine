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

    /** Le plein écran doit remplir l'écran, pas rester une vignette à la
        largeur demandée par ?width. Couvre aussi le plein écran de secours
        (classe is-pseudo-fullscreen, iframe sans allow="fullscreen"). */
    function fullscreenBox() {
        return document.fullscreenElement || document.webkitFullscreenElement ||
               document.querySelector('.play-emulator.is-pseudo-fullscreen');
    }

    function isFullscreen() {
        return !!fullscreenBox();
    }

    function layout() {
        if (!canvas) return;
        var full       = isFullscreen();
        var availW     = window.innerWidth  || width;
        var availH     = window.innerHeight || Math.round(width * RATIO);
        // À l'entrée en plein écran, la taille de la fenêtre peut encore être
        // l'ancienne : la boîte plein écran, elle, est déjà à la bonne taille.
        if (full) {
            var box = fullscreenBox();
            if (box && box.clientWidth && box.clientHeight) {
                availW = box.clientWidth;
                availH = box.clientHeight;
            }
        }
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
            // Hors plein écran : la largeur demandée reste la limite.
            var scale = Math.min(full ? Infinity : width / rect.w,
                                 availW / rect.w, availH / boxH);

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
        // Hors plein écran : jamais plus grand que ?width (défaut 640).
        var scale      = Math.min(full ? Infinity : 1, availW / width, availH / baseHeight);

        canvas.style.width  = Math.max(1, Math.round(width * scale)) + 'px';
        canvas.style.height = Math.max(1, Math.round(baseHeight * scale)) + 'px';
        notifyGpu();
    }

    layout();
    window.addEventListener('resize', layout);
    window.addEventListener('orientationchange', layout);
    // Entrée / sortie du plein écran : recalcul immédiat, puis après la
    // republication de la taille par le navigateur (délai variable).
    var fsChanges = 0;
    function relayoutFullscreen() {
        layout();
        requestAnimationFrame(layout);
        setTimeout(layout, 200);
        setTimeout(layout, 500);
    }
    ['fullscreenchange', 'webkitfullscreenchange'].forEach(function (ev) {
        document.addEventListener(ev, function () { fsChanges++; relayoutFullscreen(); });
    });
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

    /* ─────────────────────────────────────────────────────────────
       BANDEAU DE CONTRÔLES — ?ui=0 pour l'écran nu
       Texte seul, en haut de l'écran : disquette, reset protégé, son,
       plein écran. Le bandeau apparaît au mouvement de la souris, au focus
       clavier et au tap, puis s'efface.
       ───────────────────────────────────────────────────────────── */

    var SHOW_UI = params.get('ui') !== '0';
    var bar     = document.getElementById('play-controls');
    var toastEl = document.getElementById('play-toast');

    if (!bar) return;

    /* Géométrie imposée par le script : le bandeau reste superposé en haut de
       la fenêtre, même si la page ou la feuille de styles vient du cache. */
    bar.style.position = 'fixed';
    bar.style.top = '0';
    bar.style.left = '0';
    bar.style.right = '0';
    bar.style.bottom = 'auto';
    bar.style.zIndex = '25';
    bar.style.display = 'flex';
    bar.style.alignItems = 'center';
    bar.style.justifyContent = 'center';

    if (toastEl) {
        toastEl.style.position = 'fixed';
        toastEl.style.top = '38px';
        toastEl.style.left = '50%';
        toastEl.style.bottom = 'auto';
        toastEl.style.zIndex = '31';
        toastEl.style.transform = 'translateX(-50%)';
    }
    if (!SHOW_UI) {
        bar.parentNode.removeChild(bar);
        if (toastEl && toastEl.parentNode) toastEl.parentNode.removeChild(toastEl);
        return;
    }

    var S = {
        fr: {
            disk: 'Disquette', diskShort: 'Disq.', diskTitle: 'Insérer une disquette dans le lecteur A',
            reset: 'Reset', resetShort: 'Reset', confirm: 'Confirmer ?', confirmShort: 'Conf. ?',
            resetTitle: 'Réinitialiser le CPC (double-clic ou appui long)',
            sound: 'Son', soundShort: 'Son', muted: 'Son coupé', mutedShort: 'Muet',
            soundTitle: 'Couper le son', soundOnTitle: 'Rétablir le son',
            full: 'Plein écran', fullShort: 'Écran', fullTitle: 'Passer en plein écran',
            resetDone: 'CPC réinitialisé', resetAsk: 'Cliquez à nouveau pour réinitialiser',
            diskIn: 'Disquette A : '
        },
        en: {
            disk: 'Disk', diskShort: 'Disk', diskTitle: 'Insert a disk in drive A',
            reset: 'Reset', resetShort: 'Reset', confirm: 'Confirm?', confirmShort: 'Sure?',
            resetTitle: 'Reset the CPC (double-click or long press)',
            sound: 'Sound', soundShort: 'Sound', muted: 'Muted', mutedShort: 'Muted',
            soundTitle: 'Mute', soundOnTitle: 'Unmute',
            full: 'Full screen', fullShort: 'Screen', fullTitle: 'Enter full screen',
            resetDone: 'CPC reset', resetAsk: 'Click again to reset',
            diskIn: 'Drive A: '
        },
        es: {
            disk: 'Disquete', diskShort: 'Disq.', diskTitle: 'Insertar un disquete en la unidad A',
            reset: 'Reset', resetShort: 'Reset', confirm: '¿Confirmar?', confirmShort: '¿Seguro?',
            resetTitle: 'Reiniciar el CPC (doble clic o pulsación larga)',
            sound: 'Sonido', soundShort: 'Sonido', muted: 'Sin sonido', mutedShort: 'Mudo',
            soundTitle: 'Silenciar', soundOnTitle: 'Activar el sonido',
            full: 'Pantalla completa', fullShort: 'Pantalla', fullTitle: 'Pantalla completa',
            resetDone: 'CPC reiniciado', resetAsk: 'Haz clic otra vez para reiniciar',
            diskIn: 'Unidad A: '
        }
    }[lang] || null;

    if (!S) S = {
        disk: 'Disquette', diskShort: 'Disq.', diskTitle: 'Insérer une disquette dans le lecteur A',
        reset: 'Reset', resetShort: 'Reset', confirm: 'Confirmer ?', confirmShort: 'Conf. ?',
        resetTitle: 'Réinitialiser le CPC (double-clic ou appui long)',
        sound: 'Son', soundShort: 'Son', muted: 'Son coupé', mutedShort: 'Muet',
        soundTitle: 'Couper le son', soundOnTitle: 'Rétablir le son',
        full: 'Plein écran', fullShort: 'Écran', fullTitle: 'Passer en plein écran',
        resetDone: 'CPC réinitialisé', resetAsk: 'Cliquez à nouveau pour réinitialiser',
        diskIn: 'Disquette A : '
    };

    var diskBtn     = document.getElementById('play-insert-disk');
    var resetBtn    = document.getElementById('play-reset');
    var soundBtn    = document.getElementById('play-sound');
    var fullBtn     = document.getElementById('play-fullscreen');
    var driveInput  = document.getElementById('drivea-input');
    var stageEl     = document.getElementById('emulator-area');

    /**
     * Écrit le libellé d'une commande : version complète et version courte
     * (affichée sous 520 px par la feuille de style). Tolère un balisage
     * plus ancien (page en cache) : aucun accès direct sur un élément absent.
     * @param {HTMLElement} btn
     * @param {string} full
     * @param {string} [short]
     */
    function setLabel(btn, full, short) {
        if (!btn) return;
        var long  = btn.querySelector('.play-label-full');
        var brief = btn.querySelector('.play-label-short');
        if (long)  long.textContent  = full;
        if (brief) brief.textContent = short || full;
    }

    /** Applique les libellés et les titres dans la langue de la page. */
    function applyTexts() {
        if (diskBtn)  { diskBtn.setAttribute('title', S.diskTitle); setLabel(diskBtn, S.disk, S.diskShort); }
        if (resetBtn) { resetBtn.setAttribute('title', S.resetTitle); setLabel(resetBtn, S.reset, S.resetShort); }
        if (soundBtn) { soundBtn.setAttribute('title', S.soundTitle); setLabel(soundBtn, S.sound, S.soundShort); }
        if (fullBtn)  { fullBtn.setAttribute('title', S.fullTitle); setLabel(fullBtn, S.full, S.fullShort); }
    }
    applyTexts();

    /* ── Message court au-dessus de la barre ─────────────────── */
    var toastTimer = null;
    function toast(message) {
        if (!toastEl) return;
        toastEl.textContent = message;
        toastEl.classList.add('is-visible');
        clearTimeout(toastTimer);
        toastTimer = setTimeout(function () { toastEl.classList.remove('is-visible'); }, 2400);
    }

    /* ── Apparition / effacement du bandeau ─────────────────────
       Discret : seule la bande supérieure de l'écran (HOT_ZONE px) le
       révèle ; le reste de la surface reste intact. */
    var HOT_ZONE = 44;
    var hideTimer = null;

    /** @param {number} y position verticale du pointeur, en pixels */
    function inHotZone(y) { return y >= 0 && y <= HOT_ZONE; }

    function showBar() {
        bar.classList.add('is-visible');
        clearTimeout(hideTimer);
        hideTimer = setTimeout(function () {
            // Ne pas escamoter le bandeau sous le curseur ou le focus clavier.
            if (!bar.matches(':hover') && !bar.contains(document.activeElement)) {
                bar.classList.remove('is-visible');
            }
        }, 2600);
    }

    document.addEventListener('pointermove', function (e) {
        if (inHotZone(e.clientY) || bar.contains(e.target)) showBar();
    }, { passive: true });
    document.addEventListener('pointerdown', function (e) {
        if (inHotZone(e.clientY) || bar.contains(e.target)) showBar();
    }, { passive: true });
    document.addEventListener('focusin', function (e) {
        if (bar.contains(e.target)) { clearTimeout(hideTimer); bar.classList.add('is-visible'); }
    });
    document.documentElement.addEventListener('pointerleave', function (e) {
        // Un tap tactile émet aussi un pointerleave : ne réagir qu'à la souris.
        if (e.pointerType && e.pointerType !== 'mouse') return;
        clearTimeout(hideTimer);
        if (!bar.contains(document.activeElement)) bar.classList.remove('is-visible');
    });

    /* ── Disquette : ouvre le sélecteur du lecteur A ──────────── */
    if (diskBtn) {
        diskBtn.addEventListener('click', function () {
            if (driveInput) driveInput.click();
        });
    }
    if (driveInput) {
        driveInput.addEventListener('change', function () {
            var file = driveInput.files && driveInput.files[0];
            if (file) toast(S.diskIn + file.name);
        });
    }

    /* ── Reset protégé : double-clic ou appui long (650 ms) ───── */
    var armed = false, armTimer = null, pressTimer = null, longFired = false;

    function doReset() {
        armed = false;
        longFired = true;
        clearTimeout(armTimer);
        if (resetBtn) resetBtn.classList.remove('is-armed');
        setLabel(resetBtn, S.reset, S.resetShort);
        if (typeof Emulator_Core !== 'undefined' && typeof Emulator_Core.hardReset === 'function') {
            Emulator_Core.hardReset();
            toast(S.resetDone);
        }
    }

    if (resetBtn) {
        resetBtn.addEventListener('click', function () {
            if (longFired) { longFired = false; return; }   // appui long déjà traité
            if (armed) { doReset(); return; }
            armed = true;
            resetBtn.classList.add('is-armed');
            setLabel(resetBtn, S.confirm, S.confirmShort);
            toast(S.resetAsk);
            clearTimeout(armTimer);
            armTimer = setTimeout(function () {
                armed = false;
                resetBtn.classList.remove('is-armed');
                setLabel(resetBtn, S.reset, S.resetShort);
            }, 2600);
        });

        resetBtn.addEventListener('pointerdown', function () {
            longFired = false;
            clearTimeout(pressTimer);
            pressTimer = setTimeout(doReset, 650);
        });
        ['pointerup', 'pointerleave', 'pointercancel'].forEach(function (type) {
            resetBtn.addEventListener(type, function () { clearTimeout(pressTimer); });
        });
    }

    /* ── Son : coupure / rétablissement du volume courant ─────── */
    var muted = false, lastVolume = 75;

    if (soundBtn) {
        soundBtn.addEventListener('click', function () {
            if (typeof Audio_Output !== 'undefined' && typeof Audio_Output.Resume === 'function') {
                try { Audio_Output.Resume(); } catch (e) { /* silencieux */ }
            }
            muted = !muted;
            if (typeof Config_Manager !== 'undefined' && typeof Config_Manager.setVolume === 'function') {
                if (muted) {
                    var slider = document.getElementById('sound-volume');
                    var current = slider ? parseInt(slider.value, 10) : 75;
                    lastVolume = (isFinite(current) && current > 0) ? current : 75;
                    Config_Manager.setVolume(0);
                } else {
                    Config_Manager.setVolume(lastVolume);
                }
            }
            soundBtn.classList.toggle('is-muted', muted);
            soundBtn.setAttribute('aria-pressed', muted ? 'false' : 'true');
            soundBtn.setAttribute('title', muted ? S.soundOnTitle : S.soundTitle);
            setLabel(soundBtn, muted ? S.muted : S.sound, muted ? S.mutedShort : S.soundShort);
        });
    }

    /* ── Plein écran (nécessite allow="fullscreen" dans l'iframe) ──
       Si le navigateur refuse (iframe sans autorisation), on bascule en
       plein écran de secours : la zone émulateur prend toute la fenêtre. */
    var pseudoFull = false;

    function setPseudoFullscreen(on) {
        pseudoFull = on;
        if (stageEl) stageEl.classList.toggle('is-pseudo-fullscreen', on);
        document.documentElement.style.overflow = on ? 'hidden' : '';
        relayoutFullscreen();
        // Le bandeau reste accessible pour ressortir (surtout au doigt).
        if (on) showBar();
    }

    document.addEventListener('keydown', function (e) {
        if (e.key === 'Escape' && pseudoFull) setPseudoFullscreen(false);
    });

    if (fullBtn) {
        fullBtn.addEventListener('click', function () {
            if (document.fullscreenElement || document.webkitFullscreenElement) {
                if (document.exitFullscreen) document.exitFullscreen();
                else if (document.webkitExitFullscreen) document.webkitExitFullscreen();
                return;
            }
            if (pseudoFull) { setPseudoFullscreen(false); return; }

            var target = stageEl || document.documentElement;
            var request = target.requestFullscreen || target.webkitRequestFullscreen;
            if (!request) { setPseudoFullscreen(true); return; }

            function fallback() { if (!pseudoFull) setPseudoFullscreen(true); }
            var seen = fsChanges;
            try {
                var res = request.call(target);
                if (res && typeof res.catch === 'function') res.catch(fallback);
                setTimeout(function () { if (isFullscreen()) showBar(); }, 500);
                // Certains environnements ignorent la demande sans erreur :
                // si aucune transition n'a eu lieu, on affiche le secours.
                setTimeout(function () {
                    if (fsChanges === seen && !document.fullscreenElement &&
                        !document.webkitFullscreenElement) fallback();
                }, 700);
            } catch (e) {
                fallback();
            }
        });
    }

}());
