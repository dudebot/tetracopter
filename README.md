# Tetracopter

How many rotors does it take to hold a rigid body still in mid-air, facing any way you like?

**[Live demo](https://dudebot.github.io/tetracopter/)**

This started as an idea for a drone with four rotors at the corners of a tetrahedron. It does not work the way it
was meant to, and this simulator shows why, shows what does work, and lets you fly both.

## The lesson

A rigid body can move along three axes and turn about three. To hold both its position and its attitude against
disturbances, a craft has to be able to produce force along all three axes and torque about all three, independently:
six things. Each rotor contributes one fixed combination of force and torque, scaled by its thrust. So:

- **Fewer than six rotors can never set all six independently**, whatever their arrangement and whatever the
  controller. Some combination of force and torque is always out of reach. Depending on the arrangement, such a
  craft may still be able to hover by leaning (a quadcopter does), but it cannot choose its attitude.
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
| **Seven one-way rotors** | 7 | 7 | 6 | 1.40 | yes | yes | 200 of 200 | HOLDS | POSITION ONLY | HOLDS |
| Seven one-way rotors, all reversible | 7 | 0 | 6 | 1.40 | yes | yes | 200 of 200 | HOLDS | POSITION ONLY | HOLDS |
| **Eight one-way rotors** | 8 | 8 | 6 | 2.34 | yes | yes | 200 of 200 | HOLDS | POSITION ONLY | HOLDS |
| Eight one-way rotors, all reversible | 8 | 0 | 6 | 2.34 | yes | yes | 200 of 200 | HOLDS | POSITION ONLY | HOLDS |
<!-- END GENERATED -->

- *Rank*: how many independent force-and-torque combinations the rotors produce. Six is everything.
- *Condition*: how lopsided the craft's authority is. One is perfectly even.
- *Rests upright*: some rotor setting carries its weight, level, with nothing left over.
- *Orientations with full authority*: in how many sampled orientations it can hover with thrust to spare in every
  direction.
- *Shove test*: what happened when the simulator flew it, shoved it, and let go. The page runs these itself.

The working, with the matrices and the proofs, is in [docs/PHYSICS.md](docs/PHYSICS.md).

## Vehicles

- **Tetrahedron, same spin.** The original. Four rotors, but only three independent directions: its torque is
  always a fixed multiple of its force. It can hold position, and it spins faster and faster while it does.
- **Tetrahedron, mixed spin.** Two rotors built the other way round. Four independent directions. Under the
  wrench controllers it tips over; under the balance controller it hovers level and leans to move. It cannot hold
  a tilt.
- **Cube, face-normal rotors.** Six reversible rotors pushing straight out of the faces of a cube. Full control, but
  all of its torque comes from rotor reaction, so it turns weakly.
- **Cube, face-tangent rotors.** Six reversible rotors lying along the faces. Full control with even authority. This
  is the one to build.
- **Seven one-way rotors** and **eight one-way rotors.** What it takes without reversing.

The **rotor type** switch turns any vehicle's rotors all reversible or all one-way. On either cube that shows the
difference between "six" and "six that reverse" in one click.

## Controllers

<!-- BEGIN GENERATED:modes -->
- **Hold position + attitude.** Asks for the full six-component wrench that would bring the craft back to the target position and the target attitude. The rotors deliver the closest wrench they can.
- **Hold position only.** Asks for the force that would bring the craft back to the target position, and for zero torque. Attitude is left alone.
- **Balance upright.** A regulator designed from the craft's own allocation matrix around level hover (see docs/PHYSICS.md). It sets the rotors directly instead of asking for a wrench, and is allowed to lean in order to move, as a quadcopter does. It follows the target's position and heading and ignores its pitch and roll.
- **Manual rotors.** No controller. The sliders set each rotor's thrust directly.
<!-- END GENERATED -->

No controller adds forces of its own, and nothing is clamped except rotor thrust at its limits. When a craft cannot
do what is asked, the page shows what was asked for, what the rotors delivered, and the difference.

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

Node 18 or later.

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
