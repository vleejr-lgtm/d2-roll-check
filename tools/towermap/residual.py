"""Remove the olive fleck left on the curved structure east of the Courtyard stairs in assets/tower-map.webp (a
leftover of a game marker; the arc itself is real map architecture and the in-game Director draws it too, so it stays).
Works on the published webp itself, since the original screenshot isn't kept in the repo. Only the olive pixels inside
the box are repainted from their surroundings.

Usage: python tools/towermap/residual.py [--check]   (--check only reports how many pixels would change)
"""
import sys, os
import cv2, numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
MAP = os.path.join(HERE, '..', '..', 'assets', 'tower-map.webp')
BOX = (1290, 750, 1400, 880)   # x0, y0, x1, y1 in map pixels (2400 x 1350), around the arc

img = cv2.imread(MAP, cv2.IMREAD_COLOR)
assert img is not None and img.shape[:2] == (1350, 2400), 'unexpected map size'
x0, y0, x1, y1 = BOX
roi = img[y0:y1, x0:x1].astype(np.int16)
b, g, r = roi[..., 0], roi[..., 1], roi[..., 2]
yellow = ((g - b > 16)).astype(np.uint8) * 255   # the floor is gray green (green over blue about 5); the fleck is olive, about 28
mask = np.zeros(img.shape[:2], np.uint8)
mask[y0:y1, x0:x1] = cv2.dilate(yellow, np.ones((5, 5), np.uint8))
n = int((mask > 0).sum())
print('pixels to repaint:', n)
if '--check' in sys.argv or not n: sys.exit(0)
out = cv2.inpaint(img, mask, 5, cv2.INPAINT_TELEA)
cv2.imwrite(MAP, out, [cv2.IMWRITE_WEBP_QUALITY, 90])
print('written', MAP)
