/**
 * @file        sample.js
 * @description JS-CPC interactive catalogue — game database, filtering,
 *              sorting, search, tooltips and hover video playback.
 * @author      Thierry MAIGNAN
 * @project     JS-CPC V2 — L'Amstrad dans votre navigateur
 */

'use strict';

/* ── Dynamic footer year ────────────────────────────────────── */
document.getElementById('footer-year').textContent = new Date().getFullYear();

/* ─────────────────────────────────────────────────────────────
   REGISTRY OF AVAILABLE VIDEO THUMBNAILS
   Only the files listed here trigger a <video>.
   ───────────────────────────────────────────────────────────── */
var VIDEOS_EXISTANTES = [
    'BARBARIAN2.CPR', 'BATMANM.CPR',  'BEARS.CPR',    
    'CAULDRON2.CPR',  'CHEVYCHASE.CPR','COPTER271.CPR','CRAZYCARS2.CPR',
    'DICKTRACY.CPR',  'ENFORCER.CPR', 'FAF2.CPR',     'GAMEOVER.CPR',
    'JARLAC.CPR',     'KLAX.CPR',     'KUNGFU.CPR',   'MONUMENT.CPR',
    'MYSTICAL.CPR',   'NAVYSEAL.CPR', 'NOEXIT.CPR',   'OPTHUND.CPR',
    'PANG.CPR',       'PANZA.CPR',    'PINBALL.CPR',  'PINGPONG.CPR',
    'PLOTTING.CPR',   'PUZZNIC.CPR',  'ROBOCOP2.CPR', 'STRIKER.CPR',
    'SWITCHBLD.CPR',  'TENNISC2.CPR', 'TINTIN.CPR',   'WOSPORTS.CPR',
    'WSTREETS.CPR',
    '1943.SNA',     'ARKANOID.SNA',  'BARBARIAN.DSK', 'BATMAN.DSK',
    'BATMAN.SNA',   'BOMBJACK.SNA',  'BOULDER.SNA',   'BRUCELEE.SNA',
    'BUBBLE.DSK',   'BUGGYBOY.SNA',  'CHASEHQ.SNA',   'CHUCKIE.DSK',
    'COMMANDO.SNA', 'CYBERNOI.SNA',  'DKONG.SNA',     'DRAGNINJ.SNA',
    'EXOLON.DSK',   'FRUITY.SNA',    'GNG.CPR',       'GNG.SNA',
    'GRYZOR.SNA',   'HOH.SNA',       'IKARI.SNA',     'LALD.SNA',
    'LEMMINGS.DSK', 'MATCHDAY2.DSK',     'PHANTOMAS.CPR','POP.DSK',       'RAINBOW.DSK',   'RENEGADE.DSK',
    'RICK.SNA',     'RICKC.CPR',     'SAB2.DSK',      'SIMCITY.DSK',
    'SOLOMON.CPR',  'SORCERY.DSK',   'SORCERY1.DSK',  'SPINDIZZY.DSK',
    'TENNIS.CPR',   'TETRIS.DSK',    'TITANICB.CPR',  'TURRICAN.DSK',
    'YIEAR.CPR'
];

/* ─────────────────────────────────────────────────────────────
   DATABASE — Games and Demos
   type : "disc" | "snap" | "cart"
   cat  : "Action" | "Arcade" | "Platform" | "RPG" |
          "Puzzle" | "Sport" | "Demo" | "Strategie"
   ───────────────────────────────────────────────────────────── */
var GAMES = [
    // ── DISQUETTES DSK ───────────────────────────────────────
    { title:'Barbarian',         file:'BARBARIAN.DSK',  type:'disc', cat:'Action',    year:1987, icon:'fa-skull-crossbones',
      desc:'Combattez sans pitié dans ce jeu de duel en arène devenu légendaire pour sa violence. Tranchez des têtes, esquivez les attaques et terrassez le terrible sorcier Drax.' },
    { title:'Target: Renegade',  file:'RENEGADE.DSK',   type:'disc', cat:'Action',    year:1988, icon:'fa-hand-fist',
      desc:'Un beat\'em up légendaire où vous vengez votre frère assassiné. Parcourez les rues malfamées et affrontez des gangs armés dans des combats de rue mémorables.' },
    { title:'Turrican',          file:'TURRICAN.DSK',   type:'disc', cat:'Action',    year:1990, icon:'fa-gun',
      desc:'L\'un des plus grands jeux d\'action de l\'ère 8-bits. Explorez d\'immenses niveaux non linéaires armé jusqu\'aux dents et transformez-vous en gyroscope destructeur.' },
    { title:'Spindizzy',         file:'SPINDIZZY.DSK',  type:'disc', cat:'Puzzle',    year:1986, icon:'fa-map-pin',
      desc:'Prenez le contrôle d\'une toupie dans ce chef-d\'œuvre de la 3D isométrique. Explorez 386 écrans interconnectés en maîtrisant parfaitement l\'inertie de votre véhicule.' },
    { title:'Chuckie Egg',       file:'CHUCKIE.DSK',    type:'disc', cat:'Platform',  year:1984, icon:'fa-egg',
      desc:'Un classique intemporel de la plateforme frénétique. Incarnez Henhouse Harry, ramassez tous les œufs et évitez les oiseaux géants dans des niveaux de plus en plus rapides.' },
    { title:'Sorcery+',          file:'SORCERY.DSK',    type:'disc', cat:'RPG',       year:1985, icon:'fa-wand-sparkles',
      desc:'Incarnez un magicien volant dans ce sublime jeu d\'aventure. Délivrez vos confrères sorciers capturés par le Nécromancien en utilisant les bons objets au bon moment.' },
    { title:'Fantasy World Dizzy',file:'DIZZY.DSK',     type:'disc', cat:'Platform',  year:1989, icon:'fa-egg',
      desc:'Le meilleur épisode de la saga du célèbre œuf. Parcourez un monde fantastique, ramassez des pièces, résolvez des énigmes inventives et sauvez Daisy.' },
    { title:'Match Day II',      file:'MATCHDAY2.DSK',  type:'disc', cat:'Sport',     year:1987, icon:'fa-futbol',
      desc:'La simulation de football qui a marqué toute une génération. Un système de tir analogique novateur, des retournés acrobatiques et des matchs à la tension palpable.' },
    { title:'Lemmings',          file:'LEMMINGS.DSK',   type:'disc', cat:'Puzzle',    year:1992, icon:'fa-users',
      desc:'Sauvez ces petites créatures aux tendances suicidaires en leur attribuant des tâches (creuser, bloquer, construire). Un puzzle-game légendaire extrêmement addictif.' },
    { title:'Prince of Persia',  file:'POP.DSK',        type:'disc', cat:'Platform',  year:1990, icon:'fa-person-falling',
      desc:'Aventurez-vous dans les sombres cachots du Vizir pour sauver la princesse en moins d\'une heure. Des animations fluides révolutionnaires et des combats mortels.' },
    { title:'Tetris',            file:'TETRIS.DSK',     type:'disc', cat:'Puzzle',    year:1988, icon:'fa-border-none',
      desc:'L\'incontournable puzzle venu de Russie. Emboîtez les tétriminos qui tombent pour former des lignes complètes et éviter de remplir l\'écran.' },
    { title:'Bubble Bobble',     file:'BUBBLE.DSK',     type:'disc', cat:'Arcade',    year:1987, icon:'fa-soap',
      desc:'Contrôlez Bub et Bob, deux petits dragons cracheurs de bulles. Enfermez vos ennemis puis éclatez-les dans ce jeu d\'arcade frénétique, jouable à deux.' },
    { title:'Nebulus',           file:'NEBULUS.DSK',    type:'disc', cat:'Platform',  year:1987, icon:'fa-tower-observation',
      desc:'Aidez Pogo à détruire des tours construites sur la mer en atteignant leur sommet. Ce jeu se démarque par son impressionnant effet de rotation cylindrique simulant la 3D.' },
    { title:'Saboteur II',       file:'SAB2.DSK',       type:'disc', cat:'Action',    year:1987, icon:'fa-user-ninja',
      desc:'Incarnez une redoutable kunoichi dans cette suite très vaste. Infiltrez le centre de commandement ennemi, accomplissez votre mission et fuyez à moto.' },
    { title:'Sim City',          file:'SIMCITY.DSK',    type:'disc', cat:'Strategie', year:1990, icon:'fa-city',
      desc:'Le tout premier simulateur de construction de ville. Gérez les zones résidentielles, commerciales, les impôts et faites face aux catastrophes naturelles.' },
    { title:'Rainbow Islands',   file:'RAINBOW.DSK',    type:'disc', cat:'Platform',  year:1989, icon:'fa-rainbow',
      desc:'La suite fabuleuse de Bubble Bobble. Créez des arcs-en-ciel magiques pour grimper tout en haut des îles et emprisonner vos ennemis.' },
    { title:'Exolon',            file:'EXOLON.DSK',     type:'disc', cat:'Action',    year:1987, icon:'fa-user-astronaut',
      desc:'Progressez sur une planète extraterrestre avec votre fusil blaster et vos grenades. Un run & gun aux graphismes très colorés et aux explosions mémorables.' },
    { title:'Crafton & Xunk',    file:'CRAFTON.DSK',    type:'disc', cat:'Puzzle',    year:1986, icon:'fa-robot',
      desc:'Contrôlez un androïde et son fidèle pod dans cette merveille de science-fiction en 3D isométrique. Poussez des objets et résolvez des énigmes pour survivre.' },

    // ── SNAPSHOTS SNA ────────────────────────────────────────
    { title:'1943',              file:'1943.SNA',       type:'snap', cat:'Arcade',    year:1988, icon:'fa-plane',
      desc:'Prenez les commandes d\'un chasseur P-38 Lightning au-dessus de l\'océan Pacifique. Affrontez des flottes entières dans ce shoot \'em up frénétique.' },
    { title:'Arkanoid',          file:'ARKANOID.SNA',   type:'snap', cat:'Arcade',    year:1987, icon:'fa-table-tennis-paddle-ball',
      desc:'L\'un des meilleurs casse-briques de l\'histoire du jeu vidéo. Brisez les briques, ramassez les bonus et affrontez le redoutable boss DOH.' },
    { title:'Astro Marine Corps',file:'ASTROMAR.SNA',   type:'snap', cat:'Action',    year:1989, icon:'fa-user-astronaut',
      desc:'Incarnez un soldat d\'élite dans ce run & gun spatial espagnol. Affrontez d\'horribles créatures mutantes avec des animations fluides et détaillées.' },
    { title:'Batman',            file:'BATMAN.SNA',     type:'snap', cat:'Action',    year:1986, icon:'fa-mask',
      desc:'Explorez la Batcave en 3D isométrique pour retrouver les pièces de votre aéroglisseur. Un chef-d\'œuvre signé par le légendaire duo Ritman et Drummond.' },
    { title:'Bomb Jack',         file:'BOMBJACK.SNA',   type:'snap', cat:'Platform',  year:1986, icon:'fa-bomb',
      desc:'Contrôlez un super-héros capable de sauter à des hauteurs vertigineuses. Récupérez toutes les bombes allumées dans l\'ordre pour maximiser votre score.' },
    { title:'Boulder Dash',      file:'BOULDER.SNA',    type:'snap', cat:'Puzzle',    year:1984, icon:'fa-gem',
      desc:'Creusez la terre pour amasser un maximum de diamants tout en évitant les éboulements mortels. Un classique indémodable du puzzle-action.' },
    { title:'Bruce Lee',         file:'BRUCELEE.SNA',   type:'snap', cat:'Platform',  year:1984, icon:'fa-user-ninja',
      desc:'Un mélange parfait d\'action et de plateforme. Ramassez des lanternes et affrontez le Ninja et le Sumo vert pour atteindre les richesses du sorcier.' },
    { title:'Buggy Boy',         file:'BUGGYBOY.SNA',   type:'snap', cat:'Sport',     year:1988, icon:'fa-car-side',
      desc:'Pilotez un buggy à travers des parcours colorés remplis d\'obstacles. Roulez sur deux roues et passez entre les drapeaux pour faire exploser le chronomètre.' },
    { title:'Chase H.Q.',        file:'CHASEHQ.SNA',    type:'snap', cat:'Action',    year:1989, icon:'fa-car-burst',
      desc:'La course-poursuite policière par excellence. Foncez sur l\'autoroute et emboutissez la voiture des ravisseurs pour procéder à leur arrestation.' },
    { title:'Commando',          file:'COMMANDO.SNA',   type:'snap', cat:'Action',    year:1985, icon:'fa-gun',
      desc:'Lâché derrière les lignes ennemies, progressez seul contre tous avec votre mitrailleuse et vos grenades. Un run & gun vertical fondateur.' },
    { title:'Cybernoid',         file:'CYBERNOI.SNA',   type:'snap', cat:'Action',    year:1988, icon:'fa-space-shuttle',
      desc:'Pilotez un vaisseau de combat expérimental dans des écrans truffés de tourelles et de lasers. Équipez-vous d\'armes surpuissantes pour survivre.' },
    { title:'Donkey Kong',       file:'DKONG.SNA',      type:'snap', cat:'Arcade',    year:1986, icon:'fa-hammer',
      desc:'L\'adaptation du célèbre jeu d\'arcade de Nintendo. Incarnez Mario, grimpez aux échelles et sautez par-dessus les tonneaux pour sauver Pauline.' },
    { title:'Dragon Ninja',      file:'DRAGNINJ.SNA',   type:'snap', cat:'Action',    year:1989, icon:'fa-user-ninja',
      desc:'Traversez la ville pour sauver le Président kidnappé par un gang de ninjas. Un beat \'em up à l\'action très soutenue et aux superbes sprites.' },
    { title:'Fruity Frank',      file:'FRUITY.SNA',     type:'snap', cat:'Arcade',    year:1984, icon:'fa-apple-whole',
      desc:'Protégez votre verger en creusant des galeries et en lançant des pommes sur les monstres. Un jeu très populaire en France et extrêmement addictif.' },
    { title:'Ghosts \'n Goblins',file:'GNG.SNA',        type:'snap', cat:'Action',    year:1986, icon:'fa-skull',
      desc:'Menez le courageux chevalier Arthur à travers le cimetière et la forêt sombre. Un jeu d\'action-plateforme réputé pour sa difficulté diabolique.' },
    { title:'Gryzor',            file:'GRYZOR.SNA',     type:'snap', cat:'Action',    year:1987, icon:'fa-gun',
      desc:'La fabuleuse conversion du célèbre jeu d\'arcade. Courez, sautez et tirez sans jamais vous arrêter pour anéantir la menace extraterrestre.' },
    { title:'Head Over Heels',   file:'HOH.SNA',        type:'snap', cat:'Puzzle',    year:1987, icon:'fa-cube',
      desc:'Deux sympathiques héros aux compétences distinctes doivent s\'échapper d\'un immense château. L\'apogée de la plateforme et de la réflexion en 3D isométrique.' },
    { title:'Ikari Warriors',    file:'IKARI.SNA',      type:'snap', cat:'Action',    year:1986, icon:'fa-crosshairs',
      desc:'Contrôlez deux mercenaires lourdement armés progressant dans une jungle hostile. Prenez le contrôle de tanks pour tout ravager sur votre passage.' },
    { title:'Live and Let Die',  file:'LALD.SNA',       type:'snap', cat:'Action',    year:1988, icon:'fa-ship',
      desc:'Aux commandes d\'un hors-bord ultra-rapide, remontez les cours d\'eau en esquivant les mines et les tirs. Un jeu d\'action et de réflexes exigeant.' },

    // ── CARTOUCHES CPR ───────────────────────────────────────
    { title:'77 Attempts Plus',  file:'77ATTEMPTS.CPR', type:'cart', cat:'Platform',  year:2021, icon:'fa-person-running',
      desc:'Un jeu de plateforme hardcore très moderne. Vous disposez de 77 tentatives pour réussir à traverser des tableaux aux sauts millimétrés et aux pièges sadiques.' },
    { title:'Abbey Of Crime',    file:'ABBEY.CPR',      type:'cart', cat:'RPG',       year:1987, icon:'fa-church',
      desc:'Un jeu d\'aventure mythique inspiré du \'Nom de la Rose\'. Menez l\'enquête sur des meurtres en respectant scrupuleusement les horaires du monastère.' },
    { title:'Alcon 2020',        file:'ALCON2020.CPR',  type:'cart', cat:'Action',    year:2020, icon:'fa-jet-fighter',
      desc:'Superbe conversion du shoot \'em up arcade Slap Fight. Récoltez des étoiles pour choisir vos power-ups et transformer votre vaisseau en machine de guerre.' },
    { title:'Baba\'s Palace',    file:'BABASPAL.CPR',   type:'cart', cat:'Platform',  year:2023, icon:'fa-gamepad',
      desc:'Un puzzle-game en vue de dessus, très récemment primé. Déplacez des blocs et utilisez judicieusement les éléments du décor pour ouvrir la sortie.' },
    { title:'Barbarian II',      file:'BARBARIAN2.CPR', type:'cart', cat:'Action',    year:1988, icon:'fa-skull-crossbones',
      desc:'La suite des aventures du célèbre guerrier. Explorez des donjons labyrinthiques et affrontez une multitude de créatures préhistoriques et mutantes.' },
    { title:'Batman The Movie',  file:'BATMANM.CPR',    type:'cart', cat:'Action',    year:1989, icon:'fa-mask',
      desc:'Revivez les scènes mémorables du film de Tim Burton. Lancez des Batarangs, pilotez la Batmobile et volez en Batwing dans ce jeu d\'action varié.' },
    { title:'Bears!',            file:'BEARS.CPR',      type:'cart', cat:'Arcade',    year:2017, icon:'fa-paw',
      desc:'Un jeu d\'arcade frénétique développé récemment pour le CPC. Ramassez un maximum de fruits dans la forêt tout en évitant les ours féroces.' },
    { title:'Blinky\'s Scary School',file:'BLINKYS.CPR',type:'cart', cat:'Platform',  year:1990, icon:'fa-ghost',
      desc:'Incarnez le fantôme Blinky. Déjouez les pièges, effrayez vos ennemis et ramassez divers objets magiques à travers un immense château hanté.' },
    { title:'Blue Angel 69',     file:'BLUEANGEL.CPR',  type:'cart', cat:'Puzzle',    year:1989, icon:'fa-chess-board',
      desc:'Un puzzle-game stratégique au ton décalé. Déplacez-vous sur un damier en alignant des chiffres pour battre votre adversaire robotique et dévoiler des images.' },
    { title:'Burnin\' Rubber',   file:'BURNRUB.CPR',    type:'cart', cat:'Sport',     year:1990, icon:'fa-fire-flame-curved',
      desc:'Faites chauffer la gomme dans de spectaculaires courses d\'endurance style Le Mans. Ce titre phare de la console GX4000 utilise à fond le hardware Plus.' },
    { title:'Cauldron II',       file:'CAULDRON2.CPR',  type:'cart', cat:'Platform',  year:1986, icon:'fa-hat-wizard',
      desc:'Transformez-vous en citrouille bondissante pour explorer le château de la Sorcière. Un jeu de plateforme culte aux rebonds très capricieux.' },
    { title:'Chevy Chase',       file:'CHEVYCHASE.CPR', type:'cart', cat:'Action',    year:1990, icon:'fa-car-side',
      desc:'Traversez des niveaux bourrés de pièges et d\'obstacles au volant de véhicules farfelus. Un jeu de course-action loufoque et exigeant.' },
    { title:'Copter 271',        file:'COPTER271.CPR',  type:'cart', cat:'Arcade',    year:1990, icon:'fa-helicopter',
      desc:'Prenez les commandes de votre hélicoptère pour des missions de sauvetage intenses. Gérez votre carburant tout en évitant les tirs de la DCA.' },
    { title:'Crazy Cars II',     file:'CRAZYCARS2.CPR', type:'cart', cat:'Sport',     year:1989, icon:'fa-car',
      desc:'Fuyez la police au volant de votre Ferrari F40. Un jeu de course audacieux utilisant un immense réseau routier et des barrages policiers.' },
    { title:'Dick Tracy',        file:'DICKTRACY.CPR',  type:'cart', cat:'Action',    year:1990, icon:'fa-user-secret',
      desc:'Nettoyez les rues de Chicago des gangsters dans cette adaptation du célèbre film. Fusillades intenses et séquences de conduite sont au programme.' },
    { title:'El Linaje Real',    file:'LINAJE.CPR',     type:'cart', cat:'RPG',       year:2022, icon:'fa-crown',
      desc:'Un jeu de rôle/aventure récent. Parcourez un royaume de fantasy, interagissez avec des dizaines de personnages et accomplissez des quêtes épiques.' },
    { title:'Fire and Forget II',file:'FAF2.CPR',       type:'cart', cat:'Action',    year:1990, icon:'fa-car-burst',
      desc:'Contrôlez le Thunder Master, un bolide blindé capable de s\'envoler. Détruisez les convois terroristes dans cet explosif jeu de tir en pseudo-3D.' },
    { title:'Fluff',             file:'FLUFF.CPR',      type:'cart', cat:'Platform',  year:1994, icon:'fa-paw',
      desc:'Dirigez une petite boule de poils dans un monde enchanteur. Un jeu de plateforme très abouti, conçu spécialement pour exploiter la gamme Plus.' },
    { title:'Foggy\'s Quest',    file:'FOGGYSQ.CPR',    type:'cart', cat:'RPG',       year:2024, icon:'fa-map',
      desc:'Une aventure très récente et colorée. Explorez les terres sauvages de Narg, récoltez des clés et triomphez d\'ennemis pour retrouver votre chemin.' },
    { title:'Game Over',         file:'GAMEOVER.CPR',   type:'cart', cat:'Action',    year:1987, icon:'fa-gun',
      desc:'Incarnez un guerrier galactique sur une planète hostile. Un run & gun réputé pour sa difficulté extrême et son excellente musique.' },
    { title:'Ghost Trick',       file:'GHOSTTRICK.CPR', type:'cart', cat:'Puzzle',    year:2023, icon:'fa-ghost',
      desc:'Une belle production homebrew de réflexion. Guidez judicieusement vos fantômes et utilisez le décor pour résoudre des énigmes tordues.' },
    { title:'Ghosts \'n Goblins (CPC+ / GX4000)', file:'GNG.CPR', type:'cart', cat:'Action', year:1986, icon:'fa-skull',
      desc:'La version cartouche du chef-d\'œuvre de Capcom. Affrontez morts-vivants et démons dans des niveaux à la difficulté légendaire.' },
    { title:'Hexavirus',         file:'HEXAVIRUS.CPR',  type:'cart', cat:'Puzzle',    year:2019, icon:'fa-virus',
      desc:'Un excellent jeu de stratégie récent. Conquérez une grille hexagonale en absorbant les couleurs adjacentes avant votre adversaire.' },
    { title:'Hyperdome',         file:'HYPERD.CPR',     type:'cart', cat:'Arcade',    year:1990, icon:'fa-rocket',
      desc:'À bord de votre vaisseau, survivez dans un environnement fermé rempli de dangers. Un jeu d\'action multidirectionnel rapide et nerveux.' },
    { title:'Invasion of the Zombie',file:'INVASIONZ.CPR',type:'cart',cat:'Action',   year:2010, icon:'fa-biohazard',
      desc:'Un jeu d\'action fantastique moderne. Frayez-vous un chemin face à des hordes de morts-vivants pour empêcher l\'extinction de la race humaine.' },
    { title:'Jarlac',            file:'JARLAC.CPR',     type:'cart', cat:'Platform',  year:2018, icon:'fa-shield-halved',
      desc:'Un excellent jeu de plateforme/action. Aidez un courageux chevalier à retrouver des artefacts magiques à travers des donjons périlleux.' },
    { title:'Klax',              file:'KLAX.CPR',       type:'cart', cat:'Puzzle',    year:1990, icon:'fa-boxes-stacked',
      desc:'Réceptionnez des tuiles colorées arrivant sur un tapis roulant et alignez-les par trois. Un puzzle-game d\'arcade au concept terriblement accrocheur.' },
    { title:'Kung-Fu Master',    file:'KUNGFU.CPR',     type:'cart', cat:'Action',    year:2023, icon:'fa-hand-fist',
      desc:'Gravissez les cinq étages du temple pour sauver Sylvia. Ce portage très récent sublime ce grand classique fondateur du beat\'em up.' },
    { title:'Lala',              file:'LALA.CPR',       type:'cart', cat:'Platform',  year:2010, icon:'fa-child-reaching',
      desc:'Une charmante production signée The Mojon Twins. Explorez un château magique, trouvez des fioles et évitez les gardes dans ce jeu de plateforme.' },
    { title:'Legend of Steel',   file:'LSTEL.CPR',      type:'cart', cat:'RPG',       year:2020, icon:'fa-dragon',
      desc:'Un RPG d\'action moderne pour l\'Amstrad. Parcourez un vaste monde ouvert, accumulez de l\'or, équipez-vous et tuez des monstres imposants.' },
    { title:'Mandarin 2',        file:'MANDARIN2.CPR',  type:'cart', cat:'Platform',  year:2024, icon:'fa-lemon',
      desc:'Une suite homebrew pétillante. Un jeu de plateforme très coloré où la précision de vos sauts sera mise à rude épreuve par des niveaux corsés.' },
    { title:'Missile Command',   file:'MISSILE.CPR',    type:'cart', cat:'Arcade',    year:2022, icon:'fa-meteor',
      desc:'Défendez vos bases contre une pluie ininterrompue d\'ogives nucléaires. Une version sublimée spécifiquement pour la gamme GX4000/CPC Plus.' },
    { title:'Monument',          file:'MONUMENT.CPR',   type:'cart', cat:'RPG',       year:2020, icon:'fa-monument',
      desc:'Pénétrez dans d\'anciennes ruines dans ce jeu d\'aventure soigné. Affrontez des pièges antiques et découvrez les sombres secrets d\'un monde oublié.' },
    { title:'Mystical',          file:'MYSTICAL.CPR',   type:'cart', cat:'RPG',       year:1991, icon:'fa-wand-sparkles',
      desc:'Un shoot \'em up fantastique aux allures de jeu de rôle. Incarnez un sorcier volant et dégommez des vagues d\'ennemis en ramassant des potions magiques.' },
    { title:'Navy SEALS',        file:'NAVYSEAL.CPR',   type:'cart', cat:'Action',    year:1991, icon:'fa-anchor',
      desc:'Infiltrez des bases terroristes lourdement gardées et libérez des otages. Un jeu d\'action frénétique qui exploite la palette de couleurs du CPC Plus.' },
    { title:'No Exit',           file:'NOEXIT.CPR',     type:'cart', cat:'Action',    year:1990, icon:'fa-door-closed',
      desc:'Un jeu de combat monstrueux en arène fermée. Affrontez des créatures abominables dans des combats brutaux à un contre un.' },
    { title:'Octopus',           file:'OCTOPUS.CPR',    type:'cart', cat:'Arcade',    year:2023, icon:'fa-water',
      desc:'Un sublime hommage récent au jeu électronique Game & Watch. Récupérez le trésor des profondeurs sans vous faire attraper par la pieuvre géante.' },
    { title:'Octopus 2.1',       file:'OCTOPUS21.CPR',  type:'cart', cat:'Arcade',    year:2023, icon:'fa-water',
      desc:'La version ultime et optimisée d\'Octopus. Encore plus rapide et fluide, idéale pour exploser les high scores sur votre console.' },
    { title:'Oh Chute',          file:'OHCHUTE.CPR',    type:'cart', cat:'Arcade',    year:2020, icon:'fa-parachute-box',
      desc:'Un petit jeu d\'arcade addictif et moderne. Gérez la chute libre de votre personnage et déclenchez le parachute au tout dernier moment pour marquer des points.' },
    { title:'Operation Thunderbolt',file:'OPTHUND.CPR', type:'cart', cat:'Action',    year:1990, icon:'fa-bolt',
      desc:'La suite directe du mythique Operation Wolf. Prenez votre uzi virtuel et dégommez tout ce qui bouge dans ce jeu de tir sur rails explosif.' },
    { title:'OPQA vs QAOP',      file:'OPQA.CPR',       type:'cart', cat:'Arcade',    year:2020, icon:'fa-keyboard',
      desc:'Un concept d\'arcade multijoueur décalé basé sur les légendaires touches directionnelles de l\'Amstrad. Parfait pour défier un ami lors de parties rapides.' },
    { title:'Pang',              file:'PANG.CPR',       type:'cart', cat:'Arcade',    year:1990, icon:'fa-circle-dot',
      desc:'L\'adaptation officielle sur cartouche. Parcourez le monde entier en détruisant stratégiquement des bulles extraterrestres qui se divisent en deux.' },
    { title:'Pang Plus',         file:'PANGPLUS.CPR',   type:'cart', cat:'Arcade',    year:2020, icon:'fa-circle-dot',
      desc:'Une version améliorée et lissée du célèbre classique. Faites éclater les bulles rebondissantes avec vos harpons sans vous faire toucher.' },
    { title:'Panza Kick Boxing', file:'PANZA.CPR',      type:'cart', cat:'Sport',     year:1991, icon:'fa-shoe-prints',
      desc:'Montez sur le ring et maîtrisez diverses techniques de boxe pieds-poings. Un jeu de combat sportif avec des animations saisissantes de réalisme.' },
    { title:'Phantomas 2.0',     file:'PHANTOMAS.CPR',  type:'cart', cat:'Platform',  year:2010, icon:'fa-user-ninja',
      desc:'Un remake moderne et très fluide d\'un classique espagnol. Explorez le château du comte Dracula pour le vaincre une bonne fois pour toutes.' },
    { title:'Piccrocs',          file:'PICCROCS.CPR',   type:'cart', cat:'Puzzle',    year:2020, icon:'fa-square',
      desc:'Résolvez des grilles logiques en noircissant les bonnes cases selon les indices chiffrés. Un Picross incontournable, moderne et relaxant.' },
    { title:'Ping Pong',         file:'PINGPONG.CPR',   type:'cart', cat:'Sport',     year:1985, icon:'fa-table-tennis-paddle-ball',
      desc:'La fabuleuse adaptation du tennis de table de Konami. Des mécaniques simples mais exigeantes qui offrent des échanges intenses.' },
    { title:'Plotting',          file:'PLOTTING.CPR',   type:'cart', cat:'Puzzle',    year:1990, icon:'fa-diagram-project',
      desc:'Un jeu de réflexion captivant. Lancez un bloc sur un amas de blocs de même motif pour les faire disparaître et nettoyer la zone dans le temps imparti.' },
    { title:'Pro Tennis Tour',   file:'TENNIS.CPR',     type:'cart', cat:'Sport',     year:1990, icon:'fa-table-tennis-paddle-ball',
      desc:'L\'une des meilleures simulations de tennis de sa génération. Maîtrisez le placement, variez la puissance de vos coups et remportez la victoire finale.' },
    { title:'Puzzle Bobble',     file:'PUZBOB.CPR',     type:'cart', cat:'Puzzle',    year:2020, icon:'fa-soap',
      desc:'Le brillant portage homebrew du spin-off de Bubble Bobble. Visez et tirez des bulles de couleur pour créer des correspondances et nettoyer l\'écran.' },
    { title:'Puzznic',           file:'PUZZNIC.CPR',    type:'cart', cat:'Puzzle',    year:1990, icon:'fa-cubes',
      desc:'Faites glisser des blocs aux symboles identiques pour les faire se toucher et disparaître. Un casse-tête qui devient très retors passé les premiers niveaux.' },
    { title:'Quarterback',       file:'TOMBRADY.CPR',   type:'cart', cat:'Sport',     year:1990, icon:'fa-football',
      desc:'Mettez votre casque et menez votre équipe de football américain. Un jeu de sport très tactique profitant pleinement des capacités du CPC Plus.' },
    { title:'Rick Dangerous',    file:'RICKC.CPR',      type:'cart', cat:'Platform',  year:1989, icon:'fa-person-running',
      desc:'La version cartouche du chef-d\'œuvre de la plateforme. Profitez de chargements instantanés, très utiles au vu de la difficulté des temples à traverser !' },
    { title:'Robocop 2',         file:'ROBOCOP2.CPR',   type:'cart', cat:'Action',    year:1990, icon:'fa-robot',
      desc:'Faites respecter la loi dans le vieux Detroit. Abattez les criminels, résolvez des puzzles de piratage et affrontez le terrible cyborg Cain.' },
    { title:'Solomon\'s Key',    file:'SOLOMON.CPR',    type:'cart', cat:'Puzzle',    year:1986, icon:'fa-key',
      desc:'Incarnez le sorcier Dana. Utilisez votre baguette pour créer ou détruire des blocs de pierre afin de récupérer la clé de chaque niveau.' },
    { title:'Sorcerers',         file:'SORCERERS.CPR',  type:'cart', cat:'RPG',       year:1990, icon:'fa-hat-wizard',
      desc:'Un pur dungeon crawler à l\'ancienne. Composez votre équipe, explorez de vastes couloirs en 3D case par case et lancez de puissants sortilèges.' },
    { title:'Striker',           file:'STRIKER.CPR',    type:'cart', cat:'Action',    year:1990, icon:'fa-dungeon',
      desc:'Un jeu d\'action et d\'exploration dans d\'obscures cryptes. Affrontez les monstres et sorciers locaux en maniant votre épée avec agilité.' },
    { title:'Super Pinball Magic',file:'PINBALL.CPR',   type:'cart', cat:'Arcade',    year:1991, icon:'fa-circle-notch',
      desc:'Une simulation de flipper incroyable s\'étalant sur plusieurs écrans verticaux. Tirez parti des bumpers et des rampes pour faire exploser le score.' },
    { title:'Switchblade',       file:'SWITCHBLD.CPR',  type:'cart', cat:'Platform',  year:1990, icon:'fa-scissors',
      desc:'Incarnez Hiro dans un immense labyrinthe souterrain truffé de cyborgs. Un formidable jeu d\'action/plateforme doté d\'une ambiance sombre et d\'une excellente maniabilité.' },
    { title:'Tactics GX',        file:'TACTICSGX.CPR',  type:'cart', cat:'Strategie', year:2020, icon:'fa-chess-knight',
      desc:'Un jeu de stratégie tactique au tour par tour. Placez judicieusement vos unités sur le damier de combat pour exploiter les faiblesses de l\'adversaire.' },
    { title:'Tennis Cup 2',      file:'TENNISC2.CPR',   type:'cart', cat:'Sport',     year:1990, icon:'fa-table-tennis-paddle-ball',
      desc:'Une très bonne simulation sportive proposant une vue arrière dynamique (split screen en multijoueur). Un gameplay riche et de beaux graphismes.' },
    { title:'The Enforcer',      file:'ENFORCER.CPR',   type:'cart', cat:'Action',    year:1990, icon:'fa-shield-halved', lightgun:'Trojan',
      desc:'Plongez dans le Chicago de 1932, en pleine prohibition : flinguez les gangsters qui surgissent aux fenêtres et dans les ruelles, sans toucher les civils. Un jeu de tir sur écran fixe façon Operation Wolf, jouable au pistolet optique Trojan comme au joystick.' },
    { title:'Tintin on the Moon',file:'TINTIN.CPR',     type:'cart', cat:'Action',    year:1990, icon:'fa-moon',
      desc:'Aidez Tintin à stopper les saboteurs en explorant l\'intérieur de la fusée spatiale, puis pilotez-la à l\'extérieur à travers des champs de météorites.' },
    { title:'Titanic Blinky',    file:'TITANICB.CPR',   type:'cart', cat:'Platform',  year:1990, icon:'fa-ship',
      desc:'Le facétieux fantôme Blinky est de retour ! Naviguez à travers les décors sous-marins et les cales d\'un navire coulé, tout en évitant des pièges marins.' },
    { title:'Wild Streets',      file:'WSTREETS.CPR',   type:'cart', cat:'Action',    year:1990, icon:'fa-paw',
      desc:'Incarnez un agent luttant contre la mafia, accompagné de sa panthère noire. Combattez dans la rue et ordonnez à votre félin d\'attaquer les malfrats.' },
    { title:'World Of Sports',   file:'WOSPORTS.CPR',   type:'cart', cat:'Sport',     year:1990, icon:'fa-trophy',
      desc:'Participez à diverses épreuves sportives estivales exigeant de redoutables réflexes et une grande résistance des joysticks.' },
    { title:'Yie Ar Kung-Fu',    file:'YIEAR.CPR',      type:'cart', cat:'Action',    year:2020, icon:'fa-yin-yang',
      desc:'Le père de tous les jeux de combat, entièrement modernisé pour la gamme Plus. Affrontez des maîtres martiaux aux styles très variés.' },

    // ── NEW GAMES (imported from the "Amstrad CPC" set) ───
    { title:"Sapiens", file:"SAPIENS.DSK", type:'disc', cat:"Action", year:1986, icon:"fa-seedling",
      desc:"Chassez, taillez le silex et protégez votre tribu dans une nature hostile. Une aventure préhistorique ambitieuse qui mélange exploration, survie et action." },
    { title:"L'Aigle d'Or", file:"AIGLEDOR.DSK", type:'disc', cat:"RPG", year:1984, icon:"fa-crow",
      desc:"Explorez un château truffé de pièges et de créatures pour y dérober l'Aigle d'Or. Un classique français de l'aventure en vue de dessus, exigeant et mystérieux." },
    { title:"Prehistorik", file:"PREHIST.DSK", type:'disc', cat:"Platform", year:1991, icon:"fa-person-running",
      desc:"Un petit homme préhistorique court après son déjeuner dans des niveaux colorés. Sautez, cognez et ramassez vos provisions dans ce platformer plein d'humour." },
    { title:"Prehistorik 2", file:"PREHIST2.DSK", type:'disc', cat:"Platform", year:1993, icon:"fa-person-running",
      desc:"La suite du platformer culte de Titus : toujours plus de niveaux, de coups de massue et de nourriture à récolter pour le plus gourmand des hommes préhistoriques." },
    { title:"Macadam Bumper", file:"MACADAM.DSK", type:'disc', cat:"Sport", year:1985, icon:"fa-table-tennis-paddle-ball",
      desc:"Un flipper complet avec éditeur de tables : placez vos bumpers, réglez la physique et visez le high score. Un incontournable signé ERE Informatique." },
    { title:"Billy II", file:"BILLY2.DSK", type:'disc', cat:"Platform", year:1987, icon:"fa-person-running",
      desc:"Billy reprend du service dans de nouveaux niveaux de plateforme déjantés. Coups de pied, objets et ennemis loufoques au programme de cette suite signée Loriciels." },
    { title:"Zombi", file:"ZOMBI.DSK", type:'disc', cat:"Action", year:1986, icon:"fa-biohazard",
      desc:"Piégé dans un laboratoire envahi de morts-vivants, frayez-vous un chemin avec armes et munitions. Une adaptation d'anthologie du film de Romero." },
    { title:"Bubble Ghost", file:"BUBBLEG.DSK", type:'disc', cat:"Puzzle", year:1987, icon:"fa-ghost",
      desc:"Soufflez délicatement sur une bulle pour la guider à travers un château sans la faire éclater. Un puzzle-game original et apaisant." },
    { title:"L'Affaire Vera Cruz", file:"VERACRU.DSK", type:'disc', cat:"RPG", year:1986, icon:"fa-magnifying-glass",
      desc:"Menez l'enquête sur un meurtre en interrogeant les témoins et en recoupant les indices. Un polar interactif signé Infogrames, adapté d'un roman policier." },
    { title:"Prohibition", file:"PROHIB.DSK", type:'disc', cat:"Action", year:1987, icon:"fa-gun",
      desc:"Affrontez les gangs de Chicago à la mitraillette dans un univers de prohibition. Un jeu d'action nerveux et coloré, à la limite du shoot 'em up." },
    { title:"Mach 3", file:"MACH3.DSK", type:'disc', cat:"Arcade", year:1987, icon:"fa-jet-fighter",
      desc:"Visez et tirez sur tout ce qui bouge dans ce shoot sur rails en 3D. Un titre spectaculaire pour l'époque, signé Loriciels." },
    { title:"Turbo Cup", file:"TURBOCUP.DSK", type:'disc', cat:"Sport", year:1988, icon:"fa-car-side",
      desc:"Pilotez une Porsche sur des circuits en pseudo-3D en gérant vitesse et trajectoires. Une course arcade réputée pour sa fluidité." },
    { title:"Skweek", file:"SKWEEK.DSK", type:'disc', cat:"Puzzle", year:1989, icon:"fa-table-cells",
      desc:"Peignez les dalles d'un damier en évitant les ennemis dans ce puzzle-action au héros orange. Un incontournable de l'Amstrad, simple à jouer et terriblement addictif." },
    { title:"Livingstone Supongo", file:"LIVINGST.DSK", type:'disc', cat:"Platform", year:1986, icon:"fa-compass",
      desc:"Partez sur les traces de Livingstone dans la jungle amazonienne, machette à la main. Un classique espagnol mêlant plateforme et exploration." },
    { title:"Livingstone Supongo II", file:"LIVING2.DSK", type:'disc', cat:"Platform", year:1989, icon:"fa-compass",
      desc:"Retrouvez l'explorateur dans une nouvelle expédition pleine de pièges, de gorilles et de trésors. Une suite plus vaste et plus fluide." },
    { title:"Army Moves", file:"ARMYMOV.DSK", type:'disc', cat:"Arcade", year:1986, icon:"fa-helicopter",
      desc:"Enchaînez les phases en hélicoptère, en jeep et à pied pour détruire la base ennemie. Un shoot 'em up espagnol nerveux devenu culte." },
    { title:"Navy Moves", file:"NAVYMOV.DSK", type:'disc', cat:"Action", year:1988, icon:"fa-ship",
      desc:"Infiltrez-vous par la mer, la terre et les airs pour déjouer un complot terroriste. La suite ambitieuse d'Army Moves, avec des phases de jeu variées." },
    { title:"Satan", file:"SATAN.DSK", type:'disc', cat:"Platform", year:1989, icon:"fa-fire",
      desc:"Incarnez un jeune héros affrontant les forces du mal dans des niveaux de plateforme exigeants. Un titre Dinamic au graphisme soigné." },
    { title:"Carlos Sainz", file:"CARLOS.DSK", type:'disc', cat:"Sport", year:1990, icon:"fa-car",
      desc:"Roulez aux côtés du champion espagnol de rallye sur des spéciales en pseudo-3D. Un jeu de course exigeant signé Zigurat." },
    { title:"Aspar GP Master", file:"ASPAR.DSK", type:'disc', cat:"Sport", year:1988, icon:"fa-motorcycle",
      desc:"Enfourchez une moto de Grand Prix et remportez les championnats du monde. Un jeu de course rapide à la difficulté relevée." },
    { title:"Fernando Martín Basket Master", file:"FBASKET.DSK", type:'disc', cat:"Sport", year:1987, icon:"fa-basketball",
      desc:"Affrontez les meilleures équipes de basket dans un match en un contre un endiablé. Un classique espagnol signé Dinamic, dans la lignée de Basket Master." },
    { title:"Oh Mummy", file:"OHMUMMY.DSK", type:'disc', cat:"Arcade", year:1984, icon:"fa-landmark",
      desc:"Explorez une pyramide, retournez les sarcophages et fuyez les momies dans ce grand classique du CPC 464. Simple, immédiat, indémodable." },
    { title:"Harrier Attack", file:"HARRIER.DSK", type:'disc', cat:"Action", year:1984, icon:"fa-jet-fighter",
      desc:"Décollez du porte-avions et bombardez les installations ennemies dans ce shoot horizontal culte, l'un des premiers hits du CPC." },
    { title:"Roland on the Ropes", file:"ROLROPE.DSK", type:'disc', cat:"Platform", year:1985, icon:"fa-person-running",
      desc:"Roland s'échappe d'une prison pleine de pièges et de gardes. Un puzzle-platformer exigeant, star des débuts du CPC." },
    { title:"Roland in Time", file:"ROLTIME.DSK", type:'disc', cat:"Platform", year:1984, icon:"fa-clock",
      desc:"Voyagez à travers les époques pour retrouver votre chemin dans des tableaux pleins de dangers. Un classique de la série Roland." },
    { title:"Roland in the Caves", file:"ROLCAVE.DSK", type:'disc', cat:"Platform", year:1984, icon:"fa-dungeon",
      desc:"Descendez dans des cavernes hostiles, sautez sur les plates-formes et survivez aux créatures. Le premier épisode des aventures de Roland sur CPC." },
    { title:"The Way of the Exploding Fist", file:"EXFIST.DSK", type:'disc', cat:"Action", year:1985, icon:"fa-hand-fist",
      desc:"Maîtrisez les katas et affrontez des adversaires variés dans ce jeu de karaté légendaire. Un des titres fondateurs du genre sur micro-ordinateur." },
    { title:"IK+", file:"IKPLUS.DSK", type:'disc', cat:"Action", year:1988, icon:"fa-hand-fist",
      desc:"Trois combattants sur un même ring : frappez, esquivez et profitez des bombes pour rester le dernier debout. Le sommet du karaté 8 bits." },
    { title:"Turbo Esprit", file:"TESPRI.DSK", type:'disc', cat:"Sport", year:1986, icon:"fa-car",
      desc:"Pilotez une sportive dans une ville en 3D isométrique pour coincer des braqueurs. Un jeu de conduite-action d'une rare liberté." },
    { title:"Impossible Mission II", file:"IMIS2.DSK", type:'disc', cat:"Platform", year:1988, icon:"fa-user-secret",
      desc:"Infiltrez-vous dans une forteresse high-tech, déjouez les robots et rassemblez les pièces du puzzle. Un mélange d'action et de réflexion redoutable." },
    { title:"Manic Miner", file:"MANIC.DSK", type:'disc', cat:"Platform", year:1984, icon:"fa-gem",
      desc:"Guidez Miner Willy à travers des cavernes délirantes pour récolter les clés et atteindre la sortie. Le monument de la plateforme à l'anglaise." },
    { title:"Sabre Wulf", file:"SABRE.DSK", type:'disc', cat:"Platform", year:1985, icon:"fa-paw",
      desc:"Aventurez-vous dans la jungle en vue de dessus pour rassembler les quatre amulettes et vaincre le sorcier. Un jeu d'exploration culte d'Ultimate." },
    { title:"Alien 8", file:"ALIEN8.DSK", type:'disc', cat:"Platform", year:1985, icon:"fa-robot",
      desc:"Réactivez les systèmes d'un vaisseau en veille en explorant ses salles en 3D isométrique. Le digne successeur de Knight Lore." },
    { title:"Gunfright", file:"GUNFRIG.DSK", type:'disc', cat:"Action", year:1985, icon:"fa-crosshairs",
      desc:"Devenez shérif et nettoyez la ville des hors-la-loi en 3D isométrique. Duels au pistolet, primes et exploration dans le Far West." },
    { title:"Highway Encounter", file:"HIGHWAY.DSK", type:'disc', cat:"Action", year:1985, icon:"fa-road",
      desc:"Escortez un cylindre jusqu'au cœur de la base ennemie en gérant un convoi de cinq robots. Un puzzle-action isométrique brillant." },
    { title:"The Great Escape", file:"GTESCAP.DSK", type:'disc', cat:"Action", year:1986, icon:"fa-person-running",
      desc:"Organisez l'évasion d'un officier allié d'un camp de prisonniers, de la cellule jusqu'au tunnel. Une adaptation culte au gameplay ouvert." },
    { title:"Sweevo's World", file:"SWEEVO.DSK", type:'disc', cat:"Platform", year:1986, icon:"fa-cube",
      desc:"Explorez un monde isométrique en collectant des objets et en évitant des créatures hostiles. Un jeu de plateforme-réflexion plein de charme." },
    { title:"Dun Darach", file:"DUNDARA.DSK", type:'disc', cat:"RPG", year:1985, icon:"fa-dungeon",
      desc:"Parcourez une ville celtique en 3D isométrique pour retrouver votre compagne et payer une rançon. Un classique de l'aventure à l'anglaise." },
    { title:"Monty on the Run", file:"MONTY.DSK", type:'disc', cat:"Platform", year:1986, icon:"fa-person-running",
      desc:"Choisissez votre équipement et guidez Monty hors de prison à travers des tableaux délirants. Un platformer exigeant et bourré d'humour." },
    { title:"Auf Wiedersehen Monty", file:"AWMONTY.DSK", type:'disc', cat:"Platform", year:1987, icon:"fa-person-running",
      desc:"Aidez Monty à fuir l'Europe en rassemblant de l'argent et des objets dans des niveaux immenses. Le plus abouti des Monty." },
    { title:"Trailblazer Plus", file:"TRAILB.DSK", type:'disc', cat:"Sport", year:1986, icon:"fa-road",
      desc:"Dévalez des pistes de dingue en maîtrisant sauts et accélérations pour atteindre la sortie avant la fin du temps. Une version enrichie du classique." },
    { title:"Jack the Nipper", file:"JACKNIP.DSK", type:'disc', cat:"Platform", year:1986, icon:"fa-baby",
      desc:"Incarnez un bébé infernal qui sème la pagaille dans la maison. Un puzzle-platformer espiègle et hilarant." },
    { title:"Thing on a Spring", file:"SPRING.DSK", type:'disc', cat:"Platform", year:1985, icon:"fa-person-running",
      desc:"Un ressort bondissant doit sauver ses amis dans un univers de jouets. Un platformer original et coloré, typique des débuts de Gremlin." },
    { title:"Wec Le Mans", file:"WECLEM.DSK", type:'disc', cat:"Sport", year:1988, icon:"fa-car-side",
      desc:"Pilotez sur le circuit du Mans en 3D, en gérant les virages et les dépassements sur 24 heures. Une conversion arcade impressionnante." },
    { title:"Super Hang-On", file:"SHANGON.DSK", type:'disc', cat:"Sport", year:1988, icon:"fa-motorcycle",
      desc:"Enfourchez une moto et enchaînez les checkpoints le plus vite possible. Une conversion arcade rapide et grisante." },
    { title:"Out Run", file:"OUTRUN.DSK", type:'disc', cat:"Sport", year:1987, icon:"fa-car-side",
      desc:"Faites vrombir la Ferrari Testarossa sur des routes sinueuses, seul ou avec une passagère. Le portage du hit d'arcade de Sega." },
    { title:"Vixen", file:"VIXEN.DSK", type:'disc', cat:"Platform", year:1988, icon:"fa-paw",
      desc:"Transformez-vous en renarde et parcourez des niveaux de plateforme pour récupérer des objets magiques. Un jeu d'action original signé Martech." },
    { title:"Wizball", file:"WIZBALL.DSK", type:'disc', cat:"Arcade", year:1987, icon:"fa-baseball",
      desc:"Incarnez une boule de sorcier rebondissante, collectez des couleurs et reconstituez un monde en noir et blanc. Un shoot 'em up unique et génial." },
    { title:"Pyjamarama", file:"PYJAMA.DSK", type:'disc', cat:"Platform", year:1985, icon:"fa-bed",
      desc:"Wally doit se réveiller à temps pour aller travailler en explorant un monde onirique. Un classique du platformer isométrique." },
    { title:"Everyone's a Wally", file:"WALLY.DSK", type:'disc', cat:"Platform", year:1985, icon:"fa-people-group",
      desc:"Cinq personnages, cinq métiers et un quartier à explorer : chacun a sa mission. Un jeu de plateforme original à l'esprit coopératif." },
    { title:"Tau Ceti", file:"TAUCETI.DSK", type:'disc', cat:"Action", year:1986, icon:"fa-robot",
      desc:"Pilotez un tank et nettoyez une colonie spatiale infestée de robots. Un simulateur d'action en 3D filaire à l'ambiance unique." },
    { title:"Cauldron", file:"CAULDRON.DSK", type:'disc', cat:"Platform", year:1985, icon:"fa-hat-wizard",
      desc:"Incarnez une sorcière et partez récupérer des ingrédients pour vaincre le roi citrouille. Un platformer d'action au thème d'Halloween." },
    { title:"Saboteur!", file:"SABOTEUR.DSK", type:'disc', cat:"Action", year:1986, icon:"fa-user-ninja",
      desc:"Infiltrez-vous dans un complexe ennemi, récupérez les documents et fuyez avant l'explosion. Un jeu d'action furtif très influent." },
    { title:"Renegade", file:"RENEGAD1.DSK", type:'disc', cat:"Action", year:1987, icon:"fa-hand-fist",
      desc:"Traversez les quartiers de la ville en tabassant les gangs à mains nues. Le beat 'em up fondateur adapté de l'arcade de Taito." },
    { title:"Renegade III", file:"RENEGAD3.DSK", type:'disc', cat:"Action", year:1989, icon:"fa-hand-fist",
      desc:"Renegade traverse le temps et affronte des nazis, des romains et des cow-boys. Un beat 'em up déjanté et généreux en action." },
    { title:"Operation Wolf", file:"OPWOLF.DSK", type:'disc', cat:"Action", year:1988, icon:"fa-crosshairs",
      desc:"Un uzi en main, libérez des otages et décimez l'armée ennemie dans ce tir sur rails culte. La conversion impressionnante de l'arcade de Taito." },
    { title:"Robocop", file:"ROBOCOP.DSK", type:'disc', cat:"Action", year:1988, icon:"fa-robot",
      desc:"Incarnez le policier cyborg pour nettoyer Detroit et affronter la bande d'ED-209. Une adaptation fidèle et nerveuse du film." },
    { title:"Crazy Cars", file:"CRAZYCAR.DSK", type:'disc', cat:"Sport", year:1988, icon:"fa-car",
      desc:"Fuyez la police au volant de voitures de sport à travers les États-Unis. Un jeu de course arcade rapide et sans temps mort." },
    { title:"Crazy Cars III", file:"CRAZYC3.DSK", type:'disc', cat:"Sport", year:1992, icon:"fa-car",
      desc:"Le dernier volet de la trilogie : des courses plus rapides, plus de circuits et toujours la police aux trousses. Un final spectaculaire." },
    { title:"Fire and Forget", file:"FAF1.DSK", type:'disc', cat:"Action", year:1988, icon:"fa-car-burst",
      desc:"Pilotez un bolide armé capable de voler et détruisez les convois ennemis. Un jeu d'action en pseudo-3D explosif." },
    { title:"Rick Dangerous 2", file:"RICKD2.DSK", type:'disc', cat:"Platform", year:1990, icon:"fa-person-running",
      desc:"Rick repart à l'aventure dans un Londres futuriste, avec gadgets et pièges mortels. Un platformer exigeant au rythme endiablé." },
    { title:"Dizzy", file:"DIZZY1.DSK", type:'disc', cat:"Platform", year:1988, icon:"fa-egg",
      desc:"Le premier épisode des aventures de l'œuf : ramassez des objets, résolvez des énigmes et sauvez le monde féerique. Un monument du CPC." },
    { title:"Treasure Island Dizzy", file:"TDIZZY.DSK", type:'disc', cat:"Platform", year:1989, icon:"fa-egg",
      desc:"Échoué sur une île déserte, Dizzy doit construire un radeau et survivre avec une seule vie. Un épisode réputé pour sa difficulté." },
    { title:"Cybernoid II", file:"CYBERN2.DSK", type:'disc', cat:"Action", year:1988, icon:"fa-space-shuttle",
      desc:"Pilotez votre vaisseau dans des salles piégées et récupérez les trésors volés. Un shoot 'em up d'action intense signé Raffaele Cecco." },
    { title:"Batman: The Caped Crusader", file:"BCAPED.DSK", type:'disc', cat:"Action", year:1988, icon:"fa-mask",
      desc:"Alternez entre Batman et Robin pour déjouer les plans du Joker et du Pingouin. Un jeu d'action à l'ambiance comics très soignée." },
    { title:"Salamander", file:"SALAMAN.DSK", type:'disc', cat:"Arcade", year:1987, icon:"fa-rocket",
      desc:"La suite spirituelle de Gradius : choisissez vos power-ups et affrontez des boss gigantesques. Un shoot 'em up horizontal de légende." },
    { title:"Nemesis", file:"NEMESIS.DSK", type:'disc', cat:"Arcade", year:1987, icon:"fa-rocket",
      desc:"Le portage du mythique Gradius : collectez les capsules pour améliorer votre vaisseau et survivre aux vagues ennemies. Un classique absolu." },
    { title:"Flying Shark", file:"FSHARK.DSK", type:'disc', cat:"Arcade", year:1988, icon:"fa-plane",
      desc:"Bombardez les lignes ennemies depuis votre biplan dans ce shoot vertical intense. Une conversion arcade réussie et infernale." },
    { title:"1942", file:"1942.DSK", type:'disc', cat:"Arcade", year:1986, icon:"fa-plane",
      desc:"Pilotez un chasseur de la Seconde Guerre mondiale et abattez des vagues d'appareils japonais. Le shoot vertical qui a inspiré toute une série." },
    { title:"Silk Worm", file:"SILKWORM.DSK", type:'disc', cat:"Arcade", year:1989, icon:"fa-helicopter",
      desc:"Alternez entre hélicoptère et jeep pour traverser des niveaux explosifs. Un shoot 'em up coopératif à deux, plein d'action." },
    { title:"Xenon", file:"XENON.DSK", type:'disc', cat:"Arcade", year:1989, icon:"fa-space-shuttle",
      desc:"Pilotez un vaisseau transformable en tank et dévastez des environnements futuristes. Un shoot 'em up au design signé Bitmap Brothers." },
    { title:"Side Arms", file:"SIDEARMS.DSK", type:'disc', cat:"Arcade", year:1988, icon:"fa-robot",
      desc:"Votre armure vous permet de voler et de tirer dans huit directions. Un run & gun arcade nerveux et coloré." },
    { title:"X-Out", file:"XOUT.DSK", type:'disc', cat:"Arcade", year:1990, icon:"fa-water",
      desc:"Choisissez votre vaisseau et votre arsenal avant de plonger dans un shoot 'em up sous-marin somptueux. Un des plus beaux du CPC." },
    { title:"Zynaps", file:"ZYNAPS.DSK", type:'disc', cat:"Arcade", year:1987, icon:"fa-rocket",
      desc:"Traversez des cavernes et des vaisseaux spatiaux en tirant dans toutes les directions. Un shoot 'em up fluide et exigeant." },
    { title:"Double Dragon", file:"DBLDRAGN.DSK", type:'disc', cat:"Action", year:1989, icon:"fa-hand-fist",
      desc:"Billy et Jimmy Lee affrontent les gangs pour sauver Marian. Le beat 'em up de rue culte, avec ses combos et ses armes." },
    { title:"Shinobi", file:"SHINOBI.DSK", type:'disc', cat:"Action", year:1989, icon:"fa-user-ninja",
      desc:"Ninja moderne, traversez des niveaux variés pour délivrer les enfants otages. Un jeu d'action arcade exigeant et stylé." },
    { title:"Shadow Warriors", file:"SHADOWW.DSK", type:'disc', cat:"Action", year:1990, icon:"fa-user-ninja",
      desc:"Incarnez Ryu Hayabusa et affrontez des ninjas et des boss redoutables. L'adaptation du célèbre Ninja Gaiden, rapide et impitoyable." },
    { title:"Ghouls 'n' Ghosts", file:"GHOULS.DSK", type:'disc', cat:"Action", year:1989, icon:"fa-skull",
      desc:"Arthur repart au combat contre les démons, avec armures et armes améliorables. La suite de Ghosts 'n Goblins, toujours aussi impitoyable." },
    { title:"Strider", file:"STRIDER.DSK", type:'disc', cat:"Action", year:1989, icon:"fa-user-ninja",
      desc:"Hiryu parcourt le monde pour renverser un régime tyrannique à coups de sabre laser. Une conversion arcade spectaculaire." },
    { title:"Bionic Commando", file:"BIONIC.DSK", type:'disc', cat:"Action", year:1988, icon:"fa-gun",
      desc:"Utilisez votre grappin pour franchir des gouffres, vous balancer et surplomber l'ennemi. Un run & gun original et exigeant." },
    { title:"Gauntlet", file:"GAUNTLET.DSK", type:'disc', cat:"Action", year:1986, icon:"fa-dungeon",
      desc:"Choisissez votre héros et survivez aux hordes de monstres dans un donjon sans fin. Le dungeon crawler arcade culte, jouable à plusieurs." },
    { title:"Green Beret", file:"GBERET.DSK", type:'disc', cat:"Action", year:1986, icon:"fa-gun",
      desc:"Commando d'élite, traversez une base ennemie au couteau et au lance-roquettes. Un run & gun arcade intense et fondateur." },
    { title:"Elite", file:"ELITE.DSK", type:'disc', cat:"Strategie", year:1986, icon:"fa-space-shuttle",
      desc:"Commerçant, pirate ou chasseur de primes : explorez huit galaxies en 3D et forgez votre légende. Le space-sim légendaire de David Braben et Ian Bell." },
    { title:"The Sentinel", file:"SENTINEL.DSK", type:'disc', cat:"Strategie", year:1987, icon:"fa-tower-observation",
      desc:"Un puzzle de pure stratégie en 3D : créez des sentinelles, absorbez vos ennemis et atteignez le sommet. Un chef-d'œuvre minimaliste." },
    { title:"Driller", file:"DRILLER.DSK", type:'disc', cat:"Puzzle", year:1988, icon:"fa-cube",
      desc:"Pilotez une foreuse et préparez le terrain pour l'exploitation minière. Premier jeu du moteur 3D Freescape, lent et hypnotique." },
    { title:"Total Eclipse", file:"TECLIPSE.DSK", type:'disc', cat:"Action", year:1988, icon:"fa-sun",
      desc:"Explorez une pyramide en 3D et désamorcez la malédiction avant l'éclipse. Une aventure Freescape à l'atmosphère unique." },
    { title:"Laser Squad", file:"LASERSQD.DSK", type:'disc', cat:"Strategie", year:1989, icon:"fa-crosshairs",
      desc:"Commandez votre escouade au tour par tour et remplissez des missions variées. Le jeu de tactique au tour par tour de référence sur CPC." },
    { title:"Rebelstar", file:"REBELSTR.DSK", type:'disc', cat:"Strategie", year:1986, icon:"fa-crosshairs",
      desc:"Affrontez une invasion alien au tour par tour sur une carte tactique. Un wargame de science-fiction signé Julian Gollop." },
    { title:"HeroQuest", file:"HEROQST.DSK", type:'disc', cat:"Strategie", year:1991, icon:"fa-dungeon",
      desc:"Menez quatre héros dans des donjons en 3D isométrique, sur le modèle du jeu de plateau culte. Exploration, combats et trésors au rendez-vous." },
    { title:"Space Crusade", file:"SPACECRU.DSK", type:'disc', cat:"Strategie", year:1991, icon:"fa-chess-knight",
      desc:"Commandez votre escouade de Space Marines et nettoyez les vaisseaux envahis par le Chaos. Une adaptation tactique du jeu de plateau." },
    { title:"Stunt Car Racer", file:"STUNTCAR.DSK", type:'disc', cat:"Sport", year:1990, icon:"fa-car",
      desc:"Pilotez sur des circuits suspendus et défiez vos adversaires en gérant les sauts et les chocs. Un classique de la course 3D." },
    { title:"Carrier Command", file:"CARRIER.DSK", type:'disc', cat:"Strategie", year:1989, icon:"fa-ship",
      desc:"Dirigez un porte-avions et ses véhicules pour conquérir un archipel entier. Un jeu de stratégie en temps réel ambitieux pour le CPC." },
    { title:"Kick Off 2", file:"KICKOFF2.DSK", type:'disc', cat:"Sport", year:1990, icon:"fa-futbol",
      desc:"Le football vu du dessus dans sa version la plus pure : passes précises, tacles et tirs en un contre un. Un must absolu." },
    { title:"Ghostbusters", file:"GHOSTB.DSK", type:'disc', cat:"Action", year:1986, icon:"fa-ghost",
      desc:"Montez votre entreprise de chasse aux fantômes, achetez votre équipement et capturez les spectres de New York. Une adaptation culte." },
    { title:"Paperboy", file:"PAPERBOY.DSK", type:'disc', cat:"Arcade", year:1987, icon:"fa-newspaper",
      desc:"Livrez les journaux en vélo en évitant les obstacles et les chiens. Un jeu d'arcade original et diaboliquement prenant." },
    { title:"Spy vs Spy", file:"SPYVSSPY.DSK", type:'disc', cat:"Puzzle", year:1985, icon:"fa-user-secret",
      desc:"Deux espions s'affrontent dans un immeuble piégé : cachez vos documents et tendez des pièges à l'autre. Un duel stratégique hilarant." },
    { title:"Super Cauldron", file:"SUPERCAU.DSK", type:'disc', cat:"Platform", year:1993, icon:"fa-hat-wizard",
      desc:"La sorcière revient avec de nouveaux sorts et des niveaux encore plus colorés. Un platformer tardif qui exploite bien le CPC." },
    { title:"The Addams Family", file:"ADDAMS.DSK", type:'disc', cat:"Platform", year:1992, icon:"fa-spider",
      desc:"Incarnez Gomez et parcourez le manoir pour libérer la famille Addams. Un platformer fidèle au film, grand et varié." },

    // ── ADDITIONAL CLASSICS ────────────────────────────────
    { title:"Knight Lore", file:"KNIGHTLO.DSK", type:'disc', cat:"Platform", year:1984, icon:"fa-cube",
      desc:"Le chef-d'œuvre isométrique d'Ultimate : explorez un château maudit, collectez des objets et brisez la malédiction avant la pleine lune. Un jeu fondateur, copié partout." },
    { title:"R-Type", file:"RTYPE.DSK", type:'disc', cat:"Arcade", year:1987, icon:"fa-rocket",
      desc:"Le shoot 'em up horizontal de référence : affrontez la Bydo avec le module Force, choisissez vos armes et mémorisez chaque niveau. Un portage CPC remarquable." },
    { title:"New Zealand Story", file:"NZSTORY.DSK", type:'disc', cat:"Platform", year:1989, icon:"fa-kiwi-bird",
      desc:"Tiki, un petit kiwi, part sauver sa compagne en chevauchant les ennemis à travers des niveaux colorés. Un platformer arcade pétillant et généreux." },
    { title:"Bubble Bobble 2", file:"BUBBLE2.DSK", type:'disc', cat:"Arcade", year:1988, icon:"fa-soap",
      desc:"Bubble Bobble 2 est une version remaniée du classique de Taito : on y incarne le dragon bleu, avec des niveaux plus difficiles. Un hack non officiel signé Saturn-Soft." },
    { title:"Arkanoid 2: Revenge of Doh", file:"ARKAN2.DSK", type:'disc', cat:"Arcade", year:1988, icon:"fa-table-tennis-paddle-ball",
      desc:"Le retour du casse-briques culte : nouvelles briques, nouveaux bonus et le redoutable DOH. Plus rapide et plus retors que le premier." },
    { title:"Wonder Boy", file:"WONDER.DSK", type:'disc', cat:"Platform", year:1987, icon:"fa-person-running",
      desc:"Courez, sautez et lancez des haches sur les créatures d'une île mystérieuse pour sauver votre amie. Le platformer arcade de Sega, fluide et coloré." },
    { title:"Pac-Mania", file:"PACMANIA.DSK", type:'disc', cat:"Arcade", year:1988, icon:"fa-ghost",
      desc:"Pac-Man passe en 3D isométrique : mangez les pastilles, semez les fantômes et utilisez le saut pour leur échapper. Un twist rafraîchissant." },
    { title:"Double Dragon 2: The Revenge", file:"DBDRAG2.DSK", type:'disc', cat:"Action", year:1989, icon:"fa-hand-fist",
      desc:"Billy et Jimmy repartent à l'assaut des rues et des repaires de la pègre, avec plus de coups et de modes de jeu. Le beat 'em up arcade dans sa version la plus complète." },
    { title:"Boulder Dash 2", file:"BOULDER2.DSK", type:'disc', cat:"Puzzle", year:1985, icon:"fa-gem",
      desc:"Creusez, poussez des rochers et récoltez les diamants sans vous faire écraser. La suite du puzzle-action culte, avec de nouveaux tableaux retors." },
    { title:"Chuckie Egg 2", file:"CHUCKIE2.DSK", type:'disc', cat:"Platform", year:1985, icon:"fa-egg",
      desc:"Henhouse Harry quitte la ferme pour une usine pleine de plates-formes, de convoyeurs et d'œufs à récupérer. Une suite plus aventureuse." },
    { title:"Uridium", file:"URIDIUM.DSK", type:'disc', cat:"Arcade", year:1987, icon:"fa-space-shuttle",
      desc:"Pilotez le Manta et rasez les ponts de vaisseaux géants en détruisant leurs défenses. Un shoot 'em up horizontal rapide et élégant." },
    { title:"Mercenary: Escape from Targ", file:"MERCENRY.DSK", type:'disc', cat:"Action", year:1987, icon:"fa-compass",
      desc:"Échoué sur Targ, explorez une planète en 3D filaire, négociez avec les factions et trouvez un moyen de partir. Un space-sim libre et culte." },
    { title:"Castle Master", file:"CASTLEM.DSK", type:'disc', cat:"Action", year:1990, icon:"fa-chess-rook",
      desc:"Explorez un château en 3D Freescape, résolvez ses énigmes et fuyez avant que les murs ne se referment. Une aventure 3D lente et envoûtante." },
    { title:"Get Dexter", file:"GETDEXTR.DSK", type:'disc', cat:"Puzzle", year:1986, icon:"fa-robot",
      desc:"Un petit robot doit réparer sa navette dans une ville en 3D isométrique, en résolvant des énigmes d'objets. Un classique français d'ERE, brillant et exigeant." },
    { title:"Knight Tyme", file:"KTYME.DSK", type:'disc', cat:"Platform", year:1986, icon:"fa-clock",
      desc:"Troisième volet de la trilogie Magic Knight : voyagez dans le temps, résolvez des énigmes et libérez vos compagnons. Un jeu d'aventure isométrique foisonnant." },
    { title:"Spellbound", file:"SPELLBND.DSK", type:'disc', cat:"Platform", year:1985, icon:"fa-wand-sparkles",
      desc:"Magic Knight doit sauver ses amis prisonniers d'un château volant. Échangez des objets, lancez des sorts et explorez un monde isométrique immense." },
    { title:"The Great Giana Sisters", file:"GIANA.DSK", type:'disc', cat:"Platform", year:1988, icon:"fa-person-running",
      desc:"Deux sœurs traversent un monde onirique pour retrouver un diamant magique. Le platformer qui a marqué les esprits, dans la grande tradition de Mario." },
    { title:"Bloodwych", file:"BLOODWY.DSK", type:'disc', cat:"RPG", year:1990, icon:"fa-dungeon",
      desc:"Un dungeon crawler en vue à la première personne pour un ou deux joueurs, avec donjons en temps réel et magie. Ambitieux et prenant." },
    { title:"Deflektor", file:"DEFLEKTR.DSK", type:'disc', cat:"Puzzle", year:1987, icon:"fa-arrows-spin",
      desc:"Défléchissez un rayon laser à l'aide de miroirs et de prismes pour détruire les réacteurs de chaque niveau. Un puzzle-game d'une élégance rare." },
    { title:"Titan", file:"TITAN.DSK", type:'disc', cat:"Puzzle", year:1988, icon:"fa-circle-dot",
      desc:"Coincé dans une expérience, guidez un module pour faire rebondir une bille et détruire tous les blocs de chaque niveau. Un casse-briques original signé Titus." },

    // ── SEQUELS AND SECOND EPISODES ────────────────────────
    { title:"Castle Master II: The Crypt", file:"CASTLE2.DSK", type:'disc', cat:"Action", year:1991, icon:"fa-chess-rook",
      desc:"La suite de Castle Master : descendez dans les cryptes du château, résolvez de nouvelles énigmes 3D et affrontez le seigneur des lieux. Un Freescape plus sombre et plus vaste." },
    { title:"Double Dragon 3: The Rosetta Stone", file:"DBDRAG3.DSK", type:'disc', cat:"Action", year:1991, icon:"fa-hand-fist",
      desc:"Billy et Jimmy embarquent pour un tour du monde afin de détruire la pierre de Rosette. Le troisième volet, plus dur, avec des boutiques pour acheter coups et armes." },
    { title:"Boulder Dash 3", file:"BOULDER3.DSK", type:'disc', cat:"Puzzle", year:1986, icon:"fa-gem",
      desc:"Rockford repart sous terre pour de nouveaux tableaux à diamants, avec des ennemis et des mécanismes inédits. Le troisième volet du puzzle-action culte." },
    { title:"Football Manager 2", file:"FMAN2.DSK", type:'disc', cat:"Strategie", year:1988, icon:"fa-futbol",
      desc:"Prenez les rênes d'un club anglais : transferts, tactiques, finances et matchs en temps réel. Une suite plus riche que le premier volet." },
    { title:"Football Manager 3", file:"FMAN3.DSK", type:'disc', cat:"Strategie", year:1992, icon:"fa-futbol",
      desc:"La dernière version de la saga de gestion : championnats plus profonds, effectif détaillé et toujours les matchs en temps réel. Le plus complet des trois." },

    // ── OLD DISKS FROM THE SITE ────────────────────────────
    { title:"Le 5e Axe", file:"5AXE.dsk", type:'disc', cat:"RPG", year:1986, icon:"fa-dungeon",
      desc:"Une aventure médiévale-fantastique signée Loriciels : explorez des lieux hostiles, dialoguez et résolvez les énigmes qui mènent au cinquième axe." },
    { title:"Sorcery", file:"SORCERY1.DSK", type:'disc', cat:"RPG", year:1984, icon:"fa-wand-sparkles",
      desc:"Le jeu d'aventure culte : incarnez un sorcier, explorez des mondes hostiles et délivrez vos confrères prisonniers. Le premier volet, dont Sorcery+ est la version enrichie." },

    // ── MAGNUM LIGHTGUN GAMES ──────────────────────────────
    { title:"Jungle Warfare", file:"JUNGLEW.DSK", type:'disc', cat:"Arcade", year:1989, icon:"fa-crosshairs", lightgun:'Magnum',
      desc:"Un commando seul au cœur de la jungle : déplacez le viseur et abattez les soldats, les hélicoptères et les missiles qui surgissent à l'écran. Un clone d'Operation Wolf compatible pistolet optique Magnum, jouable aussi au joystick." },
    { title:"Bronx Street Cop", file:"BRONXSC.DSK", type:'disc', cat:"Action", year:1989, icon:"fa-shield-halved", lightgun:'Magnum',
      desc:"Fraîche recrue du Bronx, faites vos preuves au stand de tir puis nettoyez les rues : abattez les voyous sans toucher les passants ni les grands-mères. Un jeu de tir sur écran fixe compatible pistolet optique Magnum." },
    { title:"American Turbo King", file:"TURBO.DSK", type:'disc', cat:"Arcade", year:1989, icon:"fa-car-side", lightgun:'Magnum',
      desc:"Pilotez une voiture survitaminée sur six parcours d'obstacles en évitant la circulation, les bombes et les hélicoptères. Un jeu d'arcade compatible pistolet optique Magnum, à jouer aussi au joystick." },
    { title:"F-16 Fighting Falcon", file:"F16FALC.DSK", type:'disc', cat:"Arcade", year:1989, icon:"fa-jet-fighter", lightgun:'Magnum',
      desc:"Pilotez un F-16 au-dessus du désert, de la neige, des tropiques et de l'océan : abattez les avions, les chars et les hélicoptères ennemis. Cette édition compatible pistolet optique Magnum est aussi jouable au joystick." },

    // ── PLAYABLE DEMOS (/demo/) ────────────────────────────
    { title:"Batman Forever", file:"BATMAN.DSK", type:'demo', cat:"Demo", year:1994, icon:"fa-film", url:"/demo/BATMAN",
      desc:"Le test ultime pour tout émulateur CPC : sprites colorés, défilement parallaxe et musique PSG endiablée. Lancez la démo Batman Forever en un clic dans votre navigateur." },
    { title:"PhX (Condense)", file:"PHX.DSK", type:'demo', cat:"Demo", year:1997, icon:"fa-film", url:"/demo/PHX",
      desc:"Considérée comme l'une des démos les plus exigeantes techniquement, PhX teste la précision des timings CRTC et CPU au cycle près. Lancez-la en un clic dans votre navigateur." },
];

/* ── GENRES, PLAYERS AND FRENCH PUBLISHERS ─────────────────────
   GAMES entries keep a base category; this table
   refines genres that are too broad (Sport → Racing, RPG → Adventure,
   Action/Arcade → Shoot'em up, Beat'em up, Strategy → Simulation),
   and adds the player count as well as the French origin.
   Key = entry file, unique in the base. */
var GAME_META = {
    // Racing
    'OUTRUN.DSK':     { cat:'Course' }, 'SHANGON.DSK':   { cat:'Course' },
    'CRAZYCAR.DSK':   { cat:'Course', fr:true }, 'CRAZYCARS2.CPR': { cat:'Course', fr:true },
    'CRAZYC3.DSK':    { cat:'Course', fr:true }, 'TURBOCUP.DSK': { cat:'Course', fr:true },
    'CARLOS.DSK':     { cat:'Course' }, 'ASPAR.DSK':      { cat:'Course' },
    'WECLEM.DSK':     { cat:'Course' }, 'BUGGYBOY.SNA':   { cat:'Course' },
    'STUNTCAR.DSK':   { cat:'Course' }, 'TURBO.DSK':      { cat:'Course' },
    'CHASEHQ.SNA':    { cat:'Course' }, 'TESPRI.DSK':     { cat:'Course' },
    'TRAILB.DSK':     { cat:'Course' }, 'BURNRUB.CPR':    { cat:'Course' },
    'FAF1.DSK':       { cat:'Course' }, 'FAF2.CPR':       { cat:'Course' },
    'LALD.SNA':       { cat:'Course' },

    // Aventure
    'ABBEY.CPR':      { cat:'Aventure' }, 'SORCERY.DSK':  { cat:'Aventure' },
    'SORCERY1.DSK':   { cat:'Aventure' }, 'AIGLEDOR.DSK': { cat:'Aventure', fr:true },
    'VERACRU.DSK':    { cat:'Aventure', fr:true }, '5AXE.dsk': { cat:'Aventure', fr:true },
    'CRAFTON.DSK':    { cat:'Aventure', fr:true }, 'DUNDARA.DSK': { cat:'Aventure' },
    'MERCENRY.DSK':   { cat:'Aventure' }, 'CASTLEM.DSK':  { cat:'Aventure' },
    'CASTLE2.DSK':    { cat:'Aventure' }, 'GETDEXTR.DSK': { cat:'Aventure', fr:true },

    // Shoot'em up
    '1942.DSK':       { cat:'Shoot' }, '1943.SNA':       { cat:'Shoot' },
    'SALAMAN.DSK':    { cat:'Shoot' }, 'NEMESIS.DSK':    { cat:'Shoot' },
    'FSHARK.DSK':     { cat:'Shoot' }, 'SILKWORM.DSK':   { cat:'Shoot', players:2 },
    'XENON.DSK':      { cat:'Shoot' }, 'SIDEARMS.DSK':   { cat:'Shoot' },
    'XOUT.DSK':       { cat:'Shoot' }, 'ZYNAPS.DSK':     { cat:'Shoot' },
    'RTYPE.DSK':      { cat:'Shoot' }, 'URIDIUM.DSK':    { cat:'Shoot' },
    'HARRIER.DSK':    { cat:'Shoot' }, 'ASTROMAR.SNA':   { cat:'Shoot' },
    'CYBERNOI.SNA':   { cat:'Shoot' }, 'CYBERN2.DSK':    { cat:'Shoot' },
    'OPWOLF.DSK':     { cat:'Shoot' }, 'OPTHUND.CPR':    { cat:'Shoot' },
    'MACH3.DSK':      { cat:'Shoot', fr:true }, 'TECLIPSE.DSK': { cat:'Shoot' },
    'JUNGLEW.DSK':    { cat:'Shoot' }, 'ALCON2020.CPR':  { cat:'Shoot' },

    // Beat'em up
    'BARBARIAN.DSK':  { cat:'Beat' }, 'BARBARIAN2.CPR':  { cat:'Beat' },
    'RENEGADE.DSK':   { cat:'Beat' }, 'RENEGAD1.DSK':    { cat:'Beat' },
    'RENEGAD3.DSK':   { cat:'Beat' }, 'DBLDRAGN.DSK':    { cat:'Beat' },
    'DBDRAG2.DSK':    { cat:'Beat' }, 'DBDRAG3.DSK':     { cat:'Beat' },
    'DRAGNINJ.SNA':   { cat:'Beat' }, 'KUNGFU.CPR':      { cat:'Beat' },
    'YIEAR.CPR':      { cat:'Beat' }, 'EXFIST.DSK':      { cat:'Beat' },
    'IKPLUS.DSK':     { cat:'Beat' }, 'BRUCELEE.SNA':    { cat:'Beat' },
    'BRONXSC.DSK':    { cat:'Beat' }, 'WSTREETS.CPR':    { cat:'Beat' },

    // Simulation
    'ELITE.DSK':      { cat:'Simulation' }, 'F16FALC.DSK': { cat:'Simulation' },
    'SIMCITY.DSK':    { cat:'Simulation' }, 'CARRIER.DSK': { cat:'Simulation' },
    'FMAN2.DSK':      { cat:'Simulation' }, 'FMAN3.DSK':   { cat:'Simulation' },
    'TAUCETI.DSK':    { cat:'Simulation' },

    // Additional two-player games
    'GAUNTLET.DSK':   { players:2 }, 'BUBBLE.DSK': { players:2 },
    'BUBBLE2.DSK':    { players:2 }, 'PANG.CPR':   { players:2 },
    'PANGPLUS.CPR':   { players:2 },

    // French publishers (Loriciels, Infogrames, ERE, Titus)
    'BILLY2.DSK':     { fr:true },
    'SAPIENS.DSK':    { fr:true }, 'SKWEEK.DSK':    { fr:true },
    'TITAN.DSK':      { fr:true }, 'MACADAM.DSK':   { fr:true },
    'PREHIST.DSK':    { fr:true }, 'PREHIST2.DSK':  { fr:true },
    'TENNISC2.CPR':   { fr:true }
};

GAMES.forEach(function (g) {
    var meta = GAME_META[g.file];
    if (meta) { for (var k in meta) g[k] = meta[k]; }
    if (g.type === 'demo') { g.players = 1; return; }
    if (g.players === undefined) {
        // Sports and fighting games are traditionally played by two.
        g.players = (g.cat === 'Sport' || g.cat === 'Beat') ? 2 : 1;
    }
});


function slugifyGame(str) {
    return str.toLowerCase()
        .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '');
}

(function assignGameSlugs() {
    // Table injected by the generators (jeux-slugs.json): it is authoritative,
    // because a title may change without the /jeux/<slug> sheet being renamed.
    // Otherwise (page opened without injection), fall back to the title slug.
    var injected = (typeof window !== 'undefined' && window.JSCPC_SLUGS) || {};
    var used = {};
    for (var i = 0; i < GAMES.length; i++) {
        var g = GAMES[i];
        var file = Array.isArray(g.file) ? g.file.join(',') : g.file;
        var slug = injected[g.type + ':' + file] || slugifyGame(g.title);
        if (used[slug]) {
            slug = slug + '-' + g.type;
        }
        used[slug] = true;
        g.slug = slug;
    }
}());

/* ── Lookup tables ──────────────────────────────────────────── */
var CAT_COLORS = {
    'Action':     'var(--cat-action)',
    'Arcade':     'var(--cat-arcade)',
    'Course':     'var(--cat-course)',
    'Aventure':   'var(--cat-aventure)',
    'Shoot':      'var(--cat-shoot)',
    'Beat':       'var(--cat-beat)',
    'Platform':   'var(--cat-platform)',
    'RPG':        'var(--cat-rpg)',
    'Puzzle':     'var(--cat-puzzle)',
    'Sport':      'var(--cat-sport)',
    'Simulation': 'var(--cat-sim)',
    'Demo':       'var(--cat-demo)',
    'Strategie':  'var(--cat-strat)'
};

/* Displayed labels: identifiers stay stable for
   translations (cat_<id> keys); only the labels are localised. */
var CAT_LABELS = {
    'Platform':  'Plateforme',
    'Strategie': 'Stratégie',
    'Shoot':     "Shoot'em up",
    'Beat':      "Beat'em up",
    'Demo':      'Démo'
};

var TAG_LABELS = {
    fr:  'Jeux français',
    one: '1 joueur',
    two: '2 joueurs',
    new: 'Nouveautés (2020+)'
};

var MEDIA = {
    disc: { icon:'fa-compact-disc', label:'DSK',  cls:'mb-disc' },
    snap: { icon:'fa-floppy-disk',  label:'SNA',  cls:'mb-snap' },
    cart: { icon:'fa-gamepad',      label:'CPR',  cls:'mb-cart' },
    demo: { icon:'fa-film',         label:'DÉMO', cls:'mb-cart' }
};

/* ── English / Spanish version ──────────────────────────────────
   The /en/ and /es/ pages inject window.JSCPC_I18N (labels) and
   window.JSCPC_GAME_DESC (descriptions, type:file key).
   Without these objects, the page stays entirely French. */
var I18N = window.JSCPC_I18N || null;

function t(key, fallback) {
    return (I18N && I18N[key]) || fallback;
}

function catLabel(cat) {
    return t('cat_' + cat, CAT_LABELS[cat] || cat);
}

function gameDesc(g) {
    var map = window.JSCPC_GAME_DESC;
    var f   = Array.isArray(g.file) ? g.file.join(',') : g.file;
    return (map && map[g.type + ':' + f]) || g.desc;
}

/* ── UI state ──────────────────────────────────────────────── */
var state = { cat:'all', media:'all', tag:'all', lightgun:false, search:'', sort:'alpha' };

/* ─────────────────────────────────────────────────────────────
   UTILITY — HTML escaping
   ───────────────────────────────────────────────────────────── */
function esc(s) {
    if (!s) return '';
    return s.replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
}

/* ─────────────────────────────────────────────────────────────
   RENDER — Active filter tags
   ───────────────────────────────────────────────────────────── */
function renderActiveTags() {
    var wrap = document.getElementById('active-tags');
    wrap.innerHTML = '';
    if (state.cat !== 'all') {
        wrap.innerHTML += '<span class="active-tag"><i class="fas fa-tag"></i> ' +
            esc(catLabel(state.cat)) + '</span>';
    }
    if (state.media !== 'all') {
        var labels = { disc: t('disc', 'Disquette'), snap: t('snap', 'Snapshot'), cart: t('cart', 'Cartouche') };
        wrap.innerHTML += '<span class="active-tag"><i class="fas fa-compact-disc"></i> ' +
            (labels[state.media] || state.media) + '</span>';
    }
    if (state.tag !== 'all') {
        wrap.innerHTML += '<span class="active-tag"><i class="fas fa-star"></i> ' +
            esc(t('tag_' + state.tag, TAG_LABELS[state.tag] || state.tag)) + '</span>';
    }
    if (state.lightgun) {
        wrap.innerHTML += '<span class="active-tag"><i class="fas fa-crosshairs"></i> ' +
            esc(t('lightgun', 'Lightgun')) + '</span>';
    }
    if (state.search.trim()) {
        wrap.innerHTML += '<span class="active-tag"><i class="fas fa-magnifying-glass"></i> "' +
            esc(state.search) + '"</span>';
    }
}

/* ─────────────────────────────────────────────────────────────
   RENDER — Building a game card
   ───────────────────────────────────────────────────────────── */
function buildCard(g, i) {
    var m           = MEDIA[g.type] || MEDIA.disc;
    var col         = CAT_COLORS[g.cat] || 'var(--primary)';
    var fileName    = Array.isArray(g.file) ? g.file.join(',') : g.file;
    var primaryFile = Array.isArray(g.file) ? g.file[0] : g.file;
    // Absolute path: the page may be served from /en/ or /es/
    var lang        = window.JSCPC_LANG || document.documentElement.lang || 'fr';
    var prefix      = lang === 'en' ? '/en/jeux/' : (lang === 'es' ? '/es/jeux/' : '/jeux/');
    /* Demos live on /demo/: their URL is carried by the entry. */
    var url         = g.url ? g.url : prefix + g.slug;
    var hasVideo    = VIDEOS_EXISTANTES.indexOf(primaryFile) !== -1;

    // Markup identical to cards pre-rendered by build-sample.js: PNG thumbnail,
    // then video loaded and played only on hover (data-src -> src).
    var thumbUrl = '/thumbnail/' + encodeURIComponent(primaryFile) + '.png';
    var mediaHTML = g.thumb === false
        ? ''
        : '<img class="card-thumbnail" src="' + thumbUrl + '" alt="" loading="lazy" onerror="this.style.display=\'none\'">';
    if (hasVideo) {
        var videoUrl = '/thumbnail/' + encodeURIComponent(primaryFile) + '.mp4';
        mediaHTML += '<video class="card-video" loop muted playsinline preload="none" ' +
                     'data-src="' + videoUrl + '" disablePictureInPicture controlslist="nodownload"></video>';
    }

    var gunBadge = g.lightgun
        ? '<span class="gun-badge" title="Compatible pistolet optique CPC"><i class="fas fa-crosshairs" aria-hidden="true"></i> Lightgun</span>'
        : '';

    var a = document.createElement('a');
    a.className = 'game-card';
    a.href      = url;
    a.setAttribute('data-desc', esc(gameDesc(g)));
    a.style.setProperty('--card-color', col);

    a.innerHTML =
        '<div class="card-visual">' +
            mediaHTML +
            '<span class="card-idx">#' + String(i + 1).padStart(2, '0') + '</span>' +
            '<span class="media-badge ' + m.cls + '">' + m.label + '</span>' +
            gunBadge +
        '</div>' +
        '<div class="card-body">' +
            '<div class="card-title">' + esc(g.title) + '</div>' +
            '<div class="card-meta">' +
                '<span class="cat-tag">' + esc(catLabel(g.cat)) + '</span>' +
                '<span class="card-year">' + g.year + '</span>' +
            '</div>' +
        '</div>' +
        '<div class="card-play-btn"><i class="fas fa-play"></i> ' + esc(t('play', 'Jouer')) + '</div>';

    return a;
}

/* ─────────────────────────────────────────────────────────────
   RENDER — Full grid (filter + sort)
   ───────────────────────────────────────────────────────────── */
function render() {
    var list = GAMES.slice();

    if (state.cat   !== 'all') list = list.filter(function (g) { return g.cat  === state.cat;   });
    if (state.media !== 'all') list = list.filter(function (g) { return g.type === state.media; });
    if (state.tag === 'fr')    list = list.filter(function (g) { return !!g.fr; });
    if (state.tag === 'one')   list = list.filter(function (g) { return g.players === 1; });
    if (state.tag === 'two')   list = list.filter(function (g) { return g.players >= 2; });
    if (state.tag === 'new')   list = list.filter(function (g) { return g.year >= 2020; });
    if (state.lightgun)       list = list.filter(function (g) { return !!g.lightgun; });
    if (state.search.trim()) {
        var q = state.search.trim().toLowerCase();
        list = list.filter(function (g) {
            return g.title.toLowerCase().indexOf(q) >= 0 ||
                   g.cat.toLowerCase().indexOf(q)   >= 0 ||
                   g.file.toLowerCase().indexOf(q)  >= 0;
        });
    }

    list.sort(function (a, b) {
        switch (state.sort) {
            case 'alpha':      return a.title.localeCompare(b.title);
            case 'alpha-desc': return b.title.localeCompare(a.title);
            case 'year':       return a.year - b.year;
            case 'year-desc':  return b.year - a.year;
            case 'cat':        return a.cat.localeCompare(b.cat) || a.title.localeCompare(b.title);
            default:           return 0;
        }
    });

    var grid  = document.getElementById('games-grid');
    var empty = document.getElementById('empty-state');
    grid.innerHTML = '';

    if (list.length === 0) {
        empty.classList.add('show');
    } else {
        empty.classList.remove('show');
        list.forEach(function (g, i) { grid.appendChild(buildCard(g, i)); });
    }

    document.getElementById('visible-count').textContent = list.length;
    renderActiveTags();
}

/* ─────────────────────────────────────────────────────────────
   RESET — Reset all filters
   ───────────────────────────────────────────────────────────── */
function resetFilters() {
    state = { cat:'all', media:'all', tag:'all', lightgun:false, search:'', sort:'alpha' };
    document.getElementById('search-input').value = '';
    document.getElementById('sort-select').value  = 'alpha';
    document.querySelectorAll('.filter-pill').forEach(function (b) { b.classList.remove('active'); });
    document.querySelector('#filter-cat  [data-cat="all"]').classList.add('active');
    document.querySelector('#filter-media [data-media="all"]').classList.add('active');
    var tagAll = document.querySelector('#filter-tags [data-tag="all"]');
    if (tagAll) tagAll.classList.add('active');
    var gunPill = document.querySelector('#filter-lightgun [data-gun="lightgun"]');
    if (gunPill) { gunPill.classList.remove('active'); gunPill.setAttribute('aria-pressed', 'false'); }
    render();
}

/* The catalogue markup is optional: embed.html loads this file only for
   its `GAMES` data (game picker), so the grid bindings are skipped when
   `#games-grid` is absent instead of throwing on a missing element. */
if (document.getElementById('games-grid')) {

    /* ─────────────────────────────────────────────────────────────
       EVENTS — Category filters
       ───────────────────────────────────────────────────────────── */
    document.getElementById('filter-cat').addEventListener('click', function (e) {
        var btn = e.target.closest('.filter-pill');
        if (!btn) return;
        document.querySelectorAll('#filter-cat .filter-pill').forEach(function (b) { b.classList.remove('active'); });
        btn.classList.add('active');
        state.cat = btn.dataset.cat;
        render();
    });

    /* ── Media filters ───────────────────────────────────────────── */
    document.getElementById('filter-media').addEventListener('click', function (e) {
        var btn = e.target.closest('.filter-pill');
        if (!btn) return;
        document.querySelectorAll('#filter-media .filter-pill').forEach(function (b) { b.classList.remove('active'); });
        btn.classList.add('active');
        state.media = btn.dataset.media;
        render();
    });

    /* ── Selection filters: French, players, new releases ───────── */
    var tagBar = document.getElementById('filter-tags');
    if (tagBar) {
        tagBar.addEventListener('click', function (e) {
            var btn = e.target.closest('.filter-pill');
            if (!btn) return;
            document.querySelectorAll('#filter-tags .filter-pill').forEach(function (b) { b.classList.remove('active'); });
            btn.classList.add('active');
            state.tag = btn.dataset.tag;
            render();
        });
    }

    /* ── Peripheral filter: lightgun ─────────────────────────────── */
    var gunPill = document.querySelector('#filter-lightgun [data-gun="lightgun"]');
    if (gunPill) {
        gunPill.addEventListener('click', function () {
            state.lightgun = !state.lightgun;
            this.classList.toggle('active', state.lightgun);
            this.setAttribute('aria-pressed', state.lightgun ? 'true' : 'false');
            render();
        });
    }

    /* ── Tri ─────────────────────────────────────────────────────── */
    document.getElementById('sort-select').addEventListener('change', function () {
        state.sort = this.value;
        render();
    });

    /* ── Recherche (debounce 180 ms) ─────────────────────────────── */
    var _searchTimer;
    document.getElementById('search-input').addEventListener('input', function () {
        var v = this.value;
        clearTimeout(_searchTimer);
        _searchTimer = setTimeout(function () { state.search = v; render(); }, 180);
    });

    /* ── Keyboard shortcuts — "/" focus, "Escape" reset ──────────── */
    document.addEventListener('keydown', function (e) {
        var inp = document.getElementById('search-input');
        if (e.key === '/' && document.activeElement !== inp) {
            e.preventDefault();
            inp.focus();
            inp.select();
        }
        if (e.key === 'Escape') {
            inp.value      = '';
            state.search   = '';
            render();
            inp.blur();
        }
    });

    /* ─────────────────────────────────────────────────────────────
       TOOLTIP & VIDEO — Hovering the grid
       ───────────────────────────────────────────────────────────── */
    var tooltip = document.getElementById('game-tooltip');
    var grid    = document.getElementById('games-grid');

    /** Follows the mouse to position the tooltip. */
    grid.addEventListener('mousemove', function (e) {
        if (!tooltip.classList.contains('visible')) return;
        var x  = e.clientX + 16;
        var y  = e.clientY + 16;
        var tw = tooltip.offsetWidth  || 280;
        var th = tooltip.offsetHeight || 80;
        if (x + tw > window.innerWidth)  x = e.clientX - tw - 8;
        if (y + th > window.innerHeight) y = e.clientY - th - 8;
        tooltip.style.left = x + 'px';
        tooltip.style.top  = y + 'px';
    });

    grid.addEventListener('mouseover', function (e) {
        var card = e.target.closest('.game-card');
        if (!card) return;

        // 1. Tooltip
        if (card.dataset.desc) {
            tooltip.innerHTML  = card.dataset.desc;
            tooltip.style.left = '-9999px';
            tooltip.style.top  = '-9999px';
            tooltip.classList.add('visible');
        }

        // 2. Video: loaded then played on hover (pre-rendered cards carry data-src)
        var video = card.querySelector('.card-video');
        if (video && !video.classList.contains('active')) {
            if (!video.getAttribute('src') && video.dataset.src) {
                video.src = video.dataset.src;
                video.addEventListener('error', function () { video.remove(); }, { once: true });
            }
            video.classList.add('active');
            var playing = video.play();
            if (playing && playing.catch) playing.catch(function () {});
        }
    });

    grid.addEventListener('mouseout', function (e) {
        var card = e.target.closest('.game-card');
        if (!card) return;
        // Moving inside the same card: do not interrupt anything
        if (card.contains(e.relatedTarget)) return;

        tooltip.classList.remove('visible');

        // Video: stop it and restore the PNG thumbnail
        var video = card.querySelector('.card-video');
        if (video && video.classList.contains('active')) {
            video.pause();
            try { video.currentTime = 0; } catch (err) {}
            video.classList.remove('active');
        }
    });

    /* ── Safety: removes <video> elements whose MP4 source is missing ── */
    document.addEventListener('error', function (e) {
        if (e.target.tagName === 'SOURCE') {
            var video = e.target.parentNode;
            if (video) video.remove();
        }
    }, true);

    /* ─────────────────────────────────────────────────────────────
       INITIALISATION
       ───────────────────────────────────────────────────────────── */
    if (grid.children.length === 0) {
        render();
    } else {
        document.getElementById('visible-count').textContent = grid.children.length;
        renderActiveTags();
    }
}
