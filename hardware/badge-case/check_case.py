"""Mechanical checks for the badge case. Run after every change to badge_case.py (about a minute):

    /Applications/FreeCAD.app/Contents/Resources/bin/freecadcmd check_case.py

It tests the source, then the exported STLs, then slices them if PrusaSlicer is installed. Every line says ok or FAIL.
These are geometry checks. They can't tell you how a print turned out, how strong it is, or how hot it gets.
"""
import glob
import itertools
import math
import os
import re
import runpy
import subprocess
import sys
import tempfile

import Mesh
import Part
from FreeCAD import Vector as V

HERE = os.path.dirname(os.path.abspath(__file__))
FREECAD = "/Applications/FreeCAD.app/Contents/Resources/bin/freecadcmd"
SLICER = "/Applications/PrusaSlicer.app/Contents/MacOS/PrusaSlicer"
os.environ["VERA_CASE_NO_EXPORT"] = "1"
sys.dont_write_bytecode = True
M = runpy.run_path(os.path.join(HERE, "badge_case.py"), run_name="case")
G = M["build"].__globals__               # the live sizes, so a test can rebuild a part a little fatter
box, cyl = M["box"], M["cyl"]
fails = []


def check(ok, text):
    print(("  ok    " if ok else "  FAIL  ") + text, flush=True)
    if not ok:
        fails.append(text)


def moved(s, x=0, y=0, z=0):
    s = s.copy()
    s.translate(V(x, y, z))
    return s


def turned(s, at, axis, deg):
    s = s.copy()
    s.rotate(at, axis, deg)
    return s


def overlap(a, b):
    return a.common(b).Volume


def gap(a, b):
    return a.distToShape(b)[0]


def join(*a):
    return a[0].fuse(list(a[1:]))


def rebuilt(part, **sizes):
    """One part with some sizes changed, e.g. to mimic a printer that lays down too much plastic."""
    old = {k: G[k] for k in sizes}
    G.update(sizes)
    try:
        return M[part]()
    finally:
        G.update(old)


# ---------------------------------------------------------------- unsupported layers (runs once per part, in parallel)
def layers(name):
    shape = M["for_printing"](name, M["PARTS"][name][0]())
    face = lambda z: Part.makeFace(shape.slice(V(0, 0, 1), z), "Part::FaceMakerBullseye")
    below, worst = face(0.1), []
    for k in range(1, int(shape.BoundBox.ZLength / 0.2 + 0.49)):
        here = face(0.1 + 0.2 * k)
        for f in here.cut(below.translated(V(0, 0, 0.2))).Faces:
            width = 2 * f.Area / f.Length
            if f.Area > 0.3 and width > 0.42:
                b = f.BoundBox
                worst.append((round(width, 1), round(min(b.XLength, b.YLength), 1), round(max(b.XLength, b.YLength), 1), round(0.2 * k, 1)))
        for f in here.Faces:                       # an island: nothing underneath it at all
            if f.common(below.translated(V(0, 0, 0.2))).Area < 0.25 * f.Area:
                worst.append((99, 99, 99, round(0.2 * k, 1)))
        below = here
    print("LAYERS", name, worst, flush=True)


if os.environ.get("VERA_LAYERS"):
    layers(os.environ["VERA_LAYERS"])
    os._exit(0)

jobs = {n: subprocess.Popen([FREECAD, os.path.abspath(__file__)], env=dict(os.environ, VERA_LAYERS=n), stdout=subprocess.PIPE, text=True)
        for n in M["PARTS"]}

S = {n[2:]: s for n, s in M["build"]().items()}
tray, shell, plate, cap, bar = (S[k] for k in ("back-tray", "front-shell", "face-plate", "button-cap", "button-bar"))
BY, PF, PB = M["BTN_Y"], M["PLATE_F"], M["PLATE_B"]

print("\n1. Parts")
for n, s in S.items():
    check(s.isValid() and len(s.Solids) == 1, "%s is one valid solid" % n)
for (a, p), (b, q) in itertools.combinations(S.items(), 2):
    check(overlap(p, q) < 0.01, "%s and %s don't overlap" % (a, b))

print("\n2. Face plate seat")
check(gap(plate, shell) < 0.16 and overlap(moved(plate, z=-0.25), shell) > 5, "the seat stops it: it can't sink more than 0.25 below where it's drawn")
check(all(overlap(moved(plate, z=z), shell) < 0.01 for z in (0.2, 1, 3, 6)), "it drops in from the front with nothing in the way")
check(abs(M["ZF"] - plate.BoundBox.ZMax - 0.3) < 0.01, "its face sits %.2f below the rim" % (M["ZF"] - plate.BoundBox.ZMax))
# a real 45 degree seat is a staircase of 0.2 layers, and the two staircases don't line up (the plate prints from its own face, the shell from its rim)
def inset(part, z, start):               # how far the edge at height z sits in from the case outline, as sliced
    z = start - 0.2 * math.floor((start - z) / 0.2 + 1e-9) - 0.1
    cut = part.common(box(-46, 0, 9.99, 10.01, z - 0.001, z + 0.001))
    return M["W"] / 2 + (cut.BoundBox.XMin if part is plate else cut.BoundBox.XMax)


steps = [PB + 0.05 + 0.1 * k for k in range(22)]
seat, edge = {z: inset(shell, z, M["ZF"]) for z in steps}, {z: inset(plate, z, PF) for z in steps}
def lands(fat):
    for up in range(-3, 12):
        pairs = [(edge[a], seat[b]) for i, a in enumerate(steps) for j, b in enumerate(steps) if j - i == up]
        if all(e - fat >= s + fat - 1e-3 for e, s in pairs):
            return up / 10


for fat, most in ((0, 0.1), (0.1, 0.1), (0.14, 0.1), (0.2, 0.3)):
    up = lands(fat)
    check(up is not None and abs(up) <= most, "printed in 0.2 layers and %.2f fat per surface, it lands %s from where it's drawn" % (fat, up))

print("\n3. Button")
fatcap, tight = rebuilt("button_cap", BTN_R=M["BTN_R"] + 0.1), rebuilt("face_plate", BTN_R=M["BTN_R"] - 0.1)
fatter, tighter = rebuilt("button_cap", BTN_R=M["BTN_R"] + 0.2), rebuilt("face_plate", BTN_R=M["BTN_R"] - 0.2)
thincap, loose = rebuilt("button_cap", BTN_R=M["BTN_R"] - 0.1), rebuilt("face_plate", BTN_R=M["BTN_R"] + 0.1)
AROUND = [(math.cos(a), math.sin(a)) for a in (k * math.pi / 4 for k in range(8))]
play = M["CAP_PLAY"]
check(abs(gap(cap, plate) - play) < 0.01, "at rest it is %.2f from everything on the plate" % gap(cap, plate))
for name, c, p, side in (("as drawn", cap, plate, 0.49), ("cap and hole both printed 0.1 tight", fatcap, tight, 0.29), ("both printed 0.2 tight", fatter, tighter, 0.09)):
    hit = max(overlap(moved(c, side * x, side * y, -d), p) for x, y in AROUND for d in (-play + 0.01, 0, 0.3, 0.8, 1.5))
    check(hit < 0.01, "%s: pushed %.2f sideways any way, it goes in 1.5 and comes back without touching" % (name, side))
stop = max(-play - 0.05, -9)
for name, c, p, side in (("as drawn", cap, plate, 0.5), ("cap and hole both printed 0.1 loose", thincap, loose, 0.7)):
    hold = min(overlap(moved(c, side * x, side * y, play + 0.05), p) for x, y in AROUND)
    check(hold > 1.5, "%s: it can't fall out of the front, even %.1f off centre" % (name, side))
face = PF - (cap.BoundBox.ZMax + play)
check(face >= 0.39, "pushed right out, its face is still %.2f below the plate and %.2f below the rim" % (face, face + M["ZF"] - PF))
# pressing one edge: the far edge of the flange lifts to the plate and the cap tips about it until the switch has moved 0.5
R1, CLICK = M["BTN_R"] + 1.6, 0.5
# the offset stays fixed through the stroke: friction can hold the cap off centre, so the worst position has to clear
for name, c, p, side, extra in (("as drawn", cap, plate, 0.49, 0), ("printed 0.1 tight", fatcap, tight, 0.29, 0.1), ("printed 0.2 tight", fatter, tighter, 0.09, 0.2)):
    rim, hit = R1 + extra, 0
    for stroke in (0, CLICK / 2, CLICK):
        tip = math.degrees(math.asin((play + stroke) / rim))
        for x, y in AROUND:
            t = turned(moved(c, z=play), V(-rim * x, BY - rim * y, PB), V(-y, x, 0), tip)
            hit = max([hit] + [overlap(moved(t, k * side * x, k * side * y), p) for k in (-1, 0, 1)])
    check(hit < 0.001, "%s: pressed at any edge, centred or %.2f off, it tips %.1f degrees, moves the switch 0.5 and clears the hole (worst overlap %.4f)" % (name, side, tip, hit))

print("\n4. Button bar, switch 4.3 to 8 mm tall")
back = cap.BoundBox.ZMin
for h in (4.3, 5.0, 6.0, 7.0, 8.0):
    b = moved(bar, z=M["SWITCH_H"] - h)
    behind = b.BoundBox.ZMin - plate.BoundBox.ZMin if plate.BoundBox.ZMin < b.BoundBox.ZMin else -9
    posts = max(plate.common(box(min(x, 1.24 * x), max(x, 1.24 * x), min(y, y + d), max(y, y + d), -5, 12)).BoundBox.ZMin for x in (-12.95, 12.95) for y, d in ((BY, 9), (BY, -9)))   # the shortest of the four
    body = 3.5 if h < 5 else 3.6
    check(overlap(b, plate) < 0.01 and overlap(b, moved(cap, z=-1.0)) < 0.01 and b.BoundBox.ZMin - posts > 2 and h - body > CLICK,
          "%.1f mm: bar clear, %.1f of post left behind it to glue, %.1f between switch body and cap" % (h, b.BoundBox.ZMin - posts, h - body))
for w in (5.5, 6.2):
    check(overlap(box(-w / 2, w / 2, BY - w / 2, BY + w / 2, back - 5, back - 1.5), bar) < 0.01, "a %.1f mm wide switch body fits between the ridges" % w)

print("\n5. Opening and closing (front swings about the top edge, then lifts straight off)")
tight_tray, tight_shell = rebuilt("back_tray", LIP_GAP=M["LIP_GAP"] - 0.2), rebuilt("front_shell", GAP=M["GAP"] - 0.2)
# lip and shell wall each 0.2 tight: take the whole 0.4 off the lip's gap
lip_hit = overlap(shell, rebuilt("back_tray", LIP_GAP=M["LIP_GAP"] - 0.4))
check(lip_hit < 0.01, "shut, the lip still fits with 0.4 of combined mismatch (overlap %.3f)" % lip_hit)
AXIS = V(0, M["TOP"], 0)
swing = lambda s, mm: turned(s, AXIS, V(1, 0, 0), -math.degrees(math.asin(mm / (M["TOP"] - M["BOT"]))))
for name, f, t in (("as drawn", shell, tray), ("0.2 tight", tight_shell, tight_tray)):
    path = [(mm, overlap(swing(f, mm), t)) for mm in (1, 3, 6, 10, 15, 20, 25, 30, 35, 40)]
    check(max(v for _, v in path) < 0.05, "%s: it swings from 0 to 40 mm without touching" % name)
    free = [mm for mm in (15, 20, 25, 30, 35, 40) if max(overlap(moved(swing(f, mm), z=z), t) for z in (0.5, 1, 1.5, 2, 3, 4, 6)) < 0.05]
    check(35 in free and 40 in free, "%s: it lifts straight off when open %s mm or more (the guide says 40)" % (name, free[0] if free else "?"))
for side, half in (("left", box(-30, 0, 40, 51, -19, 3)), ("right", box(0, 30, 40, 51, -19, 3))):
    grip = overlap(moved(shell, z=1).common(half), tray)
    check(grip > 0.8, "shut, the %s hook catches if the top is pulled off (%.1f mm3 at 1 mm)" % (side, grip))
check(overlap(moved(swing(shell, 8), z=2), tray) > 1, "open 8 mm, they still hold")

# ---------------------------------------------------------------- real parts. Where each size comes from:
#   maker = manufacturer drawing or CAD, photo = measured in photos of the real build (+-0.5 to 1), listing = shop page, guess = never seen
print("\n6. Real parts in place")
X, Y, PWR, W = M["PI_X"], M["PI_Y"], M["PWR_X"], M["WIN_Y"]
PZ = M["ZB"] + 5.4                       # underside of the Pi
T, USB, PORT = PZ + 1.4, X + 41.4, -10.8
along = lambda r, l, x, y, z: Part.makeCylinder(r, l, V(x, y, z), V(0, 1, 0))
L = 10.6                                 # front face of the camera board
SX, SY = 28.5, 22.0                      # mic socket: centre line and mouth
C = {
    "Pi board": box(X, X + 65, Y, Y + 30, PZ, T).cut([cyl(X + a, Y + b, 1.37, PZ - 1, T + 1) for a in (3.5, 61.5) for b in (3.5, 26.5)]),  # maker
    "header solder": box(X + 7, X + 58, Y + 24, Y + 29, PZ - 2.4, PZ),                                     # maker
    "Pi ports": join(box(X + 6.8, X + 18, Y - .6, Y + 7, T, T + 3.3), *[box(u - 4, u + 4, Y - 1.3, Y + 5, T, T + 2.8) for u in (USB, PWR)]),  # maker
    "SD card": box(X - 3.3, X + 12, Y + 11.5, Y + 22.5, T + .3, T + 1.3),                                  # maker, photo
    "ribbon latch": box(X + 60, X + 66.5, Y + 5.5, Y + 24.5, T, T + 1.6),                                  # photo
    "jumpers": join(box(X + 7, X + 58, Y + 24, Y + 29.1, T, T + 2.5), box(X + 7, X + 28, Y + 24, Y + 29.1, T + 2.5, T + 16.8)),  # photo
    "mic plug": join(box(USB - 4.9, USB + 4.9, Y - 17.3, Y - 1.4, PORT - 3.7, PORT + 3.7), along(3.4, 11, USB, Y - 27.5, PORT)),  # listing, photo
    "power plug": join(box(PWR - 5.8, PWR + 5.8, Y - 22, Y - 1.4, PORT - 4.4, PORT + 4.4), along(4.3, 10, PWR, Y - 31.5, PORT), along(1.75, 40, PWR, Y - 71, PORT)),  # photo
    # Arducam B0309, from the maker's B0309.STEP: 25 x 23.86 board, lens 9.75 from the ribbon edge, tip 7.4 above the board
    "camera": join(box(-12.5, 12.5, 14.25, 38.11, L - 1, L), box(-5.4, 5.4, 18.6, 29.4, L, L + 4.5), cyl(0, 24, 4.09, L + 4.5, L + 5.2), cyl(0, 24, 3.57, L + 5.2, L + 7.4),
                   box(-8.8, 8.8, 13.54, 18.74, L - 3, L - 1), box(-5.4, 2.9, 32.8, 35.8, L, L + 1)),      # maker
    "screen": join(box(-13.75, 13.75, W - 11.8, W + 16, 13.9, 15.1), box(-13.35, 13.35, W - 7.3, W + 11.96, 15.1, 16.49), box(-5.1, 5.1, W - 11.4, W - 9.2, 15.1, 17.2)),  # listing
    "screen jumpers": box(-5.2, 5.2, W - 11.6, W - 9, -3, 13.9),                                           # photo
    "switch": join(box(-3, 3, BY - 3, BY + 3, back - 5, back - 1.5), cyl(0, BY, 1.75, back - 1.5, back)),  # maker (Omron B3F); the real one is unmeasured
    "mic socket": join(box(SX - 7.25, SX + 7.25, SY - 23.4, SY, 6.8, 13.8), along(3.4, 13.3, SX, SY - 36.9, 10.3)),  # listing, photo
    "mic": join(Part.makeCylinder(11.2, 7, V(SX, SY + 4, 6.8)).common(box(SX - 9.5, SX + 9.5, SY + 4, SY + 16, 6, 14)), box(SX - 6, SX + 6, SY, SY + 4, 8, 12.5)),  # photo
    "motor": box(-39, -16, -17, 8, -16.6, -10),                                                            # listing, thickness is a guess
    "motor jumpers": box(-32, -23, 4, 7.8, -10, 6.4),                                                      # photo
    "neck cord": Part.makeCylinder(1.5, 44, V(-22, 45.6, -9.5), V(1, 0, 0)),
}
for n, c in C.items():
    hit = {k: round(overlap(c, p), 2) for k, p in S.items() if overlap(c, p) > 0.02}
    near = min((round(gap(c, p), 2), k) for k, p in S.items())
    check(not hit, "%s fits (nearest: %s, %.2f)%s" % (n, near[1], near[0], " hits %s" % hit if hit else ""))
bad = [(a, b) for (a, p), (b, q) in itertools.combinations(C.items(), 2) if overlap(p, q) > 0.05]
check(not bad, "no two real parts are in the same place %s" % (bad or ""))
view = cyl(0, 24, 1.0, L + 5.4, 40, 1.0 + (40 - L - 5.4) * math.tan(math.radians(60)))    # 120 degrees corner to corner, pupil 2 mm behind the lens tip
check(max(overlap(moved(view, x, y), join(plate, shell)) for x, y in ((0, 0), (0.7, 0), (0, 0.7), (-0.5, -0.5))) < 0.01, "the camera's 120 degree view is clear, even 0.7 off centre")
check(L + 7.4 < PF - 0.5, "the lens tip is %.1f behind the plate's face" % (PF - L - 7.4))
for n in ("mic plug", "power plug"):
    hit = max(overlap(moved(C[n], y=-d), join(tray, C["power plug" if n[0] == "m" else "mic plug"])) for d in (2, 4, 6, 7.5))
    check(hit < 0.05, "the %s slides in with the other one already there" % n)
check(max(overlap(moved(C["SD card"], x=-d), tray) for d in range(0, 18, 2)) < 0.01, "the SD card slides out through its slot")
ribbon = box(X + 65, X + 65 + 2.6 + 4, Y + 9, Y + 21.5, T, T + 8)
check(overlap(ribbon, join(tray, shell)) < 0.01, "the camera ribbon has room to turn beside the Pi (2.1 stiff + 4 mm bend, %.1f to the wall)" % (M["W"] / 2 - M["WALL"] - X - 65))
closing = [C[k] for k in ("camera", "screen", "screen jumpers", "switch", "mic socket", "mic")]
inside = join(tray, *[C[k] for k in ("Pi board", "Pi ports", "jumpers", "mic plug", "power plug", "motor", "motor jumpers", "neck cord")])
check(max(overlap(swing(c, mm), inside) for c in closing + [plate, bar, shell] for mm in (0, 5, 10, 20, 30, 40)) < 0.05, "everything on the front clears everything in the tray while it swings")
# the 150 mm camera ribbon is about 19 mm too long to go straight over, so the guide folds the spare into a zigzag at the middle. 16 wide, drawn 0.4 thick.
# In the build photo the ribbon lies flat with the Pi's chips up and the camera's lens down. Here both face the front, so it has to turn over an odd number of
# times: at the Pi, twice in the zigzag, at the 45 degree fold, and in the last loop. With one double-back instead of two the camera would face backwards.
def half_turn(r, x, z, side):            # the ribbon turning over at x, z, across y 20 to 36
    ring = Part.makeCylinder(r + 0.2, 16, V(x, Y + 7, z), V(0, 1, 0)).cut(Part.makeCylinder(r - 0.2, 16, V(x, Y + 7, z), V(0, 1, 0)))
    return ring.common(box(min(x, x + side * 9), max(x, x + side * 9), Y, Y + 30, z - 9, z + 9))


for back_to, zig in ((-1, 8), (-1, 10), (-3, 12), (1, 10)):    # where the first run ends, and how far it doubles back
    x1, z0 = X + 67.1, T + 0.8
    z1, r = z0 + 8, 2.0
    z2, z3, z4 = z1 + 2 * r, z1 + 4 * r, 8.6
    r4, out = (z4 - z3) / 2, back_to + zig
    turns = [half_turn(4, x1, z0 + 4, 1), half_turn(r, back_to, z1 + r, -1), half_turn(r, out, z2 + r, 1)]
    used = 3.5 + 2.1 + math.pi * 4 + (x1 - back_to) + math.pi * r + zig + math.pi * r + out + math.pi * r4
    low = (28 + 13.5 - (150 - used)) / 2                  # where the last loop starts to turn up
    loop = Part.makeCylinder(r4 + 0.2, 16, V(-8, low, z3 + r4), V(1, 0, 0)).cut(Part.makeCylinder(r4 - 0.2, 16, V(-8, low, z3 + r4), V(1, 0, 0))).common(box(-9, 9, low - 9, low, -15, 15))
    route = join(*turns, box(back_to, x1, Y + 7, Y + 23, z1 - 0.2, z1 + 0.2), box(back_to, out, Y + 7, Y + 23, z2 - 0.2, z2 + 0.2),
                 box(-8, out, Y + 7, Y + 23, z3 - 0.2, z3 + 0.2), box(-8, 8, low, Y + 23, z3 - 0.2, z3 + 0.2), loop, box(-8, 8, low, 13.5, z4 - 0.2, z4 + 0.2))
    near = min((round(gap(route, p), 1), n) for n, p in list(S.items()) + [(k, C[k]) for k in ("jumpers", "screen", "screen jumpers", "mic", "mic socket", "Pi ports", "motor jumpers")])
    check(near[0] > 0.4 and (len(turns) + 2) % 2, "the whole 150 mm ribbon fits with a %d mm zigzag from x %d, turning over %d times; lowest at y %.1f (nearest: %s, %.1f)" % (zig, back_to, len(turns) + 2, low - r4, near[1], near[0]))
# the mic adapter's 93 mm of cable (photo), a possible route with the same endpoints and a 9.95 mm minimum centreline radius
CABLE = [
    (8.1, -14.5, -10.8), (6.77, -21.15, -10.79), (3.18, -26.97, -10.68),
    (-1.75, -31.78, -10.22), (-5.74, -37.28, -8.47), (-6.08, -42.98, -5.04),
    (-2.58, -46.98, -1.12), (3.59, -47.67, 1.88), (9.77, -44.94, 3.25),
    (15.4, -41.21, 4.62), (20.09, -36.49, 6.1), (23.99, -31.09, 7.8),
    (26.91, -25.0, 9.3), (28.34, -18.29, 10.18), (28.5, -14.9, 10.3),
]
wire = Part.BSplineCurve()
wire.interpolate([V(*p) for p in CABLE])
u0, u1 = wire.FirstParameter, wire.LastParameter
bend = 1 / max(max(wire.curvature(u) for u in wire.getKnots() + [u0 + (u1 - u0) * k / 500 for k in range(501)]), 1e-9)
check(bend >= 9.05, "the mic cable's tightest centreline bend is %.2f radius (at least 9.05)" % bend)
length = wire.toShape().Length
check(abs(length - 93) <= 0.5, "the mic cable's path is %.2f long (93 +/- 0.5)" % length)
# The two connector ends intentionally touch the cable.
obstacles = list(S.items()) + [(n, c) for n, c in C.items() if n not in ("mic plug", "mic socket")]
room = min((round(gap(wire.toShape(), s) - 2.05, 1), n) for n, s in obstacles)
check(room[0] > 0.3, "the mic cable's loop clears everything (nearest: %s, %.1f)" % (room[1], room[0]))

board = box(-12.5, 12.5, 14.25, 38.11, L - 1, L)
rest = moved(board, z=0.2).common(plate)
check(min(overlap(rest, box(-20, 0, 0, 50, 0, 20)), overlap(rest, box(0, 20, 0, 50, 0, 20))) > 2, "the camera board rests on a ledge on both sides")
check(min(overlap(moved(board, x=x), plate) for x in (-1.2, 1.2)) > 1, "the rails stop it sliding sideways")
check(max(overlap(Part.makeCylinder(2, 5, V(x, 46, -9.5), V(0, 1, 0)), tray) for x in (-22, 22)) < 0.01, "a cord up to 4 mm thick goes through both holes")
check(overlap(box(-12.4, 12.4, W - 7.2, W + 7.2, PB, PF), plate) < 0.01, "the screen window is open")
check(overlap(box(PWR - 5, PWR + 5, -36.5, -33.5, M["ZB"] + M["WALL"] + 0.05, M["ZB"] + M["WALL"] + 1.5), tray) < 0.01, "a 2.5 mm zip tie goes through its bridge")
holes = [(SX - 2, 34), (SX + 2, 34), (SX, 30.5), (SX - 4, 30.5), (SX + 4, 30.5)]
check(max(overlap(cyl(x, y, 0.9, PB - 3, PF), plate) for x, y in holes) < 0.01, "the five mic holes are open, in line with the mic")

print("\n7. Screws and walls")
check(1.25 <= M["SCREW_PILOT_R"] <= 1.45, "the screw holes are %.1f wide: an M3 thread bites" % (2 * M["SCREW_PILOT_R"]))
for x, y in M["SCREWS"]:
    seat = M["ZB"] + 3.2
    for l in (10, 12):
        bite, spare = l - (shell.BoundBox.ZMin - seat), 2.0 - (seat + l)
        check(bite > 5 and spare > 1, "M3 x %d at x %.0f grips %.1f of plastic and stops %.1f before the end of its hole" % (l, x, bite, spare))
    check(overlap(cyl(x, y, 1.55, M["ZB"] + 3.45, M["ZB"] + 6.3), tray) < 0.01, "an M3 screw passes through the back freely")
    check(abs(overlap(cyl(x, y, 1, 2.1, 6), shell) - math.pi * 3.9) < 0.05, "its hole stops at 2.0, well short of the front")
    head = cyl(x, y, 3.0, M["ZB"], seat)
    check(overlap(head, tray) < 0.01, "a 6 mm screw head sits inside its recess")
    ring = shell.common(cyl(x, y, 3.5, -8, -7)).Volume
    check(abs(ring - math.pi * (3.5 ** 2 - M["SCREW_PILOT_R"] ** 2)) < 0.3, "the screw post has a full %.1f wall" % (3.5 - M["SCREW_PILOT_R"]))

print("\n8. Printing")
for n, j in jobs.items():
    line = [l for l in j.communicate()[0].splitlines() if l.startswith("LAYERS")]
    spots = eval(line[0].split(" ", 2)[2]) if line else None
    # a slicer bridges a short gap or a narrow ledge without support; an island scores 99
    check(spots is not None and all(min(s[0] * 2, s[1]) < 7 for s in spots),
          "%s: %s" % (n, "didn't run" if spots is None else "no islands, no ledge or bridge over 7 mm" + (" (%d short ones, widest %.1f)" % (len(spots), max(min(s[0] * 2, s[1]) for s in spots)) if spots else "")))
# the first front shell came off the bed: it stood on a 7 cm2 ring and relied on a slicer brim. The sheet is now part of the file
printed = M["for_printing"]("2-front-shell", shell)
grip = lambda s, z: Part.makeFace(s.slice(V(0, 0, 1), z), "Part::FaceMakerBullseye").Area / 100
foot = grip(shell, M["ZF"] - 0.1)
check(grip(printed, 0.1) > 60 and foot > 10, "the front shell holds the bed with %.0f cm2, %.0f of it the shell itself" % (grip(printed, 0.1), foot))
frame = Part.makeFace(printed.slice(V(0, 0, 1), 0.1), "Part::FaceMakerBullseye").Faces
check(printed.isValid() and len(printed.Solids) == 1 and len(frame) == 1 and len(frame[0].Wires) == 2, "its peel-off sheet is joined to it all the way round, with no gaps")
check(abs(grip(printed, 0.25) - grip(shell, M["ZF"] - 0.25)) < 0.01, "the sheet is gone 0.25 above the bed, so it prints as one layer")
def lean(h):                             # how far the edge at height h above the bed hangs over the 0.2 layer below it
    at = lambda z: Part.makeFace(shell.slice(V(0, 0, 1), M["ZF"] - z), "Part::FaceMakerBullseye")
    return max([2 * f.Area / f.Length for f in at(h).cut(at(h - 0.2).translated(V(0, 0, -0.2))).Faces] + [0])


worst = max(lean(2.9 + 0.8 * k) for k in range(14))
check(worst < 0.15, "from 2.9 to 13.3 above the bed its edge, posts and hooks lean out %.2f a layer at most (0.21 on the one that came loose)" % worst)
burr = M["bed_sheet"]().cut(M["stack"]([(M["SEAT_F"] - 0.4 + 0.5, 10), (M["SEAT_F"] - 0.4 + 0.5, 25)]))
check(max(overlap(moved(plate, z=z), burr) for z in (0, 0.2, 1, 2)) < 0.01, "the face plate still goes in with 0.5 of the sheet left on the inside edge")
for n in M["PARTS"]:
    f = os.path.join(HERE, n + ".stl")
    m, want = Mesh.Mesh(f), M["mesh"](M["for_printing"](n, S[n[2:]]))
    same = m.CountFacets == want.CountFacets and abs(m.Volume - want.Volume) < 0.5
    check(m.isSolid() and not m.hasNonManifolds() and not m.hasSelfIntersections() and abs(m.BoundBox.ZMin) < 1e-3 and same,
          "%s.stl is watertight, sits on the bed and matches the source" % n)
if os.path.exists(SLICER):
    with tempfile.TemporaryDirectory() as tmp:
        run = {n: subprocess.Popen([SLICER, "--export-gcode", "--nozzle-diameter", "0.4", "--layer-height", "0.2", "--first-layer-height", "0.2", "--perimeters", "3",
                                    "--fill-density", "100%" if n == "5-button-bar" else "20%",
                                    *(["--fill-pattern", "rectilinear"] if n == "5-button-bar" else []),
                                    "--top-solid-layers", "5", "--bottom-solid-layers", "4", "--elefant-foot-compensation", "0.2",
                                    "--slowdown-below-layer-time", "10", "--cooling", "--brim-width", "0", "--bed-shape", "0x0,180x0,180x180,0x180",
                                    "--center", "90,90", "--output", os.path.join(tmp, n + ".gcode"), os.path.join(HERE, n + ".stl")],
                                   stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True) for n in M["PARTS"]}
        for n, p in run.items():
            log = p.communicate()[0]
            g = os.path.join(tmp, n + ".gcode")
            text = open(g).read() if os.path.exists(g) else ""
            time = re.search(r"estimated printing time \(normal mode\) = (.*)", text)
            clean = not re.search(r"warn|error|fail|empty|unsupported|stability|collaps", log, re.I)
            check(bool(time) and clean and "Support material" not in text, "%s slices with supports off and no warnings (%s)" % (n, time.group(1) if time else "no output"))
else:
    print("  skipped: PrusaSlicer isn't installed")

print("\n%s" % ("ALL OK" if not fails else "%d FAILED:\n  " % len(fails) + "\n  ".join(fails)))
sys.stdout.flush()
os._exit(1 if fails else 0)
