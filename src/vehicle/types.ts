/**
 * A vehicle is a rigid body plus a list of rotors. Everything the simulator
 * knows about what a vehicle can do is derived from this data.
 */

export type Triple = [number, number, number];

export interface Rotor {
    /** Short label shown in the UI. */
    label: string;
    /** Hub position in the body frame, metres from the centre of mass. */
    position: Triple;
    /** Direction of the force a positive command produces (body frame). Normalised on load. */
    axis: Triple;
    /**
     * Spin handedness. A command u produces a reaction torque
     * spin * torqueRatio * u about `axis`.
     */
    spin: 1 | -1;
    /** Reversible rotors accept commands in [-maxThrust, maxThrust]; one-way rotors in [0, maxThrust]. */
    reversible: boolean;
}

export interface VehicleConfig {
    id: string;
    name: string;
    /** What the thing is, in a sentence or two. Says nothing about what it can do. */
    description: string;
    rotors: Rotor[];
    /** kg */
    mass: number;
    /** Principal moments of inertia about the body axes, kg·m². */
    inertia: Triple;
    /** Reaction torque per unit thrust, metres (N·m per N). */
    torqueRatio: number;
    /** Largest thrust magnitude a rotor can produce, newtons. */
    maxThrust: number;
    /**
     * Length used to put force and torque on the same footing when computing
     * singular values (torque rows are divided by it). Metres.
     */
    characteristicLength: number;
    /** Pairs of body-frame points drawn as the airframe. Cosmetic. */
    frame: [Triple, Triple][];
}

/** How the rotor list is adjusted before use: a one-click way to compare rotor types. */
export type RotorOverride = 'as-designed' | 'all-reversible' | 'all-one-way';

export const ROTOR_OVERRIDES: { id: RotorOverride; label: string }[] = [
    { id: 'as-designed', label: 'As designed' },
    { id: 'all-reversible', label: 'All reversible' },
    { id: 'all-one-way', label: 'All one-way' },
];

export function applyRotorOverride(config: VehicleConfig, override: RotorOverride): VehicleConfig {
    if (override === 'as-designed') return config;
    const reversible = override === 'all-reversible';
    return { ...config, rotors: config.rotors.map(r => ({ ...r, reversible })) };
}
