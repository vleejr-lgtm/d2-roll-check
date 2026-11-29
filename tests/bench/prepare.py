# Benchmark data prep (not part of CI). Downloads the real lists, derives perk names, perk columns and weapon names
# from the lists' own comment lines (no Bungie manifest needed), and writes tests/bench/data/*.
#   python tests/bench/prepare.py   then   node tests/bench/bench.js
import re, json, itertools, collections, os, urllib.request
HERE = os.path.dirname(os.path.abspath(__file__)); DATA = os.path.join(HERE, 'data'); os.makedirs(DATA, exist_ok=True)
LISTS = {'voltron': 'https://raw.githubusercontent.com/48klocs/dim-wish-list-sources/master/voltron.txt',
         'aegis': 'https://raw.githubusercontent.com/flossyboy/aegis-dim-wishlist/main/aegis_endgame_pve_dim_wishlist.txt',
         'gigpve': 'https://raw.githubusercontent.com/NewbieTeebee/DIM-Wishlists/main/monument-of-triumph/monument-pve.txt',
         'gigpvp': 'https://raw.githubusercontent.com/NewbieTeebee/DIM-Wishlists/main/monument-of-triumph/monument-pvp.txt'}
text = {}
for k, u in LISTS.items():
    p = os.path.join(DATA, k + '.txt')
    if not os.path.exists(p): urllib.request.urlretrieve(u, p)
    text[k] = open(p, encoding='utf8').read()
votes = collections.defaultdict(collections.Counter); posv = collections.defaultdict(collections.Counter)
weapon = {}; wtype = {}
AEGIS_TYPE = {'HCs': 'Hand Cannon', 'Autos': 'Auto Rifle', 'Pulses': 'Pulse Rifle', 'Scouts': 'Scout Rifle', 'Sidearms': 'Sidearm', 'SMGs': 'Submachine Gun',
  'Bows': 'Combat Bow', 'Shotguns': 'Shotgun', 'Snipers': 'Sniper Rifle', 'Fusions': 'Fusion Rifle', 'Glaives': 'Glaive', 'Traces': 'Trace Rifle',
  'Rockets': 'Rocket Launcher', 'Swords': 'Sword', 'LMGs': 'Machine Gun', 'Machine Guns': 'Machine Gun', 'LFRs': 'Linear Fusion Rifle', 'Linears': 'Linear Fusion Rifle',
  'Special GLs': 'Grenade Launcher', 'Heavy GLs': 'Grenade Launcher', 'GLs': 'Grenade Launcher', 'BGLs': 'Grenade Launcher', 'Breech GLs': 'Grenade Launcher'}
for k, t in text.items():
    groups = None; wname = None; block = []
    def flush():
        global block
        if groups and block:
            combos = list(itertools.product(*groups))
            if len(combos) == len(block):
                for combo, (item, perks) in zip(combos, block):
                    if len(perks) == len(combo):
                        for col, (h, n) in enumerate(zip(perks, combo)): votes[h][n.strip()] += 1
        block = []
    for ln in t.split('\n'):
        s = ln.strip()
        if s.startswith('// ('): flush(); groups = [[x.strip() for x in g.split(',') if x.strip()] for g in re.findall(r'\(([^)]*)\)', s)]; continue
        if s.startswith('//') and not s.startswith('//notes'):
            c = s[2:].strip(); mt = re.match(r'^(.+?)\s*\|\s*([^|]+?)\s*\|\s*Aegis', c)
            if mt: wname = mt.group(1).strip(); flush(); groups = None; cur_t = AEGIS_TYPE.get(mt.group(2).strip()); continue
            m = re.match(r'^([^(:/][^:]{1,40}?)(?: - .*)?$', c)
            if m and not re.match(r'^(https?|taken from|Source|Rule|DIM|No |File)', c): flush(); wname = m.group(1).strip(); groups = None; cur_t = None
            continue
        if s.startswith('dimwishlist:'):
            mm = re.match(r'dimwishlist:item=(-?\d+)(?:&perks=([\d,]*))?', s)
            if not mm: continue
            item = int(mm.group(1)); perks = [int(x) for x in (mm.group(2) or '').split(',') if x]
            if wname and item > 0:
                weapon.setdefault(item, wname)
                if k == 'aegis' and cur_t: wtype.setdefault(item, cur_t)
            if k == 'voltron' and len(perks) in (4, 5):
                for i, h in enumerate(perks): posv[h][i] += 1
            if groups: block.append((item, perks))
            continue
        if not s: flush(); groups = None
    flush()
COL = ['Barrel', 'Magazine', 'Trait', 'Trait', 'Origin Trait']
perks = {}
for h in set(votes) | set(posv):
    n = votes[h].most_common(1)[0][0] if votes[h] else ''
    pos = posv[h].most_common(1)[0][0] if posv[h] else None
    perks[h] = [n, COL[pos] if pos is not None else ('Trait' if n else '')]
json.dump({'perks': perks, 'weapons': weapon, 'types': wtype}, open(os.path.join(DATA, 'names.json'), 'w'))
print(len(perks), 'perks (', sum(1 for v in perks.values() if v[0]), 'named ),', len(weapon), 'weapons,', len(wtype), 'with a type')
