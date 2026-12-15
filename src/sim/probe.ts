import { Vector3 } from '../math/vector3';
import { VehicleConfig } from '../vehicle/types';
import { BalanceDesign } from './balance';
import { ControlModeId, Simulation, TIME_STEP } from './Simulation';

/**
 * The shove test: start a vehicle upright and at rest in a mode, shove it,
 * and measure what happens. The verdict shown next to each mode in the UI
 * is derived from these measurements; nobody types "stable" or "unstable".
 *
 * It is one experiment from one starting attitude, not a proof about the
 * vehicle. docs/PHYSICS.md says what it does and does not show.
 */

export const PROBE = {
    /** Seconds of undisturbed hover before the shove. */
    kickTime: 1,
    /** Total simulated seconds. The last quarter is the judging window. */
    duration: 16,
    /** The shove: velocity change (world, m/s) and spin change (body, rad/s). */
    kickVelocity: [1, 0.5, 0.3] as [number, number, number],
    kickSpin: [1, 2, 0.5] as [number, number, number],
    /** "Held" means staying within these of the target for the whole judging window. */
    positionTolerance: 0.05,                 // m
    attitudeTolerance: (2 * Math.PI) / 180,  // rad
    /** "Lost" means straying farther than this, or spinning faster than this, in the judging window. */
    positionLost: 1.0,                       // m
    spinLost: 10,                            // rad/s
};

export type Verdict = 'holds' | 'position-only' | 'fails' | 'unstable';

/** Worst values seen over a window of time. */
export interface ProbeWindow {
    from: number;
    to: number;
    positionError: number;  // m
    attitudeError: number;  // rad
    spinRate: number;       // rad/s
}

export interface ProbeResult {
    verdict: Verdict;
    /** One-line statement of what was measured. */
    summary: string;
    /** Worst values over the third and the last quarter of the run. */
    earlier: ProbeWindow;
    final: ProbeWindow;
    positionHeld: boolean;
    attitudeHeld: boolean;
    /** Spin rate at the last step. */
    endSpinRate: number;
    /** Largest distance from the target at any time. */
    peakPositionError: number;
    /** Largest part of a requested wrench the rotors failed to deliver, N (and N·m). */
    peakWrenchShortfall: number;
    steps: number;
    /** Steps in which some rotor sat on its upper thrust limit, or a reversible rotor on its lower one. */
    stepsAtThrustLimit: number;
    /** Steps in which some one-way rotor sat at zero. */
    stepsAtZero: number;
    /** Steps in which the floor was holding the craft up. */
    stepsOnFloor: number;
}

const deg = (rad: number) => (rad * 180) / Math.PI;

function emptyWindow(from: number, to: number): ProbeWindow {
    return { from, to, positionError: 0, attitudeError: 0, spinRate: 0 };
}

/** A shove test that can be run a slice at a time, so a page can stay responsive while it runs. */
export class ProbeRun {
    private sim: Simulation;
    private step = 0;
    private readonly steps = Math.round(PROBE.duration / TIME_STEP);
    private readonly kickStep = Math.round(PROBE.kickTime / TIME_STEP);
    private readonly earlierStart = Math.round((0.5 * PROBE.duration) / TIME_STEP);
    private readonly finalStart = Math.round((0.75 * PROBE.duration) / TIME_STEP);
    private earlier = emptyWindow(0.5 * PROBE.duration, 0.75 * PROBE.duration);
    private final = emptyWindow(0.75 * PROBE.duration, PROBE.duration);
    private peak = 0;
    private shortfall = 0;
    private atLimit = 0;
    private atZero = 0;

    constructor(config: VehicleConfig, mode: ControlModeId, balance?: BalanceDesign) {
        this.sim = new Simulation(config, mode, balance);
    }

    /** Advance by at most `count` steps. Returns the result once the flight is over, otherwise null. */
    advance(count: number): ProbeResult | null {
        const sim = this.sim;
        const stop = Math.min(this.steps, this.step + count);
        for (; this.step < stop; this.step++) {
            if (this.step === this.kickStep) sim.kick(new Vector3(...PROBE.kickVelocity), new Vector3(...PROBE.kickSpin));
            sim.step();
            const p = sim.positionError();
            this.peak = Math.max(this.peak, p);
            this.shortfall = Math.max(this.shortfall, sim.wrenchShortfall());
            const limits = sim.allocator.limitState(sim.commands);
            if (limits.some(s => s === 'max' || s === 'min')) this.atLimit++;
            if (limits.some(s => s === 'floor')) this.atZero++;
            const window = this.step >= this.finalStart ? this.final : this.step >= this.earlierStart ? this.earlier : null;
            if (window) {
                window.positionError = Math.max(window.positionError, p);
                window.attitudeError = Math.max(window.attitudeError, sim.attitudeError());
                window.spinRate = Math.max(window.spinRate, sim.spinRate());
            }
        }
        return this.step >= this.steps ? this.result() : null;
    }

    private result(): ProbeResult {
        const { earlier, final, sim } = this;
        const finite = Number.isFinite(final.positionError + final.spinRate + final.attitudeError);
        const lost = !finite || final.positionError > PROBE.positionLost || final.spinRate > PROBE.spinLost;
        const positionHeld = finite && final.positionError < PROBE.positionTolerance;
        const attitudeHeld = finite && final.attitudeError < PROBE.attitudeTolerance;

        let verdict: Verdict;
        if (lost) verdict = 'unstable';
        else if (positionHeld && attitudeHeld) verdict = 'holds';
        else if (positionHeld) verdict = 'position-only';
        else verdict = 'fails';

        const span = `Started upright and at rest, shoved after ${PROBE.kickTime} s; ${(final.from - PROBE.kickTime).toFixed(0)} to ${(final.to - PROBE.kickTime).toFixed(0)} s after the shove`;
        const summary =
            `${span}: position ${positionHeld ? 'held' : 'not held'} (up to ${final.positionError.toFixed(2)} m off), ` +
            `attitude ${attitudeHeld ? 'held' : 'not held'} (up to ${deg(final.attitudeError).toFixed(0)}° off), ` +
            `spin up to ${final.spinRate.toFixed(1)} rad/s (${earlier.spinRate.toFixed(1)} in the ${(earlier.to - earlier.from).toFixed(0)} s before, ${sim.spinRate().toFixed(1)} at the end).`;

        return {
            verdict, summary, earlier, final, positionHeld, attitudeHeld,
            endSpinRate: sim.spinRate(),
            peakPositionError: this.peak,
            peakWrenchShortfall: this.shortfall,
            steps: this.steps,
            stepsAtThrustLimit: this.atLimit,
            stepsAtZero: this.atZero,
            stepsOnFloor: sim.groundContacts,
        };
    }
}

/** Is there anything to test? The balance mode only exists for vehicles that have a level hover to balance around. */
export function modeAvailable(mode: ControlModeId, balance: BalanceDesign): boolean {
    return mode === 'balance' ? balance.available : mode !== 'manual';
}

/** Run the whole shove test at once. */
export function runProbe(config: VehicleConfig, mode: ControlModeId, balance?: BalanceDesign): ProbeResult {
    const run = new ProbeRun(config, mode, balance);
    let result: ProbeResult | null = null;
    while (!result) result = run.advance(100000);
    return result;
}

export const VERDICT_LABEL: Record<Verdict, string> = {
    'holds': 'HOLDS',
    'position-only': 'POSITION ONLY',
    'fails': 'DOES NOT HOLD',
    'unstable': 'UNSTABLE',
};
