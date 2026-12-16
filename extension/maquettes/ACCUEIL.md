# Page d'accueil de l'extension — MAQUETTE, pas encore intégrée (16/12/2026)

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

## À régler en l'intégrant (après validation)
1. `background.js` : ouvrir `accueil.html` à `onInstalled` pour la raison « install » seulement, jamais à une mise à jour.
2. **Le panneau ouvert depuis la page d'accueil dit aujourd'hui « Cette page ne se recopie pas ici… Recharge-la »** (mesuré : quand
   l'onglet actif est une page de l'extension, il n'y a pas de script de contenu, et la recopie est cochée par défaut). Le message
   est faux sur cette page : le service worker devra répondre « inconnu » (`branche: null`) quand l'onglet actif est une de nos pages.
3. `chrome.sidePanel.open` demande Chrome 116, le manifeste dit 114 : garder le repli écrit (« Clique l'icône Ω… ») ou monter
   `minimum_chrome_version`.
4. La langue par `chrome.i18n.getUILanguage()` (« fr… » → français, sinon anglais) ; l'état épinglé par
   `chrome.action.getUserSettings()` (relu chaque seconde, plus `onUserSettingsChanged` quand Chrome l'a).
5. Les gardes dans `navigateur_ext_probe.js`, comme les ⓐ ⓑ ⓒ du Déformateur : une page à l'installation et aucune autre, le
   bouton ouvre le panneau, rien ne s'ouvre à une mise à jour.
6. Une version au-dessus de 0.6.61, puis la revue Google.
