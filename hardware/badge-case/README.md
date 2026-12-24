# Vera badge case

A 3D-printed case for the Raspberry Pi badge, worn on a neck cord. 88 × 104 × 38 mm, five printed parts, no supports. There's no battery inside: a cable runs out of the bottom to a power bank in a pocket or bag.

![The case assembled, apart, and part by part](preview.png)

**Status: no complete case yet.** The first front shell came off the bed partway up. It has been changed to hold on better, and the new one hasn't been printed. The fit is checked in CAD against the camera maker's own 3D model, manufacturer drawings, and measurements taken from photos, and all five parts slice cleanly in PrusaSlicer with supports off. The heat test below hasn't been done. `check_case.py` repeats every check.

**Camera:** this case is for the **Arducam B0309** (IMX708, wide angle, fixed focus), the one that was bought. The older hardware notes say Raspberry Pi Camera Module 3 Wide. That board fits the same holes, but its lens is about 1 mm taller.

**Updated files.** If you already downloaded the previous set:

- Replace `2-front-shell.stl`. The old one stood on a ring only 2 mm wide. The new one has a wider foot, sides that lean out less, and a thin sheet around the foot that you cut off afterwards. It fits every other part the same way as before.
- Replace `1-back-tray.stl` and `4-button-cap.stl` if they aren't printed yet. The tray lip has 0.48 mm of clearance per side. The button tapers slightly so it can tilt during an edge press. If the old ones are already printed, try them: sand the tray's lip if the case won't shut.
- `3-face-plate.stl` and `5-button-bar.stl` are unchanged.

## Measure these first

Only the real parts can settle them. The first two could change the design.

1. **Button switch:** from the bottom of its body (not the legs) to the tip. 5 to 8 mm is ideal. 4.3 works, but a hard press on the cap's edge gets close to its limit. Under 4.3 won't work. The body can be up to 6.2 mm wide.
2. **Mic cable:** bend it around a marker about 14 mm thick. It has to curve that tightly inside the case, without kinking and with the mic still recording.
3. **Power cable to the power bank:** 5.5 mm thick or less, and both USB plugs must sit in the Pi side by side.

## Print

Printing it for someone else? [PRINT-ME-FIRST.pdf](PRINT-ME-FIRST.pdf) has everything on one page.

| Order | File | Time | Notes |
|---|---|---|---|
| 1 | `4-button-cap.stl`, `5-button-bar.stl` | 15 min | bar at 100% infill |
| 2 | `3-face-plate.stl` | 2¼ h | **stop here** and try the camera, screen, switch and cap in it before printing the rest |
| 3 | `2-front-shell.stl` | 2½ h | wash the bed first, and watch the first few layers. No brim needed: it has a peel-off sheet built in |
| 4 | `1-back-tray.stl` | 4 h | |

One of each. The files are already the right way up. 0.4 mm nozzle, 0.2 mm layers (first layer 0.2 to 0.28, not 0.3), 3 walls, 20% infill, supports **off**, elephant-foot compensation 0.2 mm, minimum layer time 10 s. The bed must be at least 120 × 135 mm. Times are from the slicer's default speeds, so a fast printer will beat them.

Use PETG if the printer handles it well, otherwise PLA. PLA goes soft in a hot car and near a warm Pi. Skip carbon-filled filament: it wears out brass nozzles and can weaken Wi-Fi and Bluetooth.

## You also need

- 2 screws, **M3 × 10 or M3 × 12**, with a head no wider than 6 mm (socket, button or pan head, not flanged). They cut their own thread, so stop when snug.
- Two-part epoxy for the button bar, hot glue, a little superglue, one small zip tie (2.5 mm), a business card.
- Craft knife, sandpaper or a small file, small wire cutters, tweezers, a multimeter, and a thermometer that can read a surface.
- A **breakaway** neck cord, 3 mm thick, so it lets go if it catches on something. Get one with a clasp you fit after threading, because the holes are 4.4 mm. Don't knot the cord instead: a knot won't let go.

## Put it together

[ASSEMBLY.pdf](ASSEMBLY.pdf) has these steps as a printable checklist with pictures.

Set up the SD card and test every part before you glue anything ([docs/HARDWARE_TEST.md](../../docs/HARDWARE_TEST.md), steps 1 and 2). Before the camera test there, run `sudo systemctl stop vera-badge`, or the camera will be busy. While it all works, label each jumper wire with its pin number, and mark the side of the ribbon that faces you at each end. Unplug the power whenever you glue, and whenever you connect or disconnect the ribbon or a wire. Glue doesn't grip PETG well, so roughen PETG parts with sandpaper before you fit them: the face plate's edge, its four button posts, the ends of the button bar, and the tray floor where the motor goes.

1. **Face plate:** first cut the thin sheet off the front shell with a craft knife, outside and inside. Cut from the open back, because the front has no line to follow, and tilt the blade so its tip reaches into the corner under the sloped edge. A straight cut leaves about 2 mm. Then scrape or sand the inside edge smooth, because more than about half a millimetre left there stops the plate going in. The big button hole goes at the end with the two screw posts. It also fits upside down, so check. Drop the button cap into its hole from behind, narrow side first: it should drop in freely until its wide rim stops it. If the narrow part sticks, sand the hole lightly. Take the cap out again. Then press the plate in evenly from the front until it stops, level with the rim or just below it, and superglue the edge from the inside. If it won't go in, file its edge.
2. **Button:** cover any bare wire first.
   - **Check the legs.** If two legs are joined *underneath* the switch, from one side to the other, it won't slide onto the bar. Unplug the button's wires from the Pi. Set a multimeter to continuity, the setting that beeps when its probes touch, and touch it to the two metal legs that carry the wires (not the wire ends, because one wire has a resistor in it). It should be silent, then beep while you press the button. If so, snip off the joined leg that has no wire on it, straighten the other, and test again. If it does anything else, don't cut: rewire it.
   - Hold the bar with its two ridges facing you and its open edge down. Slide the wired switch in from the open edge, tip toward you, with its legs in the two slots and the resistor wire on the left (the SD card side), until its body drops between the ridges. Centre it and hold it with a small dot of hot glue on the side of its body. Superglue could seep in and jam it.
   - Lay the front half face down and put the cap in its hole, wide side up, so it drops onto its stop. Lay a strip of **business card 20 mm wide** over the cap, from the bottom edge (a whole card hits the posts). Bend its loose end up the shell's wall, so you can pull it out later.
   - Turn the bar over, so the switch points down. Slide it down between the four posts, open edge toward the bottom of the case, until the switch just holds the card. Look straight down and line the bar's bottom edge up with the bottom of the two lower posts, and check that all four posts stick out behind it by the same amount: about 5 mm for a 5 mm switch.
   - **Epoxy** it with a bead behind the bar against each post. Hot glue can peel off smooth plastic. When it's fully hard, pull the card out. The cap is now a little loose, which is right: with no play it could hold the switch down.
   - Check that it clicks at the middle and at every edge, and springs back. Fold both wires flat and bring them out between the two posts on the side **away from the five small holes** (the SD card side).
3. **Camera:**
   - With the power unplugged, rest the Pi on its pegs in the tray, with the SD card in, and lay the front half face down to the right of it. Plug the ribbon into the camera, then into the Pi. Open the latch at each end first. At the Pi, the metal contacts face the board. At the camera, put it in the same way round as when you tested it.
   - The camera's ribbon connector faces **down**, toward the screen. Slide the board between the upper rails until it rests on the two ledges, with the lens centred in the hole to within about half a millimetre by eye. Tape its edges so it can't drop out.
   - Stand the front half up, with the lens facing something at least 1.5 m away, and take a test photo. The badge program keeps the camera busy, so run `sudo systemctl stop vera-badge` first, then `rpicam-still -o test.jpg`. To see it, run `scp USERNAME@PI-IP:test.jpg .` on your laptop. It should be the right way up with no dark corners. The camera is fixed focus, so anything closer than 1.5 m will be blurry. Unplug the power, then hot glue the board's edges and let it harden.
   - Practise the ribbon. It's about 2 cm longer than the straight route, so the spare goes into a zigzag. From the Pi it bends back over the board to the middle, doubles back about **1 cm**, doubles back again to the middle, turns down toward the button with one loose 45° fold, then loops back up into the camera. Keep that last loop above the screen's jumpers, and don't crease it hard. It turns over **five times**: if it has to twist to reach the camera, a fold is missing. This has only been tried in CAD, so test it first with a paper strip, 16 × 150 mm.
4. **Screen:** peel off the film and **tape** it in place, glass against the window, pins toward the button. Don't glue it yet, because nothing in the badge code lights it up. Once something does, centre the **lit area** in the window (the board itself will sit off-centre), then hot glue the edges.
5. **Cord:** thread it in one top hole and out the other, and pull it straight along the inside of the tray's top wall, so the hooks clear it.
6. **Pi:** lay the front half face down to the right of the tray, five-hole side next to it. With the power unplugged, check that the SD card and ribbon are still in, then connect the jumpers, each on its labelled pin. Pin 1 is at the SD card end, in the row nearer the middle of the board. Odd numbers run along that row and even numbers along the edge. Pins 2 and 4 carry 5 V, so check each wire twice. Press the Pi onto the four pegs, ports facing the bottom, with small dabs of **hot glue only**, so it can come out again. Glue the motor flat to the tray floor, between the Pi and the bottom edge, on the SD card side, with its jumpers standing up.
7. **Power cable:** put the zip tie through the small bridge just above the cable slot. Plug the cable into **PWR**, lay it in the slot, pull the tie snug by hand and cut off the tail. Leave the other end out of the power bank until the case is closed.
8. **Mic:** plug the mic into its metal socket. The mic's sound holes are on the same side as the **USB logo** on the socket, and that side faces the **front**. **Tape** the socket to the two pads, mic pointing up, with the end of the metal about 1 mm past the upper pad so the sound holes sit behind the five small holes. Plug the other end into the port marked **USB** and close the case once to test the fit, as in step 9 but without the screws. If the cable pushes back, re-route it. Then open it as described below and hot glue the socket, including up its sides.
9. **Close it:** turn the front half over onto the tray, like closing a book, and fold the ribbon the way you practised as it comes over. Guide the mic cable into a smooth U: from the Pi down and a little to the **left** (seen from the front), under the button, then back up on the right to the mic. Leave about 1 to 2 mm between the cable and the inside bottom wall. Keep the bend at least as wide as the curve around the 14 mm marker. Avoid creases. Press the jumper wires over flat on the SD card side, over the face of the Pi and clear of the SD slot, never up toward the top edge where the hooks come down, and check that the ribbon is inside the edge all round. Hook the top edge in first with the bottom about 3.5 to 4 cm open, then swing the case shut. If it doesn't close easily, a wire is trapped, so don't force it. Once the seam is closed, push each screw through the thin skin in its hole and tighten.

**To open it:** unplug the power and take out the screws. Lay the case on its back. Swing the bottom of the front out about **3.5 to 4 cm**, then lift the front straight off. Don't pull before that: the hooks are still holding. Don't go much past 4 cm either, or a hook can press on the Pi's jumpers. Lay it face down on the right, five-hole side next to the tray. Don't lay it to the left or fold it over the top: both pull on the Pi's USB port.

**SD card:** unplug the power, then pull the card out with tweezers through the longest slot on the left side (seen from the front). It's 13 mm long and nearest the top.

**If something is off:** a part that's loose in its place can be glued. Never glue the two halves together or the button cap, which is meant to be a little loose. A part that's too tight can be sanded; try the closing lip, the edge of the face plate and the tips of the two hooks first. If the top edge rattles, put a layer of tape on the sloped face of each hook.

## Before anyone wears it

- **Heat:** run it for an hour with the camera and mic on and a T-shirt folded to four layers over the back. Then measure the back behind the Pi with a thermometer. If it reads over 43 °C, a commonly used limit for long skin contact, don't wear it. A rough estimate is anywhere from 39 to 51 °C, so it may fail. If it does, only use it on a table until the design is changed. Wear it over a shirt, and never run it under bedding.
- **Button:** a double press opens the text-a-contact screen and a triple press opens the 988 call screen. Close the Vera app on the phone and keep it closed for this whole test, then press the middle and the edges, waiting a second between presses: it should buzz each time. Then lean on it, hug someone and lie on it: it should **not** buzz.
- **Cord:** tug it and check that it lets go, with the power cable attached.

## Change it

Sizes are at the top of `badge_case.py`. Rebuild everything:

```bash
/Applications/FreeCAD.app/Contents/Resources/bin/freecadcmd badge_case.py
```

Then check it. Allow about a minute. Every check should say ok:

```bash
/Applications/FreeCAD.app/Contents/Resources/bin/freecadcmd check_case.py
```

To edit by hand instead, open `badge-case.step` in FreeCAD, Onshape or Fusion. It leaves out the front shell's peel-off sheet, so add a wide brim if you print the shell from it.
