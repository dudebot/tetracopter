/**
 * Small dense linear algebra for allocation analysis.
 *
 * Everything here works on plain number[][] (row-major) and is sized for
 * 6xN problems with N up to a few dozen. Nothing is tuned for speed beyond
 * what the per-step allocator needs.
 */

export type Mat = number[][];
export type Vec = number[];

export function zeros(rows: number, cols: number): Mat {
    return Array.from({ length: rows }, () => new Array<number>(cols).fill(0));
}

export function transpose(A: Mat): Mat {
    const rows = A.length;
    const cols = rows ? A[0].length : 0;
    const T = zeros(cols, rows);
    for (let i = 0; i < rows; i++) for (let j = 0; j < cols; j++) T[j][i] = A[i][j];
    return T;
}

export function matMul(A: Mat, B: Mat): Mat {
    const n = A.length, m = B[0].length, k = B.length;
    const C = zeros(n, m);
    for (let i = 0; i < n; i++) {
        for (let j = 0; j < m; j++) {
            let s = 0;
            for (let l = 0; l < k; l++) s += A[i][l] * B[l][j];
            C[i][j] = s;
        }
    }
    return C;
}

export function matVec(A: Mat, x: Vec): Vec {
    const out = new Array<number>(A.length);
    for (let i = 0; i < A.length; i++) {
        let s = 0;
        const row = A[i];
        for (let j = 0; j < x.length; j++) s += row[j] * x[j];
        out[i] = s;
    }
    return out;
}

export function norm(v: Vec): number {
    let s = 0;
    for (const x of v) s += x * x;
    return Math.sqrt(s);
}

/** Relative tolerance used to decide that a singular value is zero. */
export const RANK_TOLERANCE = 1e-9;

export interface Svd {
    /** Singular values, descending, one per row of the matrix (zero-padded when there are fewer columns). */
    singularValues: Vec;
    /** Number of singular values above RANK_TOLERANCE times the largest. Never more than min(rows, columns). */
    rank: number;
    /** Left singular vectors (length = rows), one per singular value, in the same order. Orthonormal. */
    left: Vec[];
    /** Right singular vectors (length = columns) for the first `rank` singular values. Orthonormal. */
    right: Vec[];
    /** Orthonormal basis of the column space: the first `rank` left vectors. */
    range: Vec[];
    /** Orthonormal basis of the left null space: output directions no input can produce. */
    leftNull: Vec[];
    /** Orthonormal basis of the null space: input directions that produce nothing. */
    nullSpace: Vec[];
    /** Number of columns of the matrix (the length of an input vector). */
    columns: number;
}

/**
 * Singular value decomposition of a wide-or-square matrix with few rows,
 * by one-sided Jacobi rotations applied to the rows. Working on A itself
 * (not on A Aᵀ) keeps small singular values accurate to roughly machine
 * precision relative to the largest, which is what an honest rank needs.
 */
export function svd(A: Mat): Svd {
    const m = A.length;
    const n = m ? A[0].length : 0;
    // Work on a copy scaled so its largest entry is 1; products of row norms then cannot overflow.
    let scale = 0;
    for (const row of A) for (const x of row) scale = Math.max(scale, Math.abs(x));
    if (scale === 0 || !Number.isFinite(scale)) scale = 1;
    // W holds the rows of A, rotated until they are mutually orthogonal: W = Vᵀ A.
    const W = A.map(r => r.map(x => x / scale));
    const V = zeros(m, m);
    for (let i = 0; i < m; i++) V[i][i] = 1;

    for (let sweep = 0; sweep < 60; sweep++) {
        let rotated = false;
        for (let p = 0; p < m; p++) {
            for (let q = p + 1; q < m; q++) {
                let alpha = 0, beta = 0, gamma = 0;
                for (let k = 0; k < n; k++) {
                    alpha += W[p][k] * W[p][k];
                    beta += W[q][k] * W[q][k];
                    gamma += W[p][k] * W[q][k];
                }
                if (gamma === 0 || Math.abs(gamma) <= 1e-15 * Math.sqrt(alpha * beta)) continue;
                rotated = true;
                const zeta = (beta - alpha) / (2 * gamma);
                const t = Math.sign(zeta || 1) / (Math.abs(zeta) + Math.sqrt(1 + zeta * zeta));
                const c = 1 / Math.sqrt(1 + t * t);
                const sn = c * t;
                for (let k = 0; k < n; k++) {
                    const wp = W[p][k], wq = W[q][k];
                    W[p][k] = c * wp - sn * wq;
                    W[q][k] = sn * wp + c * wq;
                }
                for (let k = 0; k < m; k++) {
                    const vp = V[k][p], vq = V[k][q];
                    V[k][p] = c * vp - sn * vq;
                    V[k][q] = sn * vp + c * vq;
                }
            }
        }
        if (!rotated) break;
    }

    const norms = W.map(row => norm(row));
    const order = norms.map((_, i) => i).sort((a, b) => norms[b] - norms[a]);
    const unitSingularValues = order.map(i => norms[i]);
    const cutoff = (unitSingularValues[0] || 0) * RANK_TOLERANCE;
    const left = order.map(i => V.map(row => row[i]));
    let rank = 0;
    const right: Vec[] = [];
    for (let j = 0; j < m && j < n; j++) {
        if (unitSingularValues[j] > cutoff && unitSingularValues[j] > 0) {
            rank++;
            right.push(W[order[j]].map(x => x / unitSingularValues[j]));
        } else break;
    }
    // Whatever is left below the cutoff is rounding noise, not a singular value.
    const singularValues = unitSingularValues.map((x, j) => (j < rank ? x * scale : 0));

    // Null space: complete the right vectors to an orthonormal basis of the input space.
    const nullSpace: Vec[] = [];
    const basis: Vec[] = right.map(v => [...v]);
    const remaining = Array.from({ length: n }, (_, i) => i);
    while (basis.length < n) {
        let best: Vec | null = null;
        let bestNorm = 0;
        let bestIndex = -1;
        for (const i of remaining) {
            const e = new Array<number>(n).fill(0);
            e[i] = 1;
            for (let pass = 0; pass < 2; pass++) {
                for (const b of basis) {
                    let d = 0;
                    for (let k = 0; k < n; k++) d += b[k] * e[k];
                    for (let k = 0; k < n; k++) e[k] -= d * b[k];
                }
            }
            const len = norm(e);
            if (len > bestNorm) { bestNorm = len; best = e.map(x => x / len); bestIndex = i; }
        }
        if (!best) break;
        remaining.splice(remaining.indexOf(bestIndex), 1);
        basis.push(best);
        nullSpace.push(best);
    }

    return {
        singularValues, rank, left, right,
        range: left.slice(0, rank),
        leftNull: left.slice(rank),
        nullSpace,
        columns: n,
    };
}

/** Minimum-norm least-squares solution of A u = w from a precomputed SVD of A. */
export function pseudoSolve(decomposition: Svd, w: Vec): Vec {
    const n = decomposition.columns;
    const u = new Array<number>(n).fill(0);
    for (let j = 0; j < decomposition.rank; j++) {
        let d = 0;
        for (let k = 0; k < w.length; k++) d += decomposition.left[j][k] * w[k];
        d /= decomposition.singularValues[j];
        for (let k = 0; k < n; k++) u[k] += d * decomposition.right[j][k];
    }
    return u;
}

/**
 * Reduced row echelon form of a set of row vectors. Used to turn an
 * arbitrary orthonormal null-space basis into the sparsest readable one.
 * Rows are rescaled to unit length afterwards.
 */
export function readableBasis(basis: Vec[]): Vec[] {
    const R = basis.map(r => [...r]);
    const cols = R.length ? R[0].length : 0;
    let lead = 0;
    for (let c = 0; c < cols && lead < R.length; c++) {
        let pivot = lead;
        for (let r = lead + 1; r < R.length; r++) {
            if (Math.abs(R[r][c]) > Math.abs(R[pivot][c])) pivot = r;
        }
        if (Math.abs(R[pivot][c]) < 1e-9) continue;
        [R[lead], R[pivot]] = [R[pivot], R[lead]];
        const p = R[lead][c];
        for (let k = 0; k < cols; k++) R[lead][k] /= p;
        for (let r = 0; r < R.length; r++) {
            if (r === lead) continue;
            const f = R[r][c];
            if (f === 0) continue;
            for (let k = 0; k < cols; k++) R[r][k] -= f * R[lead][k];
        }
        lead++;
    }
    return R.map(row => {
        const n = norm(row);
        return row.map(x => {
            const v = n > 0 ? x / n : x;
            return Math.abs(v) < 1e-9 ? 0 : v;
        });
    });
}

/**
 * Least-squares solve of the tall system M z = b by Householder QR.
 * M is overwritten. Columns of M must be independent (the callers stack a
 * scaled identity underneath, which guarantees it).
 */
function leastSquaresQr(M: Mat, b: Vec): Vec {
    const rows = M.length;
    const cols = rows ? M[0].length : 0;
    const rhs = [...b];
    for (let c = 0; c < cols; c++) {
        let len = 0;
        for (let r = c; r < rows; r++) len += M[r][c] * M[r][c];
        len = Math.sqrt(len);
        if (len === 0) continue;
        const alpha = M[c][c] > 0 ? -len : len;
        const v = new Array<number>(rows).fill(0);
        for (let r = c; r < rows; r++) v[r] = M[r][c];
        v[c] -= alpha;
        let vv = 0;
        for (let r = c; r < rows; r++) vv += v[r] * v[r];
        if (vv === 0) continue;
        for (let k = c; k < cols; k++) {
            let d = 0;
            for (let r = c; r < rows; r++) d += v[r] * M[r][k];
            const f = (2 * d) / vv;
            for (let r = c; r < rows; r++) M[r][k] -= f * v[r];
        }
        let d = 0;
        for (let r = c; r < rows; r++) d += v[r] * rhs[r];
        const f = (2 * d) / vv;
        for (let r = c; r < rows; r++) rhs[r] -= f * v[r];
    }
    const z = new Array<number>(cols).fill(0);
    for (let i = cols - 1; i >= 0; i--) {
        let sum = rhs[i];
        for (let j = i + 1; j < cols; j++) sum -= M[i][j] * z[j];
        z[i] = M[i][i] !== 0 ? sum / M[i][i] : 0;
    }
    return z;
}

/**
 * Data for repeatedly solving
 *
 *     minimise  |A u - w|² + ridge |u|²   subject to  lower <= u <= upper
 *
 * for different right-hand sides w.
 */
export interface BoundedLeastSquares {
    A: Mat;
    ridge: number;
    lower: Vec;
    upper: Vec;
}

export function prepareBoundedLeastSquares(A: Mat, lower: Vec, upper: Vec, ridge: number): BoundedLeastSquares {
    if (!(ridge > 0)) throw new Error('ridge must be positive');
    return { A, ridge, lower: [...lower], upper: [...upper] };
}

export interface BoundedSolution {
    u: Vec;
    /**
     * True only if the returned point passes an independent check of the optimality
     * conditions on every variable, free or held, to within rounding in its own gradient.
     */
    converged: boolean;
}

/**
 * How far each variable is from satisfying the Karush-Kuhn-Tucker conditions, and the size
 * of the rounding error to be expected in that variable's gradient. A point is optimal, as
 * far as floating point can tell, when every violation is within its allowance.
 */
export function kktViolations(problem: BoundedLeastSquares, u: Vec, w: Vec): { violation: Vec; allowance: Vec } {
    const { A, ridge, lower, upper } = problem;
    const r = matVec(A, u).map((x, i) => x - w[i]);
    const violation: Vec = [];
    const allowance: Vec = [];
    for (let j = 0; j < u.length; j++) {
        let g = ridge * u[j];
        // Sum of the magnitudes of everything that went into this gradient component.
        let magnitude = Math.abs(ridge * u[j]);
        for (let i = 0; i < A.length; i++) {
            g += A[i][j] * r[i];
            let rowMagnitude = Math.abs(w[i]);
            for (let k = 0; k < u.length; k++) rowMagnitude += Math.abs(A[i][k] * u[k]);
            magnitude += Math.abs(A[i][j]) * rowMagnitude;
        }
        const atLower = u[j] <= lower[j], atUpper = u[j] >= upper[j];
        violation.push(atLower && atUpper ? 0 : atLower ? Math.max(0, -g) : atUpper ? Math.max(0, g) : Math.abs(g));
        allowance.push(1e-10 * magnitude + 1e-300);
    }
    return { violation, allowance };
}

/** Gradient of the objective (halved): Aᵀ(A u − w) + ridge u. */
export function boundedGradient(problem: BoundedLeastSquares, u: Vec, w: Vec): Vec {
    const { A, ridge } = problem;
    const r = matVec(A, u).map((x, i) => x - w[i]);
    return u.map((ui, j) => {
        let g = ridge * ui;
        for (let i = 0; i < A.length; i++) g += A[i][j] * r[i];
        return g;
    });
}

/**
 * Bounded-variable least squares (Stark & Parker's active-set method).
 *
 * The objective is strictly convex because of the ridge term, so the
 * minimiser is unique and the Karush-Kuhn-Tucker conditions checked at the
 * end of each outer iteration are both necessary and sufficient. Each
 * subproblem is solved by QR on [A; sqrt(ridge) I] restricted to the free
 * columns, never through AᵀA. Bounds may be ±Infinity.
 */
export function solveBoundedDetailed(problem: BoundedLeastSquares, w: Vec): BoundedSolution {
    const { A, ridge, lower, upper } = problem;
    const m = A.length;
    const n = lower.length;
    const root = Math.sqrt(ridge);

    // state[i]: 0 free, -1 held at lower, +1 held at upper
    const state = new Array<number>(n).fill(0);
    const u = new Array<number>(n).fill(0);
    for (let i = 0; i < n; i++) {
        // Start from the feasible point closest to zero.
        u[i] = Math.min(Math.max(0, lower[i]), upper[i]);
        if (lower[i] === upper[i]) state[i] = -1;
    }

    const solveFree = (free: number[]): Vec => {
        const k = free.length;
        const M = zeros(m + k, k);
        const rhs = new Array<number>(m + k).fill(0);
        for (let i = 0; i < m; i++) {
            let fixed = 0;
            for (let j = 0; j < n; j++) if (state[j] !== 0) fixed += A[i][j] * u[j];
            rhs[i] = w[i] - fixed;
            for (let c = 0; c < k; c++) M[i][c] = A[i][free[c]];
        }
        for (let c = 0; c < k; c++) M[m + c][c] = root;
        return leastSquaresQr(M, rhs);
    };

    // A variable released from a bound that immediately wants to go back
    // through it is not released again until something else has moved.
    const banned = new Set<number>();
    let justFreed = -1;
    const maxOuter = 10 * n + 20;
    for (let outer = 0; outer < maxOuter; outer++) {
        for (let inner = 0; inner < 4 * n + 4; inner++) {
            const free: number[] = [];
            for (let i = 0; i < n; i++) if (state[i] === 0) free.push(i);
            if (free.length === 0) break;
            const z = solveFree(free);

            let alpha = 1;
            let blocker = -1;
            let blockerSide = 0;
            for (let k = 0; k < free.length; k++) {
                const i = free[k];
                let side = 0;
                if (z[k] < lower[i]) side = -1;
                else if (z[k] > upper[i]) side = 1;
                if (!side) continue;
                const bound = side < 0 ? lower[i] : upper[i];
                const span = z[k] - u[i];
                const a = span !== 0 ? Math.max(0, (bound - u[i]) / span) : 0;
                if (blocker < 0 || a < alpha) { alpha = a; blocker = i; blockerSide = side; }
            }
            if (blocker < 0) {
                for (let k = 0; k < free.length; k++) u[free[k]] = z[k];
                break;
            }
            for (let k = 0; k < free.length; k++) {
                const i = free[k];
                u[i] += alpha * (z[k] - u[i]);
            }
            u[blocker] = blockerSide < 0 ? lower[blocker] : upper[blocker];
            state[blocker] = blockerSide;
            if (blocker === justFreed && alpha === 0) banned.add(blocker);
            else banned.clear();
            justFreed = -1;
        }

        // Optimality check on the held variables, each against the rounding in its own gradient.
        const { violation, allowance } = kktViolations(problem, u, w);
        let worst = -1;
        let worstRatio = 1;
        for (let i = 0; i < n; i++) {
            if (state[i] === 0 || lower[i] === upper[i] || banned.has(i)) continue;
            const ratio = violation[i] / allowance[i];
            if (ratio > worstRatio) { worstRatio = ratio; worst = i; }
        }
        if (worst < 0) break;
        state[worst] = 0;
        justFreed = worst;
    }
    for (let i = 0; i < n; i++) u[i] = Math.min(upper[i], Math.max(lower[i], u[i]));
    // Certification is separate from the iteration: every variable, nothing excused.
    const final = kktViolations(problem, u, w);
    const converged = final.violation.every((v, i) => v <= 100 * final.allowance[i]);
    return { u, converged };
}

export function solveBoundedLeastSquares(problem: BoundedLeastSquares, w: Vec): Vec {
    return solveBoundedDetailed(problem, w).u;
}
