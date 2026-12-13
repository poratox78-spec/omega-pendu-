#!/usr/bin/env node
/* navigateur_probe.js — LA BATTERIE QUI TOURNE DANS UN VRAI CHROME.
 *
 * POURQUOI CE FICHIER EXISTE (demande de Rem, 2026-08-11) :
 *   « tu ne peux pas savoir si c'est réel sans test en dur dans le navigateur utilisé par
 *     l'utilisateur — je préconise une batterie de tests dans mon Chrome »
 *
 * Il avait raison, et ça nous a coûté une demi-journée. Tous les autres bancs du dépôt extraient la
 * tranche moteur du HTML et la ré-exécutent sous Node avec un bouchon DOM. Ça mesure vite et à
 * l'échelle, mais ça REPRODUIT le démarrage de l'app au lieu de l'OBSERVER — et le jour où le
 * démarrage reproduit est faux, tous les chiffres le sont sans que rien ne le signale :
 *   · `dictee/correcteur.js` (moteur LIVRÉ) n'appelait que `loadSpellerLex()` -> grammaire du
 *     NOMBRE et du GENRE muette ; mes sondes recopiaient ce loader et concluaient « le moteur ne
 *     tire pas » sur des règles simplement pas chargées ;
 *   · le bouchon DOM répondait un `stub` à tout id inconnu, donc la table NOUN_POST était VIDE mais
 *     NON NULLE : la garde « est-elle chargée ? » répondait OUI sur du vide.
 * Ici, rien n'est reproduit : Chrome ouvre `app/omega-pendu.html`, la page se démarre TOUTE SEULE
 * avec ses vrais lexiques, et on lit ce que l'UTILISATEUR verrait — les marques posées dans le DOM.
 *
 * ZÉRO DÉPENDANCE, c'est délibéré (le dépôt n'a pas de package.json) :
 *   serveur statique = `http` de Node · pilotage = CDP brut sur le `WebSocket` natif de Node 22+.
 *
 *   node dictee/navigateur_probe.js            # verbeux
 *   node dictee/navigateur_probe.js --check    # CI : silencieux si vert, sort 1 si rouge
 *   CHROME="/chemin/chrome" node dictee/navigateur_probe.js --tete   # --tete = fenêtre visible
 */
'use strict';
const fs = require('fs'), path = require('path'), http = require('http'), os = require('os');
const { spawn } = require('child_process');
const { eteindreChrome } = require('../extension/cdp_chrome.js');

const RACINE = path.join(__dirname, '..');
const CHECK = process.argv.includes('--check');
const TETE = process.argv.includes('--tete');
const log = (...a) => { if (!CHECK) console.log(...a); };

/* ---------- 1. trouver le Chrome de l'UTILISATEUR ---------- */
function trouverChrome() {
  if (process.env.CHROME && fs.existsSync(process.env.CHROME)) return process.env.CHROME;
  const c = [];
  if (process.platform === 'win32') {
    for (const b of [process.env['PROGRAMFILES'], process.env['PROGRAMFILES(X86)'], process.env['LOCALAPPDATA']])
      if (b) c.push(path.join(b, 'Google', 'Chrome', 'Application', 'chrome.exe'),
                   path.join(b, 'Microsoft', 'Edge', 'Application', 'msedge.exe'));
  } else if (process.platform === 'darwin') {
    c.push('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
           '/Applications/Chromium.app/Contents/MacOS/Chromium');
  } else {
    c.push('/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium',
           '/usr/bin/chromium-browser', '/snap/bin/chromium');
  }
  return c.find(p => { try { return fs.existsSync(p); } catch (e) { return false; } }) || null;
}

/* ---------- 2. servir le dépôt (le moteur charge ses blobs par fetch : file:// ne suffit pas) ---------- */
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.css': 'text/css; charset=utf-8', '.gz': 'application/gzip',
  '.png': 'image/png', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8' };
function servir() {
  return new Promise((res) => {
    const srv = http.createServer((req, rep) => {
      const url = decodeURIComponent((req.url || '/').split('?')[0]);
      const f = path.join(RACINE, url.replace(/^\/+/, ''));
      if (!f.startsWith(RACINE)) { rep.writeHead(403).end(); return; }                 // pas de remontée hors dépôt
      fs.readFile(f, (e, buf) => {
        if (e) { rep.writeHead(404).end('404'); return; }
        rep.writeHead(200, { 'Content-Type': MIME[path.extname(f).toLowerCase()] || 'application/octet-stream',
                             'Cache-Control': 'no-store' });                            // jamais de cache : on teste le build COURANT
        rep.end(buf);
      });
    });
    srv.listen(0, '127.0.0.1', () => res({ srv, port: srv.address().port }));
  });
}

/* ---------- 3. CDP brut ---------- */
function attendre(ms) { return new Promise(r => setTimeout(r, ms)); }
/* ⚠️ PORT DE DÉBOGAGE : choisi par CHROME, pas par nous (corrigé après une CI rouge le 2026-08-11).
   La 1re version calculait `9222 + pid % 500` et attendait 10 s : sur le runner GitHub, Chrome a mis
   plus de 10 s à démarrer → « n'a pas ouvert son port » → CI rouge, alors que le même banc passait
   en local. Et un port calculé peut COLLISIONNER avec un autre processus. La voie canonique :
   `--remote-debugging-port=0` laisse Chrome choisir, et il écrit le port réel dans le fichier
   `DevToolsActivePort` du profil. On lit ce fichier (60 s), puis on interroge le port. */
function lirePortDevTools(profil, ms) {
  const t0 = Date.now(), f = path.join(profil, 'DevToolsActivePort');
  return new Promise((res, rej) => { (function boucle() {
    try { const l = fs.readFileSync(f, 'utf8').split('\n')[0].trim();
      const p = parseInt(l, 10); if (p > 0) return res(p); } catch (e) { /* pas encore écrit */ }
    if (Date.now() - t0 > ms) return rej(new Error('Chrome n\'a pas ouvert son port de débogage (' + ms + ' ms)'));
    setTimeout(boucle, 200); })(); });
}
async function cible(port, url) {                                    // ouvre un onglet, rend son WS
  for (let i = 0; i < 150; i++) {
    try {
      const r = await fetch('http://127.0.0.1:' + port + '/json/new?' + encodeURIComponent(url), { method: 'PUT' });
      if (r.ok) return (await r.json()).webSocketDebuggerUrl;
    } catch (e) { /* Chrome pas encore prêt */ }
    await attendre(200);
  }
  throw new Error('le port de débogage ne répond pas');
}
function connecter(ws) {
  return new Promise((res, rej) => {
    const s = new WebSocket(ws); let id = 0; const attente = new Map();
    s.onopen = () => res({
      envoyer(method, params) {
        return new Promise((ok, ko) => { const n = ++id; attente.set(n, { ok, ko });
          s.send(JSON.stringify({ id: n, method, params: params || {} })); });
      },
      fermer() { try { s.close(); } catch (e) {} },
    });
    s.onerror = (e) => rej(new Error('WebSocket CDP : ' + (e.message || 'échec')));
    s.onmessage = (m) => { const d = JSON.parse(m.data); const a = attente.get(d.id);
      if (!a) return; attente.delete(d.id);
      d.error ? a.ko(new Error(d.error.message)) : a.ok(d.result); };
  });
}

/* ---------- 4. LA BATTERIE — ce que l'utilisateur VOIT dans la page ----------
 * `attendu`  : remplacements qui doivent être COCHÉS (classe vdc-on = appliqué par défaut)
 * `interdit` : remplacements qui ne doivent PAS apparaître
 * `rien`     : la phrase est correcte -> aucune correction cochée
 */
const CAS = [
  // ① le moteur est-il VRAIMENT équipé ? on teste un COMPORTEMENT, pas une présence de table.
  //    Ces deux-là ne passent que si NOUN_POST est chargé — le trou qui a rendu le moteur livré muet.
  { txt: 'je vais bien tu viens demain', rien: true, pourquoi: 'point final MANQUANT proposé en orange : marque d’insertion, texte intact' },
  { txt: 'est-ce que tu viens demain', rien: true, pourquoi: '« ? » MANQUANT proposé en orange : marque d’insertion, texte intact' },
  { txt: 'est-ce que tu viens demain', rien: true, appliquer: 'est-ce que tu viens demain ?', pourquoi: 'le « ? » proposé s’APPLIQUE depuis la carte (chemin complet)' },
  { txt: 'je vais bien tu viens demain', rien: true, appliquer: 'je vais bien tu viens demain.', pourquoi: 'le point final proposé s’APPLIQUE depuis la carte' },
  /* ⭐ INVERSION SANS TRAIT D'UNION (02/09/2026, rapport de Rem : « la ponctuation ne marche pas en forme
     interrogative »). Le scripteur dys n'écrit pas le trait d'union : « veux tu », « qu'allons nous ».
     Avant : aucune question vue, et le correcteur proposait un POINT au bout. Gardé : le « ? » est proposé,
     et le point ne l'est PAS. */
  { txt: 'veux tu venir demain', rien: true, propose: ' ?', pourquoi: 'inversion sans trait d’union : le « ? » est proposé' },
  { txt: "qu'allons nous faire demain", rien: true, propose: ' ?', pourquoi: '« qu’ » + inversion sans trait : « ? » proposé, pas un point' },
  { txt: 'est ce que tu viens demain', rien: true, propose: ' ?', pourquoi: '« est ce que » sans trait d’union' },
  { txt: 'je pense tu as raison', rien: true, propose: '.', pourquoi: 'CONTRE-GARDE : « pense tu » ne s’accorde pas, ce n’est pas une question → point final' },
  /* ⭐ ACCORD VERBE À VÉRIFIER — LA RELATIVE EN « qui » (03/09/2026, mesuré dans Chrome sur le corpus dys : +1 juste,
     −10 inutiles, 0 fausse). Le sujet du verbe après une relative est l'ANTÉCÉDENT, pas le dernier nom de la relative.
     Gardé ici comme COMPORTEMENT (Rem : « il me faut des exemples réels testés dans le vrai moteur dans Chrome »). */
  { txt: 'les villages qui composent la commune sont petits', rien: true, orangeInterdit: 'sont', pourquoi: 'antécédent « villages » : « sont » est juste, plus d’orange « est »' },
  { txt: 'un groupe de chercheurs qui traquent des trésors', rien: true, orangeInterdit: 'traquent', pourquoi: '« de chercheurs » lu pluriel : « traquent » est juste' },
  /* LE PARSEUR DE SUJET D'ABORD (03/09/2026) : le GN sujet trouvé par la règle rouge fait taire les voisins et la fausse inversion. */
  { txt: 'le taux de mortalité est plus élevé sur ce territoire', rien: true, orangeInterdit: 'est', pourquoi: 'sujet « le taux » (complément « de mortalité » enjambé) : « est » est juste' },
  /* ⭐ « et » → « est » : CINQ GARDES (08/09/2026, mesuré dans Chrome puis sur 16 048 textes alignés et
     14 450 phrases UD — la branche « sujet nominal » tirait 14 + 7 fois, TOUJOURS sur du français correct.
     G1 l'« adjectif » suivi d'un NOM ou d'un déterminant élidé = coordination de groupes nominaux ·
     G2 une capitale après « et » = nom propre · G3 « X et demi » est figé · G4 une préposition avant le
     déterminant ⇒ complément, pas sujet · G5 « c » NU n'est pas un pronom (« C++ », « av. J.-C. »).
     Coût mesuré : 0 correction juste perdue. Gardé comme COMPORTEMENT. */
  { txt: 'le fondateur et premier directeur du Centre', rien: true, orangeInterdit: 'et', pourquoi: 'G1 : « premier directeur » est un groupe nominal coordonné, pas un attribut' },
  { txt: 'un mois et demi de siège', rien: true, orangeInterdit: 'et', pourquoi: 'G3 : « X et demi » est une expression figée' },
  { txt: 'C++ et bien d\'autres langages', rien: true, orangeInterdit: 'et', pourquoi: 'G5 : le « C » de C++ n\'est pas le « c\' » de « c\'est »' },
  /* ⭐ PARTICIPE + AVOIR : la moitié qui MARCHE n'avait aucune garde de comportement (vérification
     du 08/09/2026, demandée par Rem). Le silence sur « elles ont mangés » est réel et assumé — il n'est
     PAS gardé ici, pour qu'une règle future ne trouve pas la porte fermée. Ce qui est gardé, c'est ce
     qui tire déjà : sans ces trois lignes, `rule_pp_avoir_cod` et `rule_pp_avoir_dont` pouvaient
     s'éteindre sans faire rougir personne dans le vrai moteur. */
  /* ⭐ CONSONNES SIMPLIFIÉES QUI POLLUENT LE LEXIQUE (09/09/2026, cas rapporté par Rem).
     « je suis à la boure » : le moteur ne corrigeait PAS « boure » et proposait « la »→« le » — il ne
     ratait pas la faute, il en FABRIQUAIT une autre à côté. Cause : `boure` EST au lexique (0,006/M)
     face à `bourre` (2,943/M). Liste CLOSE de 27 non-mots, triée à la main comme _AFIX_MIN,
     minuscules seulement, 0 occurrence sur les 14 450 phrases d'UD. La 4e garde ci-dessous est la
     PREUVE que la fausse correction disparaît avec la vraie. */
  { txt: 'je suis à la boure.', corrigeAttendu: ['boure', 'bourre'], pourquoi: 'le mot pollueur est corrigé, alors qu’il était « valide » au lexique' },
  { txt: 'je suis à la boure.', rien: false, orangeInterdit: 'la', pourquoi: 'CONTRE-GARDE : plus de fausse correction sur le déterminant — c’est tout l’objet du chantier' },
  { txt: 'le comandant a donné l’ordre.', corrigeAttendu: ['comandant', 'commandant'], pourquoi: 'même famille, nom' },
  { txt: 'Les fruits que la voisine a cueillis sentent très bon.', rien: true, pourquoi: 'arbitre du juge (liste n° 334) : l’orange « sente » se tait dans le vrai navigateur' },
  { txt: 'la pane du marteau frappe le clou.', rien: true, orangeInterdit: 'pane', pourquoi: 'CONTRE-GARDE : « pane » est un VRAI mot (partie du marteau) — écarté du tri à la main ; « la pane du moteur », le juge propose panne, en orange' },
  { txt: 'je suis à la bourre.', rien: true, pourquoi: 'CONTRE-GARDE : la phrase juste reste muette' },
  /* ⭐ liste n° 667 (23/11/2026) : 30 formes SANS ACCENT de plus dans la table des formes nues. Ce sont des entrées parasites du
     dictionnaire à côté d'une sœur accentuée au moins 50 fois plus fréquente : le correcteur les croyait justes et se taisait.
     Recensement : 95 formes de ce genre, 71 muettes au produit ; gardées, celles qui ne sont pas une forme de Morphalou (ni verbe
     conjugué, ni graphie de 1990) et qui n'ont qu'une accentuation possible, plus 8 infinitifs. 0 occurrence dans le français correct. */
  { txt: 'elle va à la bibliotheque du quartier.', corrigeAttendu: ['bibliotheque', 'bibliothèque'], pourquoi: 'liste 667 : la forme sans accent était « valide » au lexique' },
  { txt: 'il faut secher le linge dehors.', corrigeAttendu: ['secher', 'sécher'], pourquoi: 'liste 667 : même chose pour un infinitif' },
  { txt: 'elle essaie de reparé son vélo.', corrigeAttendu: ['reparé', 'réparer'], pourquoi: 'liste 667 : l’infinitif rendu par « é pour er » passe par la table — plus « reparer »' },
  { txt: 'il faut sécher le linge dehors.', rien: true, pourquoi: 'CONTRE-GARDE : la phrase juste reste muette' },
  /* ⭐ « NOUS SOMME » → SOMMONS (10/09/2026, cas de Rem) : la règle de personne conjuguait le lemme qu'elle lisait, *sommer*,
     et écrivait en ROUGE un mot que personne n'a voulu. Deux gardes de fond : rule_aux_misspell exige le nombre pour
     nous/vous ; rule_sujet_flexion s'abstient quand sa cible est RARE et l'écrit à une lettre d'un auxiliaire long. */
  { txt: 'nous somme très contents.', corrigeAttendu: ['somme', 'sommes'], pourquoi: '« sommes » (être, 433/M), plus jamais « sommons » (0,02/M)' },
  { txt: 'nous somme arrivés hier.', corrigeAttendu: ['somme', 'sommes'], pourquoi: 'même chose devant un participe' },
  { txt: 'nous vont au parc.', corrigeAttendu: ['vont', 'allons'], pourquoi: 'TÉMOIN : « vont » est à une lettre de « sont », mais allons (512/M) n’est pas rare — la garde ne le mange pas' },
  { txt: 'vous somme très contents.', corrigeAttendu: ['somme', 'êtes'], pourquoi: '⭐ 12/09 (cas de Rem) : une lettre d’un auxiliaire long → cet auxiliaire conjugué pour « vous », plus de silence (ni « sommez »)' },
  { txt: 'vous sommes contents.', corrigeAttendu: ['sommes', 'êtes'], pourquoi: '⭐ 12/09 (cas de Rem) : sujet-verbe côte à côte — le lemme rare « sommer » s’efface devant « être »' },
  { txt: 'ils somme là depuis midi.', corrigeAttendu: ['somme', 'sont'], pourquoi: '⭐ 12/09 (audit des abstentions) : lemme rare à une lettre de « sommes » → l’auxiliaire conjugué, plus « somment » (rouge faux)' },
  { txt: 'il somme les gens de partir.', rien: true, pourquoi: 'CONTRE-GARDE : sommer, 3e du singulier, accordé — le vrai verbe rare reste muet' },
  /* ⭐ BON LEMME, MAUVAISE FLEXION — lot 2 (12/09/2026) : le participe rendu par -er → -é est ACCORDÉ quand le contexte le permet
     (l'accord du participe est relu sur la forme corrigée, un pas) ; « été » après avoir, « il » devant « sont », nom sans -s
     derrière un déterminant pluriel, clitique « les » avant avoir, « très » entre l'auxiliaire et le participe. */
  { txt: 'mon chien les a garder toute la nuit.', corrigeAttendu: ['garder', 'gardés'], pourquoi: 'clitique COD « les » avant avoir → pluriel' },
  { txt: 'ils ont été fâcher par leurs voisins.', corrigeAttendu: ['fâcher', 'fâchés'], pourquoi: '« été » après « ont » : le sujet est celui d’avoir' },
  { txt: 'il sont énerver par le bruit.', corrigeAttendu: ['énerver', 'énervés'], pourquoi: '« il sont » : le -s du pronom est tombé, l’auxiliaire audible est fiable' },
  { txt: 'ces outil agricole sont ranger dans la grange.', corrigeAttendu: ['ranger', 'rangés'], pourquoi: 'déterminant pluriel + auxiliaire pluriel : le nom a perdu son -s' },
  { txt: 'tout ces produits sont rejeter dans les nappes.', corrigeAttendu: ['rejeter', 'rejetés'], pourquoi: 'auxiliaire pluriel audible' },
  { txt: 'Cette chanson a était chanter par un enfant.', corrigeAttendu: ['chanter', 'chantée'], pourquoi: '« a était » = a été : le sujet féminin est avant l’auxiliaire avoir' },
  { txt: 'elle a été raconter hier.', corrigeAttendu: ['raconter', 'racontée'], pourquoi: '« a été » : pronom sujet féminin avant avoir' },
  { txt: 'je les ai vus hier.', rien: true, pourquoi: 'CONTRE-GARDE : accord déjà fait' },
  { txt: 'il les a fait venir.', rien: true, pourquoi: 'CONTRE-GARDE : causatif « fait » + infinitif, invariable' },
  { txt: 'Quand les as-tu achetées, ces belles pommes ?', rien: true, pourquoi: 'CONTRE-GARDE : « tu » inversé n’est pas le participe de taire' },
  { txt: 'ceux qui sont dégoûtés du système partent.', rien: true, pourquoi: 'CONTRE-GARDE : « du système » est un complément, pas le sujet — l’orange « part » du produit seul est éteint (garde Python portée)' },
  { txt: 'La température la plus froide a été enregistrée hier.', rien: true, pourquoi: 'CONTRE-GARDE : tête superlative « la plus froide » — pas un nom, pas d’orange « enregistré » (UD 2134)' },
  /* ⚠️ FP de la 0.6.25, réparé le 12/09 : l'ouverture de la couverture (pronom sujet + case exacte) exige un pronom ADJACENT — sinon un NOM homographe de verbe passait pour un verbe. */
  { txt: 'nous mangeames la soupe.', interdit: ['soupons'], pourquoi: '« soupe » est un NOM : le pronom sujet n’est pas adjacent, les gardes nom/adjectif restent' },
  { txt: 'nous finis la course.', corrigeAttendu: ['finis', 'finissons'], pourquoi: 'CONTRE-GARDE : pronom ADJACENT → la personne est corrigée' },
  /* ⭐ RÈGLE NEUVE (12/09/2026), orange : accord SURNUMÉRAIRE du participe après avoir — témoin d'invariabilité APRÈS, jamais d'antécédent avant. */
  { txt: 'Boeing a signés un contrat hier.', corrigeAttendu: ['signés', 'signé'], pourquoi: 'COD qui SUIT le participe → invariable (orange)' },
  { txt: 'La France a réussie à se placer.', corrigeAttendu: ['réussie', 'réussi'], pourquoi: 'à + infinitif pronominal → invariable (orange)' },
  { txt: 'Je les ai vues la semaine dernière.', rien: true, pourquoi: 'CONTRE-GARDE : clitique COD « les » avant l’auxiliaire, et « la semaine » est un complément de temps → accord JUSTE' },
  { txt: 'Il l’a aidée à partir.', rien: true, pourquoi: 'CONTRE-GARDE : COD élidé « l’ » → accord JUSTE' },
  /* ⚠️ FP rouge du lot 2 (0.6.23), réparé le 12/09 : le genre de « les » est inconnaissable — jamais toucher un participe déjà pluriel, garder le genre écrit. */
  { txt: 'elle les a mangées hier.', rien: true, pourquoi: '« mangées » est déjà pluriel : plus de *mangés*' },
  { txt: 'il les a léchée.', corrigeAttendu: ['léchée', 'léchées'], pourquoi: 'singulier écrit au féminin → pluriel FÉMININ, pas *léchés*' },
  /* ⭐ ce/se + auxiliaire (12/09/2026, audit des abstentions) : un PARTICIPE ne suit jamais « ce sont » — il suit « se sont ». */
  { txt: 'ils ce sont déroulés hier.', corrigeAttendu: ['ce', 'se'], pourquoi: 'participe après l’auxiliaire + sujet pronom → pronominal (orange)' },
  { txt: 'les faits ce sont déroulés hier.', corrigeAttendu: ['ce', 'se'], pourquoi: 'même structure, sujet NOMINAL' },
  { txt: 'ce sont des amis de longue date.', rien: true, pourquoi: 'CONTRE-GARDE : groupe nominal après « sont » → « ce » reste' },
  { txt: 'ce sont eux qui décident.', rien: true, pourquoi: 'CONTRE-GARDE : pronom fort → « ce » reste' },
  { txt: 'je somme le témoin de parler.', rien: true, pourquoi: 'CONTRE-GARDE : sommer, 1re du singulier, accordé' },
  /* ⭐ « DESERT » → DESSERT (11/09/2026) : la route double-consonne ne cédait qu'au CIRCONFLEXE ; désert (aigu, nom, 23,8/M)
     attendait derrière. La garde cède aussi à l'aigu/grave quand le rival n'est PAS verbal — jette/jeté reste au contexte. */
  { txt: 'une oasis dans un desert de béton.', corrigeAttendu: ['desert', 'désert'], pourquoi: 'l’accent aigu rival est un NOM : il gagne sur le doublement (plus de « dessert »)' },
  { txt: 'il jete la balle.', corrigeAttendu: ['jete', 'jette'], pourquoi: 'CONTRE-GARDE : le rival « jeté » est VERBAL — la garde ne s’applique pas, le doublement reste (gold ×5)' },
  { txt: 'les batons sont là.', corrigeAttendu: ['batons', 'bâtons'], pourquoi: 'CONTRE-GARDE : le circonflexe, garde d’origine, tient toujours' },
  { txt: 'le dessert est bon.', rien: true, pourquoi: 'CONTRE-GARDE : le vrai « dessert » reste muet' },
  { txt: 'la guere est finie.', corrigeAttendu: ['guere', 'guerre'], pourquoi: 'CONTRE-GARDE : le rival « guère » est non verbal mais 20× moins fréquent que « guerre » (gold dys ×2) — le doublement garde la main' },
  /* ⭐ « LES FLEURS SONT FANÉ » → fanés (11/09/2026) : l'orange « accord participe à vérifier » ne lisait le genre que sur un
     elles/ils LITTÉRAL et retombait au masculin — une proposition fausse sur une vraie faute, là où la grammaire se tait.
     Elle demande désormais le genre au parseur de sujet (_npSubject). Mesuré avant/après dans Chrome sur 18 phrases :
     2 changent (fanés → fanées), rien d'autre. */
  { txt: 'les fleurs sont fané.', corrigeAttendu: ['fané', 'fanées'], pourquoi: 'le sujet nominal est féminin : fanées, plus « fanés »' },
  { txt: 'les fleurs du jardin sont fané.', corrigeAttendu: ['fané', 'fanées'], pourquoi: 'le parseur saute le PP « du jardin » : le nom-tête est fleurs' },
  { txt: 'les enfants sont fatigué.', corrigeAttendu: ['fatigué', 'fatigués'], pourquoi: 'CONTRE-GARDE : sujet masculin, rien ne change' },
  { txt: 'les amis de Marie sont fatigué.', corrigeAttendu: ['fatigué', 'fatigués'], pourquoi: 'CONTRE-GARDE : le nom-tête est « amis » (m), pas le prénom du PP' },
  { txt: 'les fleurs sont fanées.', rien: true, pourquoi: 'CONTRE-GARDE : la phrase juste reste muette' },
  /* ⭐ « ET » → « EST » sur du texte CORRECT (11/09/2026) : 12 des 14 cas frgec étaient déjà réparés (G1–G4 du 08/09) ; les deux
     restants ont chacun une cause structurelle — déterminant PLURIEL (G6), sujet INVERSÉ dans une proposition qui porte
     déjà ses verbes (G7). Les contre-gardes tiennent le rappel : le cas nu « il et content » reste rouge. */
  { txt: 'des ouvriers et marins travaillent ici.', rien: true, pourquoi: 'G6 : déterminant pluriel, « est » y est impossible' },
  { txt: 'ils prirent la fuite dit on et se dispersèrent.', rien: true, pourquoi: 'G7 : « on » inversé, la proposition porte déjà ses verbes' },
  { txt: 'ce chien et gentil.', corrigeAttendu: ['et', 'est'], pourquoi: 'CONTRE-GARDE : le cas nominal singulier reste rouge' },
  { txt: 'il et content.', corrigeAttendu: ['et', 'est'], pourquoi: 'CONTRE-GARDE : le cas pronom nu reste rouge' },
  { txt: 'mon frère il et gentil.', corrigeAttendu: ['et', 'est'], pourquoi: 'CONTRE-GARDE : pronom de reprise, aucun verbe conjugué dans la proposition' },
  /* ⭐ TROIS FAMILLES DE ROUGES SUR TEXTE CORRECT (tri frgec relu cas par cas, 11/09/2026) : noms INVARIABLES en -s après « son »,
     adverbe/adjectif/numéral intercalé après « leur(s) », participe AUSSI présent après « on ». Les contre-gardes tiennent le
     rappel : les cas où le moteur avait raison contre un gold sous-corrigé restent rouges. */
  { txt: 'des paysages animés où son sens de la composition étonne.', rien: true, pourquoi: '« sens » est un nom invariable : possessif, plus « sont »' },
  { txt: 'quelques mois avant son décès.', rien: true, pourquoi: '« décès » : le singulier « décè » n’existe pas, le -s n’est pas un pluriel' },
  { txt: 'les enfants son partis.', corrigeAttendu: ['son', 'sont'], pourquoi: 'CONTRE-GARDE : participe pluriel après sujet pluriel, le rouge reste' },
  { txt: 'il est à ce jour leur plus grand succès.', rien: true, pourquoi: '« plus » est un adverbe, le nom est « succès » (invariable) : « leur » est juste' },
  { txt: 'malgré leur très grande efficacité.', rien: true, pourquoi: 'adverbe + adjectif sautés, le nom « efficacité » est singulier' },
  { txt: 'les joueurs ont leurs huit cartes en main.', rien: true, pourquoi: 'un numéral impose le pluriel : « leurs » est juste' },
  { txt: 'ils défendent leur amis.', corrigeAttendu: ['leur', 'leurs'], pourquoi: 'CONTRE-GARDE : nom pluriel direct, le rouge reste' },
  { txt: 'comme on dit en Abitibi.', rien: true, pourquoi: '« dit » est aussi un présent : sans sujet pluriel, plus « ont »' },
  { txt: 'ces tortues on été découvertes au Cambodge.', corrigeAttendu: ['on', 'ont'], pourquoi: 'CONTRE-GARDE : « été » n’est qu’un participe, le rouge reste' },
  { txt: 'les Sumériens on occupés la région.', corrigeAttendu: ['on', 'ont'], pourquoi: 'CONTRE-GARDE : « occupés » n’est pas un présent (« occupes » ≠ « occupés », accent-exact) — perdu puis rendu' },
  { txt: 'ils y font leurs premiers moie au service.', orangeInterdit: 'leurs', pourquoi: 'l’adjectif « premiers » porte le pluriel : « leurs » est juste, même si le nom est un non-mot' },
  { txt: 'ils peuvent parfaire leur français.', rien: true, pourquoi: '« français » finit par -s mais est invariable (« françai » n’existe pas) : « leur » est juste' },
  /* ⭐ RESTES DU TRI FRGEC, lot 1 (11/09/2026) : le parseur de sujet lisait « Mars », « Denis », « Rosa » comme des PRÉNOMS NUS (ils sont
     dans la table) et « ont » devenait « a » ; « le maçons ont » (déterminant singulier + nom pluriel) ; « La vérité éclate et Georges est »
     (verbe manqué par le tagger dans la zone sujet). `interdit` = la forme fausse ne doit pas apparaître dans le texte corrigé. */
  { txt: 'Les élections de Mars ont reconduit la majorité.', interdit: ['mars a reconduit'], pourquoi: '« de Mars » : un prénom derrière une préposition n’est pas un sujet nu' },
  { txt: 'Les Denis ont personnifié des personnages.', interdit: ['denis a '], pourquoi: '« Les Denis » : nom de famille derrière un déterminant, pluriel' },
  { txt: 'les frères Di Rosa ont créé le musée.', interdit: ['rosa a '], pourquoi: '« Di Rosa » : nom composé, pas un prénom nu' },
  { txt: 'le maçons ont du mal à élever les murs.', interdit: ['maçons a ', 'maçon ont', 'maçon a '], pourquoi: 'déterminant singulier + nom pluriel + verbe pluriel : c’est « le » qui est faux — ni le nom ni le verbe ne bougent (cohérence des deux règles)' },
  { txt: 'la vérité éclate et Georges est partagé.', interdit: ['georges sont'], pourquoi: '« éclate » est un verbe manqué par le tagger : pas une coordination de sujets' },
  { txt: 'Marie est venu hier.', corrigeAttendu: ['venu', 'venue'], pourquoi: 'CONTRE-GARDE : le prénom NU reste un sujet' },
  { txt: 'la vérité et la justice est importante.', corrigeAttendu: ['est', 'sont'], pourquoi: 'CONTRE-GARDE : la coordination de deux GN reste accordée' },
  /* ⭐ RESTES DU TRI FRGEC, lot 2 (11/09/2026) : ce qui SUIT le verbe témoigne du nombre du vrai sujet (attribut, participe, sujet postposé), le
     pronom élidé (« lorsqu'il sont »), « et » entre deux nombres, la relative dont le participe contredit l'antécédent proche, le collectif.
     Différentiel de la sonde : 0 correction perdue. `interdit` = la forme fausse ne doit pas apparaître dans le texte corrigé. */
  { txt: 'Les impudents est le premier roman de Marguerite Duras.', interdit: ['impudents sont'], pourquoi: 'titre + attribut singulier : « est » reste' },
  { txt: 'Nos années sauvages est un film hongkongais.', interdit: ['sauvages sont'], pourquoi: 'titre + attribut singulier' },
  { txt: 'Chaque année sont organisés des milliers de festivals.', interdit: ['année est'], pourquoi: 'sujet postposé « des milliers » : « sont » reste' },
  { txt: 'Entre 2006 et 2016 sont parues des publications.', interdit: ['est parues'], pourquoi: '« et » entre deux nombres : pas une coordination de verbes' },
  { txt: 'La solitude, la mélancolie, la passion pour sa ville natale sont des thèmes omniprésents.', interdit: ['natale est'], pourquoi: 'énumération + attribut pluriel : « sont » reste' },
  { txt: 'Cette volonté est la raison de nombreuses lois concernant la sexualité qui sont faites pour retirer toute animosité.', interdit: ['qui est faites'], pourquoi: 'le participe « faites » contredit l’antécédent proche : « sont » reste' },
  { txt: 'La grande majorité des films dans lesquels il joue entre 1946 et 1958 sont des films de genre.', interdit: ['est des films'], pourquoi: 'nombres coordonnés + attribut pluriel' },
  { txt: 'Une importante communauté d’expatriés sont également présents.', interdit: ['expatriés est'], pourquoi: 'collectif « communauté de » : accord de sens' },
  { txt: 'Elles est formée par l’ensemble des bractées florales.', interdit: ['elles sont formée'], pourquoi: 'pronom pluriel + « est » + participe singulier : jamais corrigé à moitié — le verbe ET le participe suivent le pronom (« Elles sont formées », rouges rendus depuis la 0.6.16 ; vérifié dans Chrome le 12/09)' },
  /* ⭐ BOUT DE CHAÎNE (11/09/2026) : une orange propose l'état final quand une règle rouge tombe dans l'empan de sa suggestion
     appliquée seule — +25 propositions justes mesurées sur 1 798 textes, l'orange reste une proposition. */
  { txt: 'il àfinit son travail.', corrigeAttendu: ['àfinit', 'a fini'], pourquoi: 'orange « a finit » + rouge participe après avoir → « a fini » proposé d’un coup' },
  { txt: 'les municipalitês ont voté.', corrigeAttendu: ['municipalitês', 'municipalités'], pourquoi: 'orange « municipalité » + rouge accord pluriel → « municipalités »' },
  { txt: 'une cartoucheris a ouvert.', corrigeAttendu: ['cartoucheris', 'cartoucherie'], pourquoi: 'orange « cartoucheries » + rouge accord singulier → « cartoucherie »' },
  /* ⭐ BOUT DE CHAÎNE orthographe → orange (12/09/2026) : les règles orange lisaient le mot BRUT — sur « réusie », le speller proposait
     « réussie » et l'accord du participe n'était jamais consulté. Une correction d'orthographe dont la suggestion fait parler une règle
     orange devient une orange à l'état final. Mesuré dans Chrome : 1 798 textes dys, 9 justes gagnées / 1 perdue ; 2 500 phrases
     correctes, 638 marques avant et après. Phrases inventées sur la structure des cas réels. */
  { txt: 'Elle a aprise la leçon par cœur.', corrigeAttendu: ['aprise', 'appris'], pourquoi: 'orthographe « apprise » + accord en trop du participe après avoir → « appris » (le cas de la règle de la 0.6.27)' },
  { txt: 'Elle s’est marriée à vingt ans.', corrigeAttendu: ['marriée', 'mariée'], pourquoi: 'orthographe « marié » + accord du participe pronominal → « mariée »' },
  { txt: 'Le vélo ne voulant plus avansé, il est descendu.', corrigeAttendu: ['avansé', 'avancer'], pourquoi: 'orthographe « avancé » + infinitif après « voulant » → « avancer »' },
  { txt: 'Les élèves ne chanteron pas ce soir.', corrigeAttendu: ['chanteron', 'chanteront'], pourquoi: 'orthographe « chanterons » + accord au sujet nominal → « chanteront »' },
  { txt: 'Nous avons réusi notre examen.', corrigeAttendu: ['réusi', 'réussi'], pourquoi: 'CONTRE-GARDE : l’orthographe rend déjà la bonne forme, la chaîne ne la change pas' },
  /* ⭐ AUXILIAIRE MANQUANT après je (12/09/2026) : « je » + participe en -é n'existe pas — orange sur le pronom, décision avoir/être de rJest. */
  { txt: 'Hier je noté le numéro.', corrigeAttendu: ['je', "j'ai"], pourquoi: 'auxiliaire tombé : « j’ai noté » proposé en orange' },
  { txt: 'Quand je retourné à la maison, il pleuvait.', corrigeAttendu: ['je', 'je suis'], pourquoi: 'verbe de mouvement sans objet : « je suis » proposé' },
  { txt: 'Ai-je noté le numéro ?', orangeInterdit: 'je', pourquoi: 'CONTRE-GARDE : inversion « ai-je », rien ne manque' },
  { txt: 'Demain je noté le numéro.', orangeInterdit: 'je', corrigeAttendu: ['noté', 'noterai'], pourquoi: 'CONTRE-GARDE : marqueur de futur → « noterai » (rouge), pas « j’ai »' },
  /* ⭐ LE LEXIQUE ACCEPTAIT LA FAUTE (13/09/2026, muets du pipeline) : « tré » et « quit » sont au lexique du speller (pollution, 0 en
     minuscules sur l'UD) → liste fermée ; « dan » est un mot et un prénom → seulement devant un déterminant, orange devant le/la/les/l'. */
  { txt: 'Léa est tré contente.', corrigeAttendu: ['tré', 'très'], pourquoi: '« tré » n’est pas un mot : très' },
  { txt: 'Les rondelles quit forment la chaîne.', corrigeAttendu: ['quit', 'qui'], pourquoi: '« quit » n’est pas un mot français : qui' },
  { txt: 'Il finit sa vie dan une maison.', corrigeAttendu: ['dan', 'dans'], pourquoi: '« dan » + une → dans (flag)' },
  { txt: 'Il reste dan le jardin.', corrigeAttendu: ['dan', 'dans'], pourquoi: '« dan » + le → dans proposé (orange : « dan le regarde » peut être Dan)' },
  { txt: 'Il est ceinture noire troisième dan.', rien: true, orangeInterdit: 'dan', pourquoi: 'CONTRE-GARDE : grade de judo, rien derrière' },
  /* ⭐ LA NÉGATION SAUTÉE (13/09/2026) : « ne peu » suivi de pas/plus… n'existe pas — le sujet se lit par-dessus « ne ». */
  { txt: 'Le moteur ne peu plus tourner.', corrigeAttendu: ['peu', 'peut'], pourquoi: '« ne peu plus » : pouvoir, 3e personne' },
  { txt: 'Il ne mange que peu de pain.', rien: true, pourquoi: 'CONTRE-GARDE : « ne … que peu », l’adverbe' },
  /* ⚠️ FP ROUGE « je ne peux pas » → *puis* (08/09 → 13/09/2026) : la table n'a qu'une forme par case ; les variantes comptent. */
  { txt: 'Je ne peux pas.', rien: true, pourquoi: '« peux » est une 1re personne : jamais *puis*' },
  { txt: 'Je rayerais volontiers cette ligne.', rien: true, pourquoi: '« rayerais » et « raierais » : deux graphies de la même case' },
  /* ⭐ « QUI ON » + NON-VERBE (13/09/2026) : « qui » est déjà sujet ; la fusion « qu'on » était appliquée par défaut devant un nom. */
  { txt: 'Les pays qui on un port sont au sud.', corrigeAttendu: ['on', 'ont'], interdit: ["qu'on un"], pourquoi: '« qui on » + déterminant → qui ont, jamais « qu’on un »' },
  { txt: 'Le film qui on voit est long.', interdit: ['qui ont voit'], pourquoi: 'CONTRE-GARDE : « qui on » + verbe conjugué → qu’on, pas « ont »' },
  /* ⭐ MUETS, lot 2 (13/09/2026) : tous → tout (trois cadres étroits), en vacance → vacances, « c'est » + nom pluriel → ces/ses (orange). */
  /* ⭐ 29/09/2026 — élision fusionnée : « s' » ne précède jamais « éte » ; « jen » après un déterminant est « gens ». */
  { txt: 'Il aime séte maison.', interdit: ["s'éte"], pourquoi: 'plus de rouge faux « s’éte » : « s’ » ne précède que être, il(s), en' },
  { txt: 'Ces jen sont drôles.', interdit: ["j'en"], pourquoi: '« jen » après un déterminant est un nom (gens), pas « j’en »' },
  /* ⭐ 29/09/2026 — mot ÉLIDÉ inconnu : la forme élidée ne recevait RIEN ; elle reçoit le mot en orange, comme la forme nue. */
  { txt: "Il est allé à l'aupital hier.", corrigeAttendu: ["l'aupital", "l'hôpital"], pourquoi: 'reste inconnu après l’apostrophe : orange, préfixe gardé' },
  { txt: "La cité de L'Atalaya est belle.", rien: true, pourquoi: 'majuscule : nom propre possible, comme la forme nue — rien d’appliqué' },
  /* ⭐ 29/09/2026 — et/est : sujet nominal + « et » + participe → « est » (orange) ; « est voilà » → « et ». */
  { txt: 'Le chat et parti ce matin.', corrigeAttendu: ['et', 'est'], pourquoi: 'sujet nominal + participe, aucun autre verbe : « est »' },
  { txt: "Il est tombé dans l'eau est voilà.", corrigeAttendu: ['est', 'et'], pourquoi: '« est voilà » n’existe pas' },
  { txt: 'Un ami et associé de longue date.', interdit: ['est'], pourquoi: '« associé » est ici un nom : deux noms coordonnés' },
  /* ⭐ 29/09/2026 — « a + INFINITIF » : là où « a » ne peut pas être l'auxiliaire, c'est « à » (orange) et l'infinitif reste. */
  { txt: "Tu n'as pas a te plaindre.", corrigeAttendu: ['a', 'à'], pourquoi: 'négation avant « a » : l’auxiliaire la précède toujours' },
  { txt: 'Elle continu a avancer.', corrigeAttendu: ['a', 'à'], interdit: ['avancé'], pourquoi: 'sujet + verbe (mal écrit) : la place du verbe est prise, « a » est « à »' },
  { txt: 'Elle a de la peine a chanter.', corrigeAttendu: ['a', 'à'], interdit: ['chanté'], pourquoi: '« avoir de la peine à » + infinitif' },
  { txt: 'On a oublier la clé.', corrigeAttendu: ['oublier', 'oublié'], pourquoi: '« a » juste après son sujet : l’auxiliaire, le participe reste rouge' },
  { txt: 'Tous le monde était content.', corrigeAttendu: ['Tous', 'Tout'], pourquoi: '« tous le monde » : tout' },
  { txt: 'Ils ont tous le droit de venir.', rien: true, pourquoi: 'CONTRE-GARDE : quantifieur flottant' },
  { txt: 'Il part en vacance demain.', corrigeAttendu: ['vacance', 'vacances'], pourquoi: '« en vacance » : vacances' },
  { txt: 'C’est chiens sont âgés de trois ans.', corrigeAttendu: ["C'est", 'Ces'], pourquoi: '« c’est » + nom pluriel + verbe pluriel → ces (orange)' },
  /* ⭐ MOTS SOULIGNÉS SANS SUGGESTION, lot 1 (13/09/2026) : repli phonétique (variantes -er/-é/-ez + mots rares) quand rien d'autre ne propose. */
  { txt: 'Il vit dans une grande sosiéter.', corrigeAttendu: ['sosiéter', 'société'], pourquoi: 'mot inconnu : « sosiéter » sonne « société »' },
  { txt: 'La ville longe les litaurau.', corrigeAttendu: ['litaurau', 'littoraux'], pourquoi: 'mot rare hors de l’index principal : « littoraux »' },
  /* ⭐ MOTS SOULIGNÉS SANS SUGGESTION, lot 2 (13/09/2026) : prénom en minuscule, expression collée, mots collés, lettres mélangées. */
  { txt: "J'ai vu ludovic au marché.", corrigeAttendu: ['ludovic', 'Ludovic'], casse: true, pourquoi: 'prénom écrit en minuscule : sa graphie d’origine' },
  { txt: 'Je viendrai biensur demain.', corrigeAttendu: ['biensur', 'bien sûr'], pourquoi: 'expression figée collée' },
  { txt: "J'aime beaucoupma ville.", corrigeAttendu: ['beaucoupma', 'beaucoup ma'], pourquoi: 'deux mots collés' },
  { txt: 'Il fait tooujousr beau ici.', corrigeAttendu: ['tooujousr', 'toujours'], pourquoi: 'lettres mélangées' },
  /* ⭐ ÉLISION INVERSÉE (13/09/2026) : le mot manquant proposé en orange, jamais l'expansion appliquée en silence ; nom propre intact. */
  { txt: "Elle s'mariée l'an dernier.", corrigeAttendu: ["s'mariée", "s'est mariée"], interdit: ['se mariée'], pourquoi: '« s’ » + participe : l’auxiliaire est tombé' },
  { txt: "Le chevalier porte d'lourde armure.", corrigeAttendu: ["d'lourde", "d'une lourde"], interdit: ['de lourde'], pourquoi: '« d’ » + adjectif + nom : l’article est tombé' },
  { txt: "Le stade Ben M'barek est plein.", interdit: ['Me barek'], pourquoi: 'nom propre : pas une élision fautive' },
  { txt: 'jusqu’en 1099 lorsqu’il sont évincés par leur cousin.', interdit: ['lorsqu’il est', "lorsqu'il est"], pourquoi: 'pronom élidé + « sont » : le -s du pronom est tombé, le verbe ne bouge pas' },
  { txt: 'les enfants est venu hier.', corrigeAttendu: ['est', 'sont'], pourquoi: 'CONTRE-GARDE : sujet pluriel + « est » + participe reste corrigé' },
  { txt: 'la fille qui sont partie.', corrigeAttendu: ['sont', 'est'], pourquoi: 'CONTRE-GARDE : le participe singulier confirme l’antécédent proche' },
  /* ⭐ LECTURES FANTÔMES de la table de conjugaison (11/09/2026) : « mangent » n'est plus manger 2e sg, « viennent » n'est plus venir 1re sg
     → l'accord parle ; « peux » (variante de « puis ») et « rende » (3e sg réparée) restent des formes justes. Donnée, pas règle. */
  { txt: 'tu mangent la soupe.', corrigeAttendu: ['mangent', 'manges'], pourquoi: '« mangent » n’a plus de lecture 2e du singulier : tu + mangent est un désaccord' },
  { txt: 'je viennent demain.', corrigeAttendu: ['viennent', 'viens'], pourquoi: '« viennent » n’a plus de lecture 1re du singulier' },
  { txt: 'je peux venir demain.', rien: true, pourquoi: '« peux » 1re du singulier est une variante légitime de « puis » : jamais un fantôme' },
  { txt: 'il faut qu’il rende le livre.', rien: true, pourquoi: '« rende » 3e du singulier existe (cellule réparée)' },
  /* ⭐ BON LEMME, MAUVAISE FLEXION — lot 1 (12/09/2026) : sept extensions LOCALES de règles existantes, mesurées une à une sur les 41 rouges
     du gold dys qui réécrivaient la faute vers une AUTRE forme du bon mot. Aucune règle neuve. */
  { txt: 'je t’appelle dès que vous arriverai.', corrigeAttendu: ['arriverai', 'arriverez'], pourquoi: 'le TEMPS ÉCRIT est gardé : futur 2e pl., pas le présent « arrivez »' },
  { txt: 'l’équipe a réussi a se qualifier.', interdit: ['qualifié'], pourquoi: '« a » + clitique + verbe est un « à » : la garde a/à vaut à distance, « placer » ne bouge pas' },
  { txt: 'il suffit d’utilisé un bateau.', corrigeAttendu: ["d'utilisé", "d'utiliser"], pourquoi: 'la préposition ÉLIDÉE vit dans le token → infinitif' },
  { txt: 'même si j’admet que tu es allé là-bas.', corrigeAttendu: ["j'admet", "j'admets"], pourquoi: 'le pronom ÉLIDÉ vit dans le token → 1re personne' },
  { txt: 'les photos que j’ai prises n’ont pas été mise en ligne.', interdit: ['misent'], pourquoi: 'après « été » d’un passif composé, « mise » est un participe, jamais un verbe fini' },
  { txt: 'le vélo ne voulant plus avancé, il rentre chez lui.', corrigeAttendu: ['avancé', 'avancer'], pourquoi: '« voulant » + négation devant l’infinitif (orange), accent du radical repris de la forme écrite' },
  { txt: 'les gens blessé par la tempête.', corrigeAttendu: ['blessé', 'blessés'], pourquoi: '« gens » s’accorde au masculin APRÈS le nom (donnée : gender_acc)' },
  /* ⭐ j'est/j'ai : plus d'abstention « contexte ambigu » (12/09/2026, consigne Rem) — le voisin tranche j'ai / je suis ; dans/sur/sous/avec
     et le verbe de mouvement sans objet restent une PROPOSITION (orange). Règle existante étendue, aucune règle neuve. */
  { txt: 'j’est de Paris.', corrigeAttendu: ["j'est", 'je suis'], pourquoi: 'de + nom propre = origine → je suis (avant : abstention)' },
  { txt: 'j’est entendu le tonnerre.', corrigeAttendu: ["j'est", "j'ai"], pourquoi: 'participe irrégulier en -u → j’ai (avant : abstention)' },
  { txt: 'j’est là depuis midi.', corrigeAttendu: ["j'est", 'je suis'], pourquoi: 'lieu → je suis' },
  { txt: 'j’est à faire les courses.', corrigeAttendu: ["j'est", "j'ai"], pourquoi: 'à + infinitif → j’ai' },
  { txt: 'j’est fatigué ce soir.', corrigeAttendu: ["j'est", 'je suis'], pourquoi: 'participe d’état → je suis (avant : j’ai fatigué, faux)' },
  { txt: 'j’est perdu mes clés.', corrigeAttendu: ["j'est", "j'ai"], pourquoi: 'objet derrière le participe → j’ai' },
  { txt: 'j’est descendu l’escalier.', corrigeAttendu: ["j'est", "j'ai"], pourquoi: 'verbe à double auxiliaire + objet → j’ai (rouge)' },
  { txt: 'j’est dans ma chambre.', corrigeAttendu: ["j'est", 'je suis'], pourquoi: 'dans → je suis PROPOSÉ (orange : « j’ai dans ma poche » existe)' },
  { txt: 'nous sommes là et vous faites du bruit.', rien: true, pourquoi: 'les vraies lectures 1re/2e du pluriel restent' },
  /* ⭐ CHAQUE SILENCE A UNE SORTIE (consigne Rem, 11/09/2026) : là où #728/#729 avaient fait taire une correction sur du texte FAUX, une
     alternative existe désormais — orange sur le déterminant, il/ils sur le pronom élidé, jumelle orange libérée. */
  { txt: 'le maçons ont du mal à élever les murs.', corrigeAttendu: ['le', 'les'], pourquoi: 'la case manquante dét/nom/verbe : « les ? » en orange sur le déterminant' },
  { txt: 'jusqu’en 1099 lorsqu’il sont évincés par leur cousin.', corrigeAttendu: ['lorsqu’il', "lorsqu'ils"], pourquoi: 'il/ils étendue au pronom élidé — cible écrite avec l’apostrophe droite, celle que l’app produit après normalisation : le -s muet est rendu, le verbe ne bouge pas' },
  { txt: 'les enfants est un problème.', corrigeAttendu: ['est', 'sont'], pourquoi: 'le rouge se tait (attribut singulier = titre possible), la jumelle orange propose « sont ? »' },
  { txt: 'Elles est formée par l’ensemble des bractées.', corrigeAttendu: ['est', 'sont'], pourquoi: 'garde D retirée : la correction du verbe est rendue (côté dys : elles sont formées)' },
  /* ⭐ LA VOYELLE MANGÉE (09/09/2026, idée de Rem). La garde anti-sigle du speller
     (« pas de voyelle → sigle/abréviation (www, qcm) — on n'invente pas ») écartait AUSSI le dys qui a
     mangé ses voyelles. Mesuré au moteur : 111 jetons sans voyelle lui échappaient, 84 FAUTES pour
     27 vrais sigles. On rend UNE voyelle et rien d'autre, au-dessus d'un plancher de fréquence :
     14 justes, 2 fausses, 2 marques sur mot correct — toutes en ORANGE, jamais appliquées. */
  { txt: 'il snt tous là ce matin.', corrigeAttendu: ['snt', 'sont'], pourquoi: 'voyelle mangée : une seule voyelle rendue, aucune consonne touchée' },
  { txt: 'je vais dns la maison.', corrigeAttendu: ['dns', 'dans'], pourquoi: 'et pas « des » : une insertion de voyelle ne peut pas perdre le n' },
  { txt: 'le vent souffle frt sur la côte.', corrigeAttendu: ['frt', 'fort'], pourquoi: 'plancher de fréquence à 50 : « fort » (179) passe' },
  { txt: 'le site www est en panne.', rien: true, orangeInterdit: 'www', pourquoi: 'CONTRE-GARDE : le sigle reste muet, c’est ce que la garde d’origine protégeait' },
  { txt: 'il a passé son qcm hier.', rien: true, orangeInterdit: 'qcm', pourquoi: 'CONTRE-GARDE : aucun mot courant à une voyelle près' },
  { txt: 'la région bzh a son drapeau.', rien: true, orangeInterdit: 'bzh', pourquoi: 'CONTRE-GARDE : sigle régional' },
  /* ⭐ [être / avoir été] + IMPARFAIT → PARTICIPE (08/09/2026). Le dys écrit ce qu'il ENTEND : après
     « est », la finale /e/ du participe s'écrit aussi bien « situait » que « situé ». Une forme FINIE
     ne peut pas suivre un auxiliaire — la CONSTRUCTION est la garde, comme pour « j'est ».
     Mesuré : le cadre [être/avoir été] + une forme qui n'est QU'un imparfait ou un conditionnel
     apparaît 0 fois sur 4 631 phrases correctes (2 573 cadres) et 15 fois dans le texte dys écrit ;
     la règle tire 0 fois sur les 14 450 phrases d'UD et 15 fois sur le corpus dys, dont 7 rendues
     IDENTIQUES au gold. L'accent du radical vient du présent 3s par _pplForm (« lève » → levé). */
  { txt: 'Il est situait à l’Est de la ville.', corrigeAttendu: ['situait', 'situé'], pourquoi: 'imparfait écrit là où l’auxiliaire impose le participe' },
  { txt: 'Le centre a été crèaient dans ce but.', corrigeAttendu: ['crèaient', 'créé'], pourquoi: 'cadre « avoir été » + accent du radical repris au présent 3s (« crée » → créé, pas creé)' },
  { txt: 'Elle s’est mariais à vingt ans.', corrigeAttendu: ['mariais', 'mariée'], pourquoi: 'auxiliaire élidé + accord par le sujet-pronom, comme rule_e_ppl' },
  { txt: 'Quand je me suis promenait je me sens bien.', corrigeAttendu: ['promenait', 'promené'], pourquoi: 'pronominal ; « promène » → promené et non « promèné » (radical accentué par le lexique)' },
  { txt: 'Il est certain que tu chantais bien.', rien: true, orangeInterdit: 'chantais', pourquoi: 'CONTRE-GARDE : l’imparfait est ici dans SA proposition, pas après l’auxiliaire' },
  { txt: 'Quand il est parti nous mangions tranquillement.', rien: true, orangeInterdit: 'mangions', pourquoi: 'CONTRE-GARDE : le cadre s’arrête au participe, l’imparfait suivant est juste' },
  { txt: 'Il est situé à l’Est de la ville.', rien: true, pourquoi: 'CONTRE-GARDE : la phrase JUSTE reste muette' },
  /* ⭐ LE MODE AVANT LE TEMPS (08/09/2026). `rule_accord_sv` — la règle la plus ancienne et la plus
     large du correcteur — repliait sur `mts[0]`, c'est-à-dire le PREMIER ORDRE DU LEXIQUE, là où son
     commentaire disait « le temps tapé ». « Il faut que je disiez » a pour lectures {ind:imp, sub:pre} :
     elle rendait l'imparfait. Sur DÉCLENCHEUR FERMÉ de subjonctif, le mode passe devant.
     A/B dans CE Chrome, banc Bescherelle 1 197 cases : subjonctif 63,7 → 89,2 %, formes fausses 27 → 1,
     mots justes cassés 0 → 0, les cinq autres temps inchangés. Sur les corpus (48 866 textes, 355 à
     déclencheur) : 0 verdict changé. */
  { txt: 'Il faut que je disiez la vérité.', corrigeAttendu: ['disiez', 'dise'], pourquoi: 'le subjonctif était disponible ; la règle rendait « disais »' },
  { txt: 'Il faut que il vouliez partir.', corrigeAttendu: ['vouliez', 'veuille'], pourquoi: 'même cadre, verbe irrégulier — « voulait » avant' },
  { txt: 'quoique tu prenions le train.', corrigeAttendu: ['prenions', 'prennes'], pourquoi: 'déclencheur SOUDÉ : il n’y a pas de « que » séparé à trouver en remontant' },
  { txt: 'je pense que je disiez la vérité.', corrigeAttendu: ['disiez', 'disais'], pourquoi: 'CONTRE-GARDE : « je pense que » veut l’indicatif — hors liste fermée, rien ne change' },
  { txt: 'il faut que je mange une pomme.', rien: true, pourquoi: 'CONTRE-GARDE : phrase JUSTE au subjonctif — le correcteur doit se taire' },
  /* ⭐ LES CINQ FAUX POSITIFS CONFIRMÉS AU PRODUIT sur texte ordinaire (Wikipédia), 08/09/2026.
     Chacun sa cause, chacun sa garde, toutes portées d'une règle SŒUR ou d'une table que le moteur
     possédait déjà : le drapeau `dig` de _seg_info (un nombre jeté par le tokeniseur), la ligne
     « virgule après l'adjectif » de rAdjNumber, la ligne « capitale en cours de phrase » de rEPpl,
     la table de genre ACCENTUÉE _GACC, et le fait que le circonflexe est la trace d'une consonne
     disparue. Mesure : 0 correction perdue, 0 tir neuf sur 14 450 phrases d'UD. */
  { txt: 'Le logo en forme de cone de VideoLAN a changé.', corrigeAttendu: ['cone', 'cône'], pourquoi: 'l\'accent gagne sur le redoublement : « conne » était affirmé en rouge' },
  { txt: 'ils sont armés de batons et de barres de fer.', corrigeAttendu: ['batons', 'bâtons'], pourquoi: 'même garde du circonflexe — trouvé PAR la mesure, pas par la liste' },
  { txt: 'avec changement d\'écartement et de tracé, y compris un échange.', rien: true, orangeInterdit: 'tracé', pourquoi: '« tracé » est un NOM que seule la table de genre ACCENTUÉE connaît (trace/tracé s\'annulent en désaccentué)' },
  { txt: 'il obtient le droit de cité en 1789.', rien: true, orangeInterdit: 'cité', pourquoi: 'même garde, règle sœur : « le droit de cité » n\'est pas un infinitif' },
  { txt: 'La France gagne le sport 6 mai 1928 en battant la Belgique.', rien: true, orangeInterdit: 'mai', pourquoi: 'un NOMBRE juste avant = une date ; le tokeniseur jette les chiffres, le drapeau dig les sait' },
  { txt: 'la communauté à laquelle elle appartient est Allier Comté Communauté.', rien: true, orangeInterdit: 'Allier', pourquoi: 'capitale en cours de phrase = nom propre (la règle sœur rEPpl a cette garde depuis toujours)' },
  { txt: 'une population au carrefour des mondes grec, albanais et slave.', rien: true, pourquoi: "énumération distributive : chaque adjectif porte sur UN monde. Le ROUGE est éteint (rule_adj_epithet). L'ORANGE de pluralVig reste, et c'est VOULU : la même garde portée là a été RÉFUTÉE le 08/09 par le census (2 oranges justes perdues) et par la précision au produit (45,5 % < plancher 50 %) — doctrine : doute → orange, refusable" },
  /* CONTRE-GARDES : les vraies fautes doivent continuer d'être corrigées. */
  { txt: 'mon frère a manger la pomme.', corrigeAttendu: ['manger', 'mangé'], pourquoi: 'CONTRE-GARDE : auxiliaire → participe, la capitale n\'a rien éteint' },
  { txt: 'il a oublié de parlé à sa mère.', corrigeAttendu: ['parlé', 'parler'], pourquoi: 'CONTRE-GARDE : préposition → infinitif, « parlé » n\'est pas un nom' },
  { txt: 'les monuments grec sont beaux.', corrigeAttendu: ['grec', 'grecs'], pourquoi: 'CONTRE-GARDE : sans frontière après l\'adjectif, l\'accord tire toujours' },
  { txt: 'il est venu mai il est reparti aussitôt.', corrigeAttendu: ['mai', 'mais'], pourquoi: 'CONTRE-GARDE : sans nombre avant, « mai » redevient la conjonction' },
  { txt: 'j\'ai laisé la pome sur la table.', corrigeAttendu: ['pome', 'pomme'], pourquoi: 'CONTRE-GARDE : la route double-consonne vit toujours (aucun rival à circonflexe)' },
  { txt: "la porte qu'il a ouvert", corrigeAttendu: ['ouvert', 'ouverte'], pourquoi: 'COD antéposé par « que » : le participe irrégulier accorde (table _IRR_PP)' },
  { txt: "les fleurs que j'ai cueilli", corrigeAttendu: ['cueilli', 'cueillies'], pourquoi: 'COD antéposé par « que » + auxiliaire élidé « j\'ai »' },
  { txt: "les choses dont je t'ai parlées", corrigeAttendu: ['parlées', 'parlé'], pourquoi: '« dont » = COI : le seul endroit du moteur qui RETIRE un accord surnuméraire après avoir' },
  { txt: 'Ce chien et gentil', corrigeAttendu: ['et', 'est'], pourquoi: 'CONTRE-GARDE : la vraie faute reste corrigée, les gardes n\'ont pas éteint la règle' },
  { txt: 'que la lumière du Bouddha éclaire les trois mille mondes', rien: true, orangeInterdit: 'éclaire', pourquoi: 'pas une inversion : le sujet « la lumière » précède le verbe' },
  /* FORME VERBALE avant NOMBRE (03/09/2026, mesuré dans Chrome sur le corpus dys : +2 justes, −4 inutiles, −5 fausses). La règle de
     nombre passait avant les règles de forme et les faisait taire (« vont cherchait » → cherchaient au lieu de chercher). */
  { txt: 'les racines vont cherchait de petits tuyaux', corrigeAttendu: ['cherchait', 'chercher'], pourquoi: 'semi-auxiliaire + forme conjuguée → infinitif, et non un accord de nombre' },
  { txt: 'le roi le fit ramenais au château', corrigeAttendu: ['ramenais', 'ramener'], pourquoi: '« faire » est un semi-auxiliaire : infinitif attendu' },
  { txt: "elle s'est mariaient à vingt ans", corrigeAttendu: ['mariaient', 'mariée'], pourquoi: "forme conjuguée après « s'est » → participe accordé" },
  { txt: 'tout en chantent à la fête il danse', corrigeAttendu: ['chantent', 'chantant'], pourquoi: '« tout en » + forme conjuguée → participe présent' },
  { txt: "alors qu'il reste encore trente minutes", rien: true, orangeInterdit: 'reste', pourquoi: "sujet pronominal élidé « qu'il » : pas une inversion" },
  { txt: 'il remporta six victoires et encaisse trois défaites', rien: true, orangeInterdit: 'encaisse', pourquoi: 'coordination de verbes : même sujet que « remporta »' },
  { txt: 'les murs qui entoure les champs', corrigeAttendu: ['entoure', 'entourent'], pourquoi: 'le cas utile du corpus, en phrase inventée : « entoure » → entourent (rouge si le sujet en tête se lit, orange OS sinon — l’un ou l’autre, jamais rien)' },
  { txt: 'les chien aboient', attendu: ['chiens'], pourquoi: 'accord pluriel du nom (NOUN_POST chargé)' },
  { txt: 'des oiseau dans le ciel', attendu: ['oiseaux'], pourquoi: 'pluriel en -x (NOUN_POST chargé)' },
  // ② conflit de direction déterminant/nom : UN SEUL sens par désaccord (PR#467)
  { txt: 'la nourriture de leurs tige', attendu: ['tiges'], interdit: ['leur'],
    pourquoi: 'deux rouges contradictoires fabriquaient « leur tiges »' },
  { txt: 'il range leurs livre', attendu: ['leur'], pourquoi: 'repli : « livre » ambigu verbe -> le déterminant reprend la main' },
  { txt: 'il a ouvert leur volets', attendu: ['leurs'], pourquoi: 'sens miroir intact' },
  // ③ glissement moteur -> ROUGE (PR#464)
  { txt: 'il a jmaais vu ça', attendu: ['jamais'], pourquoi: 'transposition, un seul candidat' },
  { txt: 'un grannd bateau', attendu: ['grand'], pourquoi: 'redoublement, un seul candidat' },
  // ④ élongation — cas RELEVÉS dans le corpus dys réel, pas inventés (PR#466)
  { txt: 'ellle est venue', attendu: ['elle'], pourquoi: 'élongation réelle du corpus dys' },
  { txt: 'une errreur de frappe', attendu: ['erreur'], pourquoi: 'élongation réelle du corpus dys' },
  // ⑤ prénoms -> accord (PR#460)
  { txt: 'Marie est venu.', attendu: ['venue'], pourquoi: 'genre du prénom (table prenoms-gz chargée)' },
  /* ⭐ liste n° 668 (24/11/2026) : la table des prénoms lit aussi les naissances (INSEE, Retraite Québec). Avant, elle ne couvrait
     que 84,5 % des naissances en France et « Catherine est venu » passait sans alerte. Le genre est le sexe majoritaire ; sous 95 %
     (ou sous 5 000 naissances) l'accord est PROPOSÉ en orange. Un prénom se reconnaît aussi sans ses accents. */
  { txt: 'Catherine est venu hier.', attendu: ['venue'], pourquoi: 'liste 668 : prénom très courant absent de l’ancienne table' },
  { txt: 'Georges est arrivée en retard.', attendu: ['arrivé'], pourquoi: 'liste 668 : même chose au masculin' },
  { txt: 'Emilie est venu hier.', attendu: ['venue'], pourquoi: 'liste 668 : le prénom écrit sans l’accent de sa majuscule' },
  { txt: 'Camille est venu hier.', corrigeAttendu: ['venu', 'venue'], rien: true, pourquoi: 'liste 668 : prénom mixte (72 % de filles) — « venue » est proposé en orange, jamais imposé' },
  { txt: 'Sacha est venue hier.', rien: true, orangeInterdit: 'venue', pourquoi: 'CONTRE-GARDE (listes 443 et 668) : prénom masculin ET féminin — ni rouge ni orange, même avec 94 % de garçons' },
  { txt: 'il a eu un grand succes hier.', corrigeAttendu: ['succes', 'succès'], pourquoi: 'CONTRE-GARDE liste 668 : « Succès » est un prénom de la table, le mot sans accent reste corrigé comme un mot' },
  { txt: 'ce matin helene est venue au marché.', corrigeAttendu: ['helene', 'Hélène'], casse: true, pourquoi: 'liste 668 : un prénom très donné écrit en minuscule et sans accent reçoit sa graphie de référence, plus « hellène »' },
  /* ⭐ liste n° 675 (08/12/2026) : trois marques ROUGES fausses vues sur du texte rédigé sans faute (publications, titres de presse).
     ① le trait d'union insécable (U+2011) n'était pas lu comme un trait d'union : l'inversion « suffiront‑elles » n'était plus vue ;
     ② « depuis » entre l'auxiliaire et le participe était pris pour une préposition devant un infinitif ;
     ③ après « 50 % » ou « 30 € », le nom suivant était accordé avec le déterminant du nombre. */
  { txt: 'Ces mesures suffiront‑elles à rassurer les clients ?', rien: true, pourquoi: 'liste 675 : trait d’union insécable dans une inversion — ni « à → ont » ni « rassurer → rassuré »' },
  { txt: 'Le groupe a depuis publié un rapport.', rien: true, pourquoi: 'liste 675 : « a depuis publié » — « depuis » est ici un adverbe, le participe est juste' },
  { txt: 'Elle a depuis publier deux livres.', attendu: ['publié'], pourquoi: 'CONTRE-GARDE liste 675 : l’infinitif écrit pour le participe reste corrigé à travers « depuis »' },
  { txt: 'Il chute sous les 50 % face à la concurrence.', rien: true, pourquoi: 'liste 675 : « les 50 % face à » — « face » n’est pas le nom de « les »' },
  { txt: 'Les 3 face du dé sont rouges.', corrigeAttendu: ['face', 'faces'], pourquoi: 'CONTRE-GARDE liste 675 : sans symbole d’unité, le nom après le nombre s’accorde toujours' },
  /* ⭐ liste n° 676 (09/12/2026) : « a » + adverbe + participe reste l'auxiliaire, même après un mot qui a aussi une lecture de
     verbe (« orange », « rose », « fraise » : il orange, il rose, il fraise). Sans l'adverbe la garde existait déjà (liste n° 194). */
  { txt: 'La voiture orange a ensuite démarré.', rien: true, pourquoi: 'liste 676 : « a ensuite démarré » après un adjectif de couleur — pas « à »' },
  { txt: 'Le fruit orange a vite disparu.', rien: true, pourquoi: 'liste 676 : même chose avec « vite » et un participe en -u' },
  { txt: 'Il mange a midi.', attendu: ['à'], pourquoi: 'CONTRE-GARDE liste 676 : après un verbe, « a » devant un nom reste corrigé en « à »' },
  { txt: 'Il arrive a enfin dormir.', attendu: ['à'], pourquoi: 'CONTRE-GARDE liste 676 : adverbe puis INFINITIF — c’est bien « à »' },
  /* ⭐ listes n° 679 et 680 (12/12/2026) : deux fausses marques rouges connues depuis les lignes 675 et 676. */
  { txt: 'Elle commence a bien travailler.', attendu: ['à'], pourquoi: 'liste 679 : adverbe entre « a » et l’infinitif — une seule marque, le « à »' },
  { txt: 'Le chien commence a souvent aboyer.', attendu: ['à'], pourquoi: 'liste 679 : adverbe entre « a » et l’infinitif — une seule marque, le « à »' },
  { txt: 'Il a bien travailler.', attendu: ['travaillé'], pourquoi: 'CONTRE-GARDE liste 679 : sans préposition possible, « a » + adverbe + infinitif donne toujours le participe' },
  { txt: 'Orange a une nouvelle offre.', rien: true, pourquoi: 'liste 680 : mot à majuscule en tête de phrase, presque jamais verbe, puis « a une » — rien' },
  { txt: 'Orange a des clients fidèles.', rien: true, pourquoi: 'liste 680 : mot à majuscule en tête de phrase, presque jamais verbe, puis « a des » — rien' },
  { txt: 'Marche a côté de moi.', attendu: ['à'], pourquoi: 'CONTRE-GARDE liste 680 : un vrai verbe à l’impératif en tête de phrase garde sa correction' },
  { txt: 'Orange a trois boutiques ici.', rien: true, pourquoi: 'liste 680, le reste : mot à majuscule en tête de phrase, presque jamais verbe, puis « a » + nombre — rien' },
  { txt: 'Orange a de nouveaux clients.', rien: true, pourquoi: 'liste 680, le reste : puis « a de » — rien' },
  { txt: 'Orange a déjà une offre.', rien: true, pourquoi: 'liste 680, le reste : puis « a » + adverbe — rien' },
  { txt: 'Orange a perdu des clients.', rien: true, pourquoi: 'liste 680, le reste : « a » + participe irrégulier (perdu) = avoir — rien' },
  { txt: 'Il avance a découvert.', attendu: ['à'], pourquoi: 'CONTRE-GARDE liste 680 : « à découvert » garde sa correction' },
  // ⑤ bis — GENRE PAR COLLISION D'ACCENT (18/09/2026, faute vue par Rem et muette : « marché provençale »). « marché » (m) et
  //    « marche » (f) partagent la clé sans accent : le genre ne vient que de la table des collisions (_GCOLL, dans le moteur — mesuré par
  //    ablation : ces deux cas n'isolent AUCUN asset, ils gardent le BRANCHEMENT de la règle dans la page). Orange : proposé, pas appliqué.
  { txt: 'le marché provençale est ouvert', corrigeAttendu: ['provençale', 'provençal'], pourquoi: 'adjectif féminin sur nom masculin — la règle d\'épithète lit la table des collisions d\'accent' },
  { txt: 'la pêche miraculeux a eu lieu', attendu: ['miraculeuse'], pourquoi: 'même table, sens inverse, en rouge (pêche f / péché m)' },
  // ⑤ ter — PLURIEL PAR LE SON (28/09/2026, orange) : « des/les » exigent le pluriel, le SON donne le mot. « haies » et « murs » ne sont
  //    pas le pluriel du mot écrit (hais, mure) : seul l'index phonétique du speller (SP.PHON) les trouve — la règle est branchée dans la page.
  { txt: 'il y a des hais autour du jardin', corrigeAttendu: ['hais', 'haies'], pourquoi: 'pluriel par le son : le mot de même son marqué du pluriel' },
  { txt: 'dans les mure de la ville', corrigeAttendu: ['mure', 'murs'], pourquoi: 'pluriel par le son : le pluriel du mot écrit serait « mures », le mot voulu est « murs »' },
  // ⑥ accent = la route affirmative historique
  { txt: 'la fenetre est ouverte', attendu: ['fenêtre'], pourquoi: 'restauration d\'accent' },
  // ⑦ INFINITIF DE BUT — la phrase que Rem a tapée, et les pièges qui ont dicté la forme de la règle
  { txt: 'Je suis allé à la plage mangé des champignons.', attendu: ['manger'],
    pourquoi: 'infinitif de but séparé du verbe de mouvement par la destination' },
  { txt: 'Je suis allé chez lui cherché mes affaires.', attendu: ['chercher'], pourquoi: 'même motif, autre préposition' },
  { txt: 'Je suis rentré à la maison épuisé.', rien: true, pourquoi: 'participe ADJECTIVAL : « épuisé » n\'est pas « épuiser »' },
  { txt: 'Il est allé à la fête déguisé en pirate.', rien: true, pourquoi: 'participe ADJECTIVAL' },
  // ⑧ TYPOGRAPHIE — signalée par Rem sur « Je suis allé à la plage␣␣mangé » : le double espace était
  //    bien VU (« 1 sûre ») mais jamais APPLIQUÉ, l'écran se contredisant lui-même. Ces cas ne
  //    passent que dans un vrai navigateur : ils portent sur des CARACTÈRES, pas sur des tokens.
  { txt: 'Il fait  beau.', typoAppliquee: 1, pourquoi: 'espace double appliqué (et non plus seulement signalé)' },
  { txt: 'il est parti,Paul est resté', typoAppliquee: 1, pourquoi: 'espace manquant après la virgule' },
  { txt: 'attends ... je viens', typoAppliquee: 0, pourquoi: 'les « … » restent une PRÉFÉRENCE : vigilance, jamais imposée' },
  // ⑨ UNE GARDE PAR TABLE DE LEXIQUE — chaque cas MEURT si sa table n'est pas chargée.
  //   Établi par ABLATION sur le moteur réel (bake reconstruit sans une table à la fois, puis
  //   interrogé), pas au jugé : une première carte bâtie sur des phrases INVENTÉES concluait à tort
  //   « os-lm : aucun effet » — elles ne déclenchaient simplement pas le parseur de sujet.
  //   Le motif vient de la GARDE PRÉNOMS de parity_corr.js, qui l'avait posé pour UNE table après
  //   avoir constaté qu'en neutralisant le seed la parité restait « OK ». Ici on le généralise.
  //   ⚠️ TROIS tables n'ont PAS de garde ici, et il faut le dire plutôt que d'en inventer une :
  //   · `gdet-lex-gz` et `gacc-lex-gz` : aucun déclencheur trouvé, ni sur phrases construites ni sur
  //     300 phrases dys réelles. Absence de cas trouvé ≠ table inutile — question ouverte.
  //   · `os-lm-gz` : le seul cas trouvé (« le nombre de visiteurs augmentent ») vient du SPELLER,
  //     pas de la grammaire, et sort en VIGILANCE — donc jamais appliqué : impossible à exiger ici.
  //     J'ai failli le poser étiqueté « os-lm » ; grammar() rend [] sur cette phrase, spell() rend
  //     la correction. Une garde mal étiquetée est pire qu'une garde absente : elle rassure à tort.
  { txt: 'la liste des courses sont longue', attendu: ['est'],
    pourquoi: 'pos-hmm : sujet éloigné du verbe — muet sans le tagger' },
  { txt: 'le chien de mes voisins aboient', attendu: ['aboie'],
    pourquoi: 'pos-hmm : le complément pluriel ne doit pas voler le sujet' },
  { txt: 'la plupart des élèves comprend la leçon', attendu: ['comprennent'],
    pourquoi: 'pos-hmm : quantifieur — muet sans le tagger' },

  // ⑧ CONTRE-GARDES : du texte CORRECT ne doit rien déclencher
  { txt: 'Le petit garçon mange une pomme rouge.', rien: true, pourquoi: 'FP=0 sur phrase correcte' },
  { txt: 'Nathalie habite à Bordeaux.', rien: true, pourquoi: 'noms propres non touchés' },
  { txt: 'un œuf et du bœuf', rien: true, pourquoi: 'ligature œ' },
  { txt: "Les girolles qu'elle avait cueillies sont bonnes.", rien: true,
    pourquoi: "pronom élidé : « qu'elle » n'est pas un nom à accorder avec « les girolles »" },
  // ⑨ chantier REGLES_FR 1-8 (2026-08-12) : les nouveaux rouges dans le VRAI navigateur
  { txt: 'on a pas le temps', attendu: ["n'a"], pourquoi: 'négation « n\' » manquante (rouge, cadre fermé)' },
  { txt: "c'est pas grave", attendu: ["ce n'est"], pourquoi: 'négation sur forme élidée (dé-élision + n\')' },
  { txt: "si j'aurais su, tant pis", attendu: ["j'avais"], pourquoi: 'si + conditionnel → imparfait (rouge)' },
  { txt: "l'usine emploie deux cent salariés", attendu: ['cents'], pourquoi: 'vingt/cent multiplié + nom pluriel (rouge)' },
  { txt: "j'ai pas mal de travail", rien: true, pourquoi: 'PIÈGE : « pas mal de » = locution sans ne' },
  { txt: 'je ne sais pas si je serais capable', rien: true, pourquoi: 'PIÈGE : interrogation indirecte, conditionnel légitime' },
];

/* ⭐ FP=0 PRODUIT — la règle n° 1 du projet, enfin gardée LÀ OÙ L'ÉLÈVE LA SUBIT.
 *
 * Le contrôle qui s'appelle « correcteur (batterie FP=0) » (dev.sh:45, dictee/correcteur_probe.py)
 * ne contient AUCUN sys.exit : il compte les faux positifs, imprime chacun d'eux
 * (« ⚠️ flague « X »→« Y » »), puis conclut par une phrase de LECTURE — « faux positifs ≈ 0 =
 * on ne corrige pas du texte juste ». Une narration, pas un verdict. C'est par ce chemin exact que
 * « La foule attendait »→« attendaient » est resté imprimé des mois sans être vu (PR#619/620).
 *
 * Et même branché, un exit côté Python garderait la RÉFÉRENCE, pas le PRODUIT : mesuré le
 * 01/09/2026, correcteur_probe.py rend « c'ete » en palier auto là où la vraie page rend « cette ».
 * La référence ne reproduit pas l'arbitrage speller/grammaire de l'app. Donc on juge ICI, dans Chrome.
 *
 * Corpus : dictee/sentences.json — le MÊME que celui de la batterie FP=0 (chargé, pas recopié :
 * il ne peut pas dériver). Mesuré à la pose : 333/333 intactes, ZERO faux positif produit.
 * Falsifié : « les chien aboient » injectée avec rien:true → échec + exit 1 (« eu [chiens, chien] »).
 * Muettes quand elles passent (333 lignes de ✓ noieraient le reste) ; un échec est TOUJOURS montré. */
for (const e of JSON.parse(fs.readFileSync(path.join(__dirname, 'sentences.json'), 'utf8')))
  CAS.push({ txt: e.text, rien: true, muet: true,
            pourquoi: 'FP=0 PRODUIT : phrase CORRECTE du corpus, elle ne doit RIEN déclencher dans la page' });

/* le script évalué DANS la page : écrit dans la vraie zone, lit les vraies marques */
const SCRIPT = (cas) => `(async () => {
  const attendre = (ms) => new Promise(r => setTimeout(r, ms));
  /* ATTENDRE UNE DISPONIBILITÉ RÉELLE, jamais un délai fixe : l'app fait 10 Mo et décompresse ses
     lexiques en différé. On attend (a) le bouton, (b) la zone, puis (c) une CORRECTION CONNUE —
     c'est le seul signal qui prouve que les lexiques sont là, pas seulement le DOM. */
  const jusqua = async (quoi, f, ms) => { const t0 = Date.now();
    while (Date.now() - t0 < ms) { const v = f(); if (v) return v; await attendre(150); }
    throw new Error('délai dépassé en attendant : ' + quoi); };
  try {
    const b = await jusqua('le bouton Correcteur',
      () => [...document.querySelectorAll('button')].find(x => /🩹/.test(x.textContent || '')), 30000);
    b.click();
    const zone = await jusqua('la zone de saisie vdc-in', () => document.getElementById('vdc-in'), 30000);
    /* ⭐ ATTENDRE LE RENDU, pas un délai fixe (02/09/2026). Mesuré dans Chrome : le premier rendu de
       « est ce que tu viens demain » prend 1 663 ms (un chargement paresseux), les suivants ~400 ms.
       Avec 500 ms fixes, la sonde lisait l'état d'AVANT et rendait un verdict faux (« ? » vu comme
       appliqué : c'était le résultat du cas précédent). Attendre que la ZONE ne bouge plus ne suffit pas :
       sur un texte sans faute elle ne bouge jamais, et la liste du bas (#vdc-out, #vdc-result) arrive après.
       ⇒ SENTINELLE : un enfant posé dans #vdc-out AVANT l'input ; runCorr réécrit son innerHTML à chaque
       rendu (texte fautif ou non), la sentinelle disparaît = le rendu a eu lieu. Puis 200 ms de calme. */
    const rendu = async () => { const out = document.getElementById('vdc-out'); const s = document.createElement('i'); s.className = 'sonde-sentinelle';
      if (out) out.appendChild(s); return async () => { const t0 = Date.now();
        while (out && out.contains(s) && Date.now() - t0 < 4000) await attendre(50);
        let last = zone.innerHTML, since = Date.now();
        for (;;) { await attendre(50); const h = zone.innerHTML;
          if (h !== last) { last = h; since = Date.now(); } else if (Date.now() - since >= 200) return;
          if (Date.now() - t0 > 5000) return; } }; };
    const passe = async (txt, appl) => { zone.textContent = txt;
      let fini = await rendu(); zone.dispatchEvent(new InputEvent('input', { bubbles: true }));
      await fini();
      const bar = (document.body.innerText.match(/\\((\\d+) appliqu/) || [])[1];   // \\ doublés : on est dans un gabarit JS
      const texte = zone.textContent;   // ⭐ INVARIANT : le rendu ne doit JAMAIS changer le texte saisi
      fini = await rendu(); zone.dispatchEvent(new InputEvent('input', { bubbles: true })); await fini();
      const texte2 = zone.textContent;  // ce que le moteur RELIT au tour suivant
      /* ⭐ 09/12/2026 (liste n° 675) : ce test échouait par moments, surtout en CI (deux fois de suite sur la même PR, vert cinq fois en
         local) : une seule attente fixe de 150 ms après le clic, alors qu'un nouveau rendu peut remplacer la marque entre-temps.
         On reprend la marque et on reclique, cinq essais au plus ; la carte doit toujours s'ouvrir, l'exigence ne change pas. */
      let carte = null;
      for (let essai = 0; essai < 5 && carte !== true; essai++) { const sp = zone.querySelector('[data-key]'); if (!sp) break;
        sp.dispatchEvent(new MouseEvent('click', { bubbles: true })); await attendre(150 + 100 * essai);
        const c = document.getElementById('vdc-cardpop'); carte = !!(c && c.style.display === 'block' && (c.textContent || '').trim().length > 10); }
      // L'etat AFFIRMATIF (applique / marques) est capture AVANT le geste « appliquer » : le verdict « rien »
      // porte sur ce que le moteur a fait SEUL, pas sur ce que l'utilisateur vient de lui demander.
      const applique0 = [...document.querySelectorAll('.vdc-on')].map(e => e.textContent);
      const marque0 = [...document.querySelectorAll('.vdc-bad')].map(e => ({ t: e.textContent, vig: /vdc-vig/.test(e.className), sugg: e.getAttribute('data-sugg'), key: e.getAttribute('data-key'), titre: e.getAttribute('title') }));
      /* ⭐ LA MARQUE SE CLIQUE (02/09/2026, Rem : « le ? je ne sais pas comment bien faire, je te laisse faire »).
         Mesuré dans Chrome AVANT : boîte de 0 × 3 px (width:0 + glyphe absolu), seul un halo de ±5 px répondait.
         APRÈS : le glyphe est dans le flux, 16 × 32 px, et le point central de la boîte touche bien la marque. */
      const boite = (() => { const m = zone.querySelector('[data-sugg]'); if (!m) return null; const r = m.getBoundingClientRect();
        return { w: Math.round(r.width), h: Math.round(r.height), vise: document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2) === m }; })();
      let corrige = null;   // le texte CORRIGE (#vdc-result) : le modele est NON DESTRUCTIF, la zone du haut reste le texte saisi (PR#52)
      if (appl) { await attendre(700); const sp2 = zone.querySelector('[data-sugg]') || zone.querySelector('[data-key]');   // la MARQUE D'INSERTION (« ? », « . »), pas la première faute venue
        if (sp2) { sp2.dispatchEvent(new MouseEvent('click', { bubbles: true })); await attendre(150);
          const bt = document.querySelector('#vdc-cardpop .vcap'); if (bt) { bt.click(); await attendre(600); }
          const rz = document.getElementById('vdc-result'); corrige = rz ? rz.textContent.trim() : null; } }
      return { nApplique: bar == null ? null : +bar, texte, texte2, carte, corrige, boite,
               applique: applique0,
               /* on garde la CLASSE : « vdc-vig » = vigilance orange, proposée et jamais appliquée.
                  La confondre avec une vraie marque rend le test faux — « un œuf et du bœuf »
                  déclenche la vigilance MAJUSCULE (la phrase commence en minuscule), ce qui est le
                  comportement voulu, pas un faux positif. */
               marque: marque0 }; };
    await jusqua('le chargement des lexiques (fenetre→fenêtre)', () => {
      zone.textContent = 'la fenetre est ouverte';
      zone.dispatchEvent(new InputEvent('input', { bubbles: true }));
      return [...document.querySelectorAll('.vdc-on')].some(e => e.textContent === 'fenêtre');
    }, 60000);
    const out = [];
    for (const c of ${JSON.stringify(cas)}) out.push(Object.assign({ txt: c.txt }, await passe(c.txt, !!c.appliquer)));
    return { out };
  } catch (e) { return { fatal: e.message }; }
})()`;

async function main() {
  const chrome = trouverChrome();
  if (!chrome) {
    console.error('✗ NAVIGATEUR ABSENT — aucun Chrome/Edge/Chromium trouvé. Ce banc doit tourner dans un VRAI\n' +
                  '  navigateur : c\'est tout son intérêt. Installer Chrome, ou donner le chemin via CHROME=…');
    process.exit(1);
  }
  const { srv, port } = await servir();
  const profil = fs.mkdtempSync(path.join(os.tmpdir(), 'omega-chrome-'));
  const args = ['--remote-debugging-port=0', '--user-data-dir=' + profil, '--no-first-run',
    '--no-default-browser-check', '--disable-extensions', '--disable-background-networking',
    '--disable-gpu', '--autoplay-policy=no-user-gesture-required',   // read-along : un clic CDP n'est pas un « geste utilisateur » — speak() rendait not-allowed → onerror → stop immédiat (témoins : attache=1, clics=2, kara=0)
    'about:blank'];
  if (!TETE) args.unshift('--headless=new');
  const proc = spawn(chrome, args, { stdio: 'ignore' });
  let sess = null, code = 0;
  const nettoyer = () => { try { sess && sess.fermer(); } catch (e) {}
    try { srv.close(); } catch (e) {} eteindreChrome(proc, profil); };

  try {
    const url = 'http://127.0.0.1:' + port + '/app/omega-pendu.html';
    log('Chrome  : ' + chrome);
    log('page    : ' + url + (TETE ? '  (fenêtre visible)' : '  (headless)') + '\n');
    /* On ouvre un onglet VIDE, on s'y attache, PUIS on navigue. Créer l'onglet directement sur l'URL
       fait courir la navigation contre l'attachement : l'évaluation part alors dans un contexte que
       la navigation détruit, et Chrome répond « Execution context was destroyed » — vu une fois. */
    const dbg = await lirePortDevTools(profil, 60000);   // le port RÉEL, écrit par Chrome lui-même
    log('port CDP : ' + dbg);
    sess = await connecter(await cible(dbg, 'about:blank'));
    await sess.envoyer('Page.enable');
    await sess.envoyer('Runtime.enable');
    await sess.envoyer('Page.navigate', { url });
    let pret = false;
    for (let i = 0; i < 300 && !pret; i++) {
      try {
        const q = await sess.envoyer('Runtime.evaluate',
          { expression: '(document.readyState === "complete") && /omega-pendu\\.html$/.test(location.pathname)',
            returnByValue: true });
        pret = q.result.value === true;
      } catch (e) { /* contexte en cours de remplacement : on repasse */ }
      if (!pret) await attendre(200);
    }
    if (!pret) throw new Error('la page ne s\'est pas chargée dans le délai imparti');
    const r = await sess.envoyer('Runtime.evaluate',
      { expression: SCRIPT(CAS.map(c => ({ txt: c.txt, appliquer: !!c.appliquer }))) /* le drapeau DOIT passer : sans lui la page ne teste jamais « appliquer » */, awaitPromise: true, returnByValue: true, timeout: 180000 });
    if (r.exceptionDetails) throw new Error('page : ' + (r.exceptionDetails.exception || {}).description);
    const val = r.result.value || {};
    if (val.fatal) throw new Error(val.fatal);

    const echecs = [];
    let muets = 0;   // contre-gardes FP=0 passées : comptées, pas déroulées
    val.out.forEach((got, k) => {
      const c = CAS[k], app = got.applique.map(s => s.toLowerCase());
      // « rien » porte sur la couche AFFIRMATIVE : rien d'appliqué, et aucune marque non-vigilance.
      // La vigilance orange est proposée, jamais imposée — la compter ici ferait échouer des phrases
      // parfaitement correctes (majuscule initiale absente) et rendrait le banc menteur.
      /* ⭐ LE RENDU NE MODIFIE JAMAIS LE TEXTE SAISI (02/09). Les propositions de ponctuation (« . », « ? »)
         étaient rendues comme du CONTENU du contenteditable : « est-ce que tu viens demain » (26 car.) relu
         à 28 au tour suivant, curseur restauré sur un texte plus long, clic et sélection à côté (rapport de Rem).
         Gardé sur CHAQUE cas, après le rendu ET après un second événement input. */
      if (got.texte !== c.txt || got.texte2 !== c.txt)
        echecs.push(`« ${c.txt} » : le RENDU a modifié le texte saisi → ${JSON.stringify(got.texte)} puis ${JSON.stringify(got.texte2)}`);
      /* ⭐ LE CLIC SUR UNE FAUTE DE LA ZONE DE SAISIE OUVRE LA CARTE (règle + appliquer). Retiré par 6567363
         sans que Rem l'ait demandé (« je n'ai jamais demandé ça ») : gardé dès qu'une faute est marquée. */
      /* ⭐ LE CHEMIN COMPLET « proposer → cliquer → APPLIQUER » (Rem : la ponctuation « ne marche pas en forme
         interrogative » à l'usage, alors que le moteur PROPOSE le « ? »). On applique depuis la carte et on relit le texte. */
      if (c.appliquer && got.corrige !== c.appliquer)
        echecs.push(`« ${c.txt} » : appliquer depuis la carte devait donner ${JSON.stringify(c.appliquer)} dans le texte CORRIGÉ, eu ${JSON.stringify(got.corrige)}`);
      if (c.propose) { const props = got.marque.map(m => m.sugg).filter(x => x != null);
        if (props.indexOf(c.propose) < 0) echecs.push(`« ${c.txt} » : devait PROPOSER ${JSON.stringify(c.propose)} (${c.pourquoi}), marques ${JSON.stringify(props)}`);
        if (c.propose === ' ?' && props.indexOf('.') >= 0) echecs.push(`« ${c.txt} » : propose un POINT au bout d'une question`); }
      if (c.propose || c.appliquer) { const b = got.boite;
        if (!b || b.w < 8 || b.h < 16 || !b.vise) echecs.push(`« ${c.txt} » : la marque d'insertion n'est pas CLIQUABLE (boîte ${JSON.stringify(b)} ; attendu ≥ 8 × 16 px et visée au centre)`); }
      if (c.orangeInterdit) { const mauvais = got.marque.filter(m => m.vig && m.t.trim().toLowerCase() === c.orangeInterdit.toLowerCase());
        if (mauvais.length) echecs.push(`« ${c.txt} » : « ${c.orangeInterdit} » ne devait PAS être marqué (${c.pourquoi}), marques ${JSON.stringify(mauvais.map(m => m.key))}`); }
      // ⚠️ 13/09/2026 : `casse: true` compare la suggestion À LA CASSE PRÈS — sans lui, « ludovic » → Ludovic passait même sans la voie « prénom » :
      //    la clé de la marque (_ckey) met la suggestion en minuscules, « ludovic|ludovic » dans les deux cas — la garde était vide, vu en la
      //    falsifiant. La casse se lit dans le TITRE de la marque (« clique pour appliquer -> Ludovic »).
      if (c.corrigeAttendu) { const cible = c.corrigeAttendu[1].toLowerCase(), ok = c.casse
          ? got.marque.some(m => (m.titre || '').indexOf('-> ' + c.corrigeAttendu[1]) >= 0) || got.applique.some(a => a === c.corrigeAttendu[1])
          : got.marque.some(m => (m.key || '').toLowerCase().endsWith('|' + cible)) || got.applique.some(a => a.toLowerCase() === cible);
        if (!ok) echecs.push(`« ${c.txt} » : « ${c.corrigeAttendu[0]} » devait être corrigé ou proposé en « ${c.corrigeAttendu[1]} » (${c.pourquoi}), marques ${JSON.stringify(got.marque.map(m => m.key))}, appliqué ${JSON.stringify(got.applique)}`); }
      if (got.carte === false)
        echecs.push(`« ${c.txt} » : le clic sur la faute dans la ZONE DE SAISIE n'ouvre pas la carte`);
      if (c.rien) { const dur = got.marque.filter(m => !m.vig).map(m => m.t);
        if (app.length || dur.length) echecs.push(`« ${c.txt} » ne devrait RIEN appliquer (${c.pourquoi}), eu ${JSON.stringify(app.concat(dur))}`); }
      for (const a of (c.attendu || [])) if (!app.includes(a.toLowerCase()))
        echecs.push(`« ${c.txt} » doit appliquer « ${a} » (${c.pourquoi}), eu ${JSON.stringify(got.applique)}`);
      for (const i of (c.interdit || [])) if (app.includes(i.toLowerCase()))
        echecs.push(`« ${c.txt} » ne doit PAS appliquer « ${i} » (${c.pourquoi})`);
      // La typographie est ancrée CARACTÈRE : elle n'a pas de span de mot, on lit donc le compteur
      // « (N appliquée) » de la barre — exactement le chiffre que l'utilisateur a sous les yeux.
      if (c.typoAppliquee != null && got.nApplique !== c.typoAppliquee)
        echecs.push(`« ${c.txt} » doit montrer ${c.typoAppliquee} correction(s) APPLIQUÉE(S) (${c.pourquoi}), la barre dit ${got.nApplique}`);
      const rate = echecs.length && echecs[echecs.length - 1].includes(c.txt);
      if (c.muet && !rate) { muets++; return; }   // vert et muet : on ne déroule pas
      log('  ' + (rate ? '✗' : '✓') + ' ' +
          c.txt.padEnd(38) + (got.applique.length ? '→ ' + got.applique.join(' · ') : '(rien)'));
    });
    if (muets) log('  ✓ FP=0 PRODUIT : ' + muets + ' phrases CORRECTES traversées sans une seule correction appliquée');
    /* ── liste n° 683 (voulu par Rem) : PLUSIEURS PROPOSITIONS pour une marque orange, en liste, chacune avec son bouton d'écoute.
       Phrase inventée : la carte de « roje » doit montrer deux mots ou plus, « rouge » en premier ; un clic sur le DEUXIÈME le met
       dans le texte corrigé ; la zone de saisie ne change pas. Le juge (3,6 Mo) se charge en différé : on attend la liste, pas un délai. */
    const r683 = await sess.envoyer('Runtime.evaluate', { expression: `(async () => {
      const attendre = (ms) => new Promise(r => setTimeout(r, ms));
      const zone = document.getElementById('vdc-in'); if (!zone) return { fatal: 'zone de saisie absente' };
      const txt = 'Ma copine ma prété son vélo roje.'; zone.textContent = txt; zone.dispatchEvent(new InputEvent('input', { bubbles: true }));
      let mots = [], c = null;
      for (let t = 0; t < 240 && mots.length < 2; t++) { await attendre(250);
        const sp = [...zone.querySelectorAll('[data-key]')].find(e => e.textContent === 'roje'); if (!sp) continue;
        sp.dispatchEvent(new MouseEvent('click', { bubbles: true })); await attendre(120);
        c = document.getElementById('vdc-cardpop'); mots = c && c.style.display === 'block' ? [...c.querySelectorAll('.vcalt')].map(b => b.textContent) : []; }
      if (mots.length < 2) return { fatal: 'la carte de « roje » ne montre pas de liste de propositions', mots };
      const ecoute = c.querySelectorAll('.vcals').length, second = mots[1];
      c.querySelectorAll('.vcalt')[1].click(); await attendre(900);
      const rz = document.getElementById('vdc-result');
      return { mots, ecoute, second, corrige: rz ? rz.textContent.trim() : null, saisie: zone.textContent };
    })()`, awaitPromise: true, returnByValue: true, timeout: 120000 });
    if (r683.exceptionDetails) throw new Error('propositions : ' + (r683.exceptionDetails.exception || {}).description);
    { const v = r683.result.value || {};
      if (v.fatal) echecs.push('liste n° 683 : ' + v.fatal + ' ' + JSON.stringify(v.mots || []));
      else {
        if (v.mots[0] !== 'rouge') echecs.push('liste n° 683 : la première proposition de « roje » doit rester « rouge », eu ' + JSON.stringify(v.mots));
        if (v.mots.length > 3 || v.ecoute !== v.mots.length) echecs.push('liste n° 683 : trois propositions au plus, chacune avec son bouton d\'écoute (mots ' + v.mots.length + ', boutons ' + v.ecoute + ')');
        if (!v.corrige || v.corrige.indexOf('vélo ' + v.second) < 0) echecs.push('liste n° 683 : un clic sur la deuxième proposition (« ' + v.second + ' ») doit la mettre dans le texte corrigé, eu ' + JSON.stringify(v.corrige));
        if (v.saisie !== 'Ma copine ma prété son vélo roje.') echecs.push('liste n° 683 : la zone de saisie ne doit pas changer, eu ' + JSON.stringify(v.saisie));
        log('  ' + (v.mots[0] === 'rouge' && v.corrige && v.corrige.indexOf('vélo ' + v.second) >= 0 ? '✓' : '✗') + ' plusieurs propositions pour une marque orange : ' + v.mots.join(' · ') + ' ; clic sur la deuxième → texte corrigé');
      } }
    /* ── DICTÉE : répétition espacée (chantier ③) — une vraie boucle dans le DOM.
       On répond FAUX à une dictée réelle : les mots substitués doivent entrer en boîte 1 (vdd_srs,
       échéance FUTURE), l'encart 🔁 doit apparaître dans le feedback, et le chip #vdd-srs se peupler. */
    const rs = await sess.envoyer('Runtime.evaluate', { expression: `(async () => {
      const attendre = (ms) => new Promise(r => setTimeout(r, ms));
      try { localStorage.removeItem('vdd_srs'); } catch (e) {}
      const btn = document.getElementById('vdd-btn'); if (!btn) return { fatal: 'bouton dictée absent' };
      btn.click(); await attendre(500);
      const ans = document.getElementById('vdd-ans'); if (!ans) return { fatal: 'zone dictée absente' };
      ans.value = 'zzz zzz'; document.getElementById('vdd-check').click(); await attendre(700);
      let S = {}; try { S = JSON.parse(localStorage.getItem('vdd_srs') || '{}'); } catch (e) {}
      const mots = Object.keys(S), now = Date.now();
      const out = { mots: mots,
        b1: mots.every(w => S[w].b === 1), futur: mots.every(w => S[w].due > now),
        encart: (document.getElementById('vdd-fb').textContent || '').indexOf('Révision espacée') >= 0,
        fb: (document.getElementById('vdd-fb').textContent || ''),
        chip: (document.getElementById('vdd-srs').textContent || '').indexOf('en apprentissage') >= 0 };
      try { localStorage.removeItem('vdd_srs'); } catch (e) {}
      return out;
    })()`, awaitPromise: true, returnByValue: true, timeout: 30000 });
    if (rs.exceptionDetails) throw new Error('dictée : ' + (rs.exceptionDetails.exception || {}).description);
    const sv = rs.result.value || {};
    if (sv.fatal) echecs.push('dictée SRS : ' + sv.fatal);
    else {
      if (!sv.mots || !sv.mots.length) echecs.push('dictée SRS : répondre faux doit inscrire au moins un mot en révision (vdd_srs vide)');
      else if (!(sv.b1 && sv.futur)) echecs.push('dictée SRS : les mots inscrits doivent être en boîte 1 avec une échéance future');
      if (!sv.encart) echecs.push('dictée SRS : l\'encart « 🔁 Révision espacée » doit apparaître dans le feedback');
      if (!sv.chip) echecs.push('dictée SRS : le chip #vdd-srs doit annoncer les mots en apprentissage');
      // lot 3 (14/09/2026) : répondre « zzz zzz » oublie des mots — le retour doit DIRE lesquels (il affichait « Mot oublié : mot oublié »)
      const fbT = String(sv.fb || '');
      if (/Mot oublié : mot oublié|Mot en trop : mot en trop/.test(fbT)) echecs.push('dictée : le retour dit « Mot oublié : mot oublié » sans nommer le mot — ' + fbT.slice(0, 160));
      else if (fbT.indexOf('Mot oublié') >= 0 && fbT.indexOf('Mot oublié : «') < 0) echecs.push('dictée : « Mot oublié » affiché sans le mot entre guillemets — ' + fbT.slice(0, 160));
      else if (fbT.indexOf('Mot oublié : «') < 0) echecs.push('dictée : répondre « zzz zzz » doit afficher au moins un « Mot oublié : « … » » — ' + fbT.slice(0, 160));
      log('  ' + (sv.mots && sv.mots.length && sv.b1 && sv.futur && sv.encart && sv.chip ? '✓' : '✗')
        + ' dictée : répétition espacée (' + (sv.mots || []).join(' · ') + ')');
      log('  ' + (String(sv.fb || '').indexOf('Mot oublié : «') >= 0 && !/Mot oublié : mot oublié/.test(String(sv.fb || '')) ? '✓' : '✗') + ' dictée : le retour nomme le mot oublié');
    }

    /* ── READ-ALONG (chantier 2026-08-13) : le karaoké se construit AVANT la voix (déterministe
       même sans voix installée) ; l'arrêt RESTAURE le rendu par instantané. */
    const rl = await sess.envoyer('Runtime.evaluate', { expression: `(async () => {
      const attendre = (ms) => new Promise(r => setTimeout(r, ms));
      const br = document.getElementById('vdc-lire');
      if (!br) return { fatal: 'bouton 🔊 Lire absent' };
      const z = document.getElementById('vdc-in'), res = document.getElementById('vdc-result');
      z.textContent = 'la fenetre est ouverte';
      z.dispatchEvent(new Event('input', { bubbles: true }));
      await attendre(900);
      const avantHtml = res.innerHTML;
      br.click(); await attendre(500);
      const kara = res.querySelectorAll('.vdc-kara').length;
      const stopTxt = br.textContent;
      br.click(); await attendre(300);
      const restaure = res.innerHTML === avantHtml;
      return { kara, stopTxt, restaure };
    })()`, awaitPromise: true, returnByValue: true, timeout: 30000 });
    if (rl.exceptionDetails) throw new Error('read-along : ' + (rl.exceptionDetails.exception || {}).description);
    const rv = rl.result.value || {};
    if (rv.fatal) echecs.push('read-along : ' + rv.fatal);
    else {
      if (!(rv.kara >= 4)) echecs.push('read-along : le karaoké doit découper le texte en mots (.vdc-kara), eu ' + rv.kara);
      if (rv.stopTxt && rv.stopTxt.indexOf('Stop') < 0) echecs.push('read-along : pendant la lecture le bouton doit dire Stop, eu « ' + rv.stopTxt + ' »');
      if (!rv.restaure) echecs.push('read-along : l\'arrêt doit RESTAURER le rendu corrigé (instantané)');
      log('  ' + (rv.kara >= 4 && rv.restaure ? '✓' : '✗') + ' lecture read-along (karaoké ' + rv.kara + ' mots, restauration ' + (rv.restaure ? 'OK' : 'KO') + ')');
    }

    /* ── 📗 LE DICTIONNAIRE DE L'UTILISATEUR (02/10/2026). La carte offrait « 📗 C’est un mot » selon _udEligible : aussi sur des
       abréviations, des nombres, des majuscules… où le clic ne fait rien (104 sur 1 345 sur UD, moteur de l'app), et pour un mot
       ÉLIDÉ elle enregistrait « l'airbnb » alors que le moteur lit « airbnb ». Et rien ne permettait de RETIRER un mot. Elle lit
       désormais udMot, et « 📗 Mes mots » liste les mots avec ✕. Le GESTE, dans la page : marque cliquée → carte → 📗 →
       localStorage, marque partie, liste ; ✕ → stockage vidé, marque revenue ; un AUTRE onglet (événement storage) est suivi ;
       « Mr » (abréviation) n'a pas de 📗. Phrases INVENTÉES, vérifiées hors gold. */
    const ud = await sess.envoyer('Runtime.evaluate', { expression: `(async () => {
      const attendre = (ms) => new Promise(r => setTimeout(r, ms));
      const jusqua = async (f, ms) => { const t0 = Date.now(); for (;;) { let v = null; try { v = f(); } catch (e) {} if (v) return v; if (Date.now() - t0 > ms) return null; await attendre(100); } };
      const z = document.getElementById('vdc-in'); if (!z) return { fatal: 'zone vdc-in absente' };
      const stock = () => { try { return JSON.parse(localStorage.getItem('vdc_userdict') || '[]'); } catch (e) { return ['illisible']; } };
      const signal = () => window.dispatchEvent(new StorageEvent('storage', { key: 'vdc_userdict' }));   // = un autre onglet a écrit
      localStorage.removeItem('vdc_userdict'); signal();   // départ propre
      const marque = (w) => [...z.querySelectorAll('[data-key]')].find((e) => e.textContent === w) || null;
      const taper = async (t, w) => { z.textContent = t; z.dispatchEvent(new InputEvent('input', { bubbles: true })); return await jusqua(() => marque(w), 8000); };
      const carte = async (w) => { const m = marque(w); if (!m) return null; m.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        return await jusqua(() => { const c = document.getElementById('vdc-cardpop'); return (c && c.style.display === 'block') ? c : null; }, 3000); };
      const mots = () => { const d = document.getElementById('vdc-ud'); return d ? { visible: !d.hidden, liste: [...d.querySelectorAll('.vdc-ud-mot')].map((m) => (m.firstChild && m.firstChild.textContent) || '') } : null; };
      const out = {};
      if (!(await taper('Mr Durand arrive demain', 'Mr'))) return { fatal: 'pas de marque sur « Mr »' };
      const cMr = await carte('Mr'); out.mrCarte = !!cMr; out.mrUd = !!(cMr && cMr.querySelector('.vcud'));
      if (!(await taper("on a réservé l'airbnb pour les vacances", "l'airbnb"))) return { fatal: "pas de marque sur « l'airbnb »" };
      const c2 = await carte("l'airbnb"), b = c2 && c2.querySelector('.vcud'); out.ud = !!b; out.mots0 = mots();
      out.conseil = !!(c2 && (c2.textContent || '').indexOf('clique 📗 sur sa correction') >= 0);   // le conseil 🛠️ du mot inconnu nomme le 📗 (02/10/2026)
      if (!b) return out;
      b.click();
      out.stock1 = stock(); out.parti = !!(await jusqua(() => !marque("l'airbnb"), 5000)); out.mots1 = mots();
      const x = [...document.querySelectorAll('#vdc-ud .vdc-ud-mot')].find((m) => m.firstChild && m.firstChild.textContent === 'airbnb');
      const bx = x && x.querySelector('.vdc-ud-x'); out.x = !!bx;
      if (bx) { bx.click(); out.stock2 = stock(); out.revenu = !!(await jusqua(() => { const m = marque("l'airbnb"); return m ? m : null; }, 5000)); out.mots2 = mots(); }
      localStorage.setItem('vdc_userdict', JSON.stringify(['airbnb'])); signal();
      out.autre = { parti: !!(await jusqua(() => !marque("l'airbnb"), 5000)), mots: mots() };
      localStorage.removeItem('vdc_userdict'); signal();   // on rend l'état
      return out;
    })()`, awaitPromise: true, returnByValue: true, timeout: 60000 });
    if (ud.exceptionDetails) throw new Error('📗 dictionnaire : ' + (ud.exceptionDetails.exception || {}).description);
    const uv = ud.result.value || {};
    {
      const c = [];   // chaque défaut NOMMÉ
      if (uv.fatal) c.push('INSTRUMENT : ' + uv.fatal);
      else {
        if (!uv.mrCarte) c.push('la marque « Mr » n\'ouvre pas sa carte');
        else if (uv.mrUd) c.push('la carte de « Mr » (abréviation) offre « 📗 C’est un mot » : le dictionnaire n\'y peut rien, le clic ne ferait rien');
        if (!uv.ud) c.push('la carte de « l\'airbnb » (mot inconnu élidé) n\'offre pas « 📗 C’est un mot »');
        else {
          if (!uv.conseil) c.push('le conseil 🛠️ de la carte de « l\'airbnb » ne nomme pas le 📗 (« clique 📗 sur sa correction »)');
          if (JSON.stringify(uv.stock1) !== '["airbnb"]') c.push('vdc_userdict vaut ' + JSON.stringify(uv.stock1) + ' après 📗, attendu ["airbnb"]' + ((uv.stock1 || []).indexOf("l'airbnb") >= 0 ? ' : le token entier est enregistré, or le moteur lit le radical' : ''));
          if (!uv.parti) c.push('« l\'airbnb » reste marqué après 📗');
          if (!(uv.mots1 && uv.mots1.visible && uv.mots1.liste.indexOf('airbnb') >= 0)) c.push('« 📗 Mes mots » ne montre pas « airbnb » (eu ' + JSON.stringify(uv.mots1) + ')');
          if (!uv.x) c.push('pas de ✕ pour « airbnb » dans « 📗 Mes mots »');
          else {
            if (JSON.stringify(uv.stock2) !== '[]') c.push('✕ laisse vdc_userdict à ' + JSON.stringify(uv.stock2));
            if (!uv.revenu) c.push('après ✕, « l\'airbnb » n\'est pas de nouveau marqué');
            if (uv.mots2 && uv.mots2.visible) c.push('« 📗 Mes mots » reste affiché alors que le dictionnaire est vide');
          }
          if (!(uv.autre && uv.autre.parti && uv.autre.mots && uv.autre.mots.liste.indexOf('airbnb') >= 0)) c.push('un mot ajouté dans un AUTRE onglet (événement storage) n\'est pas suivi : ' + JSON.stringify(uv.autre));
        }
      }
      if (c.length) echecs.push('📗 dictionnaire du site : ' + c.join(' ; '));
      log('  ' + (c.length ? '✗' : '✓') + ' 📗 dictionnaire : « Mr » ' + (uv.mrUd ? 'AVEC 📗' : 'sans 📗') + ', « l\'airbnb » → ' + JSON.stringify(uv.stock1) + ', ✕ → ' + JSON.stringify(uv.stock2)
        + ', autre onglet ' + (uv.autre && uv.autre.parti ? 'suivi' : 'PAS suivi'));
    }

    /* ── CRIBLE DES EXPLICATIONS (demande de Rem, 2026-08-26 : « on se doit, c'est un impératif,
       de bien expliquer les fautes — il va falloir repasser nos règles avec nos exemples au crible »).
       On ne lit pas le code : on CLIQUE chaque correction et on lit la carte que l'utilisateur voit.
       Mesuré ce jour-là AVANT correctif : 3 explications sur 16 (19 %) — et les 3 étaient des accords,
       parce que `_accHint` existait. Tout le versant orthographe rendait « même son, orthographe
       corrigée », qui ne dit pas CE QUI a changé. Le crible a aussi révélé qu'une correction
       d'ESPACEMENT recevait un conseil d'homophone (« remplace par a→avait ») : `_corrFam` la faisait
       tomber dans son `else` attrape-tout.
       ⚠️ MISE EN CHAUFFE OBLIGATOIRE : le lexique du speller charge en différé. Mesurer trop tôt
       conclut « rien détecté » sur les 7 cas orthographiques — piège tombé dedans en direct. */
    const CRIB = [
      // `dys` = famille qui DOIT porter le conseil ancré sur le mot (🛠️). La ponctuation, elle,
      // s'explique par sa RÈGLE (« après une virgule, une espace ») : citer le mot n'y ajoute rien.
      ['orthographe', 'Il ouvre la fenetre du salon.', 1],
      ['orthographe', 'Elle est ellle partie tot.', 1],
      ['orthographe', 'Je vois une grosse fote ici.', 1],
      ['orthographe', 'Il marche dehor sans manteau.', 1],
      ['graphème',    'Je mange une pome sucree.', 1],
      ['élision',     'Je pense que c est fini.', 1],
      ['homophone',   'Il a manger une pomme et il est partie.', 1],
      ['homophone',   'Sa mere et partie hier.', 1],
      ['accord',      'Les chat dorme dans le jardin.', 1],
      ['accord',      'La voiture est bleu.', 1],
      ['majuscule',   'elle arrive demain matin.', 1],
      ['ponctuation', 'Il arrive ,puis il repart .', 0],
      // élargissement 26/08/2026 (demande de Rem) : la CONJUGAISON manquait au crible, et les
      // trois trous que le crible avait lui-même trouvés y entrent comme garde de non-retour.
      ['conjugaison', 'Je fini mon travail ce soir.', 1],
      ['conjugaison', 'Il faut que tu fini ton travail.', 1],
      ['conjugaison', 'Je vais mange en ville demain.', 1],
      ['homophone',   'Les enfants on mange leur soupe.', 1],
      ['participe',   'Il a remplit un sceau tout neuf.', 1],
    ];
    /* Contre-épreuve : ces phrases sont CORRECTES et ne doivent produire AUCUNE correction.
       « Dans ses carnets on voit bien. » était corrigé D'OFFICE en « ont » sur la production du
       26/08/2026 — un FP ROUGE, donc une violation du FP=0, trouvé en élargissant le crible. */
    const CRIB_NOFIRE = [
      'Dans ses carnets on voit bien.',
      'Les enfants, on mange !',
      'Le chat, on le voit souvent.',
      'Je lui parle souvent.',
      'Je vais manger en ville.',
      'Il faut que tu manges ta soupe.',
    ];
    const cr = await sess.envoyer('Runtime.evaluate', { expression: `(async () => {
      const attendre = (ms) => new Promise(r => setTimeout(r, ms));
      const NOFIRE = ${JSON.stringify(CRIB_NOFIRE)};
      const inp = document.getElementById('vdc-in'), out = document.getElementById('vdc-out');
      if (!inp || !out) return { fatal: 'correcteur absent' };
      const corriger = () => [].slice.call(document.querySelectorAll('button'))
        .filter(b => (b.textContent || '').trim() === 'Corriger')[0];
      async function passe(txt) {
        inp.value = txt; inp.dispatchEvent(new Event('input', { bubbles: true }));
        const b = corriger(); if (!b) return null; b.click(); await attendre(600);
        return [].slice.call(out.querySelectorAll('[data-key]'));
      }
      // chauffe : le speller charge en différé — on attend qu'une faute LEXICALE sorte
      let chaud = false;
      for (let t = 0; t < 25 && !chaud; t++) { const c = await passe('Il ouvre la fenetre du salon.'); chaud = !!(c && c.length); }
      if (!chaud) return { fatal: 'speller jamais chargé (25 essais)' };
      const res = [];
      for (const [fam, txt, dys] of ${JSON.stringify(CRIB)}) {
        const chips = await passe(txt);
        if (!chips || !chips.length) { res.push({ fam, txt, dys, muet: true, items: [] }); continue; }
        const items = [];
        for (const ch of chips) {
          ch.click(); await attendre(150);
          const card = document.getElementById('vdc-cardpop');
          const vis = card && card.style.display !== 'none';
          const t = vis ? (card.innerText || '').replace(/\\s+/g, ' ') : '';   // \\s DOUBLÉ : dans ce gabarit une seule barre disparaît, et /s+/ mangeait tous les « s » (« Astuce » ne se lisait plus) — vu le 14/09/2026
          // NE PAS accepter « Pourquoi » : c'est le TITRE de la carte, donc toujours present.
          // Teste le 26/08/2026 : avec lui, couper le fil du conseil laissait la sonde VERTE.
          // Les trois marqueurs retenus sont ancres sur le mot par construction.
          items.push({ chip: (ch.innerText || '').replace(/\\s+/g, ' ').trim(),
                       ancre: !!(t && (t.indexOf('\u{1F6E0}') >= 0 || /Astuce|commande/.test(t))),
                       raison: (function(){ if(!t) return false;
                         var i = t.indexOf('Pourquoi'); if (i < 0) return false;
                         return t.slice(i + 8).replace(/\\s+/g,' ').trim().length >= 25; })(),
                       vide: !vis });
          if (card) card.style.display = 'none';
        }
        res.push({ fam, txt, dys, muet: false, items });
      }
      const nofire = [];
      for (const txt of ${JSON.stringify([])}.concat(NOFIRE)) {
        const chips = await passe(txt);
        if (chips && chips.length) nofire.push({ txt, vus: chips.map(c => (c.innerText || '').replace(/\\s+/g, ' ').trim()) });
      }
      // ⭐ 14/09/2026 (rapport de Rem sur « nous ira ») : ce que l'utilisateur LIT sous les corrections — le conseil de SA faute,
      // plus le bloc « Stade : alphabétique… » qui « est là tout le temps et ne veut rien dire »
      await passe('nous ira');
      const sousCorrections = out.innerText || '';   // blancs normalisés CÔTÉ NODE (voir la barre doublée plus haut)
      const compteur = (document.getElementById('vdc-count') || {}).innerText || '';
      // ⭐ lot 2 (14/09/2026) : la CARTE d'une correction de déterminant cite le NOM qui commande (le 💡 remontait « Il » en arrière)
      const ch2 = await passe('Il a une chien');
      let carteGenre = '';
      const puce = (ch2 || []).find(c => /une/.test(c.innerText || ''));
      if (puce) { puce.click(); await attendre(150); const cp = document.getElementById('vdc-cardpop');
        carteGenre = (cp && cp.style.display !== 'none') ? (cp.innerText || '') : ''; if (cp) cp.style.display = 'none'; }
      return { res, nofire, sousCorrections, compteur, carteGenre };
    })()`, awaitPromise: true, returnByValue: true, timeout: 240000 });
    if (cr.exceptionDetails) throw new Error('crible : ' + (cr.exceptionDetails.exception || {}).description);
    const cv2 = cr.result.value || {};
    if (cv2.fatal) echecs.push('crible explications : ' + cv2.fatal);
    else {
      let tot = 0, avec = 0, sansCarte = 0;
      const muets = [];
      for (const r of cv2.res) {
        if (r.muet) { muets.push(r.fam + ' « ' + r.txt + ' »'); continue; }
        for (const it of r.items) { tot++; if (it.raison) avec++; if (it.vide) sansCarte++;
          if (!it.raison) echecs.push('crible : « ' + it.chip + ' » (' + r.fam + ') ne donne AUCUNE raison — la carte ne dit pas pourquoi');
          // exigence FORTE sur les familles dys : le conseil doit citer CE mot, pas réciter une règle
          if (r.dys && !it.ancre) echecs.push('crible : « ' + it.chip + ' » (' + r.fam + ') sans conseil ANCRÉ sur le mot — phrase de manuel'); }
      }
      // PLANCHER : aucune correction ne doit être sans raison, et le corpus doit rester détecté.
      // Le 26/08/2026 : 18/18 après correctif (19 % avant). Un rouge ici = une régression d'explication.
      for (const nf of (cv2.nofire || []))
        echecs.push('crible NOFIRE : « ' + nf.txt +' » est CORRECT et ne doit rien produire — eu ' + JSON.stringify(nf.vus));
      if (sansCarte) echecs.push('crible : ' + sansCarte + ' correction(s) sans carte au clic');
      const sc = String(cv2.sousCorrections || '').replace(/\s+/g, ' ');
      if (/Stade/.test(sc)) echecs.push('sous les corrections de « nous ira » : un « Stade » est encore affiché — « ' + sc.slice(0, 200) + ' »');
      if (sc.indexOf('ne prend pas la terminaison de « il »') < 0) echecs.push('sous les corrections de « nous ira » : pas le conseil de conjugaison — « ' + sc.slice(0, 200) + ' »');
      log('  ' + (!/Stade/.test(sc) && sc.indexOf('ne prend pas la terminaison de « il »') >= 0 ? '✓' : '✗') + ' sous les corrections de « nous ira » : le conseil de conjugaison, aucun « Stade »');
      const cg = String(cv2.carteGenre || '').replace(/\s+/g, ' '), cpt = String(cv2.compteur || '').replace(/\s+/g, ' ');
      const okGenre = cg.indexOf('le nom « chien » (masculin) qui commande') >= 0 && cg.indexOf('« Il »') < 0;
      if (!okGenre) echecs.push('carte de « Il a une chien » : le 💡 doit citer le nom qui commande, pas « Il » lu en arrière — « ' + cg.slice(0, 200) + ' »');
      const okCpt = cpt.indexOf('ouvrir sa carte') >= 0 && !/basculer/.test(cpt);
      if (!okCpt) echecs.push('compteur des corrections : un clic ouvre la CARTE, le libellé ne doit plus promettre une bascule — « ' + cpt.slice(0, 160) + ' »');
      log('  ' + (okGenre && okCpt ? '✓' : '✗') + ' carte « Il a une chien » : le nom qui commande ; compteur : un clic ouvre la carte');
      if (muets.length > 2) echecs.push('crible : ' + muets.length + ' phrase(s) sans aucune détection — ' + muets.join(' · '));
      let ancres = 0, dysTot = 0;   // ce compte est REPORTÉ dans le verdict final, y compris en --check
      for (const r of cv2.res) if (!r.muet && r.dys) for (const it of r.items) { dysTot++; if (it.ancre) ancres++; }
      log('  ' + (avec === tot && ancres === dysTot && tot >= 12 ? '✓' : '✗') + ' crible des explications : ' +
          avec + '/' + tot + ' donnent une RAISON · ' + ancres + '/' + dysTot + ' un conseil ANCRÉ sur le mot' +
          (muets.length ? ' · ' + muets.length + ' phrase(s) non détectée(s)' : ''));
      global.__CRIBLE_RES = avec + '/' + tot + ' raison · ' + ancres + '/' + dysTot + ' ancré';
    }

    /* ── 🎯 REPÈRE LA FAUTE (audit 2026-08-13) : une vraie boucle — phrase affichée en mots
       cliquables, réponse, feedback avec score. Déterministe : cliquer un mot produit TOUJOURS
       un verdict (Exact / ailleurs / était correcte) + le bouton « Phrase suivante ». */
    const rp = await sess.envoyer('Runtime.evaluate', { expression: `(async () => {
      const attendre = (ms) => new Promise(r => setTimeout(r, ms));
      const bd = document.getElementById('vdd-btn'); if (!bd) return { fatal: 'dictée absente' };
      bd.click(); await attendre(400);
      const brp = document.getElementById('vdd-repere'); if (!brp) return { fatal: 'bouton 🎯 absent' };
      brp.click(); await attendre(400);
      // 18/10/2026 : le mode charge lui-même le dictionnaire (« ⏳ Chargement du dictionnaire… ») — on attend la phrase
      for (let t = 0; t < 80 && document.querySelectorAll('.vdd-rmot').length < 3; t++) await attendre(250);
      const mots = document.querySelectorAll('.vdd-rmot');
      if (mots.length < 3) return { fatal: 'phrase non affichée (' + mots.length + ' mots)' };
      mots[0].click(); await attendre(400);
      const fb = (document.getElementById('vdd-fb').textContent || '');
      return { nMots: mots.length,
        verdict: fb.indexOf('Exact') >= 0 || fb.indexOf('ailleurs') >= 0 || fb.indexOf('correcte.') >= 0,
        score: /Score repère : \\d+ \\/ \\d+/.test(fb),
        suivant: !!document.getElementById('vdd-rnext') };
    })()`, awaitPromise: true, returnByValue: true, timeout: 30000 });
    if (rp.exceptionDetails) throw new Error('repère : ' + (rp.exceptionDetails.exception || {}).description);
    const pv = rp.result.value || {};
    if (pv.fatal) echecs.push('repère la faute : ' + pv.fatal);
    else {
      if (!pv.verdict) echecs.push('repère la faute : cliquer un mot doit produire un verdict');
      if (!pv.score) echecs.push('repère la faute : le score « Score repère : N / M » doit s\'afficher');
      if (!pv.suivant) echecs.push('repère la faute : le bouton « Phrase suivante » doit exister');
      log('  ' + (pv.verdict && pv.score && pv.suivant ? '✓' : '✗') + ' 🎯 repère la faute (' + pv.nMots + ' mots cliquables, verdict+score+suivant)');
    }

    /* ── ✍️ CONJUGUE (2026-08-19) : écouter → ÉCRIRE la forme du verbe (production, pas
       reconnaissance). Déterministe : une réponse fausse (« zzzz ») produit TOUJOURS un verdict
       (« Forme attendue » / « Presque » / « Bon verbe ») + le score + « Phrase suivante ». La
       lecture vocale est lancée mais pas attendue (flag autoplay du banc). */
    const cj = await sess.envoyer('Runtime.evaluate', { expression: `(async () => {
      const attendre = (ms) => new Promise(r => setTimeout(r, ms));
      const bc = document.getElementById('vdd-conj'); if (!bc) return { fatal: 'bouton ✍️ absent' };
      bc.click(); await attendre(500);
      for (let t = 0; t < 80 && !document.getElementById('vdd-cin'); t++) await attendre(250);   // conjugaisons + étiqueteur (18/10)
      const inp = document.getElementById('vdd-cin');
      if (!inp) return { fatal: 'trou de conjugaison non affiché' };
      inp.value = 'zzzz';
      document.getElementById('vdd-cok').click(); await attendre(400);
      const fb = (document.getElementById('vdd-fb').textContent || '');
      return { verdict: fb.indexOf('Forme attendue') >= 0 || fb.indexOf('Presque') >= 0 || fb.indexOf('Bon verbe') >= 0,
        score: /Score conjugaison : \\d+ \\/ \\d+/.test(fb),
        srs: fb.indexOf('à revoir dans') >= 0,
        suivant: !!document.getElementById('vdd-cnext') };
    })()`, awaitPromise: true, returnByValue: true, timeout: 30000 });
    /* v2 — TRANSFORMATION 3s↔3p : proposée quand la lecture du verbe est en 3e personne et que
       CONJ_C connaît la forme jumelle. Les verbes en 3e personne dominent le pool : on relance
       jusqu'à la voir (15 tours max), puis on répond FAUX → le verdict « On écrit : … » doit
       tomber. Ne jamais la trouver en 15 tours = elle est morte → échec explicite. */
    const ct = await sess.envoyer('Runtime.evaluate', { expression: `(async () => {
      const attendre = (ms) => new Promise(r => setTimeout(r, ms));
      for (let tour = 0; tour < 15; tour++) {
        const inp2 = document.getElementById('vdd-ctin');
        if (inp2 && !inp2.disabled) {
          inp2.value = 'zzz';
          document.getElementById('vdd-ctok').click(); await attendre(300);
          const f2 = (document.getElementById('vdd-ctfb').textContent || '');
          return { tours: tour, verdict: f2.indexOf('On écrit') >= 0, score2: /Score conjugaison : \\d+ \\/ \\d+/.test(document.getElementById('vdd-cscore2').textContent || '') };
        }
        const nx = document.getElementById('vdd-cnext'); if (!nx) return { fatal: 'ni transformation ni « Phrase suivante »' };
        nx.click(); await attendre(450);
        const i1 = document.getElementById('vdd-cin'); if (!i1) return { fatal: 'trou absent au tour ' + tour };
        i1.value = 'zzzz'; document.getElementById('vdd-cok').click(); await attendre(350);
      }
      return { fatal: 'transformation jamais proposée en 15 tours' };
    })()`, awaitPromise: true, returnByValue: true, timeout: 60000 });
    if (ct.exceptionDetails) throw new Error('transformation : ' + (ct.exceptionDetails.exception || {}).description);
    const tv = ct.result.value || {};
    if (tv.fatal) echecs.push('conjugue v2 : ' + tv.fatal);
    else {
      if (!tv.verdict) echecs.push('conjugue v2 : une forme fausse doit produire « On écrit : … »');
      if (!tv.score2) echecs.push('conjugue v2 : le score doit se mettre à jour après la transformation');
      log('  ' + (tv.verdict && tv.score2 ? '✓' : '✗') + ' ✍️ conjugue v2 (transformation 3s↔3p au tour ' + tv.tours + ')');
    }
    if (cj.exceptionDetails) throw new Error('conjugue : ' + (cj.exceptionDetails.exception || {}).description);
    const cv = cj.result.value || {};
    if (cv.fatal) echecs.push('conjugue : ' + cv.fatal);
    else {
      if (!cv.verdict) echecs.push('conjugue : une réponse fausse doit produire un verdict avec la forme attendue');
      if (!cv.score) echecs.push('conjugue : le score « Score conjugaison : N / M » doit s afficher');
      if (!cv.suivant) echecs.push('conjugue : le bouton « Phrase suivante » doit exister');
      log('  ' + (cv.verdict && cv.score && cv.suivant ? '✓' : '✗') + ' ✍️ conjugue (verdict+score+suivant, SRS ' + (cv.srs ? 'nourri' : 'déjà connu') + ')');
    }

    /* ── CHEMIN FRAIS (bug du 2026-08-19) : page NEUVE → dictée → ✍️ Conjugue, SANS ouvrir le
       correcteur. CONJ_F se charge en async à l'ouverture du CORRECTEUR : le premier jour, ce
       chemin — celui de Rem — donnait « Pas de verbe conjugable » à CHAQUE clic, et le banc ne
       le voyait pas parce que ses cas correcteur précédents avaient déjà chargé les tables.
       Onglet neuf : le mode doit charger LUI-MÊME (⏳) puis afficher le trou. */
    let sess2 = null;
    try {
      sess2 = await connecter(await cible(dbg, 'about:blank'));
      await sess2.envoyer('Page.enable'); await sess2.envoyer('Runtime.enable');
      await sess2.envoyer('Page.navigate', { url });
      let pret2 = false;
      for (let i2 = 0; i2 < 300 && !pret2; i2++) {
        try { const q2 = await sess2.envoyer('Runtime.evaluate',
          { expression: '(document.readyState === "complete") && location.pathname.indexOf("omega-pendu") >= 0', returnByValue: true });
          pret2 = q2.result.value === true; } catch (e) {}
        if (!pret2) await attendre(200);
      }
      if (!pret2) throw new Error('onglet frais : page non chargée');
      const fr = await sess2.envoyer('Runtime.evaluate', { expression: `(async () => {
        const attendre = (ms) => new Promise(r => setTimeout(r, ms));
        const bd = document.getElementById('vdd-btn'); if (!bd) return { fatal: 'dictée absente' };
        bd.click(); await attendre(400);
        const bc = document.getElementById('vdd-conj'); if (!bc) return { fatal: 'bouton ✍️ absent' };
        bc.click();
        const t0 = Date.now(); let charge = false;
        while (Date.now() - t0 < 25000) {
          if (document.getElementById('vdd-cin')) { charge = true; break; }
          const fb = (document.getElementById('vdd-fb').textContent || '');
          if (fb.indexOf('pas pu se charger') >= 0) return { fatal: 'chargement des conjugaisons en échec' };
          if (fb.indexOf('Pas de verbe conjugable') >= 0) return { fatal: 'régression : « Pas de verbe conjugable » sur page fraîche' };
          await attendre(300);
        }
        if (!charge) return { fatal: 'trou jamais affiché en 25 s (chargement async mort)' };
        document.getElementById('vdd-cin').value = 'zzzz';
        document.getElementById('vdd-cok').click(); await attendre(400);
        const fb2 = (document.getElementById('vdd-fb').textContent || '');
        return { verdict: fb2.indexOf('Forme attendue') >= 0 || fb2.indexOf('Presque') >= 0 || fb2.indexOf('Bon verbe') >= 0, ms: Date.now() - t0 };
      })()`, awaitPromise: true, returnByValue: true, timeout: 40000 });
      if (fr.exceptionDetails) throw new Error((fr.exceptionDetails.exception || {}).description);
      const fv = fr.result.value || {};
      if (fv.fatal) echecs.push('conjugue chemin frais : ' + fv.fatal);
      else if (!fv.verdict) echecs.push('conjugue chemin frais : pas de verdict après réponse fausse');
      else log('  ✓ ✍️ conjugue sur PAGE FRAÎCHE (conjugaisons auto-chargées en ' + fv.ms + ' ms)');
    } catch (e) { echecs.push('conjugue chemin frais : ' + e.message); }
    finally { if (sess2) sess2.fermer(); }

    /* ⭐ 24/09/2026 — LE PENDU : SA CONFIG AU CHARGEMENT, ET RIEN DE PERDU EN RANGEANT.
       Trois questions, sur une page FRAÎCHE parce que c est l état du chargement qui est en cause.

       ① LA CONFIGURATION OPTIMALE EST-ELLE ACTIVE TOUTE SEULE ? Avant le 24/09, la page démarrait avec
         3 réglages sur 46 (≈ 2,6 % de parties gagnées) et son propre bouton disait « À cliquer en
         premier » : elle livrait un état qu elle demandait de ne pas garder. Mesuré après : 27.
         Le plancher est à 20 et non à 27 exactement, parce que `ui_syncAssembledColor()` peut
         légitimement déplacer un réglage d une famille à l autre ; ce qu on garde, c est que le
         préréglage a bien été appliqué, pas un nombre au réglage près.

       ② LES 46 RÉGLAGES SONT-ILS TOUS LÀ ? Replié n est pas retiré : le menu les masque, il ne les
         supprime pas. Un rangement qui en perdrait un rougirait ici.

       ③ LES CONTRÔLES SONT-ILS TOUS LÀ ? C est le « sans rien perdre » de Rem, écrit noir sur blanc :
         l inventaire ci-dessous est l état AVANT rangement (11 actions + 12 champs, relevé le 24/09).
         Il est gelé exprès : retirer un contrôle devient une décision qu on écrit, pas un oubli.
         ⚠️ On interroge le DOM, donc un contrôle REPLIÉ compte comme présent — c est voulu : il est
         atteignable en un clic. Ce qui est interdit, c est qu il DISPARAISSE. */
    let sess3 = null;
    try {
      const ACTIONS = ['ui_startGame()', 'applyReferenceConfig()', 'ui_runStep()', 'ui_runUntilEnd()',
        'ui_abortGame()', 'ui_resetLearning()', 'omega_runMeasurementExport(200, 12345)',
        'omega_runDriverComparisonExport(200, 12345)', 'ui_trainThetaFromUI()', 'ui_sweepBetaFromUI()',
        'ui_exportOSLTrajectory()'];
      const CHAMPS = ['input-word', 'btn-reset-engine', 'train-steps', 'train-batch', 'train-seed',
        'sweep-bmin', 'sweep-bmax', 'sweep-bstep', 'sweep-batch', 'osl-w', 'osl-c', 'osl-eta'];
      sess3 = await connecter(await cible(dbg, 'about:blank'));
      await sess3.envoyer('Page.enable'); await sess3.envoyer('Runtime.enable');
      await sess3.envoyer('Page.navigate', { url });
      let pret3 = false;
      for (let i3 = 0; i3 < 300 && !pret3; i3++) {
        try { const q3 = await sess3.envoyer('Runtime.evaluate',
          { expression: '(document.readyState === "complete") && !!document.getElementById("toggle-grid")', returnByValue: true });
          pret3 = q3.result.value === true; } catch (e) {}
        if (!pret3) await attendre(200);
      }
      if (!pret3) throw new Error('onglet frais : la page du pendu ne se charge pas');
      let vu = null;
      for (let i3 = 0; i3 < 60; i3++) {          // un ÉTAT, pas un délai : le préréglage suit le smoke d amorçage
        await attendre(300);
        const r3 = await sess3.envoyer('Runtime.evaluate', { returnByValue: true, expression: `({
          total: document.querySelectorAll('#toggle-grid .toggle-item').length,
          actifs: document.querySelectorAll('#toggle-grid .toggle-item.on').length,
          actions: [...document.querySelectorAll('.game-controls [onclick]')].map(e => e.getAttribute('onclick')),
          champs: [...document.querySelectorAll('.game-controls [id]')].map(e => e.id)
        })` });
        vu = (r3.result || {}).value || null;
        if (vu && vu.actifs >= 20) break;
      }
      if (!vu) throw new Error('onglet frais : rien lu dans la page du pendu');
      if (vu.actifs < 20) echecs.push('pendu : la configuration optimale n est PAS active au chargement ('
        + vu.actifs + ' réglages sur ' + vu.total
        + ' ; avant le 24/09 la page démarrait à 3, soit ≈ 2,6 % de parties gagnées)');
      if (vu.total !== 49) echecs.push('pendu : ' + vu.total   // 46 → 49 le 05/11/2026 (fusion sans-longueur) : cases 🧩 partition + 🧯 support (oubli PR #1176) + 🕶️ mode sans longueur
        + ' réglages dans la grille au lieu de 49 — replier n est pas retirer');
      for (const a of ACTIONS) if (vu.actions.indexOf(a) < 0)
        echecs.push('pendu : le contrôle « ' + a + ' » a DISPARU des commandes — le rangement a perdu quelque chose');
      for (const c of CHAMPS) if (vu.champs.indexOf(c) < 0)
        echecs.push('pendu : le champ #' + c + ' a DISPARU des commandes — le rangement a perdu quelque chose');
      /* ④ LA GRILLE D INSTRUMENTS — RÉORGANISÉE, PAS CACHÉE (Rem : « pas mal d espace vide »).
         Mesuré à 1440 px avant de toucher à quoi que ce soit : trois panneaux de 786 / 786 / 1648 px,
         le troisième imposant sa hauteur aux deux autres, étirés à vide sur 862 px chacun. Il portait
         DEUX titres : scindé, les quatre blocs tiennent sur une ligne et la page perd 21 % de hauteur.
         ⚠️ Chrome headless démarre en 800×600 : sans forcer la largeur, cette garde mesurerait la mise
         en page étroite et ne dirait RIEN de ce qu on vient de faire. */
      for (const [larg, lignesAttendues] of [[1440, 1], [1200, 0]]) {
        await sess3.envoyer('Emulation.setDeviceMetricsOverride',
          { width: larg, height: 950, deviceScaleFactor: 1, mobile: false });
        await attendre(600);
        const rg = await sess3.envoyer('Runtime.evaluate', { returnByValue: true, expression: `({
          panneaux: document.querySelectorAll('.instrument-grid > .panel').length,
          lignes: new Set([...document.querySelectorAll('.instrument-grid > .panel')]
                    .map(p => Math.round(p.getBoundingClientRect().top))).size,
          tronquees: [...document.querySelectorAll('.module-formula')]
                    .filter(e => e.scrollWidth > e.clientWidth + 1).length,
          scrollX: document.documentElement.scrollWidth > innerWidth
        })` });
        const gr = (rg.result || {}).value || {};
        if (gr.panneaux !== 4) echecs.push('pendu : ' + gr.panneaux + ' panneaux dans la grille au lieu de 4 (à '
          + larg + " px) — le panneau des statistiques en portait deux, il doit rester séparé");
        if (gr.tronquees) echecs.push('pendu : ' + gr.tronquees + ' formule(s) ROGNÉE(S) à ' + larg
          + " px — une formule coupée n est pas une formule");
        if (gr.scrollX) echecs.push('pendu : la page déborde horizontalement à ' + larg + ' px');
        if (lignesAttendues && gr.lignes !== lignesAttendues)
          echecs.push('pendu : la grille fait ' + gr.lignes + ' ligne(s) à ' + larg + ' px au lieu de '
            + lignesAttendues + " — les quatre panneaux ne tiennent plus côte à côte, le vide revient");
      }
      /* ⑤ LE MOT NE SE COUPE PAS (25/09/2026, rapport de Rem : « le mot est coupé dans le pendu,
         c est visuellement pas fou »). C était MOI : en rétrécissant la colonne du jeu de 447 à 280 px
         pour combler le vide, la zone du mot tombait à 239 px et seul un mot de SEPT lettres y tenait
         sur une ligne — or le tirage du jeu va de 7 à 15. Presque chaque partie affichait donc un mot
         brisé en deux ou trois morceaux ; pour un lecteur dys, un mot brisé n est plus un mot.
         On vérifie à 1440 px, de 7 à 19 lettres, que les lettres sont toutes sur la MÊME ligne — le
         remède étant de RESSERRER les lettres, jamais de passer à la ligne. */
      await sess3.envoyer('Emulation.setDeviceMetricsOverride',
        { width: 1440, height: 950, deviceScaleFactor: 1, mobile: false });
      await attendre(500);
      const MOTS = ['FENETRE', 'MONTAGNE', 'ORDINATEUR', 'ANNIVERSAIRE', 'EXTRAORDINAIRE',
        'CIRCONSTANCIELLE', 'ANTICONSTITUTIONNEL'];
      for (const mot of MOTS) {
        const rm = await sess3.envoyer('Runtime.evaluate', { awaitPromise: true, returnByValue: true,
          expression: `(async () => {
            document.getElementById('input-word').value = ${JSON.stringify(mot)};
            ui_startGame();
            await new Promise(r => setTimeout(r, 400));
            const wd = document.getElementById('word-display');
            const s = [...wd.querySelectorAll('.letter-slot')];
            return { lettres: s.length,
              lignes: new Set(s.map(x => Math.round(x.getBoundingClientRect().top))).size };
          })()` });
        const vm = (rm.result || {}).value || {};
        if (vm.lignes !== 1)
          echecs.push('pendu : le mot « ' + mot + ' » (' + mot.length + ' lettres) s affiche sur '
            + vm.lignes + " ligne(s) — un mot brisé n est plus un mot");
        else if (vm.lettres !== mot.length)
          echecs.push('pendu : « ' + mot + ' » affiche ' + vm.lettres + ' cases pour ' + mot.length + ' lettres');
      }
      log('  ✓ ✏️ pendu : le mot tient sur UNE ligne de ' + MOTS[0].length + ' à '
          + MOTS[MOTS.length - 1].length + ' lettres (les lettres se resserrent, le mot ne se coupe pas)');
      await sess3.envoyer('Emulation.clearDeviceMetricsOverride', {});
      log('  ✓ 🎯 pendu : config optimale active au chargement (' + vu.actifs + '/' + vu.total
          + ' réglages), ' + ACTIONS.length + ' actions et ' + CHAMPS.length + ' champs tous présents');
    } catch (e) { echecs.push('pendu (onglet frais) : ' + e.message); }
    finally { if (sess3) sess3.fermer(); }

    if (echecs.length) { console.error('\n✗ NAVIGATEUR RÉEL — ' + echecs.length + ' échec(s) :\n  ' + echecs.join('\n  ')); code = 1; }
    else console.log('✓ NAVIGATEUR RÉEL : ' + CAS.length + ' cas + révision espacée + read-along + 📗 dictionnaire (carte, Mes mots), vérifiés dans Chrome (DOM et localStorage lus) · crible explications ' + (global.__CRIBLE_RES || 'n/a') + '.');
  } catch (e) {
    console.error('✗ NAVIGATEUR RÉEL : ' + e.message); code = 1;
  }
  nettoyer();
  process.exit(code);
}
main();
