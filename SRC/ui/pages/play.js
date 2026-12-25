/**
 * @file        play.js
 * @description Standalone CPC screen, meant to be embedded in another site
 *              (iframe or window). Reads ?width= and ?crop=1 (crop to the
 *              active area, no overscan), applies the CPC ratio and tells
 *              the user that the keyboard follows the click.
 * @author      Thierry MAIGNAN
 * @project     JS-CPC V2 — L'Amstrad dans votre navigateur
 * @depends     game.js (lecture de ?game= et ?cpctype=), Emulator_Setup.js
 */

'use strict';

(function () {

    /* CPC display ratio: the 783 × 272 buffer is displayed as 783 × 544
       (vertically doubled pixels), i.e. 544 / 783 ≈ 0.695. */
    var RATIO = 544 / 783;

    var DEFAULT_WIDTH = 640;
    var MIN_WIDTH     = 200;
    var MAX_WIDTH     = 1600;

    var params = new URLSearchParams(window.location.search);
    var canvas = document.getElementById('screen');
    var hint   = document.getElementById('play-hint');
    var viewport = document.getElementById('screen-viewport');

    // ?crop=1: displays only the active area of the CPC (no overscan).
    var CROP = params.get('crop') === '1';

    // ?lang=en|es: translated hint when the player is embedded from an
    // English or Spanish page (without the parameter, the page stays in French).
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
     * Applies the requested width, scaling down if the window
     * (or iframe) is smaller. The height follows the CPC ratio.
     * @returns {void}
     */
    var lastLayoutKey = '';

    /**
     * Notifies the WebGPU layer (if active) that the canvas box has
     * changed: its syncSize() is hooked to the resize event.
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

    /** Fullscreen must fill the screen, not stay a thumbnail at the
        width requested by ?width. Also covers fallback fullscreen
        (is-pseudo-fullscreen class, iframe without allow="fullscreen"). */
    function fullscreenBox() {
        return document.fullscreenElement || document.webkitFullscreenElement ||
               document.querySelector('.play-emulator.is-pseudo-fullscreen');
    }

    /**
     * Does the window fill the whole screen without using the Fullscreen API?
     * This is the case for F11, system fullscreen, a PWA or a kiosk:
     * `document.fullscreenElement` is then empty. 2 px tolerance to
     * ignore browser / system bars.
     * @returns {boolean}
     */
    function fillsScreen() {
        if (typeof screen === 'undefined' || !screen.width || !screen.height) return false;
        return window.innerWidth >= screen.width - 2 &&
               window.innerHeight >= screen.height - 2;
    }

    function isFullscreen() {
        return !!fullscreenBox() || fillsScreen();
    }

    function layout() {
        if (!canvas) return;
        var full       = isFullscreen();
        var availW     = window.innerWidth  || width;
        var availH     = window.innerHeight || Math.round(width * RATIO);
        // When entering fullscreen, the window size may still be the old
        // one: the fullscreen box is already at the right size.
        if (full) {
            var box = fullscreenBox();
            if (box && box.clientWidth && box.clientHeight) {
                availW = box.clientWidth;
                availH = box.clientHeight;
            }
        }
        

        var rect       = (CROP && typeof Video_Hardware !== 'undefined')
                         ? Video_Hardware.activeRect : null;

        // Crop to the active picture: the window takes the displayed area's
        // size and the canvas is shifted to hide the overscan.
        if (rect && rect.w > 0 && rect.h > 0) {
            var fullW = Video_Hardware.width - 15;
            var fullH = Video_Hardware.height;
            // Each CPC line is displayed as two pixels high (272 → 544).
            var activeH  = rect.h * 2;
            // The box keeps the ratio advertised to the generator (640:400).
            // When the blank character row has been removed, the image fills
            // the box (less than 5% stretching) instead of leaving a border strip.
            var nominalH = rect.w * (400 / 640);
            var boxH     = (activeH > nominalH || nominalH - activeH > 16)
                           ? activeH : nominalH;
            // Outside fullscreen: the requested width remains the limit.
            var scale = Math.min(full ? Infinity : width / rect.w,
                                 availW / rect.w, availH / boxH);

            if (isFinite(scale) && scale > 0) {
                // Inline positioning: the crop must work even
                // with a cached stylesheet (older version).
                if (viewport) {
                    viewport.classList.add('is-cropped');
                    viewport.style.position = 'relative';
                    viewport.style.display  = 'block';
                    viewport.style.overflow = 'hidden';
                    viewport.style.flex     = 'none';
                    viewport.style.width    = (rect.w * scale) + 'px';
                    viewport.style.height   = (boxH * scale) + 'px';
                }
                // The canvas is expressed as a percentage of the crop window:
                // offsets stay proportional whatever the resolution
                // (no negative pixel values).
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
        // Outside fullscreen: never larger than ?width (default 640).
        var scale      = Math.min(full ? Infinity : 1, availW / width, availH / baseHeight);

        canvas.style.width  = Math.max(1, Math.round(width * scale)) + 'px';
        canvas.style.height = Math.max(1, Math.round(baseHeight * scale)) + 'px';
        notifyGpu();
    }

    layout();
    window.addEventListener('resize', layout);
    window.addEventListener('orientationchange', layout);
    // Entering / leaving fullscreen: immediate recomputation, then after the
    // browser republishes the size (variable delay).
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
    // The active area is published by the emulator after startup: it is
    // followed without repainting every frame (the crop is stable per game).
    if (CROP) setInterval(layout, 500);

    /**
     * Gives keyboard focus to the document (essential in an iframe)
     * and clears the hint displayed over the screen.
     * @returns {void}
     */
    function focusPlayer() {
        if (hint) hint.classList.add('is-hidden');
        try { window.focus(); } catch (e) { /* silent */ }
    }

    ['pointerdown', 'touchstart', 'keydown'].forEach(function (type) {
        document.addEventListener(type, focusPlayer, { once: true, passive: true });
    });

    if (canvas) canvas.addEventListener('click', focusPlayer);

    /* ─────────────────────────────────────────────────────────────
       CONTROL BAR — ?ui=0 for a bare screen
       Text only, at the top of the screen: disk, protected reset, sound,
       fullscreen. The bar appears on mouse movement, keyboard focus and
       tap, then fades out.
       ───────────────────────────────────────────────────────────── */

    var SHOW_UI = params.get('ui') !== '0';
    var bar     = document.getElementById('play-controls');
    var toastEl = document.getElementById('play-toast');

    if (!bar) return;

    /* Geometry imposed by the script: the bar stays overlaid at the top of
       the window, even if the page or stylesheet comes from cache. */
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
     * Writes a command label: full version and short version
     * (displayed below 520 px by the stylesheet). Tolerates older
     * markup (cached page): no direct access on a missing element.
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

    /** Applies labels and titles in the page language. */
    function applyTexts() {
        if (diskBtn)  { diskBtn.setAttribute('title', S.diskTitle); setLabel(diskBtn, S.disk, S.diskShort); }
        if (resetBtn) { resetBtn.setAttribute('title', S.resetTitle); setLabel(resetBtn, S.reset, S.resetShort); }
        if (soundBtn) { soundBtn.setAttribute('title', S.soundTitle); setLabel(soundBtn, S.sound, S.soundShort); }
        if (fullBtn)  { fullBtn.setAttribute('title', S.fullTitle); setLabel(fullBtn, S.full, S.fullShort); }
    }
    applyTexts();

    /* ── Short message above the bar ─────────────────────────── */
    var toastTimer = null;
    function toast(message) {
        if (!toastEl) return;
        toastEl.textContent = message;
        toastEl.classList.add('is-visible');
        clearTimeout(toastTimer);
        toastTimer = setTimeout(function () { toastEl.classList.remove('is-visible'); }, 2400);
    }

    /* ── Showing / hiding the bar ────────────────────────────────
       Discreet: only the top strip of the screen (HOT_ZONE px) reveals
       it; the rest of the surface stays intact. */
    var HOT_ZONE = 44;
    var hideTimer = null;

    /** @param {number} y vertical pointer position, in pixels */
    function inHotZone(y) { return y >= 0 && y <= HOT_ZONE; }

    function showBar() {
        bar.classList.add('is-visible');
        clearTimeout(hideTimer);
        hideTimer = setTimeout(function () {
            // Do not hide the bar under the cursor or keyboard focus.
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
        // A touch tap also emits pointerleave: only react to the mouse.
        if (e.pointerType && e.pointerType !== 'mouse') return;
        clearTimeout(hideTimer);
        if (!bar.contains(document.activeElement)) bar.classList.remove('is-visible');
    });

    /* ── Disk: opens the drive A file picker ──────────────────── */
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

    /* ── Protected reset: double-click or long press (650 ms) ─── */
    var armed = false, armTimer = null, pressTimer = null, longFired = false;

    function doReset() {
        armed = false;
        longFired = true;
        clearTimeout(armTimer);
        if (resetBtn) resetBtn.classList.remove('is-armed');
        setLabel(resetBtn, S.reset, S.resetShort);
        if (typeof Emulator_Core !== 'undefined' && typeof Emulator_Core.hardReset === 'function') {
            Emulator_Core.hardReset();
            // Replay the media loading + Auto-Run sequence after the reset.
            if (typeof window.JSCPC_restartMediaAutoplay === 'function') {
                window.JSCPC_restartMediaAutoplay();
            }
            toast(S.resetDone);
        }
    }

    if (resetBtn) {
        resetBtn.addEventListener('click', function () {
            if (longFired) { longFired = false; return; }   // long press already handled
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

    /* ── Sound: muting / restoring the current volume ─────────── */
    var muted = false, lastVolume = 75;

    if (soundBtn) {
        soundBtn.addEventListener('click', function () {
            if (typeof Audio_Output !== 'undefined' && typeof Audio_Output.Resume === 'function') {
                try { Audio_Output.Resume(); } catch (e) { /* silent */ }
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

    /* ── Fullscreen (requires allow="fullscreen" in the iframe) ────
       If the browser refuses (iframe without permission), fall back to
       pseudo fullscreen: the emulator area fills the whole window. */
    var pseudoFull = false;

    function setPseudoFullscreen(on) {
        pseudoFull = on;
        if (stageEl) stageEl.classList.toggle('is-pseudo-fullscreen', on);
        document.documentElement.style.overflow = on ? 'hidden' : '';
        relayoutFullscreen();
        // The bar stays accessible to get back out (especially with a finger).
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
                // Some environments ignore the request without an error:
                // if no transition happened, show the fallback.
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
