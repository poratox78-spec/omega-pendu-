#!/usr/bin/env bash
# dev.sh — vérifie en LOCAL que tout passe. Miroir de .github/workflows/ci.yml — et ce n'est plus une promesse
# en commentaire : dictee/ci_parity_probe.py (lancé ici ET en CI) ÉCHOUE si un script tourne d'un côté et pas
# de l'autre. Les deux listes avaient dérivé en silence (sw_probe absent en local, popup.js fantôme en CI).
# Aucune dépendance : Python 3.8+ (stdlib) et Node 18+, c'est tout.
# Usage : ./dev.sh            (tout)
#         ./dev.sh -q         (résumé seulement)
set -u
cd "$(dirname "$0")"
export PYTHONUTF8="${PYTHONUTF8:-1}"  # Windows : stdout cp1252 → UnicodeEncodeError sur l'Unicode (→ ✓ ≈) ; no-op sous Linux/macOS (déjà UTF-8)
Q="${1:-}"; PASS=0; FAIL=0; FAILED=(); SUSP=0; SUSPECTS=()

# ⭐ ./dev.sh fresh — RÉGÉNÈRE LES ARTEFACTS DÉRIVÉS AVANT LA BATTERIE. Le 02/09, trois batteries complètes
# (~25 min chacune) ont été perdues pour la même raison : le moteur avait changé, le zip de l'extension et
# le clone anglais non, et les deux contrôles « FRAIS » rougissaient EN FIN de batterie. Ce mode fait les
# builds d'abord ; les contrôles FRAIS restent tels quels (ils gardent ce qui est COMMITÉ, en CI comme ici).
# Appelé hors du wrapper `run`, donc invisible à ci_parity_probe : aucune asymétrie créée.
if [ "$Q" = "fresh" ]; then
  echo "── FRESH : artefacts dérivés régénérés AVANT la batterie ──"
  python3 extension/build_zip.py   && echo "  ✓ zip extension"
  python3 dictee/build_pendu_en.py && echo "  ✓ clone anglais"
  python3 build_lexiques.py   && echo "  ✓ paquet de données ouvertes (omega-lexiques.zip)"
  Q="check"
fi

# ⭐ Un contrôle VERT dont la sortie signale un problème était INVISIBLE : la sortie des verts était
# jetée (elle n'apparaissait que dans la branche d'échec). C'est ainsi qu'un FP=0 violé en production
# (« La foule attendait »→« attendaient », palier auto) a été imprimé des mois durant sans être vu
# (PR#619). On l'AFFICHE désormais — sans changer aucun verdict : le suspect reste compté PASS et le
# code de sortie de dev.sh est inchangé. Mesuré au moment de la pose : 3 suspects sur 76.
# ⭐ 🔴 et 🟠 AJOUTÉS LE 02/09. En passant 4 règles de dette sous un plancher d'effectif,
# j'ai supprimé le « ⚠️ » de la sortie de dys_precision_probe — et ce contrôle a DISPARU de la liste
# des verts suspects, alors qu'il imprimait toujours « 17 règles AUTO réécrivent un mot que le gold
# GARDE ». Faire taire un avertissement en croyant rendre la mesure honnête : exactement le défaut que
# cette ligne existe pour attraper. Le motif suit désormais les MARQUEURS, pas un seul emoji.
suspect() { printf "%s" "$1" | grep -qE '✗|⚠️|🔴|🟠|FAUX POSITIF|ÉCHEC|ECHEC|divergence[s]? >|> plafond' ; }
montre_suspect() { local name="$1" out="$2"
  SUSP=$((SUSP+1)); SUSPECTS+=("$name")
  printf "  ⚠ %s  — vert, mais sa sortie signale un problème :\n" "$name"
  printf "%s\n" "$out" | grep -E '✗|⚠️|🔴|🟠|FAUX POSITIF|ÉCHEC|ECHEC|divergence[s]? >|> plafond' | head -3 | sed 's/^/        /'
}
run() { # run "nom" cmd...
  local name="$1"; shift
  if out=$("$@" 2>&1); then PASS=$((PASS+1))
    if suspect "$out"; then montre_suspect "$name" "$out"
    else [ "$Q" = "-q" ] || printf "  ✓ %s\n" "$name"; fi
  else FAIL=$((FAIL+1)); FAILED+=("$name"); printf "  ✗ %s\n" "$name"; [ "$Q" = "-q" ] || printf "%s\n" "$out" | sed 's/^/      /' | tail -8; fi
}
runsh() { local name="$1"; shift  # pour une commande shell complète
  if out=$(bash -c "$1" 2>&1); then PASS=$((PASS+1))
    if suspect "$out"; then montre_suspect "$name" "$out"
    else [ "$Q" = "-q" ] || printf "  ✓ %s\n" "$name"; fi
  else FAIL=$((FAIL+1)); FAILED+=("$name"); printf "  ✗ %s\n" "$name"; [ "$Q" = "-q" ] || printf "%s\n" "$out" | sed 's/^/      /' | tail -8; fi
}

echo "── Prérequis ──"
command -v python3 >/dev/null && echo "  python3 $(python3 --version 2>&1 | awk '{print $2}')" || { echo "  ✗ python3 introuvable (installe Python 3.8+)"; exit 2; }
command -v node    >/dev/null && echo "  node $(node --version)" || { echo "  ✗ node introuvable (installe Node 18+)"; exit 2; }

echo "── Python : dictée + correcteur (sans Lexique4.tsv) ──"
run "diag phrases"                 python3 dictee/diag_sentence.py
run "dictée SENT (app==json, 0 FP)" python3 dictee/sentences_parity.py
run "dictée ✍️ Conjugue : temps et personne de la phrase" node dictee/conjugue_probe.js
run "dictée 🎯 Repère la faute : chaque faute fabriquée est une vraie faute" node dictee/repere_probe.js
# ⭐ 22/10/2026 (ligne 25b, étape 8) — LE MOTEUR PYTHON EST DÉBRANCHÉ de dev.sh, PAS SUPPRIMÉ (accord de Rem : sans perte).
# Chaque garde Python retirée a son jumeau AU PRODUIT, mesuré égal ou meilleur avant le retrait (étapes 1 à 7, #1024-#1030) :
#   batterie correcteur_probe.py → batterie_produit.js · recall_probe.py → recall_produit.js · fp_scale_probe.py → fp_scale_produit.js
#   couverture_conj_probe.py → couverture_conj_produit.js · gender_coll_probe.py → gender_coll_produit.js
#   eval_externe.py → eval_externe_produit.js · imperative_clitics.py → imp_probe.js · sujet_probe.py → sujet_probe.py --produit
# Les JSON exportés (batterie_correcteur, recall_comportements, couverture_conj_cas, gender_coll_cas) sont désormais la SOURCE
# des cas : un cas nouveau s'écrit dans le JSON. Le Python se rejoue toujours à la main (python3 dictee/correcteur_probe.py, …).
run "correcteur (batterie FP=0) AU PRODUIT — même verdict que le Python (ligne 25b)" node dictee/batterie_produit.js
run "garde j'est être/avoir AU PRODUIT — mêmes comportements que le Python (ligne 25b)" node dictee/recall_produit.js
run "COUVERTURE de la conjugaison AU PRODUIT — mêmes cas que le Python (ligne 25b)" node dictee/couverture_conj_produit.js
run "MUETTES justes (r final sur 7 263 mots + le e de les/des/mes, contre la vérité-terrain)" python3 dictee/muettes_probe.py --check
run "FP à l'échelle AU PRODUIT (grammaire + ses oranges, UD 2500, ligne 25b)" node dictee/fp_scale_produit.js --check
run "Genre perdu par la désaccentuation AU PRODUIT — même banc que le Python (ligne 25b)" node dictee/gender_coll_produit.js
run "FP speller à l'échelle (ortho affirmatif UD 2500, garde régression)" node dictee/speller_fp_scale_probe.js --check
run "held-out vocab neuf AU PRODUIT — mêmes cas que le Python (ligne 25b)" node dictee/eval_externe_produit.js
run "boucle descendante (genre)"   python3 dictee/descending_probe.py
run "did-you-mean FALSIFIÉ"        python3 dictee/didyoumean_probe.py
run "tables g2p (depuis l'app)"    python3 dictee/build_g2p_tables.py
run "parité g2p JS ≡ Python + batterie (liste n° 39)" python3 dictee/g2p_parity_probe.py --check
run "morpho md/mb (depuis l'app)"  python3 dictee/build_morpho.py
run "correction g2p (train)"       python3 dictee/build_g2p_corrections.py
run "décomposeur (held-out)"       python3 dictee/decompose.py --measure
run "p2g build"                    python3 dictee/build_p2g.py
run "p2g mesure (held-out)"        python3 dictee/p2g.py --measure
run "régression décompo+p2g"       python3 dictee/test_decompose.py
run "décompo 3 voies (corpus)"     python3 dictee/decompose_corpus.py --show
run "clôture paradigme conj"       python3 dictee/close_conj_paradigm.py --check
run "fichiers ≤ 25 Mio (limite Cloudflare Pages)" python3 dictee/taille_fichiers_probe.py
run "POS-tagger 155k (build_pos)"  python3 dictee/build_pos.py
run "assets extension (build)"     python3 extension/build_assets.py

echo "── Node : parité app/extension + syntaxe + standalone ──"
runsh "syntaxe bloc dictée+correcteur (app)" "node -e \"const fs=require('fs');const h=fs.readFileSync('app/omega-pendu.html','utf8');const i=h.indexOf('mode PHRASES');if(i<0)throw new Error('bloc dictée introuvable');const b=h.slice(h.lastIndexOf('<script>',i)+8,h.indexOf('</script>',i));new Function(b);\""
runsh "syntaxe bloc Décompose (app)"          "node -e \"const fs=require('fs');const h=fs.readFileSync('app/omega-pendu.html','utf8');const i=h.indexOf('🔤 DÉCOMPOSE — fiche');if(i<0)throw new Error('bloc décompose introuvable');const b=h.slice(h.lastIndexOf('<script>',i)+8,h.indexOf('</script>',i));new Function(b);\""
# ⭐ 23/10/2026 (ligne 25b, étape 9b) — les PARITÉS avec le moteur Python sont débranchées (--sans-python) : chaque harnais garde ses
# gardes directes du moteur JS, et l'égalité app ≡ extension est vérifiée directement (parity_app_ext.js). Retirés : la précision par
# famille en mode Python (son mode produit, --navigateur, reste), l'accord de palier produit ↔ Python, la parité speller Python ↔ JS.
# Le code Python reste ; sans l'option, chaque harnais compare toujours au Python, à la main.
run "gardes de l'APP (harnais parity_corr, Python débranché — ligne 25b)" node dictee/parity_corr.js --sans-python
run "parité POS-tagger HMM (extension == app, décodeur et modèle ; Python débranché)" node dictee/parity_pos.js --sans-python
run "speller app (décompresse+FP0)" node dictee/test_speller_app.js
run "vigilance accord sujet-verbe (orange mid-phrase)" node dictee/test_sv_vigilance.js
run "sonde SUJET AU PRODUIT — mêmes questions aux primitives de dys-core (ligne 25b)" python3 dictee/sujet_probe.py --produit
run "benchmark dys réel (messy: rappel+FP+mauvaises corr.)" node dictee/messy_probe.js --check
run "juges dys : suggestion de PLUSIEURS mots jugée sur la suite gold (bien sûr juste, ronde vous faux)" python3 dictee/test_juges_multimots.py
run "census vigilance dys (aucune orange juste perdue ; PRODUIT ENTIER, juge chargé — ligne 612)" python3 dictee/vig_census_probe.py
run "cohérence du GOLD (le juge ne porte pas la faute qu'il juge)" python3 dictee/gold_coherence_probe.py --check
run "assets extension câblés (aucun asset livré-mais-muet)" node extension/assets_wired_probe.js
run "angle mort ÉLISION (différentiel l'X vs cet/cette X)" node dictee/elision_probe.js --check
run "mover impératif (parité app==ext + corrections + FP0)" node dictee/imp_probe.js --check
run "gardes de l'EXTENSION (harnais parity_core, Python débranché — ligne 25b)" node extension/parity_core.js --sans-python
run "mot nommé comme une propriété d'objet JS (« constructor » : 0 erreur, 0 table lue avec prototype — liste n° 480)" node extension/proto_probe.js
run "tables de mots du moteur SANS prototype (garde statique — liste n° 480)" python3 tools/sans_proto.py extension/dys-core.js --verifier
run "parité DIRECTE app ≡ extension (grammaire, plus de 11 000 phrases, moteur de l'app entier, sans la référence Python — lignes 25b et 597)" node dictee/parity_app_ext.js
run "bancs de l'app : aucun ne coupe le moteur avant ce que ses règles lisent (liste n° 597)" node dictee/coupe_bancs_probe.js
run "police de son (fraîcheur bloc app + clitiques≡Py + texte intact)" node police/parity_son.js
run "parité OS-sujet extension == app (accord verbe orange ; Python débranché)" node dictee/parity_os.js --sans-python
run "parité ces/ses extension == app (vigilance-enseignante ; Python débranché)" node dictee/parity_cesses.js --sans-python
run "parité genre à clé partagée extension == app (âme/amé, affaire/affairé ; Python débranché)" node dictee/parity_gender_coll.js --sans-python
run "parité DICTÉE Python↔JS (diag_sentence.py == diagnoseSentence, 1300+ cas)" node dictee/parity_diag.js
run "speller ext ≡ app (vigilance comprise)" node extension/test_speller.js
run "juge léger : même fichier app ≡ extension, parité navigateur / modèle, phrases inventées, plafond de fausses alertes sur 2 500 phrases" node dictee/juge_probe.js
run "textes d'explication (💡 + conseils attendus, anciens textes faux interdits ; couche dys app ≡ ext ; routage de chaque règle ; plus de Stade au correcteur)" node dictee/textes_probe.js
run "INVENTAIRE du correcteur à jour (règles ext ≡ app, paliers, conseils, tables et qui les lit ; Python débranché)" node dictee/inventaire_correcteur.js --check --sans-python
run "clé phonétique Python ≡ dys-core ≡ app ≡ app EN (« oeu » : cœur → ker, sœur → ser)" python3 dictee/phonkey_parity_probe.py
runsh "syntaxe extension (7 fichiers)" "node --check extension/dys-core.js && node --check extension/content.js && node --check extension/background.js && node --check extension/sidepanel.js && node --check extension/micro.js && node --check extension/aide.js && node --check extension/accueil.js"
run "correcteur standalone"         node dictee/correcteur.js
run "correcteur AUTONOME (bake, 3 mondes)" node dictee/bake_probe.js --check
run "outil d'édition (pièges monolithe)" python tools/omega_edit.py
run "Double-Sens (table + règle d'équité)" node dictee/sens_probe.js --check
run "ponctuation vocale (règles BDL + parité site/extension)" node dictee/proso_probe.js
run "typographie ROUGE (espaces autour de , et . + parité)" node dictee/typo_probe.js
run "miroir PONCTUATION app↔extension (5 blocs miroités à la main)" node dictee/miroir_ponct_probe.js
run "détection de QUESTION (précision ET rappel, banc UD+réel)" node dictee/question_bench.js
run "contrôle par l'USAGE : textes inventés, chaque faute par domaine, aucun recul (liste n° 357)" node dictee/usage_probe.js --check
run "PARTICIPES : contrôle complet par famille (avoir, être, pronom personne ; table de valence), aucun contexte ne recule (liste n° 457)" node dictee/participes_probe.js --check
run "parité OCTET du moteur vocal (site==extension)" node dictee/voix_parite_probe.js
run "audit structurel vocal (4000 dictées, chaînage+conflits)" node dictee/voix_struct_probe.js
runsh "correcteur AUTONOME (bake)"  "D=\$(mktemp -d); T=\"\$D/c.standalone.js\"; TW=\$(cygpath -m \"\$T\" 2>/dev/null || echo \"\$T\"); node dictee/build_correcteur.js \"\$TW\" && node -e \"const C=require(process.argv[1]);C.init().then(function(){var f=C.correct('une grosse fote');if(!f.find(function(x){return x.word==='fote'&&x.sugg==='faute';}))throw new Error('bake KO');if(C.correct('Le chat mange une pomme.').length)throw new Error('bake FP');});\" \"\$TW\"; rc=\$?; rm -rf \"\$D\"; exit \$rc"
run "smoke moteur (cheat-free+NEO)" node evo/ci_smoke.js
run "compteur de parties : une partie jouée = une comptée (page)" node evo/compteur_parties_probe.js
run "banc hors-lexique : le mot test n'a pas de son, la config n'hérite pas" node evo/banc_oov_probe.js
run "bouton Trexquant : allume le n-gram de NEO, le rend en s'éteignant" node evo/trexquant_ngram_probe.js
run "voie B : oreille apprise + LM oral branchés (asset, classement au son, falsifié)" python3 dictee/asr_oreille_probe.py
run "voie B : la table de l'oreille = sa recette sur le code du jour (local, saute sans audio)" python3 dictee/build_asr_oreille.py --check
run "scrabidon — moteur plateau"    node dictee/scrabidon_probe.js
run "EN speller (recall CASES + FP casse)" python3 dictee/speller_en_probe.py --check
run "EN homophones (recall CASES 14/14, RED=vraies fautes)" python3 dictee/homophone_en_probe.py --check
run "EN moteur JS correcteur (parité CASES)" node dictee/corrector_en.js --check
# Une règle non branchée dans la page vaut ZÉRO : le 2026-08-09, 8 règles anglaises mesurées et
# livrées n'étaient appelées par aucune page. Ce check ferme la classe de bug (+ tokeniseur identique).
run "EN règles branchées dans la page (+ tokeniseur)" node dictee/en_page_wiring_probe.js
# … et ce que la page FAIT des marques (modèle semi-direct, 18/09/2026) : le rendu de la saisie est le texte tapé au caractère
# près, le corrigé affiché est le corrigé copié, « with out » -> without remplace les DEUX mots, jamais « No mistakes » sans
# dictionnaire, l'aide-frappe ne propose ni mot rare ni grossièreté, chaque outil est dans le mode d'emploi, contraste ≥ 3.
# Fonctions EXTRAITES de la page livrée ; falsifiée par 51 défauts injectés (35 + 16 pour la police de son et les syllabes).
run "EN page du correcteur : texte intact, corrigé == copié, cartes et listes, aide-frappe, mode d'emploi, contraste" node dictee/correcteur_en_page_probe.js
# Parité Python↔JS PAR TOKEN sur un corpus committé (PUD) : l'ancienne garde comparait deux totaux sur EWT, absent de la CI,
# et le Python a pris cinq semaines de retard sur le JS (16/09/2026) sans qu'elle rougisse. En local, EWT s'ajoute au corpus.
run "EN parité Python↔JS par token : tokeniseur, speller, homophones (PUD committé + EWT local)" node dictee/parity_en.js
run "EN parité du POS-tagger Python↔JS par token (PUD committé + EWT local)" node dictee/parity_pos_en.js
# Le tagger anglais est le plafond de toute règle de contexte ; son exactitude n'était mesurée qu'en local (18/09/2026) : or PUD committé + plancher.
run "EN or du POS-tagger committé (pos_en_gold.tsv, UD English-PUD) : complet, == data_local" python3 dictee/build_pos_gold_en.py --check
run "EN exactitude du POS-tagger contre l'or PUD (plancher 91,5 %)" node dictee/pos_en_exactitude_probe.js --check
# Le décomposeur phonique anglais lisait la prononciation par prédiction et ignorait le dictionnaire (8 irréguliers/8 faux, 16/09/2026) :
# la garde exige les phonèmes du dictionnaire sur les mots du défaut, l'alignement lettres↔sons en bijection, et la page branchée sur le module.
run "EN décomposeur phonique : prononciation du dictionnaire, alignement lettres↔sons, page branchée" node dictee/phonics_en_probe.js
# La table des fautes attestées (Wiktionary « misspelling of », 17/09/2026) remplace la cible DEVINÉE par la cible relue par des
# humains : la garde vérifie le fichier livré (trié, cibles toutes au lexique, aucune graphie fréquente du lexique, aucune chaîne).
run "EN table des fautes attestées : invariants du fichier livré" python3 dictee/build_misspell_en.py --check
# Le classement du speller anglais juge un candidat aussi sur la SORTE d'édition qu'il suppose (lettre doublée, voyelle pour une
# autre : courant ; consonne pour une autre, première lettre changée : rare). Ses constantes sont APPRISES sur la table des fautes
# attestées : la garde les recalcule et exige qu'elles soient les mêmes dans les deux moteurs.
run "EN classement par sorte d'édition : constantes des deux moteurs == table recalculée" python3 dictee/build_canal_en.py --check
# Rappel du PRODUIT ENTIER sur des fautes réelles en contexte : UD English-EWT annote ses propres fautes (Typo=Yes) avec la bonne
# forme. Plancher de fautes bien corrigées (FP=0 seul récompense le silence) + plafond de rouges FAUX, chacun imprimé.
run "EN fautes réelles en contexte (EWT annoté) : plancher de rappel + plafond de rouges faux" node dictee/ewt_typos_en_probe.js --check
# Les 300 phrases de la dictée anglaise, vérifiées une à une : au lexique, AUCUNE marque de notre propre correcteur, focus présent,
# pas de doublon, et le nombre affiché sur la page == le fichier. Rem ne lit pas l'anglais : c'est la relecture, en machine.
run "EN dictée : 300 phrases au lexique, sans marque du correcteur, focus présent, nombre affiché == fichier" node dictee/dictee_en_probe.js
# Saisie vocale anglaise (18/09/2026) : fonctions EXTRAITES de la page livrée, audio synthétique aux silences connus, mesures sur PUD committé.
run "EN saisie vocale : commandes, mot de tête, question, ponctuation par silences, actifs du correcteur, promesse" node dictee/voix_en_probe.js
run "SITE toutes les pages atteignables depuis l'accueil (FR + EN)" node dictee/pages_atteignables_probe.js
# Rem, 25/09/2026 : « quand je clique sur le pendu dans le menu j'arrive sur le main ». Corrigé le
# jour même dans nav.js SEULEMENT — or nav.js remplace une barre de repli écrite en dur dans chaque
# page, celle que voit un visiteur sans JavaScript. Mesuré le 26/09 : 34 liens sur 24 pages (18 FR,
# 16 EN) disaient encore « Le pendu » / « The Hangman » et menaient à l'accueil. Le bug avait survécu
# à sa propre correction, dans l'autre moitié du menu.
run "SITE une barre de navigation ne promet pas une page pour en livrer une autre" node dictee/menu_promesse_probe.js --check
run "SITE sitemap == pages (noindex exclues, zh/ hors périmètre) + canonical + liens internes sans .html" node dictee/sitemap_probe.js
# /pendable raconte sa mécanique, et prose et moteur vivent dans le MÊME fichier. Le 26/09/2026,
# en étoffant la page (218 → 670 mots), cinq affirmations écrites AVANT lecture du code étaient
# fausses (six vies au lieu de sept en Facile, un ordre de lettres inversé, un tirage inventé).
# Un simple réglage d'équilibrage suffirait à faire mentir la page en silence.
run "SITE /pendable dit ce que le jeu fait (vies, cibles, taux + boutons, ordre des lettres, lexique, combo)" node dictee/pendable_probe.js --check
# Le solveur de pendu répond à la seule famille de requêtes qui apporte des clics au site
# (« solveur pendu », « triche pendu » : 140 impressions, 2 clics, positions 4,7 à 6,0). Un solveur
# qui se trompe est pire qu'une page absente : on a fait venir le lecteur pour ça. Les deux bancs
# mesurent les FONCTIONS DE LA PAGE sur le VRAI lexique, et que ce lexique est bien une vue
# d'omega-lexiques.zip — aucune donnée nouvelle, aucune liste maison.
run "SOLVEUR lexique == vue d'omega-lexiques.zip (14 fichiers, un par longueur)" python3 dictee/build_solveur_lex.py --check
run "SOLVEUR la page trouve le mot, respecte les lettres révélées, et ses chiffres == le lexique" node dictee/solveur_probe.js --check
# La page Confidentialité promet « aucune requête vers un serveur tiers au chargement ». Mesuré le 14/09 :
# le mode d'emploi OMEGA·KEY chargeait encore Google Fonts, oublié par le retrait de juillet — rien ne vérifiait.
run "SITE confidentialité : aucune page ne charge de ressource tierce à l'ouverture" node dictee/tiers_probe.js
# Le moteur de calcul vit en DEUX copies : `extension/calc_dys.js` (l'outil rapide) et
# `calc_dys.js` à la racine (la page /calcul, qui montre comment on pose l'opération). Un
# fichier recopié sans garde est exactement ce qui a coûté 134 diagnostics le 2026-08-25.
# La sonde compare les octets ET interroge le moteur : une copie fidèle d'un moteur cassé
# reste cassée.
run "moteur de calcul (2 copies + poses + refus + câblage page)" node dictee/calc_dys_probe.js
run "SITE chiffres de mesure affichés = registre unique (anti-dérive)" node dictee/metriques_probe.js
run "SITE icônes : glyphe tracé + matricielles non vides" python3 dictee/icones_probe.py
# Un bouton qui dit « ✓ Copié » sans savoir est PIRE qu'un bouton muet : writeText rend une
# promesse, le try/catch synchrone n'attrapait pas le refus, et l'étiquette de succès s'affichait
# quand même — jusqu'à la passphrase d'OMEGA·KEY qu'on croyait tenir.
run "UI aucune copie n'annonce un succès qu'elle ignore" node dictee/presse_papier_probe.js

echo "── NAVIGATEUR RÉEL ──"
# Demande de Rem (2026-08-11) : « tu ne peux pas savoir si c'est réel sans test en dur dans le
# navigateur utilisé par l'utilisateur ». Tous les autres bancs REPRODUISENT le démarrage de l'app
# sous Node ; celui-ci l'OBSERVE : Chrome ouvre la page, elle se démarre seule, on lit les marques
# posées dans le DOM. C'est le seul banc qui aurait vu que le moteur livré était à moitié chargé.
run "répétition espacée (planificateur Leitner, bloc pur du monolithe)" node dictee/srs_probe.js
run "navigateur RÉEL (Chrome pilote la page, marques lues dans le DOM)" node dictee/navigateur_probe.js --check
run "A11Y app réelle (aria-live, corrections au clavier, informatifs non tabbables)" node dictee/a11y_probe.js --check
run "bouton Aa OMEGA Dys (vrai Chrome : police chargée, choix retenu, app intégrée suit ; app seule : son Aa, Police lisible en OMEGA Dys)" node dictee/dysfont_probe.js --check
run "bouton 🔡 police de son du site (vrai Chrome : pages habillées, texte intact, app synchronisée)" node dictee/sonsite_probe.js --check
run "EXTENSION dans Chrome (paquet réel, assets par chrome.runtime.getURL)" node extension/navigateur_ext_probe.js --check
run "ORDRE DE CHARGEMENT (page ouverte AVANT l'extension : le panneau le DIT)" node extension/ordre_chargement_probe.js --check
run "PROFILS Chrome effacés (un passage de sonde ne laisse rien dans le dossier temporaire)" node extension/profil_chrome_probe.js
run "précision par famille AU PRODUIT (extension réelle dans Chrome)" python3 dictee/dys_precision_probe.py --navigateur
run "résiduel : tokens CORRECTS détruits (FP=0, plafond dur, corpus local)" node dictee/residual_audit.js --check
run "collisions d’accent : JSON == app == extension (non_verbe_acc)" python3 dictee/build_non_verbe_acc.py --check
run "toile du correcteur À JOUR (légende == nœuds ; chaque table chargée y est nommée)" node dictee/toile_probe.js --check
run "noms épicènes exclus du genre (liste == Lexique4, commité en .xz)" python3 dictee/build_gacc_epicene_excl.py --check
run "lots Morphalou du speller : TSV commités bien formés (morph_na, morph_ver.gz)" python3 dictee/build_morph_lex.py --check
run "table de conjugaison SANS RETARD sur son script (Morphalou ; SAUTÉ sans data_local)" python3 dictee/complete_conj_morphalou.py --check
run "étiqueteur HMM == sa recette, à l'octet (UD French-GSD ; SAUTÉ sans data_local) — ligne 602" python3 dictee/build_pos_hmm.py --check
run "modèle sujet-verbe (OS) == sa recette (UD French-GSD ; SAUTÉ sans data_local) — ligne 602" python3 dictee/build_os_lm.py --check
run "carte des confusions == sa recette, copies identiques, indice de contexte présent (recette SAUTÉE sans data_local) — ligne 611" node dictee/build_confusables.js --check
run "modèle de ponctuation == sa recette (UD + Wiktionnaire, 4 minutes ; SAUTÉ sans data_local) — ligne 611" python3 dictee/build_ponct_lm.py --check
run "CHARGEUR UNIQUE : les tables du produit == charger_node.js ; chaque banc Node passe par lui ou dit pourquoi" node extension/chargeur_probe.js --check
run "lot Morphalou accentué du speller : TSV commité bien formé (morph_acc, « calmât »)" python3 dictee/build_morph_acc_lex.py --check
run "lot de la table de conjugaison du speller : TSV commité bien formé et câblé (outillent, indexent, prototyper)" python3 dictee/build_conj_lex.py --check
run "lot des formes verbales justes du speller : TSV commité bien formé et câblé (avouions, écoutas ; intailles nom)" python3 dictee/build_ver_justes_lex.py --check
run "lot des graphies rectifiées de 1990 du speller : TSV commité bien formé et câblé (apparait, coute, cèderai ; fimes hors du lot)" python3 dictee/build_rect90_lex.py --check
run "lot des noms et adjectifs justes du speller : TSV commité bien formé et câblé (charismes, antiennes, capuce, componée ; developpement hors du lot)" python3 dictee/build_na_justes_lex.py --check
run "genre des formes rares nom + verbe : JSON commité == ligne _G114 des 2 moteurs JS, formes toujours rares (flue f)" python3 dictee/build_nv_genre.py --check
run "extrait Wiktionnaire du speller : TSV commité bien formé, sans doublon" python3 dictee/build_wikt_lex.py --check
run "lot MÉTIER du speller (liste curée) : TSV commité suit la liste, chaque mot câblé (agentique, upcycler, rissole)" python3 dictee/build_metier_lex.py --check
run "table des NOMS PROPRES du début de phrase == son script (noms_tete.txt + littéral NP46 des 2 moteurs ; SAUTÉ sans data_local) — ligne 411" node dictee/build_noms_tete.js --check
run "table des PRÉNOMS == son script (dump Wiktionnaire de data_local) — ligne 411" python3 dictee/build_prenoms.py --check
run "table des DÉFINITIONS du jeu Double-Sens == son script (sens.json.gz ; SAUTÉ sans data_local) — ligne 411" python3 dictee/build_sens.py --check
run "genre accentué du speller : TSV commité bien formé (gacc_lex_fr.tsv) — ligne 411" python3 dictee/build_gacc_lex.py --check
run "phrases de dictée annotées : familles et pièges rejoués, 0 fausse marque sur la phrase juste — ligne 411" python3 dictee/build_dictee.py --check
run "CÂBLAGE : chaque script à --check est lancé par dev.sh ou la CI, ou exempté pour une raison écrite — ligne 411" python3 dictee/cablage_probe.py
run "dictionnaire livré == Lexique + 12 lots, mot pour mot (la recette, ligne 142)" python3 dictee/lots_dictionnaire.py --check
run "constructeurs de tables indépendants de l'ordre des lignes de Lexique et du hasard (ligne 143)" python3 dictee/ordre_probe.py
run "tables de grammaire : l'héritage de la conjugaison est appliqué (la recette, ligne 144)" python3 dictee/tables_grammaire.py --check
run "moteur indépendant de l'ordre des verbes de sa table de conjugaison (ligne 145)" node dictee/ordre_moteur_probe.js
run "paquet de données ouvertes du site (omega-lexiques.zip == sources, NOTICE comprise)" python3 build_lexiques.py --check

echo "── LIVRAISON ──"
run "icônes extension FRAÎCHES (== icon-512.png, exigées par le Store)" python3 extension/build_icons.py --check
run "icônes du site FRAÎCHES (apple-touch + icon-192 dérivées de icon-512.png)" python3 build_site_icons.py --check
run "zip extension FRAIS (octets == sources)" python3 extension/build_zip.py --check
run "table des « -ent » de la police de son == le moteur (ent-3p.txt.gz)" node extension/build_ent3p.js --check
run "dictionnaire compact : zéro perte, mot par mot (710 872 mots, ancien rangement reconstruit)" node --max-old-space-size=4096 extension/speller_compact_probe.js
run "mots de la police OMEGA Dys Word == le moteur de son (mots_word.json)" node police/annoter_mots_word.js --check
run "pack police OMEGA Dys FRAIS (octets == police/)" python3 police/build_pack.py --check
run "complément Word (planificateur, texte jamais altéré)" node word/test_son_word.js
# Même famille que le zip rassis : le clone anglais n'est régénéré que si quelqu'un y pense. Le
# 2026-08-10 il avait plusieurs PR de retard (table de genre _GCOLL + graine OMEGA_GDET de la #453,
# modèle de ponctuation, _npSubject, _quiRelAvant…) : l'app ANGLAISE tournait sur un moteur périmé.
run "clone anglais FRAIS (app EN == build(app FR))" python3 dictee/build_pendu_en.py --check
# La table des PRÉNOMS existe en 3 copies (TSV Python, blob de l'app, asset de l'extension) : si elles
# divergent, l'accord sur « Marie est venu » ne dit pas la même chose selon le moteur.
run "prénoms : 3 copies identiques + contenu" python3 dictee/prenoms_probe.py
run "générateur de fautes dys : version 1 intacte, traits de la version 2 (texte inventé — liste n° 670)" python3 dictee/dys_gen_probe.py
# … et son COMPORTEMENT, joué dans un bac à sable (faux cache, faux réseau, fausse minuterie) : mesuré en production le
# 18/09/2026, un visiteur de retour exécutait la page NEUVE avec les scripts de sa visite précédente (« cache d'abord » +
# cache HTTP de 4 h). Code et style sont « réseau d'abord revalidé », et chaque écriture dans le cache est confiée à waitUntil ;
# falsifiée par 27 défauts injectés dans sw.js.
run "service worker (version+empreinte, précache, purge, comportement en bac à sable)" node dictee/sw_probe.js
# CLAUDE.md est un SOMMAIRE gardé (tri du 03/09/2026) : budget 1 500 mots, pas de ligne-fleuve,
# zéro énoncé recopié de DOCTRINE.md (le résumé tue la source — mesuré le 24/08).
run "docs de pilotage (CLAUDE.md : budget mots, lignes-fleuves, doublons DOCTRINE)" python3 dictee/docs_probe.py
# ETAT.md est GÉNÉRÉ (jamais écrit à la main) : rassis dès que dev.sh, metriques_probe.js ou
# etat_chantiers.json bouge — le réflexe est « python3 dictee/etat_gen.py » puis re-commit.
run "ETAT.md FRAIS (généré == 3 sources machine)" python3 dictee/etat_gen.py --check
run "parité dev.sh ↔ ci.yml (anti-dérive)" python3 dictee/ci_parity_probe.py

echo "── OMEGA·KEY (dérivé crypto) ──"
run "omega-key crypto (entropie + gel listes + KAT Double Ratchet)" node omega-key/test_crypto.js

echo "──────────────────────────────────────────"
if [ "$FAIL" -eq 0 ]; then echo "✅ TOUT VERT — $PASS/$((PASS+FAIL)) checks (parité dev.sh↔CI vérifiée par ci_parity_probe)."; else
  echo "❌ $FAIL échec(s) sur $((PASS+FAIL)) : ${FAILED[*]}"; fi
# ⚠️ Les SUSPECTS ne font pas échouer la batterie — ils la rendent HONNÊTE. Un vert qui imprime « ✗ »
# n'est pas un vert : c'est une dette qu'on ne voyait pas. Les traiter un par un, pas les taire.
if [ "$SUSP" -gt 0 ]; then echo "⚠️  $SUSP contrôle(s) VERTS dont la sortie signale un problème : ${SUSPECTS[*]}"; fi
echo "ℹ️  build_* régénèrent des fichiers suivis (assets gz, tables) ; un 'git status' peut montrer des diffs de mtime — sans conséquence, 'git checkout -- <fichier>' pour nettoyer."
exit $([ "$FAIL" -eq 0 ] && echo 0 || echo 1)
