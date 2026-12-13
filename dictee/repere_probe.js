#!/usr/bin/env node
// « 🎯 Repère la faute » (dictée) — la sonde née de l'audit du 13/12/2026 : l'exercice n'avait aucun contrôle hors navigateur.
// Elle extrait _injecte de l'app telle quelle et lui fait fabriquer TOUTES ses fautes sur les phrases de la dictée
// (le tirage au hasard est remplacé par un balayage). Dictionnaire de la sonde : dictee/cgram_words.json (formes sans accents).
//   ① chaque faute change bien un mot, et un seul ;
//   ② un pluriel retiré donne un mot qui existe (« chevaux » → « cheval », jamais « chevau » ; « pays », « vieux » ne sont pas touchés) ;
//   ③ l'exercice reste nourri : au moins 300 fautes possibles ;
//   ④ phrases témoins.
//     node dictee/repere_probe.js
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm');
const s = fs.readFileSync(path.join(__dirname, '..', 'app', 'omega-pendu.html'), 'utf8');
const S = JSON.parse(fs.readFileSync(path.join(__dirname, 'sentences.json'), 'utf8'));
const deacc = (x) => x.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/œ/g, 'oe');
const W = new Set(JSON.parse(fs.readFileSync(path.join(__dirname, 'cgram_words.json'), 'utf8')));
const KO = []; const ok = (c, m) => { console.log((c ? '  ✓ ' : '  ✗ ') + m); if (!c) KO.push(m); };
const k = s.indexOf('function _injecte(txt){'); if (k < 0) throw new Error('_injecte absente');
let d = 0, fin = -1; for (let q = s.indexOf('{', k); q < s.length; q++) { if (s[q] === '{') d++; else if (s[q] === '}' && !--d) { fin = q + 1; break; } }
let r = 0; const box = { SP: { WORDS: { has: (x) => W.has(deacc(String(x).toLowerCase())) } }, Math: Object.assign(Object.create(Math), { random: () => r, floor: Math.floor }) };
vm.createContext(box); vm.runInContext(s.slice(k, fin) + '; this._injecte = _injecte;', box);
const toutes = (txt) => { const vu = new Map(); for (let q = 0; q < 64; q++) { r = q / 64; const x = box._injecte(txt); if (x) vu.set(x.fautif, x); } return [...vu.values()]; };
const mots = (t) => t.match(/[A-Za-zÀ-ÿœŒ'’ʼ]+/g) || [];
let n = 0, un = 0, faux = [], sans = 0;
for (const p of S) { const F = toutes(p.text); n += F.length; if (!F.length) sans++;
  for (const x of F) { const a = mots(p.text), b = mots(x.fautif); const dif = a.length === b.length ? a.map((w, i) => i).filter((i) => a[i] !== b[i]) : [-1, -1];
    if (dif.length !== 1 || dif[0] !== x.iF) { un++; continue; }
    const av = a[x.iF], ap = b[x.iF];
    if (/[sx]$/.test(av.toLowerCase()) && (ap === av.slice(0, -1) || /al$/.test(ap)) && !W.has(deacc(ap.toLowerCase()))) faux.push(av + ' → ' + ap); } }
console.log('[repere_probe] ' + S.length + ' phrases de la dictée, ' + n + ' fautes possibles, ' + sans + ' phrase(s) sans faute possible');
ok(un === 0, '① chaque faute change un mot et un seul (' + un + ' écart(s))');
ok(faux.length === 0, '② un pluriel retiré donne un mot qui existe (' + faux.length + ' faux singulier(s)' + (faux.length ? ' : ' + faux.slice(0, 6).join(', ') : '') + ')');
ok(n >= 300, '③ l\'exercice reste nourri : ' + n + ' fautes possibles (≥ 300)');
const a = toutes('Les chevaux galopent dans la prairie.').map((x) => x.fautif);
ok(a.indexOf('Les cheval galopent dans la prairie.') >= 0 && !a.some((t) => /chevau /.test(t)), '④ « Les chevaux galopent dans la prairie. » : « cheval », jamais « chevau »');
const b = toutes('Ces oiseaux volent vers les pays chauds.').map((x) => x.fautif);
ok(!b.some((t) => / pay /.test(t)) && b.indexOf('Ces oiseau volent vers les pays chauds.') >= 0, '④ « … les pays chauds » : « pays » n\'est pas touché, « oiseaux » → « oiseau »');
const c = toutes('Les enfants jouent dans le jardin.').map((x) => x.fautif);
ok(c.indexOf('Les enfant jouent dans le jardin.') >= 0, '④ « Les enfants jouent… » : « enfant » reste proposé');
if (KO.length) { console.error('[repere_probe] ÉCHEC : ' + KO.length); process.exit(1); }
console.log('[repere_probe] OK');
