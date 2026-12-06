/**
 * @file        i18n.js
 * @description Traduction des libellés de l'interface émulateur.
 *              Les pages anglaises ou espagnoles injectent, avant ce script :
 *                window.JSCPC_LANG   = 'en' | 'es';
 *                window.JSCPC_UI_EN  = { "libellé FR": "English label", … };
 *                window.JSCPC_UI_ES  = { "libellé FR": "Etiqueta en español", … };
 *              Sans ces objets, jscpcT()/jscpcF() renvoient le texte français :
 *              le comportement des pages FR est inchangé.
 * @project     JS CPC V2 — The Amstrad in your browser
 */

'use strict';

(function () {
    var lang = window.JSCPC_LANG;
    var dict = null;

    if (lang === 'en') dict = window.JSCPC_UI_EN || null;
    else if (lang === 'es') dict = window.JSCPC_UI_ES || null;

    /**
     * Traduit un libellé français dans la langue de la page (EN/ES sinon FR).
     * @param {string} fr Libellé source, utilisé comme clé.
     * @returns {string}
     */
    window.jscpcT = function (fr) {
        if (!dict) return fr;
        return Object.prototype.hasOwnProperty.call(dict, fr) ? dict[fr] : fr;
    };

    /**
     * Traduit puis remplace les jetons {nom} par leur valeur.
     * @param {string} fr   Libellé source (clé du dictionnaire).
     * @param {Object} vars Valeurs des jetons.
     * @returns {string}
     */
    window.jscpcF = function (fr, vars) {
        var out = window.jscpcT(fr);
        if (vars) {
            Object.keys(vars).forEach(function (key) {
                out = out.split('{' + key + '}').join(vars[key]);
            });
        }
        return out;
    };
}());
