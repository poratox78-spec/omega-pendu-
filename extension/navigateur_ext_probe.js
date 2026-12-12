#!/usr/bin/env node
/* navigateur_ext_probe.js — L'EXTENSION, CHARGÉE POUR DE VRAI DANS CHROME.
 *
 * POURQUOI CE FICHIER EXISTE. Sur les 77 contrôles de la batterie, UN SEUL tournait dans un vrai
 * navigateur (`dictee/navigateur_probe.js`) et il n'ouvrait qu'une page : `app/omega-pendu.html`.
 * L'EXTENSION — le seul artefact que des gens ont réellement installé, publiée au Chrome Web Store —
 * n'était vérifiée que par des bancs Node qui REPRODUISENT son démarrage au lieu de l'OBSERVER :
 *   · `extension/parity_core.js` équipe le moteur À LA MAIN (setLex, setPrenoms, setGaccLex…) et le
 *     dit dans ses propres commentaires — il ne teste donc jamais le chargement réel ;
 *   · `extension/assets_wired_probe.js` fait `indexOf('assets/' + nom)` sur du TEXTE SOURCE. Il
 *     vérifie qu'un asset est MENTIONNÉ, pas qu'il se CHARGE. Or l'incident qu'il commémore
 *     (PRÉNOMS livrés mais jamais chargés : « Marie est venu » corrigé sur le site et MUET dans
 *     l'extension) était précisément une panne de CHARGEMENT — trouvée au banc navigateur, jamais
 *     par la CI. La parade posée n'aurait pas attrapé le bug qu'elle commémore.
 * Le 01/09/2026 le même motif a été retrouvé intact dans le bake autonome, muet sur l'accord depuis
 * des mois (`build_correcteur.js` : 1 lexique baké sur 9, 1 chargeur appelé sur 8) — PR#624.
 *
 * ICI, RIEN N'EST REPRODUIT. Chrome charge le PAQUET, `content.js` s'injecte dans une vraie page,
 * `dys-core.js` va chercher ses assets par `chrome.runtime.getURL` + `DecompressionStream` comme
 * chez l'utilisateur, et on interroge le moteur DANS SON MONDE ISOLÉ — celui de l'extension.
 *
 * CE QU'ON TESTE : un COMPORTEMENT par asset, jamais une présence. Une table vide mais non nulle
 * répond « oui » à une question de présence ; elle ne corrige pas « les chien aboient ».
 *
 * ⭐ L'AFFICHAGE (la barre `.omdys-bar`) EST TESTÉ depuis le 10/09/2026 (gardes ⑦⑧⑨). Ce banc disait
 * avant : « piloter le focus en headless ne déclenche pas fiablement la barre ». La cause, trouvée en
 * cherchant autre chose : la page n'avait PAS LE FOCUS (onglet ouvert sur about:blank puis navigué),
 * et Chrome n'émet aucun événement de focus dans une page non focalisée — le content script ne voyait
 * jamais `focusin`. `Emulation.setFocusEmulationEnabled` (CDP) règle ça, et la barre est fiable.
 * Depuis le 01/10/2026, le bouton 📗 de la barre aussi (gardes ⑩ ⑩bis : le dictionnaire de l'utilisateur
 * est écrit, suivi par les autres onglets et le panneau, relu par une page neuve). Garde ⑪ : le 📗 est offert aux « mot
 * inconnu », et pour un mot élidé c'est le RADICAL qui est enregistré (« l'airbnb » → airbnb).
 *
 * ⭐ QUATRE PIÈGES PAYÉS EN ÉCRIVANT CE BANC, écrits ici pour qu'ils ne soient pas repayés :
 *  ① `--load-extension` NE CHARGE PLUS RIEN sur Chrome récent (152 ici) : aucun monde isolé n'est
 *     créé, donc aucun script de contenu. La voie actuelle est `Extensions.loadUnpacked` (CDP) avec
 *     `--enable-unsafe-extension-debugging`. ⚠️ Chemin en BARRES OBLIQUES : en barres inverses
 *     Chrome répond « File path cannot be resolved ». L'espace de « OMEGA PENDU » ne pose AUCUN
 *     problème — je l'avais accusé à tort.
 *  ② Le CSS d'un script de contenu n'apparaît PAS dans `document.styleSheets` (feuille utilisateur).
 *     Ma 1re détection cherchait là et concluait « pas injecté » sur une extension bien chargée.
 *     L'instrument juste : les MONDES D'EXÉCUTION — un script de contenu en crée un `isolated`.
 *  ③ Le moteur s'appelle `DYSCORE` dans le monde isolé ; `DC` n'est qu'un alias LOCAL de content.js.
 *     Interroger `DC` répondait « absent » sur un moteur parfaitement chargé.
 *  ④ `DYSCORE.isReady()` est FAUX pendant ~3 s (décompression des assets). On attend donc un ÉTAT,
 *     jamais un délai fixe.
 *
 * ZÉRO DÉPENDANCE : serveur = `http` de Node, pilotage = CDP brut sur le `WebSocket` natif.
 *
 *   node extension/navigateur_ext_probe.js            # verbeux
 *   node extension/navigateur_ext_probe.js --check    # CI : silencieux si vert, sort 1 si rouge
 */
'use strict';
const fs = require('fs'), path = require('path'), http = require('http'), os = require('os');
const { spawn } = require('child_process');

const EXT = __dirname.replace(/\\/g, '/');   // ⚠️ barres OBLIQUES : voir piège ① en tête
const CHECK = process.argv.includes('--check');
const TETE = process.argv.includes('--tete');
const log = (...a) => { if (!CHECK) console.log(...a); };

/* ---------- LA BATTERIE : un comportement par ASSET ----------
 * Chaque cas MEURT si son asset n'est pas chargé — établi par ABLATION sur le moteur réel
 * (carte table→comportement, PR#626). */
const CAS = [
  // ⭐ ÉTIQUETTES ÉTABLIES PAR ABLATION SUR L'EXTENSION RÉELLE (asset retiré du paquet, banc relancé),
  //   jamais d'après un commentaire. `dictee/navigateur_probe.js` affirme que « les chien aboient » et
  //   « des oiseau dans le ciel » « ne passent que si NOUN_POST est chargé » : c'est FAUX pour
  //   l'extension — mesuré, ces deux-là survivent à la suppression de noun-post.txt.gz. Une première
  //   version de ce banc les étiquetait « noun-post » et restait VERTE avec l'asset supprimé : elle
  //   ne gardait donc pas ce qu'elle annonçait.
  { txt: 'les enfant joue.', attendu: 'jouent', asset: 'noun-post',
    pourquoi: "accord du verbe via le nom — sans l'asset il ne reste que « enfants »" },
  { txt: 'la pont est longue', attendu: 'le', asset: 'noun-post',
    pourquoi: "genre du nom — sans l'asset : RIEN" },
  { txt: 'Marie est venu.', attendu: 'venue', asset: 'prenoms + pos-hmm',
    pourquoi: 'le bug HISTORIQUE (livré, jamais chargé) — meurt sans PRENOMS *et* sans pos-hmm' },
  { txt: 'la fenetre est ouverte', attendu: 'fenêtre', asset: 'speller',
    pourquoi: "restauration d'accent — le lexique orthographique" },
  { txt: 'la liste des courses sont longue', attendu: 'est', asset: 'pos-hmm',
    pourquoi: 'sujet éloigné du verbe — muet sans le tagger' },
  // ces deux-là n'isolent AUCUN asset (vérifié : ils survivent à chaque suppression). On les garde
  // comme témoins que le moteur tourne du tout dans l'extension, et l'étiquette le DIT.
  { txt: 'les chien aboient', attendu: 'chiens', asset: 'moteur',
    pourquoi: "témoin de vie — n'isole aucun asset" },
  { txt: 'des oiseau dans le ciel', attendu: 'oiseaux', asset: 'moteur',
    pourquoi: "témoin de vie — n'isole aucun asset" },
  { txt: 'nous somme très contents', attendu: 'sommes', asset: 'moteur',
    pourquoi: '« nous somme » donnait « sommons » (lemme *sommer*, 0,02/M) en ROUGE — rule_aux_misspell exige le nombre pour nous/vous depuis le 10/09/2026 ; ici c’est le moteur de l’EXTENSION, pas celui de l’app' },
  { txt: 'le marché provençale est ouvert', attendu: 'provençal', asset: 'moteur',
    pourquoi: 'faute vue par Rem le 18/09/2026, muette : « marché »/« marche » partagent la clé sans accent — la règle d’épithète lit la table des collisions (dans le moteur : mesuré par ablation, n’isole aucun asset)' },
  { txt: 'dans les mure de la ville', attendu: 'murs', asset: 'speller',
    pourquoi: 'pluriel par le son (28/09/2026) : le mot vient de l’index phonétique du lexique orthographique (SP.PHON) — muet sans lui (ablation en Node : speller retiré → rien)' },
];

/* ⚠️ ASSETS SANS AUCUNE GARDE, faute de cas trouvé — écrit plutôt qu'escamoté : confusables.json,
   gender-acc.json.gz, gender-relaxed.tsv.gz, os-subj-lm.json.gz, ponct-lm.json.gz, sens.json.gz,
   vdc-lex.json. Aucun des cas ci-dessus ne meurt quand on les retire. Absence de cas trouvé
   ≠ asset inutile (plusieurs servent des surfaces que ce banc ne touche pas : ponctuation vocale,
   jeu Double-Sens, couche verte des confusables). À compléter. */

/* Le harnais CDP (recherche de Chrome, port de débogage, client WebSocket, onglet) vit désormais
   dans `extension/cdp_chrome.js`, partagé avec `dictee/navigateur_flags_dump.js`. Le recopier
   serait exactement le motif qui a laissé deux chargeurs de moteur diverger pendant des mois. */
const H = require(path.join(__dirname, 'cdp_chrome.js'));
const { trouverChrome, servir, attendre, lirePortDevTools, connecter, onglet } = H;

(async () => {
  const chrome = trouverChrome();
  if (!chrome) {
    // ⚠️ JAMAIS de saut silencieux : un banc qui se tait quand il ne peut rien mesurer est un faux vert.
    console.log('✗ EXTENSION DANS CHROME : aucun Chrome trouvé (CHROME=/chemin pour le désigner).');
    process.exit(1);
  }
  const { srv, port: portPage } = await servir();
  const profil = fs.mkdtempSync(path.join(os.tmpdir(), 'omega-ext-'));
  const args = ['--remote-debugging-port=0', '--user-data-dir=' + profil, '--no-first-run',
    '--no-default-browser-check', '--disable-background-networking', '--disable-gpu',
    '--enable-unsafe-extension-debugging', 'about:blank'];
  if (!TETE) args.unshift('--headless=new');
  const proc = spawn(chrome, args, { stdio: 'ignore' });
  let nav = null, pg = null, code = 0;
  const nettoyer = () => { for (const s of [nav, pg]) { try { s && s.fermer(); } catch (e) {} }
    try { srv.close(); } catch (e) {}
    H.eteindreChrome(proc, profil); };

  try {
    const dp = await lirePortDevTools(profil, 60000);
    const ver = await (await fetch('http://127.0.0.1:' + dp + '/json/version')).json();
    log('Chrome    : ' + ver.Browser);
    log('extension : ' + EXT + (TETE ? '  (fenêtre visible)' : '  (headless)'));

    // ① charger le PAQUET — la commande REND une erreur si elle échoue, contrairement à --load-extension
    nav = await connecter(ver.webSocketDebuggerUrl);
    /* ⚠️ SAUT EXPLICITE SI LE NAVIGATEUR NE SAIT PAS CHARGER D'EXTENSION. `Extensions.loadUnpacked`
       est une commande CDP récente : sur un Chrome plus ancien (ou un Chromium allégé de CI) elle
       n'existe pas. Ce serait alors un échec d'ENVIRONNEMENT, pas de produit — faire rougir la
       batterie pour ça détournerait l'attention du vrai signal. On saute EN LE DISANT : jamais un
       vert muet, c'est le défaut que toute cette série de PR répare. */
    let r0 = null;
    try { r0 = await nav.envoyer('Extensions.loadUnpacked', { path: EXT }); }
    catch (e) {
      const m = String((e && e.message) || e);
      if (/wasn't found|not found|not implemented|Protocol error/i.test(m)) {
        console.log("· EXTENSION DANS CHROME : SAUTÉ — ce navigateur ne connaît pas "
                    + "Extensions.loadUnpacked (" + ver.Browser + ") ; garde locale.");
        nettoyer(); process.exit(0);
      }
      throw e;
    }
    if (!r0 || !r0.id) throw new Error("Extensions.loadUnpacked n'a pas rendu d'identifiant");
    log('chargée   : ' + r0.id);

    // ② ouvrir la page APRÈS le chargement (un script de contenu ne s'injecte pas rétroactivement)
    //    et capter le MONDE ISOLÉ que son injection crée.
    let ctx = 0;
    pg = await connecter(await onglet(dp, 'about:blank'), (d) => {
      if (d.method === 'Runtime.executionContextCreated'
          && (d.params.context.auxData || {}).type === 'isolated') ctx = d.params.context.id;
    });
    await pg.envoyer('Runtime.enable'); await pg.envoyer('Page.enable');
    await pg.envoyer('Page.navigate', { url: 'http://127.0.0.1:' + portPage + '/' });
    for (let i = 0; i < 60 && !ctx; i++) await attendre(250);
    if (!ctx) throw new Error("le script de contenu ne s'est pas injecté (aucun monde isolé) — extension non chargée ?");
    log('injectée  : monde isolé du script de contenu');

    /* ③ ⭐ 13/10/2026 — MOTEUR À LA DEMANDE (demande de Rem : le coût mémoire). Le moteur complet pèse ~300 Mo par onglet ; par
       défaut c'est le panneau qui corrige. Sur une page qu'on ne fait que LIRE, il ne doit donc PAS se charger ; au premier champ
       touché, il se charge. On mesure le tas JS de l'onglet (le monde isolé du script de contenu vit dans le même isolat V8). */
    const enCours = async () => ((await pg.envoyer('Runtime.evaluate', { contextId: ctx, returnByValue: true,
      expression: "(typeof DYSCORE!=='undefined' && DYSCORE.isReady) ? !!DYSCORE.isReady() : false" })).result || {}).value;
    const tasMo = async () => { try { await pg.envoyer('HeapProfiler.collectGarbage'); await pg.envoyer('HeapProfiler.collectGarbage'); } catch (e) {}   // sans ramasse-miettes, le tas compte les déchets du chargement (mesure instable : vu 171 contre 191 Mo à l'envers)
      const m = await pg.envoyer('Performance.getMetrics');
      const x = (m.metrics || []).find((k) => k.name === 'JSHeapUsedSize'); return x ? x.value / 1048576 : NaN; };
    await pg.envoyer('Performance.enable');
    await attendre(4000);   // plus que le temps de chargement complet (~3 s) : s'il devait venir à l'ouverture, il serait là
    const lazyOk = !(await enCours()), tas0 = await tasMo();
    await pg.envoyer('Emulation.setFocusEmulationEnabled', { enabled: true });   // sans ça, aucun `focusin` n'atteint le script de contenu
    try { await pg.envoyer('Page.bringToFront'); } catch (e) {}
    await pg.envoyer('Runtime.evaluate', { expression: "(() => { let t = document.getElementById('omdys-a-la-demande');"
      + " if (!t) { t = document.createElement('textarea'); t.id = 'omdys-a-la-demande'; document.body.appendChild(t); } t.focus(); return 1; })()" });
    // attendre que le moteur ait DÉCOMPRESSÉ ses assets — un ÉTAT, pas un délai
    let pret = false;
    for (let i = 0; i < 80 && !pret; i++) {
      const q = await pg.envoyer('Runtime.evaluate', { contextId: ctx, returnByValue: true,
        expression: "(typeof DYSCORE!=='undefined' && DYSCORE.isReady) ? !!DYSCORE.isReady() : false" });
      pret = !!(q.result && q.result.value);
      if (!pret) await attendre(250);
    }
    if (!pret) throw new Error("DYSCORE.isReady() est resté FAUX 20 s après le focus d'un champ — les assets ne se chargent pas dans l'extension");
    // ⭐ 13/10/2026 : le dictionnaire d'orthographe se charge APRÈS isReady (tâche à part) — on attend qu'il soit là avant de lire le tas,
    //    sinon la mesure « 1er champ » oublie le plus gros poste (vu : 228 Mo lus avant la fin du chargement)
    for (let i = 0; i < 80; i++) { const q = await pg.envoyer('Runtime.evaluate', { contextId: ctx, returnByValue: true,
      expression: "(typeof DYSCORE!=='undefined' && DYSCORE.spellerReady) ? !!DYSCORE.spellerReady() : true" });
      if (q.result && q.result.value) break; await attendre(250); }
    const tas1 = await tasMo();
    log('  ' + (lazyOk ? '✓' : '✗') + ' [mémoire ] moteur à la demande : page lue → moteur NON chargé (tas ' + tas0.toFixed(0) + ' Mo) ; '
        + '1er champ → chargé (tas ' + tas1.toFixed(0) + ' Mo, +' + (tas1 - tas0).toFixed(0) + ' Mo évités sur chaque onglet seulement lu)');
    const _echecLazy = lazyOk ? null : 'moteur à la demande : le moteur complet (~300 Mo) s\'est chargé sur une page où aucun champ n\'a été touché';
    log('prête     : DYSCORE.isReady() — assets décompressés depuis chrome.runtime.getURL\n');

    // ④ interroger le moteur RÉEL, dans le monde de l'extension
    const r = await pg.envoyer('Runtime.evaluate', { contextId: ctx, returnByValue: true,
      // ⭐ `diagnoseAll` — LA MÊME PORTE QUE LE PRODUIT : c'est ce que content.js:342 appelle pour
      // alimenter la barre (grammaire + orthographe). `correctText` seul est la GRAMMAIRE : l'utiliser
      // faisait échouer le cas `speller` (« la fenetre est ouverte ») et accusait un asset innocent.
      expression: 'JSON.stringify(' + JSON.stringify(CAS.map(c => c.txt))
                + '.map(t => ((DYSCORE.diagnoseAll(t)||{}).flags||[]).map(f => f.word + ">" + f.sugg)))' });
    if (r.exceptionDetails) throw new Error('moteur : ' + ((r.exceptionDetails.exception || {}).description || 'exception'));
    const vus = JSON.parse(r.result.value);

    const echecs = [];
    if (_echecLazy) echecs.push(_echecLazy);   // ③ (moteur à la demande), mesuré avant que la liste existe
    CAS.forEach((c, k) => {
      const got = vus[k] || [];
      const trouve = got.some(x => x.split('>')[1] === c.attendu);
      log('  ' + (trouve ? '✓' : '✗') + ' [' + (c.asset + '        ').slice(0, 9) + '] '
          + c.txt.padEnd(34) + (got.length ? '→ ' + got.join(' · ') : '(RIEN)'));
      if (!trouve)
        echecs.push('asset « ' + c.asset + " » MUET dans l'extension RÉELLE : « " + c.txt
                    + " » ne donne pas « " + c.attendu + ' » (' + c.pourquoi + ')');
    });

    /* ⑤ LE PANNEAU LATÉRAL LUI-MÊME, dans Chrome : sa page (`sidepanel.html`) s'ouvre comme un onglet
       de l'extension. On y TAPE une question sans « ? », on CLIQUE la proposition, on RELIT la zone.
       Trou fermé le 02/09/2026 (rapport de Rem, « la ponctuation ne marche pas en forme
       interrogative ») : `applyFlag` ancrait sur l'indice de token, que les insertions (« ? », « . »,
       cs===ce) n'ont pas — la proposition s'affichait, le clic ne faisait RIEN. Un banc qui n'interroge
       que le moteur ne pouvait pas le voir : c'est le GESTE qu'on garde ici. */
    const PANNEAU = [
      { txt: 'est-ce que tu viens demain', attendu: 'est-ce que tu viens demain ?', pourquoi: 'le « ? » proposé s’applique d’un clic dans la zone du panneau' },
      { txt: 'je vais bien tu viens demain', attendu: 'je vais bien tu viens demain.', pourquoi: 'le point final proposé s’applique d’un clic' },
    ];
    const pp = await connecter(await onglet(dp, 'chrome-extension://' + r0.id + '/sidepanel.html'));
    await pp.envoyer('Runtime.enable');
    const rp = await pp.envoyer('Runtime.evaluate', { awaitPromise: true, returnByValue: true, timeout: 120000,
      expression: '(async () => { const w = (ms) => new Promise(r => setTimeout(r, ms));'
        + ' const until = async (f, ms) => { const t0 = Date.now(); for (;;) { let v = null; try { v = f(); } catch (e) {} if (v) return v; if (Date.now() - t0 > ms) return null; await w(150); } };'
        + ' const ta = await until(() => document.getElementById("omdys-ta"), 20000); if (!ta) return { fatal: "zone omdys-ta introuvable" };'
        /* le MIROIR est coché par défaut et VIDE la zone à tout changement d'onglet quand elle n'a pas le
           focus (« le panneau n'affirme jamais un texte que la page n'a plus ») — nos onglets CDP en sont un.
           On fait ce que fait l'utilisateur qui écrit DANS le panneau : miroir décoché, zone au focus. */
        + ' const mir = document.getElementById("omdys-mirror"); if (mir && mir.checked) { mir.checked = false; mir.dispatchEvent(new Event("change", { bubbles: true })); }'
        + ' ta.focus();'
        /* `omdys-ta` est un contenteditable dont `.value` est une propriété DÉFINIE par le script du panneau
           (son_panel.js) : écrire avant qu'il soit chargé pose un expando mort — la zone reste vide et tout
           semble « ne rien proposer ». On attend l'état « prêt » du panneau, comme l'utilisateur qui attend
           que le moteur se dise chargé. */
        + ' const st = document.getElementById("omdys-st"); const pret = await until(() => st && /pr[êe]t/i.test(st.textContent || ""), 30000); if (!pret) return { fatal: "le panneau ne se dit jamais prêt (omdys-st=" + (st ? st.textContent : "absent") + ")" };'
        + ' const out = []; for (const c of ' + JSON.stringify(PANNEAU) + ') {'
        + '   ta.value = c.txt;'
        /* UN SEUL événement input, puis on attend : le panneau a un délai de frappe, et le ré-émettre
           à chaque tour de scrutation le relançait sans fin — la proposition n'arrivait jamais. */
        + '   ta.dispatchEvent(new Event("input", { bubbles: true }));'
        + '   const it = await until(() => [...document.querySelectorAll("#omdys-corr .item")].find(e => (e.textContent || "").indexOf(c.attendu.slice(-1)) >= 0), 30000);'
        + '   if (!it) { out.push({ txt: c.txt, item: null, valeur: ta.value }); continue; }'
        + '   const lib = (it.textContent || "").replace(/\\s+/g, " ").trim().slice(0, 60); (it.querySelector(".act") || it).click(); await w(300);'
        + '   out.push({ txt: c.txt, item: lib, valeur: ta.value }); }'
        + ' return { out }; })()' });
    if (rp.exceptionDetails) throw new Error('panneau : ' + ((rp.exceptionDetails.exception || {}).description || 'exception'));
    const vp = (rp.result && rp.result.value) || {};
    if (vp.fatal) throw new Error('panneau : ' + vp.fatal);
    (vp.out || []).forEach((got, k) => {
      const c = PANNEAU[k], ok = got.valeur === c.attendu;
      log('  ' + (ok ? '✓' : '✗') + ' [panneau ] ' + c.txt.padEnd(34) + '→ ' + JSON.stringify(got.valeur) + (got.item ? '   (' + got.item + ')' : '   (AUCUNE proposition cliquable)'));
      if (!ok) echecs.push('panneau latéral RÉEL : « ' + c.txt + ' » devait devenir ' + JSON.stringify(c.attendu) + ' au clic, eu ' + JSON.stringify(got.valeur) + ' (' + c.pourquoi + ')');
    });

    /* ⑤ter liste n° 683 (voulu par Rem) : PLUSIEURS PROPOSITIONS pour une marque orange, dans le panneau. Phrase inventée : sous la
       proposition de « roje », « Ou peut-être : » montre un autre mot avec son bouton d'écoute ; un clic sur ce mot le met dans la zone.
       Le juge se charge en différé : on attend la liste, pas un délai. */
    const r683 = await pp.envoyer('Runtime.evaluate', { awaitPromise: true, returnByValue: true, timeout: 120000,
      expression: '(async () => { const w = (ms) => new Promise(r => setTimeout(r, ms));'
        + ' const until = async (f, ms) => { const t0 = Date.now(); for (;;) { let v = null; try { v = f(); } catch (e) {} if (v) return v; if (Date.now() - t0 > ms) return null; await w(150); } };'
        + ' const ta = document.getElementById("omdys-ta"); ta.focus(); ta.value = "Ma copine ma prété son vélo roje."; ta.dispatchEvent(new Event("input", { bubbles: true }));'
        + ' const b = await until(() => document.querySelector("#omdys-corr .item.tvig .altl .alt"), 90000); if (!b) return { fatal: "aucune autre proposition affichée" };'
        + ' const mot = b.textContent, ecoute = !!b.parentNode.querySelector(".altt"); b.click(); await w(400);'
        + ' return { mot, ecoute, valeur: ta.value }; })()' });
    if (r683.exceptionDetails) throw new Error('panneau, propositions : ' + ((r683.exceptionDetails.exception || {}).description || 'exception'));
    { const v = (r683.result && r683.result.value) || {}, ok = !v.fatal && v.ecoute && v.valeur === 'Ma copine ma prété son vélo ' + v.mot + '.';
      log('  ' + (ok ? '✓' : '✗') + ' [panneau ] plusieurs propositions pour une marque orange : clic sur « ' + v.mot + ' » → ' + JSON.stringify(v.valeur));
      if (!ok) echecs.push('panneau latéral RÉEL, liste n° 683 : ' + (v.fatal || 'le clic sur l\'autre proposition (« ' + v.mot + ' », écoute ' + v.ecoute + ') devait la mettre dans la zone, eu ' + JSON.stringify(v.valeur))); }

    /* ⑤bis LA COPIE DU PANNEAU applique les corrections SÛRES ancrées caractère (14/09/2026, lot 2 des textes explicatifs).
       « espace avant la ponctuation », « espace double », « espace après la virgule » (palier auto) n'ont pas d'indice de mot :
       `corrige()` les sautait — l'item disait « ✓ appliqué à la copie », la copie et « tout corriger » gardaient la faute. */
    const rc = await pp.envoyer('Runtime.evaluate', { awaitPromise: true, returnByValue: true, timeout: 60000,
      expression: '(async () => { const w = (ms) => new Promise(r => setTimeout(r, ms));'
        + ' const until = async (f, ms) => { const t0 = Date.now(); for (;;) { let v = null; try { v = f(); } catch (e) {} if (v) return v; if (Date.now() - t0 > ms) return null; await w(150); } };'
        + ' const ta = document.getElementById("omdys-ta"), out = document.getElementById("omdys-out"); if (!ta || !out) return { fatal: "zone ou copie introuvable" };'
        + ' ta.value = "Il arrive , puis il repart"; ta.dispatchEvent(new Event("input", { bubbles: true }));'
        + ' const ok = await until(() => !out.hidden && (out.textContent || "").indexOf("Il arrive, puis il repart") >= 0, 20000);'
        + ' return { ok: !!ok, copie: out.textContent }; })()' });
    if (rc.exceptionDetails) throw new Error('copie du panneau : ' + ((rc.exceptionDetails.exception || {}).description || 'exception'));
    const vc = (rc.result && rc.result.value) || {};
    if (vc.fatal) throw new Error('copie du panneau : ' + vc.fatal);
    log('  ' + (vc.ok ? '✓' : '✗') + ' [panneau ] copie de « Il arrive , puis il repart » → ' + JSON.stringify(vc.copie));
    if (!vc.ok) echecs.push('panneau latéral RÉEL : la copie doit appliquer les corrections sûres ancrées caractère (« Il arrive, puis il repart »), eu ' + JSON.stringify(vc.copie));

    /* ⑤ter LE MODE D'EMPLOI (15/09/2026, demande de Rem : « dans l'extension on a pas de mode d'emploi c'est gênant »).
       Le bouton ❓ du panneau doit mener à une page DU PAQUET qui s'ouvre vraiment : sans erreur de script (la CSP d'une page
       d'extension refuse tout script en ligne — un <script> collé dans aide.html serait muet, pas rouge, sans ce banc), avec ses
       sections, ses exemples dessinés par le CSS du panneau, l'icône Ω chargée depuis le paquet, et les réglages du panneau
       (sombre, taille) suivis EN DIRECT par aide.js. Le CONTENU (libellés, commandes, exemples = moteur) est gardé par textes_probe §9. */
    const URL_AIDE = 'chrome-extension://' + r0.id + '/aide.html';
    const ra = await pp.envoyer('Runtime.evaluate', { returnByValue: true,
      expression: '(() => { const a = document.getElementById("omdys-aide"); return a ? { href: a.href, cible: a.target, visible: !!(a.offsetWidth || a.offsetHeight) } : null; })()' });
    const lienAide = (ra.result && ra.result.value) || null;
    const okLien = !!(lienAide && lienAide.href === URL_AIDE && lienAide.cible === '_blank' && lienAide.visible);
    log('  ' + (okLien ? '✓' : '✗') + ' [aide    ] bouton ❓ du panneau → ' + JSON.stringify(lienAide));
    if (!okLien) echecs.push('mode d’emploi : le panneau n’a pas de bouton ❓ visible qui ouvre ' + URL_AIDE + ' dans un onglet (eu ' + JSON.stringify(lienAide) + ')');
    const erreursAide = [];
    const pa = await connecter(await onglet(dp, 'about:blank'), (d) => {
      if (d.method === 'Runtime.exceptionThrown') erreursAide.push('exception : ' + ((d.params.exceptionDetails || {}).text || '?'));
      if (d.method === 'Log.entryAdded' && d.params.entry && d.params.entry.level === 'error') erreursAide.push(d.params.entry.text);
      if (d.method === 'Runtime.consoleAPICalled' && d.params.type === 'error') erreursAide.push('console : ' + JSON.stringify((d.params.args || []).map((x) => x.value)));
    });
    await pa.envoyer('Runtime.enable'); await pa.envoyer('Log.enable'); await pa.envoyer('Page.enable');
    await pa.envoyer('Page.navigate', { url: URL_AIDE });
    const etatAide = async () => {
      const q = await pa.envoyer('Runtime.evaluate', { awaitPromise: true, returnByValue: true, timeout: 20000,
        expression: '(async () => { const w = (ms) => new Promise(r => setTimeout(r, ms));'
          + ' for (let i = 0; i < 60 && (location.href !== ' + JSON.stringify(URL_AIDE) + ' || document.readyState !== "complete"); i++) await w(100);'
          + ' const it = document.querySelector(".ex .item.done"), im = document.querySelector("img.ico");'
          + ' return { url: location.href, titre: document.title, sections: document.querySelectorAll("main section[id]").length,'
          + '   exemples: document.querySelectorAll(".ex .item").length, bord: it ? getComputedStyle(it).borderLeftColor : null,'
          + '   icone: im ? (im.complete ? im.naturalWidth : -2) : -1, sombre: document.body.classList.contains("dark"),'
          + '   fs: getComputedStyle(document.documentElement).getPropertyValue("--fs").trim() }; })()' });
      return (q.result && q.result.value) || {};
    };
    const reglerAide = (o) => pa.envoyer('Runtime.evaluate', { awaitPromise: true, returnByValue: true, timeout: 20000,
      expression: 'new Promise(r => chrome.storage.local.set(' + JSON.stringify(o) + ', () => setTimeout(() => r(1), 400)))' });
    const a0 = await etatAide();
    const okPage = a0.url === URL_AIDE && a0.titre === 'Mode d\'emploi — Correcteur dys' && a0.sections >= 9 && a0.exemples >= 3
      && a0.bord === 'rgb(46, 139, 87)' && a0.icone > 0 && a0.sombre === false && a0.fs === '17px';
    log('  ' + (okPage ? '✓' : '✗') + ' [aide    ] page ouverte : ' + JSON.stringify(a0));
    if (!okPage) echecs.push('mode d’emploi : aide.html ne s’affiche pas comme prévu dans Chrome (titre, ≥ 9 sections, ≥ 3 exemples au CSS du panneau, icône du paquet, réglages par défaut) — eu ' + JSON.stringify(a0));
    await reglerAide({ omDark: true, omSize: 'g' });
    const a1 = await etatAide();
    await reglerAide({ omDark: false, omSize: 'p' });   // on rend les réglages par défaut : la bulle des gardes suivantes les lit aussi
    const a2 = await etatAide();
    const okRegl = a1.sombre === true && a1.fs === '22px' && a2.sombre === false && a2.fs === '17px';
    log('  ' + (okRegl ? '✓' : '✗') + ' [aide    ] réglages du panneau suivis en direct : sombre+très grand → ' + a1.sombre + '/' + a1.fs + ', retour → ' + a2.sombre + '/' + a2.fs);
    if (!okRegl) echecs.push('mode d’emploi : le guide ne suit pas les réglages du panneau (omDark/omSize) — eu ' + JSON.stringify({ a1, a2 }));
    const okErr = erreursAide.length === 0;
    log('  ' + (okErr ? '✓' : '✗') + ' [aide    ] aucune erreur de script ni de CSP' + (okErr ? '' : ' : ' + erreursAide.slice(0, 3).join(' | ')));
    if (!okErr) echecs.push('mode d’emploi : erreurs dans aide.html — ' + erreursAide.slice(0, 3).join(' | '));
    /* ⭐ 09/10/2026 — « Aa OMEGA Dys » : le guide suit la case du panneau (clé omDysFont), comme pour le mode sombre */
    const fGuide = async () => ((await pa.envoyer('Runtime.evaluate', { returnByValue: true, expression: 'document.body.classList.contains("omfont") && getComputedStyle(document.body).fontFamily' })).result || {}).value;
    await reglerAide({ omDysFont: true });
    const g1 = await fGuide();
    await reglerAide({ omDysFont: false });
    const g0 = await fGuide();
    const okGuideAa = typeof g1 === 'string' && /OMEGA Dys Texte/.test(g1) && g0 === false;
    log('  ' + (okGuideAa ? '✓' : '✗') + ' [aide    ] « Aa OMEGA Dys » suivi par le guide : ' + JSON.stringify({ g1, g0 }));
    if (!okGuideAa) echecs.push('Aa OMEGA Dys : le mode d’emploi ne suit pas la case du panneau — eu ' + JSON.stringify({ g1, g0 }));
    try { pa.fermer(); } catch (e) {}
    try { const tl = await (await fetch('http://127.0.0.1:' + dp + '/json/list')).json(); const t = tl.find((x) => x.url === URL_AIDE); if (t) await fetch('http://127.0.0.1:' + dp + '/json/close/' + t.id); } catch (e) {}

    /* ⭐ 09/10/2026 — « Aa OMEGA Dys » sur la PAGE CONSULTÉE (rapport de Rem : « ça changera la police des sites consultés ? » — oui) :
       la case du panneau (omDysFont) habille la page par content.js : police RÉELLEMENT chargée depuis le paquet, texte de la page
       intact, polices d'icônes épargnées ; décochée → la page retrouve sa police, sans recharger. Le panneau suit aussi. */
    {
      const pageAa = async () => ((await pg.envoyer('Runtime.evaluate', { awaitPromise: true, returnByValue: true, timeout: 20000,
        expression: '(async () => { const w = (ms) => new Promise(r => setTimeout(r, ms));'
          + ' if (!document.getElementById("omdys-ico")) { const i = document.createElement("span"); i.id = "omdys-ico"; i.className = "material-icons"; i.style.fontFamily = "monospace"; i.textContent = "home"; document.body.appendChild(i); }'
          + ' for (let k = 0; k < 40; k++) { if ([...document.fonts].some(f => f.family.replace(/\"/g, "") === "OMEGA Dys Page" && f.status === "loaded") || !document.documentElement.classList.contains("omdys-font")) break; await w(100); }'
          + ' return { cls: document.documentElement.classList.contains("omdys-font"), ff: getComputedStyle(document.body).fontFamily,'
          + '   charge: [...document.fonts].some(f => f.family.replace(/\"/g, "") === "OMEGA Dys Page" && f.status === "loaded"),'
          + '   icone: getComputedStyle(document.getElementById("omdys-ico")).fontFamily, texte: document.body.innerText }; })()' })).result || {}).value || {};
      const regler = (o) => pp.envoyer('Runtime.evaluate', { awaitPromise: true, returnByValue: true, timeout: 20000,
        expression: 'new Promise(r => chrome.storage.local.set(' + JSON.stringify(o) + ', () => setTimeout(() => r(1), 500)))' });
      const panneauAa = async () => ((await pp.envoyer('Runtime.evaluate', { returnByValue: true, expression: '({ coche: document.getElementById("omdys-font").checked, cls: document.body.classList.contains("omfont") })' })).result || {}).value || {};
      const p0 = await pageAa();
      await regler({ omDysFont: true });
      const p1 = await pageAa(), q1 = await panneauAa();
      await regler({ omDysFont: false });
      const p2 = await pageAa(), q2 = await panneauAa();
      const okAa = !p0.cls && p1.cls && p1.charge && /OMEGA Dys Page/.test(p1.ff) && !/OMEGA Dys Page/.test(p1.icone) && p1.texte === p0.texte
        && !p2.cls && !/OMEGA Dys Page/.test(p2.ff) && q1.coche && q1.cls && !q2.coche && !q2.cls;
      log('  ' + (okAa ? '✓' : '✗') + ' [page    ] « Aa OMEGA Dys » : page ' + (p1.charge ? 'en OMEGA Dys (police chargée)' : 'NON habillée') + ', icône épargnée, texte intact, panneau suit, décochée → police du site');
      if (!okAa) echecs.push('Aa OMEGA Dys : la page consultée / le panneau ne suivent pas la case — eu ' + JSON.stringify({ p0: { cls: p0.cls, ff: p0.ff }, p1: { cls: p1.cls, charge: p1.charge, ff: p1.ff, icone: p1.icone, texteIntact: p1.texte === p0.texte }, p2: { cls: p2.cls, ff: p2.ff }, q1, q2 }));
    }

    /* ⭐ 09/10/2026 — « 🎨 Couleurs sur les sites » (case du panneau, clé omSonSites ; demande de Rem : les couleurs des
       syllabes et des sons sur les sites consultés aussi). son_pages.js PEINT la page consultée (::highlight, StaticRange) SANS toucher à son DOM :
       zones peintes sur le paragraphe français (muette, syllabe, voisé), RIEN sur l'anglais, le code ni le champ ; texte et NOMBRE
       DE NŒUDS de la page identiques ; un texte réécrit par le site est repeint ; décochée → plus rien de peint. Le panneau suit. */
    {
      // noeuds = éléments du CORPS : le <style> des surlignages va dans <head>, le corps de la page ne doit pas bouger d'un nœud
      const ZONE = `<p id="son-fr">Le petit chat gris dort sur le tapis du salon.</p><p lang="en" id="son-en">The grey cat sleeps on the mat.</p>`
        + `<p><code id="son-code">bateau poison gâteau</code></p><textarea id="son-ta">bateau poison gâteau</textarea>`
        // ⭐ 10/10/2026 — comme le chat de Twitch : du texte dans des div/span (la 1re version ne regardait que p/li/titres/tableaux),
        // un pseudo qui a le rôle de bouton, une adresse web (jamais peinte), et un message AJOUTÉ après coup.
        + `<div id="son-chat"><span id="son-span">Le chien joue dans la cour.</span><span role="button" id="son-btn">Pseudo rigolo</span>`
        + `<span id="son-url">voir www.exemple.com aussi</span></div>`;
      const pageSon = async (attendrePeint, reecrire) => ((await pg.envoyer('Runtime.evaluate', { contextId: ctx, awaitPromise: true, returnByValue: true, timeout: 20000,   // monde ISOLÉ : c'est lui qui tient les surlignages
        expression: `(async () => { const w = (ms) => new Promise(r => setTimeout(r, ms));
          if (!document.getElementById('son-fr')) { const d = document.createElement('div'); d.innerHTML = ${JSON.stringify(ZONE)}; document.body.prepend(d); }
          if (${!!reecrire}) { document.getElementById('son-fr').firstChild.nodeValue = 'Les oiseaux chantent dans le jardin.';
            const a = document.createElement('div'); a.id = 'son-ajout'; a.innerHTML = '<span>Le facteur apporte une lettre.</span>'; document.getElementById('son-chat').appendChild(a); }
          const dans = (id) => { const el = document.getElementById(id); let n = 0; const noms = {};
            for (const [nom, h] of CSS.highlights) { if (!/^omdys-/.test(nom)) continue;
              for (const r of h) if (el.contains(r.startContainer)) { n++; noms[nom] = 1; if (r.endOffset > r.startContainer.length) noms.HORS = 1; } }
            return { n, noms: Object.keys(noms).sort() }; };
          const urlPeinte = () => { const el = document.getElementById('son-url'), t = el.firstChild, a = t.nodeValue.indexOf('www'), b = a + 'www.exemple.com'.length; let n = 0;
            for (const [nom, h] of CSS.highlights) { if (!/^omdys-/.test(nom)) continue; for (const r of h) if (r.startContainer === t && r.startOffset >= a && r.startOffset < b) n++; } return n; };
          for (let k = 0; k < 50 && ${!!attendrePeint}; k++) { if (dans('son-fr').n && (!${!!reecrire} || (dans('son-fr').noms.indexOf('HORS') < 0 && dans('son-ajout').n))) break; await w(100); }
          await w(${reecrire ? 400 : 0});
          return { fr: dans('son-fr'), en: dans('son-en'), code: dans('son-code'), ta: dans('son-ta'), span: dans('son-span'), btn: dans('son-btn'),
            url: dans('son-url'), urlIn: urlPeinte(), ajout: document.getElementById('son-ajout') ? dans('son-ajout') : null,
            noeuds: document.querySelectorAll('body *').length, spans: document.querySelectorAll('#son-fr *').length, texte: document.body.innerText }; })()` })).result || {}).value || {};
      const regler = (o) => pp.envoyer('Runtime.evaluate', { awaitPromise: true, returnByValue: true, timeout: 20000,
        expression: 'new Promise(r => chrome.storage.local.set(' + JSON.stringify(o) + ', () => setTimeout(() => r(1), 500)))' });
      const coche = async () => ((await pp.envoyer('Runtime.evaluate', { returnByValue: true, expression: 'document.getElementById("omdys-sonsites").checked' })).result || {}).value;
      const s0 = await pageSon(false, false);
      await regler({ omSonSites: true });
      /* l'onglet de test est en ARRIÈRE-PLAN (le panneau a le premier plan) : une page cachée ne déclenche pas
         l'IntersectionObserver — c'est voulu (rien à peindre tant qu'on ne voit pas la page). On la met devant. */
      try { await pg.envoyer('Page.bringToFront'); } catch (e) {}
      const s1 = await pageSon(true, false), c1 = await coche();
      const s2 = await pageSon(true, true);
      await regler({ omSonSites: false });
      const s3 = await pageSon(false, false), c3 = await coche();
      const noms = s1.fr && s1.fr.noms || [];
      const okSon = s0.fr && s0.fr.n === 0 && s1.fr.n > 0 && ['omdys-m', 'omdys-s', 'omdys-v'].every((x) => noms.some((y) => y.indexOf(x) === 0))
        && s1.en.n === 0 && s1.code.n === 0 && s1.ta.n === 0 && s1.noeuds === s0.noeuds && s1.spans === 0 && s1.texte === s0.texte
        && s2.fr.n > 0 && s2.fr.noms.indexOf('HORS') < 0 && s3.fr.n === 0 && c1 === true && c3 === false
        && s1.span.n > 0 && s1.btn.n === 0 && s1.url.n > 0 && s1.urlIn === 0 && s2.ajout && s2.ajout.n > 0 && s3.span.n === 0;
      log('  ' + (okSon ? '✓' : '✗') + ' [page    ] « 🎨 Couleurs sur les sites » : ' + (s1.fr ? s1.fr.n : 0) + ' zones peintes (' + noms.join(', ') + '), anglais / code / champ épargnés, texte en div/span peint (' + (s1.span ? s1.span.n : 0) + '), message ajouté peint, bouton et adresse web épargnés, DOM et texte intacts, texte réécrit repeint, décochée → rien, panneau suit');
      if (!okSon) echecs.push('Couleurs sur les sites : ' + JSON.stringify({ s0: { fr: s0.fr, noeuds: s0.noeuds }, s1: { fr: s1.fr, en: s1.en, code: s1.code, ta: s1.ta, span: s1.span, btn: s1.btn, url: s1.url, urlIn: s1.urlIn, noeuds: s1.noeuds, spans: s1.spans, texteIntact: s1.texte === s0.texte }, s2: { fr: s2.fr, ajout: s2.ajout }, s3: s3.fr, c1, c3 }));
    }

    /* ⭐ 13/10/2026 — PAGE LUE, MOTEUR NON CHARGÉ : la phonologie des « -ent » vient de la petite table tirée du moteur
       (assets/ent-3p.txt.gz, build_ent3p.js). « jappent », « gambadent » ne sont PAS dans la liste de 582 mots de g2p : sans la
       table, leur « -ent » serait peint prononcé. On vérifie : moteur toujours absent, table chargée, « -ent » peint muet. */
    {
      let c3 = 0;
      const p3 = await connecter(await onglet(dp, 'about:blank'), (d) => {
        if (d.method === 'Runtime.executionContextCreated' && (d.params.context.auxData || {}).type === 'isolated') c3 = d.params.context.id; });
      await p3.envoyer('Runtime.enable'); await p3.envoyer('Page.enable');
      await p3.envoyer('Page.navigate', { url: 'http://127.0.0.1:' + portPage + '/' });
      for (let i = 0; i < 60 && !c3; i++) await attendre(250);
      try { await p3.envoyer('Page.bringToFront'); } catch (e) {}
      await p3.envoyer('Runtime.evaluate', { expression: "(() => { const d = document.createElement('p'); d.id = 'ent3p'; d.textContent = 'Les chiots jappent et gambadent dans la cour.'; document.body.prepend(d); return 1; })()" });
      await pp.envoyer('Runtime.evaluate', { awaitPromise: true, returnByValue: true, timeout: 20000,
        expression: 'new Promise(r => chrome.storage.local.set({ omSonSites: true }, () => setTimeout(() => r(1), 500)))' });
      const v3 = ((await p3.envoyer('Runtime.evaluate', { contextId: c3, awaitPromise: true, returnByValue: true, timeout: 20000,
        expression: `(async () => { const w = (ms) => new Promise(r => setTimeout(r, ms));
          const el = document.getElementById('ent3p'), t = el.firstChild;
          const muet = (mot) => { const a = t.nodeValue.indexOf(mot) + mot.length - 3; let k = 0;
            for (let q = a; q < a + 3; q++) { let dedans = false;
              for (const [nom, h] of CSS.highlights) { if (!/^omdys-m/.test(nom)) continue; for (const r of h) if (r.startContainer === t && r.startOffset <= q && r.endOffset > q) dedans = true; }
              if (dedans) k++; } return k; };
          for (let k = 0; k < 60; k++) { let n = 0; for (const [nom, h] of CSS.highlights) if (/^omdys-/.test(nom)) for (const r of h) if (r.startContainer === t) n++; if (n) break; await w(100); }
          return { moteur: (typeof DYSCORE !== 'undefined' && DYSCORE.isReady) ? !!DYSCORE.isReady() : false,
                   table: self.__OMEGA_ENT3P ? self.__OMEGA_ENT3P.size : 0, jappent: muet('jappent'), gambadent: muet('gambadent') }; })()` })).result || {}).value || {};
      await pp.envoyer('Runtime.evaluate', { awaitPromise: true, returnByValue: true, timeout: 20000,
        expression: 'new Promise(r => chrome.storage.local.set({ omSonSites: false }, () => setTimeout(() => r(1), 300)))' });
      try { p3.fermer(); } catch (e) {}
      const ok3 = v3.moteur === false && v3.table > 90000 && v3.jappent === 3 && v3.gambadent === 3;
      log('  ' + (ok3 ? '✓' : '✗') + ' [mémoire ] page LUE, couleurs : moteur ' + (v3.moteur ? 'CHARGÉ' : 'non chargé') + ', table « -ent » ' + v3.table
          + ' formes, « jappent » / « gambadent » : -ent muet ' + v3.jappent + '/3 · ' + v3.gambadent + '/3');
      if (!ok3) echecs.push('page lue sans moteur : la police de son doit lire la table des « -ent » tirée du moteur — eu ' + JSON.stringify(v3));
    }

    /* ⑥ LA BASCULE BULLE ↔ RECOPIE SURVIT-ELLE À UNE FERMETURE ? (rapport de Rem, 09/09/2026)
       Trois symptômes, une seule cause : l'exclusion mutuelle n'était appliquée QU'AU CLIC.
       `#omdys-mirror` porte `checked` en dur dans le HTML et n'était NI écrit NI relu dans le
       stockage ; au retour, la bulle revenait de `enabled`, la recopie du HTML, et les DEUX étaient
       actives — ce que le fichier interdit pourtant noir sur blanc (« bulle + miroir = DEUX surfaces
       de correction pour le MÊME texte »). Un banc qui n'interroge que le moteur ne pouvait pas le
       voir : c'est l'ÉTAT APRÈS RECHARGEMENT qu'on garde ici. */
    const rb = await pp.envoyer('Runtime.evaluate', { awaitPromise: true, returnByValue: true, timeout: 60000,
      expression: '(async () => { const w = (ms) => new Promise(r => setTimeout(r, ms));'
        + ' const set = (o) => new Promise(r => chrome.storage.local.set(o, r));'
        + ' const del = (k) => new Promise(r => chrome.storage.local.remove(k, r));'
        + ' const get = (k) => new Promise(r => chrome.storage.local.get(k, r));'
        + ' const cases = () => ({ bulle: !!document.getElementById("omdys-bubble").checked,'
        + '                        mir: !!document.getElementById("omdys-mirror").checked });'
        + ' const out = {};'
        /* ③ l'état LEGACY : bulle mémorisée, omMir absent (tous les utilisateurs d'avant le correctif) */
        + ' await set({ enabled: true }); await del("omMir");'
        + ' return { pose: true }; })()' });   /* ⚠️ PAS de location.reload() ici : recharger depuis la page fait perdre la cible au débogueur
       (« Inspected target navigated or closed »). On recharge par le PROTOCOLE, juste en dessous. */
    if (rb.exceptionDetails) throw new Error('bascule : ' + ((rb.exceptionDetails.exception || {}).description || 'exception'));
    await pp.envoyer('Page.enable');
    await pp.envoyer('Page.reload', {});
    await new Promise((r) => setTimeout(r, 2500));
    const rb2 = await pp.envoyer('Runtime.evaluate', { awaitPromise: true, returnByValue: true, timeout: 60000,
      expression: '(async () => { const w = (ms) => new Promise(r => setTimeout(r, ms));'
        + ' const until = async (f, ms) => { const t0 = Date.now(); for (;;) { let v = null; try { v = f(); } catch (e) {} if (v) return v; if (Date.now() - t0 > ms) return null; await w(120); } };'
        + ' const b = await until(() => document.getElementById("omdys-bubble"), 20000);'
        + ' const m = document.getElementById("omdys-mirror"); if (!b || !m) return { fatal: "cases introuvables" };'
        + ' await w(600);'
        + ' const apresLegacy = { bulle: !!b.checked, mir: !!m.checked };'
        /* ① la recopie décochée doit être MÉMORISÉE : on la décoche, on recharge, on relit */
        + ' if (!m.checked) { m.checked = true; m.dispatchEvent(new Event("change", { bubbles: true })); await w(200); }'
        + ' m.checked = false; m.dispatchEvent(new Event("change", { bubbles: true })); await w(400);'
        + ' return { apresLegacy, prete: true }; })()' });
    if (rb2.exceptionDetails) throw new Error('bascule : ' + ((rb2.exceptionDetails.exception || {}).description || 'exception'));
    const vb = (rb2.result && rb2.result.value) || {};
    if (vb.fatal) throw new Error('bascule : ' + vb.fatal);
    const al = vb.apresLegacy || {};
    const okLegacy = !(al.bulle && al.mir);
    log('  ' + (okLegacy ? '✓' : '✗') + ' [bascule ] après fermeture sur « bulle » : bulle=' + al.bulle + ' recopie=' + al.mir
        + (okLegacy ? '   (jamais les deux)' : '   ← LES DEUX ACTIVES'));
    if (!okLegacy) echecs.push('bascule bulle↔recopie : les DEUX cases sont actives après un rechargement — '
      + 'l\'exclusion n\'est appliquée qu\'au clic, pas à la restauration (rapport de Rem 09/09/2026)');
    await pp.envoyer('Page.reload', {});
    await new Promise((r) => setTimeout(r, 2200));
    const rb3 = await pp.envoyer('Runtime.evaluate', { awaitPromise: true, returnByValue: true, timeout: 60000,
      expression: '(async () => { const w = (ms) => new Promise(r => setTimeout(r, ms));'
        + ' const until = async (f, ms) => { const t0 = Date.now(); for (;;) { let v = null; try { v = f(); } catch (e) {} if (v) return v; if (Date.now() - t0 > ms) return null; await w(120); } };'
        + ' const m = await until(() => document.getElementById("omdys-mirror"), 20000); if (!m) return { fatal: "case recopie introuvable" };'
        + ' await w(600); return { mir: !!m.checked }; })()' });
    if (rb3.exceptionDetails) throw new Error('bascule : ' + ((rb3.exceptionDetails.exception || {}).description || 'exception'));
    const vb3 = (rb3.result && rb3.result.value) || {};
    if (vb3.fatal) throw new Error('bascule : ' + vb3.fatal);
    const okMem = (vb3.mir === false);
    log('  ' + (okMem ? '✓' : '✗') + ' [bascule ] recopie décochée puis rechargement : recopie=' + vb3.mir
        + (okMem ? '   (mémorisée)' : '   ← REVENUE COCHÉE'));
    if (!okMem) echecs.push('bascule bulle↔recopie : la recopie décochée revient COCHÉE après rechargement — '
      + 'son état n\'est pas persisté (elle porte `checked` en dur dans sidepanel.html)');

    /* ⑦⑧⑨ COUVERTURE DE L'AFFICHAGE — la barre elle-même, dans de vraies pages (10/09/2026).
       Jusqu'ici ce banc disait « piloter le focus en headless ne déclenche pas fiablement la barre ».
       La cause a été trouvée en cherchant autre chose : la page n'avait PAS LE FOCUS (onglet ouvert sur
       about:blank puis navigué), et Chrome n'émet AUCUN événement de focus dans une page non focalisée —
       le content script ne voyait donc jamais `focusin`. `Emulation.setFocusEmulationEnabled` règle ça.
       Trois gardes, chacune née d'un trou mesuré :
         ⑧ un champ dans un SHADOW ROOT ouvert est vu et corrigé (composedPath()[0], PR #721) ;
         ⑨ dans un éditeur à MODÈLE PROPRE (marqueur de Slate), la correction passe par le PIPELINE
            D'ÉDITION, pas par une mutation du DOM sous l'éditeur — oracle : la POSITION du curseur,
            CALIBRÉE par un contrôle qui rejoue les deux écritures (10 vs 0 mesurés) ; un compteur de
            `beforeinput` avait menti (headless ne les livre pas, même depuis la page) ;
         ⑦ « fermer le panneau coupe la bulle » MÊME quand le service worker s'est endormi : le port ne
            tenait que 30 s (SW MV3 terminé après 30 s sans événement, port mort avec lui — mesuré :
            fermé 45 s après la dernière frappe → bulle restée allumée). On TUE le SW par CDP (même état
            qu'après l'idle, vérifié : il se réveille en 37 ms dans les deux cas), on ferme le panneau,
            on tape → la bulle ne doit PAS apparaître et `enabled` doit être éteint. Son CONTRÔLE : SW
            tué, panneau OUVERT, on tape → la bulle DOIT apparaître (le réveil ne l'éteint pas à tort). */
    let couv = 0;
    const URL_PANNEAU = 'chrome-extension://' + r0.id + '/sidepanel.html';
    const cibles = async () => (await (await fetch('http://127.0.0.1:' + dp + '/json/list')).json());
    const fermerCible = async (id) => { try { await fetch('http://127.0.0.1:' + dp + '/json/close/' + id); } catch (e) {} };
    const swCible = async () => (await cibles()).find((t) => t.type === 'service_worker' && (t.url || '').indexOf(r0.id) >= 0) || null;
    const tuerSW = async () => {   // = l'état d'après ~30 s d'inactivité ; on VÉRIFIE qu'il est mort
      const t = await swCible(); if (t) await fermerCible(t.id);
      for (let i = 0; i < 40; i++) { if (!(await swCible())) return true; await attendre(250); }
      return false;
    };
    const allumer = async () => {   // la bulle, comme l'utilisateur qui coche la case
      await pp.envoyer('Runtime.evaluate', { awaitPromise: true, returnByValue: true, timeout: 20000,
        expression: 'new Promise(r => chrome.storage.local.set({ enabled: true, omMir: false }, () => r(1)))' });
      await attendre(400);
    };
    const taperDans = async (route, cibleJs, riche) => {
      let ctx2 = 0;
      const pg2 = await connecter(await onglet(dp, 'about:blank'), (d) => {
        if (d.method === 'Runtime.executionContextCreated' && (d.params.context.auxData || {}).type === 'isolated') ctx2 = d.params.context.id; });
      await pg2.envoyer('Runtime.enable'); await pg2.envoyer('Page.enable');
      await pg2.envoyer('Page.navigate', { url: 'http://127.0.0.1:' + portPage + route });
      for (let i = 0; i < 60 && !ctx2; i++) await attendre(250);
      try { await pg2.envoyer('Page.bringToFront', {}); } catch (e) {}
      await pg2.envoyer('Emulation.setFocusEmulationEnabled', { enabled: true });   // ⭐ sans ça, aucun `focusin` n'atteint le content script
      // ⭐ 13/10/2026 : le moteur se charge au PREMIER CHAMP touché — on donne le focus d'abord, puis on attend qu'il soit prêt
      await pg2.envoyer('Runtime.evaluate', { expression: '(() => { const el = ' + cibleJs + '; if (el) el.focus(); return 1; })()' });
      for (let i = 0; i < 80; i++) {   // l'ÉTAT « moteur prêt », jamais un délai
        const q = await pg2.envoyer('Runtime.evaluate', { contextId: ctx2, returnByValue: true, expression: "(typeof DYSCORE!=='undefined'&&DYSCORE.isReady)?!!DYSCORE.isReady():false" });
        if (q.result && q.result.value) break; await attendre(250);
      }
      const r = await pg2.envoyer('Runtime.evaluate', { awaitPromise: true, returnByValue: true, timeout: 60000,
        expression: '(async () => { const w = (ms) => new Promise(r => setTimeout(r, ms));'
          + ' const el = ' + cibleJs + '; if (!el) return { fatal: "champ introuvable" };'
          + ' const ctl = (window.__ctl ? window.__ctl() : null);'   /* le contrôle de l'oracle tourne AVANT le produit */
          + ' if (' + riche + ') { window.__poser("les chien aboient"); } else { el.value = "les chien aboient"; }'
          + ' el.focus(); el.dispatchEvent(new Event("input", { bubbles: true })); el.dispatchEvent(new KeyboardEvent("keyup", { bubbles: true, key: "t" }));'
          + ' let vue = false; for (let i = 0; i < 60; i++) { const b = document.querySelector(".omdys-bar"); if (b && getComputedStyle(b).display !== "none") { vue = true; break; } await w(100); }'
          + ' await w(800);'   /* laisser l'auto s'appliquer */
          + ' const applique = ' + riche + ' ? el.textContent : el.value;'
          + ' const sig = (window.__sig ? window.__sig() : null);'
          + ' return { barre: vue, applique, ctl, sig }; })()' });
      const v = ((r.result || {}).value) || {};
      const e = await pg2.envoyer('Runtime.evaluate', { contextId: ctx2, awaitPromise: true, returnByValue: true,
        expression: 'new Promise(r => chrome.storage.local.get(["enabled"], o => r(o && o.enabled)))' });
      v.enabled = (e.result || {}).value;
      try { pg2.fermer(); } catch (x) {}
      for (const x of (await cibles()).filter((t) => (t.url || '').indexOf('127.0.0.1:' + portPage + route) >= 0)) await fermerCible(x.id);
      return v;
    };
    const garde = (ok, nom, det, echec) => { couv++; log('  ' + (ok ? '✓' : '✗') + ' [couv    ] ' + nom.padEnd(40) + det); if (!ok) echecs.push(echec); };

    await allumer();
    // ⑧ shadow DOM
    const s8 = await taperDans('/shadow', 'document.getElementById("hote").shadowRoot.getElementById("z")', false);
    garde(!s8.fatal && s8.barre && s8.applique === 'les chiens aboient', '⑧ champ dans un SHADOW ROOT',
      (s8.fatal ? s8.fatal : 'barre=' + s8.barre + ' · appliqué → ' + JSON.stringify(s8.applique)),
      'couverture ⑧ : un champ dans un shadow root ouvert n\'est plus vu ou corrigé (composedPath()[0], PR #721) — barre=' + s8.barre + ', texte ' + JSON.stringify(s8.applique));
    // ⑨ éditeur riche : pipeline d'édition, oracle calibré
    const s9 = await taperDans('/riche', 'document.getElementById("z")', true);
    const c9 = s9.ctl || {}, g9 = s9.sig || {};
    if (!c9.separe) {
      garde(false, '⑨ éditeur RICHE (modèle propre)', 'INSTRUMENT : le contrôle ne sépare pas les deux écritures (pipeline→' + (c9.pipeline || {}).off + ', mutation→' + (c9.mutation || {}).off + ')',
        'couverture ⑨ : INSTRUMENT — le contrôle de l\'oracle ne sépare plus pipeline et mutation ; la garde ne peut rien conclure, à regarder');
    } else {
      const okPipe = g9.dedans && g9.off === c9.pipeline.off;
      garde(!s9.fatal && s9.applique === 'les chiens aboient' && okPipe, '⑨ éditeur RICHE (modèle propre)',
        'appliqué → ' + JSON.stringify(s9.applique) + ' · curseur en ' + g9.off + ' (pipeline=' + c9.pipeline.off + ', mutation=' + c9.mutation.off + ') → ' + (okPipe ? 'PIPELINE D’ÉDITION' : 'MUTATION DIRECTE ⛔'),
        'couverture ⑨ : dans un éditeur à modèle propre, l\'écriture ' + (okPipe ? 'n\'est pas appliquée' : 'MUTE LE DOM sous l\'éditeur (curseur en ' + g9.off + ', pipeline attendu en ' + c9.pipeline.off + ')') + ' — texte ' + JSON.stringify(s9.applique));
    }

    /* ⑩ LE DICTIONNAIRE DE LA BULLE (01/10/2026). Le bouton 📗 (« ce mot est correct : ne plus le signaler »)
       appelait `window.DysCore`, un nom qui n'existe nulle part : dys-core s'exporte en `DYSCORE` et content.js
       le tient déjà sous `DC`. Tout était derrière `if (window.DysCore && …)` dans un try/catch : le clic ne
       faisait RIEN, sans erreur. Mesuré dans Chrome 154 avant la réparation : `vdc_userdict` absent du stockage
       après le clic, « deezer » toujours → « désert », et le 📗 revenu au rendu suivant. Le chargement au
       démarrage et le suivi de `onChanged` étaient morts pareil : un dictionnaire déjà en stockage n'atteignait
       jamais la bulle. Le panneau n'avait pas ce bug, mais il ne fait que LIRE `vdc_userdict` : sans la bulle,
       personne ne l'écrivait. On garde le GESTE et la promesse du mode d'emploi (« il ne sera plus signalé, ni
       dans la page ni dans le panneau ») : taper, cliquer 📗, puis relire le stockage, la bulle, le moteur de
       la page, celui du panneau, et une page NEUVE (chargement au démarrage). */
    const MOT_UD = 'deezer', TXT_UD = "j'écoute deezer le soir";   // phrase INVENTÉE, vérifiée hors gold — « deezer » → « désert » [orthographe · à vérifier] porte le 📗
    const evalue = async (cnx, expression, ctx) => {
      const q = await cnx.envoyer('Runtime.evaluate', Object.assign({ expression, awaitPromise: true, returnByValue: true, timeout: 30000 }, ctx ? { contextId: ctx } : {}));
      if (q.exceptionDetails) throw new Error('dictionnaire de la bulle : ' + ((q.exceptionDetails.exception || {}).description || q.exceptionDetails.text || 'exception'));
      return (q.result || {}).value;
    };
    const pageUD = async () => {   // une page NEUVE : son script de contenu démarre, donc relit le stockage
      let c = 0;
      const p = await connecter(await onglet(dp, 'about:blank'), (d) => {
        if (d.method === 'Runtime.executionContextCreated' && (d.params.context.auxData || {}).type === 'isolated') c = d.params.context.id; });
      await p.envoyer('Runtime.enable'); await p.envoyer('Page.enable');
      await p.envoyer('Page.navigate', { url: 'http://127.0.0.1:' + portPage + '/' });
      for (let i = 0; i < 60 && !c; i++) await attendre(250);
      if (!c) throw new Error("dictionnaire de la bulle : le script de contenu ne s'est pas injecté dans la page");
      try { await p.envoyer('Page.bringToFront', {}); } catch (e) {}
      await p.envoyer('Emulation.setFocusEmulationEnabled', { enabled: true });   // sans ça, aucun `focusin` (cf. ⑦⑧⑨)
      // ⭐ 13/10/2026 : le moteur se charge au premier CHAMP touché — un champ de la page reçoit le focus, puis on attend qu'il soit prêt
      await p.envoyer('Runtime.evaluate', { expression: "(() => { const t = document.querySelector('textarea,[contenteditable],input'); if (t) t.focus(); return 1; })()" });
      for (let i = 0; i < 80; i++) { if (await evalue(p, "(typeof DYSCORE!=='undefined'&&DYSCORE.isReady)?!!DYSCORE.isReady():false", c)) break; await attendre(250); }
      return { p, c };
    };
    const fermerPagesUD = async () => { for (const x of (await cibles()).filter((t) => (t.url || '') === 'http://127.0.0.1:' + portPage + '/')) await fermerCible(x.id); };
    /* les lignes de la bulle, lues quand son HTML ne bouge plus depuis 400 ms (un ÉTAT, pas un délai) ; [] si elle
       reste cachée 6 s. `taper` = une seule frappe, comme ⑦⑧⑨ (ré-émettre `input` relancerait le délai sans fin). */
    const lireBulle = (p, taper) => evalue(p, '(async () => { const w = (ms) => new Promise(r => setTimeout(r, ms));'
      + (taper ? ' const el = document.getElementById("z"); el.value = ' + JSON.stringify(TXT_UD) + '; el.focus();'
               + ' el.dispatchEvent(new Event("input", { bubbles: true })); el.dispatchEvent(new KeyboardEvent("keyup", { bubbles: true, key: "r" }));' : '')
      + ' const vis = () => { const b = document.querySelector(".omdys-bar"); return (b && getComputedStyle(b).display !== "none") ? b : null; };'
      + ' let b = null; for (let i = 0; i < 60 && !(b = vis()); i++) await w(100); if (!b) return [];'
      + ' let h = b.innerHTML, t0 = Date.now(); for (let i = 0; i < 40 && Date.now() - t0 < 400; i++) { await w(100); if (b.innerHTML !== h) { h = b.innerHTML; t0 = Date.now(); } }'
      + ' if (!vis()) return [];'
      + ' return [...b.querySelectorAll(".omdys-item")].map((x) => ({ txt: x.textContent.replace(/\\s+/g, " ").trim(), ud: !!x.querySelector(".omdys-ud") })); })()');
    const ligneUD = (lignes) => (lignes || []).find((l) => l.txt.indexOf('« ' + MOT_UD + ' »') === 0) || null;
    const moteurUD = (p, c) => evalue(p, '({ connu: !!(DYSCORE.udHas && DYSCORE.udHas(' + JSON.stringify(MOT_UD) + ')),'
      + ' signale: ((DYSCORE.diagnoseAll(' + JSON.stringify(TXT_UD) + ') || {}).flags || []).some((f) => f.word === ' + JSON.stringify(MOT_UD) + ') })', c);
    const stockUD = () => evalue(pp, 'new Promise(r => chrome.storage.local.get("vdc_userdict", (o) => r((o && o.vdc_userdict) || null)))');

    await evalue(pp, 'new Promise(r => chrome.storage.local.remove("vdc_userdict", () => r(1)))');   // départ propre
    const T = await pageUD();   // onglet TÉMOIN, ouvert avant le clic : il ne peut apprendre le mot que par `onChanged`
    const A = await pageUD();
    const avant = ligneUD(await lireBulle(A.p, true));
    let stock = null;
    if (avant && avant.ud) {
      await evalue(A.p, '(() => { const it = [...document.querySelectorAll(".omdys-bar .omdys-item")].find((x) => x.textContent.indexOf(' + JSON.stringify('« ' + MOT_UD + ' »') + ') === 0);'
        + ' const b = it && it.querySelector(".omdys-ud"); if (b) b.click(); return !!b; })()');
      for (let i = 0; i < 20; i++) { stock = await stockUD(); if (stock && stock.indexOf(MOT_UD) >= 0) break; await attendre(150); }
    }
    const apres = ligneUD(await lireBulle(A.p, false));
    const mA = await moteurUD(A.p, A.c);
    let mP = null; for (let i = 0; i < 20; i++) { mP = await moteurUD(pp, 0); if (mP.connu) break; await attendre(150); }   // le panneau suit `onChanged`
    let mT = null; for (let i = 0; i < 20; i++) { mT = await moteurUD(T.p, T.c); if (mT.connu) break; await attendre(150); }   // l'onglet témoin aussi
    for (const x of [A, T]) { try { x.p.fermer(); } catch (e) {} }
    await fermerPagesUD();
    if (!avant || !avant.ud) {
      garde(false, '⑩ 📗 de la BULLE : mot enregistré', 'INSTRUMENT : « ' + MOT_UD + ' » ne porte pas de 📗 (' + JSON.stringify(avant) + ')',
        'couverture ⑩ : INSTRUMENT — « ' + TXT_UD + ' » ne donne plus de ligne « ' + MOT_UD + ' » avec 📗 dans la bulle (eu ' + JSON.stringify(avant) + ') ; choisir un autre mot inconnu signalé « orthographe »');
    } else {
      const muet = (m) => m.connu && !m.signale;
      const causes = [];   // chaque défaut NOMMÉ : un seul accès cassé sur trois doit dire lequel
      if (!(stock && stock.indexOf(MOT_UD) >= 0)) causes.push('vdc_userdict non écrit (' + JSON.stringify(stock) + ') : udSave');
      if (apres) causes.push('la bulle le signale encore (' + apres.txt + ')');
      if (mA.signale) causes.push('le moteur de la page le signale encore');
      if (!muet(mT)) causes.push('un autre onglet ne l\'apprend pas : onChanged');
      if (!muet(mP)) causes.push('le panneau le signale encore');
      garde(!causes.length, '⑩ 📗 de la BULLE : mot enregistré', 'vdc_userdict=' + JSON.stringify(stock) + ' · bulle ' + (apres ? 'le signale ENCORE' : 'ne le signale plus')
        + ' · page ' + (mA.signale ? 'le signale ENCORE' : 'muette') + ' · autre onglet ' + (muet(mT) ? 'muet' : 'le signale ENCORE') + ' · panneau ' + (muet(mP) ? 'muet' : 'le signale ENCORE'),
        'couverture ⑩ : clic sur 📗 de « ' + MOT_UD + ' » dans la bulle → ' + causes.join(' ; ') + ' (content.js : le dictionnaire passe par DC, jamais par window.DysCore)');
    }
    // ⑩bis : une page NEUVE relit le dictionnaire au démarrage (udLoad) — si ⑩ a échoué, on pose le stockage nous-mêmes
    if (!(stock && stock.indexOf(MOT_UD) >= 0)) await evalue(pp, 'new Promise(r => chrome.storage.local.set({ vdc_userdict: [' + JSON.stringify(MOT_UD) + '] }, () => r(1)))');
    const B = await pageUD();
    let mB = null; for (let i = 0; i < 20; i++) { mB = await moteurUD(B.p, B.c); if (mB.connu) break; await attendre(150); }
    const neuve = ligneUD(await lireBulle(B.p, true));
    try { B.p.fermer(); } catch (e) {}
    await fermerPagesUD();
    await evalue(pp, 'new Promise(r => chrome.storage.local.remove("vdc_userdict", () => r(1)))');   // on rend l'état : les gardes suivantes ne l'attendent pas
    garde(mB.connu && !mB.signale && !neuve, '⑩bis page NEUVE : dictionnaire relu', 'moteur ' + (mB.connu ? 'le connaît' : 'NE LE CONNAÎT PAS') + ' · bulle ' + (neuve ? 'le signale ENCORE' : 'ne le signale plus'),
      'couverture ⑩bis : vdc_userdict=["' + MOT_UD + '"] en stockage, une page neuve ' + (mB.connu ? (mB.signale ? 'le charge mais son moteur le signale encore' : 'le charge') : 'NE LE CHARGE PAS au démarrage (udLoad)')
      + (neuve ? ', et sa bulle le signale encore (' + neuve.txt + ')' : ''));

    /* ⑪ LE 📗 DES « MOT INCONNU » ET DES MOTS ÉLIDÉS (01/10/2026). La bulle n'offrait le 📗 qu'aux familles « orthographe » et
       « élision » : un « mot inconnu » — le cas le plus courant d'un pseudo, d'une marque, d'un mot de métier écrit en minuscule —
       n'en avait jamais, et sur une élision (« ne étais » → n'étais) le clic ne faisait rien. Pour un mot ÉLIDÉ, le moteur consulte le
       RADICAL : enregistrer « l'airbnb » ne servait à rien. La bulle lit désormais DYSCORE.udMot (la règle est gardée en Node par
       extension/test_speller.js) ; ici, le GESTE : taper, voir le 📗, cliquer, relire `vdc_userdict` puis la bulle. Une page NEUVE
       par cas : sans barre au départ, la lecture ne peut pas tomber sur le rendu de la frappe précédente. */
    const UD11 = [   // phrases INVENTÉES, vérifiées hors gold
      { txt: "j'ai pris rendez-vous sur doctolib pour lundi", mot: 'doctolib', cle: 'doctolib', quoi: '« mot inconnu »' },
      { txt: "on a réservé l'airbnb pour les vacances", mot: "l'airbnb", cle: 'airbnb', quoi: 'mot élidé (radical)' },
    ];
    const bulle11 = (p, txt) => evalue(p, '(async () => { const w = (ms) => new Promise(r => setTimeout(r, ms));'
      + (txt ? ' const el = document.getElementById("z"); el.value = ' + JSON.stringify(txt) + '; el.focus();'
             + ' el.dispatchEvent(new Event("input", { bubbles: true })); el.dispatchEvent(new KeyboardEvent("keyup", { bubbles: true, key: "r" }));' : '')
      + ' const vis = () => { const b = document.querySelector(".omdys-bar"); return (b && getComputedStyle(b).display !== "none") ? b : null; };'
      + ' let b = null; for (let i = 0; i < 60 && !(b = vis()); i++) await w(100); if (!b) return [];'
      + ' let h = b.innerHTML, t0 = Date.now(); for (let i = 0; i < 40 && Date.now() - t0 < 400; i++) { await w(100); if (b.innerHTML !== h) { h = b.innerHTML; t0 = Date.now(); } }'
      + ' if (!vis()) return [];'
      + ' return [...b.querySelectorAll(".omdys-item")].map((x) => ({ txt: x.textContent.replace(/\\s+/g, " ").trim(), ud: !!x.querySelector(".omdys-ud") })); })()');
    for (const c of UD11) {
      await evalue(pp, 'new Promise(r => chrome.storage.local.remove("vdc_userdict", () => r(1)))');   // départ propre
      const P = await pageUD();
      const ligne = (l) => (l || []).find((x) => x.txt.indexOf('« ' + c.mot + ' »') === 0) || null;
      const avant = ligne(await bulle11(P.p, c.txt));
      let stock = null, apres = null;
      if (avant && avant.ud) {
        await evalue(P.p, '(() => { const it = [...document.querySelectorAll(".omdys-bar .omdys-item")].find((x) => x.textContent.indexOf(' + JSON.stringify('« ' + c.mot + ' »') + ') === 0);'
          + ' const b = it && it.querySelector(".omdys-ud"); if (b) b.click(); return !!b; })()');
        for (let i = 0; i < 20; i++) { stock = await stockUD(); if (stock && stock.length) break; await attendre(150); }
        apres = ligne(await bulle11(P.p, null));
      }
      try { P.p.fermer(); } catch (e) {}
      await fermerPagesUD();
      const causes = [];   // chaque défaut NOMMÉ
      if (!avant) causes.push('INSTRUMENT : « ' + c.txt + ' » ne donne plus de ligne « ' + c.mot + ' » dans la bulle — choisir un autre exemple');
      else if (!avant.ud) causes.push('la bulle ne lui offre pas de 📗 (' + avant.txt + ') : content.js ne lit pas DYSCORE.udMot');
      else {
        if (!(stock && stock.indexOf(c.cle) >= 0)) causes.push('vdc_userdict n\'a pas « ' + c.cle + ' » (eu ' + JSON.stringify(stock) + ')'
          + ((stock && c.mot !== c.cle && stock.indexOf(c.mot) >= 0) ? ' : le token entier est enregistré, or le moteur consulte le radical' : ''));
        if (apres) causes.push('la bulle le signale encore (' + apres.txt + ')');
      }
      garde(!causes.length, '⑪ 📗 ' + c.quoi, avant ? ('📗 ' + (avant.ud ? 'offert' : 'ABSENT') + (avant.ud ? ' · vdc_userdict=' + JSON.stringify(stock) + ' · bulle ' + (apres ? 'le signale ENCORE' : 'ne le signale plus') : '')) : 'pas de ligne « ' + c.mot + ' »',
        'couverture ⑪ : « ' + c.mot + ' » (' + c.quoi + ') dans la bulle → ' + causes.join(' ; '));
    }
    await evalue(pp, 'new Promise(r => chrome.storage.local.remove("vdc_userdict", () => r(1)))');   // on rend l'état : les gardes suivantes ne l'attendent pas

    /* ⑫ LE 📗 DU PANNEAU ET « 📗 MES MOTS » (01/10/2026). Le panneau ne faisait que LIRE `vdc_userdict` : sans la bulle (éteinte par
       défaut), personne ne pouvait ajouter un mot ; et nulle part on ne pouvait en RETIRER un — un 📗 cliqué par erreur sur une
       vraie faute la cachait pour toujours. Le geste complet, dans la page du panneau : taper, cliquer 📗, relire le stockage et
       « Mes mots », retirer par ✕, relire encore : le mot doit revenir signalé, avec son 📗. */
    const MOT12 = "l'uber", CLE12 = 'uber', TXT12 = "elle prend l'uber pour rentrer";   // phrase INVENTÉE, vérifiée hors gold — [orthographe · à vérifier] ; le 📗 enregistre le RADICAL
    await evalue(pp, 'new Promise(r => chrome.storage.local.remove("vdc_userdict", () => r(1)))');   // départ propre
    const v12 = await evalue(pp, '(async () => { const w = (ms) => new Promise(r => setTimeout(r, ms));'
      + ' const until = async (f, ms) => { const t0 = Date.now(); for (;;) { let v = null; try { v = await f(); } catch (e) {} if (v) return v; if (Date.now() - t0 > ms) return null; await w(150); } };'
      + ' const stock = () => new Promise(r => chrome.storage.local.get("vdc_userdict", (o) => r((o && o.vdc_userdict) || [])));'
      + ' const ta = document.getElementById("omdys-ta"), st = document.getElementById("omdys-st"); if (!ta) return { fatal: "zone omdys-ta introuvable" };'
      + ' if (!(await until(() => st && /pr[êe]t/i.test(st.textContent || ""), 30000))) return { fatal: "le panneau ne se dit jamais prêt" };'
      + ' const mir = document.getElementById("omdys-mirror"); if (mir && mir.checked) { mir.checked = false; mir.dispatchEvent(new Event("change", { bubbles: true })); }'
      + ' const item = () => [...document.querySelectorAll("#omdys-corr .item")].find((e) => (e.textContent || "").indexOf(' + JSON.stringify(MOT12 + ' →') + ') === 0) || null;'
      + ' const mots = () => { const d = document.getElementById("omdys-mots"); return d ? { visible: !d.hidden, liste: [...d.querySelectorAll(".mot")].map((m) => (m.firstChild && m.firstChild.textContent) || "") } : null; };'
      + ' ta.focus(); ta.value = ' + JSON.stringify(TXT12) + '; ta.dispatchEvent(new Event("input", { bubbles: true }));'
      + ' const it = await until(item, 20000); if (!it) return { fatal: "aucune ligne « ' + MOT12 + ' » dans le panneau" };'
      + ' const out = { ud: !!it.querySelector(".ud"), mots0: mots() }; if (!out.ud) return out;'
      + ' it.querySelector(".ud").click();'
      + ' out.stock1 = await until(async () => { const s = await stock(); return s.length ? s : null; }, 5000);'
      + ' out.parti = !!(await until(() => !item(), 5000)); out.mots1 = mots();'
      + ' const x = [...document.querySelectorAll("#omdys-mots .mot")].find((m) => m.firstChild && m.firstChild.textContent === ' + JSON.stringify(CLE12) + ');'
      + ' const bx = x && x.querySelector(".motx"); out.x = !!bx; if (!bx) return out; bx.click();'
      + ' out.stock2 = await until(async () => { const s = await stock(); return s.indexOf(' + JSON.stringify(CLE12) + ') < 0 ? s : null; }, 5000);'
      + ' out.revenu = !!(await until(() => { const i = item(); return i && i.querySelector(".ud") ? i : null; }, 5000)); out.mots2 = mots();'
      + ' return out; })()');
    await evalue(pp, 'new Promise(r => chrome.storage.local.remove("vdc_userdict", () => r(1)))');   // on rend l'état
    {
      const c = [];   // chaque défaut NOMMÉ
      if (v12.fatal) c.push('INSTRUMENT : ' + v12.fatal);
      else if (!v12.ud) c.push('le panneau n\'offre pas de 📗 à « ' + MOT12 + ' » : sidepanel.js ne lit pas DYSCORE.udMot');
      else {
        if (!(v12.stock1 && v12.stock1.indexOf(CLE12) >= 0)) c.push('vdc_userdict n\'a pas « ' + CLE12 + ' » après le 📗 (eu ' + JSON.stringify(v12.stock1) + ')');
        if (!v12.parti) c.push('le panneau le signale encore après le 📗');
        if (!(v12.mots1 && v12.mots1.visible && v12.mots1.liste.indexOf(CLE12) >= 0)) c.push('« Mes mots » ne montre pas « ' + CLE12 + ' » (eu ' + JSON.stringify(v12.mots1) + ')');
        if (!v12.x) c.push('pas de ✕ pour « ' + CLE12 + ' » dans « Mes mots »');
        else {
          if (!v12.stock2) c.push('✕ ne retire pas « ' + CLE12 + ' » du stockage');
          if (!v12.revenu) c.push('après ✕, « ' + MOT12 + ' » n\'est pas de nouveau signalé avec son 📗');
          if (v12.mots2 && v12.mots2.visible) c.push('« Mes mots » reste affiché alors que le dictionnaire est vide');
        }
      }
      garde(!c.length, '⑫ 📗 du PANNEAU + Mes mots ✕', v12.fatal ? v12.fatal : ('📗 ' + (v12.ud ? 'offert' : 'ABSENT') + (v12.ud ? ' · vdc_userdict=' + JSON.stringify(v12.stock1) + ' · Mes mots=' + JSON.stringify(v12.mots1 && v12.mots1.liste) + ' · ✕ → ' + JSON.stringify(v12.stock2) + ' · ' + (v12.revenu ? 'de nouveau signalé' : 'PAS revenu') : '')),
        'couverture ⑫ : panneau, « ' + MOT12 + ' » → ' + c.join(' ; '));
    }

    /* ⭐ 11/10/2026 — ⑬ FERMER LE PANNEAU RETIRE LA POLICE ET LES COULEURS DES PAGES (rapport de Rem : l'extension fermée, nos
       polices restaient sur les sites). Cases « Aa OMEGA Dys » et « 🎨 Couleurs » cochées, panneau ouvert → page en OMEGA Dys et
       peinte ; service worker tué (= après 30 s d'inactivité), panneau toujours ouvert → rien ne bouge (contrôle) ; panneau fermé
       → police du site, plus rien de peint ; panneau rouvert → tout revient, cases toujours cochées.
       ⚠️ Sa PROPRE page : la page du début (`pg`) a été fermée par fermerPagesUD (même adresse) — un appel vers une cible fermée ne
       répond jamais, le banc restait pendu. Chaque appel a aussi son délai maximal. L'attente vit côté banc, pas dans la page. */
    {
      const R13 = (p, nom) => Promise.race([p, new Promise((_, r) => setTimeout(() => r(new Error('⑬ sans réponse : ' + nom)), 30000))]);
      let ctx13 = 0;
      const pg13 = await R13(connecter(await onglet(dp, 'about:blank'), (d) => {
        if (d.method === 'Runtime.executionContextCreated' && (d.params.context.auxData || {}).type === 'isolated') ctx13 = d.params.context.id; }), 'page');
      await R13(pg13.envoyer('Runtime.enable'), 'Runtime'); await R13(pg13.envoyer('Page.enable'), 'Page');
      await R13(pg13.envoyer('Page.navigate', { url: 'http://127.0.0.1:' + portPage + '/' }), 'navigate');
      for (let i = 0; i < 60 && !ctx13; i++) await attendre(250);
      await R13(pg13.envoyer('Runtime.evaluate', { expression: 'document.body.insertAdjacentHTML("afterbegin", "<p id=\\"son13\\">Le petit chat gris dort sur le tapis du salon.</p>")' }), 'texte');
      const devant = async () => { try { await R13(pg13.envoyer('Page.bringToFront'), 'devant'); } catch (e) {} };
      const etatPage = async () => ((await R13(pg13.envoyer('Runtime.evaluate', { contextId: ctx13, returnByValue: true,
        expression: '(() => { let z = 0; for (const [nom, h] of CSS.highlights) if (/^omdys-/.test(nom)) z += h.size;'
          + ' return { police: document.documentElement.classList.contains("omdys-font"), zones: z }; })()' }), 'état')).result || {}).value || {};
      const attendreEtat = async (police, peint) => { let e = {}; for (let k = 0; k < 30; k++) { await attendre(300); e = await etatPage(); if (e.police === police && (e.zones > 0) === peint) break; } return e; };
      const regler13 = async (cible, o) => { await R13(cible.envoyer('Runtime.evaluate', { awaitPromise: true, returnByValue: true,
        expression: 'new Promise(r => chrome.storage.local.set(' + JSON.stringify(o) + ', () => r(1)))' }), 'réglage'); await attendre(500); };
      let ok13 = false, det13 = '';
      try {
        await regler13(pp, { omDysFont: true, omSonSites: true }); await devant();
        const f1 = await attendreEtat(true, true);
        const mortF = await tuerSW(); await attendre(2500);   // le panneau rouvre son port (1 s) : le service worker se relève
        const f2 = await attendreEtat(true, true);
        for (const x of (await cibles()).filter((t) => t.url === URL_PANNEAU)) await fermerCible(x.id);   // = l'utilisateur ferme le panneau
        const f3 = await attendreEtat(false, false);
        const pp13 = await R13(connecter(await onglet(dp, URL_PANNEAU)), 'panneau'); await R13(pp13.envoyer('Runtime.enable'), 'Runtime panneau'); await attendre(1500);
        await devant();
        const f4 = await attendreEtat(true, true);
        const cases = ((await R13(pp13.envoyer('Runtime.evaluate', { returnByValue: true,
          expression: '({ aa: document.getElementById("omdys-font").checked, son: document.getElementById("omdys-sonsites").checked })' }), 'cases')).result || {}).value || {};
        await regler13(pp13, { omDysFont: false, omSonSites: false, enabled: true, omMir: false });   // fermer le panneau a éteint la bulle (voulu) : on la rallume pour ⑦, comme l'utilisateur
        ok13 = f1.police && f1.zones > 0 && mortF && f2.police && f2.zones > 0 && !f3.police && f3.zones === 0 && f4.police && f4.zones > 0 && cases.aa && cases.son;
        det13 = 'ouvert ' + JSON.stringify(f1) + ' · SW tué ' + JSON.stringify(f2) + ' · fermé ' + JSON.stringify(f3) + ' · rouvert ' + JSON.stringify(f4) + ' · cases ' + JSON.stringify(cases);
      } catch (e) { det13 = (e && e.message) || String(e); }
      try { pg13.fermer(); } catch (e) {}
      garde(ok13, '⑬ panneau fermé : police, couleurs', det13,
        'couverture ⑬ : fermer le panneau doit rendre aux pages leur police et retirer les couleurs, les remettre à la réouverture — eu ' + det13);
    }

    // CONTRÔLE de ⑦ : SW tué, panneau OUVERT → la bulle doit apparaître
    const mortC = await tuerSW();
    const sC = await taperDans('/', 'document.getElementById("z")', false);
    garde(mortC && sC.barre === true && sC.enabled === true, 'contrôle ⑦ : SW tué, panneau OUVERT', 'SW mort=' + mortC + ' · barre=' + sC.barre + ' · enabled=' + sC.enabled + '   (la bulle doit apparaître)',
      'couverture ⑦ (contrôle) : service worker tué et panneau OUVERT, la bulle ' + (sC.barre ? 'apparaît' : 'N\'APPARAÎT PAS') + ' et enabled=' + sC.enabled + ' — le réveil du SW éteint la bulle à tort' + (mortC ? '' : ' (et le SW n\'a pas pu être tué : instrument)'));
    // ⑦ : SW tué, panneau FERMÉ → pas de bulle, enabled éteint
    const mort7 = await tuerSW();
    for (const x of (await cibles()).filter((t) => t.url === URL_PANNEAU)) await fermerCible(x.id);   // = l'utilisateur ferme le panneau
    await attendre(800);
    const s7 = await taperDans('/', 'document.getElementById("z")', false);
    garde(mort7 && s7.barre === false && s7.enabled === false, '⑦ SW endormi, panneau FERMÉ, on tape', 'SW mort=' + mort7 + ' · barre=' + s7.barre + ' · enabled=' + s7.enabled + '   (jamais de bulle sans panneau)',
      'couverture ⑦ : panneau fermé pendant le sommeil du service worker → la bulle ' + (s7.barre ? 'APPARAÎT ENCORE' : 'n\'apparaît pas') + ' et enabled=' + s7.enabled + ' (attendu false) — le SW n\'éteint pas la bulle à son réveil' + (mort7 ? '' : ' (SW non tué : instrument)'));
    try { pp.fermer(); } catch (e) {}
    if (echecs.length) {
      console.log('✗ EXTENSION DANS CHROME — ' + echecs.length + ' échec(s) :');
      echecs.forEach(e => console.log('  ' + e));
      code = 1;
    } else {
      console.log('✓ EXTENSION DANS CHROME : ' + (CAS.length + PANNEAU.length + couv) + ' comportements vérifiés dans le PAQUET RÉEL (dont ' + PANNEAU.length + ' gestes du panneau latéral, ' + couv + ' gardes d’affichage) '
                  + '+ mode d’emploi (bouton ❓, page ouverte, réglages suivis, sans erreur) '
                  + '(content.js injecté, assets chargés par chrome.runtime.getURL).');
    }
  } catch (e) {
    console.log('✗ EXTENSION DANS CHROME : ' + ((e && e.message) || e));
    code = 1;
  }
  nettoyer();
  process.exit(code);
})();
