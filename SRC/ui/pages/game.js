/**
 * @file        game.js
 * @description Logique de la page de jeu — Lecture des paramètres d'URL,
 *              chargement des ROMs, insertion du média et gestion de l'UI
 *              (overlay de chargement, boutons header, son, joystick, plein écran).
 * @author      Thierry MAIGNAN
 * @project     JS CPC V2 — L'Amstrad dans votre Navigateur
 * @depends     jQuery, Emulator_Core, CPU_Z80, Audio_Output, Config_Manager,
 *              DSK_Parser, SNA_Parser, Floppy_Drive_A, CPC_INPUT
 */

'use strict';

/* ─────────────────────────────────────────────────────────────
   STUB — launch_debugger()
   Requis par Emulator_Core ; le débogueur est désactivé sur game.html.
   ───────────────────────────────────────────────────────────── */
function launch_debugger() {
    try {
        if (typeof CPU_Z80 !== 'undefined') CPU_Z80.updateUI();
    } catch (e) { /* silencieux */ }
}

/* ─────────────────────────────────────────────────────────────
   RÉPERTOIRES PAR TYPE DE MÉDIA
   ───────────────────────────────────────────────────────────── */
var MEDIA_DIRS = {
    disc: '/DSK/',
    snap: '/SNA/',
    cart: '/CPR/'
};

/* ─────────────────────────────────────────────────────────────
   INTÉGRATION EXTERNE (play.html)
   ?game=<URL absolue du média> remplace le couple type/file :
   le média n'est plus cherché dans /DSK/, /SNA/ ou /CPR/.
   ───────────────────────────────────────────────────────────── */

/** Types de média déduits de l'extension du fichier distant. */
var MEDIA_TYPES_BY_EXT = { dsk: 'disc', sna: 'snap', cpr: 'cart' };

/** Identifiants du sélecteur machine pour chaque valeur de ?cpctype=. */
var MACHINE_BY_CPCTYPE = {
    '0': 'boot_cpc464',
    '1': 'boot_cpc664',
    '2': 'boot_cpc6128',
    '4': 'boot_6128plus'
};

/**
 * Nettoie et complète l'URL fournie en paramètre.
 * Les guillemets de l'exemple (?game="www.site.com/disk.dsk") sont retirés,
 * et un schéma https:// est ajouté quand seul le nom d'hôte est fourni.
 * @param {string} raw - Valeur brute du paramètre `game`.
 * @returns {string} URL utilisable, ou chaîne vide.
 */
function normalizeMediaUrl(raw) {
    var url = String(raw || '').trim().replace(/^["']+|["']+$/g, '');
    if (!url) return '';
    if (url.indexOf('//') === 0) return window.location.protocol + url;
    if (/^[a-z][a-z0-9+.-]*:/i.test(url)) return url;
    if (url.charAt(0) === '/') return window.location.origin + url;
    // « www.exemple.com/jeu.dsk » : schéma absent, hôte reconnaissable.
    if (/^[\w.-]+\.[a-z]{2,}(?::\d+)?(?:\/|$)/i.test(url)) return 'https://' + url;
    return url;
}

/**
 * Déduit le type de média de l'extension de l'URL (query string ignorée).
 * @param {string} url - URL du média.
 * @returns {'disc'|'snap'|'cart'|null}
 */
function guessMediaType(url) {
    var path = String(url).split('#')[0].split('?')[0].toLowerCase();
    var ext  = path.substring(path.lastIndexOf('.') + 1);
    return MEDIA_TYPES_BY_EXT[ext] || null;
}

/**
 * Extrait le nom de fichier d'une URL (dernier segment, décodé).
 * Sert à l'affichage et à l'auto-run, qui attend un nom de fichier DSK.
 * @param {string} url - URL du média.
 * @returns {string}
 */
function fileNameFromUrl(url) {
    var path = String(url).split('#')[0].split('?')[0];
    var name = path.substring(path.lastIndexOf('/') + 1);
    try { name = decodeURIComponent(name); } catch (e) { /* nom laissé tel quel */ }
    return name || 'media';
}

/**
 * Applique ?cpctype= au sélecteur machine avant le bootstrap des ROMs.
 * 0 = CPC 464, 1 = CPC 664, 2 = CPC 6128, 4 = CPC 6128 Plus.
 * @param {URLSearchParams} params - Paramètres de l'URL.
 * @returns {void}
 */
function applyCpcTypeParam(params) {
    var raw = params.get('cpctype');
    if (raw === null) return;
    var machine = MACHINE_BY_CPCTYPE[String(raw).trim()];
    if (!machine) return;
    var select = document.getElementById('snapshot');
    if (select) select.value = machine;
    // Mémorisé pour UI_Manager.bindSnapshotSelector(), qui remet le sélecteur à
    // « none » au démarrage : sans cela le choix serait perdu avant le boot.
    window._cpcTypeMachine = machine;
    window._cpcType = parseInt(String(raw).trim(), 10);
}

/* ─────────────────────────────────────────────────────────────
   LECTURE DES PARAMÈTRES D'URL
   Nouveau format : ?disc=X | ?snap=X | ?cart=X
   Encart        : ?game=<URL absolue> [&cpctype=0|1|2|4]
   Ancien format : ?type=disc&file=X  (rétrocompatibilité)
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

/* ── Affichage du nom du jeu dans le header ──────────────────── */
if (window.JSCPC_GAME && window.JSCPC_GAME.title) {
    document.getElementById('game-name-display').textContent = window.JSCPC_GAME.title;
    // On laisse le <title> SEO statique de la page /jeux/*.html intact
} else if (window._urlFile) {
    document.getElementById('game-name-display').textContent =
        window._urlFile.replace(/\.[^/.]+$/, '').replace(/[_\-]/g, ' ');
    document.title = 'JS CPC — ' + window._urlFile.replace(/\.[^/.]+$/, '');
} else {
    document.getElementById('game-name-display').textContent = jscpcT('Boot CPC');
    document.title = jscpcT('JS CPC - Démarrage');
}

/* ─────────────────────────────────────────────────────────────
   ILLUSTRATION DE CHARGEMENT
   Si /loading/<fichier>.png existe, elle remplace l'état du moteur
   (chargement, attente du prompt, auto-run). Sinon on garde l'overlay
   d'origine tel quel.
   ───────────────────────────────────────────────────────────── */
(function setupLoadingArt() {
    var file = window._urlFile;
    var ov   = document.getElementById('loading-overlay');
    // Un média externe (play.html?game=…) n'a pas d'illustration locale.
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
   HELPERS — Barre de progression & statut
   ───────────────────────────────────────────────────────────── */

/**
 * Met à jour la barre de progression et son libellé.
 * @param {number} pct   Pourcentage (0-100).
 * @param {string} label Texte affiché (HTML autorisé).
 */
function setLoadingProgress(pct, label) {
    var bar = document.getElementById('loading-bar');
    var lbl = document.getElementById('loading-label');
    if (bar) bar.style.width = Math.min(100, pct) + '%';
    if (lbl) lbl.innerHTML   = label;
}

/**
 * Met à jour la pastille de statut dans le header.
 * @param {string} text  Texte à afficher.
 * @param {string} state Classe CSS : 'loading' | 'running' | 'error'.
 */
function setStatus(text, state) {
    var pill = document.getElementById('status-pill');
    var span = document.getElementById('status');
    if (span) span.textContent = text;
    if (pill) pill.className   = 'status-pill ' + (state || 'loading');
}

/**
 * Cache l'overlay de chargement et tente de démarrer l'audio.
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
        try { await Audio_Output.Resume(); } catch (e) { /* silencieux */ }
    }, 300);
}

/* ─────────────────────────────────────────────────────────────
   AUDIO — Init au premier geste utilisateur
   ───────────────────────────────────────────────────────────── */
// L'init audio est déclenchée par le clic sur #btn-sound (bindGameHeader)
// ou automatiquement via bindSoundButton() dans Emulator_Setup.js.
// Pas de one('click') séparé : évite la race condition double-init.

/* ─────────────────────────────────────────────────────────────
   CHARGEMENT D'UN FICHIER MÉDIA VIA XHR
   ───────────────────────────────────────────────────────────── */

/**
 * Récupère un fichier binaire et rapporte la progression.
 * @param {string}   url       URL du fichier.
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
   INSERTION DU MÉDIA DANS L'ÉMULATEUR
   Appelée après hardReset() + délai d'init.
   ───────────────────────────────────────────────────────────── */

/**
 * Insère le média (DSK, SNA ou CPR) dans l'émulateur.
 * @param {string}    type     'disc' | 'snap' | 'cart'.
 * @param {Uint8Array} data    Contenu binaire du fichier.
 * @param {string}    filename Nom du fichier (sans chemin).
 */
function insertMedia(type, data, filename) {
    setLoadingProgress(95, jscpcT('Insertion du média...'));

    try {
        if (type === 'snap') {
            /* ── Snapshot .SNA ──────────────────────────────────── */
            if (typeof Snapshot_Manager === 'undefined') throw new Error(jscpcT('Snapshot_Manager non disponible'));
            Snapshot_Manager.loadSnapshot(data);

        } else if (type === 'cart') {
            /* ── Cartouche .CPR (CPC+) ──────────────────────────── */
            var cprPath = 'AUTOLOAD/' + filename;
            window.files          = window.files || {};
            window.files[cprPath] = data;
            window.currentCprPath = cprPath;

            // Une cartouche exige une machine CPC+ : on sélectionne le modèle
            // juste avant le reset. Le bootstrap de la page remet le sélecteur
            // à « none » après coup, donc on ne peut pas se contenter du
            // choix fait plus haut dans document.ready.
            var machineSelect = document.getElementById('snapshot');
            if (machineSelect) machineSelect.value = 'boot_6128plus';

            if (typeof Emulator_Core !== 'undefined') Emulator_Core.hardReset();

        } else {
            /* ── Disquette .DSK ─────────────────────────────────── */
            if (typeof Floppy_Drive_A === 'undefined') throw new Error(jscpcT('Floppy_Drive_A non disponible'));
            if (typeof DSK_Parser     === 'undefined') throw new Error(jscpcT('DSK_Parser non disponible'));

            Floppy_Drive_A.diskImage = DSK_Parser.parseFile(data);

            // Synchronise l'UI fantôme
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
                // Les caractères sont injectés par AutoType, exposé sur
                // CPC_INPUT (et non comme global `AutoType`).
                if (autoRunTarget &&
                    typeof CPC_INPUT !== 'undefined' && CPC_INPUT.keyboard) {
                    CPC_INPUT.keyboard.autotype('RUN"' + autoRunTarget + '\r');
                } else if (!autoRunTarget) {
                    console.warn('[game.js] AutoRun : automatique impossible, tapez RUN"FICHIER manuellement');
                }
                setTimeout(function () {
                    hideLoadingOverlay();
                    setStatus(jscpcT('En cours'), 'running');
                }, 600);
            }, 2000);

            return; // L'overlay est géré dans le setTimeout ci-dessus
        }

        // Snap / Cart / Boot : overlay fermé rapidement
        setLoadingProgress(100, jscpcT('Démarrage...'));
        setTimeout(function () {
            hideLoadingOverlay();
            setStatus(jscpcT('En cours'), 'running');
        }, 400);

    } catch (err) {
        console.error('[game.js] insertMedia error:', err);
        // Une erreur doit rester visible : on réaffiche l'état du moteur.
        var ovErr = document.getElementById('loading-overlay');
        if (ovErr) ovErr.classList.remove('has-art');
        setLoadingProgress(100, '⚠ ' + err.message);
        setStatus(jscpcT('Erreur'), 'error');
        setTimeout(hideLoadingOverlay, 2000);
    }
}

/* ─────────────────────────────────────────────────────────────
   SÉQUENCE PRINCIPALE — document.ready
   ───────────────────────────────────────────────────────────── */
$(document).ready(function () {

    /* ── 1. Initialisation des globaux ───────────────────────── */
    if (typeof window.files === 'undefined') window.files = {};

    /* ── 2. Neutralisation des boutons fantômes ─────────────── */
    // Détachement des handlers génériques — le reset est rebindé via UI_Manager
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

    // Volume slider fantôme
    if (typeof Config_Manager !== 'undefined' && typeof Config_Manager.initVolumeSlider === 'function') {
        Config_Manager.initVolumeSlider();
    }

    // Drives fantômes
    if (typeof attachDriveEvents === 'function') {
        try { attachDriveEvents(Floppy_Drive_B); } catch (e) { /* optionnel */ }
        try { attachDriveEvents(Tape_Recorder);  } catch (e) { /* optionnel */ }
    }

    /* ── 3. Boutons du header RÉEL ───────────────────────────── */
    // Bindings déplacés dans UI_DOM.js → UI_Manager.bindGameHeader()
    UI_Manager.bindGameHeader();

    /* ── Volume slider #volume-slider-ui (spécifique à game.html) ──────────
       Config_Manager.initVolumeSlider() cible #sound-volume (cpc-blank.html)
       et ne trouve rien ici → on bind manuellement avec resume du contexte.
       ───────────────────────────────────────────────────────────────────── */
    (function bindGameVolumeSlider() {
        var slider = document.getElementById('volume-slider-ui');
        if (!slider) return;

        slider.addEventListener('input', function () {
            var rawVol = parseFloat(this.value); // valeur brute 0–100

            // 1. Réveiller le contexte audio si suspendu (premier geste utilisateur)
            if (typeof Audio_Output !== 'undefined') {
                if (typeof Audio_Output.Resume === 'function') {
                    Audio_Output.Resume().catch(function () {});
                }
            }

            // 2. Synchroniser Config_Manager (applique la courbe log et met à jour Audio_Output.k)
            if (typeof Config_Manager !== 'undefined') {
                if (typeof Config_Manager.setVolume === 'function') {
                    Config_Manager.setVolume(rawVol); // setVolume attend 0–100
                } else {
                    // Fallback : appliquer la courbe manuellement
                    var normalized = Math.pow(rawVol / 100, 2);
                    Config_Manager.volume = normalized;
                    if (typeof Audio_Output !== 'undefined') Audio_Output.k = normalized;
                }
            }
        });
    }());

    // Synchronisation de la pastille de statut (mis à jour par Video_System.js)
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

    /* ── 4. Attente du boot (bootstrap partagé) ────────────────
       Les ROMs sont chargées par AppMain.loadInitialRoms() dans
       Emulator_Setup.js. La page ne doit PAS recharger les ROMs ni
       relancer hardReset() en parallèle : ce second reset tombe parfois
       après l'insertion du média, appelle keyboard.init() (qui vide la
       file AutoType) et relance le BASIC — l'AutoRun « RUN"FICHIER »
       n'est alors jamais tapé. On attend donc que le bootstrap ait fini.
       ───────────────────────────────────────────────────────── */
    setLoadingProgress(20, jscpcT('Chargement des ROMs...'));
    setStatus(jscpcT('Chargement...'), 'loading');

    /**
     * Appelle cb() dès que le bootstrap partagé a démarré le Z80
     * (ROMs chargées + hardReset + resume terminés).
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

    whenEmulatorRunning(function () {
        /* ── 5. Chargement & insertion du média ─────────────────── */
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
            // Pas de fichier → boot BASIC standard
            setTimeout(function () {
                hideLoadingOverlay();
                setStatus(jscpcT('Prêt'), 'running');
            }, 1200);
        }
    });

}); // fin document.ready
