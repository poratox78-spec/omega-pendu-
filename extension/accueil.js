/* accueil.js — la page d'accueil (0.6.62, 16/12/2026), ouverte UNE fois à l'installation par background.js.
 * ① La langue : celle de Chrome (« fr… » → français, sinon anglais). Le correcteur ne corrige QUE le français : en anglais, la page
 *    le dit sous le titre (l'extension n'a pas de _locales : son panneau reste en français).
 * ② « Ouvrir le correcteur » : chrome.sidePanel.open n'accepte qu'un GESTE de l'utilisateur ; la fenêtre est donc lue d'avance et
 *    l'appel part tout de suite au clic. Il n'existe qu'à partir de Chrome 116 (le manifeste dit 114) : avant, ou s'il refuse, la
 *    page dit où cliquer (la pièce de puzzle, puis le correcteur).
 * ③ L'état « épinglé » EN DIRECT : chrome.action.getUserSettings().isOnToolbar, relu chaque seconde (et à chaque changement quand
 *    Chrome le signale : onUserSettingsChanged, Chrome 130). Épinglé : l'icône Ω apparaît dans la barre dessinée.
 * Aucune permission nouvelle : sidePanel est déjà demandée ; windows, action et i18n n'en demandent pas. */
(function () {
  'use strict';
  var T = {
    fr: { titre: 'Correcteur dys — bienvenue', fleche: "C'est ici, en haut", h1: 'Le correcteur dys est installé', seulfr: '',
          ouvrir: 'Ouvrir le correcteur', ok: '✓ Il est ouvert, à droite.',
          ko: 'Clique la pièce de puzzle, en haut à droite de Chrome, puis « OMEGA-Ω — Correcteur dys ».',
          carte: 'Les fois suivantes : épingle-le', m_tete: 'Extensions', m_autre: 'Une autre extension', m_pied: 'Gérer les extensions',
          e1: 'en haut à droite', e2: 'à côté du Correcteur dys', e3: 'ouvre le correcteur',
          non: '○ Pas encore épinglé', oui: "✓ Épinglé ! L'icône Ω est dans la barre.",
          c1: 'Écris sur un site', c1d: 'ton texte arrive dans le correcteur', c2: 'Vert ou orange', vert: 'corrigé', orange: 'à vérifier, un clic',
          pied: "La correction se fait sur ton ordinateur. Aucun compte. Cette page ne s'ouvre qu'une fois." },
    en: { titre: 'Correcteur dys — welcome', fleche: "It's up here", h1: 'Correcteur dys is installed',
          seulfr: 'It corrects French text, and its panel is in French.',
          ouvrir: 'Open the corrector', ok: "✓ It's open, on the right.",
          ko: 'Click the puzzle piece, top right of Chrome, then “OMEGA-Ω — Correcteur dys”.',
          carte: 'Next time: pin it', m_tete: 'Extensions', m_autre: 'Another extension', m_pied: 'Manage extensions',
          e1: 'top right', e2: 'next to Correcteur dys', e3: 'opens the corrector',
          non: '○ Not pinned yet', oui: '✓ Pinned! The Ω icon is in the bar.',
          c1: 'Type on a website', c1d: 'your text shows up in the corrector', c2: 'Green or orange', vert: 'fixed', orange: 'check it, one click',
          pied: 'Corrections happen on your computer. No account. This page opens only once.' }
  };
  var langue = 'fr';
  try { langue = /^fr/i.test(chrome.i18n.getUILanguage()) ? 'fr' : 'en'; } catch (e) { langue = /^fr/i.test(navigator.language || '') ? 'fr' : 'en'; }
  var t = T[langue];
  document.documentElement.lang = langue;
  document.title = t.titre;
  Array.prototype.forEach.call(document.querySelectorAll('[data-t]'), function (el) { el.textContent = t[el.getAttribute('data-t')]; });
  document.querySelector('.seulfr').hidden = !t.seulfr;

  // ② ouvrir le panneau, au geste
  var bouton = document.getElementById('ouvrir'), dit = document.getElementById('ouvert');
  var fenetre = null;
  try { chrome.windows.getCurrent(function (w) { void chrome.runtime.lastError; if (w) fenetre = w.id; }); } catch (e) { fenetre = null; }
  function ouvert() { dit.textContent = t.ok; }
  function refuse() { dit.textContent = t.ko; }
  bouton.addEventListener('click', function () {
    if (!chrome.sidePanel || typeof chrome.sidePanel.open !== 'function' || fenetre === null) { refuse(); return; }
    try { chrome.sidePanel.open({ windowId: fenetre }).then(ouvert, refuse); } catch (e) { refuse(); }
  });

  // ③ épinglé ou pas : ce que Chrome dit, en direct
  var pastille = document.getElementById('epingle'), dessin = document.querySelector('.chrome');
  function montrer(oui) {
    oui = !!oui;
    pastille.hidden = false;
    pastille.textContent = oui ? t.oui : t.non;
    pastille.classList.toggle('fait', oui);
    document.getElementById('dessin-omega').hidden = !oui;
    document.getElementById('dessin-pin').classList.toggle('fait', oui);
    dessin.classList.toggle('epingle', oui);
  }
  function relire() {
    try {
      chrome.action.getUserSettings().then(function (s) { montrer(s && s.isOnToolbar); }, function () { pastille.hidden = true; });
    } catch (e) { pastille.hidden = true; }   // Chrome sans getUserSettings : on ne montre pas un état qu'on ne connaît pas
  }
  relire();
  setInterval(relire, 1000);
  try { chrome.action.onUserSettingsChanged.addListener(function (r) { montrer(r && r.isOnToolbar); }); } catch (e) { /* avant Chrome 130 : la relecture suffit */ }
})();
