// chargeur partiel voulu : côté app, seul le rendu de la DICTÉE est exécuté (diagnoseSentence et ses textes) ; les marques du correcteur viennent du produit par charger_node.js — liste n° 614
// TEXTES D'EXPLICATION du correcteur — la sonde née de l'AUDIT du 11/09/2026 dans le vrai Chrome
// (dictee/AUDIT_CORRECTEUR_2026-09-11.md, §2). Le moteur y était juste sur 24 phrases ; les TEXTES, non :
// « clé → clés : remplace le verbe par mordre » (un nom), « c'est « ma » (singulier) qui commande → heures »
// (le cardinal « huit » est à côté), « château : é ferme, è ouvre » (un circonflexe), aucun 💡 sur -er/-é,
// c'est/s'est générique, « avont → avons : ce son s'écrit s » (une terminaison), « aujourdhui : les accents
// s'entendent » (une apostrophe manque). Aucun test ne lisait ces textes : ils dérivaient sans témoin.
// ÉLARGIE le 14/09/2026 (rapport de Rem sur « nous ira » : le bloc « Stade » « est là tout le temps, elle veut rien dire ») :
// l'audit de TOUS les conseils, règle par règle, a trouvé une vingtaine de règles dont le conseil ne parlait pas de leur faute.
//
// Ce que la sonde garde, sur le moteur de l'EXTENSION chargé comme le produit (mêmes assets) :
//   1) pour chaque phrase, le 💡 (ctxHint → f.hint) et la ligne « remèdes » (remedTip via diagnoseAll)
//      CONTIENNENT ce qu'ils doivent, et ne contiennent PLUS ce qui était faux ;
//   2) la COUCHE DYS PARTAGÉE (conseils, table des familles, phrases-tests) est la même, octet pour octet, dans l'app et
//      l'extension — et elle n'est définie qu'UNE fois (une 2e définition plus bas l'écraserait en silence) ;
//   3) le ROUTAGE règle → famille est le même des deux côtés : _corrFam de l'app (extrait et exécuté) contre flagsToFacts
//      de l'extension, sur les corrections des phrases inventées ET sur chaque nom de règle du moteur ;
//   4) chaque nom de règle du moteur est classé par son NOM (table ou nom reconnu), jamais par le repli « homophone » —
//      c'est ce repli qui donnait « remplace par a→avait » au point final ;
//   5) le correcteur n'affiche plus de « Stade » (app, panneau, bulle) ; la dictée garde le sien.
//   6) lot 2 : les cartes du site et la copie du panneau.
//   7) lot 3 : la DICTÉE — le retour que check() écrit (faits, stade, conseils), exécuté tel quel : le mot oublié est dit, une lettre
//      muette ou qui s'entend est nommée comme telle (le stade et le conseil suivent), les mots collés/coupés sont un découpage.
//   8) lot 4 : les NOTES de grammaire de la dictée ne contredisent jamais la forme attendue (balayage des 333 phrases), et/est n'est
//      pas un accord, -er/-é/-ez est la forme du verbe, un trait d'union oublié ou en trop est vu.
//   node dictee/textes_probe.js            (sortie 1 = rouge)
'use strict';
const fs = require('fs'), path = require('path'), zlib = require('zlib');
const ROOT = path.join(__dirname, '..'), EXT = path.join(ROOT, 'extension');

// ⭐ 14/10/2026 (liste n° 25) : le CHARGEUR UNIQUE (extension/charger_node.js) — les tables de l'extension, modèle OS et confusables compris.
const D = require(path.join(EXT, 'charger_node.js'))({ ext: EXT });
const rd = (f) => fs.readFileSync(path.join(EXT, 'assets', f));
const gz = (f) => zlib.gunzipSync(rd(f)).toString('utf8');

// Chaque cas : la phrase, puis par mot corrigé ce que le 💡 doit contenir (oui) / ne plus contenir (non),
// et pour la ligne « remèdes » (toutes familles confondues) les mêmes attentes.
const CAS = [
  { t: 'Elle répond aux lettre de ses amis.',   // ⭐ 04/10/2026 : « aux », « divers », « certaines »… (déterminants pluriels du lot du 04/10) commandent aussi le 💡
    mots: { lettre: { sugg: 'lettres', oui: ['« aux » (pluriel)'] } } },
  { t: 'Il connaît quelque enfants.',   // ⭐ 04/10/2026 : « quelque » + nom pluriel — c'est le NOM qui suit qui commande
    mots: { quelque: { sugg: 'quelques', oui: ['« enfants » (pluriel)'] } } },
  { t: 'Il commence à mange sa soupe.',   // ⭐ 04/10/2026 : le présent en -e après « à » → infinitif : la leçon dit l'infinitif, pas « qui commande »
    mots: { mange: { sugg: 'manger', oui: ['mordre', 'infinitif « manger »'] } },
    remed: { oui: ['l’INFINITIF en -er', '« mordre »'], non: ['QUI COMMANDE'] } },
  { t: 'Elle garde ses petit-enfant le mercredi.',   // ⭐ 05/11/2026 (liste n° 377) : le pluriel du nom composé a sa leçon, plus celle du mot collé
    mots: { petit: { sugg: 'petits' } }, remed: { oui: ['dans un nom composé'], non: ['mot collé'] } },
  { t: 'Que pense-tu de ce film ?',   // ⭐ 05/11/2026 (liste n° 377) : « pense-tu » → penses-tu est une faute de personne, pas un mot collé
    mots: { pense: { sugg: 'penses' } }, remed: { oui: ['avec « je » ou « tu »'], non: ['mot collé'] } },
  // ⭐ 08/10/2026 — relecture des explications sur les 259 fautes de la batterie Python rejouées sur le produit : 9 textes faux
  { t: 'La robe de mon frère est vert.',   // l'attribut : « de mon » est un complément, ce n'est pas lui qui commande
    mots: { vert: { sugg: 'verte', oui: ['« La » (féminin)'], non: ['« mon »'] } } },
  { t: "Je pense qu'elle est sorti.",   // le pronom ÉLIDÉ commande, pas le « Je » d'avant
    mots: { sorti: { sugg: 'sortie', oui: ['« elle » (féminin)'], non: ['« Je »'] } } },
  { t: 'Ton cousin et toi parle fort.',   // « parlez » : le contrôleur est « vous » — pas « Ton (singulier) »
    mots: { parle: { sugg: 'parlez', non: ['qui commande'] } } },
  { t: 'Tu nous serait utile.',   // « serais » : le pronom cité doit être une personne que la suggestion porte
    mots: { serait: { sugg: 'serais', non: ['« nous »'] } } },
  { t: 'Courir ce marathon demandent du courage.',   // l'infinitif sujet commande, pas « ce »
    mots: { demandent: { sugg: 'demande', oui: ['« Courir » (singulier)'], non: ['« ce »'] } } },
  { t: 'Quelle joli jardin.',   // /^quelle?$/ ne lisait pas « quel » : le 💡 citait l'adjectif
    mots: { Quelle: { sugg: 'Quel', oui: ['le nom « jardin »'], non: ['« joli »'] } } },
  { t: 'Elle a aimer chanter.',   // la phrase-test s'arrête avant l'infinitif qui suit (« Elle a mordu chanter » ne se dit jamais)
    mots: { aimer: { sugg: 'aimé', oui: ['« Elle a mordu… »'], non: ['mordu chanter'] } } },
  { t: 'Tu peut venir ce soir.',   // peut → peux : la personne, pas la phrase-test peu / peut
    mots: { peut: { sugg: 'peux', oui: ['tu peux'], non: ['pouvait'] } } },
  { t: 'Le matin il sont fatigués.',   // un pronom corrigé est commandé par le VERBE qui suit
    mots: { il: { sugg: 'ils', non: ['qui commande'] } },
    remed: { oui: ['le verbe est au PLURIEL', 'prend son « s »'], non: ['avec « je » ou « tu »', 'regarde ce qui commande'] } },   // liste n° 698 : l'explication nomme le verbe, plus « regarde ce qui commande »
  { t: 'Je met la table.',   // un VERBE qui prend -s, c'est je/tu — jamais « le s du pluriel »
    mots: { met: { sugg: 'mets' } },
    remed: { oui: ['avec « je » ou « tu », ce verbe prend un -s'], non: ['du pluriel'] } },
  { t: 'Les filles ont prit le train.',   // la FORME du participe : le féminin fait entendre la lettre
    mots: { prit: { sugg: 'pris' } },
    remed: { oui: ['au féminin, « prise »', 'on y entend le « s »'], non: ['COD placé AVANT'] } },
  { t: 'Elle a dut rentrer.',
    mots: { dut: { sugg: 'dû' } },
    remed: { oui: ['le participe de « devoir » s’écrit « dû »'], non: ['COD placé AVANT'] } },
  { t: 'Demain je rangé la cave.',   // le FUTUR, pas « repère qui commande »
    mots: { 'rangé': { sugg: 'rangerai' } },
    remed: { oui: ['FUTUR', 'je rangerai'], non: ['QUI COMMANDE'] } },
  { t: 'Je fini mon travail.',   // 12/09/2026 : « personne du verbe » ouvre enfin le 💡 au pronom gouverneur
    mots: { fini: { sugg: 'finis', oui: ['« Je »', 'qui commande'] } } },   // le gouverneur cite le mot de la phrase, majuscule comprise
  { t: 'Nous allez au parc.',   // rapport de Rem, 15/09 : le remède citait « il », qui n'est pas dans la phrase
    mots: { allez: { sugg: 'allons' } },
    remed: { oui: ['« nous » ne prend pas la terminaison de « vous »', 'on écrit « nous allons »'], non: ['« il »'] } },
  { t: 'Nous mangeames bien.',   // « là c'est de la conjugaison » (Rem) : le remède était celui des ACCENTS
    mots: { mangeames: { sugg: 'mangeâmes', non: ['qui commande'] } },   // 12/09 : accent seul → pas de 💡 gouverneur (la personne est juste)
    remed: { oui: ['la personne est JUSTE', 'nous mangeâmes'], non: ['Photographie le mot', 'hospital'] } },
  { t: "Je ne sais pas ou j'ai mis mes clé, peut etre dans la cuisine.",
    mots: { 'clé': { sugg: 'clés', oui: ['« mes » (pluriel)'] } },
    remed: { oui: ['clé » → « clés » : il manque le « s » du pluriel'], non: ['mordre'] } },
  { t: 'Ma mere ma dit de rentré avant huit heure.',
    mots: { heure: { sugg: 'heures', oui: ['« huit » (pluriel)'], non: ['« ma »'] },
            'rentré': { sugg: 'rentrer', oui: ['mordre', 'infinitif « rentrer »', 'participe « rentré »'] } } },
  { t: "Je suis allé a la plage et j'ai manger des glace.",
    mots: { manger: { sugg: 'mangé', oui: ['mordu', 'participe « mangé »', 'infinitif « manger »'] } } },
  { t: "Elle c'est trompé de chemin, sa arrive a tout le monde.",
    mots: { "c'est": { sugg: "s'est", oui: ['cela est', "« s'est »"] } },
    remed: { oui: ['cela est'], non: ['a→avait, et→et puis'] } },
  { t: 'On a visiter un chateau tres ancien pendant les vacance.',
    mots: { visiter: { sugg: 'visité', oui: ['mordu', 'participe « visité »'] } },
    remed: { oui: ['chateau » → « château » : a→â', 'circonflexe'], non: ['a→â. Dis-le à voix haute'] } },   // 14/09 : « tres → très » a désormais SA leçon (é ferme, è ouvre) — c'est le circonflexe qui ne doit pas la recevoir
  { t: 'La facture a tout de même doubler.',   // ⭐ 03/10/2026 : la fenêtre du test remonte jusqu'à l'auxiliaire à travers les adverbes
    mots: { doubler: { sugg: 'doublé', oui: ['a tout de même mordu', 'participe « doublé »'], non: ['« …de même mordu'] } } },
  { t: "Il doit m'aidé demain.",   // ⭐ 03/10/2026 : le pronom collé reste dans la phrase-test, désélidé devant « mordre »
    mots: { "m'aidé": { sugg: "m'aider", oui: ['doit me mordre', "infinitif « m'aider »"] } } },
  { t: "Il n'a pas manger sa soupe.",   // ⭐ 03/10/2026 : avoir avec « n' » collé est un auxiliaire
    mots: { manger: { sugg: 'mangé', oui: ["n'a pas mordu", 'participe « mangé »'] } } },
  { t: 'Nous avont marcher longtemps sous la pluit.',
    mots: { marcher: { sugg: 'marché', oui: ['mordu'] } },
    remed: { oui: ['avont » → « avons » : -ons, c’est « nous »', 'marcher » → « marché » : remplace le verbe par « mordre »'],
             non: ['ce son s’écrit « s »', 'forme sûre'] } },
  { t: 'Il fais froid aujourdhui.',
    mots: { aujourdhui: { sugg: "aujourd'hui" } },
    remed: { oui: ['mot figé : il s’écrit toujours avec l’apostrophe'], non: ['accents s’entendent', 'é ferme', 'l’article est élidé'] } },
  // l'inconnu SANS suggestion garde son texte (plan ③ : « aujourdhui » a maintenant une réponse, « xylophonage » non)
  { t: 'Il fais froid, quel xylophonage.',
    mots: { xylophonage: { sugg: 'xylophonage' } },
    remed: { oui: ['« xylophonage » n’est pas dans le dictionnaire'], non: ['accents s’entendent'] } },
  // témoins : ce qui était JUSTE le 11/09 doit le rester
  { t: "Je suis allé a la plage et j'ai manger des glace.",
    mots: { a: { sugg: 'à', oui: ['remplace par « avait »', '« à » (préposition)'] }, glace: { sugg: 'glaces', oui: ['« des » (pluriel)'] } } },
  { t: 'Il faut que tu fait attention.', mots: { fait: { sugg: 'fasses', oui: ['« tu » (singulier)'] } } },
  { t: 'Je me suis habitue ici.', mots: { habitue: { sugg: 'habitué', oui: ['PARTICIPE', 'installée'] } } },
  { t: "J'ai termine le travail.", mots: { termine: { sugg: 'terminé' } } },
  { t: 'Ils ont marche longtemps.', mots: { marche: { sugg: 'marché' } } },
  { t: 'Les chats il sauter pour jouer.', mots: { sauter: { sugg: 'sautait', oui: ['jamais à l\'infinitif', 'imparfait', 'présent'] } } },
  { t: 'nous sommes allé au cinéma.', mots: { 'allé': { sugg: 'allés', oui: ['« nous » (pluriel)'] } },
    remed: { oui: ['il manque « s » : le participe s’ACCORDE ici'] } },

  // ===== 14/09/2026 : l'audit de TOUS les conseils (phrases inventées) — « non » = le texte faux d'avant =====
  // le repli homophone « remplace par une forme sûre (a→avait, et→et puis, son→mon) » tombait sur des règles qui n'en sont pas
  { t: 'La fumé sort de la cheminé.', mots: { 'fumé': { sugg: 'fumée' }, 'cheminé': { sugg: 'cheminée' } },
    remed: { oui: ['« fumée » est ici un NOM féminin'], non: ['forme sûre', '« cheminée » est ici'] } },   // une leçon par règle : la 2e faute de la même règle ne la répète pas
  { t: 'Il a deux cent euros.', mots: { cent: { sugg: 'cents' } },
    remed: { oui: ['« cent » prend un -s quand il est multiplié'], non: ['forme sûre'] } },
  { t: "Si j'aurais su, je serais venu.", mots: { "j'aurais": { sugg: "j'avais" } },
    remed: { oui: ['après « si », pas de conditionnel'], non: ['forme sûre'] } },
  { t: 'Il est faim.', mots: { est: { sugg: 'a' } },
    remed: { oui: ['avoir faim', 'verbe AVOIR'], non: ['essaie « était »'] } },
  { t: 'Il a du partir tôt.', mots: { du: { sugg: 'dû' } },
    remed: { oui: ['essaie « de le » à la place', 'c’est « dû »'], non: ['circonflexe', 'lettre disparue'] } },
  { t: 'Je suis sur de moi.', mots: { sur: { sugg: 'sûr' } },
    remed: { oui: ['« sûr » (= certain'], non: ['circonflexe'] } },
  { t: 'La ville ou je suis né est belle.', mots: { ou: { sugg: 'où' } },
    remed: { oui: ['essaie « ou bien » à la place', 'c’est « où »'], non: ['é ferme', 'u→ù'] } },
  // le test de substitution À L'ENVERS : « à » → « avait », « si la phrase ne tient plus, c'est « a » »
  { t: "Lorsqu'il à faim.", mots: { 'à': { sugg: 'a' } },
    remed: { oui: ['si la phrase se dit encore, c’est « a » (verbe avoir)'], non: ['si la phrase ne tient plus, c’est « a »'] } },
  { t: "Puisqu'il ce regarde.", mots: { ce: { sugg: 'se', oui: ['remplace par « me »', 'devant un verbe'] } },   // ⭐ 04/10/2026 : ce/se a sa phrase-test (Rem : « se » devant un verbe, « ce » montre)
    remed: { oui: ['remplace par « me »', '« se » (devant un verbe', '« ce » (il montre'], non: ['essaie « cela »', 'lui-même'] } },
  // ⭐ 04/10/2026 — les repères de Rem dans les 💡 et les conseils : « est » se dit « è » (être : un état), « et » se dit « é » (il relie),
  // « ai » se dit « è » (avoir : posséder), « son » devant un nom (mon) ; et « est » → « et » quand le verbe qui suit est au pluriel.
  { t: 'Mon frère et content.', mots: { et: { sugg: 'est', oui: ['il se dit « è »', 'il se dit « é »', 'un état'] } } },
  { t: 'Le chat est le chien jouent.', mots: { est: { sugg: 'et', oui: ['« jouent » est au pluriel', 'deux sujets'], non: ['remplace par « était »'] } } },
  { t: 'Il a pris sont sac.', mots: { sont: { sugg: 'son', oui: ['devant un nom', '« mon »'] } } },
  { t: "J'est un chien.", mots: { "J'est": { sugg: "J'ai" } }, remed: { oui: ['se disent tous les deux « è »', 'posséder', 'un état'] } },
  { t: 'Ma mer est gentille.', mots: { mer: { sugg: 'mère' } },
    remed: { oui: ['se prononcent pareil mais n’ont pas le même SENS', '« mère »'], non: ['forme sûre'] } },
  { t: 'Il peux venir.', mots: { peux: { sugg: 'peut' } },
    remed: { oui: ['ce verbe finit par -t'], non: ['forme sûre'] } },
  { t: 'Je sait nager.', mots: { sait: { sugg: 'sais' } },
    remed: { oui: ['verbe SAVOIR'], non: ['essaie « savait »'] } },
  { t: 'Il sait trompé de chemin.', mots: { sait: { sugg: "s'est" } },
    remed: { oui: ['devant un participe, c’est « s’est »'] } },
  // « l'article est élidé » partout où une apostrophe apparaissait — « j' », « n' », la négation ne sont pas des articles
  { t: 'Il y a pas de pain.', mots: { y: { sugg: "n'y" } },
    remed: { oui: ['la négation a deux morceaux', '« ne » devient « n’ »'], non: ['l’article est élidé'] } },
  { t: 'Je veux pas partir.', mots: { veux: { sugg: 'ne veux' } },
    remed: { oui: ['il manque « ne »'], non: ['DEUX mots'] } },
  { t: 'jai faim', mots: { jai: { sugg: "j'ai" } },
    remed: { oui: ['« j’ », c’est « je » devant une voyelle'], non: ['l’article est élidé'] } },
  { t: 'Le chevalier porte d\'lourde armure.', mots: { "d'lourde": { sugg: "d'une lourde" } },
    remed: { oui: ['un petit mot manque ici'], non: ['l’article est élidé', 'DEUX mots'] } },
  { t: "j'sais que c'est vrai", mots: { "j'sais": { sugg: 'je sais' } },
    remed: { oui: ['« j’ » ne va que devant une voyelle', 'on écrit « je »'], non: ['DEUX mots'] } },
  { t: 'Quelque soit le temps, on sort.', mots: { Quelque: { sugg: 'Quel que' } },
    remed: { oui: ['« quel que » s’écrit en deux mots devant « soit »'], non: ['DEUX mots, il faut l’espace'] } },
  // « c'est un PARTICIPE : il s'accorde… » sur une forme CONJUGUÉE, une forme en -ant, un infinitif
  { t: 'Il a finit son travail.', mots: { finit: { sugg: 'fini' } },
    remed: { oui: ['mets-le au féminin, « finie »'], non: ['COD placé AVANT'] } },
  { t: "Elle s'est marier hier.", mots: { marier: { sugg: 'mariée' } },
    remed: { oui: ['mordu', 'accordé : « mariée »'], non: ['COD placé AVANT'] } },
  { t: 'Le village était situait près de la mer.', mots: { situait: { sugg: 'situé' } },
    remed: { oui: ['c’est le PARTICIPE « situé », pas l’imparfait'], non: ['COD placé AVANT'] } },
  // « le verbe se conjugue avec SA personne » / « repère qui commande (genre et nombre) » quand la forme dit la leçon
  { t: 'Je doit partir.', mots: { doit: { sugg: 'dois' } },
    remed: { oui: ['avec « je » ou « tu », ce verbe finit par -s'], non: ['en genre et en nombre'] } },
  { t: 'Tu mange une pomme.', mots: { mange: { sugg: 'manges' } },
    remed: { oui: ['avec « tu », le verbe prend un -s'], non: ['du pluriel'] } },
  { t: 'Un enfant dessinaient.', mots: { dessinaient: { sugg: 'dessinait' } },
    remed: { oui: ['-ait, pas -aient'], non: ['en genre et en nombre'] } },
  { t: "C'étais bien.", mots: { "C'étais": { sugg: "C'était" } },
    remed: { oui: ['-ait, pas -ais'], non: ['forme sûre'] } },
  { t: "J'aimer le chocolat.", mots: { "J'aimer": { sugg: "J'aime" } },
    remed: { oui: ['après « je », le verbe se CONJUGUE'], non: ['forme sûre'] } },
  { t: 'Vous ête gentils.', mots: { 'ête': { sugg: 'êtes' } },
    remed: { oui: ['avec « vous », on écrit « êtes »'], non: ['forme sûre'] } },
  { t: 'Il a une chien', mots: { une: { sugg: 'un', oui: ['le nom « chien » (masculin) qui commande'], non: ['« Il »'] } },   // lot 2 : le 💡 citait « Il », lu en arrière
    remed: { oui: ['le déterminant prend le GENRE du nom qui le suit : ici masculin'], non: ['en genre et en nombre'] } },
  { t: 'Les cheval galopent.', mots: { cheval: { sugg: 'chevaux' } },
    remed: { oui: ['-al devient ici -aux'] } },
  // l'accent : « é ferme, è ouvre » ne vaut que pour e → é/è/ê — et une leçon par NATURE d'accent
  { t: 'Le garcon est naif.', mots: { garcon: { sugg: 'garçon' }, naif: { sugg: 'naïf' } },
    remed: { oui: ['cédille', 'Le tréma'], non: ['é ferme'] } },
  { t: 'Il vient avéc moi.', mots: { 'avéc': { sugg: 'avec' } },   // un accent RETIRÉ : le son ne tranche pas (le e de « avec » s'entend è)
    remed: { oui: ['Ici, pas d’accent'], non: ['é ferme'] } },
  { t: 'Vous souhaiterai venir.', mots: { souhaiterai: { sugg: 'souhaiterez' } },
    remed: { oui: ['avec « vous », ce verbe finit par -ez'], non: ['en genre et en nombre'] } },
  { t: 'Il y a de lhuile.', mots: { lhuile: { sugg: "l'huile" } },
    remed: { oui: ['devant une voyelle ou un h muet'], non: ['l’article est élidé'] } },
  { t: 'Il mange uen pomme.', mots: { uen: { sugg: 'une' } },
    remed: { oui: ['des lettres ont changé de place'], non: ['/s/ → s, ss, c, ç', 'même son'] } },
  { t: 'Il a vu sa soeur.', mots: { soeur: { sugg: 'sœur' } },
    remed: { oui: ['s’écrivent collés ici : « œ »'], non: ['/s/ → s, ss, c, ç', 'é ferme'] } },
  { t: 'Je parle avec ludovic demain.', mots: { ludovic: { sugg: 'Ludovic' } },
    remed: { oui: ['nom propre : il commence par une capitale'], non: ['n’est pas dans le dictionnaire'] } },
  // le rapport de Rem : un conseil par faute, et plus de « Stade »
  { t: 'nous ira au parc', mots: { ira: { sugg: 'irons' } },
    remed: { oui: ['« nous » ne prend pas la terminaison de « il »'], non: ['Stade', 'le son est juste'] } },
  // ===== 14/09/2026, lot 2 : le 💡 « C'est X qui commande » (UNE copie, _govHint) et le témoin de famille =====
  { t: 'ils ont vue leur médecin', mots: { vue: { sugg: 'vu', oui: ['Avec « avoir », le participe ne s’accorde pas avec le sujet'], non: ['« ils » (pluriel) qui commande'] } } },
  { t: 'Un fait divers tragique', mots: { tragique: { sugg: 'tragiques', non: ['« Un » (singulier) qui commande'] } } },   // gouverneur singulier pour une suggestion au pluriel : silence
  { t: 'La commission présidentiel est là', mots: { 'présidentiel': { sugg: 'présidentielle', oui: ['« La » (féminin) qui commande'] } } },   // le genre, plus « (singulier) »
  { t: 'Elle est parti tôt.', mots: { parti: { sugg: 'partie', oui: ['« Elle » (féminin) qui commande'] } } },
  { t: 'Le soir jadmet tout.', mots: { jadmet: { sugg: "j'admets", non: ['qui commande'] } } },   // le pronom est DANS le mot : « C'est le qui commande »
  { t: 'Il a cént euros.', mots: { 'cént': { sugg: 'cent', non: ['muet s’entend'] } } },   // la faute est l'accent, pas le t final
  { t: 'Il est gran.', mots: { gran: { sugg: 'grand', oui: ['Le d muet s’entend dans « grande »'] } } },   // témoin : la dernière lettre manquait
  // ⭐ 23/11/2026 (lot explications) — relecture de l'explication de chacune des 1 533 fautes bien corrigées du banc d'usage
  { t: 'Nous seront heureux de vous la présenter.',   // -ons / -ont : ni « je » ni « tu »
    mots: { seront: { sugg: 'serons' } }, remed: { oui: ['avec « nous », ce verbe finit par -ons'], non: ['« je » ou « tu »'] } },
  { t: 'Les exposants pourrons venir dès sept heures.',
    mots: { pourrons: { sugg: 'pourront' } }, remed: { oui: ['ce verbe finit par -ont'], non: ['« je » ou « tu »'] } },
  { t: 'La saison reprendras le 6 septembre.',   // le -s d'un verbe n'est pas un pluriel
    mots: { reprendras: { sugg: 'reprendra' } }, remed: { oui: ['ne prend pas de -s'], non: ['c’est le singulier'] } },
  { t: "Cette pelle, je l'ai rangé derrière la porte.",   // avec « avoir », ce n'est jamais le sujet qui commande
    mots: { 'rangé': { sugg: 'rangée', oui: ['Avec « avoir »'], non: ['« je »'] } } },
  { t: 'La chorale nous a offerte une chanson.',
    mots: { offerte: { sugg: 'offert', oui: ['Avec « avoir »'], non: ['« nous » (pluriel)'] } } },
  // ⭐ 23/11/2026 (liste n° 639) — la ponctuation proposée a sa ligne courte, une par signe
  { t: 'Ensuite nous irons au parc avec les enfants.', mots: {}, remed: { oui: ['Virgule : une petite pause dans la phrase'] } },
  { t: 'Ne posez pas plus de dix kilos par planche', mots: {}, remed: { oui: ['Point final : une phrase finie se termine par un point.'] } },
  { t: 'Pourriez-vous envoyer un technicien pour vérifier le compteur.', mots: {}, remed: { oui: ['Point d’interrogation : une question se termine par « ? ».'] } },
  { t: 'Nous irons demain après midi.', mots: {}, remed: { oui: ['Trait d’union : « après-midi » s’écrit avec un trait d’union.'] } },
  // 13/12/2026 : les marques « de forme » ont leur ligne courte (espaces, virgule doublée, répétition, contraction, points de suspension)
  { t: 'Il est venu ,puis il est reparti.', mots: {}, remed: { oui: ['Espace : la virgule et le point se collent au mot d’avant.'] } },
  { t: 'Il  mange une pomme.', mots: {}, remed: { oui: ['Espace : un seul espace entre deux mots.'] } },
  { t: 'Oui,, bien sûr.', mots: {}, remed: { oui: ['Virgule : une seule suffit.'] } },
  { t: 'Je vais au au marché demain.', mots: {}, remed: { oui: ['Le même mot est écrit deux fois de suite.'] } },
  { t: 'Je vais à le marché.', mots: {}, remed: { oui: ['« à le » devient « au »'] } },
  { t: 'Nous verrons ça, etc...', mots: {}, remed: { oui: ['Points de suspension : un seul signe « … ».'] } },
  // ⭐ 23/11/2026 (liste n° 640) — un conseil « C'est X qui commande » qui contredit la correction se tait
  { t: 'La salle des contes est rénové.',   // la correction est un féminin : « des » (pluriel) ne l'explique pas
    mots: { 'rénové': { sugg: 'rénovée', non: ['« des »', 'pluriel'] } } },
  { t: 'Le chalumeau reste fermer.',   // la faute est -er / -é, pas un nombre ; la ligne d'explication donne « mordre / mordu »
    mots: { fermer: { sugg: 'fermé', non: ['qui commande'] } }, remed: { oui: ['« mordre »'] } },
];

let rouge = 0;
const fail = (m) => { rouge++; console.log('  ✗ ' + m); };
const has = (s, x) => String(s || '').indexOf(x) >= 0;

for (const c of CAS) {
  const d = D.diagnoseAll(c.t), flags = d.flags || [];
  console.log('« ' + c.t + ' »');
  for (const w of Object.keys(c.mots)) {
    const att = c.mots[w], f = flags.find((x) => x.word === w);
    if (!f) { fail('aucune correction sur « ' + w + ' »'); continue; }
    if (att.sugg != null && f.sugg !== att.sugg) fail('« ' + w + ' » → « ' + f.sugg + ' » (attendu « ' + att.sugg + ' »)');
    const h = f.hint || '';
    for (const x of att.oui || []) if (!has(h, x)) fail('💡 « ' + w + ' » sans « ' + x + ' » — reçu : ' + (h || '∅'));
    for (const x of att.non || []) if (has(h, x)) fail('💡 « ' + w + ' » contient encore « ' + x + ' » — reçu : ' + h);
    console.log('  ' + w + ' → ' + f.sugg + (h ? '  💡 ' + h : '  💡 ∅'));
  }
  const rem = (d.remed || []).join(' ¶ ');
  if (c.remed) {
    for (const x of c.remed.oui || []) if (!has(rem, x)) fail('remède sans « ' + x + ' » — reçu : ' + (rem || '∅'));
    for (const x of c.remed.non || []) if (has(rem, x)) fail('remède contient encore « ' + x + ' » — reçu : ' + rem);
  }
  if (rem) console.log('  🛠️ ' + rem);
  if ('stade' in d || 'stadeLbl' in d || 'stadeMsg' in d) fail('diagnoseAll rend encore un stade (' + Object.keys(d).join(',') + ')');
}

// SANS nom de règle (la dictée, le correcteur IA) : le test de substitution doit valider la BONNE forme — « à » → « avait »
// disait « si la phrase ne tient plus, c'est « a » », « où » → « à quel endroit » ne marche pas sur le relatif (14/09/2026)
for (const [e, a, oui, non] of [
  ['à', 'a', 'essaie « avait » à la place de « à » — si la phrase tient, c’est « a »', 'ne tient plus, c’est « a »'],
  ['a', 'à', 'essaie « avait » à la place — si la phrase ne tient plus, c’est « à »', null],
  ['où', 'ou', 'essaie « ou bien » à la place de « où » — si la phrase tient, c’est « ou »', 'à quel endroit'],
  ['la', 'là', 'essaie « ici » à la place de « la » — si la phrase tient, c’est « là »', null],
  ['ce', 'se', 'essaie « me » à la place de « ce » — si la phrase tient, c’est « se »', 'lui-même'],
  ['sa', 'ça', 'essaie « ma » à la place — si la phrase ne tient plus, c’est « ça »', 'la sienne'],
  // une paire SANS forme d'épreuve : l'ancien repli « remplace par une forme sûre (a→avait, et→et puis, son→mon) » ne la concernait pas
  ['sé', 'ce', 'c’est la GRAMMAIRE de la phrase qui choisit — ici « ce »', 'forme sûre']]) {
  const s = D.REMED.homophone_gram(e, a);
  if (!has(s, oui) || (non && has(s, non))) fail('homophone sans règle « ' + e + ' → ' + a + ' » : ' + s);
}
// ⭐ 23/11/2026 (lot explications) — les corrections du JUGE (« choix du mot à vérifier ») recevaient toutes « même son, pas le même SENS »,
// même pour un pluriel, un infinitif ou une personne. La FORME dit la leçon ; un vrai homophone garde la sienne.
for (const [e, a, oui, non] of [
  ['bénévole', 'bénévoles', 'il manque le « s » du pluriel', 'SENS'],
  ['nouvelles', 'nouvelle', 'le « s » est en trop', 'SENS'],
  ['demandé', 'demander', '« mordre »', 'SENS'],
  ['reçois', 'reçoit', 'ce verbe finit par -t', 'SENS'],
  ['pourrons', 'pourront', 'ce verbe finit par -ont', 'SENS'],
  ['doive', 'doivent', 'il manque le « nt » du verbe', 'SENS'],
  ['soiré', 'soirée', 'NOM féminin', 'SENS'],
  ['a', 'à', '« avait »', 'SENS'],
  ['adresses', 'adresse', 'ni pluriel, ni verbe avec « tu »', 'SENS'],
  // de vrais homophones, ou une différence qui n'est pas à la fin du mot : la leçon des homophones reste
  ['moi', 'mois', 'SENS', 'pluriel'],
  ['sou', 'sous', 'SENS', 'pluriel'],
  ['lise', 'lisse', 'SENS', 'SUBJONCTIF'],
  ['cite', 'site', 'SENS', null]]) {
  const s = D.remedTip('homophone_lex', { ecrit: e, mot: a, regle: 'choix du mot à vérifier' });
  if (!has(s, oui) || (non && has(s, non))) fail('leçon d’une correction du juge « ' + e + ' → ' + a + ' » : ' + s);
}
console.log('  ✓ tests de substitution sans nom de règle (dictée, IA) : la forme d\'épreuve valide le bon mot');
// une lettre en trop MUETTE (dictée) : « compte les sons » n'y aide pas — la couche est la même dans l'app
{
  const s = D.REMED.ajout('grandit', 'grandi'), s2 = D.REMED.ajout('tabble', 'table');
  if (!has(s, 'ne s’entend pas') || has(s, 'Compte les sons')) fail('ajout muet « grandit → grandi » : ' + s);
  if (!has(s2, 'ne s’entend pas')) fail('ajout muet « tabble → table » : ' + s2);
  console.log('  ✓ lettre en trop muette : ' + s);
  // lot 3 : une consonne finale échangée n'est « muette » que si le mot la tait — « tennis », « sept » la prononcent
  const s3 = D.REMED.surface('bois', 'boit'), s5 = D.REMED.muette('tie', 'tige');
  if (!has(s3, 'à la fin du mot, « t » ne s’entend pas')) fail('consonne finale muette « bois → boit » : ' + s3);
  if (!has(s5, 'elle s’entend') || has(s5, 'ne s’entend pas')) fail('lettre oubliée qui s’entend « tie → tige » : ' + s5);
  const s6 = D.REMED.muette('hui', 'huit');   // le t de « huit » se prononce : la liste fermée des finales sonores
  if (has(s6, 'ne s’entend pas')) fail('« hui → huit » : le t de huit se prononce — ' + s6);
  // …et les finales qui PEUVENT se prononcer, hors liste : -is/-us après consonne, -ct (on ne sait pas → le conseil ne promet rien)
  const s7 = D.REMED.surface('irit', 'iris'), s8 = D.REMED.muette('direc', 'direct');
  if (has(s7, 'ne s’entend pas')) fail('« irit → iris » : le s de iris se prononce — ' + s7);
  if (has(s8, 'ne s’entend pas')) fail('« direc → direct » : le t de direct se prononce — ' + s8);
  console.log('  ✓ lettre finale muette ou prononcée (bois/boit, hui/huit, irit/iris, direc/direct), lettre oubliée qui s’entend (tie/tige)');
  // ⭐ 02/10/2026 (Rem : « ajoute le 📗 au conseil du mot inconnu ») — le conseil nomme le 📗 SI ET SEULEMENT SI ce moteur l'offre
  // pour le mot (udMot). Vrai dans les deux états : extension sans udMot (pas de 📗, pas de mention) et avec (📗, mention).
  const offre = typeof D.udMot === 'function' && !!D.udMot({ name: 'mot inconnu', word: 'xylophonage' }), s9 = D.REMED.surface('xylophonage', 'xylophonage');
  if (offre !== has(s9, '📗')) fail('conseil du mot inconnu « xylophonage » : ' + (offre ? 'le moteur offre le 📗, le conseil ne le nomme pas' : 'le conseil nomme un 📗 que ce moteur n’offre pas') + ' — ' + s9);
  else console.log('  ✓ conseil du mot inconnu : le 📗 ' + (offre ? 'offert et nommé' : 'ni offert ni nommé (moteur sans udMot)'));
}

// 2) app ≡ extension : la COUCHE DYS PARTAGÉE, octet pour octet, définie une seule fois
const norm = (s) => s.replace(/\r\n/g, '\n');
const app = norm(fs.readFileSync(path.join(ROOT, 'app', 'omega-pendu.html'), 'utf8'));
const ext = norm(fs.readFileSync(path.join(EXT, 'dys-core.js'), 'utf8'));
function bloc(src, a, b, nom) {
  const i = src.indexOf(a); if (i < 0) throw new Error('bloc ' + nom + ' introuvable (' + a + ')');
  const j = src.indexOf(b, i); if (j < 0) throw new Error('fin du bloc ' + nom + ' introuvable (' + b + ')');
  return src.slice(i, j + b.length);
}
const COUCHE = ['// ===== COUCHE DYS PARTAGÉE', '// ===== fin de la COUCHE DYS PARTAGÉE ====='];
const coucheApp = bloc(app, COUCHE[0], COUCHE[1], 'COUCHE app'), coucheExt = bloc(ext, COUCHE[0], COUCHE[1], 'COUCHE ext');
if (coucheApp !== coucheExt) { let k = 0; while (k < coucheApp.length && coucheApp[k] === coucheExt[k]) k++; fail('COUCHE DYS PARTAGÉE app ≠ extension au caractère ' + k + ' : app « ' + coucheApp.slice(k, k + 60) + ' » / ext « ' + coucheExt.slice(k, k + 60) + ' »'); }
else console.log('  ✓ COUCHE DYS PARTAGÉE app ≡ extension (' + coucheApp.length + ' c.)');
for (const [nom, src] of [['app', app], ['extension', ext]]) {
  for (const def of ['var _HPROBE=', 'var _HSUB =', 'var REMED=', 'var _RTIP=', 'var _REGLE_FAM=', 'function remedTip(', 'function remedFams(', 'function _govHint(', 'function _diffGenre(', 'function _finConcernee(', 'function _diffMuette(']) {
    const n = src.split(def).length - 1;
    if (n !== 1) fail(nom + ' : « ' + def + ' » défini ' + n + ' fois (une 2e définition écraserait la couche partagée)');
  }
}

// 2 bis) ⭐ 11/10/2026 — LES LEÇONS DE RÈGLE NE SE PERDENT PAS. Deux lots insérés à la même ancre de _RTIP, une fusion n'a gardé
//    qu'une des deux lignes : la règle retombait sans bruit sur le conseil de sa famille, à l'identique dans l'app et l'extension
//    (invisible à la comparaison de la couche ci-dessus). Liste des règles qui ONT une leçon : on peut en ajouter, jamais en perdre.
const LECONS = [
  "accord grammatical (é/er)", "terminaison -er/-é/-ez/-ai", "nom féminin en -ée", "genre de la personne qui écrit", "vingt/cent",
  "sujet je", "du/de", "des/dès", "sur/sûr", "près/prêt", "cher/chez", "majuscule", "mot soudé à vérifier",
  "expression figée à vérifier", "plutôt / plus tôt à vérifier", "davantage", "adjectif en -ant/-ent", "si + conditionnel",
  "quel que soit", "que/dont", "qui/que", "j'est/j'ai", "j'est/j'ai à vérifier", "c'ai/c'est", "étais après c'/s'",
  "conjugaison après je à vérifier", "être (ête)", "usage être/avoir", "impératif", "impératif (pronom)", "négation",
  "élision inversée", "accord tout", "genre déterminant", "nombre du déterminant à vérifier", "pluriel par le son à vérifier",
  "auxiliaire manquant à vérifier", "forme en -ant à vérifier", "participe présent après « en » à vérifier",
  "infinitif après semi-auxiliaire à vérifier", "infinitif après pronom sujet à vérifier", "ces/ses à vérifier", "leur/leurs",
  "sais/sait", "petit mot après le sujet à vérifier", "mot-outil à vérifier", "subjonctif à vérifier", "conditionnel à vérifier", "temps du verbe à vérifier", "impératif à vérifier", "pluriel du nom composé"];
{ const i0 = coucheExt.indexOf('var _RTIP={'), blk = coucheExt.slice(i0, coucheExt.indexOf('\n  };', i0));
  const cles = new Set([...blk.matchAll(/^\s{4}(?:'([^']+)'|"([^"]+)"|([A-Za-zÀ-ÿ_]+)):function/mg)].map((m) => m[1] || m[2] || m[3]));
  const perdues = LECONS.filter((n) => !cles.has(n));
  if (i0 < 0 || cles.size < 30) fail('leçons de règle : _RTIP illisible (' + cles.size + ' clés) — le motif ne lit plus la table ?');
  else if (perdues.length) fail('leçons de règle PERDUES (_RTIP) : ' + perdues.join(' | '));
  else console.log('  ✓ leçons de règle : les ' + LECONS.length + ' attendues sont là (' + cles.size + ' en tout)'); }
// 2 ter) ⭐ 11/10/2026 — PAS DE CLÉ EN DOUBLE dans _REGLE_FAM ni _RTIP : dans un objet littéral, la seconde écrase la première sans
//    bruit. Lot 12 : un nom de règle neuf existait déjà (« homophone à vérifier », speller) — la famille et la leçon de l'autre règle
//    changeaient ; seule une attente de remède l'a vu, par chance.
{ const blocDe = (v) => { const i0 = coucheExt.indexOf(v); return i0 < 0 ? '' : coucheExt.slice(i0, coucheExt.indexOf('\n  };', i0)); };
  const doublons = (blk, re) => { const c = {}; for (const m of blk.matchAll(re)) { const k = m[1] || m[2] || m[3]; c[k] = (c[k] || 0) + 1; } return Object.keys(c).filter((k) => c[k] > 1); };
  const bF = blocDe('var _REGLE_FAM={'), bR = blocDe('var _RTIP={');
  const dF = doublons(bF, /(?:'([^']+)'|"([^"]+)"|([A-Za-zÀ-ÿ_]+))\s*:\s*'/g), dR = doublons(bR, /^\s{4}(?:'([^']+)'|"([^"]+)"|([A-Za-zÀ-ÿ_]+)):function/mg);
  if (!bF || !bR) fail('clés en double : _REGLE_FAM ou _RTIP introuvable dans la couche');
  else if (dF.length || dR.length) fail('clé en DOUBLE (la seconde écrase la première) — _REGLE_FAM : ' + (dF.join(' | ') || '∅') + ' ; _RTIP : ' + (dR.join(' | ') || '∅'));
  else console.log('  ✓ aucune clé en double dans _REGLE_FAM ni _RTIP'); }

// 3) ROUTAGE règle → famille : _corrFam de l'app (extrait, exécuté tel quel) contre flagsToFacts de l'extension
const srcDeacc = (app.match(/function deacc\(s\)\{[^\n]*\n/) || [''])[0] + (app.match(/function deaccS\(s\)\{[^\n]*\n/) || [''])[0];   // les deux, pour qu'un retour à deaccS se lise comme une DIVERGENCE et non comme un plantage
const srcCorrFam = bloc(app, 'function _corrFam(', "return 'homophone';}", '_corrFam');
const sandbox = new Function(srcDeacc + coucheApp + '\n' + srcCorrFam + '\nreturn {corrFam:_corrFam};')();
const STYLE_APP = { typo: 1, nombre: 1, anglicisme: 1, abreviation: 1, pleonasme: 1 };
const famApp = (n, w, s) => { const x = sandbox.corrFam(n, w, s); return x === 'homophone' ? 'homophone_gram' : (STYLE_APP[x] ? 'style' : x); };
const famExt = (n, w, s) => D.flagsToFacts([{ name: n, word: w, sugg: s }])[0].types[0];
// les noms de règle du moteur : CRULES + les littéraux `name:` + l'impératif des pronoms (4e argument de push)
const iC = ext.indexOf('var CRULES=['), jC = ext.indexOf('];', iC);
const NOMS = new Set([...ext.slice(iC, jC).matchAll(/\[(?:'([^']+)'|"([^"]+)"),\s*[A-Za-z_$][\w$]*\]/g)].map((m) => m[1] || m[2]));
for (const m of ext.matchAll(/name:(?:'([^']+)'|"([^"]+)")/g)) NOMS.add(m[1] || m[2]);
if (ext.indexOf("'impératif (pronom)'") >= 0) NOMS.add('impératif (pronom)');
if (NOMS.size < 100) fail('extraction des noms de règle : ' + NOMS.size + ' seulement (le motif ne lit plus le moteur ?)');
const TRIPLES = [];
for (const n of NOMS) TRIPLES.push([n, 'x', 'y'], [n, 'le', 'la'], [n, 'ou', 'où'], [n, 'jai', "j'ai"]);
for (const [w, s] of [['ludovic', 'Ludovic'], ['soeur', 'sœur'], ['reception', 'réception'], ['jai', "j'ai"], ['ducou', 'du coup'],
                      ['pome', 'pomme'], ['aujourdhui', 'aujourdhui'], ['aujourdhui', "aujourd'hui"], ['uen', 'une'], ['garcon', 'garçon']])
  for (const n of ['orthographe', 'mot inconnu']) TRIPLES.push([n, w, s]);
for (const s of ["s'est", 'sais']) TRIPLES.push(['sais/sait', 'sait', s]);
// …et chaque correction réellement produite sur les phrases inventées commitées
const PHR = CAS.map((c) => c.t);
{ const s = fs.readFileSync(path.join(EXT, 'parity_core.js'), 'utf8'), i = s.indexOf('const PHRASES = ['), j = s.indexOf('\n];', i);
  try { PHR.push(...eval(s.slice(i + 'const PHRASES = '.length, j + 2))); } catch (e) { fail('PHRASES de parity_core.js illisibles : ' + e.message); } }
for (const l of fs.readFileSync(path.join(__dirname, 'phrases_courantes.txt'), 'utf8').split('\n')) if (l.trim() && l[0] !== '#') PHR.push(l.trim());
for (const p of PHR) for (const f of (D.diagnoseAll(p).flags || [])) TRIPLES.push([f.name || '', f.word || '', String(f.sugg || '')]);
let nDiv = 0, nTri = 0; const vus = new Set();
for (const [n, w, s] of TRIPLES) {
  const k = n + '' + w + '' + s; if (vus.has(k)) continue; vus.add(k); nTri++;
  const a = famApp(n, w, s), e = famExt(n, w, s);
  if (a !== e) { nDiv++; if (nDiv <= 12) fail('routage app ≠ extension : [' + n + '] « ' + w + ' » → « ' + s + ' » : app ' + a + ' / ext ' + e); }
}
if (!nDiv) console.log('  ✓ routage règle → famille app ≡ extension (' + nTri + ' corrections, ' + NOMS.size + ' noms de règle)');
else if (nDiv > 12) fail('… ' + (nDiv - 12) + ' divergence(s) de routage de plus');

// 4) chaque nom de règle est classé par son NOM, jamais par le repli final « homophone »
let nRepli = 0;
for (const n of NOMS) if (!D.famRegle(n, 'y') && famExt(n, 'x', 'y') === 'homophone_gram') { nRepli++; fail('règle « ' + n + ' » sans famille : elle tombe dans le repli homophone (ajoute-la à _REGLE_FAM)'); }
if (!nRepli) console.log('  ✓ les ' + NOMS.size + ' noms de règle ont une famille par leur nom');

// 5) plus de « Stade » dans le correcteur (la dictée garde « Stade (sur la session…) »)
const panneau = norm(fs.readFileSync(path.join(EXT, 'sidepanel.js'), 'utf8')), bulle = norm(fs.readFileSync(path.join(EXT, 'content.js'), 'utf8'));
for (const [nom, src, motifs] of [
  ['app (correcteur)', app, ["<b>Stade : '+STAGE_LBL", 'developmental(devF)']],
  ['extension/dys-core.js', ext, ['stadeLbl', 'stadeMsg', 'STAGE_MSG', 'developmental(']],
  ['extension/sidepanel.js', panneau, ['Stade :', 'dg.stade']],
  ['extension/content.js', bulle, ['Stade :', 'dg.stade']]]) {
  for (const m of motifs) if (src.indexOf(m) >= 0) fail(nom + ' affiche encore un stade (« ' + m + ' »)');
}
if (app.indexOf('<b>Stade (sur la session') < 0) fail('la dictée a perdu son « Stade (sur la session…) » — il n\'était pas visé');
console.log('  ✓ plus de « Stade » dans le correcteur (app, panneau, bulle) ; la dictée garde le sien');

// 6) lot 2 (14/09/2026) — les CARTES du site et le PANNEAU de l'extension
{
  // le 💡 gouverneur : UNE copie (couche partagée) lue par les deux moteurs, et le témoin de famille filtré des deux côtés
  const exige = [
    ['app', app, "function _accHint(f,i){var s=_govHint(f,_curToks,i);return s?esc(s):'';}", 'le 💡 gouverneur du site ne lit plus _govHint'],
    ['extension', ext, 'var gh=_govHint(f,T,i);if(gh!==null)return gh;', 'le 💡 gouverneur de l\'extension ne lit plus _govHint'],
    ['app', app, "if(!_finConcernee(f.word,f.sugg))return '';", 'le témoin de famille du site n\'est plus filtré'],
    ['extension', ext, "return _finConcernee(f.word,f.sugg)?famHint(f.sugg||''):'';", 'le témoin de famille de l\'extension n\'est plus filtré'],
    // un clic ouvre la CARTE : les libellés ne promettent plus une bascule ; et le chargement ne se fait plus passer pour « aucune faute »
    ['app', app, "if(!_corrs.length&&!SP.ready){", 'la page affirme « Aucune faute détectée » tant que le dictionnaire charge'],
  ];
  for (const [nom, src, motif, msg] of exige) if (src.indexOf(motif) < 0) fail(nom + ' : ' + msg);
  // les explications FAUSSES des cartes (_EXPL) : du/de n'est pas « après une négation », « nombre » est l'ordinal, etc.
  for (const faux of ['après une négation, « du » devient « de »', "en toutes lettres jusqu'à seize", "les nombres composés prennent un trait d'union",
                      "même son, l'orthographe est corrigée", 'e="même son, orthographe corrigée', 'La virgule sépare : elle ne se met jamais',
                      "un trait d'union relie le verbe et le pronom (donne-moi)", "pas d'apostrophe ici : on sépare les deux mots",
                      'pour basculer)', "' — clique pour annuler'", "'clique pour appliquer -> '", '(clique pour annuler)</span>', '(clique pour appliquer)</span>'])
    if (app.indexOf(faux) >= 0) fail('app : texte faux encore présent — « ' + faux + ' »');
  // la COPIE du panneau (« c'est lui que Copier copie ») : corrige() exécuté tel quel sur les corrections du moteur
  const P = norm(fs.readFileSync(path.join(EXT, 'sidepanel.js'), 'utf8'));
  const src = (P.match(/  var TOKRE = [^\n]*\n/) || [''])[0] + (P.match(/  function spans\(t\) [^\n]*\n/) || [''])[0] + (P.match(/  function esc\(s\) [^\n]*\n/) || [''])[0]
    + bloc(P, '  var _ign = {}, lastOut = null;', "    var out = ''; parts.forEach(function (p) { out += p[0] + p[1]; }); return out + t.slice(last);\n  }", 'corrige du panneau');
  const pan = new Function(src + '\nreturn {corrige:corrige};')();
  for (const [t, attendu] of [['Il arrive , puis il repart', 'Il arrive, puis il repart'], ['Il est  là,elle aussi', 'Il est là, elle aussi'], ['les enfant joue', 'les enfants jouent']]) {
    const got = pan.corrige(t, D.diagnoseAll(t).flags);
    if (got !== attendu) fail('panneau : la copie de « ' + t + ' » est « ' + got + ' », attendu « ' + attendu + ' » (corrections sûres ancrées caractère sautées ?)');
  }
  console.log('  ✓ cartes du site et copie du panneau (💡 partagé, témoin filtré, libellés de clic, chargement, corrections ancrées caractère)');
}

// 7) lot 3 (14/09/2026) — la DICTÉE. Rejouée sur le vrai écrit dys (188 textes découpés en phrases), elle affichait « Mot oublié : mot
//    oublié » (196 fois : le mot n'était jamais dit), « lettre muette » sur des lettres qui S'ENTENDENT (406), « phonologique — le mot n'est
//    pas encore bien ENTENDU » décidé par des lettres muettes seules (136 blocs), « ne s'entend pas » en conseil sur une lettre qui
//    s'entend (180), et lisait « vontchercher » comme « mot oublié » + « lettre en trop ». Le rendu de check() est EXTRAIT de l'app et
//    exécuté dans la portée de la dictée, sur des phrases inventées.
{
  const i0 = app.indexOf('mode PHRASES'), start = app.indexOf('(function(){', i0);
  const spIdx = app.indexOf('function spellText', start), cut = app.indexOf('return out;}', spIdx) + 'return out;}'.length;
  const ck = app.indexOf('function check(){if(!cur||answered)return;');
  const m1 = app.indexOf(':F.map(function(x){', ck), m2 = app.indexOf("}).join('');", m1) + "}).join('')".length;
  const s1 = app.indexOf('if(!ok){var dev=developmental(SESSF);', ck), s2 = app.indexOf('}', app.indexOf("remedBlock(SESSF,'vdd-fact');", s1)) + 1;
  if (ck < 0 || m1 < 0 || s1 < 0 || m1 > s1) fail('dictée : le rendu de check() est introuvable (faits ' + m1 + ', stade ' + s1 + ')');
  else {
    const code = app.slice(start, cut) + ';globalThis.__DICTEE={diagnose:diagnoseSentence,homoGram:homoGram,natureEr:(typeof _natureEr==="function"?_natureEr:null),rendre:function(F,SESSF,nT){var html="",ok=F.length===0;html=' + app.slice(m1 + 1, m2) + ';' + app.slice(s1, s2) + 'return html;}};})();';
    try { globalThis.OMEGA_VDC = require(path.join(__dirname, 'blobgz')).vdcSeed(app); } catch (e) {}
    const blob = (id) => { const m = app.match(new RegExp('id="' + id + '">([\\s\\S]*?)</script>')); return m ? m[1] : ''; };
    const B = { 'vdc-lex': blob('vdc-lex'), 'speller-lex-gz': blob('speller-lex-gz'), 'noun-post-gz': blob('noun-post-gz'), 'pos-hmm-gz': blob('pos-hmm-gz'), 'gdet-lex-gz': blob('gdet-lex-gz') };
    const stub = new Proxy(function () {}, { get(o, k) { if (k === 'style') return {}; if (k === 'classList') return { add() {}, remove() {}, toggle() {}, contains: () => false }; return stub; }, set: () => true, apply: () => stub });
    global.document = { getElementById: (id) => B[id] ? { textContent: B[id] } : stub, createElement: () => stub, body: stub, head: stub, addEventListener() {}, querySelector: () => null, querySelectorAll: () => [] };
    global.window = global; try { global.navigator = { userAgent: 'node' }; } catch (e) { Object.defineProperty(global, 'navigator', { value: { userAgent: 'node' }, configurable: true }); }
    global.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
    (0, eval)(code);
    const X = globalThis.__DICTEE;
    const texte = (h) => h.replace(/<br>/g, ' ¶ ').replace(/<\/div>/g, ' ¶ ').replace(/<[^>]+>/g, '').replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&');
    const CASD = [
      ['Le chat dort sur le lit.', 'Le chat dort sur lit.', {}, ['Mot oublié : « le »'], ['Mot oublié : mot oublié']],
      ['Le chat dort sur le lit.', 'Le chat dort sur le le lit.', {}, ['Mot en trop : « le »'], ['Mot en trop : mot en trop']],
      ['Il a grandi très vite.', 'Il a grandit très vite.', {}, ['lettre muette en trop', 'Stade (sur la session, 1 phrase) : lexical', 'Vu : « grandit » pour « grandi »', 'elle ne s’entend pas'],
        ['phonologique', 'Compte les sons', 'pas encore bien ENTENDU']],
      ['La tige est verte.', 'La tie est verte.', {}, ['lettre oubliée (elle s’entend)', ': phonologique', 'ne se lit pas comme le mot dicté', 'elle s’entend : dis le mot lentement'],
        ['lettre muette', 'ne s’entend pas', 'lexical']],
      ['Ils vont chercher du pain.', 'Ils vontchercher du pain.', {}, ['« vontchercher » → « vont chercher » : découpage', 'ce sont DEUX mots'], ['Mot oublié', 'lettre en trop', 'phonologique']],
      ['Elle est bienveillante.', 'Elle est bien veillante.', {}, ['« bien veillante » → « bienveillante » : découpage', 'c’est UN seul mot'], ['Mot en trop', 'lettre muette', 'ne s’entend']],
      ['Les enfants mangent la soupe.', 'Les enfants mange la soupe.', { mangent: ['mange'] }, ['accord sujet-verbe', '(la marque ne s’entend pas : c’est l’accord qui la dit)', 'il manque le « nt » du verbe'],
        ['groupe nominal', 'même famille', 'nt » ne s’entend', 'les lettres « nt »', 'compare avec « mangent »']],   // un conseil par leçon : pas de conseil de LONGUEUR en plus de l'accord
      ['Le chat boit du lait.', 'Le chat bois du lait.', {}, ['à la fin du mot, « t » ne s’entend pas'], ['ce son s’écrit']],
      ['Elle a mangé une pomme.', 'Elle a mange une pomme.', {}, ['accents'], ['le son est juste', 'écrit au son']],
      ['Le lit est grand.', 'le lit est grand.', {}, ['il manque la majuscule'], ['majuscule initiale']],
    ];
    for (const [cible, eleve, fam, oui, non] of CASD) {
      let h; try { const F = X.diagnose(cible, eleve, fam); h = texte(X.rendre(F, F, 1)); } catch (e) { fail('dictée « ' + eleve + ' » : ' + e.message); continue; }
      for (const x of oui) if (!has(h, x)) fail('dictée « ' + eleve + ' » (dicté : « ' + cible + ' ») sans « ' + x + ' » — rendu : ' + h);
      for (const x of non) if (has(h, x)) fail('dictée « ' + eleve + ' » (dicté : « ' + cible + ' ») contient « ' + x + ' » — rendu : ' + h);
    }
    for (const faux of ["x.msg.replace(/: [^:]*$/,': <b>'+tags+'</b>')", "phonologique:'le mot n’est pas encore bien ENTENDU", "alphabetique:'le son est juste, la graphie non", "alphabetique:'alphabétique (écrit au son)'"])
      if (app.indexOf(faux) >= 0) fail('app (dictée) : texte ou rendu faux encore présent — « ' + faux + ' »');
    console.log('  ✓ dictée : mot oublié dit, lettre muette / qui s’entend nommée (stade et conseil suivent), mots collés/coupés = découpage (' + CASD.length + ' phrases)');
  }
}

// 8) lot 4 (14/09/2026) — les NOTES de la dictée. Chaque homophone curé de chaque mot des 333 phrases substitué (5 318 cas) : 356 notes
//    de grammaire contredisaient la forme attendue (« « La » féminin → accorder « sur » », « « ma » (singulier) → accorder « arrivés » »),
//    532 mots-outils (et/est, sur/sure) étaient rangés « accord », 196 -er/-é/-ez « homophone lexical : le SENS tranche », et « La grand
//    mère tricote » passait pour « ✓ Phrase correcte ». Corpus de la dictée (public) ; la note est confrontée à la marque attendue.
{
  const X = globalThis.__DICTEE;
  if (!X || !X.natureEr) fail('dictée (lot 4) : moteur de la dictée non chargé ou _natureEr absent');
  else {
    const SENT = JSON.parse(fs.readFileSync(path.join(__dirname, 'sentences.json'), 'utf8'));
    const low = (x) => String(x || '').toLowerCase();
    const contredit = (g, t, s) => {   // la note contredit-elle la forme attendue t (écrit s) ? — même lecture que la mesure du lot
      let m;
      if ((m = /accord en genre : « [^»]+ » (féminin|masculin) → accorder/.exec(g))) {
        if (m[1] === 'féminin' && !/e(s)?$/.test(t)) return 'genre féminin, attendu sans -e';
        if (m[1] === 'masculin' && /e(s)?$/.test(t) && !/e(s)?$/.test(s)) return 'genre masculin, attendu en -e';
      }
      if ((m = /accord dans le groupe nominal : « [^»]+ » (pluriel|singulier) → accorder/.exec(g))) {
        if (m[1] === 'pluriel' && !/[sx]$/.test(t)) return 'GN pluriel, attendu sans -s/-x';
        if (m[1] === 'singulier' && /[sx]$/.test(t) && !/[sx]$/.test(s)) return 'GN singulier, attendu avec -s/-x';
      }
      if ((m = /accord sujet-verbe : « [^»]+ » (pluriel|singulier) → accorder/.exec(g))) {
        if (m[1] === 'pluriel' && !/(nt|ons|ez|mes|tes)$/.test(t)) return 'sujet pluriel, verbe attendu sans marque du pluriel';
        if (m[1] === 'singulier' && /nt$/.test(t)) return 'sujet singulier, verbe attendu en -nt';
      }
      if ((m = /participe passé avec être : accord avec le sujet « [^»]+ » \((pluriel|singulier)\)/.exec(g))) {
        if (m[1] === 'singulier' && /[sx]$/.test(t)) return 'participe : sujet singulier, attendu au pluriel';
        if (m[1] === 'pluriel' && !/[sx]$/.test(t)) return 'participe : sujet pluriel, attendu sans -s';
      }
      if (/participe passé avec avoir : invariable/.test(g) && /(ée|ées|és|ie|ies|ue|ues|us|te|tes|ts|se|ses)$/.test(t)) return '« invariable », attendu accordé';
      return null;
    };
    const apresDet = (phrase, mot) => new RegExp("(^|[\\s'’])(le|la|les|l|un|une|des|du|au|aux|mon|ton|son|ma|ta|sa|mes|tes|ses|nos|vos|notre|votre|leur|leurs|ce|cet|cette|ces)[\\s'’]+" + String(mot).replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + "(?![A-Za-zÀ-ÿ])", 'i').test(phrase);   // le mot attendu suit un déterminant : c'est un nom
    let nSub = 0, nNote = 0; const pb = {};
    const note = (k, v) => { (pb[k] = pb[k] || []).push(v); };
    for (const e of SENT) {
      const re = /[A-Za-zÀ-ÿœŒ'’ʼ]+/g; let m; const tk = [];
      while ((m = re.exec(e.text))) tk.push([m.index, m.index + m[0].length, m[0]]);
      for (const [a, b, w] of tk) for (const h of (e.fam[w] || [])) {
        if (low(h) === low(w)) continue;
        const eleve = e.text.slice(0, a) + h + e.text.slice(b);
        let F; try { F = X.diagnose(e.text, eleve, e.fam); } catch (err) { note('le moteur a levé', eleve + ' : ' + err.message); continue; }
        nSub++;
        for (const f of F) {
          if (!f.mot || !f.ecrit) continue;
          if (f.gram) { nNote++; const c = contredit(f.gram, low(f.mot), low(f.ecrit)); if (c) note('note contradictoire (' + c + ')', '« ' + eleve + ' » → ' + f.gram);
            if (/^accord sujet-verbe/.test(f.gram) && apresDet(e.text, f.mot)) note('« accord sujet-verbe » sur un NOM (après un déterminant)', '« ' + eleve + ' » → ' + f.gram); }
          if (f.types.indexOf('accord') >= 0 && X.homoGram(f.mot, f.ecrit)) note('mot-outil rangé « accord »', '« ' + eleve + ' » : ' + f.ecrit + ' → ' + f.mot);
          if (f.types.indexOf('accord') >= 0 && /nt$/.test(low(f.ecrit)) && !/nt$/.test(low(f.mot)) && apresDet(e.text, f.mot)) note('« accord » sur un NOM écrit avec le -nt d’un verbe', '« ' + eleve + ' » : ' + f.ecrit + ' → ' + f.mot);
          if (X.natureEr(f.mot, f.ecrit) && f.types.some((y) => /^homophone/.test(y))) note('-er/-é/-ez rangé homophone', '« ' + eleve + ' » : ' + f.ecrit + ' → ' + f.mot);
        }
      }
    }
    if (nSub < 5000 || nNote < 300) fail('dictée (lot 4) : balayage trop maigre (' + nSub + ' substitutions, ' + nNote + ' notes) — le corpus ou le moteur ont changé ?');
    // les traits d'union des phrases de la dictée : remplacés par une espace, retirés, ou ajoutés entre deux mots
    let nTrait = 0;
    for (const e of SENT) if (/[A-Za-zÀ-ÿ]-[A-Za-zÀ-ÿ]/.test(e.text)) {
      for (const eleve of [e.text.replace(/([A-Za-zÀ-ÿ])-([A-Za-zÀ-ÿ])/g, '$1 $2'), e.text.replace(/([A-Za-zÀ-ÿ])-([A-Za-zÀ-ÿ])/g, '$1$2')]) {
        nTrait++;
        const F = X.diagnose(e.text, eleve, e.fam);
        if (!F.some((f) => f.types[0] === 'segmentation' && /-/.test(String(f.mot)))) note('trait d’union oublié non vu (ou rendu sans lui)', '« ' + eleve + ' » : ' + JSON.stringify(F.map((f) => [f.ecrit, f.mot, f.types])));
      }
    }
    if (nTrait < 8) fail('dictée (lot 4) : moins de 4 phrases à trait d’union dans le corpus (' + nTrait / 2 + ') — la garde ne voit plus rien');
    for (const [k, v] of Object.entries(pb)) fail('dictée (lot 4) : ' + v.length + ' × ' + k + ' — ex. ' + v.slice(0, 2).join(' ¶ '));
    // le rendu de check() sur des phrases de la dictée (public) et inventées
    const FM = { 'mangé': ['manger', 'mangez', 'mangée', 'mangées', 'mangés'], et: ['est', 'é'], 'arrivés': ['arrivé', 'arrivée', 'arrivées', 'arriver', 'arrivez'] };
    const texte = (h) => h.replace(/<br>/g, ' ¶ ').replace(/<\/div>/g, ' ¶ ').replace(/<[^>]+>/g, '').replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&');
    for (const [cible, eleve, fam, oui, non] of [
      ['La grand-mère tricote un pull chaud.', 'La grand mère tricote un pull chaud.', {}, ['« grand mère » → « grand-mère »', 'il faut un trait d’union'], ['Phrase correcte']],
      ['La grand-mère tricote un pull chaud.', 'La grandmère tricote un pull chaud.', {}, ['« grandmère » → « grand-mère »', 'il faut un trait d’union'], ['il faut l’espace', '« grand mère »']],
      ['Il est parti tôt.', 'Il est-parti tôt.', {}, ['« est-parti » → « est parti »', 'ce sont DEUX mots'], []],
      ['Elle a mangé une pomme.', 'Elle a manger une pomme.', FM, ['terminaison -er / -é / -ez', 'participe passé avec avoir : invariable', 'mordre', 'se prononcent pareil'], ['homophone lexical', 'le SENS', 'c’est l’accord qui la dit', 'lettre muette']],
      ['Elle a mangé une pomme.', 'Elle a mangée une pomme.', FM, ['participe passé avec avoir : invariable', 'le « e » est en trop'], ['« une » féminin']],
      ['Il met ses chaussures et son manteau.', 'Il met ses chaussures est son manteau.', FM, ['homophone grammatical'], ['accorder « et »', 'groupe nominal']],
      ['La mer se calme après la tempête.', 'La mer se calme après la tempêtent.', { 'tempête': ['tempêtent', 'tempêtes'] }, ['homophone lexical'], ['le sujet est au SINGULIER', '« tempêtent » → « tempête » : accord']],
      ['Mon frère et ma sœur sont arrivés ensemble.', 'Mon frère et ma sœur sont arrivé ensemble.', FM, [], ['« ma » (singulier)']],
      // un alignement DÉCALÉ ne fabrique pas de paire à trait d'union (phrases et fautes inventées)
      ['Il a pris deux rendez-vous.', 'Il a pri deu randévou.', {}, [], ['deu randévou']],
      ['Elle garde ses porte-clés.', 'Elle garde cé portklé.', {}, [], ['cé portklé']],
    ]) {
      let h; try { const F = X.diagnose(cible, eleve, fam); h = texte(X.rendre(F, F, 1)); } catch (e) { fail('dictée (lot 4) « ' + eleve + ' » : ' + e.message); continue; }
      for (const x of oui) if (!has(h, x)) fail('dictée (lot 4) « ' + eleve + ' » (dicté : « ' + cible + ' ») sans « ' + x + ' » — rendu : ' + h);
      for (const x of non) if (has(h, x)) fail('dictée (lot 4) « ' + eleve + ' » (dicté : « ' + cible + ' ») contient « ' + x + ' » — rendu : ' + h);
    }
    if (app.indexOf('Le bon verbe, le bon son') >= 0) fail('app (Conjugue) : « Le bon verbe, le bon son » — un accent manquant ne garantit pas le son (« achete » / « achète »)');
    console.log('  ✓ dictée (lot 4) : ' + nNote + ' notes de grammaire sur ' + nSub + ' substitutions, aucune ne contredit la forme attendue ; mots-outils, -er/-é/-ez, ' + nTrait + ' traits d’union');
  }
}

// ===== 9) LE MODE D'EMPLOI DE L'EXTENSION (15/09/2026, demande de Rem : « dans l'extension on a pas de mode d'emploi c'est gênant ») =====
// Un guide qui décrit un panneau qui n'existe plus est pire que pas de guide. On garde quatre choses dans extension/aide.html :
//   a) chaque libellé cité (class="ui" data-src) existe TEL QUEL dans le fichier nommé ;
//   b) chaque commande du panneau (bouton, case, liste, volet, lien ou zone à id omdys-…) est expliquée (data-cmd), et aucune data-cmd
//      ne vise une commande disparue ;
//   c) les exemples sont de VRAIES sorties du moteur de l'extension : mot, suggestion, famille, palier, 💡, 📗, remède, texte corrigé, vigilance ;
//   d) le bloc CSS « copie exacte » est celui du panneau, ligne pour ligne, et chaque ancre du sommaire mène quelque part.
{
  const AIDE = path.join(EXT, 'aide.html');
  if (!fs.existsSync(AIDE)) fail('mode d’emploi : extension/aide.html absent');
  else {
    const aide = fs.readFileSync(AIDE, 'utf8'), corps = aide.replace(/<!--[\s\S]*?-->/g, '');
    const brut = {}, lireSrc = (f) => (brut[f] = brut[f] || fs.readFileSync(path.join(EXT, f), 'utf8'));
    const ent = (s) => s.replace(/&nbsp;/g, ' ').replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
    const txt9 = (h) => ent(h.replace(/<br\s*\/?>/g, '\n').replace(/<[^>]+>/g, ''));
    const sp9 = (s) => String(s).replace(/\s+/g, ' ').trim();
    const blocDiv = (s, fin) => { let d = 1, i = fin; const re = /<div\b|<\/div>/g; re.lastIndex = fin; let m;
      while ((m = re.exec(s))) { d += m[0] === '</div>' ? -1 : 1; if (!d) return s.slice(fin, m.index); } return null; };
    const attr = (tag, nom) => { const m = new RegExp('\\b' + nom + '="([^"]*)"').exec(tag); return m ? ent(m[1]) : null; };

    // a) libellés cités
    let nUi = 0;
    for (const m of corps.matchAll(/<span class="ui" data-src="([^"]+)">([\s\S]*?)<\/span>/g)) {
      nUi++;
      const f = m[1], lib = sp9(txt9(m[2]));
      if (!fs.existsSync(path.join(EXT, f))) { fail('mode d’emploi : « ' + lib + ' » attribué à ' + f + ', fichier absent'); continue; }
      const s = lireSrc(f);
      if (sp9(s).indexOf(lib) < 0 && sp9(txt9(s)).indexOf(lib) < 0) fail('mode d’emploi : le libellé « ' + lib + ' » n’existe pas dans ' + f + ' — le guide décrit un bouton qui a changé');
    }
    if (nUi < 20) fail('mode d’emploi : seulement ' + nUi + ' libellés cités lus — la lecture du guide est cassée (garde muette)');

    // b) chaque commande du panneau est expliquée
    const ids = new Set();
    for (const m of lireSrc('sidepanel.html').matchAll(/<(button|input|select|details|a|div)\b[^>]*\bid="(omdys-[^"]+)"[^>]*>/g)) {
      if (m[1] === 'div' && !/role="(textbox|radiogroup)"/.test(m[0])) continue;   // une div n'est une commande que si c'est la zone de saisie ou un groupe de boutons à choix
      ids.add(m[2]);
    }
    const cmds = new Set([...corps.matchAll(/data-cmd="([^"]+)"/g)].map((m) => m[1]));
    for (const id of ids) if (!cmds.has(id)) fail('mode d’emploi : la commande #' + id + ' du panneau n’est expliquée nulle part (data-cmd)');
    for (const c of cmds) if (!ids.has(c)) fail('mode d’emploi : data-cmd="' + c + '" vise une commande qui n’existe plus dans le panneau');
    if (ids.size < 15) fail('mode d’emploi : seulement ' + ids.size + ' commandes lues dans sidepanel.html — la lecture est cassée (garde muette)');
    if (!/<a\b[^>]*\bid="omdys-aide"[^>]*\bhref="aide\.html"/.test(lireSrc('sidepanel.html'))) fail('mode d’emploi : le panneau n’a plus de bouton #omdys-aide vers aide.html — le guide est injoignable');

    // c) les exemples sont de vraies sorties du moteur (confusables chargées, comme dans le panneau)
    try { D.setConfusables(JSON.parse(rd('confusables.json').toString('utf8'))); } catch (e) { fail('mode d’emploi : confusables.json illisible (' + e.message + ')'); }
    const cache9 = {}, dg9 = (t) => (cache9[t] = cache9[t] || D.diagnoseAll(t));
    const TOK9 = /[A-Za-zÀ-ÿœŒ'’ʼ]+/g;   // le motif de sidepanel.js (spans)
    const corrige9 = (t, flags) => {   // corrige() du panneau : paliers auto + rouge appliqués, la vigilance jamais
      const sp2 = [...t.matchAll(TOK9)].map((m) => [m.index, m.index + m[0].length]), ed = [];
      for (const f of flags) { if (f.tier === 'vigilance') continue;
        if (f.i == null && typeof f.cs === 'number') { ed.push([f.cs, f.ce, f.sugg]); continue; }
        const a = sp2[f.i]; if (!a) continue; const b = sp2[f.i + (f.span ? f.span - 1 : 0)] || a; ed.push([a[0], b[1], f.sugg]); }
      ed.sort((x, y) => x[0] - y[0]); let out = '', last = 0;
      for (const x of ed) { if (x[0] < last) continue; out += t.slice(last, x[0]) + x[2]; last = x[1]; }
      return out + t.slice(last);
    };
    /* ⭐ 30/10/2026 — le panneau affiche les noms du moteur en mots simples (FAM_SIMPLE, sidepanel.js) : chaque nom que le moteur peut donner y est. */
    const fs9m = /var FAM_SIMPLE = (\{[\s\S]*?\n  \});/.exec(lireSrc('sidepanel.js'));
    let FAM9 = {};
    if (!fs9m) fail('panneau : table FAM_SIMPLE introuvable dans sidepanel.js');
    else {
      try { FAM9 = JSON.parse(fs9m[1]); } catch (e) { fail('panneau : FAM_SIMPLE illisible (' + e.message + ')'); }
      const core9 = lireSrc('dys-core.js'), noms9 = new Set();
      for (const re of [/\['([^']+)',\s*r[A-Za-z0-9_]+\]/g, /name:\s*'([^']+)'/g, /name:\s*"([^"]+)"/g]) for (const m of core9.matchAll(re)) noms9.add(m[1]);
      if (noms9.size < 80) fail('panneau : seulement ' + noms9.size + ' noms de corrections lus dans dys-core.js — la lecture est cassée (garde muette)');
      for (const n of noms9) if (!FAM9[n]) fail('panneau : la correction « ' + n + ' » n’a pas de nom en mots simples dans FAM_SIMPLE (sidepanel.js)');
      console.log('  ✓ panneau : ' + noms9.size + ' noms de corrections du moteur ont leur nom en mots simples');
    }
    const n9 = { item: 0, out: 0, remed: 0, vig: 0, ud: 0 };
    for (const m of corps.matchAll(/<div class="(item [a-z ]+|out|remed|vig)"([^>]*)>/g)) {
      const cls = m[1], tag = m[0], phrase = attr(tag, 'data-phrase'), inner = blocDiv(corps, m.index + tag.length);
      if (!phrase || inner == null) { fail('mode d’emploi : exemple .' + cls.split(' ')[0] + ' sans data-phrase ou mal fermé'); continue; }
      const dg = dg9(phrase), flags = dg.flags || [];
      if (/^item/.test(cls)) {
        n9.item++;
        const mot = attr(tag, 'data-mot'), sugg = attr(tag, 'data-sugg'), fam = attr(tag, 'data-famille'), pal = attr(tag, 'data-palier');
        const f = flags.find((x) => x.word === mot && x.sugg === sugg);
        if (!f) { fail('mode d’emploi : « ' + phrase + ' » ne donne plus « ' + mot + ' » → « ' + sugg + ' » (eu : ' + JSON.stringify(flags.map((x) => x.word + '→' + x.sugg)) + ')'); continue; }
        if (f.name !== fam) fail('mode d’emploi : « ' + mot + ' » → « ' + sugg + ' » est de la famille « ' + f.name + ' », le guide dit « ' + fam + ' »');
        if (f.tier !== pal) fail('mode d’emploi : « ' + mot + ' » → « ' + sugg + ' » est au palier « ' + f.tier + ' », le guide dit « ' + pal + ' »');
        const vig = f.tier === 'vigilance';
        if (vig !== /\btvig\b/.test(cls) || (!vig && !/\b(done|off)\b/.test(cls))) fail('mode d’emploi : l’exemple « ' + mot + ' » a la classe « ' + cls + ' », le panneau lui donnerait « ' + (vig ? 'item tvig' : 'item done') + ' »');
        const astuce = /<div class="astuce">([\s\S]*?)<\/div>/.exec(inner), sans = sp9(txt9(inner.replace(/<div class="astuce">[\s\S]*?<\/div>/, '')));
        const attendu = mot + ' → ' + sugg + ' ' + (FAM9[f.name] || f.name);
        if (sans.indexOf(attendu) !== 0) fail('mode d’emploi : l’exemple s’affiche « ' + sans + ' », le panneau afficherait « ' + attendu + ' »');
        const etat = /\boff\b/.test(cls) ? 'Remettre' : (vig ? 'Appliquer' : 'Annuler');
        if (sans.indexOf(etat) < 0) fail('mode d’emploi : l’exemple « ' + mot + ' » n’a pas le bouton « ' + etat + ' » du panneau');
        if (!!f.hint !== /class="[^"]*\bwhy\b[^"]*"/.test(inner)) fail('mode d’emploi : l’exemple « ' + mot + ' » ' + (f.hint ? 'n’a pas le 💡 que le panneau afficherait' : 'a un 💡 que le panneau n’afficherait pas'));
        const ud9 = !!(D.udMot && D.udMot(f));   // 📗 (01/10/2026) : le panneau l'affiche là où DYSCORE.udMot rend un mot
        if (ud9 !== /class="[^"]*\bud\b[^"]*"/.test(inner)) fail('mode d’emploi : l’exemple « ' + mot + ' » ' + (ud9 ? 'n’a pas le 📗 que le panneau afficherait' : 'a un 📗 que le panneau n’afficherait pas'));
        if (ud9 && /class="[^"]*\bud\b[^"]*"/.test(inner)) n9.ud++;   // compté s'il est MONTRÉ (et dû), pas seulement dû
        if (astuce && sp9(txt9(astuce[1])) !== sp9(f.hint || '')) fail('mode d’emploi : le 💡 de « ' + mot + ' » dit « ' + sp9(txt9(astuce[1])) + ' », le moteur dit « ' + (f.hint || '') + ' »');
      } else if (cls === 'out') {
        n9.out++;
        const lab = 'Texte corrigé', montre = sp9(txt9(inner));
        if (montre.indexOf(lab) !== 0) fail('mode d’emploi : la boîte « texte corrigé » n’a pas l’étiquette du panneau');
        else if (sp9(montre.slice(lab.length)) !== sp9(corrige9(phrase, flags))) fail('mode d’emploi : texte corrigé montré « ' + sp9(montre.slice(lab.length)) + ' », le panneau copierait « ' + corrige9(phrase, flags) + ' »');
      } else if (cls === 'remed') {
        n9.remed++;
        const lignes = txt9(inner).split('\n').map(sp9).filter(Boolean);
        if (lignes[0] !== 'Pour retenir') fail('mode d’emploi : la boîte remède ne commence pas par « Pour retenir »');
        for (const l of lignes.slice(1)) if (!(dg.remed || []).map(sp9).includes(l)) fail('mode d’emploi : remède « ' + l + ' » absent du moteur pour « ' + phrase + ' » (eu : ' + JSON.stringify(dg.remed || []) + ')');
      } else {
        n9.vig++;
        const vus = (D.vigText(phrase) || []).map((v) => '« ' + v.word + ' » — ' + v.info);
        for (const it of inner.matchAll(/<div class="vitem">([\s\S]*?)<\/div>/g)) if (!vus.includes(sp9(txt9(it[1])))) fail('mode d’emploi : vigilance « ' + sp9(txt9(it[1])) + ' » absente du moteur (eu : ' + JSON.stringify(vus) + ')');
        const vl = /<div class="vlab">([\s\S]*?)<\/div>/.exec(inner);
        if (!vl || lireSrc('sidepanel.js').indexOf(sp9(txt9(vl[1]))) < 0) fail('mode d’emploi : l’en-tête de la vigilance n’est pas celui du panneau');
      }
    }
    if (n9.item < 3 || !n9.out || !n9.remed || !n9.vig) fail('mode d’emploi : exemples trop maigres (' + JSON.stringify(n9) + ') — la lecture est cassée ou des exemples ont disparu');
    if (!n9.ud) fail('mode d’emploi : aucun exemple ne montre le bouton « Mot juste » du panneau — sans la bulle, c’est la seule façon d’ajouter un mot');

    // d) le CSS recopié est celui du panneau, et le sommaire mène quelque part
    const bloc = /⇣⇣ COPIE EXACTE[^\n]*\n([\s\S]*?)\n[^\n]*⇡⇡ fin de la copie exacte/.exec(aide);
    if (!bloc) fail('mode d’emploi : bloc CSS « copie exacte » introuvable');
    else {
      const lp = new Set(lireSrc('sidepanel.html').split('\n').map((l) => l.trim()));
      const lignesCss = bloc[1].split('\n').map((l) => l.trim()).filter(Boolean);
      for (const l of lignesCss) if (!lp.has(l)) fail('mode d’emploi : règle CSS recopiée qui n’est plus celle du panneau : ' + l.slice(0, 90));
      if (lignesCss.length < 15) fail('mode d’emploi : bloc CSS recopié trop court (' + lignesCss.length + ' lignes)');
    }
    for (const m of corps.matchAll(/href="#([^"]+)"/g)) if (corps.indexOf('id="' + m[1] + '"') < 0) fail('mode d’emploi : le sommaire mène à #' + m[1] + ', qui n’existe pas');
    console.log('  ✓ mode d’emploi : ' + nUi + ' libellés cités existent, ' + ids.size + ' commandes du panneau expliquées, exemples = moteur (' + n9.item + ' corrections dont ' + n9.ud + ' avec 📗, texte corrigé, remède, vigilance), CSS du panneau');
  }
}

// ===== 10) LA LECTURE À VOIX HAUTE N'EST PAS PROMISE HORS-LIGNE (15/09/2026, mesuré dans le Chrome de Rem) =====
// speechSynthesis (lang fr-FR, aucune voix choisie) lit avec une voix de l'ordinateur S'IL EN A UNE en français ; sinon Chrome prend sa voix
// Google, en ligne (mesuré : les langues sans voix locale y sont lues par la voix Google, sans aucune frontière de mot). L'infobulle de
// « 🔊 Lire » promettait « Rien ne quitte ta machine ». Décision de Rem : pas de clic de plus (« ça va faire peur »), l'info dans le ⓘ.
{
  const lit = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
  const INFO = "s'il n'a pas de voix française, Chrome utilise sa voix Google, en ligne";
  const pan = lit('extension/sidepanel.html');
  for (const [rel, x] of [['extension/sidepanel.html', 'Rien ne quitte ta machine'], ['extension/sidepanel.html', 'moment où quelque chose sort de ta machine'],
                          ['extension/micro.html', 'seul moment où quelque chose sort de ton appareil'], ['confidentialite.html', 'la seule chose qui sorte de l'],
                          ['confidentialite.html', 'moment où quelque chose sort de ton appareil'], ['extension/STORE.md', 'Rien ne sort de votre appareil']])
    if (lit(rel).indexOf(x) >= 0) fail('lecture à voix haute : « ' + x + ' » dans ' + rel + ' — faux sans voix française sur l’ordinateur (Chrome lit alors avec sa voix Google en ligne)');
  const foot = /<details class="foot">[\s\S]*?<\/details>/.exec(pan);
  if (!foot || foot[0].indexOf('lecture à voix haute') < 0 || foot[0].indexOf(INFO) < 0) fail('panneau : le ⓘ du bas ne dit plus que la lecture à voix haute peut passer par la voix Google en ligne');
  for (const rel of ['extension/aide.html', 'confidentialite.html', 'extension/STORE.md'])
    if (lit(rel).replace(/\s+/g, ' ').indexOf(INFO) < 0) fail('lecture à voix haute : ' + rel + ' ne dit plus « ' + INFO + ' »');
  // La dictée ANGLAISE lit ses phrases par speechSynthesis (lang en-US) : sans voix anglaise installée, Chrome prend sa voix Google en
  // ligne — sur le PC de Rem, l'anglais n'a QUE des voix Google (mesuré le 15/09/2026). La page promettait « go offline… all local ».
  const dEn = lit('en/dictee-outil.html').replace(/\s+/g, ' ');
  for (const x of ['go offline', 'are all local', 'ever leaves your device'])
    if (dEn.indexOf(x) >= 0) fail('dictée EN : « ' + x + ' » — faux sans voix anglaise sur l’ordinateur (voix Google en ligne)');
  if (dEn.indexOf('if it has no English voice, Chrome reads with its online Google voice') < 0) fail('dictée EN : la page ne dit plus que la voix peut être la voix Google en ligne');
  // Même famille (16/09/2026, oui de Rem) : la SAISIE VOCALE passe par le service vocal du navigateur (Google). Les descriptions de sa page
  // (Google, réseaux) disaient « OMEGA le corrige (FP=0, hors-ligne) ». Garde : aucune des trois ne promet hors-ligne / sans connexion.
  const descSv = [...lit('saisie-vocale.html').matchAll(/<meta\s+(?:name|property)="((?:og:|twitter:)?description)"\s+content="([^"]*)"/g)];
  if (descSv.length !== 3) fail('saisie vocale : ' + descSv.length + ' description(s) lue(s) au lieu de 3 (description, og, twitter) — la garde ne vérifierait plus rien');
  for (const m of descSv)
    if (/hors[\s-]*ligne|offline|sans (connexion|internet)/i.test(m[2])) fail('saisie vocale : la ' + m[1] + ' promet « hors-ligne » — la dictée passe par le service vocal de Google');
  console.log('  ✓ lecture à voix haute : aucune promesse « hors-ligne », l’info « voix Google en ligne » est dans le ⓘ du panneau, le guide, la page Confidentialité et la fiche ; saisie vocale : ses 3 descriptions ne promettent pas « hors-ligne » ; dictée EN : voix Google en ligne dite, plus de « go offline »');
}

// ===== 11) LES PAGES DISENT LE CAP « ZÉRO FAUX POSITIF » ET LE CHIFFRE, JAMAIS UN ABSOLU (16/09/2026, oui de Rem) =====
// Un audit externe relevait « 0 faux positif » affiché sans contexte. Mesuré le 16/09 sur les 2 500 phrases CORRECTES d'UD (fp_scale_corpus) :
// 87 reçoivent au moins une correction rouge = 3,48 % (grammaire 47, orthographe 44, 4 en commun ; dont de vraies fautes du corpus et des
// noms étrangers). La page Correcteur affichait ≈ 1,5 % dans son texte et ≈ 2 % en tête et dans ses descriptions. Rem : on ne RETIRE aucune
// correction pour ça, on TEND vers zéro. Donc : le cap (« vise zéro faux positif ») + le chiffre, un seul chiffre partout.
// Même famille que §10 : « rien ne quitte ton appareil » / « seule exception » étaient faux (saisie vocale, lecture à voix haute sans voix
// française, OCR de Scrabidon qui télécharge Tesseract.js depuis cdn.jsdelivr.net au clic).
{
  const lit = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/&nbsp;/g, ' ').replace(/\u00a0/g, ' ').replace(/’/g, "'");
  // Comparés en minuscules. Le CAP reste permis : « cherche à ne jamais souligner un mot juste » (titre de l'accueil) dit une direction.
  const ABSOLUS = ['jamais du juste', 'jamais souligner', 'jamais un mot juste', '0 faux positif mesuré', '(fp=0)', 'aucune donnée envoyée', 'rien ne quitte ton appareil', "rien ne quitte l'appareil"];
  for (const rel of ['index.html', 'correcteur.html', '404.html', 'saisie-vocale.html']) {
    const t = lit(rel), bas = t.toLowerCase();
    for (const x of ABSOLUS)
      for (let i = bas.indexOf(x); i >= 0; i = bas.indexOf(x, i + 1))
        if (!/(cherche|vise) à ne $/.test(bas.slice(Math.max(0, i - 16), i))) { fail('promesse absolue : « ' + t.slice(i, i + x.length) + ' » dans ' + rel + ' — dire le cap (« vise zéro faux positif ») et le chiffre mesuré'); break; }
    for (const m of t.matchAll(/\b0 faux positif(.{0,40})/g))
      if (!/batterie|test/.test(m[1])) fail('« 0 faux positif » sans dire sur quoi dans ' + rel + ' : « 0 faux positif' + m[1] + ' »');
  }
  // UN seul chiffre de fausses alertes sur du français réel, là où la page Correcteur et l'accueil le donnent.
  const RE_REEL = /≈ ?(\d+(?:,\d+)?) ?%(?:<\/strong>|<\/b>)?(?: sur du français réel| reçoivent quand même une correction rouge|<small>fausse alerte sur du français réel)/g;
  const cor = [...lit('correcteur.html').matchAll(RE_REEL)].map(m => m[1]);
  const acc = [...lit('index.html').matchAll(RE_REEL)].map(m => m[1]);
  if (cor.length !== 6) fail('page Correcteur : ' + cor.length + ' chiffre(s) « français réel » lu(s) au lieu de 6 (3 descriptions, données structurées, texte, encadré) — la garde ne vérifierait plus tout');
  if (acc.length !== 1) fail('accueil : ' + acc.length + ' chiffre(s) « français réel » lu(s) au lieu de 1');
  const tous = new Set(cor.concat(acc));
  if (tous.size > 1) fail('chiffres différents pour les fausses alertes sur du français réel : ' + [...tous].map(x => '≈ ' + x + ' %').join(', ') + ' — un seul chiffre, le dernier mesuré');
  // Confidentialité : les trois exceptions sont dites, plus aucune « seule exception ».
  const conf = lit('confidentialite.html');
  for (const x of ['Seule exception', 'Tout reste sur votre appareil'])
    if (conf.indexOf(x) >= 0) fail('Confidentialité : « ' + x + ' » est faux (saisie vocale, lecture à voix haute sans voix française, OCR de Scrabidon)');
  for (const x of ['Exception : la saisie vocale', 'Exception : la lecture à voix haute', 'Capturer + lire', 'cdn.jsdelivr.net', "S'il n'a pas de voix française, le navigateur peut lire avec une voix en ligne"])
    if (conf.indexOf(x) < 0) fail('Confidentialité : ne dit plus « ' + x + ' »');
  const scr = lit('scrabidon.html');
  for (const x of ['seul point du site qui contacte un serveur tiers', "rien d'autre ne quitte l'appareil"])
    if (scr.indexOf(x) >= 0) fail('Scrabidon : « ' + x + ' » est faux (saisie vocale, lecture à voix haute)');
  console.log('  ✓ promesses : le cap « zéro faux positif » + un seul chiffre sur du français réel (≈ ' + [...tous][0] + ' %, ' + (cor.length + acc.length) + ' endroits), aucun absolu sur 4 pages ; Confidentialité dit les 3 exceptions (voix, lecture à voix haute, OCR)');
}

console.log(rouge ? ('\nTEXTES : ' + rouge + ' attente(s) non tenue(s)') : '\nTEXTES : toutes les attentes tenues (' + CAS.length + ' phrases, couche partagée, routage de ' + NOMS.size + ' règles)');
process.exit(rouge ? 1 : 0);
