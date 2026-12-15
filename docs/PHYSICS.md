# Physics, allocation and control

This is the working behind the simulator. Blocks between `BEGIN GENERATED` and `END GENERATED` markers are written by
`npm run docs` from the vehicle data in `src/vehicle/configs.ts`; nothing in them is typed by hand. Everything outside
them is argument, and each claim there can be checked against a generated number or against `npm run verify`.

## 1. The model

There is one rigid body, one integrator and one controller (`src/sim/Simulation.ts`). A vehicle is a list of rotors
bolted to that body (`src/vehicle/configs.ts`). Changing vehicle changes the list and nothing else.

**Frames.** World frame: z up, gravity along −z. Body frame: origin at the centre of mass, x forward, y left, z up.
The orientation quaternion q rotates body vectors into the world.

**A rotor** has a hub position r, a unit thrust axis n, a spin handedness s = ±1, and is either reversible or
one-way. Its command u is a thrust in newtons. It produces, in the body frame,

    force   u·n
    torque  u·(r × n)  +  u·s·κ·n

The first torque term is the lever arm of the thrust about the centre of mass. The second is the reaction torque of
the spinning rotor: the air resists the blades, and the equal and opposite torque lands on the airframe, about the
rotor's own axis, in proportion to thrust (ratio κ, a length). The handedness s is defined by that torque: s = +1
means positive thrust twists the airframe in the positive sense about n. Reversing a fixed-pitch rotor reverses its
spin, so the reaction torque changes sign along with the thrust. That is what the single signed command u models.

**Limits.** A reversible rotor takes any u between −u_max and +u_max. A one-way rotor takes u between zero and u_max.
Thrust responds instantly.

**Equations of motion.**

    m·dv/dt = R(q)·F − m·g·ẑ                 (world frame)
    I·dω/dt = τ − ω × (I·ω)                  (body frame, Euler's equations)
    dq/dt   = ½·q ⊗ (0, ω)

with (F, τ) the sum of the rotor forces and torques, held constant over a step. Each step of length Δt updates v,
then the position with the new v (semi-implicit Euler); advances ω through Euler's equations with a fourth-order
Runge-Kutta step; then turns q by exactly the rotation (mean ω)·Δt, using the exponential map. The controller runs
once per step. When the craft turns through a large angle in one step the force direction is being sampled too
coarsely to trust, and the page says so on screen when that happens.

**The floor.** The centre of mass cannot go below the floor height; on contact any downward velocity is removed. It
exerts no torque and no friction. The target is stopped at the same height, since no craft could follow it lower.
The verification output reports how long each craft spent on the floor.

**Left out.** Air drag on the body, rotor spin-up lag, gyroscopic torque from the rotors' own angular momentum, any
interaction between rotor wakes, and flex. None of these gives the controller a direction of force or torque to
command that the rotors do not already provide, which is what this simulator is about. They would change what is
seen: drag, in particular, would cap a runaway spin at some large value rather than let it grow for ever.

<!-- BEGIN GENERATED:parameters -->
| Quantity | Value |
|---|---|
| Mass m | 1 kg |
| Principal inertias I | 0.02, 0.02, 0.02 kg·m² |
| Reaction torque ratio κ | 0.1 m |
| Thrust limit per rotor | 15 N |
| Time step | 0.001 s |
| Floor height | 0.1 m |
| Position gains (x, y, z) | P 3, 3, 5 s⁻², D 4, 4, 5 s⁻¹ |
| Attitude gains | P 4 N·m/rad, D 3 N·m·s/rad |
| Target speed while a key is held | 2 m/s, 90°/s |
| Orientation test | 200 orientations spread over the sphere; full authority = 5% of weight to spare in each signed wrench component |
| Balance regulator weights | position 4, velocity 1, tilt 4, angular rate 0.2, thrust 0.05 |
| Shove test | shove of (1, 0.5, 0.3) m/s and (1, 2, 0.5) rad/s at 1 s; judged over the last 4 s of 16 s |
| Shove test thresholds | held: within 0.05 m and 2°; unstable: beyond 1 m or 10 rad/s |
<!-- END GENERATED -->

All vehicles share that body deliberately. The inertia is small for a frame of this size and the reaction torque ratio
is on the generous side; they are the original simulator's values and were kept so that the tetrahedron behaves as it
always has.

## 2. The allocation matrix

Stack the rotor commands into u (one entry per rotor) and the body force and torque into a six-component *wrench*
w = (Fx, Fy, Fz, τx, τy, τz). Then

    w = A·u,        column i of A  =  [ n_i ;  r_i × n_i + s_i·κ·n_i ]

A has six rows and one column per rotor. Everything a vehicle can do, instantaneously, is a statement about A and
about the allowed signs of u:

- **rank of A**: how many independent wrench directions the rotors span;
- **left null space of A**: the combinations of wrench components that are zero whatever the commands (for the
  same-spin tetrahedron, for example, τx − κ·Fx). A wrench is reachable only if it satisfies all of them;
- **condition number**: the ratio of the largest to the smallest singular value, that is, how many times larger a
  command vector (measured by its root-sum-square) the most expensive unit wrench needs than the cheapest. It is
  computed with the torque rows divided by a characteristic length so that newtons and newton-metres are comparable.
  It says nothing about thrust limits;
- **sign constraints**: with one-way rotors the reachable set is a cone inside the column space, which may or may
  not be all of it (section 4).

Rank and null spaces are computed from a singular value decomposition of A itself, with a relative cutoff.

The simulator computes all four from the rotor list (`src/vehicle/allocation.ts`) and shows them live.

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

"Rests upright" asks whether, with the craft level, some rotor commands inside the limits carry its weight and
leave no other force or torque: a place to sit still, with no promise that it can be kept there. "Orientations with
full authority" is much stricter: for each of a set of orientations spread evenly over the sphere, can the rotors
cancel gravity with zero torque *and* still add the margin in the parameter table to each of the twelve signed wrench
components, inside the thrust limits? Passing is sufficient for full local control at that orientation; it is a
sampled, margin-dependent figure, not an exact fraction of the sphere. The shove-test columns are explained in
section 7.

## 3. Why fewer than six can never command all six

A rigid body has six degrees of freedom, so a wrench has six components. The set of wrenches reachable by N rotors is
the column space of A (or part of it), whose dimension is at most N. **With fewer than six rotors, at least one
combination of force and torque is out of reach at every instant, for any geometry, any spin arrangement and any
controller.** A controller only chooses u; it cannot leave the column space.

**What that does and does not rule out.** It rules out choosing force and torque independently, and with that,
holding an arbitrary attitude at an arbitrary position, or following independent position and attitude commands. It
does *not* by itself rule out flying. A quadcopter has four rotors and rank four; it flies by giving up two things
(it cannot push sideways without leaning) and letting gravity and time supply them: lean, and the thrust that was
holding it up now pulls it sideways. Whether a given four-rotor layout can be balanced like that depends on how its
particular missing directions are coupled to the ones it has. The tetrahedron shows both outcomes: with one choice
of rotor handedness it cannot even sit still; with another it can be balanced, level, by a controller built for it.
In neither case can it hold a tilt.

### The tetrahedron

The four rotors sit at alternate corners of a cube and thrust radially, n_i = r_i/|r_i|. So r_i × n_i = 0: there are
no lever arms at all, and the only torque available is reaction torque. Column i is [n_i ; s_i·κ·n_i].

**Same spin.** If every s_i = +1, every column has the form [n ; κn]. Any combination of the columns is then
[F ; κF]: **the torque is always κ times the force, as a vector, whatever the commands.** The reachable wrenches form
a three-dimensional space, so the rank is three, not four: one rotor is wasted. Holding the craft's weight needs
F = m·g straight up, which drags in a torque κ·m·g about the vertical. Nothing can oppose it, so the craft's spin
grows at

    dω/dt = κ·m·g / I

without limit. There is no resting point at all: any command that carries the weight also twists. Position, on the
other hand, is fully controllable: F can point anywhere. This is the mode that "spins faster and faster", and it is
doing exactly what the matrix says. `npm run verify`, section 4, compares the measured spin with κ·m·g·t/I once the
craft has settled at its hover height.

**Mixed spin.** With spins (+, −, −, +) the four radial directions still sum to zero, and working through the four
sign patterns of u gives a clean basis for the column space (c = 4/√3):

| Commands u ∝ | Force | Torque |
|---|---|---|
| (+, −, −, +) | c·ẑ | 0 |
| (+, +, +, +) | 0 | κ·c·ẑ |
| (+, +, −, −) | c·x̂ | κ·c·ŷ |
| (+, −, +, −) | c·ŷ | κ·c·x̂ |

Rank four. It can lift along body z and twist about body z independently, which is why it can hover without spinning
up. But a sideways force along x always comes with a pitching torque about y, and a sideways force along y always
comes with a rolling torque about x, in the fixed ratio κ. The two unreachable directions are the ones that would
separate them. The generated section lists them.

That coupling has a sign, and the sign decides what happens next. Ask the craft only to carry its weight (mode "hold
position only"), and tilt it by a small angle. The weight-cancelling force m·g·ẑ, seen from the tilted body, acquires
a sideways component, and the sideways component brings its coupled torque with it:

- pitched by θ about y: body-frame Fx = −m·g·sin θ, so τy = −κ·m·g·sin θ/(1+κ²). The torque opposes the tilt. Pitch
  behaves like a **pendulum**.
- rolled by φ about x: body-frame Fy = +m·g·sin φ, so τx = +κ·m·g·sin φ/(1+κ²). The torque increases the tilt. Roll
  behaves like an **inverted pendulum**.

(The factor 1/(1+κ²) is the least-squares allocator splitting its error between force and torque.) Both have the same
stiffness, so to a first approximation pitch oscillates at angular frequency λ and roll diverges like exp(λ·t), with

    λ = sqrt( κ·m·g / (I·(1+κ²)) )

That approximation holds the position error fixed. In the real loop the position controller reacts to the sideways
motion the tilt causes, which shifts the numbers a little: the roll divergence stays at about λ, and the pitch
oscillation turns out to grow very slowly instead of staying constant. `npm run verify`, section 5, measures the
period, the roll growth rate and the slow pitch growth. So under either wrench-requesting mode the mixed-spin
tetrahedron hovers on a knife edge: balanced exactly it stays, and a roll error multiplies by e every 1/λ seconds.
After that it tumbles while its centre stays close to the target, because force is still almost fully controllable in
any orientation. Which body axis is the unstable one depends on which two rotors carry the reversed handedness.

Asking for attitude as well ("hold position + attitude") does not help and usually hurts. The controller requests a
restoring torque; the allocator can only deliver torque bundled with force in the ratio above, so a torque request
mostly turns into an unwanted shove, which the position loop then fights. Section 6 of `npm run verify` shows that,
when no rotor is on a limit, the undelivered part of the request lies entirely outside the column space: the rotors
do all they can, and it is not enough.

**But it can be balanced.** None of the above is a property of the craft alone; it is what a controller that thinks
in wrenches does with a craft that cannot deliver wrenches. Linearise the rigid body about level hover, with the four
rotor commands as inputs, and the result is controllable: leaning in pitch moves it along x, leaning in roll moves
it along y, lift and yaw are direct, and the force that comes bundled with each leaning torque is a known side
effect the controller can plan around. The "balance upright" mode (section 5) is a regulator designed on exactly
that linear model, and under it the mixed-spin tetrahedron holds a level hover, recovers from the same shove, and
follows the target's position and heading. The owner's ten-year-old idea does fly: level, and only level. Ask it to
hold a tilt and it cannot. Its only zero-torque force is along body z, so it has a resting point only with body z
vertical (upright, or upside down with every rotor reversed), at any heading, and nowhere in between (section 2 of
`npm run verify`).

### Six rotors on a cube

Two arrangements of six reversible rotors on the faces of a cube are shipped.

**Face-normal.** A rotor at the centre of each face, thrusting along the outward normal. This is the tetrahedron's
idea carried over: every thrust line passes through the centre, so again there are no lever arms and all torque is
reaction torque. For the pair on the ±x faces, with commands a and b and handedness s_a, s_b about their own outward
normals:

    Fx = a − b,        τx = κ·(s_a·a − s_b·b)

(the −x rotor's axis points along −x, so its column is [−x̂ ; −s_b·κ·x̂]). These two rows are independent exactly when
s_a ≠ s_b: the two rotors must have opposite handedness, each measured about its own outward normal. Put another way,
when both are pushing the craft the same way along x they must be counter-rotating, so that the difference of their
thrusts is a force and the sum is a torque. With that choice the three pairs give six independent directions, rank
six. With s_a = s_b the pair's two columns are parallel and the pair contributes a single direction; do that on all
three pairs and the rank falls to three, the same-spin tetrahedron's mistake again.

The price is torque authority. Force comes straight from thrust; torque comes only through κ, so a unit of torque
(in units of the characteristic length) needs rotor commands 1/κ times as large as a unit of force does. The condition number in
the generated table is that ratio. In the shove test this craft briefly runs its rotors into their limits where the
face-tangent one does not.

**Face-tangent.** A rotor at the centre of each face, turned to thrust *along* the face. The ±x pair thrusts along y,
the ±y pair along z, the ±z pair along x. For the ±x pair at distance L from the centre:

    Fy = a + b,        τz = L·(a − b)   (plus reaction terms of order κ)

Pushing together translates; pushing against each other twists, with the whole half-width of the cube as lever arm.
Three pairs, six independent directions, and force and torque need commands of about the same size: the condition
number is close to one. Opposite rotors are given opposite handedness so that their reaction torques cancel when they push
together.

Both are rank six, so both hover and fly with fully independent position and attitude. The face-normal layout is the
closer reading of "propellers on the faces of a cube" and shows that the tetrahedron's radial idea *does* work once
there are six rotors with the right handedness. The face-tangent layout is the one to build: it does not depend on
the weak reaction torque for attitude control.

## 4. One-way rotors: six is still not enough

Everything above assumed rotors that push both ways. Ordinary rotors do not. Let P be the set of one-way rotors; the
reachable wrenches are then

    C = { A·u : u_i ≥ 0 for i in P }

a convex cone. Ignore thrust limits for the moment.

**Claim.** C is all of six-dimensional wrench space if and only if (a) A has rank six, and (b) there is a u with
A·u = 0 and u_i > 0 for every i in P.

*Proof.* (⇐) Take any wrench w. By (a) there is some v, of any sign, with A·v = w. By (b) there is a null vector u,
positive on P. Then v + t·u has positive P-entries for t large enough, and A·(v + t·u) = w. (⇒) If C is everything,
A is onto, which is (a). For each i in P, the wrench −a_i (minus column i) is in C: −a_i = A·v⁽ⁱ⁾ with v⁽ⁱ⁾ ≥ 0 on P.
So A·(v⁽ⁱ⁾ + e_i) = 0, and v⁽ⁱ⁾ + e_i is ≥ 0 on P with i-th entry ≥ 1. Adding these over all i in P gives a null vector
with every P-entry ≥ 1. ∎

Condition (b) says the one-way rotors must be able to all push at once and cancel exactly. That is physically how
such a craft works: it idles with its rotors fighting each other, and produces a wrench in any direction by easing
some off.

**Corollary: at least seven.** If P is not empty, the null vector in (b) is not zero, so A has a non-trivial null
space, so N ≥ rank + 1 = 7. *Six rotors reach every direction only if every one of them is reversible; a single
one-way rotor among the six already breaks it.* Seven one-way rotors can do it, and that minimum is known in the
literature (Tognon and Franchi, "Omnidirectional Aerial Vehicles With Unidirectional Thrusters: Theory, Optimal
Design, and Control", IEEE Robotics and Automation Letters, 2018).

The simulator tests (a) and (b) for whatever rotor list it is given: (a) from the singular values, (b) by looking
for the null vector directly (every solution of A·u = 0 is a combination of null-space basis vectors, so it searches
for a combination that is positive on the one-way rotors, and accepts it only after checking the resulting u). The
"All one-way" switch shows the corollary in one click on either cube. Two one-way layouts that do satisfy (b) are
shipped as well: seven rotors on a ring, with tilts found by the seeded search in `scripts/design-search.ts`, and
eight at the corners of a cube thrusting along face diagonals, the highest-scoring layout of an exhaustive search
over that family (the score is defined in the script).

**The caveat: hovering is not the same as reaching every direction.** A craft in hover does not need every wrench,
only those near "weight, straight up, no torque". Gravity pre-loads the rotors, and a loaded one-way rotor can both
add and shed thrust. Six one-way rotors can therefore have full six-direction authority *around hover in some
orientations* (tilted-rotor hexacopters work this way) while being unable to hover in others, upside down for
instance. The "orientations with full authority" figure in the tables measures this, with thrust limits included.
The one-way face-tangent cube scores above zero for this reason: in the orientations where gravity loads all three
pairs it is fully controllable, and upright is not one of them. Section 8 of `npm run verify` flies it both ways:
started upright it is lost after the shove; started with a body diagonal pointing up it recovers completely.

## 5. The controller and the allocator

The controller is the same for every vehicle and knows nothing about the rotor layout. In "hold position + attitude"
it computes the wrench that a body with six free directions would want:

    F_world = m·( Kp∘(p_target − p) + Kd∘(v_target − v) + g·ẑ )
    τ_body  = kp·e + kd·(ω_target − ω)

where e is the rotation error (twice the vector part of the error quaternion, which is the rotation angle times the
axis for small errors) expressed in the body frame, and F is rotated into the body frame before use. "Hold position
only" uses the same force and asks for zero torque.

The allocator then picks the rotor commands, inside the thrust limits, whose wrench is closest to the request:

    minimise  |A·u − w|² + ε·|u|²    subject to    lower ≤ u ≤ upper

(`solveBoundedLeastSquares` in `src/math/linalg.ts`, an active-set method with each subproblem solved by QR). The
distance is plain Euclidean over the six components, newtons and newton-metres side by side with the characteristic
length of one metre. ε is a very small penalty on command size. Its main job is to choose the smallest commands
among equally good ones; it also shaves a little off any wrench that needs large commands, by an amount that is far
below anything displayed for the vehicles here and would only matter for a layout with almost no authority in some
direction. Three consequences:

- When the request is reachable inside the limits, the craft gets what was asked (to within the effect of ε, which
  is far below anything displayed), and the closed loop is the same for every full-rank vehicle. Their traces
  differ only where one of them saturates and another does not.
- When it is not reachable, the craft gets the nearest reachable wrench. The error is not hidden, redistributed or
  compensated: it is displayed, and the body responds to what was actually delivered.
- Saturation is handled by the same minimisation rather than by clipping afterwards, so a saturated rotor does not
  distort the other components more than it must.

There are no other forces. In particular there is no damping, no attitude assistance and no limit on spin.

**The balance regulator.** "Balance upright" does not go through wrenches at all. It is a linear-quadratic regulator
computed for each vehicle from its own allocation matrix (`src/sim/balance.ts`):

1. Find rotor commands u₀ that carry the weight, level, leave no other force or torque, and keep every rotor a
   little inside its limits (the room is a constant in `src/sim/balance.ts`); among all such commands take the
   ones nearest the middle of each rotor's range. If there are none the mode is reported as not available, with the
   numbers that decided it.
2. Linearise the rigid body about that hover, with state x = (position error, velocity error, tilt, angular rate)
   in the body frame and input Δu:

       d(position)/dt = velocity
       d(velocity)/dt = g·(tilt_y, −tilt_x, 0) + ΔF/m
       d(tilt)/dt     = rate
       d(rate)/dt     = Δτ/I            with (ΔF, Δτ) = A·Δu

   The g-term is the weight-carrying thrust swinging sideways as the craft leans. It is what lets a craft with
   fewer than six wrench directions reach, over time, what it cannot produce at once.
3. Iterate the discrete Riccati equation with the weights in the parameter table until it settles. If it does not
   settle within the iteration limit no regulator is offered. A model that cannot be stabilised never settles; one
   that can be, but only through a very weak coupling, may also run out of iterations, so "not available" for
   this reason is not a proof of impossibility.
4. Fly u = u₀ − K·x, clamped to the rotor limits. The tilt in x is measured against a level attitude at a heading
   that the yaw keys turn. So this mode follows the target's position and that heading, and ignores the target's
   pitch and roll entirely.

Nothing here is specific to the tetrahedron; the same code produces a regulator for every vehicle that has a level
resting point with room to spare. It is a local design. Far from level the linear model is wrong and the regulator
can lose the craft; the shove test only says it survives that particular shove.

**Flying.** Keys do not push the craft. They move the *target*: W/S, A/D and Space/Shift slide the target position
along the target's own forward, left and up axes; the arrows and Q/E turn the target attitude about its own axes. The
controller follows. With no key held the target is still, so the craft holds position and attitude: a hover. The
target is drawn as a ghost so that a craft which cannot follow is seen to fall behind it.

<!-- BEGIN GENERATED:modes -->
- **Hold position + attitude.** Asks for the full six-component wrench that would bring the craft back to the target position and the target attitude. The rotors deliver the closest wrench they can.
- **Hold position only.** Asks for the force that would bring the craft back to the target position, and for zero torque. Attitude is left alone.
- **Balance upright.** A regulator designed from the craft's own allocation matrix around level hover (see docs/PHYSICS.md). It sets the rotors directly instead of asking for a wrench, and is allowed to lean in order to move, as a quadcopter does. It follows the target's position and the heading set with the yaw keys, and ignores the target's pitch and roll.
- **Manual rotors.** No controller. The sliders set each rotor's thrust directly.
<!-- END GENERATED -->

**Audit of the original modes.** The original page offered three buttons.

- *Hover* (same spin; position control plus roll and pitch stabilisation, yaw left free) and *Pos+Att* (same spin;
  position control, zero torque requested) are one mode in effect. With same-spin rotors the torque is κ times the
  force whatever is requested, so the attitude half of "Hover" could only nudge the force by κ times its request. Run
  side by side from the original code they give the same thrusts and the same unbounded spin. They are merged into
  "hold position only".
- *Stable* (mixed spin; full position and attitude request) is kept as "hold position + attitude". It was not stable:
  run from the original code it tips over by itself after a few seconds, for the reason in section 3. What it was
  reaching for is now "balance upright".
- The remaining modes in the old source could not be reached from the page and are removed.

Rotor handedness, which the old buttons changed behind the scenes, is now part of the vehicle: the two tetrahedra are
separate entries in the vehicle list.

## 6. What it looks like on screen

What each vehicle does under each controller is measured rather than described here: the table in section 7 and the
per-vehicle paragraphs in section 8 are generated from the same shove test the page runs. Section 3 explains why the
tetrahedra behave as they do; the six-rotor craft simply go where the target goes and face where it faces.

## 7. The shove test

Labels such as HOLDS and UNSTABLE are not typed in. For each vehicle and mode the page runs a short headless flight
with the same `Simulation` class (`src/sim/probe.ts`): start upright and at rest on the target, a fixed shove after
a moment, then hands off. (A craft that cannot hover is already moving when the shove arrives.) The verdict comes
from the worst position error, attitude error and spin rate over the last quarter of the flight, against the
thresholds in the parameter table above:

- **HOLDS**: back on target in position and attitude.
- **POSITION ONLY**: on target in position; attitude not held, but spinning slower than the "lost" rate.
- **DOES NOT HOLD**: off target, without having gone past the "lost" distance.
- **UNSTABLE**: beyond the "lost" distance or the "lost" spin rate.

It is one experiment: one starting attitude, one shove, one duration. A verdict describes that flight, not the
vehicle in general (section 4's caveat is a case where a different starting attitude gives the opposite answer), and
UNSTABLE is defined by the thresholds, so a craft that keeps its position while spinning fast is labelled UNSTABLE
with "position held" in the measurements beside it. Read the measurements.

<!-- BEGIN GENERATED:probe -->
| Vehicle | Mode | Verdict | Measured |
|---|---|---|---|
| Tetrahedron, same spin | Hold position + attitude | UNSTABLE | Started upright and at rest, shoved after 1 s; 11 to 15 s after the shove: position not held (up to 3.00 m off), attitude not held (up to 180° off), spin up to 81.4 rad/s (81.4 in the 4 s before, 81.4 at the end). |
| Tetrahedron, same spin | Hold position only | UNSTABLE | Started upright and at rest, shoved after 1 s; 11 to 15 s after the shove: position held (up to 0.02 m off), attitude not held (up to 180° off), spin up to 783.8 rad/s (587.6 in the 4 s before, 783.8 at the end). |
| Tetrahedron, same spin | Balance upright | not available | There is no level hover to balance around: the closest the rotors can get to "carry 9.81 N and nothing else" still leaves 0.10 N of force and 0.97 N·m of torque unaccounted for. |
| Tetrahedron, same spin, all one-way | Hold position + attitude | UNSTABLE | Started upright and at rest, shoved after 1 s; 11 to 15 s after the shove: position not held (up to 3.00 m off), attitude not held (up to 180° off), spin up to 81.4 rad/s (81.4 in the 4 s before, 81.4 at the end). |
| Tetrahedron, same spin, all one-way | Hold position only | UNSTABLE | Started upright and at rest, shoved after 1 s; 11 to 15 s after the shove: position held (up to 0.02 m off), attitude not held (up to 180° off), spin up to 783.8 rad/s (587.6 in the 4 s before, 783.8 at the end). |
| Tetrahedron, same spin, all one-way | Balance upright | not available | There is no level hover to balance around: the closest the rotors can get to "carry 9.81 N and nothing else" still leaves 0.10 N of force and 0.97 N·m of torque unaccounted for. |
| Tetrahedron, mixed spin | Hold position + attitude | UNSTABLE | Started upright and at rest, shoved after 1 s; 11 to 15 s after the shove: position not held (up to 1.46 m off), attitude not held (up to 180° off), spin up to 21.7 rad/s (23.8 in the 4 s before, 10.5 at the end). |
| Tetrahedron, mixed spin | Hold position only | UNSTABLE | Started upright and at rest, shoved after 1 s; 11 to 15 s after the shove: position held (up to 0.01 m off), attitude not held (up to 180° off), spin up to 32.2 rad/s (29.1 in the 4 s before, 30.2 at the end). |
| Tetrahedron, mixed spin | Balance upright | HOLDS | Started upright and at rest, shoved after 1 s; 11 to 15 s after the shove: position held (up to 0.00 m off), attitude held (up to 0° off), spin up to 0.0 rad/s (0.0 in the 4 s before, 0.0 at the end). |
| Tetrahedron, mixed spin, all one-way | Hold position + attitude | UNSTABLE | Started upright and at rest, shoved after 1 s; 11 to 15 s after the shove: position not held (up to 3.15 m off), attitude not held (up to 180° off), spin up to 90.3 rad/s (90.2 in the 4 s before, 90.3 at the end). |
| Tetrahedron, mixed spin, all one-way | Hold position only | UNSTABLE | Started upright and at rest, shoved after 1 s; 11 to 15 s after the shove: position held (up to 0.04 m off), attitude not held (up to 180° off), spin up to 798.0 rad/s (600.1 in the 4 s before, 798.0 at the end). |
| Tetrahedron, mixed spin, all one-way | Balance upright | not available | There is no level hover to balance around: the closest the rotors can get to "carry 9.81 N and nothing else" still leaves 0.10 N of force and 0.97 N·m of torque unaccounted for. |
| Cube, face-normal rotors | Hold position + attitude | HOLDS | Started upright and at rest, shoved after 1 s; 11 to 15 s after the shove: position held (up to 0.00 m off), attitude held (up to 0° off), spin up to 0.0 rad/s (0.0 in the 4 s before, 0.0 at the end). |
| Cube, face-normal rotors | Hold position only | POSITION ONLY | Started upright and at rest, shoved after 1 s; 11 to 15 s after the shove: position held (up to 0.00 m off), attitude not held (up to 180° off), spin up to 2.3 rad/s (2.3 in the 4 s before, 2.3 at the end). |
| Cube, face-normal rotors | Balance upright | HOLDS | Started upright and at rest, shoved after 1 s; 11 to 15 s after the shove: position held (up to 0.00 m off), attitude held (up to 0° off), spin up to 0.0 rad/s (0.0 in the 4 s before, 0.0 at the end). |
| Cube, face-normal rotors, all one-way | Hold position + attitude | UNSTABLE | Started upright and at rest, shoved after 1 s; 11 to 15 s after the shove: position not held (up to 2.98 m off), attitude not held (up to 180° off), spin up to 90.0 rad/s (90.0 in the 4 s before, 90.0 at the end). |
| Cube, face-normal rotors, all one-way | Hold position only | UNSTABLE | Started upright and at rest, shoved after 1 s; 11 to 15 s after the shove: position held (up to 0.02 m off), attitude not held (up to 180° off), spin up to 783.9 rad/s (587.7 in the 4 s before, 783.9 at the end). |
| Cube, face-normal rotors, all one-way | Balance upright | not available | There is no level hover to balance around: the closest the rotors can get to "carry 9.81 N and nothing else" still leaves 0.10 N of force and 0.97 N·m of torque unaccounted for. |
| Cube, face-tangent rotors | Hold position + attitude | HOLDS | Started upright and at rest, shoved after 1 s; 11 to 15 s after the shove: position held (up to 0.00 m off), attitude held (up to 0° off), spin up to 0.0 rad/s (0.0 in the 4 s before, 0.0 at the end). |
| Cube, face-tangent rotors | Hold position only | POSITION ONLY | Started upright and at rest, shoved after 1 s; 11 to 15 s after the shove: position held (up to 0.00 m off), attitude not held (up to 180° off), spin up to 2.3 rad/s (2.3 in the 4 s before, 2.3 at the end). |
| Cube, face-tangent rotors | Balance upright | HOLDS | Started upright and at rest, shoved after 1 s; 11 to 15 s after the shove: position held (up to 0.00 m off), attitude held (up to 0° off), spin up to 0.0 rad/s (0.0 in the 4 s before, 0.0 at the end). |
| Cube, face-tangent rotors, all one-way | Hold position + attitude | UNSTABLE | Started upright and at rest, shoved after 1 s; 11 to 15 s after the shove: position not held (up to 22.63 m off), attitude not held (up to 144° off), spin up to 0.3 rad/s (0.3 in the 4 s before, 0.2 at the end). |
| Cube, face-tangent rotors, all one-way | Hold position only | UNSTABLE | Started upright and at rest, shoved after 1 s; 11 to 15 s after the shove: position not held (up to 110.61 m off), attitude not held (up to 180° off), spin up to 2.3 rad/s (2.3 in the 4 s before, 2.3 at the end). |
| Cube, face-tangent rotors, all one-way | Balance upright | not available | Level hover exists but leaves no room to correct: it cannot be held with every rotor at least 0.2% of its range away from its limits (rotor −x would sit at 0.00 N in a range of 0 to 15 N). |
| Ring, tilted rotors | Hold position + attitude | HOLDS | Started upright and at rest, shoved after 1 s; 11 to 15 s after the shove: position held (up to 0.00 m off), attitude held (up to 0° off), spin up to 0.0 rad/s (0.0 in the 4 s before, 0.0 at the end). |
| Ring, tilted rotors | Hold position only | POSITION ONLY | Started upright and at rest, shoved after 1 s; 11 to 15 s after the shove: position held (up to 0.00 m off), attitude not held (up to 180° off), spin up to 2.3 rad/s (2.3 in the 4 s before, 2.3 at the end). |
| Ring, tilted rotors | Balance upright | HOLDS | Started upright and at rest, shoved after 1 s; 11 to 15 s after the shove: position held (up to 0.00 m off), attitude held (up to 0° off), spin up to 0.0 rad/s (0.0 in the 4 s before, 0.0 at the end). |
| Ring, tilted rotors, all reversible | Hold position + attitude | HOLDS | Started upright and at rest, shoved after 1 s; 11 to 15 s after the shove: position held (up to 0.00 m off), attitude held (up to 0° off), spin up to 0.0 rad/s (0.0 in the 4 s before, 0.0 at the end). |
| Ring, tilted rotors, all reversible | Hold position only | POSITION ONLY | Started upright and at rest, shoved after 1 s; 11 to 15 s after the shove: position held (up to 0.00 m off), attitude not held (up to 180° off), spin up to 2.3 rad/s (2.3 in the 4 s before, 2.3 at the end). |
| Ring, tilted rotors, all reversible | Balance upright | HOLDS | Started upright and at rest, shoved after 1 s; 11 to 15 s after the shove: position held (up to 0.00 m off), attitude held (up to 0° off), spin up to 0.0 rad/s (0.0 in the 4 s before, 0.0 at the end). |
| Cube, corner rotors | Hold position + attitude | HOLDS | Started upright and at rest, shoved after 1 s; 11 to 15 s after the shove: position held (up to 0.00 m off), attitude held (up to 0° off), spin up to 0.0 rad/s (0.0 in the 4 s before, 0.0 at the end). |
| Cube, corner rotors | Hold position only | POSITION ONLY | Started upright and at rest, shoved after 1 s; 11 to 15 s after the shove: position held (up to 0.00 m off), attitude not held (up to 180° off), spin up to 2.3 rad/s (2.3 in the 4 s before, 2.3 at the end). |
| Cube, corner rotors | Balance upright | HOLDS | Started upright and at rest, shoved after 1 s; 11 to 15 s after the shove: position held (up to 0.00 m off), attitude held (up to 0° off), spin up to 0.0 rad/s (0.0 in the 4 s before, 0.0 at the end). |
| Cube, corner rotors, all reversible | Hold position + attitude | HOLDS | Started upright and at rest, shoved after 1 s; 11 to 15 s after the shove: position held (up to 0.00 m off), attitude held (up to 0° off), spin up to 0.0 rad/s (0.0 in the 4 s before, 0.0 at the end). |
| Cube, corner rotors, all reversible | Hold position only | POSITION ONLY | Started upright and at rest, shoved after 1 s; 11 to 15 s after the shove: position held (up to 0.00 m off), attitude not held (up to 180° off), spin up to 2.3 rad/s (2.3 in the 4 s before, 2.3 at the end). |
| Cube, corner rotors, all reversible | Balance upright | HOLDS | Started upright and at rest, shoved after 1 s; 11 to 15 s after the shove: position held (up to 0.00 m off), attitude held (up to 0° off), spin up to 0.0 rad/s (0.0 in the 4 s before, 0.0 at the end). |
<!-- END GENERATED -->

Once the mixed-spin tetrahedron is tumbling its trajectory is very sensitive to small changes, so the numbers on
its hold-mode rows move whenever the code or the step size does.

## 8. Every vehicle

<!-- BEGIN GENERATED:vehicles -->
### Tetrahedron, same spin

The original idea: a rotor at each vertex of a tetrahedron, thrusting straight out from the centre, every rotor built with the same handedness.

| Rotor | Position r (m) | Thrust axis n | Spin s | Reversible |
|---|---|---|---|---|
| V1 | (1.000, 1.000, 1.000) | (0.577, 0.577, 0.577) | +1 | yes |
| V2 | (1.000, -1.000, -1.000) | (0.577, -0.577, -0.577) | +1 | yes |
| V3 | (-1.000, 1.000, -1.000) | (-0.577, 0.577, -0.577) | +1 | yes |
| V4 | (-1.000, -1.000, 1.000) | (-0.577, -0.577, 0.577) | +1 | yes |

Allocation matrix A (columns in rotor order; κ = 0.1 m):

```
Fx  [   0.577   0.577  -0.577  -0.577 ]
Fy  [   0.577  -0.577   0.577  -0.577 ]
Fz  [   0.577  -0.577  -0.577   0.577 ]
τx  [   0.058   0.058  -0.058  -0.058 ]
τy  [   0.058  -0.058   0.058  -0.058 ]
τz  [   0.058  -0.058  -0.058   0.058 ]
```

- Rank: 3
- Singular values (torque rows divided by 1 m): 1.1605, 1.1605, 1.1605, 0.0000, 0.0000, 0.0000
- Condition number: ∞
- Wrench combinations fixed at zero (left null space): `0.100·Fx − 0.995·τx = 0`, `0.100·Fy − 0.995·τy = 0`, `0.100·Fz − 0.995·τz = 0`
- Single components it can produce alone: none

> 4 rotors, all reversible. That is fewer than the 6 components of force and torque a rigid body has, so they cannot set all 6 independently at any instant, whatever the controller.
> The allocation matrix has rank 3: the rotors produce only 3 independent combinations of force and torque. 3 combinations are fixed at zero whatever the commands.
> It has no resting point upright or in any of the 200 other orientations sampled: carrying its weight always leaves some force or torque over.

With **all one-way** rotors instead:

> 4 rotors, all one-way. That is fewer than the 6 components of force and torque a rigid body has, so they cannot set all 6 independently at any instant, whatever the controller.
> The allocation matrix has rank 3: the rotors produce only 3 independent combinations of force and torque. 3 combinations are fixed at zero whatever the commands.
> It has no resting point upright or in any of the 200 other orientations sampled: carrying its weight always leaves some force or torque over.

### Tetrahedron, mixed spin

The same tetrahedron with half of its rotors built with the opposite handedness.

| Rotor | Position r (m) | Thrust axis n | Spin s | Reversible |
|---|---|---|---|---|
| V1 | (1.000, 1.000, 1.000) | (0.577, 0.577, 0.577) | +1 | yes |
| V2 | (1.000, -1.000, -1.000) | (0.577, -0.577, -0.577) | −1 | yes |
| V3 | (-1.000, 1.000, -1.000) | (-0.577, 0.577, -0.577) | −1 | yes |
| V4 | (-1.000, -1.000, 1.000) | (-0.577, -0.577, 0.577) | +1 | yes |

Allocation matrix A (columns in rotor order; κ = 0.1 m):

```
Fx  [   0.577   0.577  -0.577  -0.577 ]
Fy  [   0.577  -0.577   0.577  -0.577 ]
Fz  [   0.577  -0.577  -0.577   0.577 ]
τx  [   0.058  -0.058   0.058  -0.058 ]
τy  [   0.058   0.058  -0.058  -0.058 ]
τz  [   0.058   0.058   0.058   0.058 ]
```

- Rank: 4
- Singular values (torque rows divided by 1 m): 1.1605, 1.1605, 1.1547, 0.1155, 0.0000, 0.0000
- Condition number: ∞
- Wrench combinations fixed at zero (left null space): `0.100·Fx − 0.995·τy = 0`, `0.100·Fy − 0.995·τx = 0`
- Single components it can produce alone: ±Fz, ±τz

> 4 rotors, all reversible. That is fewer than the 6 components of force and torque a rigid body has, so they cannot set all 6 independently at any instant, whatever the controller.
> The allocation matrix has rank 4: the rotors produce only 4 independent combinations of force and torque. 2 combinations are fixed at zero whatever the commands.
> Upright, it has a resting point: rotor commands that carry its weight and leave no other force or torque. It has none in the 200 other orientations sampled, so it cannot sit still at whatever tilt is chosen. Whether it can be kept at a resting point is up to the controller, not the matrix: try the balance controller.

With **all one-way** rotors instead:

> 4 rotors, all one-way. That is fewer than the 6 components of force and torque a rigid body has, so they cannot set all 6 independently at any instant, whatever the controller.
> The allocation matrix has rank 4: the rotors produce only 4 independent combinations of force and torque. 2 combinations are fixed at zero whatever the commands.
> It has no resting point upright or in any of the 200 other orientations sampled: carrying its weight always leaves some force or torque over.

### Cube, face-normal rotors

A rotor in the middle of each face of a cube, thrusting straight out through the face, like the tetrahedron's radial rotors. Every thrust line passes through the centre, so there are no lever arms: any torque has to come from rotor reaction. Opposite rotors have opposite handedness.

| Rotor | Position r (m) | Thrust axis n | Spin s | Reversible |
|---|---|---|---|---|
| +x | (1.000, 0.000, 0.000) | (1.000, 0.000, 0.000) | +1 | yes |
| −x | (-1.000, 0.000, 0.000) | (-1.000, 0.000, 0.000) | −1 | yes |
| +y | (0.000, 1.000, 0.000) | (0.000, 1.000, 0.000) | +1 | yes |
| −y | (0.000, -1.000, 0.000) | (0.000, -1.000, 0.000) | −1 | yes |
| +z | (0.000, 0.000, 1.000) | (0.000, 0.000, 1.000) | +1 | yes |
| −z | (0.000, 0.000, -1.000) | (0.000, 0.000, -1.000) | −1 | yes |

Allocation matrix A (columns in rotor order; κ = 0.1 m):

```
Fx  [   1.000  -1.000   0.000   0.000   0.000   0.000 ]
Fy  [   0.000   0.000   1.000  -1.000   0.000   0.000 ]
Fz  [   0.000   0.000   0.000   0.000   1.000  -1.000 ]
τx  [   0.100   0.100   0.000   0.000   0.000   0.000 ]
τy  [   0.000   0.000   0.100   0.100   0.000   0.000 ]
τz  [   0.000   0.000   0.000   0.000   0.100   0.100 ]
```

- Rank: 6
- Singular values (torque rows divided by 1 m): 1.4142, 1.4142, 1.4142, 0.1414, 0.1414, 0.1414
- Condition number: 10.00
- Wrench combinations fixed at zero (left null space): none
- Single components it can produce alone: ±Fx, ±Fy, ±Fz, ±τx, ±τy, ±τz

> 6 rotors, all reversible. That is enough in number to set all 6 components of force and torque independently, if they are arranged to be independent.
> The allocation matrix has rank 6: the rotors' contributions are independent in all 6 directions (condition number 10.00; 1 would mean every direction is equally cheap in rotor effort).
> Because the rotors reverse, every force-and-torque direction is reachable in both senses.
> In all 200 orientations sampled it can carry its weight with at least 5% of it to spare in every direction, inside its thrust limits.

With **all one-way** rotors instead:

> 6 rotors, all one-way. That is enough in number to set all 6 components of force and torque independently, if they are arranged to be independent.
> The allocation matrix has rank 6: the rotors' contributions are independent in all 6 directions (condition number 10.00; 1 would mean every direction is equally cheap in rotor effort).
> But 6 of the rotors only push one way, and that is not enough to reach every direction: the reachable wrenches form a cone, not the whole space (for example it cannot produce Fx alone in either sense, Fy alone in either sense, Fz alone in either sense).
> It can carry its weight with 5% of it to spare in every direction in none of the 200 orientations sampled; upright is not one of them.

### Cube, face-tangent rotors

A rotor in the middle of each face of a cube, turned on its side so that it thrusts along the face. Opposite rotors thrust the same way: together they push, against each other they twist with the whole width of the cube as a lever.

| Rotor | Position r (m) | Thrust axis n | Spin s | Reversible |
|---|---|---|---|---|
| +x | (1.000, 0.000, 0.000) | (0.000, 1.000, 0.000) | +1 | yes |
| −x | (-1.000, 0.000, 0.000) | (0.000, 1.000, 0.000) | −1 | yes |
| +y | (0.000, 1.000, 0.000) | (0.000, 0.000, 1.000) | +1 | yes |
| −y | (0.000, -1.000, 0.000) | (0.000, 0.000, 1.000) | −1 | yes |
| +z | (0.000, 0.000, 1.000) | (1.000, 0.000, 0.000) | +1 | yes |
| −z | (0.000, 0.000, -1.000) | (1.000, 0.000, 0.000) | −1 | yes |

Allocation matrix A (columns in rotor order; κ = 0.1 m):

```
Fx  [   0.000   0.000   0.000   0.000   1.000   1.000 ]
Fy  [   1.000   1.000   0.000   0.000   0.000   0.000 ]
Fz  [   0.000   0.000   1.000   1.000   0.000   0.000 ]
τx  [   0.000   0.000   1.000  -1.000   0.100  -0.100 ]
τy  [   0.100  -0.100   0.000   0.000   1.000  -1.000 ]
τz  [   1.000  -1.000   0.100  -0.100   0.000   0.000 ]
```

- Rank: 6
- Singular values (torque rows divided by 1 m): 1.5556, 1.4142, 1.4142, 1.4142, 1.3491, 1.3491
- Condition number: 1.15
- Wrench combinations fixed at zero (left null space): none
- Single components it can produce alone: ±Fx, ±Fy, ±Fz, ±τx, ±τy, ±τz

> 6 rotors, all reversible. That is enough in number to set all 6 components of force and torque independently, if they are arranged to be independent.
> The allocation matrix has rank 6: the rotors' contributions are independent in all 6 directions (condition number 1.15; 1 would mean every direction is equally cheap in rotor effort).
> Because the rotors reverse, every force-and-torque direction is reachable in both senses.
> In all 200 orientations sampled it can carry its weight with at least 5% of it to spare in every direction, inside its thrust limits.

With **all one-way** rotors instead:

> 6 rotors, all one-way. That is enough in number to set all 6 components of force and torque independently, if they are arranged to be independent.
> The allocation matrix has rank 6: the rotors' contributions are independent in all 6 directions (condition number 1.15; 1 would mean every direction is equally cheap in rotor effort).
> But 6 of the rotors only push one way, and that is not enough to reach every direction: the reachable wrenches form a cone, not the whole space (for example it cannot produce −Fx alone, −Fy alone, −Fz alone).
> It can carry its weight with 5% of it to spare in every direction in 21 of the 200 orientations sampled; upright is not one of them. Those are the orientations in which gravity loads every rotor, so each can both add and shed thrust.

### Ring, tilted rotors

Rotors evenly spaced on a ring, each tilted in its own direction. The tilts were found by a numerical search for a layout that does not need its rotors to reverse (scripts/design-search.ts).

| Rotor | Position r (m) | Thrust axis n | Spin s | Reversible |
|---|---|---|---|---|
| R1 | (1.000, 0.000, 0.000) | (0.513, -0.857, 0.053) | +1 | no |
| R2 | (0.623, 0.782, 0.000) | (-0.377, -0.033, 0.926) | −1 | no |
| R3 | (-0.223, 0.975, 0.000) | (-0.662, -0.506, -0.553) | +1 | no |
| R4 | (-0.901, 0.434, 0.000) | (-0.073, 0.834, -0.548) | −1 | no |
| R5 | (-0.901, -0.434, 0.000) | (-0.457, 0.218, 0.862) | +1 | no |
| R6 | (-0.223, -0.975, 0.000) | (0.948, 0.197, 0.249) | −1 | no |
| R7 | (0.623, -0.782, 0.000) | (0.107, 0.148, -0.983) | +1 | no |

Allocation matrix A (columns in rotor order; κ = 0.1 m):

```
Fx  [   0.513  -0.377  -0.662  -0.073  -0.457   0.948   0.107 ]
Fy  [  -0.857  -0.033  -0.506   0.834   0.218   0.197   0.148 ]
Fz  [   0.053   0.926  -0.553  -0.548   0.862   0.249  -0.983 ]
τx  [   0.051   0.761  -0.606  -0.230  -0.420  -0.337   0.779 ]
τy  [  -0.138  -0.574  -0.174  -0.577   0.799   0.036   0.628 ]
τz  [  -0.852   0.181   0.702  -0.664  -0.309   0.856   0.078 ]
```

- Rank: 6
- Singular values (torque rows divided by 1 m): 1.8118, 1.6289, 1.4235, 1.3324, 1.3226, 1.2976
- Condition number: 1.40
- Wrench combinations fixed at zero (left null space): none
- Single components it can produce alone: ±Fx, ±Fy, ±Fz, ±τx, ±τy, ±τz

> 7 rotors, all one-way. That is enough in number to set all 6 components of force and torque independently, if they are arranged to be independent.
> The allocation matrix has rank 6: the rotors' contributions are independent in all 6 directions (condition number 1.40; 1 would mean every direction is equally cheap in rotor effort).
> Even though the rotors only push one way, every force-and-torque direction is reachable: the rotors can all push against each other at once with no net effect, and steer by easing off.
> In all 200 orientations sampled it can carry its weight with at least 5% of it to spare in every direction, inside its thrust limits.

With **all reversible** rotors instead:

> 7 rotors, all reversible. That is enough in number to set all 6 components of force and torque independently, if they are arranged to be independent.
> The allocation matrix has rank 6: the rotors' contributions are independent in all 6 directions (condition number 1.40; 1 would mean every direction is equally cheap in rotor effort).
> Because the rotors reverse, every force-and-torque direction is reachable in both senses.
> In all 200 orientations sampled it can carry its weight with at least 5% of it to spare in every direction, inside its thrust limits.

### Cube, corner rotors

A rotor at each corner of a cube, thrusting along a face diagonal, square to the line from the centre to its corner. Also found by a search for a layout that does not need its rotors to reverse.

| Rotor | Position r (m) | Thrust axis n | Spin s | Reversible |
|---|---|---|---|---|
| C1 | (-1.000, -1.000, -1.000) | (0.000, 0.707, -0.707) | −1 | no |
| C2 | (-1.000, -1.000, 1.000) | (0.000, -0.707, -0.707) | +1 | no |
| C3 | (-1.000, 1.000, -1.000) | (-0.707, 0.000, 0.707) | +1 | no |
| C4 | (-1.000, 1.000, 1.000) | (0.707, 0.000, 0.707) | −1 | no |
| C5 | (1.000, -1.000, -1.000) | (0.707, 0.000, 0.707) | +1 | no |
| C6 | (1.000, -1.000, 1.000) | (-0.707, 0.000, 0.707) | −1 | no |
| C7 | (1.000, 1.000, -1.000) | (0.000, -0.707, -0.707) | −1 | no |
| C8 | (1.000, 1.000, 1.000) | (0.000, 0.707, -0.707) | +1 | no |

Allocation matrix A (columns in rotor order; κ = 0.1 m):

```
Fx  [   0.000   0.000  -0.707   0.707   0.707  -0.707   0.000   0.000 ]
Fy  [   0.707  -0.707   0.000   0.000   0.000   0.000  -0.707   0.707 ]
Fz  [  -0.707  -0.707   0.707   0.707   0.707   0.707  -0.707  -0.707 ]
τx  [   1.414   1.414   0.636   0.636  -0.636  -0.636  -1.414  -1.414 ]
τy  [  -0.778  -0.778   1.414   1.414  -1.414  -1.414   0.778   0.778 ]
τz  [  -0.636   0.636   0.778  -0.778   0.778  -0.778  -0.636   0.636 ]
```

- Rank: 6
- Singular values (torque rows divided by 1 m): 3.3037, 3.0209, 2.0100, 2.0000, 1.4142, 1.4142
- Condition number: 2.34
- Wrench combinations fixed at zero (left null space): none
- Single components it can produce alone: ±Fx, ±Fy, ±Fz, ±τx, ±τy, ±τz

> 8 rotors, all one-way. That is enough in number to set all 6 components of force and torque independently, if they are arranged to be independent.
> The allocation matrix has rank 6: the rotors' contributions are independent in all 6 directions (condition number 2.34; 1 would mean every direction is equally cheap in rotor effort).
> Even though the rotors only push one way, every force-and-torque direction is reachable: the rotors can all push against each other at once with no net effect, and steer by easing off.
> In all 200 orientations sampled it can carry its weight with at least 5% of it to spare in every direction, inside its thrust limits.

With **all reversible** rotors instead:

> 8 rotors, all reversible. That is enough in number to set all 6 components of force and torque independently, if they are arranged to be independent.
> The allocation matrix has rank 6: the rotors' contributions are independent in all 6 directions (condition number 2.34; 1 would mean every direction is equally cheap in rotor effort).
> Because the rotors reverse, every force-and-torque direction is reachable in both senses.
> In all 200 orientations sampled it can carry its weight with at least 5% of it to spare in every direction, inside its thrust limits.

<!-- END GENERATED -->
