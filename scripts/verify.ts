/**
 * Headless behaviour check. No browser, no rendering: the same Simulation
 * class the page uses, driven from a script. It prints what each vehicle
 * does; read the numbers. It exits with an error only if the allocator
 * check (section 7), a known-bad case (section 9) or one of the
 * theory-versus-flight expectations (section 10) fails.
 *
 *   npm run verify
 */
import { CONFIGS, findConfig } from '../src/vehicle/configs';
import { ALLOCATION_RIDGE, analyseAllocation, Allocator, GRAVITY, WRENCH_LABELS } from '../src/vehicle/allocation';
import { applyRotorOverride, ROTOR_OVERRIDES, VehicleConfig } from '../src/vehicle/types';
import { MODES, NO_INPUT, PilotInput, Simulation, TIME_STEP } from '../src/sim/Simulation';
import { designBalance } from '../src/sim/balance';
import { PROBE, runProbe, VERDICT_LABEL } from '../src/sim/probe';
import { boundedGradient, matVec, norm, prepareBoundedLeastSquares, pseudoSolve, solveBoundedDetailed, solveBoundedLeastSquares, svd } from '../src/math/linalg';
import { Quaternion } from '../src/math/quaternion';
import { Vector3 } from '../src/math/vector3';

let failures = 0;
const deg = (r: number) => (r * 180) / Math.PI;
const n = (x: number, w = 8, d = 3) => x.toFixed(d).padStart(w);
const need = (id: string): VehicleConfig => {
    const c = findConfig(id);
    if (!c) throw new Error(`no config ${id}`);
    return c;
};
const variants = (base: VehicleConfig) => ROTOR_OVERRIDES
    .map(o => ({ label: o.label, config: applyRotorOverride(base, o.id), id: o.id }))
    .filter(v => v.id === 'as-designed' || v.config.rotors.some((r, i) => r.reversible !== base.rotors[i].reversible));

function section(title: string): void {
    console.log(`\n${'='.repeat(100)}\n${title}\n${'='.repeat(100)}`);
}

// ------------------------------------------------------------------ 1. shove
section(`1. HOVER, THEN A SHOVE
Each craft starts upright at the start point. At t=${PROBE.kickTime} s it gets dv=(${PROBE.kickVelocity}) m/s, dω=(${PROBE.kickSpin}) rad/s.
Columns are the WORST values over a window: pos = distance from target (m), att = angle off target attitude (deg),
spin = |ω| (rad/s). short = largest part of a requested wrench the rotors did not deliver.
limit/zero/floor = steps (of the total) with a rotor on a thrust limit / a one-way rotor at zero / the craft on the floor.`);
for (const base of CONFIGS) {
    for (const v of variants(base)) {
        const a = analyseAllocation(v.config);
        const balance = designBalance(v.config);
        console.log(`\n${v.config.name} [${v.label}]: ${a.rotorCount} rotors (${a.oneWayCount} one-way), rank ${a.rank}, every wrench direction reachable: ${a.omnidirectional}`);
        for (const mode of MODES) {
            if (mode.id === 'manual') continue;
            if (mode.id === 'balance' && !balance.available) {
                console.log(`  ${mode.name.padEnd(25)} not available: ${balance.reason}`);
                continue;
            }
            const r = runProbe(v.config, mode.id, balance);
            const w = (x: typeof r.final) => `t=${x.from}-${x.to}s pos${n(x.positionError)} att${n(deg(x.attitudeError), 6, 1)} spin${n(x.spinRate, 8, 2)}`;
            console.log(`  ${mode.name.padEnd(25)} ${VERDICT_LABEL[r.verdict].padEnd(13)} ${w(r.earlier)} | ${w(r.final)} | short${n(r.peakWrenchShortfall, 8, 3)} limit ${r.stepsAtThrustLimit} zero ${r.stepsAtZero} floor ${r.stepsOnFloor} of ${r.steps}`);
        }
    }
}

// ------------------------------------------------------- 2. tilted hover hold
section(`2. HOLD A TILTED ATTITUDE
Target: stay at the start point, pitched 30° nose-up and rolled 20°. A craft with six independent wrench
directions can do this; one without cannot hold both. Values at t = 2, 5, 10 s.`);
for (const base of CONFIGS) {
    const sim = new Simulation(base, 'hold');
    sim.targetOrientation = Quaternion.fromEuler((20 * Math.PI) / 180, (-30 * Math.PI) / 180, 0);
    const out: string[] = [];
    for (let i = 1; i <= 10000; i++) {
        sim.step();
        if (i === 2000 || i === 5000 || i === 10000) out.push(`t=${(i * TIME_STEP).toFixed(0)}s pos${n(sim.positionError())} att${n(deg(sim.attitudeError()), 7, 2)}° spin${n(sim.spinRate(), 8, 2)}`);
    }
    console.log(`  ${base.name.padEnd(28)} ${out.join(' | ')}`);
}
console.log('\nThe same request in "balance upright" on the mixed-spin tetrahedron. That mode ignores the target\'s pitch and roll,');
console.log('so "att" here is still measured against the tilted target: it stays level and on station, and off the requested attitude by the tilt.');
{
    const sim = new Simulation(need('tetra-alternating'), 'balance');
    sim.targetOrientation = Quaternion.fromEuler((20 * Math.PI) / 180, (-30 * Math.PI) / 180, 0);
    const out: string[] = [];
    for (let i = 1; i <= 10000; i++) {
        sim.step();
        if (i === 2000 || i === 5000 || i === 10000) out.push(`t=${(i * TIME_STEP).toFixed(0)}s pos${n(sim.positionError())} att${n(deg(sim.attitudeError()), 7, 2)}° spin${n(sim.spinRate(), 8, 2)}`);
    }
    console.log(`  ${'Tetrahedron, mixed spin'.padEnd(28)} ${out.join(' | ')}`);
}

// -------------------------------------------------------------- 3. fly a path
section(`3. FLY IT
Scripted keys, 1 s each: forward, left, up, yaw left, pitch up, roll right, forward, then hands off for 4 s.
"target" is where the keys have moved the target; the craft should end on it.`);
const script: Partial<PilotInput>[] = [
    { forward: 1 }, { left: 1 }, { up: 1 }, { yaw: 1 }, { pitch: 1 }, { roll: 1 }, { forward: 1 },
];
for (const base of CONFIGS) {
    const sim = new Simulation(base, 'hold');
    let worst = 0;
    for (let i = 0; i < 11000; i++) {
        const phase = Math.floor(i / 1000);
        sim.step({ ...NO_INPUT, ...(script[phase] || {}) });
        if (i < 7000) worst = Math.max(worst, sim.positionError());
    }
    const t = sim.targetPosition, p = sim.position;
    console.log(`  ${base.name.padEnd(28)} target (${n(t.x, 6, 2)},${n(t.y, 6, 2)},${n(t.z, 6, 2)}) craft (${n(p.x, 6, 2)},${n(p.y, 6, 2)},${n(p.z, 6, 2)})` +
        ` end pos err${n(sim.positionError())} att err${n(deg(sim.attitudeError()), 7, 2)}° | worst lag while flying${n(worst)} m`);
}
console.log('\nMixed-spin tetrahedron in "balance upright", keys that mode can honour (1 s each: forward, left, up, yaw left, forward), then 6 s hands off:');
{
    const sim = new Simulation(need('tetra-alternating'), 'balance');
    const keys: Partial<PilotInput>[] = [{ forward: 1 }, { left: 1 }, { up: 1 }, { yaw: 1 }, { forward: 1 }];
    let worst = 0, worstTilt = 0;
    for (let i = 0; i < 11000; i++) {
        sim.step({ ...NO_INPUT, ...(keys[Math.floor(i / 1000)] || {}) });
        worst = Math.max(worst, sim.positionError());
        const q = sim.orientation;
        worstTilt = Math.max(worstTilt, Math.acos(Math.max(-1, Math.min(1, 1 - 2 * (q.x * q.x + q.y * q.y)))));
    }
    const t = sim.targetPosition, p = sim.position;
    console.log(`  target (${n(t.x, 6, 2)},${n(t.y, 6, 2)},${n(t.z, 6, 2)}) craft (${n(p.x, 6, 2)},${n(p.y, 6, 2)},${n(p.z, 6, 2)}) end pos err${n(sim.positionError())} att err${n(deg(sim.attitudeError()), 7, 2)}° | worst lag${n(worst)} m, worst lean${n(deg(worstTilt), 6, 1)}°`);
}

// ------------------------------------------- 4. the tetrahedron's spin-up law
section(`4. THEORY CHECK: same-spin tetrahedron spins up at κ·m·g/I
Every column of its allocation matrix is [n; κn], so torque = κ × force, always. Holding its own weight
therefore costs a torque κ·m·g about the vertical, with nothing to oppose it.`);
{
    const c = need('tetra-same');
    const sim = new Simulation(c, 'position');
    const rate = (c.torqueRatio * c.mass * GRAVITY) / c.inertia[2];
    console.log(`  predicted angular acceleration κ·m·g/I = ${rate.toFixed(3)} rad/s²`);
    for (let i = 1; i <= 20000; i++) {
        sim.step();
        if (i % 4000 === 0) console.log(`  t=${(i * TIME_STEP).toFixed(0).padStart(2)}s  spin measured${n(sim.spinRate(), 9, 2)}  predicted${n(rate * sim.time, 9, 2)} rad/s   pos err${n(sim.positionError())} m`);
    }
    const w = sim.achievedWrench;
    console.log(`  last wrench: force (${w.slice(0, 3).map(x => x.toFixed(3))}) N, torque (${w.slice(3).map(x => x.toFixed(4))}) N·m, torque/force ratio ${(norm(w.slice(3)) / norm(w.slice(0, 3))).toFixed(4)} (κ = ${c.torqueRatio})`);
}

// ------------------------------------- 5. mixed-spin tetra: pendulum, inverted
section(`5. THEORY CHECK: mixed-spin tetrahedron, pitch is a pendulum and roll is an inverted one
Its rank-4 column space couples Fx with τy and Fy with τx (ratio κ). Carrying its weight while tilted by a
small angle gives a restoring torque in pitch and an overturning one in roll, both of stiffness κ·m·g:
pitch should oscillate at λ, roll should grow like exp(λ·t), λ = sqrt(κ·m·g/(I·(1+κ²))).`);
{
    const c = need('tetra-alternating');
    const rate = Math.sqrt((c.torqueRatio * c.mass * GRAVITY) / (c.inertia[0] * (1 + c.torqueRatio ** 2)));
    console.log(`  predicted λ = sqrt(κ·m·g/(I·(1+κ²))) = ${rate.toFixed(3)} 1/s  (pendulum period ${((2 * Math.PI) / rate).toFixed(3)} s)`);
    console.log('  This prediction freezes the position loop. With it running, pitch is not exactly neutral; the last line measures that.');
    for (const axis of ['pitch', 'roll'] as const) {
        const sim = new Simulation(c, 'position');
        const tilt = 0.001;
        sim.orientation = axis === 'pitch' ? Quaternion.fromEuler(0, tilt, 0) : Quaternion.fromEuler(tilt, 0, 0);
        const samples: string[] = [];
        let crossings: number[] = [];
        let previous = tilt;
        let logAt: [number, number][] = [];
        for (let i = 1; i <= 1500; i++) {
            sim.step();
            const q = sim.orientation;
            const angle = 2 * (axis === 'pitch' ? q.y : q.x);
            if (previous > 0 && angle <= 0 || previous < 0 && angle >= 0) crossings.push(sim.time);
            previous = angle;
            if (i % 250 === 0) { samples.push(`t=${sim.time.toFixed(2)}s ${angle.toExponential(2)}`); logAt.push([sim.time, Math.abs(angle)]); }
        }
        console.log(`  ${axis.padEnd(5)} tilt (rad): ${samples.join('  ')}`);
        if (axis === 'pitch' && crossings.length >= 3) {
            console.log(`        zero crossings at ${crossings.slice(0, 4).map(t => t.toFixed(3)).join(', ')} s -> period ${(crossings[2] - crossings[0]).toFixed(3)} s`);
        }
        if (axis === 'roll') {
            // Fit while the tilt is still small; after that it is tumbling, not growing exponentially.
            const [t0, a0] = logAt[0], [t1, a1] = logAt[2];
            console.log(`        growth rate from t=${t0.toFixed(2)} to ${t1.toFixed(2)} s: ${(Math.log(a1 / a0) / (t1 - t0)).toFixed(3)} 1/s`);
        }
    }
    // Pitch envelope with roll held exactly at zero by symmetry: peak |pitch| over successive 2 s windows.
    const sim = new Simulation(c, 'position');
    sim.orientation = Quaternion.fromEuler(0, 0.001, 0);
    const peaks: number[] = [];
    let peak = 0;
    for (let i = 1; i <= 8000; i++) {
        sim.step();
        peak = Math.max(peak, Math.abs(2 * sim.orientation.y));
        if (i % 2000 === 0) { peaks.push(peak); peak = 0; }
    }
    console.log(`  pitch-only start, peak |pitch| in successive 2 s windows (rad): ${peaks.map(x => x.toExponential(3)).join(', ')}`);
    console.log(`        envelope growth rate over the first two windows ${(Math.log(peaks[1] / peaks[0]) / 2).toFixed(4)} 1/s: slowly growing, not neutral.`);
    console.log('        (Later windows grow faster because rounding has seeded the roll instability, which then takes over.)');
}

// ----------------------------------- 6. what the rotors could not deliver
section(`6. THEORY CHECK: what a craft fails to deliver is what no command can produce
One step of "hold" from a displaced, tilted, moving state. shortfall = requested − delivered.
"inside reachable space" is the part of the shortfall lying in the column space of A: zero means the
rotors delivered everything they could and missed only what no rotor command can produce.`);
for (const base of CONFIGS) {
    const sim = new Simulation(base, 'hold');
    sim.position.set(0.3, -0.2, 3.1);
    sim.orientation = Quaternion.fromEuler(0.2, -0.1, 0.3);
    sim.velocity.set(0.1, 0.2, -0.1);
    sim.angularVelocity.set(0.2, -0.3, 0.1);
    sim.step();
    const short = sim.requestedWrench.map((x, i) => x - sim.achievedWrench[i]);
    const { range } = svd(sim.allocator.A);
    const inside = range.map(b => b.reduce((s, x, i) => s + x * short[i], 0));
    console.log(`  ${base.name.padEnd(28)} requested [${sim.requestedWrench.map(x => n(x, 7, 2)).join('')} ]  shortfall${n(norm(short), 8, 4)}  inside reachable space${n(norm(inside), 9, 5)}  rotor on a limit: ${sim.allocator.limitState(sim.commands).some(s => s === 'max' || s === 'min')}, one-way rotor at zero: ${sim.allocator.limitState(sim.commands).some(s => s === 'floor')}`);
}

// ------------------------------------------------------- 7. allocator check
section(`7. ALLOCATOR CHECK: is the bounded least-squares answer really the optimum?
The allocator minimises |A u − w|² + ridge·|u|² inside the thrust limits. That problem is strictly convex, so a
point is the optimum exactly when it satisfies the Karush-Kuhn-Tucker conditions: zero gradient on every rotor
strictly inside its limits; on a rotor at its lower limit the gradient is zero or positive, at its upper limit zero
or negative. "KKT violation" is the worst breach of those over random wrenches, most of them unreachable or beyond
the limits. As an independent check the cost is also compared with a slow projected-gradient solver.`);
{
    let seed = 7;
    const rand = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
    for (const base of CONFIGS) {
        for (const v of variants(base)) {
            const alloc = new Allocator(v.config);
            const problem = prepareBoundedLeastSquares(alloc.A, alloc.lower, alloc.upper, ALLOCATION_RIDGE);
            const cost = (u: number[], w: number[]) => norm(matVec(alloc.A, u).map((x, i) => x - w[i])) ** 2 + ALLOCATION_RIDGE * norm(u) ** 2;
            const Lip = svd(alloc.A).singularValues[0] ** 2 + ALLOCATION_RIDGE;
            let worstCost = 0, worstKkt = 0, outside = 0, clipped = 0, unconverged = 0;
            const trials = 300;
            for (let t = 0; t < trials; t++) {
                const scale = t % 3 === 0 ? 5 : t % 3 === 1 ? 30 : 100;
                const w = WRENCH_LABELS.map(() => (rand() * 2 - 1) * scale);
                const solution = solveBoundedDetailed(problem, w);
                if (!solution.converged) unconverged++;
                const u = solution.u;
                const grad = boundedGradient(problem, u, w);
                let hit = false;
                u.forEach((ui, i) => {
                    if (ui < alloc.lower[i] || ui > alloc.upper[i]) outside++;
                    const atLower = ui <= alloc.lower[i], atUpper = ui >= alloc.upper[i];
                    if (atLower || atUpper) hit = true;
                    const breach = atLower ? Math.max(0, -grad[i]) : atUpper ? Math.max(0, grad[i]) : Math.abs(grad[i]);
                    worstKkt = Math.max(worstKkt, breach);
                });
                if (hit) clipped++;
                let x = u.map((_, i) => Math.min(alloc.upper[i], Math.max(alloc.lower[i], 0)));
                for (let it = 0; it < 5000; it++) {
                    const gx = boundedGradient(problem, x, w);
                    x = x.map((xi, i) => Math.min(alloc.upper[i], Math.max(alloc.lower[i], xi - gx[i] / Lip)));
                }
                worstCost = Math.max(worstCost, (cost(u, w) - cost(x, w)) / (1 + cost(x, w)));
            }
            if (unconverged || outside || worstKkt > 1e-9 || worstCost > 1e-9) failures++;
            console.log(`  ${(v.config.name + ' [' + v.label + ']').padEnd(46)} ${trials} wrenches, ${String(clipped).padStart(3)} with a rotor on a limit, ${outside} commands outside limits, ${unconverged} unconverged; worst KKT violation ${worstKkt.toExponential(1)}; worst relative cost excess over brute force ${worstCost.toExponential(1)}`);
        }
    }
}

// ------------------------------------------- 8. six one-way rotors, special attitude
section(`8. SIX ONE-WAY ROTORS CAN HOVER IN SOME ATTITUDES
"Cannot reach every direction" is not "cannot hover". With the face-tangent cube's rotors made one-way, turn the
craft so that gravity loads all three rotor pairs equally (body diagonal pointing up). Every rotor is then carrying
load and can both add and shed thrust. Same shove as section 1, target attitude = that tilted attitude.`);
{
    const config = applyRotorOverride(need('cube-tangent'), 'all-one-way');
    for (const [name, q] of [
        ['upright', Quaternion.identity()],
        ['body diagonal up', Quaternion.fromEuler(Math.PI / 4, -Math.asin(1 / Math.sqrt(3)), 0)],
    ] as [string, Quaternion][]) {
        const sim = new Simulation(config, 'hold');
        sim.orientation = q.clone();
        sim.targetOrientation = q.clone();
        let worstPos = 0, worstAtt = 0;
        let hover: number[] = [];
        for (let i = 0; i < 16000; i++) {
            if (i === 999) hover = [...sim.commands];
            if (i === 1000) sim.kick(new Vector3(...PROBE.kickVelocity), new Vector3(...PROBE.kickSpin));
            sim.step();
            if (i >= 12000) { worstPos = Math.max(worstPos, sim.positionError()); worstAtt = Math.max(worstAtt, sim.attitudeError()); }
        }
        console.log(`  ${name.padEnd(17)} hover thrusts [${hover.map(u => u.toFixed(2)).join(', ')}] N | t=12-16 s worst pos${n(worstPos, 9, 4)} m, att${n(deg(worstAtt), 8, 3)}°`);
    }
}

// ------------------------------------------------------------- 9. regressions
section(`9. CASES THAT BROKE AN EARLIER VERSION OF THIS CODE
Each of these gave a wrong answer before a fix (found by an independent review, reproduced, then fixed).
A line ending in WRONG makes this script exit with an error.`);
{
    const check = (what: string, got: string, want: string) => {
        const ok = got === want;
        if (!ok) failures++;
        console.log(`  ${ok ? 'ok   ' : 'WRONG'} ${what}: got ${got}, expected ${want}`);
    };
    const tangent = need('cube-tangent');
    const normal = need('cube-normal');
    const mixed = need('tetra-alternating');

    // Rank used to come from the eigenvalues of A·Aᵀ, whose rounding noise (about 1e-8 relative after the square
    // root) sat above the 1e-9 rank cutoff: a five-rotor craft was reported as rank six.
    const five = { ...tangent, rotors: tangent.rotors.slice(0, 5) };
    const a5 = analyseAllocation(five);
    check('five rotors (face-tangent cube minus one): rank', String(a5.rank), '5');
    check('five rotors: every direction reachable', String(a5.omnidirectional), 'false');
    const odd = { ...mixed, rotors: mixed.rotors.map((r, i) => (i === 0 ? { ...r, axis: [0, 0, 1] as [number, number, number] } : i === 1 ? { ...r, axis: [0, 1, 1] as [number, number, number] } : r)) };
    check('four rotors with two re-aimed axes: rank', String(analyseAllocation(odd).rank), '4');

    // The one-way test used a ridge-regularised residual: a nearly-singular six-rotor craft with one one-way
    // rotor passed as "every direction reachable", which the theorem forbids for six rotors.
    const weak = { ...normal, torqueRatio: 1e-6, rotors: normal.rotors.map((r, i) => (i === 0 ? { ...r, reversible: false } : r)) };
    const aw = analyseAllocation(weak);
    check('six rotors, one of them one-way, κ = 1e-6: rank', String(aw.rank), '6');
    check('six rotors, one of them one-way, κ = 1e-6: every direction reachable', String(aw.omnidirectional), 'false');

    // ...and it rejected a craft whose only admissible null vector has large entries.
    const seven = {
        ...normal,
        rotors: [
            ...normal.rotors.map((r, i) => (i === 0 ? { ...r, reversible: false } : r)),
            { label: 'extra', position: [-0.0001, 1, 0] as [number, number, number], axis: [-0.0001, 1, 0] as [number, number, number], spin: 1 as const, reversible: true },
        ],
    };
    check('seven rotors whose balancing null vector has entries near 1e4: every direction reachable', String(analyseAllocation(seven).omnidirectional), 'true');

    // The bounded solver worked through AᵀA and could cycle to its iteration cap on badly scaled data.
    const bad = prepareBoundedLeastSquares([[1000, 1000], [0, 1e-6]], [-Infinity, 1], [Infinity, Infinity], 1e-12);
    const solved = solveBoundedDetailed(bad, [0, 1]);
    const objective = (u: number[]) => norm(matVec(bad.A, u).map((x, i) => x - [0, 1][i])) ** 2 + 1e-12 * norm(u) ** 2;
    check('badly scaled bounded least squares: converged', String(solved.converged), 'true');
    check('badly scaled bounded least squares: objective (0.6667 is optimal, 1.0000 was returned)', objective(solved.u).toFixed(4), '0.6667');
    const tiny = solveBoundedLeastSquares(prepareBoundedLeastSquares([[1]], [0], [1], 1e-9), [-5e-13]);
    check('scalar problem asking for slightly less than the lower bound: command', String(tiny[0]), '0');

    // The angular update was explicit Euler, which pumps energy into a free spin about unequal inertias.
    const lopsided = { ...tangent, inertia: [0.02, 0.02, 0.03] as [number, number, number] };
    const spin = new Simulation(lopsided, 'manual');
    spin.angularVelocity.set(1, 0, 50);
    spin.position.z = 1e6; // far from the floor; it is in free fall with no thrust
    const before = spin.spinRate();
    for (let i = 0; i < 16000; i++) spin.step();
    check('free spin about unequal inertias, 16 s: spin rate (rad/s; explicit Euler gave 156.4)', spin.spinRate().toFixed(2), before.toFixed(2));

    // Found by the second review.
    // The optimality tolerance was scaled by the largest entry of Aᵀw, so one huge component excused a real violation elsewhere.
    const lop = prepareBoundedLeastSquares([[1, -2, 0], [0, 1, 0], [0, 0, 2e6]], [0, 0, 0], [15, 15, 15], 1e-9);
    const lopW = [1, -1, 2e6];
    const lopU = solveBoundedDetailed(lop, lopW);
    check('bounded least squares with one huge row: residual² (1.00 is optimal, 2.00 was returned)', (norm(matVec(lop.A, lopU.u).map((x, i) => x - lopW[i])) ** 2).toFixed(2), '1.00');
    check('bounded least squares with one huge row: certified', String(lopU.converged), 'true');

    // The one-way test still depended on a ridge: a null vector whose one-way entry is tiny but positive was missed...
    const sevenTiny = {
        ...normal,
        rotors: [
            ...normal.rotors.map((r, i) => (i === 0 ? { ...r, reversible: false } : r)),
            { label: 'extra', position: [-0.000001, 1, 0] as [number, number, number], axis: [-0.000001, 1, 0] as [number, number, number], spin: 1 as const, reversible: true },
        ],
    };
    check('seven rotors, balancing null vector with a one-way entry near 1e-6: every direction reachable', String(analyseAllocation(sevenTiny).omnidirectional), 'true');
    // ...and huge commands elsewhere loosened the sign tolerance on the one-way rotor enough to accept −0.5 N from it.
    const loose = {
        ...normal,
        torqueRatio: 1e-8,
        rotors: [
            ...normal.rotors.map((r, i) => (i === 0 ? { ...r, position: [1, 0, 1] as [number, number, number], reversible: false }
                : i === 1 ? { ...r, position: [-1, 0, 1] as [number, number, number] } : r)),
            { ...normal.rotors[2], label: 'copy' },
        ],
    };
    const fx = analyseAllocation(loose).axes[0];
    check('seven rotors needing −0.5 N from a one-way rotor to make −Fx: −Fx reachable', String(fx.minus), 'false');

    // The balance design projected onto the hover solutions without regard to limits and then gave up
    // if the projection fell outside them, although other hover commands were inside.
    const ring = need('ring-tilted');
    check('ring with thrust limit 5.6 N: balance regulator available', String(designBalance({ ...ring, maxThrust: 5.6 }).available), 'true');

    // Balance mode took its heading from the target's nose; pitching the target through vertical flipped it by 180°.
    const tetra = new Simulation(mixed, 'balance');
    for (let i = 0; i < 4000; i++) tetra.step({ ...NO_INPUT, pitch: i < 1500 ? 1 : 0 });
    const nose = tetra.orientation.rotateVector({ x: 1, y: 0, z: 0 });
    check('balance mode after pitching the target past vertical: craft heading (deg)', (deg(Math.atan2(nose.y, nose.x)) + 0).toFixed(0).replace('-0', '0'), '0');

    check('pseudo-solve of a zero matrix keeps the input dimension', String(pseudoSolve(svd([[0, 0]]), [1]).length), '2');
    check('rank of a rank-one matrix with entries of 1e80', String(svd([[1e80, 1e80], [1e80, 1e80]]).rank), '1');
}

// ------------------------------------------------ 10. theory versus flight
section(`10. DOES THE FLIGHT AGREE WITH THE MATRIX?
For every vehicle and rotor type, three expectations that follow from the theory, checked against the shove test:
  a. every wrench direction reachable  =>  "hold position + attitude" HOLDS
  b. rank below six                    =>  "hold position + attitude" does not HOLD
  c. balance regulator available       =>  "balance upright" HOLDS
A line ending in WRONG makes this script exit with an error.`);
for (const base of CONFIGS) {
    for (const v of variants(base)) {
        const a = analyseAllocation(v.config);
        const balance = designBalance(v.config);
        const hold = runProbe(v.config, 'hold', balance).verdict;
        const lines: string[] = [];
        let ok = true;
        if (a.omnidirectional) { lines.push(`a: ${VERDICT_LABEL[hold]}`); ok = ok && hold === 'holds'; }
        if (a.rank < 6) { lines.push(`b: ${VERDICT_LABEL[hold]}`); ok = ok && hold !== 'holds'; }
        if (balance.available) {
            const b = runProbe(v.config, 'balance', balance).verdict;
            lines.push(`c: ${VERDICT_LABEL[b]}`);
            ok = ok && b === 'holds';
        }
        if (!ok) failures++;
        console.log(`  ${ok ? 'ok   ' : 'WRONG'} ${(v.config.name + ' [' + v.label + ']').padEnd(44)} rank ${a.rank}, all directions ${a.omnidirectional}, balance available ${balance.available} -> ${lines.join(', ') || 'no expectation applies'}`);
    }
}

if (failures) {
    console.error(`\n${failures} check(s) failed`);
    process.exit(1);
}
