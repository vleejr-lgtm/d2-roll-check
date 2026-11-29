"""Remove a game marker left half cleaned in assets/tower-map.webp (the light half ring with a yellow fragment east of
the Courtyard fast travel spot, map pixels centred near x 1343, y 815). Works on the published webp itself, since the
original screenshot isn't kept in the repo. The disc sits on plain floor (checked on a crop), so it is
repainted from its surroundings with matching grain.

Usage: python tools/towermap/residual.py [--check]   (--check only reports how many pixels would change)
"""
import sys, os
import cv2, numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
MAP = os.path.join(HERE, '..', '..', 'assets', 'tower-map.webp')
# the half ring with its dark centre and yellow fragment: one disc, centre and radius measured on the webp
DISCS = [(1338, 822, 72)]   # cx, cy, r in map pixels (2400 x 1350)

img = cv2.imread(MAP, cv2.IMREAD_COLOR)
assert img is not None and img.shape[:2] == (1350, 2400), 'unexpected map size'
mask = np.zeros(img.shape[:2], np.uint8)
for cx, cy, r in DISCS: cv2.circle(mask, (cx, cy), r, 255, -1)
n = int((mask > 0).sum())
print('pixels to repaint:', n)
if '--check' in sys.argv: sys.exit(0)
out = cv2.inpaint(img, mask, 9, cv2.INPAINT_TELEA)
# floor grain so the patch doesn't look airbrushed
rng = np.random.default_rng(7)
noise = rng.normal(0, 2.2, out.shape).astype(np.float32)
blend = (mask > 0)[..., None]
out = np.where(blend, np.clip(out.astype(np.float32) + noise, 0, 255), out).astype(np.uint8)
cv2.imwrite(MAP, out, [cv2.IMWRITE_WEBP_QUALITY, 90])
print('written', MAP)
