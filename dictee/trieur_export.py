# -*- coding: utf-8 -*-
u"""Liste n° 682 : ajoute les réseaux du trieur au fichier du juge (tables du juge inchangées octet pour octet, cfg.TRI = nombre de réseaux).
    python dictee/trieur_export.py <juge-mini.bin d'origine> <sortie.bin> <a.pt> [<b.pt> …]"""
import json, struct, sys
import numpy as np, torch
b = open(sys.argv[1], 'rb').read(); assert b[:4] == b'OJM1'; hl = struct.unpack('<I', b[4:8])[0]; H = json.loads(b[8:8 + hl].decode('utf-8')); corps = b[8 + hl:]
H['t'] = [t for t in H['t'] if not t[0].startswith('tri.')]; n0 = sum(int(np.prod(t[1])) for t in H['t']); corps = corps[:n0]
data = []
for k, f in enumerate(sys.argv[3:]):
    e = torch.load(f, map_location='cpu'); assert e['H'] == 128, e['H']
    for nom, v in e['etat'].items():
        a = v.numpy().astype(np.float32); s = float(np.abs(a).max()) / 127 or 1.0; i = np.clip(np.round(a / s), -127, 127).astype(np.int8)
        H['t'].append(['tri.%d.%s' % (k, nom[2:]), list(a.shape), s]); data.append(i.tobytes())
H['cfg']['TRI'] = len(sys.argv) - 3
h = json.dumps(H, separators=(',', ':')).encode('utf-8')
open(sys.argv[2], 'wb').write(b'OJM1' + struct.pack('<I', len(h)) + h + corps + b''.join(data))
print('octets', len(b), '→', 8 + len(h) + len(corps) + sum(map(len, data)), '· tables du trieur', len(data))
