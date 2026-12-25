/**
 * @file        game.js
 * @description Game page logic — reads URL parameters, loads ROMs, inserts
 *              the media and manages the UI (loading overlay, header buttons,
 *              sound, joystick, fullscreen).
 * @author      Thierry MAIGNAN
 * @project     JS-CPC V2 — L'Amstrad dans votre navigateur
 * @depends     jQuery, Emulator_Core, CPU_Z80, Audio_Output, Config_Manager,
 *              DSK_Parser, SNA_Parser, Floppy_Drive_A, CPC_INPUT
 */

'use strict';

/* ─────────────────────────────────────────────────────────────
   STUB — launch_debugger()
   Required by Emulator_Core; the debugger is disabled on game.html.
   ───────────────────────────────────────────────────────────── */
function launch_debugger() {
    try {
        if (typeof CPU_Z80 !== 'undefined') CPU_Z80.updateUI();
    } catch (e) { /* silent */ }
}

/* ─────────────────────────────────────────────────────────────
   MEDIA DIRECTORIES BY TYPE
   ───────────────────────────────────────────────────────────── */
var MEDIA_DIRS = {
    disc: '/DSK/',
    snap: '/SNA/',
    cart: '/CPR/'
};

/* ─────────────────────────────────────────────────────────────
   EXTERNAL EMBEDDING (play.html)
   ?game=<absolute media URL> replaces the type/file pair:
   the media is no longer looked up in /DSK/, /SNA/ or /CPR/.
   ───────────────────────────────────────────────────────────── */

/** Media types inferred from the remote file extension. */
var MEDIA_TYPES_BY_EXT = { dsk: 'disc', sna: 'snap', cpr: 'cart' };

/** Machine selector identifiers for each ?cpctype= value. */
var MACHINE_BY_CPCTYPE = {
    '0': 'boot_cpc464',
    '1': 'boot_cpc664',
    '2': 'boot_cpc6128',
    '4': 'boot_6128plus',
    'gx4000': 'boot_gx4000'
};

/**
 * Cleans and completes the URL supplied as a parameter.
 * Quotes from the example (?game="www.site.com/disk.dsk") are removed,
 * and an https:// scheme is added when only the host name is supplied.
 * @param {string} raw - Raw value of the `game` parameter.
 * @returns {string} Usable URL, or an empty string.
 */
function normalizeMediaUrl(raw) {
    var url = String(raw || '').trim().replace(/^["']+|["']+$/g, '');
    if (!url) return '';
    if (url.indexOf('//') === 0) return window.location.protocol + url;
    if (/^[a-z][a-z0-9+.-]*:/i.test(url)) return url;
    if (url.charAt(0) === '/') return window.location.origin + url;
    // "www.example.com/game.dsk": no scheme, recognisable host.
    if (/^[\w.-]+\.[a-z]{2,}(?::\d+)?(?:\/|$)/i.test(url)) return 'https://' + url;
    return url;
}

/**
 * Infers the media type from the URL extension (query string ignored).
 * @param {string} url - Media URL.
 * @returns {'disc'|'snap'|'cart'|null}
 */
function guessMediaType(url) {
    var path = String(url).split('#')[0].split('?')[0].toLowerCase();
    var ext  = path.substring(path.lastIndexOf('.') + 1);
    return MEDIA_TYPES_BY_EXT[ext] || null;
}

/**
 * Extracts the file name from a URL (last segment, decoded).
 * Used for display and auto-run, which expects a DSK file name.
 * @param {string} url - Media URL.
 * @returns {string}
 */
function fileNameFromUrl(url) {
    var path = String(url).split('#')[0].split('?')[0];
    var name = path.substring(path.lastIndexOf('/') + 1);
    try { name = decodeURIComponent(name); } catch (e) { /* name left as is */ }
    return name || 'media';
}

/**
 * Applies ?cpctype= to the machine selector before the ROM bootstrap.
 * 0 = CPC 464, 1 = CPC 664, 2 = CPC 6128, 4 = CPC 6128 Plus,
 * gx4000 = GX4000 (same ASIC profile as the 6128 Plus).
 * @param {URLSearchParams} params - URL parameters.
 * @returns {void}
 */
function applyCpcTypeParam(params) {
    var raw = params.get('cpctype');
    if (raw === null) return;
    var machine = MACHINE_BY_CPCTYPE[String(raw).trim()];
    if (!machine) return;
    var select = document.getElementById('snapshot');
    if (select) select.value = machine;
    // Stored for UI_Manager.bindSnapshotSelector(), which resets the selector
    // to "none" on startup: otherwise the choice would be lost before boot.
    window._cpcTypeMachine = machine;
    window._cpcType = parseInt(String(raw).trim(), 10);
}

/* ─────────────────────────────────────────────────────────────
   READING URL PARAMETERS
   New format : ?disc=X | ?snap=X | ?cart=X
   Embed      : ?game=<absolute URL> [&cpctype=0|1|2|4|gx4000]
   Old format : ?type=disc&file=X  (backwards compatibility)
   ───────────────────────────────────────────────────────────── */
(function parseUrlParams() {
    var params = new URLSearchParams(window.location.search);
    var _type, _file;
    var _externalUrl = null;

    if      (params.get('disc')) { _type = 'disc'; _file = params.get('disc'); }
    else if (params.get('snap')) { _type = 'snap'; _file = params.get('snap'); }
    else if (params.get('cart')) { _type = 'cart'; _file = params.get('cart'); }
    else if (params.get('file')) {
        _type = (params.get('type') || 'disc').toLowerCase();
        _file = params.get('file');
    } else if (params.get('game')) {
        _externalUrl = normalizeMediaUrl(params.get('game'));
        if (_externalUrl) {
            _type = (params.get('type') || guessMediaType(_externalUrl) || 'disc').toLowerCase();
            _file = fileNameFromUrl(_externalUrl);
        }
    } else if (window.JSCPC_GAME && window.JSCPC_GAME.file) {
        _type = (window.JSCPC_GAME.type || 'disc').toLowerCase();
        _file = window.JSCPC_GAME.file;
    }

    window._urlType       = _type  || null;
    window._urlFile       = _file  || null;
    window._externalMedia = !!_externalUrl;
    window._mediaDir      = _type  ? (MEDIA_DIRS[_type] || '/DSK/') : null;
    window._fullPath      = _externalUrl || ((_type && _file) ? (window._mediaDir + _file) : null);

    applyCpcTypeParam(params);
}());

/* ── Display of the game name in the header ──────────────────── */
if (window.JSCPC_GAME && window.JSCPC_GAME.title) {
    document.getElementById('game-name-display').textContent = window.JSCPC_GAME.title;
    // The static SEO <title> of the /jeux/*.html page is left intact
} else if (window._urlFile) {
    document.getElementById('game-name-display').textContent =
        window._urlFile.replace(/\.[^/.]+$/, '').replace(/[_\-]/g, ' ');
    document.title = 'JS-CPC — ' + window._urlFile.replace(/\.[^/.]+$/, '');
} else {
    document.getElementById('game-name-display').textContent = jscpcT('Boot CPC');
    document.title = jscpcT('JS-CPC - Démarrage');
}

/* ─────────────────────────────────────────────────────────────
   LOADING ARTWORK
   If /loading/<file>.png exists, it replaces the engine state
   (loading, waiting for the prompt, auto-run). Otherwise the original
   overlay is kept as is.
   ───────────────────────────────────────────────────────────── */
(function setupLoadingArt() {
    var file = window._urlFile;
    var ov   = document.getElementById('loading-overlay');
    // An external media (play.html?game=…) has no local artwork.
    if (!file || !ov || window._externalMedia) return;
    if (file.indexOf(',') !== -1) file = file.split(',')[0];

    var img = new Image();
    img.className = 'loading-art';
    img.alt = '';
    img.onload = function () {
        ov.insertBefore(img, ov.firstChild);
        ov.classList.add('has-art');
    };
    img.src = '/loading/' + encodeURIComponent(file) + '.png';
}());

/* ─────────────────────────────────────────────────────────────
   HELPERS — Progress bar & status
   ───────────────────────────────────────────────────────────── */

/**
 * Updates the progress bar and its label.
 * @param {number} pct   Percentage (0-100).
 * @param {string} label Displayed text (HTML allowed).
 */
function setLoadingProgress(pct, label) {
    var bar = document.getElementById('loading-bar');
    var lbl = document.getElementById('loading-label');
    if (bar) bar.style.width = Math.min(100, pct) + '%';
    if (lbl) lbl.innerHTML   = label;
}

/**
 * Updates the status pill in the header.
 * @param {string} text  Text to display.
 * @param {string} state CSS class: 'loading' | 'running' | 'error'.
 */
function setStatus(text, state) {
    var pill = document.getElementById('status-pill');
    var span = document.getElementById('status');
    if (span) span.textContent = text;
    if (pill) pill.className   = 'status-pill ' + (state || 'loading');
}

/**
 * Hides the loading overlay and tries to start audio.
 */
function hideLoadingOverlay() {
    var ov = document.getElementById('loading-overlay');
    if (ov) {
        ov.classList.add('hidden');
        setTimeout(function () { if (ov.parentNode) ov.parentNode.removeChild(ov); }, 600);
    }
    setTimeout(async function () {
        if (typeof Audio_Output   === 'undefined') return;
        if (typeof Config_Manager !== 'undefined' && !Config_Manager.soundEnabled) return;
        try { await Audio_Output.Resume(); } catch (e) { /* silent */ }
    }, 300);
}

/* ─────────────────────────────────────────────────────────────
   AUDIO — Init on the first user gesture
   ───────────────────────────────────────────────────────────── */
// Audio init is triggered by the click on #btn-sound (bindGameHeader)
// or automatically through bindSoundButton() in Emulator_Setup.js.
// No separate one('click'): avoids the double-init race condition.

/* ─────────────────────────────────────────────────────────────
   LOADING A MEDIA FILE VIA XHR
   ───────────────────────────────────────────────────────────── */

/**
 * Fetches a binary file and reports progress.
 * @param {string}   url       File URL.
 * @param {Function} onSuccess Callback(Uint8Array).
 * @param {Function} onError   Callback(errorMessage).
 */
function fetchMedia(url, onSuccess, onError) {
    var xhr          = new XMLHttpRequest();
    xhr.open('GET', url, true);
    xhr.responseType = 'arraybuffer';

    xhr.onprogress = function (e) {
        if (e.lengthComputable) {
            var pct = 60 + Math.round((e.loaded / e.total) * 30);
            setLoadingProgress(pct, jscpcF('Chargement du média : <span>{kb} Ko</span>', {
                kb: Math.round(e.loaded / 1024)
            }));
        }
    };

    xhr.onload = function () {
        if (xhr.status === 200 || xhr.status === 0) {
            onSuccess(new Uint8Array(xhr.response));
        } else {
            onError(jscpcF('HTTP {code} lors du chargement de {url}', { code: xhr.status, url: url }));
        }
    };

    xhr.onerror = function () {
        onError(jscpcF('Impossible de charger : {url}', { url: url }));
    };

    xhr.send();
}

/* ─────────────────────────────────────────────────────────────
   INSERTING THE MEDIA INTO THE EMULATOR
   Called after hardReset() + init delay.
   ───────────────────────────────────────────────────────────── */

/**
 * Inserts the media (DSK, SNA or CPR) into the emulator.
 * @param {string}    type     'disc' | 'snap' | 'cart'.
 * @param {Uint8Array} data    Binary content of the file.
 * @param {string}    filename File name (without path).
 */
function insertMedia(type, data, filename) {
    setLoadingProgress(95, jscpcT('Insertion du média...'));

    try {
        if (type === 'snap') {
            /* ── Snapshot .SNA ──────────────────────────────────── */
            if (typeof Snapshot_Manager === 'undefined') throw new Error(jscpcT('Snapshot_Manager non disponible'));
            Snapshot_Manager.loadSnapshot(data);

        } else if (type === 'cart') {
            /* ── .CPR cartridge (CPC+) ──────────────────────────── */
            var cprPath = 'AUTOLOAD/' + filename;
            window.files          = window.files || {};
            window.files[cprPath] = data;
            window.currentCprPath = cprPath;

            // A cartridge requires a CPC+ machine: the model is selected
            // just before the reset. The page bootstrap resets the selector
            // to "none" afterwards, so the choice made earlier in
            // document.ready cannot be relied upon.
            var machineSelect = document.getElementById('snapshot');
            var keepGx4000 = (window._cpcTypeMachine === 'boot_gx4000')
                || (machineSelect && machineSelect.value === 'boot_gx4000');
            if (machineSelect) {
                if (keepGx4000) {
                    var hasGxOption = Array.prototype.some.call(
                        machineSelect.options,
                        function (opt) { return opt.value === 'boot_gx4000'; }
                    );
                    if (!hasGxOption) {
                        var gxOption = document.createElement('option');
                        gxOption.value = 'boot_gx4000';
                        gxOption.textContent = 'GX4000';
                        machineSelect.appendChild(gxOption);
                    }
                    machineSelect.value = 'boot_gx4000';
                } else {
                    machineSelect.value = 'boot_6128plus';
                }
            }

            if (typeof Emulator_Core !== 'undefined') Emulator_Core.hardReset();

        } else {
            /* ── .DSK disk ──────────────────────────────────────── */
            if (typeof Floppy_Drive_A === 'undefined') throw new Error(jscpcT('Floppy_Drive_A non disponible'));
            if (typeof DSK_Parser     === 'undefined') throw new Error(jscpcT('DSK_Parser non disponible'));

            Floppy_Drive_A.diskImage = DSK_Parser.parseFile(data);

            // Synchronises the ghost UI
            $('#drivea-filename').text(filename);
            $('#drivea-eject').removeClass('disabled-button').addClass('button');

            // Flash LED Drive A
            var led = document.getElementById('drivea-led');
            if (led) {
                led.classList.add('active');
                setTimeout(function () { led.classList.remove('active'); }, 1000);
            }

            // ── AUTO-RUN ─────────────────────────────────────────
            var autoRunTarget = null;
            if ($('#autorun-option').is(':checked')) {
                try {
                    var fileList   = DSK_Parser.getDirectory(Floppy_Drive_A.diskImage);
                    autoRunTarget  = (typeof getAutoRunTarget === 'function')
                        ? getAutoRunTarget(fileList, filename)
                        : null;
                    if (autoRunTarget) {
                        console.log('[game.js] AutoRun → ' + autoRunTarget);
                    } else {
                        console.warn('[game.js] AutoRun : aucune cible trouvée dans le catalogue');
                    }
                } catch (e) {
                    console.warn('[game.js] AutoRun : erreur scan catalogue', e);
                }
            }

            setLoadingProgress(90, jscpcT('Attente du prompt BASIC...'));
            setTimeout(function () {
                setLoadingProgress(98, jscpcT('Auto-Run...'));
                // Characters are injected by AutoType, exposed on
                // CPC_INPUT (not as a global `AutoType`).
                if (autoRunTarget &&
                    typeof CPC_INPUT !== 'undefined' && CPC_INPUT.keyboard) {
                    CPC_INPUT.keyboard.autotype('RUN"' + autoRunTarget + '\r');
                } else if (!autoRunTarget && $('#autorun-option').is(':checked')) {
                    // Only when the user requested auto-run: a disabled
                    // auto-run is not a failure.
                    console.warn('[game.js] AutoRun : automatique impossible, tapez RUN"FICHIER manuellement');
                }
                setTimeout(function () {
                    hideLoadingOverlay();
                    setStatus(jscpcT('En cours'), 'running');
                }, 600);
            }, 2000);

            return; // The overlay is handled in the setTimeout above
        }

        // Snap / Cart / Boot: overlay closed quickly
        setLoadingProgress(100, jscpcT('Démarrage...'));
        setTimeout(function () {
            hideLoadingOverlay();
            setStatus(jscpcT('En cours'), 'running');
        }, 400);

    } catch (err) {
        console.error('[game.js] insertMedia error:', err);
        // An error must stay visible: the engine state is shown again.
        var ovErr = document.getElementById('loading-overlay');
        if (ovErr) ovErr.classList.remove('has-art');
        setLoadingProgress(100, '⚠ ' + err.message);
        setStatus(jscpcT('Erreur'), 'error');
        setTimeout(hideLoadingOverlay, 2000);
    }
}

/* ─────────────────────────────────────────────────────────────
   MAIN SEQUENCE — document.ready
   ───────────────────────────────────────────────────────────── */
$(document).ready(function () {

    /* ── 1. Initialising globals ─────────────────────────────── */
    if (typeof window.files === 'undefined') window.files = {};

    /* ── 2. Neutralising ghost buttons ───────────────────────── */
    // Detaching generic handlers — reset is rebound through UI_Manager
    $('#button-reset').off('click').on('click', function () {
        if (typeof Emulator_Core !== 'undefined') Emulator_Core.hardReset();
    });
    $('#button-run').off('click');
    $('#button-step').off('click');
    $('#button-stepover').off('click');
    $('#button-turbo').off('click');
    $('#checkbox-settings').off('click');
    $('#option-panel-overlay').off('click');
    $('#settings-close').off('click');

    // Ghost volume slider
    if (typeof Config_Manager !== 'undefined' && typeof Config_Manager.initVolumeSlider === 'function') {
        Config_Manager.initVolumeSlider();
    }

    // Ghost drives
    if (typeof attachDriveEvents === 'function') {
        try { attachDriveEvents(Floppy_Drive_B); } catch (e) { /* optional */ }
        try { attachDriveEvents(Tape_Recorder);  } catch (e) { /* optional */ }
    }

    /* ── 3. REAL header buttons ───────────────────────────────── */
    // Bindings moved to UI_DOM.js → UI_Manager.bindGameHeader()
    UI_Manager.bindGameHeader();

    /* ── Volume slider #volume-slider-ui (specific to game.html) ───────────
       Config_Manager.initVolumeSlider() targets #sound-volume (emulateur-amstrad-cpc.html)
       and finds nothing here → bind manually with context resume.
       ───────────────────────────────────────────────────────────────────── */
    (function bindGameVolumeSlider() {
        var slider = document.getElementById('volume-slider-ui');
        if (!slider) return;

        slider.addEventListener('input', function () {
            var rawVol = parseFloat(this.value); // raw value 0–100

            // 1. Wake the audio context if suspended (first user gesture)
            if (typeof Audio_Output !== 'undefined') {
                if (typeof Audio_Output.Resume === 'function') {
                    Audio_Output.Resume().catch(function () {});
                }
            }

            // 2. Sync Config_Manager (applies the log curve and updates Audio_Output.k)
            if (typeof Config_Manager !== 'undefined') {
                if (typeof Config_Manager.setVolume === 'function') {
                    Config_Manager.setVolume(rawVol); // setVolume expects 0–100
                } else {
                    // Fallback: apply the curve manually
                    var normalized = Math.pow(rawVol / 100, 2);
                    Config_Manager.volume = normalized;
                    if (typeof Audio_Output !== 'undefined') Audio_Output.k = normalized;
                }
            }
        });
    }());

    // Status pill synchronisation (updated by Video_System.js)
    var _lastStatus = '';
    setInterval(function () {
        var s = $('#status').text();
        if (s && s !== _lastStatus) {
            _lastStatus = s;
            var stateClass = 'loading';
            if (s === 'Running' || s === jscpcT('En cours')) stateClass = 'running';
            else if (s.toLowerCase().indexOf(jscpcT('erreur')) >= 0) stateClass = 'error';
            else if (s === jscpcT('Prêt'))                   stateClass = 'running';
            $('#status-pill').attr('class', 'status-pill ' + stateClass);
        }
    }, 300);

    /* ── 4. Waiting for boot (shared bootstrap) ─────────────────
       ROMs are loaded by AppMain.loadInitialRoms() in
       Emulator_Setup.js. The page must NOT reload the ROMs or call
       hardReset() again in parallel: that second reset sometimes
       happens after media insertion, calls keyboard.init() (which empties
       the AutoType queue) and restarts BASIC — the "RUN"FILE" AutoRun
       is then never typed. Wait for the bootstrap to finish.
       ───────────────────────────────────────────────────────── */
    setLoadingProgress(20, jscpcT('Chargement des ROMs...'));
    setStatus(jscpcT('Chargement...'), 'loading');

    /**
     * Calls cb() once the shared bootstrap has started the Z80
     * (ROMs loaded + hardReset + resume finished).
     * @param {Function} cb Callback.
     */
    function whenEmulatorRunning(cb) {
        var waited = 0;
        var timer  = setInterval(function () {
            waited += 100;
            var running = (typeof Emulator_Core !== 'undefined') && !Emulator_Core.isPaused;
            if (running || waited >= 20000) {
                clearInterval(timer);
                setLoadingProgress(55, jscpcT('Démarrage du Z80...'));
                setStatus(jscpcT('Démarrage...'), 'loading');
                cb();
            }
        }, 100);
    }

    /**
     * Fetches the requested media, inserts it and starts its Auto-Run.
     * Shared by the initial boot and by the reset button (play.html).
     * @returns {void}
     */
    function loadMediaAndAutoplay() {
        /* ── 5. Loading & inserting the media ───────────────────── */
        if (window._fullPath) {
            setLoadingProgress(60, jscpcF('Chargement : <span>{file}</span>', { file: window._urlFile }));
            fetchMedia(
                window._fullPath,
                function (data) {
                    setTimeout(function () {
                        insertMedia(window._urlType, data, window._urlFile);
                    }, 800);
                },
                function (errMsg) {
                    console.error('[game.js] Erreur média :', errMsg);
                    setLoadingProgress(100, '⚠ ' + errMsg);
                    setStatus(jscpcT('Erreur média'), 'error');
                    setTimeout(function () {
                        hideLoadingOverlay();
                        setStatus(jscpcT('Boot BASIC'), 'running');
                    }, 2500);
                }
            );
        } else {
            // No file → standard BASIC boot
            setTimeout(function () {
                hideLoadingOverlay();
                setStatus(jscpcT('Prêt'), 'running');
            }, 1200);
        }
    }

    /**
     * Replays the media loading and Auto-Run sequence after a hard reset.
     * Exposed for the play.html reset button; the caller resets the CPC first.
     * @returns {void}
     */
    window.JSCPC_restartMediaAutoplay = function () {
        if (!window._fullPath) return;
        whenEmulatorRunning(loadMediaAndAutoplay);
    };

    whenEmulatorRunning(loadMediaAndAutoplay);

}); // end document.ready
