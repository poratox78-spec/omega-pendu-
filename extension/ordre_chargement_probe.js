#!/usr/bin/env node
/* L'ORDRE DE CHARGEMENT — « si l'extension est chargée après la page, ça marche pas » (Rem, 19/09/2026).
 *
 * LE DÉFAUT, REPRODUIT. Un `content_scripts` déclaratif ne s'injecte JAMAIS rétroactivement : après une
 * installation ou une mise à jour, tous les onglets ouverts AVANT n'ont pas le script. La recopie ne
 * marchait donc pas, et le panneau restait vide SANS RIEN DIRE — le pire cas pour un lecteur dys, qui
 * ne peut pas deviner que la panne est dans l'ordre de chargement et croit que le correcteur est cassé.
 *
 * POURQUOI UN BANC À PART, et pas une garde de plus dans `navigateur_ext_probe.js`. Ce banc-là charge
 * l'extension PUIS ouvre la page — c'est sa prémisse, et toutes ses gardes en dépendent. Ici le sujet
 * EST l'ordre inverse : il faut un Chrome dont la page précède l'extension. Le replier dans l'autre
 * aurait demandé un second navigateur à l'intérieur, donc deux fois son coût, pour une question qui n'a
 * rien à voir avec les assets. Celui-ci ne charge aucun lexique et ne réveille aucun moteur : il ouvre,
 * il demande, il ferme.
 *
 * CE QU'IL GARDE, et c'est exactement ce que le produit demande :
 *   ① page ouverte AVANT l'extension  → le service worker répond `branche:false` (le panneau prévient) ;
 *   ② onglet ouvert APRÈS             → `branche:true` (le panneau se tait).
 * ⭐ 0.6.62 (16/12/2026) — LA PAGE D'ACCUEIL. Ce banc charge l'extension dans un profil neuf : c'est une INSTALLATION. Il garde donc
 * aussi la page d'accueil : ⓐ une page accueil.html s'ouvre, et aucune autre ; ⓐbis elle montre la flèche, le menu dessiné et l'état
 * épinglé que Chrome donne, dans la langue de Chrome ; ⓑ son bouton ouvre le panneau latéral (au geste) ; ⓓ le panneau, devant la
 * page d'accueil, se TAIT (avant : « Cette page ne se recopie pas ici… Recharge-la », faux sur nos pages) ; ⓒ l'extension rechargée
 * (comme une mise à jour) ne rouvre pas la page d'accueil.
 * La question posée est le message RÉEL du panneau (`omdys-branche?`), pas une reconstitution : si
 * quelqu'un renomme le message, débranche le listener de `content.js` ou casse la réponse du service
 * worker, ce banc rougit. Falsifié dans les deux sens avant d'être commité.
 *
 * ⚠️ MESURÉ, PAS SUPPOSÉ. Les deux états se distinguent parce que Chrome rend deux erreurs différentes :
 * sans script de contenu, « Could not establish connection. Receiving end does not exist. » ; avec un
 * script qui ne répond pas, « The message port closed before a response was received. ». C'est pour
 * cela que `content.js` RÉPOND au ping au lieu de l'ignorer — sans réponse, les deux cas se ressemblent.
 * Vérifié aussi : `chrome.tabs.reload` ne réclame AUCUNE permission (erreur nulle), donc le bouton du
 * panneau n'alourdit pas la revue du Store.
 *
 *   node extension/ordre_chargement_probe.js            # verbeux
 *   node extension/ordre_chargement_probe.js --check    # CI : silencieux si vert, sort 1 si rouge
 */
'use strict';
const path = require('path');
const H = require(path.join(__dirname, 'cdp_chrome.js'));
const { trouverChrome, servir, attendre, lirePortDevTools, connecter, onglet, eteindreChrome, verifierDossierExtension, spawn, fs, os } = H;

const EXT = __dirname.replace(/\\/g, '/');
const CHECK = process.argv.includes('--check');
const TETE = process.argv.includes('--tete');
const log = (...a) => { if (!CHECK) console.log(...a); };

(async () => {
  verifierDossierExtension(EXT);
  const chrome = trouverChrome();
  if (!chrome) {
    // ⚠️ JAMAIS de saut silencieux : un banc qui se tait quand il ne peut rien mesurer est un faux vert.
    console.log('✗ ORDRE DE CHARGEMENT : aucun Chrome trouvé (CHROME=/chemin pour le désigner).');
    process.exit(1);
  }
  const { srv, port: portPage } = await servir();
  const profil = fs.mkdtempSync(path.join(os.tmpdir(), 'omega-ordre-'));
  const args = ['--remote-debugging-port=0', '--user-data-dir=' + profil, '--no-first-run',
    '--no-default-browser-check', '--disable-background-networking', '--disable-gpu',
    '--enable-unsafe-extension-debugging', 'about:blank'];
  if (!TETE) args.unshift('--headless=new');
  const proc = spawn(chrome, args, { stdio: 'ignore' });
  let nav = null, pgA = null, pgB = null, sw = null, acc = null;
  const nettoyer = () => {
    for (const s of [nav, pgA, pgB, sw, acc]) { try { s && s.fermer(); } catch (e) {} }
    try { srv.close(); } catch (e) {}
    eteindreChrome(proc, profil);
  };
  const fail = [];

  try {
    const dp = await lirePortDevTools(profil, 60000);
    const ver = await (await fetch('http://127.0.0.1:' + dp + '/json/version')).json();
    log('Chrome : ' + ver.Browser);

    nav = await connecter(ver.webSocketDebuggerUrl);

    // ① LA PAGE D'ABORD — c'est tout le scénario rapporté
    pgA = await connecter(await onglet(dp, 'about:blank'));
    await pgA.envoyer('Page.enable');
    await pgA.envoyer('Page.navigate', { url: 'http://127.0.0.1:' + portPage + '/' });
    await attendre(1200);
    log('① page ouverte AVANT l\'extension');

    // ② l'extension ensuite
    let r0 = null;
    try { r0 = await nav.envoyer('Extensions.loadUnpacked', { path: EXT }); }
    catch (e) {
      const m = String((e && e.message) || e);
      if (/wasn't found|not found|not implemented|Protocol error/i.test(m)) {
        console.log("· ORDRE DE CHARGEMENT : SAUTÉ — ce navigateur ne connaît pas "
                    + "Extensions.loadUnpacked (" + ver.Browser + ") ; garde locale.");
        nettoyer(); process.exit(0);
      }
      throw e;
    }
    if (!r0 || !r0.id) throw new Error("Extensions.loadUnpacked n'a pas rendu d'identifiant");
    log('② extension chargée : ' + r0.id);

    // ⓐ LA PAGE D'ACCUEIL, à l'installation : une page accueil.html, aucune autre page de l'extension
    const URL_EXT = 'chrome-extension://' + r0.id + '/';
    const liste = async () => (await (await fetch('http://127.0.0.1:' + dp + '/json/list')).json());
    const pagesExt = async () => (await liste()).filter(c => c.type === 'page' && c.url.startsWith(URL_EXT));
    let accueils = [];
    for (let k = 0; k < 24 && !accueils.length; k++) { await attendre(250); accueils = (await pagesExt()).filter(c => c.url === URL_EXT + 'accueil.html'); }
    const autres = (await pagesExt()).filter(c => c.url !== URL_EXT + 'accueil.html');
    log("ⓐ à l'installation : " + accueils.length + " page d'accueil, " + autres.length + " autre page de l'extension");
    if (accueils.length !== 1 || autres.length) fail.push("à l'installation : " + accueils.length + " page d'accueil ouverte (attendu : 1) et "
      + autres.length + " autre page de l'extension (attendu : 0) — l'utilisateur ne voit pas où cliquer");
    if (accueils.length) {
      acc = await connecter(accueils[0].webSocketDebuggerUrl);
      await acc.envoyer('Runtime.enable');
      await attendre(1500);
      // ⓐbis ce qu'elle montre : la langue de Chrome, la flèche, le menu dessiné, et l'état épinglé que CHROME donne (une extension
      // chargée à la main est épinglée d'office dans ce Chrome de test : on compare à ce qu'il dit, pas à une valeur supposée)
      const q = await acc.envoyer('Runtime.evaluate', { returnByValue: true, awaitPromise: true, expression: `(async () => {
        const ui = chrome.i18n.getUILanguage(), fr = /^fr/i.test(ui), epingle = (await chrome.action.getUserSettings()).isOnToolbar;
        const e = document.getElementById('epingle');
        return { ui, lang: document.documentElement.lang, fr, epingle, texte: e.textContent, cache: e.hidden,
          omega: !document.getElementById('dessin-omega').hidden, fleche: !!document.querySelector('.fleche svg'),
          menu: !!document.querySelector('.menu-chrome .nous .epingle'), seulfr: !document.querySelector('.seulfr').hidden,
          h1: document.querySelector('h1').textContent.trim() }; })()` });
      const v = (q.result && q.result.value) || {};
      const attendu = v.fr ? (v.epingle ? "✓ Épinglé ! L'icône Ω est dans la barre." : '○ Pas encore épinglé')
                           : (v.epingle ? '✓ Pinned! The Ω icon is in the bar.' : '○ Not pinned yet');
      log('ⓐbis la page : ' + JSON.stringify(v));
      if (v.lang !== (v.fr ? 'fr' : 'en') || v.texte !== attendu || v.cache || v.omega !== !!v.epingle || !v.fleche || !v.menu || v.seulfr === v.fr)
        fail.push("la page d'accueil ne montre pas ce qu'elle doit (langue de Chrome « " + v.ui + " », état épinglé de Chrome, flèche, menu "
          + "dessiné) : " + JSON.stringify(v));
      // ⓑ « Ouvrir le correcteur » ouvre le panneau latéral — au GESTE (userGesture), comme un vrai clic
      const ra = await acc.envoyer('Runtime.evaluate', { returnByValue: true, awaitPromise: true, userGesture: true, expression:
        "(async () => { document.getElementById('ouvrir').click(); await new Promise(r => setTimeout(r, 1200)); return document.getElementById('ouvert').textContent; })()" });
      const dit = ra.result && ra.result.value;
      await attendre(600);
      const lateraux = (await liste()).filter(c => c.url === URL_EXT + 'sidepanel.html');
      log('ⓑ « Ouvrir le correcteur » → « ' + dit + ' » ; ' + lateraux.length + ' panneau latéral');
      if (!/^✓/.test(dit || '') || lateraux.length !== 1)
        fail.push("« Ouvrir le correcteur » n'ouvre pas le panneau latéral (« " + dit + " », " + lateraux.length + " panneau)");
      for (const c of lateraux) await fetch('http://127.0.0.1:' + dp + '/json/close/' + c.id);   // la suite travaille sur SON panneau
      await attendre(600);
    }

    /* ③ OUVRIR LE VRAI PANNEAU, et lire CE QU'IL MONTRE.
       ⚠️ Premier essai jeté : j'interrogeais le service worker par `chrome.runtime.sendMessage`. Il a
       rendu `null` deux fois — un contexte d'extension ne reçoit PAS ses propres messages, et le
       service worker est justement celui qui répond. La question doit venir d'ailleurs ; autant qu'elle
       vienne du panneau lui-même, et qu'on lise son AFFICHAGE plutôt que la réponse brute. */
    sw = await connecter(await onglet(dp, 'chrome-extension://' + r0.id + '/sidepanel.html'));
    await sw.envoyer('Runtime.enable'); await sw.envoyer('Page.enable');
    for (let i = 0; i < 40; i++) {
      const q = await sw.envoyer('Runtime.evaluate', { returnByValue: true,
        expression: "!!document.getElementById('omdys-nobranch')" });
      if (q.result && q.result.value) break;
      await attendre(300);
    }
    log('③ panneau ouvert');

    /* Le panneau interroge l'onglet ACTIF. On active donc l'onglet d'avant : cela déclenche
       `chrome.tabs.onActivated` → le service worker diffuse « omdys-tab » → le panneau revérifie.
       C'est le chemin RÉEL, pas un raccourci de banc. */
    const message = async () => {
      const q = await sw.envoyer('Runtime.evaluate', { returnByValue: true,
        expression: "(function(){var n=document.getElementById('omdys-nobranch');return n?(n.hidden?'cache':'MONTRE'):'absent';})()" });
      return q && q.result ? q.result.value : 'absent';
    };
    const attendreMessage = async (vise) => {
      let v = null;
      for (let i = 0; i < 30; i++) { v = await message(); if (v === vise) return v; await attendre(400); }
      return v;
    };

    await pgA.envoyer('Page.bringToFront');
    const a = await attendreMessage('MONTRE');
    log("   onglet ouvert AVANT l'extension → le panneau : " + a);
    if (a !== 'MONTRE') {
      fail.push("page ouverte AVANT l'extension : le panneau aurait dû MONTRER pourquoi il ne voit rien, "
                + "il est resté « " + a + " » — l'utilisateur dys reste devant un panneau vide sans explication");
    }

    /* ⓓ DEVANT LA PAGE D'ACCUEIL, le panneau se TAIT. Une page de l'extension n'a jamais de script de contenu : avant la 0.6.62, le
       panneau y affichait « Cette page ne se recopie pas ici… Recharge-la » — faux, recharger n'y change rien. Le message de ① est
       affiché à cet instant : il doit disparaître quand la page d'accueil passe devant. */
    if (acc) {
      await acc.envoyer('Page.bringToFront');
      const d = await attendreMessage('cache');
      log("   page d'accueil devant → le panneau : " + d);
      if (d !== 'cache') fail.push("page d'accueil devant : le panneau affiche « " + d + " » — il dit « Recharge-la » sur une page de "
        + "l'extension, qui n'aura jamais de script de contenu");
    }

    // ④ un onglet ouvert APRÈS : le script de contenu s'y injecte, le panneau doit se TAIRE
    pgB = await connecter(await onglet(dp, 'about:blank'));
    await pgB.envoyer('Page.enable');
    await pgB.envoyer('Page.navigate', { url: 'http://127.0.0.1:' + portPage + '/' });
    await pgB.envoyer('Page.bringToFront');
    const b = await attendreMessage('cache');
    log("   onglet ouvert APRÈS l'extension → le panneau : " + b);
    if (b !== 'cache') {
      fail.push("onglet ouvert APRÈS l'extension : le panneau aurait dû se TAIRE, il affiche « " + b
                + " » — il crierait au loup sur une page parfaitement branchée");
    }

    /* ⑤ ACTUALISER UNE PAGE LOURDE (10/10/2026, rapport de Rem : le message restait sur YouTube après actualisation).
       Le script de contenu arrive à la FIN du chargement ; le panneau concluait « pas branchée » à 0,9 s et ne redemandait
       plus. Ici : page à 2,5 s de script, chargée dans l'onglet actif ; 8 s plus tard le panneau doit se TAIRE. Vu ROUGE
       sur l'ancien panneau (« MONTRE » à 8 s) avant d'être vu vert. */
    await pgB.envoyer('Page.navigate', { url: 'http://127.0.0.1:' + portPage + '/lourde' });
    await attendre(8000);
    const c = await message();
    log("   page LOURDE actualisée (script à 2,5 s) → le panneau, 8 s après : " + c);
    if (c !== 'cache') {
      fail.push("page LOURDE actualisée : le panneau affiche « " + c + " » alors que la page est branchée — il a conclu "
                + "avant que le script de contenu arrive (fin du chargement) et ne l'a plus revérifié");
    }

    /* ⓒ RECHARGÉE COMME À UNE MISE À JOUR : le MÊME dossier rechargé (même identifiant → onInstalled « update ») ; la page d'accueil ne
       revient pas, et l'extension tourne (une de ses pages s'ouvre et se lit). ⚠️ Mesuré : `chrome.runtime.reload()` ne sert pas ici —
       une extension chargée par le débogueur (Extensions.loadUnpacked) est retirée et ne revient pas (aucun service worker après). */
    if (acc) { try { acc.fermer(); } catch (e) {} acc = null; }
    for (const c of (await liste()).filter(c => c.url === URL_EXT + 'accueil.html')) await fetch('http://127.0.0.1:' + dp + '/json/close/' + c.id);
    try { sw.fermer(); } catch (e) {} sw = null;
    const r1 = await nav.envoyer('Extensions.loadUnpacked', { path: EXT });
    if (!r1 || r1.id !== r0.id) fail.push('rechargement du même dossier : identifiant ' + (r1 && r1.id) + ' au lieu de ' + r0.id + ' (ce ne serait pas une mise à jour)');
    await attendre(3000);
    const revenue = (await liste()).filter(c => c.url === URL_EXT + 'accueil.html');
    const r7 = await fetch('http://127.0.0.1:' + dp + '/json/new?' + encodeURIComponent(URL_EXT + 'aide.html'), { method: 'PUT' });
    const c7 = await r7.json(); const p7 = await connecter(c7.webSocketDebuggerUrl);
    await attendre(1200);
    let vivante = false;
    try { const t7 = await p7.envoyer('Runtime.evaluate', { expression: 'document.title', returnByValue: true }); vivante = /Mode d'emploi/.test((t7.result || {}).value || ''); } catch (e) { vivante = false; }
    try { p7.fermer(); } catch (e) {}
    log('ⓒ rechargée (mise à jour) : ' + revenue.length + " page d'accueil rouverte ; l'extension tourne : " + vivante);
    if (revenue.length || !vivante) fail.push("extension rechargée comme à une mise à jour : " + revenue.length + " page d'accueil rouverte (attendu : 0), "
      + "l'extension tourne : " + vivante);

    if (fail.length) { fail.forEach(f => console.log('  ✗ ' + f)); nettoyer(); process.exit(1); }
    log('');
    log('✓ ORDRE DE CHARGEMENT : page ouverte AVANT → le panneau MONTRE pourquoi il ne voit rien ; onglet ouvert APRÈS → il se tait ; page lourde actualisée → il se tait.');
    log("✓ PAGE D'ACCUEIL : une, à l'installation ; elle montre la barre et l'état épinglé de Chrome ; son bouton ouvre le panneau ; le panneau se tait devant elle ; rien à la mise à jour.");
    nettoyer(); process.exit(0);
  } catch (e) {
    console.log('✗ ORDRE DE CHARGEMENT : ' + ((e && e.message) || e));
    nettoyer(); process.exit(1);
  }
})();
