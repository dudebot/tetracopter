import { Mat, Vec, matMul, matVec, norm, pseudoSolve, svd, transpose, zeros } from '../math/linalg';
import { buildAllocationMatrix, GRAVITY, thrustLimits } from '../vehicle/allocation';
import { VehicleConfig } from '../vehicle/types';

/**
 * A balance controller that is designed, not tuned: a linear-quadratic
 * regulator computed from the vehicle's own allocation matrix, around the
 * state "level, at rest, carrying its weight".
 *
 * Unlike the wrench controller it does not ask for a force and a torque
 * and hope; it works with the rotor commands the vehicle actually has. A
 * craft with fewer than six independent wrench directions can still be
 * balanced this way if tilting gives it back, over time, what its rotors
 * cannot give it at once: the way a quadcopter leans to move sideways.
 */

/** State weights: position error (m), velocity (m/s), tilt (rad), angular rate (rad/s). Input weight per newton. */
export const BALANCE_WEIGHTS = { position: 4, velocity: 1, attitude: 4, rate: 0.2, thrust: 0.05 };

/** Step used to discretise the linear model for the Riccati iteration, seconds. */
const DESIGN_STEP = 0.01;
const MAX_ITERATIONS = 20000;

export interface BalanceDesign {
    available: boolean;
    /** Why not, in words built from the numbers that decided it. Empty when available. */
    reason: string;
    /** Rotor commands at level hover. */
    hoverCommands: Vec;
    /** Feedback gain K (rotors × 12): commands = hoverCommands − K·x. */
    gain: Mat;
    /** Riccati iterations taken. */
    iterations: number;
}

function invert(M: Mat): Mat | null {
    const n = M.length;
    const aug = M.map((row, i) => [...row, ...Array.from({ length: n }, (_, j) => (i === j ? 1 : 0))]);
    for (let c = 0; c < n; c++) {
        let pivot = c;
        for (let r = c + 1; r < n; r++) if (Math.abs(aug[r][c]) > Math.abs(aug[pivot][c])) pivot = r;
        if (Math.abs(aug[pivot][c]) < 1e-300) return null;
        [aug[c], aug[pivot]] = [aug[pivot], aug[c]];
        const p = aug[c][c];
        for (let k = 0; k < 2 * n; k++) aug[c][k] /= p;
        for (let r = 0; r < n; r++) {
            if (r === c) continue;
            const f = aug[r][c];
            if (f === 0) continue;
            for (let k = 0; k < 2 * n; k++) aug[r][k] -= f * aug[c][k];
        }
    }
    return aug.map(row => row.slice(n));
}

const unavailable = (reason: string, hoverCommands: Vec = []): BalanceDesign =>
    ({ available: false, reason, hoverCommands, gain: [], iterations: 0 });

export function designBalance(config: VehicleConfig): BalanceDesign {
    const A = buildAllocationMatrix(config);
    const N = config.rotors.length;
    const { lower, upper } = thrustLimits(config);
    const weight = config.mass * GRAVITY;

    // 1. A place to rest: commands that carry the weight with no other force or torque.
    //    Among all such commands take the one closest to the middle of each rotor's range,
    //    so the regulator has room to move every rotor both ways.
    const decomposition = svd(A);
    const hoverWrench = [0, 0, weight, 0, 0, 0];
    const u0 = pseudoSolve(decomposition, hoverWrench);
    const leftover = matVec(A, u0).map((x, i) => x - hoverWrench[i]);
    if (norm(leftover) > 1e-8 * weight) {
        const force = norm(leftover.slice(0, 3)), torque = norm(leftover.slice(3));
        return unavailable(
            `There is no level hover to balance around: the closest the rotors can get to "carry ${weight.toFixed(2)} N and nothing else" ` +
            `still leaves ${force.toFixed(2)} N of force and ${torque.toFixed(2)} N·m of torque unaccounted for.`);
    }
    const middle = lower.map((lo, i) => (lo + upper[i]) / 2);
    for (const z of decomposition.nullSpace) {
        let c = 0;
        for (let i = 0; i < N; i++) c += z[i] * (middle[i] - u0[i]);
        for (let i = 0; i < N; i++) u0[i] += c * z[i];
    }
    const outside = u0.findIndex((u, i) => u <= lower[i] || u >= upper[i]);
    if (outside >= 0) {
        return unavailable(
            `Level hover needs ${u0[outside].toFixed(2)} N from rotor ${config.rotors[outside].label}, ` +
            `which is at or beyond its range of ${lower[outside]} to ${upper[outside]} N, leaving it no room to correct in both senses.`, u0);
    }

    // 2. Linear model about that hover. State x = [position error; velocity error; tilt; angular rate],
    //    all in the body frame; input = change in rotor commands.
    //      d(pos)/dt = vel
    //      d(vel)/dt = g·(tilt_y, −tilt_x, 0) + ΔF/m     (tilting swings the weight-carrying thrust sideways)
    //      d(tilt)/dt = rate
    //      d(rate)/dt = Δτ/I
    const F = zeros(12, 12);
    for (let k = 0; k < 3; k++) { F[k][3 + k] = 1; F[6 + k][9 + k] = 1; }
    F[3][7] = GRAVITY;
    F[4][6] = -GRAVITY;
    const B = zeros(12, N);
    for (let k = 0; k < 3; k++) {
        for (let j = 0; j < N; j++) {
            B[3 + k][j] = A[k][j] / config.mass;
            B[9 + k][j] = A[3 + k][j] / config.inertia[k];
        }
    }
    const Ad = F.map((row, i) => row.map((x, j) => (i === j ? 1 : 0) + x * DESIGN_STEP));
    const Bd = B.map(row => row.map(x => x * DESIGN_STEP));
    const AdT = transpose(Ad), BdT = transpose(Bd);

    const w = BALANCE_WEIGHTS;
    const qDiagonal = [w.position, w.position, w.position, w.velocity, w.velocity, w.velocity,
        w.attitude, w.attitude, w.attitude, w.rate, w.rate, w.rate].map(x => x * DESIGN_STEP);
    const rDiagonal = w.thrust * DESIGN_STEP;

    // 3. Riccati iteration. It converges exactly when the model can be stabilised.
    let P = zeros(12, 12);
    for (let i = 0; i < 12; i++) P[i][i] = qDiagonal[i];
    let gain: Mat = [];
    let iterations = 0;
    let converged = false;
    for (; iterations < MAX_ITERATIONS; iterations++) {
        const PB = matMul(P, Bd);
        const S = matMul(BdT, PB);
        for (let i = 0; i < N; i++) S[i][i] += rDiagonal;
        const Sinv = invert(S);
        if (!Sinv) break;
        gain = matMul(Sinv, matMul(transpose(PB), Ad));
        const closed = Ad.map((row, i) => row.map((x, j) => {
            let s = x;
            for (let k = 0; k < N; k++) s -= Bd[i][k] * gain[k][j];
            return s;
        }));
        const next = matMul(AdT, matMul(P, closed));
        let change = 0, size = 0;
        // Keep P symmetric; rounding otherwise feeds on itself.
        for (let i = 0; i < 12; i++) for (let j = i + 1; j < 12; j++) next[i][j] = next[j][i] = (next[i][j] + next[j][i]) / 2;
        for (let i = 0; i < 12; i++) {
            next[i][i] += qDiagonal[i];
            for (let j = 0; j < 12; j++) {
                change = Math.max(change, Math.abs(next[i][j] - P[i][j]));
                size = Math.max(size, Math.abs(next[i][j]));
            }
        }
        P = next;
        if (!Number.isFinite(size) || size > 1e12) break;
        if (change <= 1e-10 * size) { converged = true; break; }
    }
    if (!converged) {
        return unavailable(
            `No feedback on these rotors can balance it: the regulator design did not settle in ${iterations} iterations, ` +
            'which happens when some motion of the craft can be neither steered nor left to die out.', u0);
    }
    return { available: true, reason: '', hoverCommands: u0, gain, iterations };
}
