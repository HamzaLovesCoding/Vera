# Vera badge case

A 3D-printed case for the Raspberry Pi badge, worn on a neck cord. 88 × 100 × 38 mm, five printed parts, no supports.

![The case assembled, apart, and part by part](preview.png)

**Status: not printed yet.** The fit is checked in CAD against manufacturer drawings where they exist, and photos or store listings where they don't. Loose wires and the camera ribbon were only roughly checked, and no slicer has been run, so look through the slicer preview first. Do the checks below before printing the two big parts.

## Check first

1. **Both USB cables:** plug power and the mic adapter into the bare Pi together. The ports are only 12.6 mm apart, so two fat plugs can collide, and no case can fix that.
2. **Power cable:** it should be 5.5 mm thick or less. If it's thicker, raise `CORD_W`.
3. **Button:** measure the switch from the bottom of its body (not the legs) to the tip. 5 to 7 mm is best. 8 mm fits, but leaves little post for the glue behind the bar.
4. **Test print** the face plate, button cap and button bar. Try the camera, screen and switch in them.

## Print

| File | Colour | Notes |
|---|---|---|
| `4-button-cap.stl`, `5-button-bar.stl` | accent | small, print first |
| `3-face-plate.stl` | black | test this with the real parts before printing the shells |
| `2-front-shell.stl` | main | add a 5 mm brim: it touches the bed on a thin ring |
| `1-back-tray.stl` | main | |

The files are already the right way up. 0.2 mm layers, 3 walls, 20% infill, supports **off**. Turn on elephant-foot compensation (0.2 mm) for the face plate and front shell. Set a minimum layer time of 10 s for the front shell, because its screw posts are thin. The bed must be at least 100 × 110 mm.

Use PLA for the test print and PETG for the one people wear (PLA goes soft in a hot car, and near a warm Pi). Skip carbon-filled filament: it wears out brass nozzles and can weaken Wi-Fi and Bluetooth.

## You also need

- 2 screws, M3 × 10 or M3 × 12. They cut their own thread, so don't overtighten.
- Hot glue, a little superglue, one small zip tie (2.5 mm).
- A **breakaway** neck cord, 3 mm thick, so it lets go if it catches on something. Get one with a clasp you fit after threading, because the holes are 4.4 mm. Don't knot the cord instead: a knot won't let go.

## Put it together

Set up the SD card and test every part before you glue anything. Unplug the power whenever you glue.

1. **Face plate:** the big button hole goes at the end with the two screw posts. It also fits upside down, so check. Press it in evenly from the front until it stops, just below the rim, then superglue the edge from the inside.
2. **Button:** cover any bare wire first. Slide the wired switch into the bar from the bar's open edge, wide leg spacing left to right, until it drops between the two ridges. Put the cap in its hole from behind, wide side inward. Slide the bar down between the four posts, open edge toward the bottom of the case, until the switch just touches the cap, then try it from the front. When it clicks cleanly and springs back, hot-glue the bar, with a bead **behind** it against each post. Fold both wires flat and bring them out between the two posts on the side **away from the five small holes** (the SD card side).
3. **Camera:** plug the ribbon in first. The ribbon connector faces **down**, toward the screen. Slide the board between the upper rails until it rests on the two ledges, with the lens centred in the hole. Practise the ribbon fold now: from the Pi it bends back over the board, turns with one loose 45° fold, then loops up into the camera. Don't crease it hard. Take a test photo, check that it's the right way up with no dark corners, then glue the board's edges.
4. **Screen:** peel off the film and **tape** it in place, glass against the window, pins toward the button. Don't glue it yet, because nothing in the badge code lights it up. Once something does, centre the **lit area** in the window (the board itself will sit off-centre), then glue the edges.
5. **Cord:** thread it in one top hole and out the other, flat against the tray.
6. **Pi:** lay the front half face down to the right of the tray, five-hole side next to it. Put in the SD card, then connect the ribbon and jumpers. Press the Pi onto the four pegs, ports facing the bottom, with small dabs of **hot glue only**, so it can come out again. Glue the motor flat to the tray floor, between the Pi and the bottom edge, on the SD card side.
7. **Mic:** plug the mic into its metal socket. **Tape** the socket to the two pads, mic pointing up, with its **own sound holes facing the front**, behind the five small holes. Plug the cable into the port marked **USB** and close the case once. If the cable pushes back, re-route it. Then open it and glue the socket, including up its sides.
8. **Power cable:** put the zip tie through the small bridge. Plug the cable into **PWR**, lay it in the slot at the bottom, and pull the tie snug by hand.
9. **Close it:** curl the mic cable along the bottom. Tuck the jumpers in on the SD card side, above the Pi and clear of the SD slot, and check that the ribbon is inside the edge all round. Hook the top edge in first and swing the case shut. If it doesn't close easily, a wire is trapped, so don't force it. Once the seam is closed, push each screw through the thin skin in its hole and tighten.

**To open it:** unplug the power and take out the screws. Lay the case on its back. Swing the bottom of the front out about 3 cm until the hooks let go, then lift the front off. Lay it face down on the right, five-hole side next to the tray. Don't lay it to the left or fold it over the top: both pull on the Pi's USB port.

**SD card:** unplug the power, then pull the card out with tweezers through the tall slot on the left side (seen from the front).

## Before anyone wears it

- **Heat:** run it for an hour with the camera and mic on and a T-shirt folded to four layers over the back. Then measure the back behind the Pi with a thermometer. If it reads over 43 °C, a commonly used limit for long skin contact, don't wear it. A rough estimate is anywhere from 39 to 51 °C, so it may fail. Wear it over a shirt, and never run it under bedding.
- **Button:** a double press opens the text-a-contact screen and a triple press opens the 988 call screen. With the phone disconnected, press the middle and the edges: it should buzz each time. Then lean on it, hug someone and lie on it: it should **not** buzz.
- **Cord:** tug it and check that it lets go, with the power cable attached.

## Change it

Sizes are at the top of `badge_case.py`. If the two halves, hooks or face plate are too tight, raise `GAP` to 0.35. Then rebuild everything:

```bash
/Applications/FreeCAD.app/Contents/Resources/bin/freecadcmd badge_case.py
```

To edit by hand instead, open `badge-case.step` in FreeCAD, Onshape or Fusion.
