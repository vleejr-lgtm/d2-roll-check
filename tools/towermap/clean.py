import cv2, numpy as np, os
src = cv2.imread('/mnt/user-data/uploads/4d1f8d63-image.png'); H, W = src.shape[:2]
rects = []
FLOOR = set()
def box(x0, y0, x1, y1): rects.append([x0, y0, x1, y1])
def shield(cx, cy, r=0): box(cx - 22 - r, cy - 26 - r, cx + 22 + r, cy + 28 + r); FLOOR.add(len(rects) - 1)
for ty in range(34, 266, 58): box(36, ty, 88, min(266, ty + 58))            # filter bar, as tiles so each finds its own same-row donor
box(84, 36, 126, 66)                                                           # chip
box(178, 294, 250, 312); box(562, 361, 664, 379); box(1024, 316, 1098, 333)   # area labels
box(542, 610, 686, 648); box(848, 628, 1200, 675)                             # TOWER box, footer
box(516, 266, 614, 364); FLOOR.add(len(rects) - 1); box(596, 290, 666, 366); FLOOR.add(len(rects) - 1)                              # fast travel ring, landing marker
box(158, 338, 210, 402); box(212, 350, 254, 394)                              # Bazaar icons on their pedestals
for c in [(565, 397), (680, 443), (531, 469), (577, 479), (962, 395), (1011, 366)]: shield(*c)
shield(689, 407, -2); shield(537, 531, 2); shield(656, 568, 3)
mask = np.zeros((H, W), np.uint8)
for x0, y0, x1, y1 in rects: mask[y0:y1, x0:x1] = 255
out = src.copy().astype(np.float32); done = mask.copy()
FLAT = 7.5
R = 4   # border ring used to judge how well a donor fits its new surroundings
def ring(img, x0, y0, x1, y1):
  # padded by reflection so holes on the image edge (footer) still have a full ring to compare
  p = cv2.copyMakeBorder(img, R, R, R, R, cv2.BORDER_REFLECT)
  a = p[y0:y1 + 2 * R, x0:x1 + 2 * R].astype(np.float32).copy()
  inner = np.zeros(a.shape[:2], bool); inner[R:R + (y1 - y0), R:R + (x1 - x0)] = True
  valid = np.zeros(a.shape[:2], bool); yy, xx = np.mgrid[y0 - R:y1 + R, x0 - R:x1 + R]; valid[(yy >= 0) & (yy < H) & (xx >= 0) & (xx < W)] = True
  return a, (~inner) & valid
report = []
for ri, (x0, y0, x1, y1) in sorted(enumerate(rects), key=lambda t: (t[1][2] - t[1][0]) * (t[1][3] - t[1][1])):
  x1, y1 = min(x1, W), min(y1, H); w, h = x1 - x0, y1 - y0
  tgt, tm = ring(out, x0, y0, x1, y1)
  best = None
  span = 260 if (w * h > 4000 or (x0 == 36 and x1 == 88)) else 70
  rv = tgt[tm]; m_ring = rv.mean(axis=0); s_ring = float(rv.std())
  e_ring = float(np.abs(cv2.Laplacian(tgt.mean(axis=2), cv2.CV_32F))[tm].mean())
  # tall strips (the filter bar) take donors from the same rows so horizontal lines carry straight through
  tile = (x0 == 36 and x1 == 88)
  dys = [0] if (h > 2.5 * w or tile) else range(-span, span + 1, 3)
  for dy in dys:
    for dx in range(-span, span + 1, 1 if (h > 2.5 * w or tile) else 3):
      if abs(dx) < w and abs(dy) < h: continue                 # never the hole itself
      if dy == 0 and abs(dx) < w + 2: continue
      sx0, sy0 = x0 + dx, y0 + dy
      if sx0 - R < 0 or sy0 - R < 0 or sx0 + w + R > W or sy0 + h + R > H: continue
      if done[sy0 - R:sy0 + h + R, sx0 - R:sx0 + w + R].any(): continue   # donor must be clean original map
      don = out[sy0 - R:sy0 + h + R, sx0 - R:sx0 + w + R]
      inner = don[R:R + h, R:R + w]
      # the donor's own detail (edges, brightness spread) must look like the surroundings, not just fit at the seam
      e_in = float(np.abs(cv2.Laplacian(inner.mean(axis=2), cv2.CV_32F)).mean())
      cost = (float(((don - tgt) ** 2)[tm].mean()) + 6 * (e_in - e_ring) ** 2 + 2 * (float(inner.std()) - s_ring) ** 2
              + 0.6 * float(((inner.mean(axis=(0, 1)) - m_ring) ** 2).sum()) + 0.002 * (dx * dx + dy * dy))
      if best is None or cost < best[0]: best = (cost, dx, dy)
  # flat floor around the hole: a smooth fill plus grain matched to the surroundings reads as untouched floor;
  # a donor block would bring lines that aren't there
  hp = cv2.GaussianBlur(tgt, (0, 0), 1.2) - cv2.GaussianBlur(tgt, (0, 0), 4)
  grain = min(3.2, float(np.median(np.abs(hp[tm] - np.median(hp[tm]))) * 1.4826))   # robust: edges don't inflate it
  if ri in FLOOR or e_ring < FLAT or best is None:
    sub_m = np.zeros((H, W), np.uint8); sub_m[y0:y1, x0:x1] = 255
    filled = cv2.inpaint(np.clip(out, 0, 255).astype(np.uint8), sub_m, 7, cv2.INPAINT_TELEA).astype(np.float32)
    nz = np.random.default_rng(x0 * 7 + y0).normal(0, grain, (h, w, 1)).astype(np.float32)
    nz = cv2.GaussianBlur(nz, (0, 0), .6)[..., None] if nz.ndim == 3 else nz
    lo, hi = np.percentile(rv, 4, axis=0), np.percentile(rv, 80, axis=0)   # no halo or rim colour carried in
    out[y0:y1, x0:x1] = np.clip(filled[y0:y1, x0:x1], lo, hi) + nz
    done[y0:y1, x0:x1] = 255
    report.append(((x0, y0, x1, y1), 'floor fill', round(e_ring, 1), round(grain, 2)))
    continue
  c, dx, dy = best
  patch = out[y0 + dy:y1 + dy, x0 + dx:x1 + dx].copy()
  # keep brightness continuous: shift by the difference between target and donor rings
  don, dm = ring(out, x0 + dx, y0 + dy, x1 + dx, y1 + dy)
  patch += (tgt[tm].mean(axis=0) - don[dm].mean(axis=0))
  # feather 3 px into whatever is left of the original edge
  fe = np.ones((h, w), np.float32)
  for i in range(3):
    v = (i + 1) / 4
    fe[i, :] = np.minimum(fe[i, :], v); fe[-1 - i, :] = np.minimum(fe[-1 - i, :], v); fe[:, i] = np.minimum(fe[:, i], v); fe[:, -1 - i] = np.minimum(fe[:, -1 - i], v)
  orig = out[y0:y1, x0:x1]
  blendw = np.where(mask[y0:y1, x0:x1][..., None] > 0, np.maximum(fe[..., None], .85), fe[..., None])
  out[y0:y1, x0:x1] = patch * blendw + orig * (1 - blendw)
  done[y0:y1, x0:x1] = 255
  report.append(((x0, y0, x1, y1), (dx, dy), round(c, 1)))
clean = np.clip(out, 0, 255).astype(np.uint8)
# ---- bridge architectural lines through the filled holes ----
# A bright line that enters a hole and continues on the far side, in line, is redrawn through it (the game hides
# lines under its icons; the map shouldn't have gaps there). Lines that stop at a hole are left alone.
gs = cv2.cvtColor(src, cv2.COLOR_BGR2GRAY)
th = cv2.morphologyEx(gs, cv2.MORPH_TOPHAT, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (7, 7)))
_, lm = cv2.threshold(th, 30, 255, cv2.THRESH_BINARY); lm[mask > 0] = 0
segs = cv2.HoughLinesP(lm, 1, np.pi / 180, 18, minLineLength=14, maxLineGap=2)
bridged = 0
def on_line(x, y): return 0 <= x < W and 0 <= y < H and lm[max(0, y - 1):y + 2, max(0, x - 1):x + 2].any()
for x0, y0, x1, y1 in rects:
  for (ax, ay, bx, by) in (segs.reshape(-1, 4) if segs is not None else []):
    L = np.hypot(bx - ax, by - ay); ux, uy = (bx - ax) / L, (by - ay) / L
    if abs(ux) > .2 and abs(uy) > .2: continue   # map lines are horizontal or vertical
    for sx, sy, dx, dy in ((bx, by, ux, uy), (ax, ay, -ux, -uy)):
      # walk from the segment end into the hole, then look for the line again on the far side
      px, py, inside, entered = float(sx), float(sy), 0, False
      for step in range(0, 400):
        px += dx; py += dy; ix, iy = int(round(px)), int(round(py))
        if not (0 <= ix < W and 0 <= iy < H): break
        if mask[iy, ix]: entered = True; inside += 1; continue
        if entered: break
        if step > 6: break
      if not entered or inside < 3: continue
      far = [on_line(int(round(px + dx * k)), int(round(py + dy * k))) for k in range(0, 8)]
      if sum(far) < 5: continue
      col = np.median(np.array([src[int(round(sy - dy * k)), int(round(sx - dx * k))] for k in range(1, 6)
                                if 0 <= int(round(sy - dy * k)) < H and 0 <= int(round(sx - dx * k)) < W]), axis=0)
      cv2.line(clean, (int(round(sx)), int(round(sy))), (int(round(px)), int(round(py))), tuple(int(c) for c in col), 1, cv2.LINE_AA)
      bridged += 1
print('bridged lines', bridged)
cv2.imwrite('clean_1x.png', clean)
up = cv2.resize(clean, (W * 2, H * 2), interpolation=cv2.INTER_LANCZOS4)
sharp = cv2.addWeighted(up, 1.3, cv2.GaussianBlur(up, (0, 0), 1.6), -0.3, 0)
# matched film grain over the whole frame (same everywhere, so patched areas don't read as smoother)
g = np.random.default_rng(11).normal(0, 2.2, sharp.shape[:2]).astype(np.float32)[..., None]
sharp = np.clip(sharp.astype(np.float32) + g, 0, 255).astype(np.uint8)
cv2.imwrite('tower-map.webp', sharp, [cv2.IMWRITE_WEBP_QUALITY, 80])
cv2.imwrite('mask.png', mask)
for r in report: print(r)
print('webp bytes', os.path.getsize('tower-map.webp'))
