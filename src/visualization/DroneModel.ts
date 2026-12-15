import * as THREE from 'three';
import { VehicleConfig } from '../vehicle/types';
import { buildAllocationMatrix } from '../vehicle/allocation';

const SPIN_COLOURS = { 1: 0xff8a3d, [-1]: 0x3db8ff } as Record<number, number>;
const REVERSE_COLOUR = 0xff3df2;
const SATURATED_COLOUR = 0xff2b2b;
const Z = new THREE.Vector3(0, 0, 1);

/** Metres of arrow per newton of thrust. */
const ARROW_SCALE = 0.12;

/**
 * Draws any vehicle from its rotor list: the frame, a disc per rotor lying
 * in the rotor's plane, a nose marker along body +x, and one arrow per
 * rotor showing the force it is applying to the craft.
 */
export class DroneModel extends THREE.Group {
    private arrows: THREE.ArrowHelper[] = [];
    private discs: THREE.Mesh[] = [];
    private hubs: THREE.Vector3[] = [];
    private axes: THREE.Vector3[] = [];
    private disposables: { dispose(): void }[] = [];
    showThrust = true;

    constructor(config: VehicleConfig, ghost = false) {
        super();
        const opacity = ghost ? 0.25 : 1;
        const track = <T extends { dispose(): void }>(x: T): T => { this.disposables.push(x); return x; };

        // Frame
        const points: number[] = [];
        for (const [a, b] of config.frame) points.push(...a, ...b);
        const frameGeometry = track(new THREE.BufferGeometry());
        frameGeometry.setAttribute('position', new THREE.Float32BufferAttribute(points, 3));
        const frameMaterial = track(new THREE.LineBasicMaterial({ color: ghost ? 0x66ff99 : 0xcccccc, transparent: ghost, opacity }));
        this.add(new THREE.LineSegments(frameGeometry, frameMaterial));

        // Nose marker: body +x is "forward".
        const nose = new THREE.ArrowHelper(new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 0, 0), 0.9, ghost ? 0x66ff99 : 0xffffff, 0.25, 0.12);
        if (ghost) {
            for (const m of [nose.line.material, nose.cone.material] as THREE.Material[]) { m.transparent = true; m.opacity = 0.5; }
        }
        this.add(nose);
        this.disposables.push(nose);
        if (ghost) return;

        const centre = new THREE.Mesh(track(new THREE.SphereGeometry(0.07)), track(new THREE.MeshPhongMaterial({ color: 0xffffff })));
        this.add(centre);

        // Thrust axes come from the allocation matrix so the picture cannot disagree with the physics.
        const A = buildAllocationMatrix(config);
        const discGeometry = track(new THREE.CylinderGeometry(0.28, 0.28, 0.03, 24));
        discGeometry.rotateX(Math.PI / 2); // cylinder axis -> z
        const ringGeometry = track(new THREE.TorusGeometry(0.3, 0.02, 8, 32));
        config.rotors.forEach((rotor, i) => {
            const hub = new THREE.Vector3(...rotor.position);
            const axis = new THREE.Vector3(A[0][i], A[1][i], A[2][i]);
            this.hubs.push(hub);
            this.axes.push(axis);
            const turn = new THREE.Quaternion().setFromUnitVectors(Z, axis);

            const material = track(new THREE.MeshPhongMaterial({
                color: SPIN_COLOURS[rotor.spin], emissive: SPIN_COLOURS[rotor.spin], emissiveIntensity: 0.15,
                transparent: true, opacity: 0.75, side: THREE.DoubleSide,
            }));
            const disc = new THREE.Mesh(discGeometry, material);
            disc.position.copy(hub);
            disc.quaternion.copy(turn);
            this.discs.push(disc);
            this.add(disc);

            // Reversible rotors get a white rim, one-way rotors a dark one.
            const rim = new THREE.Mesh(ringGeometry, track(new THREE.MeshBasicMaterial({ color: rotor.reversible ? 0xffffff : 0x555555 })));
            rim.position.copy(hub);
            rim.quaternion.copy(turn);
            this.add(rim);

            const arrow = new THREE.ArrowHelper(axis, hub, 0.01, SPIN_COLOURS[rotor.spin], 0.2, 0.12);
            arrow.visible = false;
            this.arrows.push(arrow);
            this.add(arrow);
        });
    }

    setPose(position: { x: number; y: number; z: number }, q: { w: number; x: number; y: number; z: number }): void {
        this.position.set(position.x, position.y, position.z);
        this.quaternion.set(q.x, q.y, q.z, q.w);
    }

    /** Arrows point the way each rotor is pushing the craft. */
    setThrusts(commands: number[], atLimit: boolean[]): void {
        this.arrows.forEach((arrow, i) => {
            const u = commands[i];
            const length = Math.abs(u) * ARROW_SCALE;
            (this.discs[i].material as THREE.MeshPhongMaterial).emissiveIntensity = 0.15 + Math.min(0.85, Math.abs(u) * 0.06);
            if (!this.showThrust || length < 0.02) { arrow.visible = false; return; }
            arrow.visible = true;
            arrow.setDirection(u >= 0 ? this.axes[i] : this.axes[i].clone().negate());
            arrow.setLength(length, Math.min(0.2, length * 0.5), Math.min(0.12, length * 0.3));
            arrow.setColor(atLimit[i] ? SATURATED_COLOUR : u >= 0 ? 0xffe14d : REVERSE_COLOUR);
        });
    }

    dispose(): void {
        for (const d of this.disposables) d.dispose();
        for (const a of this.arrows) a.dispose();
        this.removeFromParent();
    }
}

/** A fading line through the craft's recent positions. */
export class Trail {
    readonly line: THREE.Line;
    private positions: Float32Array;
    private count = 0;
    private readonly capacity = 2000;

    constructor() {
        this.positions = new Float32Array(this.capacity * 3);
        const geometry = new THREE.BufferGeometry();
        geometry.setAttribute('position', new THREE.BufferAttribute(this.positions, 3));
        geometry.setDrawRange(0, 0);
        this.line = new THREE.Line(geometry, new THREE.LineBasicMaterial({ color: 0x00e5ff, transparent: true, opacity: 0.7 }));
        this.line.frustumCulled = false;
    }

    push(p: { x: number; y: number; z: number }): void {
        if (this.count === this.capacity) {
            this.positions.copyWithin(0, 3);
            this.count--;
        }
        this.positions.set([p.x, p.y, p.z], this.count * 3);
        this.count++;
        this.line.geometry.attributes.position.needsUpdate = true;
        this.line.geometry.setDrawRange(0, this.count);
    }

    clear(): void {
        this.count = 0;
        this.line.geometry.setDrawRange(0, 0);
    }
}
