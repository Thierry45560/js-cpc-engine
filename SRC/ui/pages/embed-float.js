/**
 * @file        embed-float.js
 * @description Floating window of the JS-CPC emulator: displays play.html in
 *              an iframe placed above the host page. Unlike window.open(), no
 *              browser window is created: no address bar, no popup blocking.
 * @author      Thierry MAIGNAN
 * @project     JS-CPC V2 — L'Amstrad dans votre navigateur
 * @usage       Load this script once per page, then call
 *              JSCPCFloat.open(urlPlayHtml, width, height).
 */

'use strict';

var JSCPCFloat = (function () {

    var BAR_H  = 34;
    var CSS_ID = 'jscpc-float-css';

    // Host page in French, English or Spanish (pages /en/ and /es/).
    var LANG = (document.documentElement.lang || 'fr').slice(0, 2);
    var LABELS = {
        fr: { close: 'Fermer', frame: 'JS-CPC — émulateur Amstrad CPC' },
        en: { close: 'Close',  frame: 'JS-CPC — Amstrad CPC emulator' },
        es: { close: 'Cerrar', frame: 'JS-CPC — emulador Amstrad CPC' }
    }[LANG] || { close: 'Fermer', frame: 'JS-CPC — émulateur Amstrad CPC' };

    var veil  = null;
    var win   = null;
    var bar   = null;
    var body  = null;
    var frame = null;
    var drag  = null;
    var tx    = 0;
    var ty    = 0;
    var current = null;

    var CSS =
        '.jscpc-float-veil{position:fixed;inset:0;z-index:2147483000;background:rgba(3,7,18,.72);' +
        'display:flex;align-items:center;justify-content:center;padding:16px}' +
        '.jscpc-float-veil[hidden]{display:none}' +
        '.jscpc-float-win{position:relative;display:flex;flex-direction:column;background:#000;' +
        'border-radius:10px;overflow:hidden;' +
        'box-shadow:0 0 0 1px #334155,0 24px 70px rgba(0,0,0,.65);max-width:96vw;max-height:94vh}' +
        '.jscpc-float-bar{display:flex;align-items:center;gap:10px;height:34px;padding:0 6px 0 12px;' +
        'background:#111c2e;color:#cbd5e1;font:600 12px/1 system-ui,sans-serif;' +
        'cursor:move;user-select:none;touch-action:none}' +
        '.jscpc-float-title{flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}' +
        '.jscpc-float-close{width:26px;height:26px;border:0;border-radius:6px;background:transparent;' +
        'color:#94a3b8;font-size:15px;line-height:1;cursor:pointer}' +
        '.jscpc-float-close:hover{background:#334155;color:#fff}' +
        '.jscpc-float-body{overflow:hidden}' +
        '.jscpc-float-body iframe{border:0;display:block;background:#000}';

    /** Adds the window stylesheet (once only). */
    function injectCss() {
        if (document.getElementById(CSS_ID)) return;
        var style = document.createElement('style');
        style.id = CSS_ID;
        style.textContent = CSS;
        (document.head || document.documentElement).appendChild(style);
    }

    /** Builds the window on the first call, then reuses it. */
    function ensure() {
        if (veil) return;
        injectCss();

        veil = document.createElement('div');
        veil.className = 'jscpc-float-veil';
        veil.hidden = true;
        veil.setAttribute('role', 'dialog');
        veil.setAttribute('aria-modal', 'true');
        veil.setAttribute('aria-label', LABELS.frame);

        win = document.createElement('div');
        win.className = 'jscpc-float-win';

        bar = document.createElement('div');
        bar.className = 'jscpc-float-bar';

        var title = document.createElement('span');
        title.className = 'jscpc-float-title';
        title.textContent = 'JS-CPC — Amstrad CPC';

        var close = document.createElement('button');
        close.type = 'button';
        close.className = 'jscpc-float-close';
        close.setAttribute('aria-label', LABELS.close);
        close.textContent = '✕';
        close.addEventListener('click', closeWindow);

        body = document.createElement('div');
        body.className = 'jscpc-float-body';

        bar.appendChild(title);
        bar.appendChild(close);
        win.appendChild(bar);
        win.appendChild(body);
        veil.appendChild(win);
        document.body.appendChild(veil);

        // Click on the dimmed backdrop (outside the window): close.
        veil.addEventListener('pointerdown', function (e) {
            if (e.target === veil) closeWindow();
        });

        bar.addEventListener('pointerdown', startDrag);
        bar.addEventListener('pointermove', moveDrag);
        bar.addEventListener('pointerup', endDrag);
        bar.addEventListener('pointercancel', endDrag);

        document.addEventListener('keydown', function (e) {
            if (e.key === 'Escape' && !veil.hidden) closeWindow();
        });
        window.addEventListener('resize', function () {
            if (!veil.hidden) fit();
        });
    }

    /**
     * Fits the window to the screen: the iframe is scaled down proportionally
     * rather than making the window overflow and show scrollbars.
     * @returns {void}
     */
    function fit() {
        if (!current || !frame) return;
        var availW = Math.max(200, window.innerWidth  - 32);
        var availH = Math.max(120, window.innerHeight - 32 - BAR_H);
        var scale  = Math.min(1, availW / current.w, availH / current.h);
        var shownW = Math.max(1, Math.round(current.w * scale));
        var shownH = Math.max(1, Math.round(current.h * scale));

        frame.width  = shownW;
        frame.height = shownH;
        frame.style.width  = shownW + 'px';
        frame.style.height = shownH + 'px';
        win.style.width  = shownW + 'px';
        win.style.height = (shownH + BAR_H) + 'px';
    }

    /* ── Dragging via the title bar ────────────────────────────────────── */

    /**
     * @param {PointerEvent} e
     * @returns {void}
     */
    function startDrag(e) {
        if (e.button !== 0 || e.target.closest('.jscpc-float-close')) return;
        drag = { x: e.clientX, y: e.clientY, tx: tx, ty: ty };
        // Capture keeps the events even when the pointer moves over the
        // iframe (otherwise dragging stops dead).
        try { bar.setPointerCapture(e.pointerId); } catch (err) { /* silent */ }
        e.preventDefault();
    }

    /** @param {PointerEvent} e @returns {void} */
    function moveDrag(e) {
        if (!drag) return;
        tx = drag.tx + (e.clientX - drag.x);
        ty = drag.ty + (e.clientY - drag.y);
        win.style.transform = 'translate(' + tx + 'px,' + ty + 'px)';
    }

    /** @param {PointerEvent} e @returns {void} */
    function endDrag(e) {
        if (!drag) return;
        drag = null;
        try { bar.releasePointerCapture(e.pointerId); } catch (err) { /* silent */ }
    }

    /* ── Opening / closing ─────────────────────────────────────────────── */

    /**
     * Opens (or reuses) the floating window on a play.html URL.
     * @param {string} url  play.html URL (with its parameters).
     * @param {number} w    Screen width in pixels.
     * @param {number} h    Screen height in pixels (without the title bar).
     * @returns {void}
     */
    function open(url, w, h) {
        ensure();

        var width  = Math.max(200, parseInt(w, 10) || 480);
        var height = Math.max(120, parseInt(h, 10) || Math.round(width * 544 / 783));

        if (!frame || frame.getAttribute('src') !== url) {
            body.textContent = '';
            frame = document.createElement('iframe');
            frame.src = url;
            frame.title = LABELS.frame;
            frame.setAttribute('allow', 'autoplay');
            body.appendChild(frame);
        }

        current = { w: width, h: height };

        tx = 0;
        ty = 0;
        win.style.transform = '';
        veil.hidden = false;
        fit();
    }

    /** Closes the window and stops the emulator (the iframe is removed). */
    function closeWindow() {
        if (!veil || veil.hidden) return;
        veil.hidden = true;
        body.textContent = '';
        frame = null;
        current = null;
        tx = 0;
        ty = 0;
        win.style.transform = '';
    }

    return { open: open, close: closeWindow };

}());
