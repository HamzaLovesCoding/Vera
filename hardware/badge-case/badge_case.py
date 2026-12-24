"""Vera badge case. Rebuilds every STL and the STEP file in this folder:

    /Applications/FreeCAD.app/Contents/Resources/bin/freecadcmd badge_case.py

Units are mm. x = right, y = up, z = toward the front.
Every part prints without supports: the shells taper at 45 degrees or steeper instead of stepping.
"""
import os
import Part, MeshPart
from FreeCAD import Vector as V

OUT = os.path.dirname(os.path.abspath(__file__))

# ---------------------------------------------------------------- sizes you may want to change
W, D, R = 88.0, 38.0, 20.0             # outside width, depth, corner radius
TOP, BOT = 50.0, -54.0                 # outside top and bottom edges; the space below the button is for the mic cable's loop
WALL = 2.4
GAP = 0.35                             # looseness between mating parts; loose can be glued, tight can't be fixed
LIP_GAP = 0.48                         # closing lip only: 0.35 jams when both surfaces print 0.2 tight
LIP = 1.2                              # thickness of the tray's closing lip
CORD_R = 2.2                           # neck cord holes (4.4 mm wide)
CORD_W = 6.0                           # power cable slot; open at the seam, so the plug never has to pass through a hole
SCREW_PILOT_R, SCREW_CLEAR_R, SCREW_HEAD_R = 1.4, 1.7, 3.3    # M3
LENS_Y, WIN_Y, BTN_Y = 24.0, -5.0, -30.0
BTN_R = 9.0
CAP_PLAY = 0.3                         # free play between the button cap and its stop; set with a business card when gluing the bar
SHEET, SHEET_T = 8.0, 0.2              # peel-off sheet around the front shell's thin foot: how far it reaches past the case outline and in from the foot; one layer thick
SWITCH_H = 5.0                         # push switch, bottom of body to tip; the bar slides on its posts to suit 4.3 to 8

ZF, ZB = D / 2, -D / 2
PLATE_F, PLATE_B = ZF - 0.3, ZF - 2.5  # face plate front and back
SEAT_F, SEAT_B = 6.0, 7.6              # plate opening, measured in from the outside edge
SCREWS = [(-32.0, BOT + 13.4), (32.0, BOT + 13.4)]
PI_X, PI_Y = -33.3, 13.0               # lower-left corner of the Pi, ports facing down; left of centre so the camera ribbon has room to turn
PWR_X = PI_X + 54.0                    # centre of the Pi's power port


# ---------------------------------------------------------------- helpers
def ring(inset, z):
    w, h, r, mid = W / 2 - inset, (TOP - BOT) / 2 - inset, R - inset, (TOP + BOT) / 2
    c = 0.70710678 * r
    P = lambda x, y: V(x, mid + y, z)
    L, A = Part.makeLine, lambda a, m, b: Part.Arc(a, m, b).toShape()
    return Part.Wire([
        L(P(-w + r, -h), P(w - r, -h)), A(P(w - r, -h), P(w - r + c, -h + r - c), P(w, -h + r)),
        L(P(w, -h + r), P(w, h - r)), A(P(w, h - r), P(w - r + c, h - r + c), P(w - r, h)),
        L(P(w - r, h), P(-w + r, h)), A(P(-w + r, h), P(-w + r - c, h - r + c), P(-w, h - r)),
        L(P(-w, h - r), P(-w, -h + r)), A(P(-w, -h + r), P(-w + r - c, -h + r - c), P(-w + r, -h))])


def stack(profile):
    """Solid from (inset, z) pairs: the case outline, shrunk by inset, at each height."""
    parts = [Part.makeLoft([ring(*a), ring(*b)], True, True) for a, b in zip(profile, profile[1:])]
    return parts[0].fuse(parts[1:]).removeSplitter() if len(parts) > 1 else parts[0]


def box(x0, x1, y0, y1, z0, z1):
    return Part.makeBox(x1 - x0, y1 - y0, z1 - z0, V(x0, y0, z0))


def cyl(x, y, r, z0, z1, r2=None):
    if r2 is None or r2 == r:
        return Part.makeCylinder(r, z1 - z0, V(x, y, z0))
    return Part.makeCone(r, r2, z1 - z0, V(x, y, z0))


def prism_x(pts, x0, x1):
    """Extrude a (y, z) outline along x."""
    return Part.Face(Part.makePolygon([V(x0, y, z) for y, z in pts + pts[:1]])).extrude(V(x1 - x0, 0, 0))


def add(s, *more):
    return s.fuse(list(more)).removeSplitter()


def cut(s, *more):
    return s.cut(list(more)).removeSplitter()


TABS = [(8.0, 18.0), (-18.0, -8.0)]     # two hooks along the top edge


# ---------------------------------------------------------------- 1. back tray (prints on its back)
def back_tray():
    s = stack([(3.6, ZB), (3.3, ZB + 0.3), (0.5, ZB + 3.1), (0, ZB + 4.3), (0, 0)])
    s = cut(s, stack([(4.4, ZB + WALL), (2.4, ZB + 4.4), (2.4, 0.01)]))
    # thin lip that slides inside the front shell, interrupted where the hooks pass
    i = 1.1 + LIP_GAP
    lip = stack([(i, -1.0), (i, 2.5)]).cut(stack([(i + LIP, -1.0), (i + LIP, 2.5)]))
    s = add(s, lip.cut([box(a - 1, b + 1, 40, 51, -2, 3) for a, b in TABS]))
    # Pi sits on four pegs
    for x in (PI_X + 3.5, PI_X + 61.5):
        for y in (PI_Y + 3.5, PI_Y + 26.5):
            s = add(s, cyl(x, y, 3.0, ZB + WALL - 0.5, ZB + 5.4), cyl(x, y, 1.1, ZB + 5.0, ZB + 8.4))
    # bridge for a zip tie, so a tug on the power cable doesn't reach the Pi's port
    f = ZB + WALL
    s = add(s, box(PWR_X - 2.3, PWR_X + 1.7, -40, -30, f - 0.5, f + 3.0))
    s = cut(s, box(PWR_X - 3.7, PWR_X + 3.8, -37.2, -32.8, f, f + 1.6))
    for x, y in SCREWS:
        s = add(s, cyl(x, y, 5.0, f - 0.5, ZB + 6.2))
        # one 0.2 mm layer closes the head recess, so the hole's rim isn't printed in mid-air; the screw pokes through it
        s = cut(s, cyl(x, y, SCREW_HEAD_R, ZB - 1, ZB + 3.2), cyl(x, y, SCREW_CLEAR_R, ZB + 3.4, ZB + 7))
    s = cut(s, *[box(a - 0.5, b + 0.5, 47.0, 49.0, -6.9, -3.2) for a, b in TABS])
    for x in (-22, 22):
        hole = Part.makeCylinder(CORD_R, 10, V(x, 43, -9.5), V(0, 1, 0))
        flare = Part.makeCone(CORD_R, CORD_R + 0.8, 0.8, V(x, TOP - 0.8, -9.5), V(0, 1, 0))
        inner = Part.makeCone(CORD_R + 0.8, CORD_R, 0.8, V(x, TOP - WALL, -9.5), V(0, 1, 0))
        s = cut(s, hole, flare, inner)
    # side vents: clothing can cover every slot in the back at once
    s = cut(s, *[box(x - 3, x + 3, y - 1, y + 1, -14.0, -3.0) for x, y in
                 ((43, 14.5), (43, 19.0), (43, 23.5), (43, 28.0), (-43, 14.5), (-43, 19.0))])
    # worn upright: cool air in at the bottom, warm air out at the top
    s = cut(s, *[box(x - 1, x + 1, 44, 52, -14.0, -3.0) for x in (-4.5, 0, 4.5)],
            *[box(x - 1, x + 1, BOT - 2, BOT + 6, -14.0, -3.0) for x in (-20.0, -15.5, -11.0, -6.5)])
    s = cut(s, box(-50, -40, 23.5, 36.5, -13.2, -9.4))          # the SD card comes out here with tweezers
    pz = -10.8                          # height of the Pi's power port
    s = cut(s, box(PWR_X - CORD_W / 2, PWR_X + CORD_W / 2, BOT - 2, BOT + 6, pz - CORD_W / 2, 3.0))
    return cut(s, *[box(-14, 14, 28 + i * 4.4 - 1, 28 + i * 4.4 + 1, ZB - 1, ZB + 4) for i in range(-3, 3)])


# ---------------------------------------------------------------- 2. front shell (prints face down)
def front_shell():
    # steeper than the tray's edge: with the tray's 45 degrees this stood on a 2 mm ring, and the first print came off the bed
    s = stack([(0, 0), (0, ZF - 5.2), (0.4, ZF - 4.0), (2.2, ZF - 0.3), (2.4, ZF)])
    s = cut(s, stack([(WALL, -0.01), (WALL, ZF - 5.5), (SEAT_B, PLATE_B)]),
            stack([(SEAT_B, PLATE_B), (SEAT_F, PLATE_F - 0.6), (SEAT_F, ZF - 0.4), (SEAT_F - 0.4, ZF), (SEAT_F - 0.4, ZF + 0.01)]))
    rebate = stack([(1.1, -0.01), (1.1, 2.8)])
    s = cut(s, rebate.cut([box(a - 0.5, b + 0.5, 44, 51, -1, 3) for a, b in TABS]))
    # screw posts lean out of the corner about 29 degrees from upright, so they don't start in mid-air or curl up into the nozzle
    grow = stack([(SEAT_B - 0.33, PLATE_B), (14.97, PLATE_B - 14.0)]).fuse(box(-40, 40, BOT + 5, TOP - 5, PLATE_B, ZF + 1))
    inside = stack([(1.5, 3.0), (1.5, ZF - 5.5), (6.0, PLATE_B)])
    for x, y in SCREWS:
        sx = 1 if x > 0 else -1
        web = box(-3, 3, 0, 12, 3.0, PLATE_B)
        web.rotate(V(0, 0, 0), V(0, 0, 1), -sx * 129.5)            # aim at the corner
        web.translate(V(x, y, 0))
        s = add(s, cyl(x, y, 3.5, ZB + 6.4, PLATE_B).fuse(web.common(inside)).cut(grow))
        s = cut(s, cyl(x, y, SCREW_PILOT_R, ZB + 6, 2.0))
    for a, b in TABS:
        y0, y1 = 44.0, TOP - WALL - GAP
        s = add(s, prism_x([(y0, 5.4), (48.0, 12.4), (48.0, 0), (y1, 0), (y1, -3.4), (y1 + 1.4, -4.8),
                            (y1 + 1.4, -5.7), (y1 + 0.6, -6.5), (y0 + 2.5, -6.5), (y0, -4.0)], a, b))    # deep catch: the case lets go sooner; cut corner: clears the Pi's jumpers
    return s


# ---------------------------------------------------------------- 3. face plate (prints face down)
def face_plate():
    t = GAP + 0.1                        # a one-time print: a loose edge gets glue, a tight one has to be filed
    # the 45 degree edge is the same cone as the shell's seat, so the plate stops exactly where it's drawn; only the straight edge has a gap
    s = stack([(SEAT_B + 0.2, PLATE_B), (SEAT_F + t, PLATE_F - 0.4 - t), (SEAT_F + t, PLATE_F - 0.3), (SEAT_F + t + 0.3, PLATE_F)])
    # (the last 0.3 leans in so a squashed first layer can't jam it in the shell)
    s = cut(s, cyl(0, LENS_Y, 5.4, PLATE_B - 0.01, PLATE_F + 0.01, 7.6))                       # opens outward: the lens sees 120 degrees corner to corner
    s = cut(s, box(-12.5, 12.5, WIN_Y - 7.25, WIN_Y + 7.25, 10, 20))
    s = cut(s, cyl(0, BTN_Y, BTN_R + 0.5, 10, 20))                                             # straight hole: the flat back of the plate is the cap's stop
    s = cut(s, *[cyl(x, y, 1.0, 10, 20) for x, y in ((26.5, 34), (30.5, 34), (28.5, 30.5), (24.5, 30.5), (32.5, 30.5))])
    s = cut(s, box(-6.5, 6.5, WIN_Y - 14.1, WIN_Y - 8.2, 10, PLATE_B + 1.0))                     # room for the screen's solder tails
    top = PLATE_B + 0.5
    for q in (1, -1):
        rail = lambda a, b, y0, y1, z: box(min(q * a, q * b), max(q * a, q * b), y0, y1, z, top)
        s = add(s, rail(13.2, 15.2, 12.5, 35.5, 6.5), rail(14.3, 16.3, WIN_Y - 10, WIN_Y + 13, 11.0),     # camera, screen
                rail(11.3, 13.3, 12.5, 35.5, 10.6),                                           # ledge: sets the camera's depth
                rail(13.0, 16.0, -36.0, -32.5, 1.5), rail(13.0, 16.0, -27.5, -24.0, 1.5))     # button bar: long enough to glue behind it with an 8 mm switch
    return add(s, box(22, 35, 3, 7, 13.8, top), box(22, 35, 17, 21, 13.8, top))               # pads for the mic's USB socket


# ---------------------------------------------------------------- 4. button cap (prints face up)   5. button bar
CAP_BACK = PLATE_B - CAP_PLAY - 1.4       # back of the cap's flange, where it rests on the switch


def button_cap():
    # Flat flange against the flat plate: sliding sideways can't change the gap, so the cap can't wedge.
    # Pushed out as far as it goes, the face is still 0.4 below the plate: a stray press can lead to a crisis call.
    # The raised part tapers 0.15 so an off-centre cap clears the hole when pressed at one edge.
    top = PLATE_B - CAP_PLAY + 1.8
    return add(cyl(0, BTN_Y, BTN_R + 1.6, CAP_BACK, PLATE_B - CAP_PLAY), cyl(0, BTN_Y, BTN_R, PLATE_B - CAP_PLAY, top - 0.4, BTN_R - 0.15),
               cyl(0, BTN_Y, BTN_R - 0.15, top - 0.4, top, BTN_R - 0.55))


def button_bar():
    z = CAP_BACK - SWITCH_H
    s = box(-12.6, 12.6, BTN_Y - 6, BTN_Y + 9, z - 3, z)     # deeper on the closed side, which takes every press
    s = add(s, *[box(-2.0, 2.0, BTN_Y + a, BTN_Y + a + 1.6, z - 1, z + 1.5) for a in (3.3, -4.9)])
    return cut(s, *[box(a, a + 3.5, BTN_Y - 6.1, BTN_Y + 3.6, 0, 20) for a in (2.0, -5.5)])   # open at one edge: the wired switch slides in


PARTS = {"1-back-tray": (back_tray, False), "2-front-shell": (front_shell, True), "3-face-plate": (face_plate, True),
         "4-button-cap": (button_cap, False), "5-button-bar": (button_bar, False)}


def build():
    return {n: f() for n, (f, _) in PARTS.items()}


def bed_sheet():
    """One layer around the front shell's foot, inside and out, to hold it on the bed even if the slicer adds no brim. Cut off after printing."""
    return stack([(-SHEET, ZF - SHEET_T), (-SHEET, ZF)]).cut(stack([(SEAT_F - 0.4 + SHEET, ZF - 1), (SEAT_F - 0.4 + SHEET, ZF + 1)]))


def for_printing(name, shape):
    s = add(shape, bed_sheet()) if name == "2-front-shell" else shape.copy()
    if PARTS[name][1]:
        s.rotate(V(0, 0, 0), V(0, 1, 0), 180)
    b = s.BoundBox
    s.translate(V(-b.Center.x, -b.Center.y, -b.ZMin))
    return s


def mesh(shape):
    return MeshPart.meshFromShape(Shape=shape, LinearDeflection=0.03, AngularDeflection=0.15)


def export():
    shapes = build()
    for n, s in shapes.items():
        m = mesh(for_printing(n, s))
        m.write(os.path.join(OUT, n + ".stl"))
        b = m.BoundBox
        print("%-15s %.1f x %.1f x %.1f mm, %.1f cm3, solids %d, valid %s, watertight %s" % (
            n, b.XLength, b.YLength, b.ZLength, s.Volume / 1000, len(s.Solids), s.isValid(), m.isSolid()))
    Part.makeCompound(list(shapes.values())).exportStep(os.path.join(OUT, "badge-case.step"))


if not os.environ.get("VERA_CASE_NO_EXPORT"):
    export()
