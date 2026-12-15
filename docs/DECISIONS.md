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
- **Seven and eight one-way rotors ship** because they complete the one-way lesson: six one-way rotors fail, seven
  is the minimum that can work, eight can be made symmetric. Their axes came from `scripts/design-search.ts`.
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
- **No test framework.** `npm run verify` prints behaviour and exits non-zero only on its section 9, a list of
  specific cases that an earlier version of this code got wrong.

### Open, not done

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
