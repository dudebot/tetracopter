/**
 * Numerical search for one-way-rotor layouts that can push in every wrench
 * direction. Seeded, so the result is reproducible. The winners are copied
 * into src/vehicle/configs.ts by hand as axis data; `npm run analyze`
 * recomputes everything about them from that data.
 *
 *   npx tsx scripts/design-search.ts eight
 *   npx tsx scripts/design-search.ts seven
 */
import { svd } from '../src/math/linalg';
import { analyseAllocation, buildAllocationMatrix } from '../src/vehicle/allocation';
import { CONFIGS } from '../src/vehicle/configs';
import { Rotor, Triple, VehicleConfig } from '../src/vehicle/types';

let seed = 12345;
function rand(): number {
    // mulberry32
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
function gauss(): number { return Math.sqrt(-2 * Math.log(rand() + 1e-12)) * Math.cos(2 * Math.PI * rand()); }

const body = CONFIGS[0];
function make(rotors: Rotor[]): VehicleConfig {
    return { ...body, id: 'candidate', name: 'candidate', description: '', rotors, frame: [] };
}

/**
 * Quality of a one-way layout. The craft idles with its rotors pushing
 * against each other along a null vector v > 0 of A. Scale v so max(v) = 1:
 * the weakest rotor then idles at min(v) of full range, and min(v) is the
 * room it has to ease off. The score is the best min(v)/max(v) over the
 * null space, times the smallest singular value of A; both must be large
 * for the reachable wrenches to contain a fat ball around zero.
 */
function score(rotors: Rotor[]): number {
    const c = make(rotors);
    const A = buildAllocationMatrix(c);
    const scaled = A.map((row, i) => (i < 3 ? row : row.map(x => x / c.characteristicLength)));
    const scaledSvd = svd(scaled);
    if (scaledSvd.rank < 6) return 0;
    const Z = svd(A).nullSpace;
    const ratio = (v: number[]) => {
        const max = Math.max(...v), min = Math.min(...v);
        return max > 0 && min > 0 ? min / max : 0;
    };
    let best = 0;
    if (Z.length === 1) {
        best = Math.max(ratio(Z[0]), ratio(Z[0].map(x => -x)));
    } else if (Z.length === 2) {
        // Every direction in a two-dimensional null space: scan the angle, then refine around the best.
        const at = (t: number) => ratio(Z[0].map((x, i) => Math.cos(t) * x + Math.sin(t) * Z[1][i]));
        let bestT = 0;
        const coarse = 720;
        for (let k = 0; k < coarse; k++) {
            const t = (2 * Math.PI * k) / coarse;
            const r = at(t);
            if (r > best) { best = r; bestT = t; }
        }
        let width = (2 * Math.PI) / coarse;
        for (let level = 0; level < 20 && best > 0; level++) {
            for (const t of [bestT - width / 2, bestT + width / 2]) {
                const r = at(t);
                if (r > best) { best = r; bestT = t; }
            }
            width /= 2;
        }
    } else {
        throw new Error(`null space of dimension ${Z.length} is not handled by this search`);
    }
    return best * scaledSvd.singularValues[5];
}

function report(name: string, rotors: Rotor[]): void {
    const a = analyseAllocation(make(rotors));
    console.log(`\n${name}: score=${score(rotors).toFixed(4)} rank=${a.rank} cond=${a.conditionNumber.toFixed(3)} omnidirectional=${a.omnidirectional} full authority in ${a.authoritySamples} of ${a.samples} orientations`);
    for (const r of rotors) console.log(`  { position: [${r.position.map(x => +x.toFixed(4))}], axis: [${r.axis.map(x => +x.toFixed(4))}], spin: ${r.spin} },`);
}

function eight(): void {
    const corners: Triple[] = [];
    for (const x of [-1, 1]) for (const y of [-1, 1]) for (const z of [-1, 1]) corners.push([x, y, z]);
    // Candidate axes at a corner s: the cube edge directions, and the face
    // diagonals perpendicular to the corner's radius.
    const candidates = (s: Triple): Triple[] => {
        const out: Triple[] = [];
        for (let k = 0; k < 3; k++) for (const sg of [1, -1]) { const v: Triple = [0, 0, 0]; v[k] = sg; out.push(v); }
        for (let k = 0; k < 3; k++) for (const sg of [1, -1]) {
            const v: Triple = [0, 0, 0];
            const a = (k + 1) % 3, b = (k + 2) % 3;
            v[a] = sg * s[a]; v[b] = -sg * s[b];
            out.push(v);
        }
        return out;
    };
    const spins = corners.map(s => (s[0] * s[1] * s[2] > 0 ? 1 : -1) as 1 | -1);
    // Exhaustive over one family of candidate axes at a time (6 per corner).
    for (const family of ['edge', 'diagonal'] as const) {
        const offset = family === 'edge' ? 0 : 6;
        let best = 0; let bestRotors: Rotor[] = []; let ties = 0;
        const total = 6 ** 8;
        for (let code = 0; code < total; code++) {
            let c = code;
            const rotors: Rotor[] = [];
            for (let i = 0; i < 8; i++) {
                const axis = candidates(corners[i])[offset + (c % 6)];
                c = Math.floor(c / 6);
                rotors.push({ label: `C${i + 1}`, position: corners[i], axis, spin: spins[i], reversible: false });
            }
            const sc = score(rotors);
            if (sc > best + 1e-9) { best = sc; bestRotors = rotors; ties = 1; } else if (sc > best - 1e-9) ties++;
        }
        console.log(`family ${family}: best score ${best.toFixed(4)} shared by ${ties} layouts`);
        report(`eight one-way, cube corners, ${family} axes`, bestRotors);
    }
}

function seven(): void {
    // Hubs on a regular heptagon of radius 1 in the body xy-plane; axes free.
    const N = 7;
    const hubs: Triple[] = Array.from({ length: N }, (_, i) => {
        const a = (2 * Math.PI * i) / N;
        return [Math.cos(a), Math.sin(a), 0] as Triple;
    });
    const build = (axes: number[][]): Rotor[] => hubs.map((p, i) => ({
        label: `R${i + 1}`, position: p, axis: axes[i] as Triple, spin: (i % 2 ? -1 : 1) as 1 | -1, reversible: false,
    }));
    const normalise = (v: number[]) => { const n = Math.hypot(...v); return v.map(x => x / n); };
    let best = 0; let bestAxes: number[][] = [];
    for (let restart = 0; restart < 300; restart++) {
        let axes = hubs.map(() => normalise([gauss(), gauss(), gauss()]));
        let cur = score(build(axes));
        let step = 0.5;
        for (let it = 0; it < 3000; it++) {
            const trial = axes.map(a => normalise(a.map(x => x + step * gauss() * (rand() < 0.4 ? 1 : 0))));
            const sc = score(build(trial));
            if (sc > cur) { cur = sc; axes = trial; } else if (it % 200 === 199) step *= 0.8;
        }
        if (cur > best) { best = cur; bestAxes = axes; console.log(`restart ${restart}: ${cur.toFixed(4)}`); }
    }
    report('seven one-way, heptagon', build(bestAxes));
}

const which = process.argv[2];
if (which === 'eight') eight();
else if (which === 'seven') seven();
else console.log('usage: design-search.ts eight|seven');
