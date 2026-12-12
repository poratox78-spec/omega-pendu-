// content.js — correcteur dys EN PLACE dans n'importe quel champ. Réutilise dys-core.js (le moteur mesuré).
// Détecte les fautes du périmètre — GRAMMAIRE (homophones, accord sujet-verbe, genre déterminant, j'est→j'ai)
// ET ORTHOGRAPHE (non-mots/accents/typos : fenetre→fenêtre, leson→leçon, élision « c est »→« c'est ») —
// affiche une barre flottante près du champ : on clique pour corriger DANS le champ. Explique chaque faute (remédiation dys).
// FP=0 (mêmes règles que l'app/Python). Hors-ligne, aucune donnée envoyée.
(function () {
  'use strict';
  var DC = self.DYSCORE || window.DYSCORE;
  if (!DC) return;                       // moteur absent → inerte

  // UNE SEULE ZONE DE CORRECTION : la bulle in-place est DÉSACTIVÉE par défaut (Rem 07/2026 — le panneau latéral est
  // plus lisible, porte plus d'info, et n'a pas les murs structurels de l'in-place : bulle qui couvre la saisie,
  // correction effacée au reclic par Slate/Draft). Ré-activable d'un clic depuis le panneau. Ce drapeau NE coupe QUE
  // la bulle + la correction auto dans le champ ; le MIROIR (envoyé avant ce test dans run) et le clic droit vivent.
  var CFG = { enabled: false };
  /* ⭐ null = « pas encore demandé au service worker depuis le dernier focus » : on n'affiche pas la
     barre avant sa réponse (le panneau est-il encore ouvert ?), sinon elle clignoterait le temps de
     son réveil. true/false = sa réponse ; l'absence de réponse vaut true (on ne bloque jamais). */
  var _panneauOk = null;
  var _dernierSw = 0;   // date de la dernière réponse du SW : moins de 25 s → il est vivant, le port couvre, on ne redemande pas
  function _swPeutDormir() { return (Date.now() - _dernierSw) > 25000; }   // le SW MV3 meurt 30 s après son dernier événement
  // DICTIONNAIRE UTILISATEUR : dys-core ne tient qu'un Set SYNCHRONE (parité/tests Node) ; c'est ici
  // qu'on le remplit depuis chrome.storage.local (ASYNC) et qu'on le repersiste. chrome.storage (et
  // pas localStorage) parce que le dictionnaire doit suivre l'utilisateur sur TOUS les sites.
  // ⭐ 01/10/2026 : ces accès passaient par `window.DysCore`, un nom qui n'existe nulle part (le moteur s'exporte en
  // `DYSCORE`, tenu ici sous `DC`) — le 📗 n'enregistrait rien et le dictionnaire n'était jamais chargé, sans aucune
  // erreur. Garde dans Chrome réel : extension/navigateur_ext_probe.js ⑩.
  function udLoad(){ try{ chrome.storage && chrome.storage.local.get(['vdc_userdict'], function(o){
      if(o && o.vdc_userdict && DC.udSet) DC.udSet(o.vdc_userdict); }); }catch(e){} }
  function udSave(w){ try{ if(DC.udAdd){ DC.udAdd(w);
      chrome.storage.local.set({ vdc_userdict: DC.udAll() }); } }catch(e){} }
  udLoad();
  try{ chrome.storage && chrome.storage.onChanged && chrome.storage.onChanged.addListener(function(ch){
    if(ch.vdc_userdict && DC.udSet) DC.udSet(ch.vdc_userdict.newValue||[]); }); }catch(e){}

  try { chrome.storage && chrome.storage.local.get(['enabled'], function (o) { if (o && typeof o.enabled === 'boolean') CFG.enabled = o.enabled; }); } catch (e) {}
  try { chrome.storage && chrome.storage.onChanged && chrome.storage.onChanged.addListener(function (ch) { if (ch.enabled) { CFG.enabled = ch.enabled.newValue; if (!CFG.enabled) hideBar(); else schedule(active); } }); } catch (e) {}
  // ⭐ 01/10/2026 — réglage « J'écris au féminin / au masculin » du panneau (chrome.storage.local) : la bulle accorde comme le panneau.
  try { chrome.storage && chrome.storage.local.get(['omGenre'], function (o) { try { if (DC.setAuteur) DC.setAuteur((o && o.omGenre) || null); } catch (e) {} }); } catch (e) {}
  try { chrome.storage && chrome.storage.onChanged && chrome.storage.onChanged.addListener(function (ch, area) {
    if (area !== 'local' || !ch.omGenre) return; try { if (DC.setAuteur) DC.setAuteur(ch.omGenre.newValue || null); } catch (e) {}
    if (CFG.enabled && active) schedule(active); }); } catch (e) {}

  /* charge les lexiques depuis les assets de l'extension (fetch + DecompressionStream, comme l'app).
     ⭐ 13/10/2026 — À LA DEMANDE (demande de Rem : le coût mémoire). Mesuré : le moteur complet pèse ~300 Mo par onglet (dictionnaire
     d'orthographe 191 Mo, table de conjugaison 81 Mo), et il se chargeait dans CHAQUE onglet, même seulement lu. Or par défaut c'est le
     PANNEAU (son propre moteur) qui corrige le texte recopié ; ici le moteur ne sert qu'à la bulle (désactivée par défaut) et au clic
     droit — dans un CHAMP. Il se charge donc au premier champ touché (focusin, clic droit), plus à l'ouverture de la page. La police de
     son des pages lues prend sa petite table à part (son_pages.js, ent-3p.txt.gz, tirée du moteur). */
  var _moteurDemande = false;
  function chargerMoteur() {
    if (_moteurDemande) return; _moteurDemande = true;
  try {
    var spellerUrl = chrome.runtime.getURL('assets/speller.tsv.gz');
    var nomUrl = chrome.runtime.getURL('assets/noun-post.txt.gz');
    DC.loadLex({
      vdc: chrome.runtime.getURL('assets/vdc-lex.json'),
      genderRelaxed: chrome.runtime.getURL('assets/gender-relaxed.tsv.gz'),
      speller: spellerUrl,
      nom: nomUrl,
      hmm: chrome.runtime.getURL('assets/pos-hmm.json.gz'),   // POS-tagger HMM : l'asset était LIVRÉ mais jamais chargé → ~7 règles rouges (accord/épithète via tagger) inertes dans le navigateur (audit 07/2026)
      osLm: chrome.runtime.getURL('assets/os-subj-lm.json.gz'),   // LM OS-sujet : orange « accord verbe à vérifier » sur le résiduel « de N »
      prenoms: chrome.runtime.getURL('assets/prenoms.tsv.gz'),   // PRÉNOMS : même trou que le HMM jadis — asset livré, jamais chargé (banc navigateur réel 2026-08-21)
      gacc: chrome.runtime.getURL('assets/gender-acc.json.gz')   // genre ACCENTUÉ complet (Morphalou, 2026-08-24) : additif, indépendant
    }).then(function () { if (active) schedule(active);
      try { self.__OMEGA_ENT3P = null; } catch (e) {}   // ⭐ 13/10/2026 : le moteur est là — la police de son lit sa table complète ; la petite table des « -ent » (6,8 Mo) se libère
      try { chrome.storage.local.set({ omdysStatus: { ready: !!(DC.isReady && DC.isReady()), words: (DC.lexSize ? DC.lexSize() : null) } }); } catch (e) {}   // état pour le popup
    }).catch(function (e) { try { chrome.storage.local.set({ omdysStatus: { ready: false, error: String(e && e.message || e) } }); } catch (e2) {} });
    if (DC.loadSpellerLex) DC.loadSpellerLex(spellerUrl).then(function () { if (active) schedule(active); });  // re-render quand l'orthographe (non-mots/accents) est prête
    if (DC.loadNounPost) DC.loadNounPost(nomUrl).then(function () { if (active) schedule(active); });  // re-render quand le posterior (genre + pluriel) est prêt
    if (DC.loadJuge) DC.loadJuge(chrome.runtime.getURL('assets/juge-mini.bin')).then(function (ok) { if (ok && active) schedule(active); });  // juge léger : orange là où les règles se taisent (3 Mo, local)
    if (DC.loadConfusables) DC.loadConfusables(chrome.runtime.getURL('assets/confusables.json')).then(function () { if (active) schedule(active); });  // couche VERTE vigilance (confusables)
  } catch (e) {}
  }

  // ===== cible éditable =====
  var INPUT_OK = { text: 1, search: 1, '': 1 };   // ⭐ 22/11/2026 (liste n° 604, audit) : plus les champs e-mail, adresse web, téléphone — une adresse n'est pas de la prose, des marques dessous n'aident personne
  function isEditable(el) {
    if (!el || el.disabled || el.readOnly) return false;
    var tag = (el.tagName || '').toLowerCase();
    if (tag === 'textarea') return true;
    if (tag === 'input') return !!INPUT_OK[(el.type || '').toLowerCase()];
    if (el.isContentEditable) return true;
    return false;
  }
  function isCE(el) { var tag = (el.tagName || '').toLowerCase(); return tag !== 'textarea' && tag !== 'input'; }
  // ===== contenteditable SANS destruction (audit 07/2026 : setText via textContent rasait gras/liens/paragraphes,
  //       y compris en AUTO sans action utilisateur). On collecte les NŒUDS TEXTE (avec \n aux frontières de bloc/BR)
  //       et on remplace CHIRURGICALEMENT dans le nœud concerné ; une correction à cheval sur deux nœuds (mot coupé
  //       par un <b>) est simplement ignorée — on ne touche jamais à la structure. =====
  var CE_BLOCK = { P: 1, DIV: 1, LI: 1, UL: 1, OL: 1, TABLE: 1, TR: 1, TD: 1, TH: 1, H1: 1, H2: 1, H3: 1, H4: 1, H5: 1, H6: 1, BLOCKQUOTE: 1, PRE: 1, SECTION: 1, ARTICLE: 1 };
  function ceCollect(el) {
    var text = '', map = [];
    (function walk(n) {
      for (var c = n.firstChild; c; c = c.nextSibling) {
        if (c.nodeType === 3) { map.push({ node: c, start: text.length, end: text.length + c.nodeValue.length }); text += c.nodeValue; }
        else if (c.nodeType === 1) {
          if (c.tagName === 'BR') { text += '\n'; continue; }
          if (c.getAttribute && c.getAttribute('data-omdys')) continue;
          walk(c);
          if (CE_BLOCK[c.tagName]) text += '\n';
        }
      }
    })(el);
    return { text: text, map: map };
  }
  /* ⭐ ÉDITEURS QUI TIENNENT LEUR PROPRE MODÈLE (liste FERMÉE, 09/09/2026). Slate (Twitch, Reddit),
     Draft (anciens Facebook/Twitter), ProseMirror/TipTap, Lexical (Facebook, Meta), Quill, CKEditor.
     Chez eux, muter `nodeValue` sous l'éditeur DÉSYNCHRONISE son modèle : le DOM dit « les chiens
     aboient », l'éditeur croit encore « les chien aboient », et il réécrit son modèle au refocus.
     Rem : « ça peut être cause de désinstallation si ça l'empêche de taper comme dans Twitch ».
     ⚠️ Liste fermée = un cadre non listé retombe sur le repli. C'est assumé : le repli APPLIQUE,
     et perdre une correction partout ailleurs coûterait plus cher que ce risque résiduel. */
  var CE_CADRE = '[data-slate-editor],[data-lexical-editor],[data-contents],.ProseMirror,.tiptap,.ql-editor,.ck-editor__editable,.public-DraftEditor-content';
  function ceCadre(el) {
    try { if (el.matches && el.matches(CE_CADRE)) return true; } catch (_) {}
    try { if (el.closest && el.closest(CE_CADRE)) return true; } catch (_) {}
    try { if (el.querySelector && el.querySelector(CE_CADRE)) return true; } catch (_) {}
    return false;
  }
  /* ⭐⭐ UNE SEULE ROUTE, PAS UN DRAPEAU (09/09/2026, mesuré au banc). Cette fonction prenait un
     paramètre `viaInput` que DEUX de ses quatre appelants oubliaient — dont `applyComplete`, dont
     le commentaire nommait pourtant Twitch et Discord, et `applyAutos`, qui écrit EN SILENCE.
     Un traitement qu'on ANNONCE et qui dépend d'un drapeau finit toujours par ne pas être branché
     sur le chemin qui tourne. La route sûre (sélection + insertText → pipeline de l'éditeur) est
     donc prise PAR DÉFAUT ; il n'y a plus de drapeau à oublier. */
  function ceReplace(el, s, e, sugg) {
    var col = ceCollect(el);
    for (var k = 0; k < col.map.length; k++) { var m = col.map[k];
      if (s >= m.start && e <= m.end) { var off = s - m.start;
        {                                                   // ÉDITEURS RICHES (Slate/Draft/ProseMirror = Twitch/Discord/Reddit) : appliquer via SÉLECTION + insertText → passe par le pipeline de l'éditeur → la correction PERSISTE. Une mutation directe du nœud est ANNULÉE par le framework au refocus (il re-rend depuis son modèle interne).
          try {
            var doc = el.ownerDocument || document, sel = doc.getSelection(), rg = doc.createRange();
            rg.setStart(m.node, off); rg.setEnd(m.node, off + (e - s));
            sel.removeAllRanges(); sel.addRange(rg);
            try { el.focus({ preventScroll: true }); } catch (_) { try { el.focus(); } catch (_2) {} }
            if (doc.execCommand && doc.execCommand('insertText', false, sugg)) return true;
          } catch (_) {}
        }
        /* La route sûre a échoué (execCommand refusé). Muter `nodeValue` reste la seule façon
           d'appliquer — mais chez un cadre à modèle propre (cf. CE_CADRE) elle le désynchronise.
           On préfère alors NE PAS corriger : l'utilisateur peut corriger à la main, il ne peut
           pas réparer son éditeur. Partout ailleurs, le repli s'applique. */
        if (ceCadre(el)) return false;
        try { var v = m.node.nodeValue; m.node.nodeValue = v.slice(0, off) + sugg + v.slice(off + (e - s)); return true; } catch (_) { return false; }
      } }
    return false;                                            // à cheval sur 2 nœuds → on n'applique PAS (structure préservée)
  }
  function getText(el) {
    if (!isCE(el)) return el.value;
    return ceCollect(el).text;
  }
  function setText(el, txt, caret) {                          // input/textarea UNIQUEMENT (le contenteditable passe par ceReplace)
    if (isCE(el)) return;
    el.value = txt;
    try { if (caret != null) el.setSelectionRange(caret, caret); } catch (e) {}
    el.dispatchEvent(new Event('input', { bubbles: true }));
  }

  // ===== complétion (aide-frappe) : mot SOUS LE CURSEUR — réutilise DC.complete (speller accentué). Identique app. =====
  var WCH = /[A-Za-zÀ-ÖØ-öø-ÿœŒ']/;
  function caretOf(el) {
    var tag = (el.tagName || '').toLowerCase();
    if (tag === 'textarea' || tag === 'input') { try { return el.selectionStart; } catch (e) { return null; } }
    // contenteditable : mappe le curseur DOM → offset dans ceCollect.text (MÊMES coords que getText/ceReplace → complétion affichée ET applicable partout, Twitch/Discord inclus)
    var sel; try { sel = (el.ownerDocument || document).getSelection(); } catch (e) { return null; }
    if (!sel || !sel.rangeCount) return null;
    var r = sel.getRangeAt(0); if (!r.collapsed) return null;                                   // sélection en cours (non vide) → pas de complétion
    var node = r.endContainer, off = r.endOffset;
    if (node !== el && !el.contains(node)) return null;                                          // curseur hors de ce champ
    var col = ceCollect(el);
    if (node.nodeType === 3) { for (var k = 0; k < col.map.length; k++) if (col.map[k].node === node) return col.map[k].start + off; return null; }   // nœud texte (cas frappe) : offset direct
    var child = node.childNodes[off];                                                           // nœud élément : curseur AVANT childNodes[off]
    if (child) for (var j = 0; j < col.map.length; j++) { var mn = col.map[j].node; if (mn === child || (child.contains && child.contains(mn))) return col.map[j].start; }
    return col.text.length;                                                                     // sinon : fin du texte
  }
  function wordAt(v, pos) { var s = pos, e = pos; while (s > 0 && WCH.test(v[s - 1])) s--; while (e < v.length && WCH.test(v[e])) e++; return { word: v.slice(s, e), start: s, end: e }; }
  // mot(s) juste AVANT le préfixe en cours — contexte du classement (catégorie/accord). Miroir app.
  function prevWordAt(txt, start, back) {
    var s = String(txt || '').slice(0, start);
    var m = s.match(/([A-Za-zÀ-ÖØ-öø-ÿœŒ'’ʼ]+)([^A-Za-zÀ-ÖØ-öø-ÿœŒ'’ʼ]*)$/);
    if (!m) return '';
    if (!back || back < 2) return m[1];
    var s2 = s.slice(0, s.length - m[1].length - m[2].length);
    if (/[.,;:!?…«»()\[\]]\s*$/.test(s2)) return '';          // ponctuation = tête de proposition
    var m2 = s2.match(/([A-Za-zÀ-ÖØ-öø-ÿœŒ'’ʼ]+)[^A-Za-zÀ-ÖØ-öø-ÿœŒ'’ʼ]*$/);
    return m2 ? m2[1] : '';
  }
  function computeComps(el) {
    if (!DC.complete) return []; var pos = caretOf(el); if (pos == null) return [];
    var v = getText(el), w = wordAt(v, pos);
    if (!w.word || pos !== w.end || w.word.length < 2) return [];   // seulement en FIN de mot (préfixe en cours de frappe)
    return DC.complete(w.word, prevWordAt(v, w.start), prevWordAt(v, w.start, 2));
  }
  function applyComplete(el, repl) {
    if (!repl) return;
    var tag = (el.tagName || '').toLowerCase();
    var v = getText(el), pos = caretOf(el); if (pos == null) pos = v.length; var w = wordAt(v, pos); if (!w.word) return;
    if (/^[A-ZÀ-Ö]/.test(w.word)) repl = repl.charAt(0).toUpperCase() + repl.slice(1);   // garde la majuscule initiale
    if (tag === 'textarea' || tag === 'input') { setText(el, v.slice(0, w.start) + repl + v.slice(w.end), w.start + repl.length); }   // setText dispatch 'input' → re-run
    else if (ceReplace(el, w.start, w.end, repl)) { el.dispatchEvent(new Event('input', { bubbles: true })); }   // contenteditable (Twitch/Discord…) : ceReplace = mêmes offsets getText/ceCollect que les corrections → aide-frappe applicable partout
  }

  // ===== application des corrections (réutilise le découpage tokens du moteur) =====
  var TOKRE = /[A-Za-zÀ-ÿœŒ'’ʼ]+/g;   // ’ typographique incluse : les spans (positions) restent alignés avec les tokens normalisés du moteur
  function spans(text) { var m, s = []; TOKRE.lastIndex = 0; while ((m = TOKRE.exec(text))) s.push([m.index, m.index + m[0].length]); return s; }
  function applyOne(el, flag) {
    var t = getText(el), s0, e1;
    if (flag && flag.typo) { s0 = flag.cs; e1 = flag.ce; }   // TYPOGRAPHIE : correction ancrée CARACTÈRE (guillemets/points de suspension) — pas de token, on remplace directement [cs,ce]
    else { var sp = spans(t), s = sp[flag.i]; if (!s) return; var e = sp[flag.i + (flag.span ? flag.span - 1 : 0)] || s; s0 = s[0]; e1 = e[1]; }   // élision : la suggestion fusionne 2 tokens (« c est »→« c'est »)
    if (isCE(el)) {
      if (ceReplace(el, s0, e1, flag.sugg)) el.dispatchEvent(new Event('input', { bubbles: true }));
    } else {
      var nt = t.slice(0, s0) + flag.sugg + t.slice(e1);
      setText(el, nt, s0 + flag.sugg.length);
    }
    schedule(el);
  }
  var _undoSnap = null;   // filet de sécurité « tout corriger » : {el, ce, nodes:[[textNode,val]] (CE) | val (textarea), after}
  function applyAll(el, flags) {
    var t = getText(el), sp = spans(t);
    var beforeVal = isCE(el) ? null : el.value;                                   // SNAPSHOT avant d'appliquer (pour l'undo)
    var beforeNodes = isCE(el) ? ceCollect(el).map.map(function (m) { return [m.node, m.node.nodeValue]; }) : null;   // CE : valeurs des nœuds texte (ceReplace ne change JAMAIS la structure → restaurable chirurgicalement, sûr en Slate)
    /* ⭐⭐ DEUX ANCRAGES, PAS UN. `applyOne` gère depuis longtemps les corrections ancrées CARACTÈRE
       (`flag.typo` → [cs,ce] : espacement autour de la ponctuation, virgule doublée, espace double) —
       mais `applyAll` ne connaissait QUE l'indice de mot. Pour un flag typo, `f.i` vaut `undefined`,
       donc `sp[f.i]` est `undefined` et la boucle faisait `return` EN SILENCE : la barre annonçait
       « N corrections · tout corriger », et le clic n'en appliquait aucune de celles-là.
       Signalé par Rem sur une vraie page, et il avait raison. On calcule donc [début,fin] pour CHAQUE
       flag selon son ancrage, puis on applique de DROITE À GAUCHE sur les positions caractère — un
       seul ordre pour les deux familles, sinon les décalages se chevauchent. */
    var rng = [];
    flags.forEach(function (f) {
      if (f && f.typo) { if (f.cs != null && f.ce != null) rng.push([f.cs, f.ce, f.sugg]); return; }
      var s = sp[f.i]; if (!s) return;
      var e = sp[f.i + (f.span ? f.span - 1 : 0)] || s;
      rng.push([s[0], e[1], f.sugg]);
    });
    rng.sort(function (a, b) { return b[0] - a[0]; });   // droite→gauche : les positions restent valides
    if (isCE(el)) {
      var did = false;
      rng.forEach(function (r) { if (ceReplace(el, r[0], r[1], r[2])) did = true; });
      if (did) el.dispatchEvent(new Event('input', { bubbles: true }));
    } else {
      rng.forEach(function (r) { t = t.slice(0, r[0]) + r[2] + t.slice(r[1]); });
      setText(el, t);
    }
    _undoSnap = { el: el, ce: isCE(el), nodes: beforeNodes, val: beforeVal, after: getText(el) };   // « annuler » proposé tant que le champ tient EXACTEMENT le résultat de tout-corriger
    schedule(el);
  }
  function undoAll() {                                                            // revient AVANT « tout corriger » (rend le texte sur du dense mal corrigé : « von ont l'école »→retour)
    if (!_undoSnap) return; var s = _undoSnap; _undoSnap = null;
    try {
      if (s.ce) { s.nodes.forEach(function (p) { try { p[0].nodeValue = p[1]; } catch (e) {} }); }
      else { s.el.value = s.val; }
      s.el.dispatchEvent(new Event('input', { bubbles: true })); try { s.el.focus(); } catch (e) {}
    } catch (e) {}
    schedule(s.el);
  }

  // ===== ⭐ 09/10/2026 — « Aa OMEGA Dys » : la PAGE CONSULTÉE passe dans notre police (case du panneau, clé omDysFont) =====
  // OFF par défaut ; aucune autorisation nouvelle (le script tourne déjà partout, assets/* est déjà accessible aux pages). Le texte
  // de la page n'est JAMAIS touché : une classe sur <html> et une feuille de style. Les polices d'ICÔNES sont épargnées (i, svg,
  // classes icon / fa- / material / glyph, aria-hidden) — sinon les pictos d'un site deviennent des lettres ; le code garde sa
  // police à chasse fixe. La bulle, qui vit dans la page, suit.
  // La police est lue par CE script (même voie que les assets du moteur) puis ajoutée au document (FontFace) : une feuille de
  // style posée dans la page ne peut pas tirer le fichier de l'extension elle-même (vu dans Chrome : police jamais chargée).
  (function () {
    var sty = null, charge = false;
    function charger() {
      if (charge) return; charge = true;
      try {
        fetch(chrome.runtime.getURL('assets/OmegaDys-Regular.ttf')).then(function (r) { return r.arrayBuffer(); })
          .then(function (b) { return new FontFace('OMEGA Dys Page', b, { weight: '1 1000' }).load(); })
          .then(function (ff) { document.fonts.add(ff); }).catch(function () {});
      } catch (e) {}
    }
    function css() {
      var X = ':not(i):not(svg):not(svg *):not(code):not(pre):not(kbd):not(samp):not([class*="icon"]):not([class*="Icon"])'
            + ':not([class*="fa-"]):not([class^="fa"]):not([class*="material"]):not([class*="glyph"]):not([aria-hidden="true"])';
      return 'html.omdys-font body,html.omdys-font body *' + X + '{font-family:"OMEGA Dys Page",Verdana,Tahoma,sans-serif !important}'
           + 'html.omdys-font body{letter-spacing:.05em !important;word-spacing:.14em !important}';
    }
    function applique(v) {
      try {
        if (v) charger();
        if (v && !sty) { sty = document.createElement('style'); sty.id = 'omdys-page-font'; sty.textContent = css(); (document.head || document.documentElement).appendChild(sty); }
        document.documentElement.classList.toggle('omdys-font', !!v);
      } catch (e) {}
    }
    /* ⭐ 11/10/2026 — case cochée ET panneau ouvert (omPanneau, cf. background.js) : fermer le panneau rend sa police à la page,
       le rouvrir la remet (rapport de Rem : l'extension fermée, nos polices restaient). Si le service worker a dormi pendant la
       fermeture, la clé peut être restée vraie : la page le lui demande (« omdys-panneau? »), il vérifie et l'éteint. Extension
       désactivée ou rechargée : ce script est orphelin (chrome.runtime.id disparaît) — au retour sur l'onglet, il retire sa police. */
    var pref = false, panneau = false;
    function maj() { applique(pref && panneau); }
    try { chrome.storage.local.get(['omDysFont', 'omPanneau'], function (o) {
      pref = !!(o && o.omDysFont); panneau = !!(o && o.omPanneau); maj();
      if (o && o.omPanneau) { try { chrome.runtime.sendMessage({ type: 'omdys-panneau?' }, function () { void chrome.runtime.lastError; }); } catch (e) {} }
    }); } catch (e) {}
    try { chrome.storage.onChanged.addListener(function (ch, area) {
      if (area !== 'local') return;
      if (ch.omDysFont) pref = !!ch.omDysFont.newValue;
      if (ch.omPanneau) panneau = !!ch.omPanneau.newValue;
      if (ch.omDysFont || ch.omPanneau) maj();
    }); } catch (e) {}
    function orphelin() { try { return !chrome.runtime || !chrome.runtime.id; } catch (e) { return true; } }
    ['visibilitychange', 'focus', 'pageshow'].forEach(function (ev) {
      (ev === 'visibilitychange' ? document : window).addEventListener(ev, function () { if (orphelin()) applique(false); }, true);
    });
  })();

  // ===== barre flottante =====
  var bar = null, active = null, dismissed = new WeakSet();
  // ===== réglages d'accessibilité (popup → chrome.storage.local) : taille de texte + mode sombre de la barre =====
  var _omSize = 'p', _omDark = false;
  function applyBarPrefs() { if (!bar) return; bar.classList.toggle('omdys-sz-m', _omSize === 'm'); bar.classList.toggle('omdys-sz-g', _omSize === 'g'); bar.classList.toggle('omdys-dark', !!_omDark); }
  try {
    chrome.storage.local.get(['omSize', 'omDark'], function (o) { if (o) { _omSize = o.omSize || 'p'; _omDark = !!o.omDark; } applyBarPrefs(); });
    chrome.storage.onChanged.addListener(function (ch, area) { if (area !== 'local') return; if (ch.omSize) _omSize = ch.omSize.newValue || 'p'; if (ch.omDark) _omDark = !!ch.omDark.newValue; applyBarPrefs(); });   // live : changer dans le popup se reflète sans recharger
  } catch (e) {}
  function hideBar() { if (bar) bar.style.display = 'none'; }
  function ensureBar() {
    if (bar) return bar;
    bar = document.createElement('div');
    bar.className = 'omdys-bar';
    bar.setAttribute('data-omdys', '1');
    applyBarPrefs();
    bar.addEventListener('mousedown', function (e) { e.preventDefault(); });   // garde le focus dans le champ
    document.documentElement.appendChild(bar);
    return bar;
  }
  function place(el) {
    var r = el.getBoundingClientRect(), b = ensureBar();
    var maxw = Math.min(420, window.innerWidth - 16);
    b.style.maxWidth = maxw + 'px';
    var bh = b.offsetHeight || 80, bw = b.offsetWidth || maxw;   // HAUTEUR RÉELLE (barre déjà remplie) → ne plus deviner 200px
    var left = r.left;
    if (left + bw > window.innerWidth - 8) left = Math.max(8, window.innerWidth - bw - 8);
    var below = r.bottom + 6, above = r.top - bh - 6, top;       // sous le champ si ça tient, sinon au-dessus (bas de barre 6px AU-DESSUS du champ → JAMAIS de chevauchement)
    if (below + bh <= window.innerHeight - 8) top = below;
    else if (above >= 8) top = above;
    else top = (window.innerHeight - r.bottom >= r.top) ? below : Math.max(8, above);   // ni l'un ni l'autre : côté le plus grand, clampé
    b.style.top = (top + window.scrollY) + 'px';
    b.style.left = (left + window.scrollX) + 'px';
  }
  function esc(s) { return String(s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }

  function render(el, dg, comps, vig, ro) {
    var b = ensureBar();
    var h = '<div class="omdys-head"><b>🩹 Correcteur dys</b>';
    if (dg.flags.length) h += '<span class="omdys-n">' + dg.flags.length + '</span><button class="omdys-all">tout corriger</button>';
    if (_undoSnap && _undoSnap.el === el && getText(el) === _undoSnap.after) h += '<button class="omdys-undo" title="revenir avant « tout corriger »">↩ annuler</button>';   // FILET : « tout corriger » réversible tant que le champ n'a pas été ré-édité
    else if (_undoSnap && _undoSnap.el === el) _undoSnap = null;                  // champ ré-édité → snapshot périmé
    h += '<button class="omdys-x" title="masquer">×</button></div>';
    if (dg.flags.length) {
      h += '<div class="omdys-list">';
      dg.flags.forEach(function (f, k) {
        var vigT = f.tier === 'vigilance';                        // orange pointillé = À VÉRIFIER (hors FP=0 : clic individuel possible, JAMAIS dans « tout corriger »)
        var orth = /orthographe|[ée]lision/.test(f.name || '');   // bleu = orthographe (non-mot/accent) ; rouge = grammaire
        var devine = vigT && f.name === 'mot inconnu' && f.sugg && f.sugg !== f.word;   // suggestion DEVINÉE (voie '' S6/S4, 04/09/2026) : libellé INTERROGATIF — mitigation nom propre (« municipio » → peut-être « municipaux » ?), idiome du titre app (« peut-être « X » ? »)
        var choix = (vigT && f.alts && f.alts.length) ? [f.sugg].concat(f.alts) : null;   // liste n° 683 : plusieurs propositions pour une marque orange, en liste, chacune avec son bouton d'écoute ; la première reste celle d'avant
        h += '<div class="omdys-item' + (vigT ? ' omdys-tvig' : (orth ? ' omdys-orth' : '')) + '" data-k="' + k + '">« ' + esc(f.word) + ' » → ' + (choix ? 'peut-être :<div class="omdys-alts">' + choix.map(function (w, q) { return '<div class="omdys-altl"><span class="omdys-altn">' + (q + 1) + '</span><button class="omdys-altb" data-k="' + k + '" data-a="' + q + '" type="button" title="mettre ce mot">' + (q ? '' : '<b>') + '« ' + esc(w) + ' »' + (q ? '' : '</b>') + '</button><button class="omdys-altt" data-k="' + k + '" data-a="' + q + '" type="button" title="écouter ce mot" aria-label="écouter ' + esc(w) + '">🔊</button></div>'; }).join('') + '</div>' : (devine ? 'peut-être <b>« ' + esc(f.sugg) + ' »</b> ?' : '<b>« ' + esc(f.sugg) + ' »</b>'))
          + ' <span class="omdys-fam">[' + esc(f.name) + (f.tier === 'auto' ? ' · sûr' : (vigT ? ' · à vérifier' : '')) + ']</span>'
          + (f.hint ? '<button class="omdys-why" data-k="' + k + '" type="button" title="pourquoi ?">💡</button>' : '')
          + ((DC.udMot && DC.udMot(f)) ? '<button class="omdys-ud" data-k="' + k + '" type="button" title="Ce mot est correct (prénom, lieu, jargon) : ne plus le signaler">📗</button>' : '')   // ⭐ 01/10/2026 : le 📗 là où le dictionnaire fait taire le signalement (dys-core udMot) — les « mot inconnu » l'ont enfin, les élisions ne l'ont plus
          + (f.hint ? '<div class="omdys-astuce" data-k="' + k + '" hidden>' + esc(f.hint) + ' <button class="omdys-tts" data-k="' + k + '" type="button" title="écouter l\'explication">🔊</button></div>' : '')
          + '</div>';
      });
      h += '</div>';
    }
    if (comps && comps.length) {   // aide-frappe : complétions du mot en cours (clic pour insérer)
      h += '<div class="omdys-comp"><span class="omdys-clab">➡️ compléter</span>'
        + comps.map(function (a) { return '<button class="omdys-cbtn" data-w="' + esc(a) + '">' + esc(a) + '</button>'; }).join('') + '</div>';
    }
    if (vig && vig.length) {   // couche VERTE : confusables — VIGILANCE (n'affirme pas une faute → pas de clic d'application)
      h += '<div class="omdys-vig"><div class="omdys-vlab">🟢 à vérifier — mots confusables</div>';
      vig.forEach(function (v) { h += '<div class="omdys-vitem">« ' + esc(v.word) + ' » — ' + esc(v.info) + '</div>'; });
      h += '</div>';
    }
    if (ro && ro.length) {   // couche VERTE : run-on — ponctuation manquante entre 2 propositions (le sens en dépend)
      h += '<div class="omdys-vig"><div class="omdys-vlab">🟢 à vérifier — ponctuation</div>';
      ro.forEach(function (r) { h += '<div class="omdys-vitem">entre « ' + esc(r.a) + ' » et « ' + esc(r.b) + ' » — ponctuation manquante ? (virgule ou point selon le sens)</div>'; });
      h += '</div>';
    }
    if (dg.remed && dg.remed.length) h += '<div class="omdys-remed"><b>🛠️ Remédiation</b><br>' + dg.remed.map(esc).join('<br>') + '</div>';   // ⛔ plus de « Stade » (14/09/2026, cf. dys-core.js)
    b.innerHTML = h;
    b.style.display = 'block';
    place(el);
    b.querySelector('.omdys-x').onclick = function () { dismissed.add(el); hideBar(); };
    var allb = b.querySelector('.omdys-all'); if (allb) allb.onclick = function () { applyAll(el, dg.flags.filter(function (f) { return f.tier !== 'vigilance'; })); };
    var undb = b.querySelector('.omdys-undo'); if (undb) undb.onclick = function () { undoAll(); };   // filet de sécurité tout-corriger   // « tout corriger » = UNIQUEMENT le FP=0 (auto+flag) ; la vigilance reste au clic individuel explicite (audit 07/2026)
    var items = b.querySelectorAll('.omdys-item');
    for (var z = 0; z < items.length; z++) (function (node) {
      node.onclick = function (ev) { if (ev.target.closest('.omdys-why') || ev.target.closest('.omdys-astuce') || ev.target.closest('.omdys-ud') || ev.target.closest('.omdys-alts')) return; applyOne(el, dg.flags[+node.getAttribute('data-k')]); };   // clic sur 💡/astuce n'APPLIQUE pas (non invasif)
    })(items[z]);
    var altb = b.querySelectorAll('.omdys-altb, .omdys-altt');
    for (var aq = 0; aq < altb.length; aq++) (function (btn) {   // liste n° 683 : un clic sur un mot de la liste met CE mot ; 🔊 le lit seul, sans rien appliquer
      btn.onclick = function (ev) { ev.stopPropagation(); var fl = dg.flags[+btn.getAttribute('data-k')]; if (!fl) return; var q = +btn.getAttribute('data-a'), w = q ? (fl.alts || [])[q - 1] : fl.sugg; if (!w) return;
        if (btn.className === 'omdys-altt') { try { speechSynthesis.cancel(); var u = new SpeechSynthesisUtterance(String(w)); u.lang = 'fr-FR'; u.rate = 0.9; speechSynthesis.speak(u); } catch (e) {} return; }
        var f2 = {}; for (var kk in fl) f2[kk] = fl[kk]; f2.sugg = w; applyOne(el, f2); };
    })(altb[aq]);
    var uds = b.querySelectorAll('.omdys-ud');
    for (var uq = 0; uq < uds.length; uq++) (function (btn) {   // 📗 = « c'est un mot » : ajoute au dictionnaire utilisateur, ne corrige PAS
      btn.onclick = function (ev) { ev.stopPropagation(); var fl = dg.flags[+btn.getAttribute('data-k')], m = (fl && DC.udMot) ? DC.udMot(fl) : null;
        if (m) udSave(m); btn.remove(); run(el); };   // m = le mot que le moteur consulte : le RADICAL d'un mot élidé (« l'aquathlon » → aquathlon)
    })(uds[uq]);
    var whys = b.querySelectorAll('.omdys-why');
    for (var wq = 0; wq < whys.length; wq++) (function (btn) {   // 💡 = révèle l'astuce contextuelle AU CLIC (masquée par défaut)
      btn.onclick = function (ev) { ev.stopPropagation(); var as = b.querySelector('.omdys-astuce[data-k="' + btn.getAttribute('data-k') + '"]'); if (as) as.hidden = !as.hidden; };
    })(whys[wq]);
    var tts = b.querySelectorAll('.omdys-tts');
    for (var tq = 0; tq < tts.length; tq++) (function (btn) {   // 🔊 = lit l'explication à voix haute (dys : entendre > lire) — speechSynthesis natif : voix de l'ordinateur, ou voix Google en ligne s'il n'a pas de voix française (mesuré 15/09/2026)
      btn.onclick = function (ev) { ev.stopPropagation(); var f = dg.flags[+btn.getAttribute('data-k')]; if (!f) return;
        try { speechSynthesis.cancel(); var u = new SpeechSynthesisUtterance(('« ' + f.word + ' » devient « ' + f.sugg + ' ». ' + (f.hint || '')).replace(/\s+/g, ' ').trim()); u.lang = 'fr-FR'; u.rate = 0.95; speechSynthesis.speak(u); } catch (e) {} };
    })(tts[tq]);
    var cbs = b.querySelectorAll('.omdys-cbtn');
    for (var c = 0; c < cbs.length; c++) (function (node) {
      node.onclick = function () { applyComplete(el, node.getAttribute('data-w')); };
    })(cbs[c]);
  }

  // AUTO (orthographe sûre, FP=0) : appliquée EN SILENCE — jamais le mot sous le curseur (en cours de frappe). Miroir applyAutos de l'app.
  function applyAutos(el, autos) {
    var t = getText(el), sp = spans(t), cur = null;
    try { cur = el.selectionStart; } catch (e) {}
    if (cur == null) cur = t.length;
    var ap = autos.filter(function (f) { var s = sp[f.i]; return s && !(cur >= s[0] && cur <= s[1]); });
    if (!ap.length) return false;
    if (isCE(el)) {                                           // contenteditable : remplacement par nœud (droite→gauche), JAMAIS textContent global
      var did = false;
      ap.slice().sort(function (a, b) { return sp[b.i][0] - sp[a.i][0]; })
        .forEach(function (f) { var s = sp[f.i]; if (ceReplace(el, s[0], s[1], f.sugg)) did = true; });
      if (did) el.dispatchEvent(new Event('input', { bubbles: true }));
      return did;
    }
    ap.sort(function (a, b) { return sp[a.i][0] - sp[b.i][0]; });
    var res = '', last = 0, delta = 0;
    ap.forEach(function (f) { var s = sp[f.i]; res += t.slice(last, s[0]) + f.sugg; last = s[1]; if (s[1] <= cur) delta += f.sugg.length - (s[1] - s[0]); });
    res += t.slice(last);
    setText(el, res, cur + delta);   // dispatch 'input' → re-run : ne resteront que les FLAG (+ autos sous le curseur)
    return true;
  }
  function run(el) {
    try { if (el && isEditable(el) && chrome.runtime && chrome.runtime.id) chrome.runtime.sendMessage({ type: 'omdys-mirror', text: getText(el) }, function (rep) {
      void chrome.runtime.lastError;
      /* ⭐ réponse du service worker (cf. background.js) : le panneau est-il encore ouvert ? Ce message le
         RÉVEILLE s'il dormait — c'est ce qui manquait : un SW endormi ne voit pas le panneau se fermer. */
      var attendait = (_panneauOk === null);
      var p = (rep && typeof rep.panneau === 'boolean') ? rep.panneau : true;   // pas de réponse / Chrome sans getContexts → on ne bloque pas
      _panneauOk = p; _dernierSw = Date.now();
      if (!p) { if (CFG.enabled) { CFG.enabled = false; hideBar(); } }
      else if (attendait && el === active) run(el);                          // la réponse est arrivée : on affiche maintenant
    }); } catch (e) {}   // MIROIR → panneau latéral (sens unique champ→panneau ; indépendant de la barre in-place)
    if (!CFG.enabled || !DC.isReady() || !el || el !== active || dismissed.has(el)) return;
    if (_panneauOk === null) return;   // ⭐ on attend la réponse du service worker avant d'afficher quoi que ce soit
    var text = getText(el);
    if (!text || !text.trim()) { hideBar(); return; }
    var dg = DC.diagnoseAll ? DC.diagnoseAll(text) : DC.diagnose(text);   // grammaire + orthographe (non-mots/accents)
    var autos = dg.flags.filter(function (f) { return f.tier === 'auto'; });
    if (autos.length && applyAutos(el, autos)) return;                    // AUTO sûr → corrigé tout seul
    if (DC.jugeAnalyse) DC.jugeAnalyse(text, dg.flags, function () { if (el === active) run(el); });   // juge léger : calcul en tâche de fond, re-rendu quand des résultats arrivent
    var comps = computeComps(el);                                         // aide-frappe : complétions du mot en cours
    var vig = DC.vigText ? DC.vigText(text) : [];                         // couche VERTE : confusables (vigilance, n'affirme pas)
    var ro = DC.runonText ? DC.runonText(text) : [];                      // couche VERTE : run-on (ponctuation manquante entre 2 propositions)
    if (!dg.flags.length && !comps.length && !vig.length && !ro.length) { hideBar(); return; }
    render(el, dg, comps, vig, ro);
  }

  // ===== orchestration =====
  var timer = null;
  function schedule(el) { clearTimeout(timer); timer = setTimeout(function () { run(el); }, 400); }

  // Champ actif observé : les ÉDITEURS RICHES (Slate.js = chat Twitch/Discord, Draft.js = ancien Twitter,
  // ProseMirror = Reddit…) appliquent la frappe via leur modèle interne et ne laissent PAS toujours remonter
  // un événement 'input' jusqu'à document → nos écoutes focusin/input ratent la frappe et la barre n'apparaît
  // jamais (bug « rien sur Twitch » alors que le moteur est prêt). On ajoute deux filets, débouncés comme le
  // reste (400 ms), qui ne changent QUE le moment du scan — jamais son résultat (moteur/FP=0/parité intacts) :
  //   1) MutationObserver sur le contenteditable focalisé : capte la mutation DOM que Slate produit à chaque
  //      frappe/collage, même sans 'input' qui bulle.  2) keyup : filet clavier (keyup remonte, lui).
  var mo = null, poll = null, pollEl = null, pollSeen = null, pollUntil = 0;
  // SONDE 500 ms du champ actif (Rem, 2026-08-21 : le panneau gardait le message précédent). Un site qui VIDE le
  // champ sans frappe (bouton « Envoyer » à la souris, éditeur riche qui recrée son nœud) n'émet ni 'input' ni
  // mutation visible pour une <textarea> → le miroir n'était jamais renvoyé. On relit le texte ; s'il a changé
  // (vide compris) on re-planifie le scan, qui renvoie le miroir. Grâce de 5 s après la perte de focus : le clic
  // « Envoyer » blur le champ AVANT que le site ne le vide.
  function miroir(el) { try { if (el && isEditable(el) && chrome.runtime && chrome.runtime.id) chrome.runtime.sendMessage({ type: 'omdys-mirror', text: getText(el) }, function () { void chrome.runtime.lastError; }); } catch (e) {} }
  function startPoll(el) {
    pollEl = el; pollSeen = getText(el); pollUntil = 0;
    if (poll) return;
    poll = setInterval(function () {
      if (!pollEl) { clearInterval(poll); poll = null; return; }
      if (pollUntil && Date.now() > pollUntil) { pollEl = null; clearInterval(poll); poll = null; return; }
      var now = ''; try { now = getText(pollEl); } catch (e) { now = ''; }
      if (now === pollSeen) return;
      pollSeen = now;
      if (pollEl === active && !pollUntil) schedule(active); else miroir(pollEl);
    }, 500);
  }
  function observeActive(el) {
    startPoll(el);
    if (mo) { mo.disconnect(); mo = null; }
    if (el && isCE(el) && typeof MutationObserver !== 'undefined') {   // uniquement contenteditable (les <input>/<textarea> passent déjà par 'input')
      mo = new MutationObserver(function () { if (active) schedule(active); });
      mo.observe(el, { childList: true, characterData: true, subtree: true });
    }
  }
  function stopObserve() { if (mo) { mo.disconnect(); mo = null; } if (pollEl && !pollUntil) pollUntil = Date.now() + 5000; }   // grâce 5 s (cf. sonde)

  /* ⭐ SHADOW DOM (09/09/2026, mesuré : le champ y était INVISIBLE). Un événement qui franchit une
     frontière shadow voit sa cible RECIBLÉE sur l'hôte — `e.target` rend alors le <div> hôte, jamais
     le champ. `composedPath()[0]` rend le vrai élément. Sans ça, tout éditeur en composant web
     (de plus en plus fréquent) était hors de portée du correcteur. */
  function vraieCible(e) {
    try { var p = e.composedPath && e.composedPath(); if (p && p.length) return p[0]; } catch (_) {}
    return e.target;
  }
  document.addEventListener('focusin', function (e) {
    var el = vraieCible(e);
    if (isEditable(el)) { chargerMoteur(); if (_swPeutDormir()) _panneauOk = null; active = el; dismissed.delete(el); observeActive(el); schedule(el); }   // ⭐ nouveau focus → on redemande au SW ; 1er champ → le moteur se charge (13/10/2026)
  }, true);
  try { window.addEventListener('focus', function () { if (_swPeutDormir()) _panneauOk = null; }); } catch (e) {}   // ⭐ la fenêtre reprend la main (le panneau vient d'être fermé) → idem
  document.addEventListener('input', function (e) {
    var _c = vraieCible(e); if (_c === active && isEditable(_c)) { dismissed.delete(active); schedule(active); }
  }, true);
  document.addEventListener('keyup', function (e) {   // filet éditeurs riches : 'input' peut ne pas remonter (Slate/Draft/ProseMirror), keyup si
    var _k = vraieCible(e);
    if (active && isEditable(active) && (_k === active || active.contains(_k))) schedule(active);
  }, true);
  document.addEventListener('focusout', function (e) {
    if (e.target === active) { setTimeout(function () {
      var a = document.activeElement;
      if (!bar || !bar.contains(a)) { hideBar(); stopObserve(); }   // garde la barre si on clique dedans ; sinon on stoppe l'observateur
    }, 150); }
  }, true);
  window.addEventListener('scroll', function () { if (active && bar && bar.style.display !== 'none') place(active); }, true);

  // ===== CLIC DROIT : corriger le mot sous le curseur via le menu contextuel (service worker) =====
  function rcOffset(el, e) {                                                    // offset du clic dans le texte du champ
    var tag = (el.tagName || '').toLowerCase();
    if (tag === 'textarea' || tag === 'input') { try { return el.selectionStart; } catch (_) { return null; } }   // Chrome place le curseur au clic droit
    var node, off;
    try { var r = document.caretRangeFromPoint(e.clientX, e.clientY); if (!r) return null; node = r.startContainer; off = r.startOffset; } catch (_) { return null; }   // chat : point → curseur
    if (node !== el && !el.contains(node)) return null;
    var col = ceCollect(el);
    if (node.nodeType === 3) { for (var k = 0; k < col.map.length; k++) if (col.map[k].node === node) return col.map[k].start + off; return null; }
    var child = node.childNodes[off]; if (child) for (var j = 0; j < col.map.length; j++) { var mn = col.map[j].node; if (mn === child || (child.contains && child.contains(mn))) return col.map[j].start; }
    return col.text.length;
  }
  var _rcFix = null;
  function rcMenu(title, enabled) { try { chrome.runtime.sendMessage({ type: 'omdys-menu', title: title || '🩹 Correcteur dys — aucune correction ici', enabled: !!enabled }); } catch (e) {} }
  document.addEventListener('contextmenu', function (e) {                       // avant l'affichage du menu : calcule la correction du mot cliqué, pousse le libellé au SW
    _rcFix = null;
    try {
      var el = active;
      if (el && isEditable(el) && DC.isReady && !DC.isReady()) { chargerMoteur(); rcMenu('⏳ Correcteur dys — dictionnaire en chargement, réessaie dans un instant', false); return; }   // ⭐ 13/10/2026 : moteur à la demande
      if (!el || !isEditable(el) || !DC.isReady || !DC.isReady() || !DC.diagnoseAll) { rcMenu('', false); return; }
      if (el.contains && e.target !== el && !el.contains(e.target)) { rcMenu('', false); return; }   // seulement dans le champ actif
      var off = rcOffset(el, e); if (off == null) { rcMenu('', false); return; }
      var t = getText(el), sp = spans(t), ti = -1;
      for (var k = 0; k < sp.length; k++) if (off >= sp[k][0] && off <= sp[k][1]) { ti = k; break; }
      if (ti < 0) { rcMenu('', false); return; }
      var dg = DC.diagnoseAll(t), flag = null;
      for (var m = 0; m < dg.flags.length; m++) if (dg.flags[m].i === ti && dg.flags[m].tier !== 'vigilance') { flag = dg.flags[m]; break; }   // corrections SÛRES (rouge/bleu) ; l'orange reste dans la barre
      if (!flag) { rcMenu('', false); return; }
      _rcFix = { el: el, flag: flag };
      rcMenu('🩹 « ' + flag.word + ' » → « ' + flag.sugg + ' »', true);
    } catch (err) { rcMenu('', false); }
  }, true);
  /* ⭐ RÉPONDRE « je suis là » (19/09/2026, rapport de Rem). Un `content_scripts` déclaratif ne s'injecte
     JAMAIS dans une page DÉJÀ OUVERTE : après une installation ou une mise à jour, les onglets d'avant
     n'ont pas ce script — la recopie ne marchait pas et le panneau restait vide SANS RIEN DIRE. Le panneau
     demande donc à l'onglet s'il est branché ; c'est ici qu'on répond. Sans ce listener, Chrome rend
     « Receiving end does not exist » — mesuré, pas supposé : extension/ordre_chargement_probe.js. */
  // champ déjà sous le curseur à l'injection (autofocus) : le moteur se charge tout de suite — ICI, après INPUT_OK et isEditable (un
  // « var » plus bas vaut encore undefined en haut du script)
  try { var _ae = document.activeElement; if (_ae && isEditable(_ae)) chargerMoteur(); } catch (e) {}
  try { chrome.runtime.onMessage.addListener(function (msg, _snd, rep) {
    if (msg && msg.type === 'omdys-ping') { try { rep({ branche: true }); } catch (e) {} return; }
    if (msg && msg.type === 'omdys-apply-rc' && _rcFix) { applyOne(_rcFix.el, _rcFix.flag); _rcFix = null; }
  }); } catch (e) {}   // clic du menu → applique ; ping → « je suis là »
})();
