import { Rotor, Triple, VehicleConfig } from './types';

/**
 * The vehicles. Each is a body plus a rotor list; nothing here states what
 * a vehicle can or cannot do. That is computed in allocation.ts.
 *
 * All of them share one body (mass, inertia, rotor strength, reaction
 * torque ratio) so that the only thing that differs is the rotor layout.
 */
const BODY = {
    mass: 1.0,
    inertia: [0.02, 0.02, 0.02] as Triple,
    torqueRatio: 0.1,
    maxThrust: 15,
    characteristicLength: 1.0,
};

/** Half the edge of the cube every layout is inscribed in, metres. */
const L = 1.0;

function edgesBetween(points: Triple[], pairs: [number, number][]): [Triple, Triple][] {
    return pairs.map(([a, b]) => [points[a], points[b]]);
}

const CUBE_CORNERS: Triple[] = [];
for (const x of [-L, L]) for (const y of [-L, L]) for (const z of [-L, L]) CUBE_CORNERS.push([x, y, z]);

/** The twelve edges of the cube: corner pairs differing in exactly one coordinate. */
const CUBE_FRAME: [Triple, Triple][] = [];
for (let a = 0; a < CUBE_CORNERS.length; a++) {
    for (let b = a + 1; b < CUBE_CORNERS.length; b++) {
        const differing = [0, 1, 2].filter(k => CUBE_CORNERS[a][k] !== CUBE_CORNERS[b][k]).length;
        if (differing === 1) CUBE_FRAME.push([CUBE_CORNERS[a], CUBE_CORNERS[b]]);
    }
}

// ---------------------------------------------------------------- tetrahedron

const TETRA_VERTICES: Triple[] = [
    [L, L, L],
    [L, -L, -L],
    [-L, L, -L],
    [-L, -L, L],
];
const TETRA_FRAME = edgesBetween(TETRA_VERTICES, [[0, 1], [0, 2], [0, 3], [1, 2], [1, 3], [2, 3]]);

function tetraRotors(spins: (1 | -1)[]): Rotor[] {
    return TETRA_VERTICES.map((v, i) => ({
        label: `V${i + 1}`,
        position: v,
        axis: v, // radial: straight out from the centre
        spin: spins[i],
        reversible: true,
    }));
}

// ----------------------------------------------------------------------- cube

const AXIS_NAMES = ['x', 'y', 'z'];

function axisVector(k: number, sign: number): Triple {
    const v: Triple = [0, 0, 0];
    v[k] = sign;
    return v;
}

/** One rotor at each face centre, thrusting along the outward face normal. */
function cubeNormalRotors(): Rotor[] {
    const rotors: Rotor[] = [];
    for (let k = 0; k < 3; k++) {
        for (const sign of [1, -1]) {
            rotors.push({
                label: `${sign > 0 ? '+' : '−'}${AXIS_NAMES[k]}`,
                position: axisVector(k, sign * L),
                axis: axisVector(k, sign),
                // Opposite faces carry opposite handedness about their own outward normals.
                spin: sign > 0 ? 1 : -1,
                reversible: true,
            });
        }
    }
    return rotors;
}

/**
 * One rotor at each face centre, thrusting along the face (tangent to it).
 * The pair on the ±x faces thrusts along y, the ±y pair along z, the ±z pair along x.
 */
function cubeTangentRotors(): Rotor[] {
    const rotors: Rotor[] = [];
    for (let k = 0; k < 3; k++) {
        for (const sign of [1, -1]) {
            rotors.push({
                label: `${sign > 0 ? '+' : '−'}${AXIS_NAMES[k]}`,
                position: axisVector(k, sign * L),
                axis: axisVector((k + 1) % 3, 1),
                spin: sign > 0 ? 1 : -1,
                reversible: true,
            });
        }
    }
    return rotors;
}

// ------------------------------------------------------- searched layouts
//
// The axes of these two layouts were found by scripts/design-search.ts
// (seeded, reproducible), which looks for layouts that work with one-way
// rotors. They are plain data like every other layout.

/** Seven rotors on a regular heptagon in the body xy-plane. */
const SEVEN_AXES: Triple[] = [
    [0.5128, -0.8569, 0.0526],
    [-0.3769, -0.0334, 0.9256],
    [-0.6617, -0.506, -0.5533],
    [-0.0734, 0.8335, -0.5476],
    [-0.4573, 0.2183, 0.8621],
    [0.9484, 0.1967, 0.2488],
    [0.1069, 0.1481, -0.9832],
];
const SEVEN_HUBS: Triple[] = SEVEN_AXES.map((_, i) => {
    const angle = (2 * Math.PI * i) / SEVEN_AXES.length;
    return [L * Math.cos(angle), L * Math.sin(angle), 0];
});
const SEVEN_FRAME: [Triple, Triple][] = SEVEN_HUBS.flatMap((hub, i) => [
    [[0, 0, 0], hub] as [Triple, Triple],
    [hub, SEVEN_HUBS[(i + 1) % SEVEN_HUBS.length]] as [Triple, Triple],
]);

function sevenRotors(): Rotor[] {
    return SEVEN_HUBS.map((hub, i) => ({
        label: `R${i + 1}`,
        position: hub,
        axis: SEVEN_AXES[i],
        spin: i % 2 ? -1 : 1,
        reversible: false,
    }));
}

/**
 * Eight rotors at the corners of the cube, each thrusting along a
 * face diagonal perpendicular to its own radius.
 */
const EIGHT: { corner: Triple; axis: Triple }[] = [
    { corner: [-1, -1, -1], axis: [0, 1, -1] },
    { corner: [-1, -1, 1], axis: [0, -1, -1] },
    { corner: [-1, 1, -1], axis: [-1, 0, 1] },
    { corner: [-1, 1, 1], axis: [1, 0, 1] },
    { corner: [1, -1, -1], axis: [1, 0, 1] },
    { corner: [1, -1, 1], axis: [-1, 0, 1] },
    { corner: [1, 1, -1], axis: [0, -1, -1] },
    { corner: [1, 1, 1], axis: [0, 1, -1] },
];

function eightRotors(): Rotor[] {
    return EIGHT.map(({ corner, axis }, i) => ({
        label: `C${i + 1}`,
        position: [corner[0] * L, corner[1] * L, corner[2] * L],
        axis,
        // Handedness alternates between neighbouring corners.
        spin: corner[0] * corner[1] * corner[2] > 0 ? 1 : -1,
        reversible: false,
    }));
}

export const CONFIGS: VehicleConfig[] = [
    {
        id: 'tetra-same',
        name: 'Tetrahedron, same spin',
        description:
            'The original idea: a rotor at each vertex of a tetrahedron, thrusting straight out from the centre, ' +
            'every rotor built with the same handedness.',
        rotors: tetraRotors([1, 1, 1, 1]),
        frame: TETRA_FRAME,
        ...BODY,
    },
    {
        id: 'tetra-alternating',
        name: 'Tetrahedron, mixed spin',
        description:
            'The same tetrahedron with half of its rotors built with the opposite handedness.',
        rotors: tetraRotors([1, -1, -1, 1]),
        frame: TETRA_FRAME,
        ...BODY,
    },
    {
        id: 'cube-normal',
        name: 'Cube, face-normal rotors',
        description:
            'A rotor in the middle of each face of a cube, thrusting straight out through the face, ' +
            'like the tetrahedron\'s radial rotors. Every thrust line passes through the centre, so there are no ' +
            'lever arms: any torque has to come from rotor reaction. Opposite rotors have opposite handedness.',
        rotors: cubeNormalRotors(),
        frame: CUBE_FRAME,
        ...BODY,
    },
    {
        id: 'cube-tangent',
        name: 'Cube, face-tangent rotors',
        description:
            'A rotor in the middle of each face of a cube, turned on its side so that it thrusts along the face. ' +
            'Opposite rotors thrust the same way: together they push, against each other they twist with the ' +
            'whole width of the cube as a lever.',
        rotors: cubeTangentRotors(),
        frame: CUBE_FRAME,
        ...BODY,
    },
    {
        id: 'ring-tilted',
        name: 'Ring, tilted rotors',
        description:
            'Rotors evenly spaced on a ring, each tilted in its own direction. The tilts were found by a ' +
            'numerical search for a layout that does not need its rotors to reverse (scripts/design-search.ts).',
        rotors: sevenRotors(),
        frame: SEVEN_FRAME,
        ...BODY,
    },
    {
        id: 'cube-corners',
        name: 'Cube, corner rotors',
        description:
            'A rotor at each corner of a cube, thrusting along a face diagonal, square to the line from the ' +
            'centre to its corner. Also found by a search for a layout that does not need its rotors to reverse.',
        rotors: eightRotors(),
        frame: CUBE_FRAME,
        ...BODY,
    },
];

export function findConfig(id: string): VehicleConfig | undefined {
    return CONFIGS.find(c => c.id === id);
}
