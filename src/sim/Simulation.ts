import { Vector3 } from '../math/vector3';
import { Quaternion } from '../math/quaternion';
import { Allocator, GRAVITY } from '../vehicle/allocation';
import { VehicleConfig } from '../vehicle/types';
import { BalanceDesign, designBalance } from './balance';

/**
 * One rigid body, one integrator and one controller for every vehicle.
 * The browser and the headless scripts both drive this class; neither has
 * physics of its own.
 */

/** Fixed integration step, seconds. */
export const TIME_STEP = 0.001;

/** The floor. The body's centre cannot go below this height (metres). */
export const GROUND_HEIGHT = 0.1;

/** Where the craft starts and is asked to stay. */
export const START_POSITION: [number, number, number] = [0, 0, 3];

/** Controller gains. Position gains act on world-frame error, attitude gains on body-frame error. */
export const GAINS = {
    positionP: [3, 3, 5],   // 1/s²
    positionD: [4, 4, 5],   // 1/s
    attitudeP: 4,           // N·m per rad
    attitudeD: 3,           // N·m per rad/s
};

/** How fast held keys move the target. */
export const TARGET_SPEED = 2.0;                 // m/s
export const TARGET_TURN_RATE = Math.PI / 2;     // rad/s

export type ControlModeId = 'hold' | 'position' | 'balance' | 'manual';

export interface ControlMode {
    id: ControlModeId;
    name: string;
    /** What the controller asks for. Says nothing about whether the craft can deliver it. */
    description: string;
}

export const MODES: ControlMode[] = [
    {
        id: 'hold',
        name: 'Hold position + attitude',
        description:
            'Asks for the full six-component wrench that would bring the craft back to the target position and ' +
            'the target attitude. The rotors deliver the closest wrench they can.',
    },
    {
        id: 'position',
        name: 'Hold position only',
        description:
            'Asks for the force that would bring the craft back to the target position, and for zero torque. ' +
            'Attitude is left alone.',
    },
    {
        id: 'balance',
        name: 'Balance upright',
        description:
            'A regulator designed from the craft\'s own allocation matrix around level hover (see docs/PHYSICS.md). ' +
            'It sets the rotors directly instead of asking for a wrench, and is allowed to lean in order to move, ' +
            'as a quadcopter does. It follows the target\'s position and the heading set with the yaw keys, and ' +
            'ignores the target\'s pitch and roll.',
    },
    {
        id: 'manual',
        name: 'Manual rotors',
        description: 'No controller. The sliders set each rotor\'s thrust directly.',
    },
];

/** Pilot input, each component in [-1, 1]. Expressed in the target's own frame. */
export interface PilotInput {
    forward: number;
    left: number;
    up: number;
    roll: number;   // + rolls right (about +x forward)
    pitch: number;  // + pitches nose up
    yaw: number;    // + yaws left (about +z up)
}

export const NO_INPUT: PilotInput = { forward: 0, left: 0, up: 0, roll: 0, pitch: 0, yaw: 0 };

export class Simulation {
    readonly config: VehicleConfig;
    readonly allocator: Allocator;
    mode: ControlModeId;

    // Body state
    position = new Vector3(...START_POSITION);
    velocity = Vector3.zero();              // world frame
    orientation = Quaternion.identity();    // body -> world
    angularVelocity = Vector3.zero();       // body frame
    time = 0;

    // Target pose and its rates
    targetPosition = new Vector3(...START_POSITION);
    targetOrientation = Quaternion.identity();
    targetVelocity = Vector3.zero();          // world frame
    targetAngularVelocity = Vector3.zero();   // target frame
    /**
     * Heading used by the balance mode, radians about world z. It is advanced by the yaw
     * input alone, so pitching or rolling the target can never flip it.
     */
    targetHeading = 0;

    /** Rotor commands in force this step, newtons. */
    commands: number[];
    /** Commands used in manual mode. */
    manualCommands: number[];
    /** Wrench the controller asked for (body frame), and what the rotors gave. */
    requestedWrench: number[] = [0, 0, 0, 0, 0, 0];
    achievedWrench: number[] = [0, 0, 0, 0, 0, 0];
    /** Number of steps in which the floor stopped the craft. */
    groundContacts = 0;

    private balanceDesign: BalanceDesign | null = null;

    constructor(config: VehicleConfig, mode: ControlModeId = 'hold', balance?: BalanceDesign) {
        this.config = config;
        this.allocator = new Allocator(config);
        this.mode = mode;
        this.commands = config.rotors.map(() => 0);
        this.manualCommands = config.rotors.map(() => 0);
        if (balance) this.balanceDesign = balance;
    }

    /** The balance regulator for this vehicle, designed on first use. */
    get balance(): BalanceDesign {
        if (!this.balanceDesign) this.balanceDesign = designBalance(this.config);
        return this.balanceDesign;
    }

    /** Put the craft and the target back at the start, at rest. */
    reset(): void {
        this.position.set(...START_POSITION);
        this.velocity.set(0, 0, 0);
        this.orientation.set(1, 0, 0, 0);
        this.angularVelocity.set(0, 0, 0);
        this.targetPosition.set(...START_POSITION);
        this.targetOrientation.set(1, 0, 0, 0);
        this.targetVelocity.set(0, 0, 0);
        this.targetAngularVelocity.set(0, 0, 0);
        this.targetHeading = 0;
        this.commands.fill(0);
        this.manualCommands.fill(0);
        this.requestedWrench.fill(0);
        this.achievedWrench.fill(0);
        this.time = 0;
        this.groundContacts = 0;
    }

    /** Move the target to where the craft is now (attitude included). */
    retarget(): void {
        this.targetPosition.copy(this.position);
        this.targetOrientation.copy(this.orientation);
        const forward = this.rotate(this.orientation, new Vector3(1, 0, 0));
        // Heading of the nose, unless the nose points straight up or down, where there is none.
        if (Math.hypot(forward.x, forward.y) > 1e-6) this.targetHeading = Math.atan2(forward.y, forward.x);
        this.targetVelocity.set(0, 0, 0);
        this.targetAngularVelocity.set(0, 0, 0);
    }

    /** An instantaneous shove: velocity change in the world frame, spin change in the body frame. */
    kick(deltaVelocity: Vector3, deltaAngularVelocity: Vector3): void {
        this.velocity.addInPlace(deltaVelocity);
        this.angularVelocity.addInPlace(deltaAngularVelocity);
    }

    private rotate(q: Quaternion, v: Vector3): Vector3 {
        const r = q.rotateVector(v);
        return new Vector3(r.x, r.y, r.z);
    }

    /** Advance the target pose according to pilot input. */
    private advanceTarget(input: PilotInput, dt: number): void {
        const local = new Vector3(input.forward, input.left, input.up).scale(TARGET_SPEED);
        this.targetVelocity = this.rotate(this.targetOrientation, local);
        this.targetPosition.addScaledInPlace(this.targetVelocity, dt);
        // No craft can follow a target through the floor.
        if (this.targetPosition.z < GROUND_HEIGHT) {
            this.targetPosition.z = GROUND_HEIGHT;
            if (this.targetVelocity.z < 0) this.targetVelocity.z = 0;
        }
        // Body axes: x forward, y left, z up. Positive pitch (nose up) is a negative rotation about y.
        this.targetAngularVelocity.set(input.roll, -input.pitch, input.yaw).scaleInPlace(TARGET_TURN_RATE);
        this.targetOrientation.integrate(this.targetAngularVelocity, dt);
        this.targetHeading += input.yaw * TARGET_TURN_RATE * dt;
    }

    /** The wrench a wrench-requesting mode asks for, in the body frame. */
    private desiredWrench(): number[] | null {
        if (this.mode === 'manual' || this.mode === 'balance') return null;
        const m = this.config.mass;
        const toBody = this.orientation.conjugate();

        // Position: PD on world-frame error, plus the craft's weight.
        const ep = this.targetPosition.subtract(this.position);
        const ev = this.targetVelocity.subtract(this.velocity);
        const P = GAINS.positionP, D = GAINS.positionD;
        const forceWorld = new Vector3(
            m * (P[0] * ep.x + D[0] * ev.x),
            m * (P[1] * ep.y + D[1] * ev.y),
            m * (P[2] * ep.z + D[2] * ev.z + GRAVITY),
        );
        const force = this.rotate(toBody, forceWorld);
        if (this.mode === 'position') return [force.x, force.y, force.z, 0, 0, 0];

        // Attitude: PD on the rotation that takes the body to the target,
        // expressed in the body frame.
        const e = this.orientation.errorTo(this.targetOrientation);  // world frame, ~ angle * axis
        const errorBody = this.rotate(toBody, new Vector3(e.x, e.y, e.z));
        const targetRateBody = this.rotate(toBody, this.rotate(this.targetOrientation, this.targetAngularVelocity));
        const rateError = targetRateBody.subtract(this.angularVelocity);
        return [
            force.x, force.y, force.z,
            GAINS.attitudeP * errorBody.x + GAINS.attitudeD * rateError.x,
            GAINS.attitudeP * errorBody.y + GAINS.attitudeD * rateError.y,
            GAINS.attitudeP * errorBody.z + GAINS.attitudeD * rateError.z,
        ];
    }

    /**
     * Rotor commands from the balance regulator: hover commands minus gain times
     * the state error, with the error measured in the body frame against a level
     * attitude at the target heading.
     */
    private balanceCommands(): number[] {
        const design = this.balance;
        const toBody = this.orientation.conjugate();
        const ep = this.rotate(toBody, this.position.subtract(this.targetPosition));
        const ev = this.rotate(toBody, this.velocity.subtract(this.targetVelocity));
        const heading = this.targetHeading;
        const level = new Quaternion(Math.cos(heading / 2), 0, 0, Math.sin(heading / 2));
        const e = this.orientation.errorTo(level);  // rotation that would take the body to level, world frame
        const tilt = this.rotate(toBody, new Vector3(-e.x, -e.y, -e.z));
        const o = this.angularVelocity;
        const x = [ep.x, ep.y, ep.z, ev.x, ev.y, ev.z, tilt.x, tilt.y, tilt.z, o.x, o.y, o.z];
        return design.hoverCommands.map((u0, i) => {
            let u = u0;
            const row = design.gain[i];
            for (let k = 0; k < 12; k++) u -= row[k] * x[k];
            return u;
        });
    }

    /** dω/dt from Euler's equations for a given body torque. */
    private angularAcceleration(o: number[], torque: number[]): number[] {
        const I = this.config.inertia;
        const Lx = I[0] * o[0], Ly = I[1] * o[1], Lz = I[2] * o[2];
        return [
            (torque[0] - (o[1] * Lz - o[2] * Ly)) / I[0],
            (torque[1] - (o[2] * Lx - o[0] * Lz)) / I[1],
            (torque[2] - (o[0] * Ly - o[1] * Lx)) / I[2],
        ];
    }

    /** One fixed step: move the target, run the controller, integrate the body. */
    step(input: PilotInput = NO_INPUT, dt: number = TIME_STEP): void {
        this.advanceTarget(input, dt);

        if (this.mode === 'balance' && this.balance.available) {
            const wanted = this.balanceCommands();
            this.requestedWrench = this.allocator.wrenchOf(wanted);
            this.commands = this.allocator.clamp(wanted);
        } else if (this.mode === 'manual' || this.mode === 'balance') {
            // Manual, or a balance mode with nothing to balance around: the sliders decide.
            this.commands = this.allocator.clamp(this.manualCommands);
            this.requestedWrench = this.allocator.wrenchOf(this.commands);
        } else {
            const wrench = this.desiredWrench()!;
            this.requestedWrench = wrench;
            this.commands = this.allocator.allocate(wrench);
        }
        const w = this.allocator.wrenchOf(this.commands);
        this.achievedWrench = w;

        // Translation, world frame: m a = R F + m g
        const forceWorld = this.rotate(this.orientation, new Vector3(w[0], w[1], w[2]));
        const m = this.config.mass;
        this.velocity.x += (forceWorld.x / m) * dt;
        this.velocity.y += (forceWorld.y / m) * dt;
        this.velocity.z += (forceWorld.z / m - GRAVITY) * dt;
        this.position.addScaledInPlace(this.velocity, dt);

        // Rotation, body frame (Euler's equations): I ω' = τ − ω × (I ω), torque held over the step.
        // Fourth-order Runge-Kutta: accurate while the body turns through a small angle per step
        // (npm run verify, section 9, checks one free-spin case); it degrades at very high spin.
        const o = this.angularVelocity;
        const torque = [w[3], w[4], w[5]];
        const o0 = [o.x, o.y, o.z];
        const add = (a: number[], b: number[], h: number) => [a[0] + h * b[0], a[1] + h * b[1], a[2] + h * b[2]];
        const k1 = this.angularAcceleration(o0, torque);
        const k2 = this.angularAcceleration(add(o0, k1, dt / 2), torque);
        const k3 = this.angularAcceleration(add(o0, k2, dt / 2), torque);
        const k4 = this.angularAcceleration(add(o0, k3, dt), torque);
        const o1 = [0, 1, 2].map(i => o0[i] + (dt / 6) * (k1[i] + 2 * k2[i] + 2 * k3[i] + k4[i]));
        o.set(o1[0], o1[1], o1[2]);
        // Turn the body by the mean rate over the step, exactly.
        this.orientation.integrate({ x: (o0[0] + o1[0]) / 2, y: (o0[1] + o1[1]) / 2, z: (o0[2] + o1[2]) / 2 }, dt);

        // The floor: it stops downward motion and does nothing else.
        if (this.position.z <= GROUND_HEIGHT && this.velocity.z < 0) {
            this.position.z = GROUND_HEIGHT;
            this.velocity.z = 0;
            this.groundContacts++;
        }
        this.time += dt;
    }

    /** Distance from the target, metres. */
    positionError(): number {
        return this.position.subtract(this.targetPosition).magnitude();
    }

    /** Angle between the body's attitude and the target attitude, radians (0..π). */
    attitudeError(): number {
        const q = this.targetOrientation.multiply(this.orientation.conjugate());
        const v = Math.sqrt(q.x * q.x + q.y * q.y + q.z * q.z);
        return 2 * Math.atan2(v, Math.abs(q.w));
    }

    /** Spin rate, rad/s. */
    spinRate(): number {
        return this.angularVelocity.magnitude();
    }

    /** Size of the part of the requested wrench the rotors did not deliver. */
    wrenchShortfall(): number {
        let s = 0;
        for (let i = 0; i < 6; i++) s += (this.requestedWrench[i] - this.achievedWrench[i]) ** 2;
        return Math.sqrt(s);
    }
}
