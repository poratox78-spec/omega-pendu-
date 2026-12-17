# Page d'accueil de l'extension — la MAQUETTE (16/12/2026), validée par Rem et intégrée en 0.6.62

La page livrée est `extension/accueil.html` + `accueil.js` ; ce dossier garde la maquette telle que Rem l'a validée.

Ce dossier n'est **pas dans le paquet** : `build_zip.py` ne prend que sa liste `FILES`, `assets/` et `icons/`.

## Le problème, mesuré
- À l'installation, **rien ne s'ouvre** : `background.js` ne fait que `createMenu` à `onInstalled`. Mesuré dans Chrome 159
  (extension chargée dans un profil neuf) : 0 onglet de l'extension ouvert.
- Chrome **n'épingle plus** une extension neuve installée depuis le Store : l'icône Ω reste cachée sous la pièce de puzzle.
  (Chargée à la main, comme dans nos bancs, elle est épinglée d'office : `isOnToolbar` vaut vrai — ce n'est pas le cas réel.)
- Le Déformateur de voix a eu le même trou (Store, 13/11-12/12 : 70 % des désinstallations en anglais, États-Unis). Sa page
  d'accueil 0.6.5 (`data_local/voix/extension_chrome/accueil.html`, hors git) est le modèle validé par Rem.

## La maquette
`accueil.html` — à ouvrir dans Chrome directement depuis le disque. La barre violette « MAQUETTE » (en bas à gauche) change la
langue et l'état épinglé ; le gros bouton fait glisser un panneau simulé. Ni l'une ni l'autre n'iront dans l'extension.
Captures : `accueil_fr.png`, `accueil_en.png`, `accueil_fr_ouvert_epingle.png`.

Même plan que le modèle, dans le thème du panneau dys (bande bleu nuit, Ω, trait ambre, bouton bleu, Atkinson Hyperlegible) :
une flèche vers la barre de Chrome, un gros bouton « Ouvrir le correcteur », la barre et le menu de la pièce de puzzle DESSINÉS
(le menu pend sous la pièce, l'épingle pulse), l'état « épinglé » en direct (épinglé : l'icône Ω apparaît dans la barre dessinée),
deux cases (où écrire ; vert ou orange) et une ligne de pied. Les deux exemples (« mange → mangent » en vert, « ce → se » en
orange) sont de vraies sorties du moteur : ceux du mode d'emploi, déjà gardés par `dictee/textes_probe.js` §9.
La version anglaise dit sous le titre que le correcteur ne corrige que le français et que son panneau est en français.

## Ce qui a été réglé en l'intégrant (0.6.62)
1. `background.js` ouvre `accueil.html` à `onInstalled` pour la raison « install » seulement.
2. Le panneau ouvert devant une page de l'extension disait « Cette page ne se recopie pas ici… Recharge-la » (mesuré) : le service
   worker répond maintenant « nous » (`runtime.getContexts`, onglets qui affichent une page de l'extension) et le panneau se tait.
   Vaut aussi pour le mode d'emploi.
3. `chrome.sidePanel.open` (Chrome 116+) : avant, ou s'il refuse, la page dit où cliquer. Le manifeste reste à 114.
4. Langue par `chrome.i18n.getUILanguage()` ; état épinglé par `chrome.action.getUserSettings()` relu chaque seconde.
5. Gardes dans `ordre_chargement_probe.js` (ce banc charge l'extension dans un profil neuf : c'est une installation) — ⓐ une page
   d'accueil et aucune autre, ⓐbis langue, flèche, menu, état épinglé de Chrome, ⓑ le bouton ouvre le panneau, ⓓ le panneau se tait
   devant elle, ⓒ rien à la mise à jour. ⓒ et ⓓ vus rouges en cassant exprès le code, puis verts.
