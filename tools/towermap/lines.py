import cv2, numpy as np, os
src = cv2.imread('/mnt/user-data/uploads/4d1f8d63-image.png'); g = cv2.cvtColor(src, cv2.COLOR_BGR2GRAY)
H, W = g.shape; S = 2
big = cv2.resize(g, (W * S, H * S), interpolation=cv2.INTER_CUBIC)
m = cv2.resize(cv2.imread('mask.png', 0), (W * S, H * S), interpolation=cv2.INTER_NEAREST)
th = cv2.morphologyEx(big, cv2.MORPH_TOPHAT, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (9, 9)))
th[m > 0] = 0
def layer(t, minlen, eps):
  _, b = cv2.threshold(th, t, 255, cv2.THRESH_BINARY)
  b = cv2.ximgproc.thinning(b) if hasattr(cv2, 'ximgproc') else b
  cs, _ = cv2.findContours(b, cv2.RETR_LIST, cv2.CHAIN_APPROX_NONE)
  out = []
  for c in cs:
    x, y, w, h = cv2.boundingRect(c)
    if max(w, h) < minlen: continue          # sparkles and texture specks
    a = cv2.approxPolyDP(c, eps, False).reshape(-1, 2)
    if len(a) < 2: continue
    out.append('M' + ' '.join(f'{p[0]} {p[1]}' for p in a))
  return out
strong = layer(40, 24, 1.0); faint = layer(17, 40, 1.2)
svg = ('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 %d %d" preserveAspectRatio="none">' % (W * S, H * S) +
  '<path d="%s" fill="none" stroke="#a9d8c6" stroke-opacity=".28" stroke-width="1.2" stroke-linejoin="round"/>' % ''.join(faint) +
  '<path d="%s" fill="none" stroke="#e2fff3" stroke-opacity=".55" stroke-width="1.6" stroke-linejoin="round"/>' % ''.join(strong) + '</svg>')
open('tower-lines.svg', 'w').write(svg)
print('paths', len(strong), len(faint), 'bytes', os.path.getsize('tower-lines.svg'))
