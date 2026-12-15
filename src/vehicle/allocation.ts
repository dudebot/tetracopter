import {
    Mat, Vec, Svd, matVec, norm, prepareBoundedLeastSquares, pseudoSolve, readableBasis,
    solveBoundedLeastSquares, svd, zeros, BoundedLeastSquares,
} from '../math/linalg';
import { VehicleConfig } from './types';

/** Order of the six wrench components everywhere in this project (body frame). */
export const WRENCH_LABELS = ['Fx', 'Fy', 'Fz', 'τx', 'τy', 'τz'] as const;

/** Standard gravity, m/s². World frame is z-up. */
export const GRAVITY = 9.81;

/**
 * Ridge term of the allocator, as a pure number multiplying |u|².
 * It only matters when several thrust vectors give the same wrench error;
 * then it picks the smallest one.
 */
export const ALLOCATION_RIDGE = 1e-9;

function unit(v: readonly number[]): Vec {
    const n = Math.hypot(v[0], v[1], v[2]);
    if (n < 1e-12) throw new Error('Rotor axis must not be zero');
    return [v[0] / n, v[1] / n, v[2] / n];
}

function cross(a: readonly number[], b: readonly number[]): Vec {
    return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}

/**
 * The 6xN allocation matrix A with (body-frame wrench) = A u.
 *
 * Column i is the wrench of rotor i at unit command:
 *
 *     [ n_i                          ]   force
 *     [ r_i × n_i + s_i κ n_i        ]   torque: lever arm + rotor reaction
 */
export function buildAllocationMatrix(config: VehicleConfig): Mat {
    const N = config.rotors.length;
    const A = zeros(6, N);
    config.rotors.forEach((rotor, i) => {
        const n = unit(rotor.axis);
        const arm = cross(rotor.position, n);
        for (let k = 0; k < 3; k++) {
            A[k][i] = n[k];
            A[3 + k][i] = arm[k] + rotor.spin * config.torqueRatio * n[k];
        }
    });
    return A;
}

/** Per-rotor command limits, newtons. */
export function thrustLimits(config: VehicleConfig): { lower: Vec; upper: Vec } {
    return {
        lower: config.rotors.map(r => (r.reversible ? -config.maxThrust : 0)),
        upper: config.rotors.map(() => config.maxThrust),
    };
}

/**
 * Turns a requested body wrench into rotor commands: the commands inside
 * the rotor limits whose wrench is closest (plain Euclidean distance over
 * the six components, newtons and newton-metres side by side) to the request.
 */
export class Allocator {
    readonly A: Mat;
    readonly lower: Vec;
    readonly upper: Vec;
    private readonly problem: BoundedLeastSquares;

    constructor(config: VehicleConfig) {
        this.A = buildAllocationMatrix(config);
        const { lower, upper } = thrustLimits(config);
        this.lower = lower;
        this.upper = upper;
        this.problem = prepareBoundedLeastSquares(this.A, lower, upper, ALLOCATION_RIDGE);
    }

    /** Rotor commands for a requested wrench [Fx, Fy, Fz, τx, τy, τz]. */
    allocate(wrench: Vec): Vec {
        return solveBoundedLeastSquares(this.problem, wrench);
    }

    /** The wrench a set of rotor commands actually produces. */
    wrenchOf(commands: Vec): Vec {
        return matVec(this.A, commands);
    }

    /** Clamp arbitrary commands into the rotor limits. */
    clamp(commands: Vec): Vec {
        return commands.map((u, i) => Math.min(this.upper[i], Math.max(this.lower[i], u)));
    }

    /**
     * Where each command sits relative to its limits:
     * 'max' at the upper limit, 'min' at a reversible rotor's lower limit,
     * 'floor' when a one-way rotor is at zero, '' otherwise.
     */
    limitState(commands: Vec): RotorLimitState[] {
        return commands.map((u, i) => {
            if (u >= this.upper[i] - 1e-9) return 'max';
            if (u <= this.lower[i] + 1e-9) return this.lower[i] < 0 ? 'min' : 'floor';
            return '';
        });
    }
}

export type RotorLimitState = 'max' | 'min' | 'floor' | '';

export interface AxisReach {
    label: string;
    /** Can the craft produce this wrench component alone, in the positive sense? */
    plus: boolean;
    /** ... and in the negative sense? */
    minus: boolean;
}

export interface AllocationAnalysis {
    rotorCount: number;
    reversibleCount: number;
    oneWayCount: number;
    matrix: Mat;
    /** Singular values of A with the torque rows divided by the characteristic length. */
    singularValues: Vec;
    rank: number;
    /** Largest over smallest of the six singular values; Infinity when rank < 6. */
    conditionNumber: number;
    /**
     * Basis of the left null space of A: combinations of wrench components
     * that stay zero whatever the rotors do. One unit 6-vector each,
     * components in WRENCH_LABELS order. (With one-way rotors more is
     * out of reach than this; see `axes` and `omnidirectional`.)
     */
    constraints: Vec[];
    /** Which single wrench components can be produced on their own, ignoring thrust limits. */
    axes: AxisReach[];
    /**
     * True when every wrench direction can be produced with rotor commands of
     * the allowed signs (thrust limits aside): rank 6, and the one-way rotors
     * can all push at once without producing any net wrench.
     */
    omnidirectional: boolean;
    /**
     * Can the rotors, inside their limits, cancel gravity with zero torque
     * when the craft is upright? (A place to rest, not a promise of control.)
     */
    restsUpright: boolean;
    /** Number of sampled orientations with such a resting point. */
    restingSamples: number;
    /**
     * Number of sampled orientations in which the craft can cancel gravity
     * with zero torque and still has room, inside its thrust limits, to add
     * HOVER_MARGIN of its weight in every one of the twelve signed wrench
     * components.
     */
    authoritySamples: number;
    /** The same full-authority test for the upright orientation alone. */
    authorityUpright: boolean;
    /** How many orientations were sampled. */
    samples: number;
}

/** Wrench margin demanded around hover, as a fraction of the craft's weight. */
export const HOVER_MARGIN = 0.05;
/** Number of gravity directions sampled over the sphere. */
export const HOVER_SAMPLES = 200;

/** Relative size below which a residual counts as zero. */
const FEASIBILITY_TOLERANCE = 1e-8;

/** Points spread evenly over the unit sphere (Fibonacci lattice). */
export function sphereSamples(count: number): Vec[] {
    const golden = Math.PI * (3 - Math.sqrt(5));
    const out: Vec[] = [];
    for (let i = 0; i < count; i++) {
        const z = 1 - (2 * i + 1) / count;
        const r = Math.sqrt(Math.max(0, 1 - z * z));
        out.push([r * Math.cos(golden * i), r * Math.sin(golden * i), z]);
    }
    return out;
}

/**
 * Is there a command u with A u = w exactly and u_i >= floor_i on the
 * one-way rotors, with no other limits?
 *
 * Every solution is u = u0 + Z c, with u0 the minimum-norm solution and Z a
 * basis of the null space of A. So the question is whether some c puts
 * (u0 + Z c) at or above the floor on the one-way rotors: find c and a
 * slack s >= 0 with  Z_P c − s = floor_P − u0_P.  The answer is only
 * accepted after checking the resulting u directly.
 */
function signFeasible(A: Mat, decomposition: Svd, oneWay: boolean[], w: Vec, floor: number): boolean {
    const u0 = pseudoSolve(decomposition, w);
    const scale = 1 + norm(w);
    if (norm(matVec(A, u0).map((x, i) => x - w[i])) > FEASIBILITY_TOLERANCE * scale) return false; // not in the column space
    const P = oneWay.map((o, i) => (o ? i : -1)).filter(i => i >= 0);
    if (P.length === 0) return true;
    const Z = decomposition.nullSpace;
    if (Z.length === 0) return P.every(i => u0[i] >= floor - FEASIBILITY_TOLERANCE * (1 + Math.abs(u0[i])));

    const k = Z.length;
    const slack = (i: number) => FEASIBILITY_TOLERANCE * (1 + Math.abs(floor) + Math.abs(u0[i]));
    if (k === 1) {
        // One free parameter: u = u0 + c·z. Each one-way rotor confines c to a half-line; intersect them.
        // Exact, and indifferent to how large c has to be.
        const z = Z[0];
        let low = -Infinity, high = Infinity;
        for (const i of P) {
            const need = floor - u0[i];
            if (Math.abs(z[i]) < 1e-12) {
                if (need > slack(i)) return false;
            } else if (z[i] > 0) {
                low = Math.max(low, need / z[i]);
            } else {
                high = Math.min(high, need / z[i]);
            }
        }
        return low <= high;
    }

    const M = zeros(P.length, k + P.length);
    P.forEach((i, row) => {
        for (let c = 0; c < k; c++) M[row][c] = Z[c][i];
        M[row][k + row] = -1;
    });
    const target = P.map(i => floor - u0[i]);
    const lower = [...new Array<number>(k).fill(-Infinity), ...new Array<number>(P.length).fill(0)];
    const upper = new Array<number>(k + P.length).fill(Infinity);
    const x = solveBoundedLeastSquares(prepareBoundedLeastSquares(M, lower, upper, 1e-14), target);

    // Accept only a u that passes on its own: right wrench, and each one-way rotor at or above its
    // floor to within a tolerance set by that rotor alone, not by how large the other commands are.
    const u = [...u0];
    for (let c = 0; c < k; c++) for (let i = 0; i < u.length; i++) u[i] += x[c] * Z[c][i];
    const wrenchOk = norm(matVec(A, u).map((v, i) => v - w[i])) <= FEASIBILITY_TOLERANCE * (1 + norm(u)) * (decomposition.singularValues[0] || 1);
    const signsOk = P.every(i => u[i] >= floor - slack(i));
    return wrenchOk && signsOk;
}

/** Is w produced exactly by some command inside the thrust limits? */
function limitFeasible(A: Mat, limited: BoundedLeastSquares, w: Vec, weight: number): boolean {
    const u = solveBoundedLeastSquares(limited, w);
    return norm(matVec(A, u).map((x, i) => x - w[i])) <= FEASIBILITY_TOLERANCE * weight;
}

export function analyseAllocation(config: VehicleConfig): AllocationAnalysis {
    if (config.rotors.length === 0) throw new Error('A vehicle needs at least one rotor');
    const A = buildAllocationMatrix(config);
    const N = config.rotors.length;
    const oneWay = config.rotors.map(r => !r.reversible);
    const oneWayCount = oneWay.filter(Boolean).length;

    const scaled = A.map((row, i) => (i < 3 ? [...row] : row.map(x => x / config.characteristicLength)));
    const scaledSvd = svd(scaled);
    const decomposition = svd(A);
    const rank = decomposition.rank;
    const singularValues = scaledSvd.singularValues;
    const conditionNumber = rank === 6 ? singularValues[0] / singularValues[5] : Infinity;
    const constraints = readableBasis(decomposition.leftNull);

    const axes: AxisReach[] = WRENCH_LABELS.map((label, k) => {
        const reach = (sign: number) => {
            const w = new Array<number>(6).fill(0);
            w[k] = sign;
            return signFeasible(A, decomposition, oneWay, w, 0);
        };
        return { label, plus: reach(1), minus: reach(-1) };
    });

    // Every direction reachable <=> rank 6 and some u in the null space of A
    // has u_i > 0 on every one-way rotor (docs/PHYSICS.md, section 4).
    // With no null space (N = rank) that is impossible as soon as one rotor is one-way.
    const omnidirectional = rank === 6
        && (oneWayCount === 0 || signFeasible(A, decomposition, oneWay, new Array<number>(6).fill(0), 1));

    const { lower, upper } = thrustLimits(config);
    const limited = prepareBoundedLeastSquares(A, lower, upper, 1e-12);
    const weight = config.mass * GRAVITY;
    const hoverWrench = (up: Vec) => [up[0] * weight, up[1] * weight, up[2] * weight, 0, 0, 0];
    const rests = (up: Vec) => limitFeasible(A, limited, hoverWrench(up), weight);
    const authority = (up: Vec) => {
        const base = hoverWrench(up);
        for (let k = 0; k < 6; k++) {
            for (const sign of [1, -1]) {
                const w = [...base];
                w[k] += sign * HOVER_MARGIN * weight;
                if (!limitFeasible(A, limited, w, weight)) return false;
            }
        }
        return true;
    };
    let restingSamples = 0;
    let authoritySamples = 0;
    for (const up of sphereSamples(HOVER_SAMPLES)) {
        if (!rests(up)) continue;
        restingSamples++;
        if (rank === 6 && authority(up)) authoritySamples++;
    }
    const upright = [0, 0, 1];
    const restsUpright = rests(upright);

    return {
        rotorCount: N,
        reversibleCount: N - oneWayCount,
        oneWayCount,
        matrix: A,
        singularValues,
        rank,
        conditionNumber,
        constraints,
        axes,
        omnidirectional,
        restsUpright,
        restingSamples,
        authoritySamples,
        authorityUpright: restsUpright && rank === 6 && authority(upright),
        samples: HOVER_SAMPLES,
    };
}
