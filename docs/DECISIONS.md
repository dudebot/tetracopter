# Decisions and open questions

Dated entries, newest first. Each should make sense to someone reading it cold in a few months.

## 2026-12-15: rework into a multi-vehicle simulator

### Decided

- **Vehicles are data.** A vehicle is a rotor list (`src/vehicle/configs.ts`). Rank, conditioning, null spaces,
  reachability and the on-screen wording are all computed from it. Rotor handedness, which the old page switched
  behind the scenes when a mode button was pressed, is now part of the vehicle, so the two tetrahedra are separate
  entries.
- **Two six-rotor layouts ship, not one.** Face-normal (thrust through the face) is the direct descendant of the
  tetrahedron and shows that the radial idea works with six rotors of the right handedness, but it gets all its
  torque from rotor reaction and is weak in torque. Face-tangent (thrust along the face) gets torque from lever
  arms and is the one to build. The page's condition number shows the difference.
- **Two layouts built for one-way rotors ship** (a tilted ring and cube corners) because they complete the one-way
  lesson: six one-way rotors cannot reach every direction, seven is the minimum that can, eight can be made
  symmetric. Their axes came from `scripts/design-search.ts`. Their names and descriptions deliberately say nothing
  about rotor type or capability; the page computes both.
- **One body for every vehicle**, with the original simulator's mass, inertia, reaction-torque ratio and thrust
  limit. The inertia is unrealistically small for a two-metre frame. It was kept so the tetrahedron behaves as it
  always did; changing it would change every number in the docs but none of the conclusions.
- **Old modes.** "Hover" and "Pos+Att" were the same thing in effect and are merged into "hold position only".
  "Stable" is kept as "hold position + attitude" and is now labelled by measurement, which says UNSTABLE. Four
  unreachable modes in the old source are gone. Details in `docs/PHYSICS.md`, section 5.
- **A balance regulator was added** ("balance upright"), after an independent review pointed out that the
  mixed-spin tetrahedron is controllable about level hover even though its allocation matrix has rank four. It is an
  LQR designed from each vehicle's own matrix. It is not a hidden stabiliser: it sets rotor commands through the same
  limits and the same physics as everything else. It makes the page's message more exact: four rotors cannot give
  independent force and torque, and cannot hold a tilt, but with the right handedness they can hover.
- **Stability labels are measured.** The shove test (`src/sim/probe.ts`) runs in the page and its verdict is what
  the badges show. Thresholds are in the parameter table of `docs/PHYSICS.md`.
- **Fixed 1 ms step** with an accumulator, replacing "frame time divided by ten". The page and the headless scripts
  now run the identical simulation.
- **Keys changed.** WASD, Space/Shift, arrows and Q/E fly the target, so Space no longer pauses (P does) and S no
  longer selects a mode. Page Up/Down are gone.
- **No test framework.** `npm run verify` prints behaviour. It exits non-zero on three things only: the allocator
  optimality check (section 7), a list of specific cases that an earlier version of this code got wrong (section 9),
  and a check that each shove-test verdict agrees with what the allocation matrix predicts (section 10).
- **The deploy script builds its commit inside this repository** (`scripts/deploy.sh`) instead of running `git init`
  inside `dist/`, so the published commit carries this repository's configured author rather than whatever the
  machine's global git identity happens to be.

### Open, not done

- **The analysis is reliable for sensibly scaled layouts, not for arbitrary ones.** Two independent reviews
  recomputed every shipped number (ranks, reachability, hover counts, regulator gains) and they hold. But the
  feasibility tests rest on a ridge-regularised bounded least-squares solver with fixed tolerances. Known weak
  spots, none of which affect the shipped vehicles: (a) "every direction reachable" and the signed-axis grid are
  exact when the null space has dimension zero or one, and solver-based beyond that, so a layout with eight or more
  rotors and entries spanning many orders of magnitude could be misjudged; (b) "rests upright" and the authority
  count can reject an achievable wrench when authority in some direction is around 1e-5 of the rest; (c) the
  balance regulator's Riccati iteration has a fixed iteration limit and reports "not available" for a craft that is
  stabilisable only through a very weak coupling. The clean fix for (a) and (b) is a small exact linear-programming
  routine (phase-one feasibility) replacing the least-squares formulation; for (c) a stabilisability test before
  iterating.
- **Balance mode heading and a rolled target.** Balance mode keeps its own heading, turned only by the yaw keys.
  After "Hold here" it takes the craft's current nose heading. If the target has been pitched or rolled with the
  other keys, the ghost's attitude no longer shows what balance mode is aiming for (level, at that heading).

- **The balance regulator is local and untuned.** Its weights (`BALANCE_WEIGHTS` in `src/sim/balance.ts`) were
  chosen once and survive the standard shove on every vehicle that has the mode. Its basin of attraction has not
  been mapped. A harder shove, or switching to it while tumbling, can lose the craft. Worth doing: sweep shove
  size and report the largest recoverable one per vehicle on the page.
- **The balance regulator only knows "level".** It could be designed about any orientation that has a resting
  point with margin (for the six-rotor craft, any). That would let it replace the wrench controller entirely and
  would need the gain to be recomputed as the target attitude changes.
- **One-way rotors at rest on their floor.** For the one-way cubes the regulator is reported as not available
  because level hover leaves rotors at zero thrust. A one-sided design could still exist in the orientations where
  gravity loads every rotor (`npm run verify`, section 8). Not explored.
- **Same-spin tetrahedron: is a steadily spinning hover a usable state?** It has no resting point, but "hovering
  while spinning at a constant rate" would be an equilibrium if anything opposed the spin. Nothing in the model
  does. With body drag there would be a terminal spin rate; adding drag is a modelling decision, deliberately not
  taken here because it would look like a hidden stabiliser.
- **"Orientations with full authority" is sampled** at a fixed number of orientations with a fixed margin. An exact
  version (facets of the reachable-wrench polytope) is possible and would remove both parameters.
- **Rotor dynamics.** Thrust is instantaneous and rotors have no angular momentum. Real reversible rotors pass
  through a dead zone near zero thrust, which matters most to exactly the layouts shown here.
- **Touch and small screens.** The page is keyboard-and-mouse only, and the key map is hidden on narrow windows.
