/**
 * @file        i18n.js
 * @description Translation of the emulator UI labels.
 *              English and Spanish pages inject, before this script:
 *                window.JSCPC_LANG   = 'en' | 'es';
 *                window.JSCPC_UI_EN  = { "<French UI label>": "English label", … };
 *                window.JSCPC_UI_ES  = { "<French UI label>": "Etiqueta en español", … };
 *              Without these objects, jscpcT()/jscpcF() return the French text:
 *              FR pages behave as before.
 * @project     JS-CPC V2 — The Amstrad in your browser
 */

'use strict';

(function () {
    var lang = window.JSCPC_LANG;
    var dict = null;

    if (lang === 'en') dict = window.JSCPC_UI_EN || null;
    else if (lang === 'es') dict = window.JSCPC_UI_ES || null;

    /**
     * Translates a French label into the page language (EN/ES, otherwise FR).
     * @param {string} fr Source label, used as the key.
     * @returns {string}
     */
    window.jscpcT = function (fr) {
        if (!dict || !Object.prototype.hasOwnProperty.call(dict, fr)) return fr;
        var value = dict[fr];
        if (Array.isArray(value)) value = value[0];
        return typeof value === 'string' ? value : fr;
    };

    /**
     * Translates then replaces the {name} tokens with their values.
     * @param {string} fr   Source label (dictionary key).
     * @param {Object} vars Token values.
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
