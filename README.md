# Tetracopter

How many rotors does it take to hold a rigid body still in mid-air, facing any way you like?

**[Live demo](https://dudebot.github.io/tetracopter/)**

This started as an idea for a drone with four rotors at the corners of a tetrahedron. It does not work the way it
was meant to, and this simulator shows why, shows what does work, and lets you fly both.

## The lesson

A rigid body can move along three axes and turn about three. To hold any position at any attitude against
disturbances, a craft has to be able to produce force along all three axes and torque about all three, independently:
six things. Each rotor contributes one fixed combination of force and torque, scaled by its thrust. So:

- **Fewer than six rotors can never set all six independently**, whatever their arrangement and whatever the
  controller. Some combination of force and torque is always out of reach. That is a statement about what the rotors
  can do at one instant. Depending on the arrangement, such a craft may still be able to hover by leaning and letting
  gravity do the rest (a quadcopter does, and so does one of the tetrahedra here), but it cannot choose its attitude
  freely.
- **Six rotors can**, if their contributions are independent and if they are **reversible**.
- **Six one-way rotors cannot.** A rotor that only pushes covers half of its direction. Reaching every direction
  with one-way rotors takes at least seven, arranged so that they can all push against each other and cancel.

The page computes all of this from each vehicle's rotor list and shows it next to the flying craft. The table
below is generated from the same data by `npm run docs`.

<!-- BEGIN GENERATED:summary -->
| Vehicle | Rotors | One-way | Rank | Condition | Every direction reachable | Rests upright | Orientations with full authority | Shove test: hold position + attitude | Shove test: hold position only | Shove test: balance upright |
|---|---|---|---|---|---|---|---|---|---|---|
| **Tetrahedron, same spin** | 4 | 0 | 3 | ∞ | no | no | 0 of 200 | UNSTABLE | UNSTABLE | not available |
| Tetrahedron, same spin, all one-way | 4 | 4 | 3 | ∞ | no | no | 0 of 200 | UNSTABLE | UNSTABLE | not available |
| **Tetrahedron, mixed spin** | 4 | 0 | 4 | ∞ | no | yes | 0 of 200 | UNSTABLE | UNSTABLE | HOLDS |
| Tetrahedron, mixed spin, all one-way | 4 | 4 | 4 | ∞ | no | no | 0 of 200 | UNSTABLE | UNSTABLE | not available |
| **Cube, face-normal rotors** | 6 | 0 | 6 | 10.00 | yes | yes | 200 of 200 | HOLDS | POSITION ONLY | HOLDS |
| Cube, face-normal rotors, all one-way | 6 | 6 | 6 | 10.00 | no | no | 0 of 200 | UNSTABLE | UNSTABLE | not available |
| **Cube, face-tangent rotors** | 6 | 0 | 6 | 1.15 | yes | yes | 200 of 200 | HOLDS | POSITION ONLY | HOLDS |
| Cube, face-tangent rotors, all one-way | 6 | 6 | 6 | 1.15 | no | yes | 21 of 200 | UNSTABLE | UNSTABLE | not available |
| **Ring, tilted rotors** | 7 | 7 | 6 | 1.40 | yes | yes | 200 of 200 | HOLDS | POSITION ONLY | HOLDS |
| Ring, tilted rotors, all reversible | 7 | 0 | 6 | 1.40 | yes | yes | 200 of 200 | HOLDS | POSITION ONLY | HOLDS |
| **Cube, corner rotors** | 8 | 8 | 6 | 2.34 | yes | yes | 200 of 200 | HOLDS | POSITION ONLY | HOLDS |
| Cube, corner rotors, all reversible | 8 | 0 | 6 | 2.34 | yes | yes | 200 of 200 | HOLDS | POSITION ONLY | HOLDS |
<!-- END GENERATED -->

- *Rank*: how many independent force-and-torque combinations the rotors produce. Six is everything.
- *Condition*: how lopsided the craft's authority is. One is perfectly even.
- *Rests upright*: some rotor setting carries its weight, level, with nothing left over.
- *Orientations with full authority*: in how many sampled orientations it can hover with thrust to spare in every
  direction.
- *Shove test*: what happened when the simulator flew it, shoved it, and let go. The page runs these itself.

The working, with the matrices and the proofs, is in [docs/PHYSICS.md](docs/PHYSICS.md).

## Vehicles

Generated from the rotor lists: what each vehicle is, what was computed about it, and what the shove test measured.

<!-- BEGIN GENERATED:vehiclelist -->
- **Tetrahedron, same spin.** The original idea: a rotor at each vertex of a tetrahedron, thrusting straight out from the centre, every rotor built with the same handedness. 4 rotors, all reversible. That is fewer than the 6 components of force and torque a rigid body has, so they cannot set all 6 independently at any instant, whatever the controller. The allocation matrix has rank 3: the rotors produce only 3 independent combinations of force and torque. 3 combinations are fixed at zero whatever the commands. It has no resting point upright or in any of the 200 other orientations sampled: carrying its weight always leaves some force or torque over. Shove test: hold position + attitude: UNSTABLE; hold position only: UNSTABLE; balance upright: not available. (There is no level hover to balance around: the closest the rotors can get to "carry 9.81 N and nothing else" still leaves 0.10 N of force and 0.97 N·m of torque unaccounted for.)
- **Tetrahedron, mixed spin.** The same tetrahedron with half of its rotors built with the opposite handedness. 4 rotors, all reversible. That is fewer than the 6 components of force and torque a rigid body has, so they cannot set all 6 independently at any instant, whatever the controller. The allocation matrix has rank 4: the rotors produce only 4 independent combinations of force and torque. 2 combinations are fixed at zero whatever the commands. Upright, it has a resting point: rotor commands that carry its weight and leave no other force or torque. It has none in the 200 other orientations sampled, so it cannot sit still at whatever tilt is chosen. Whether it can be kept at a resting point is up to the controller, not the matrix: try the balance controller. Shove test: hold position + attitude: UNSTABLE; hold position only: UNSTABLE; balance upright: HOLDS.
- **Cube, face-normal rotors.** A rotor in the middle of each face of a cube, thrusting straight out through the face, like the tetrahedron's radial rotors. Every thrust line passes through the centre, so there are no lever arms: any torque has to come from rotor reaction. Opposite rotors have opposite handedness. 6 rotors, all reversible. That is enough in number to set all 6 components of force and torque independently, if they are arranged to be independent. The allocation matrix has rank 6: the rotors' contributions are independent in all 6 directions (condition number 10.00; 1 would mean every direction is equally cheap in rotor effort). Because the rotors reverse, every force-and-torque direction is reachable in both senses. In all 200 orientations sampled it can carry its weight with at least 5% of it to spare in every direction, inside its thrust limits. Shove test: hold position + attitude: HOLDS; hold position only: POSITION ONLY; balance upright: HOLDS.
- **Cube, face-tangent rotors.** A rotor in the middle of each face of a cube, turned on its side so that it thrusts along the face. Opposite rotors thrust the same way: together they push, against each other they twist with the whole width of the cube as a lever. 6 rotors, all reversible. That is enough in number to set all 6 components of force and torque independently, if they are arranged to be independent. The allocation matrix has rank 6: the rotors' contributions are independent in all 6 directions (condition number 1.15; 1 would mean every direction is equally cheap in rotor effort). Because the rotors reverse, every force-and-torque direction is reachable in both senses. In all 200 orientations sampled it can carry its weight with at least 5% of it to spare in every direction, inside its thrust limits. Shove test: hold position + attitude: HOLDS; hold position only: POSITION ONLY; balance upright: HOLDS.
- **Ring, tilted rotors.** Rotors evenly spaced on a ring, each tilted in its own direction. The tilts were found by a numerical search for a layout that does not need its rotors to reverse (scripts/design-search.ts). 7 rotors, all one-way. That is enough in number to set all 6 components of force and torque independently, if they are arranged to be independent. The allocation matrix has rank 6: the rotors' contributions are independent in all 6 directions (condition number 1.40; 1 would mean every direction is equally cheap in rotor effort). Even though the rotors only push one way, every force-and-torque direction is reachable: the rotors can all push against each other at once with no net effect, and steer by easing off. In all 200 orientations sampled it can carry its weight with at least 5% of it to spare in every direction, inside its thrust limits. Shove test: hold position + attitude: HOLDS; hold position only: POSITION ONLY; balance upright: HOLDS.
- **Cube, corner rotors.** A rotor at each corner of a cube, thrusting along a face diagonal, square to the line from the centre to its corner. Also found by a search for a layout that does not need its rotors to reverse. 8 rotors, all one-way. That is enough in number to set all 6 components of force and torque independently, if they are arranged to be independent. The allocation matrix has rank 6: the rotors' contributions are independent in all 6 directions (condition number 2.34; 1 would mean every direction is equally cheap in rotor effort). Even though the rotors only push one way, every force-and-torque direction is reachable: the rotors can all push against each other at once with no net effect, and steer by easing off. In all 200 orientations sampled it can carry its weight with at least 5% of it to spare in every direction, inside its thrust limits. Shove test: hold position + attitude: HOLDS; hold position only: POSITION ONLY; balance upright: HOLDS.
<!-- END GENERATED -->

The **rotor type** switch turns any vehicle's rotors all reversible or all one-way. On either six-rotor cube that
shows the difference between "six" and "six that reverse" in one click.

## Controllers

<!-- BEGIN GENERATED:modes -->
- **Hold position + attitude.** Asks for the full six-component wrench that would bring the craft back to the target position and the target attitude. The rotors deliver the closest wrench they can.
- **Hold position only.** Asks for the force that would bring the craft back to the target position, and for zero torque. Attitude is left alone.
- **Balance upright.** A regulator designed from the craft's own allocation matrix around level hover (see docs/PHYSICS.md). It sets the rotors directly instead of asking for a wrench, and is allowed to lean in order to move, as a quadcopter does. It follows the target's position and the heading set with the yaw keys, and ignores the target's pitch and roll.
- **Manual rotors.** No controller. The sliders set each rotor's thrust directly.
<!-- END GENERATED -->

No controller adds forces of its own. The only limits imposed are rotor thrust at its limits and a floor that stops
the craft (and the target) going underground. When a craft cannot do what is asked, the page shows what was asked
for, what the rotors delivered, and the difference.

## Flying

The keys move a *target* (drawn as a faint ghost); the craft's controller follows it. Let go and the target stops,
so a capable craft hovers where it is.

<!-- BEGIN GENERATED:keys -->
| Key | Action |
|---|---|
| W / S | Move the target forward / back |
| A / D | Move the target left / right |
| Space / Shift | Move the target up / down |
| ↑ / ↓ | Pitch the target nose up / nose down |
| ← / → | Yaw the target left / right |
| Q / E | Roll the target left / right |
| K | Shove the craft (the same shove the shove test uses) |
| H | Hold here: move the target to where the craft is now |
| R | Reset |
| P | Pause |
| T / L / F | Toggle thrust arrows / trail / camera follow |
| Mouse drag / wheel | Orbit / zoom the camera |
<!-- END GENERATED -->

Forward, left and up are the target's own axes, so after pitching up, "forward" climbs.

The address bar keeps the current vehicle, rotor type and controller, so a link reopens the same setup.

## Development

Node 20 or later. `npm run smoke` also needs a Chromium that Playwright can launch
(`npx playwright install chromium`, or point `CHROMIUM_PATH` at one).

```bash
npm install
npm run dev        # local server
npm run build      # production build in dist/
npm run verify     # headless behaviour check: flies every vehicle and prints what happened
npm run analyze    # allocation matrix, rank and reachability for every vehicle
npm run docs       # regenerate the generated blocks in README.md and docs/PHYSICS.md
npm run smoke -- <url> <screenshot-dir>   # drive a built or deployed copy in a headless browser
npm run deploy     # build and publish to GitHub Pages
```

Layout:

```
src/vehicle/     rotor lists (configs.ts) and everything computed from them (allocation.ts, describe.ts)
src/sim/         the rigid body, the controllers, the balance regulator design, the shove test
src/math/        vectors, quaternions, SVD, bounded least squares
src/ui/          key bindings as data
src/visualization/  three.js scene and vehicle model
src/main.ts      the page
scripts/         verify, analyze, docs generator, layout search, browser smoke check
docs/            PHYSICS.md (the working), DECISIONS.md (what was decided and what is open)
```

To add a vehicle, add an entry to `src/vehicle/configs.ts`. Everything else follows from the rotor list.

## License

MIT
