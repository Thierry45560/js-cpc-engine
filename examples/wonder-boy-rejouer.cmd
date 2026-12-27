@echo off
rem Exemple : rejouer une partie de Wonder Boy (touches datees en trames).
rem Le fichier JSON contient tout : disquette, RUN"WONDER, attentes et touches.
rem Rien a taper. Fermez la fenetre video pour arreter.
rem Usage : wonder-boy-rejouer.cmd [scenario.json]
rem   sans argument : wonder-niveau1.json (exemple fourni)
rem   avec argument : le scenario enregistre par wonder-boy-enregistrer.cmd
rem                    (partie-enregistree.json)
cd /d "%~dp0.."
set "SCENARIO=wonder-niveau1.json"
if not "%~1"=="" set "SCENARIO=%~1"
node cpc-pilote.mjs output_screen:on --scenario "%SCENARIO%"
pause
