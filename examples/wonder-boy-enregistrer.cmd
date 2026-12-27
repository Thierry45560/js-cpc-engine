@echo off
rem Exemple : jouer a Wonder Boy dans la fenetre video et enregistrer les touches.
rem 1. Une fenetre s'ouvre : la disquette est chargee, l'enregistrement est deja lance.
rem 2. Cliquez dans la fenetre, tapez RUN"WONDER puis Entree, puis 1 : ces touches
rem    sont enregistrees comme les autres, et le rejeu les refait.
rem 3. Fleches = avancer et sauter, Ctrl = tirer.
rem 4. F5 arrete la simulation et ecrit partie-enregistree.json.
rem Le fichier est un scenario js-cpc-scenario : chaque touche est datee par sa trame.
rem Pour le rejouer depuis un CPC eteint : wonder-boy-rejouer.cmd partie-enregistree.json
cd /d "%~dp0.."
node cpc-pilote.mjs output_screen:on --cpc wonder.cpc --new --dsk DSK/WONDER.DSK --replay-record --wait 900 --scenario-save partie-enregistree.json
pause
