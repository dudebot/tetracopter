import { Scene } from './visualization/Scene';
import { DroneModel, Trail } from './visualization/DroneModel';
import { Vector3 } from './math/vector3';
import { CONFIGS, findConfig } from './vehicle/configs';
import { AllocationAnalysis, analyseAllocation, WRENCH_LABELS } from './vehicle/allocation';
import { capabilitySentences, formatCondition, formatDirection, WRENCH_DIMENSION } from './vehicle/describe';
import { applyRotorOverride, ROTOR_OVERRIDES, RotorOverride, VehicleConfig } from './vehicle/types';
import { ControlModeId, GROUND_HEIGHT, MODES, NO_INPUT, PilotInput, Simulation, TIME_STEP } from './sim/Simulation';
import { BalanceDesign, designBalance } from './sim/balance';
import { PROBE, ProbeResult, ProbeRun, Verdict, VERDICT_LABEL } from './sim/probe';
import { COMMAND_KEYS, CommandId, FLIGHT_KEYS, KEY_MAP } from './ui/keys';

/** Most simulation steps taken per rendered frame; beyond this the simulation runs slow rather than stalling the page. */
const MAX_STEPS_PER_FRAME = 120;

/** Simulation steps of a background shove test run per slice, so the page keeps drawing while it runs. */
const PROBE_SLICE = 800;

/** Rotation per controller update (radians) beyond which the display warns that the time step is too coarse. */
const COARSE_STEP_ANGLE = 0.5;

const VERDICT_CLASS: Record<Verdict, string> = {
    'holds': 'good',
    'position-only': 'warn',
    'fails': 'warn',
    'unstable': 'bad',
};

const COMMAND_BUTTONS: { command: CommandId; label: string }[] = [
    { command: 'reset', label: 'Reset' },
    { command: 'kick', label: 'Shove' },
    { command: 'retarget', label: 'Hold here' },
    { command: 'pause', label: 'Pause' },
];

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text = ''): HTMLElementTagNameMap[K] {
    const e = document.createElement(tag);
    if (className) e.className = className;
    if (text) e.textContent = text;
    return e;
}

function byId(id: string): HTMLElement {
    const e = document.getElementById(id);
    if (!e) throw new Error(`missing #${id}`);
    return e;
}

const fmt = (x: number, digits = 2) => (Math.abs(x) < 0.5 * 10 ** -digits ? 0 : x).toFixed(digits);

class App {
    private scene = new Scene();
    private trail = new Trail();
    private model!: DroneModel;
    private ghost!: DroneModel;

    private baseConfig: VehicleConfig = CONFIGS[0];
    private override: RotorOverride = 'as-designed';
    private modeId: ControlModeId = MODES[0].id;
    private config!: VehicleConfig;
    private sim!: Simulation;
    private analysis!: AllocationAnalysis;

    private analysisCache = new Map<string, AllocationAnalysis>();
    private probeCache = new Map<string, ProbeResult>();
    private balanceCache = new Map<string, BalanceDesign>();
    private probeQueue: { config: VehicleConfig; key: string; mode: ControlModeId; balance: BalanceDesign }[] = [];
    private probeTimer = 0;
    private probeRun: { key: string; run: ProbeRun } | null = null;

    private held = new Set<string>();
    private paused = false;
    private following = true;
    private showTrail = true;
    private lastFrame = 0;
    private accumulator = 0;
    private frame = 0;

    private rotorRows: { row: HTMLElement; slider: HTMLInputElement; value: HTMLElement; state: HTMLElement }[] = [];
    private liveCells: Record<string, HTMLElement> = {};
    private wrenchCells: HTMLElement[][] = [];
    private pauseButton!: HTMLButtonElement;

    constructor() {
        this.scene.add(this.trail.line);
        this.scene.setCameraTarget(0, 0, 3);
        this.scene.setCameraPosition(-7, -3.5, 6);
        this.readHash();
        this.buildStaticUi();
        this.selectVehicle(this.baseConfig, this.override);
        this.bindKeys();
        // Editing the address bar or following a link to another setup applies it.
        window.addEventListener('hashchange', () => {
            const before = `${this.baseConfig.id}|${this.override}|${this.modeId}`;
            this.readHash();
            if (before === `${this.baseConfig.id}|${this.override}|${this.modeId}`) return;
            this.selectVehicle(this.baseConfig, this.override);
            this.selectMode(this.modeId);
        });
        requestAnimationFrame(t => this.animate(t));
        // A handle for automated checks; the page itself does not use it.
        (window as unknown as { tetracopter: unknown }).tetracopter = {
            state: () => ({
                vehicle: this.baseConfig.id,
                rotorType: this.override,
                mode: this.modeId,
                time: this.sim.time,
                positionError: this.sim.positionError(),
                attitudeError: this.sim.attitudeError(),
                spinRate: this.sim.spinRate(),
                position: this.sim.position.toArray(),
                target: this.sim.targetPosition.toArray(),
                commands: [...this.sim.commands],
                rank: this.analysis.rank,
                paused: this.paused,
            }),
        };
    }

    // ------------------------------------------------------------ selection

    private variantKey(base: VehicleConfig, override: RotorOverride): string {
        return `${base.id}|${override}`;
    }

    private analysisFor(base: VehicleConfig, override: RotorOverride): AllocationAnalysis {
        const key = this.variantKey(base, override);
        let a = this.analysisCache.get(key);
        if (!a) {
            a = analyseAllocation(applyRotorOverride(base, override));
            this.analysisCache.set(key, a);
        }
        return a;
    }

    private balanceFor(base: VehicleConfig, override: RotorOverride): BalanceDesign {
        const key = this.variantKey(base, override);
        let b = this.balanceCache.get(key);
        if (!b) {
            b = designBalance(applyRotorOverride(base, override));
            this.balanceCache.set(key, b);
        }
        return b;
    }

    private readHash(): void {
        const params = new URLSearchParams(location.hash.slice(1));
        const base = findConfig(params.get('v') || '');
        if (base) this.baseConfig = base;
        const override = ROTOR_OVERRIDES.find(o => o.id === params.get('r'));
        if (override) this.override = override.id;
        const mode = MODES.find(m => m.id === params.get('m'));
        if (mode) this.modeId = mode.id;
    }

    private writeHash(): void {
        const params = new URLSearchParams({ v: this.baseConfig.id, r: this.override, m: this.modeId });
        history.replaceState(null, '', `#${params.toString()}`);
    }

    private selectVehicle(base: VehicleConfig, override: RotorOverride, updateHash = true): void {
        this.baseConfig = base;
        this.override = override;
        this.config = applyRotorOverride(base, override);
        this.analysis = this.analysisFor(base, override);
        const balance = this.balanceFor(base, override);
        // A mode that does not exist for this vehicle falls back to the first one.
        if (this.modeId === 'balance' && !balance.available) this.modeId = MODES[0].id;
        this.sim = new Simulation(this.config, this.modeId, balance);

        this.model?.dispose();
        this.ghost?.dispose();
        this.model = new DroneModel(this.config);
        this.ghost = new DroneModel(this.config, true);
        this.scene.add(this.ghost);
        this.scene.add(this.model);
        this.trail.clear();
        this.accumulator = 0;

        this.buildRotorRows();
        this.renderAnalysis();
        this.queueProbes();
        this.renderChoices();
        this.renderExplanation();
        if (updateHash) this.writeHash();
    }

    private selectMode(mode: ControlModeId): void {
        if (mode === 'balance' && !this.sim.balance.available) return;
        if (mode === 'manual' && this.modeId !== 'manual') {
            // Hand over smoothly: start from whatever the controller was commanding.
            this.sim.manualCommands = [...this.sim.commands];
        }
        this.modeId = mode;
        this.sim.mode = mode;
        this.rotorRows.forEach(r => { r.slider.disabled = mode !== 'manual'; });
        this.queueProbes();
        byId('rotorHint').textContent = mode === 'manual' ? '(drag to set)' : '(set by the controller)';
        this.renderChoices();
        this.renderExplanation();
        this.writeHash();
    }

    // ---------------------------------------------------------------- probes

    private probeKey(base: VehicleConfig, override: RotorOverride, mode: ControlModeId): string {
        return `${this.variantKey(base, override)}|${mode}`;
    }

    /** The controller whose shove-test verdict the vehicle list shows: the selected one, unless that is manual. */
    private badgeMode(): ControlModeId {
        return this.modeId === 'manual' ? MODES[0].id : this.modeId;
    }

    /** Queue the shove tests the UI wants, current vehicle first. They run a slice at a time between frames. */
    private queueProbes(): void {
        const wanted: { base: VehicleConfig; mode: ControlModeId }[] = [];
        for (const m of MODES) if (m.id !== 'manual') wanted.push({ base: this.baseConfig, mode: m.id });
        for (const base of CONFIGS) if (base !== this.baseConfig) wanted.push({ base, mode: this.badgeMode() });
        this.probeQueue = wanted
            .map(w => ({
                config: applyRotorOverride(w.base, this.override),
                key: this.probeKey(w.base, this.override, w.mode),
                mode: w.mode,
                balance: this.balanceFor(w.base, this.override),
            }))
            .filter(w => !this.probeCache.has(w.key) && (w.mode !== 'balance' || w.balance.available));
        this.pumpProbes();
    }

    private pumpProbes(): void {
        if (this.probeTimer) return;
        if (!this.probeRun) {
            const job = this.probeQueue.shift();
            if (!job) return;
            if (this.probeCache.has(job.key)) { this.pumpProbes(); return; }
            this.probeRun = { key: job.key, run: new ProbeRun(job.config, job.mode, job.balance) };
        }
        this.probeTimer = window.setTimeout(() => {
            this.probeTimer = 0;
            const current = this.probeRun;
            if (current) {
                const result = current.run.advance(PROBE_SLICE);
                if (result) {
                    this.probeCache.set(current.key, result);
                    this.probeRun = null;
                    this.refreshBadges();
                    this.renderVerdict();
                }
            }
            this.pumpProbes();
        }, 0);
    }

    // -------------------------------------------------------------- static UI

    private buildStaticUi(): void {
        byId('lesson').textContent =
            `A rigid body has ${WRENCH_DIMENSION} degrees of freedom. To hold any position at any attitude a craft must be ` +
            `able to push and twist in ${WRENCH_DIMENSION} independent ways. Pick a vehicle and see what it can do.`;

        const overrides = byId('overrides');
        for (const o of ROTOR_OVERRIDES) {
            const b = el('button', '', o.label);
            b.dataset.override = o.id;
            b.addEventListener('click', () => this.selectVehicle(this.baseConfig, o.id));
            overrides.appendChild(b);
        }

        const commands = byId('commands');
        for (const c of COMMAND_BUTTONS) {
            const b = el('button', '', c.label);
            b.dataset.command = c.command;
            b.addEventListener('click', () => { this.runCommand(c.command); b.blur(); });
            commands.appendChild(b);
            if (c.command === 'pause') this.pauseButton = b;
        }

        const keymap = byId('keymap');
        for (const k of KEY_MAP) {
            const tr = el('tr');
            tr.append(el('td', '', k.keys), el('td', '', k.action));
            keymap.appendChild(tr);
        }

        const live = byId('live');
        const rows: [string, string][] = [
            ['positionError', 'Distance from target'],
            ['attitudeError', 'Angle off target attitude'],
            ['spin', 'Spin rate'],
            ['shortfall', 'Wrench not delivered'],
            ['time', 'Time'],
        ];
        for (const [key, label] of rows) {
            const tr = el('tr');
            const value = el('td');
            tr.append(el('td', '', label), value);
            live.appendChild(tr);
            this.liveCells[key] = value;
        }

        const wrench = byId('wrench');
        const head = el('tr');
        head.append(el('th', '', ''), el('th', '', 'asked'), el('th', '', 'delivered'), el('th', '', 'missing'));
        wrench.appendChild(head);
        WRENCH_LABELS.forEach((label, i) => {
            const tr = el('tr');
            const cells = [el('td'), el('td'), el('td')];
            tr.append(el('td', '', `${label} (${i < 3 ? 'N' : 'N·m'})`), ...cells);
            wrench.appendChild(tr);
            this.wrenchCells.push(cells);
        });
    }

    private verdictChip(result: ProbeResult | undefined): HTMLElement {
        if (!result) return el('span', 'chip', 'testing…');
        return el('span', `chip ${VERDICT_CLASS[result.verdict]}`, VERDICT_LABEL[result.verdict]);
    }

    /** The shove-test badge for a vehicle (under the badge controller) or for a controller (on this vehicle). */
    private vehicleBadge(base: VehicleConfig): HTMLElement {
        const badgeMode = this.badgeMode();
        if (badgeMode === 'balance' && !this.balanceFor(base, this.override).available) return el('span', 'chip', 'not available');
        return this.verdictChip(this.probeCache.get(this.probeKey(base, this.override, badgeMode)));
    }

    private modeBadge(mode: ControlModeId): HTMLElement | null {
        if (mode === 'manual') return null;
        if (mode === 'balance' && !this.sim.balance.available) return el('span', 'chip', 'not available');
        return this.verdictChip(this.probeCache.get(this.probeKey(this.baseConfig, this.override, mode)));
    }

    /** Vehicle, rotor-type and controller pickers. Rebuilt only when the selection changes. */
    private renderChoices(): void {
        const vehicles = byId('vehicles');
        vehicles.replaceChildren();
        const badgeModeName = MODES.find(m => m.id === this.badgeMode())!.name;
        for (const base of CONFIGS) {
            const a = this.analysisFor(base, this.override);
            const b = el('button', base === this.baseConfig ? 'active' : '');
            b.dataset.vehicle = base.id;
            const badges = el('span');
            badges.append(
                el('span', `chip ${a.rank === WRENCH_DIMENSION ? 'good' : 'bad'}`, `rank ${a.rank}/${WRENCH_DIMENSION}`),
                ' ',
                el('span', 'badge'),
            );
            b.append(el('span', '', base.name), badges);
            b.title = `Badges: rank of the allocation matrix, and the shove-test verdict under "${badgeModeName}"`;
            b.addEventListener('click', () => { this.selectVehicle(base, this.override); b.blur(); });
            vehicles.appendChild(b);
        }

        byId('overrides').querySelectorAll('button').forEach(b => {
            b.classList.toggle('active', b.dataset.override === this.override);
        });

        const modes = byId('modes');
        modes.replaceChildren();
        for (const m of MODES) {
            const b = el('button', m.id === this.modeId ? 'active' : '');
            b.dataset.mode = m.id;
            b.append(el('span', '', m.name), el('span', 'badge'));
            if (m.id === 'balance' && !this.sim.balance.available) {
                b.disabled = true;
                b.title = this.sim.balance.reason;
            }
            b.addEventListener('click', () => { this.selectMode(m.id); b.blur(); });
            modes.appendChild(b);
        }
        this.refreshBadges();
    }

    /** Fill in the shove-test badges without touching the buttons themselves, so focus and clicks survive. */
    private refreshBadges(): void {
        byId('vehicles').querySelectorAll('button').forEach(b => {
            const base = findConfig(b.dataset.vehicle || '');
            if (base) b.querySelector('.badge')!.replaceChildren(this.vehicleBadge(base));
        });
        byId('modes').querySelectorAll('button').forEach(b => {
            const badge = this.modeBadge(b.dataset.mode as ControlModeId);
            b.querySelector('.badge')!.replaceChildren(...(badge ? [badge] : []));
        });
    }

    private renderExplanation(): void {
        const box = byId('explain');
        box.replaceChildren();
        box.append(el('p', '', this.config.description));
        for (const s of capabilitySentences(this.analysis)) box.append(el('p', '', s));

        const mode = MODES.find(m => m.id === this.modeId)!;
        box.append(el('p', 'dim', `${mode.name}: ${mode.description}`));

        const verdict = el('div');
        verdict.id = 'verdict';
        box.append(verdict);
        if (!this.sim.balance.available) {
            const balanceMode = MODES.find(m => m.id === 'balance')!;
            box.append(el('p', 'dim', `${balanceMode.name} is not available here. ${this.sim.balance.reason}`));
        }
        this.renderVerdict();
    }

    /** The shove-test result for the selected controller. */
    private renderVerdict(): void {
        const verdict = document.getElementById('verdict');
        if (!verdict) return;
        verdict.replaceChildren();
        verdict.className = '';
        verdict.hidden = this.modeId === 'manual';
        if (this.modeId === 'manual') return;
        const result = this.probeCache.get(this.probeKey(this.baseConfig, this.override, this.modeId));
        if (result) {
            verdict.className = VERDICT_CLASS[result.verdict];
            verdict.append(el('strong', VERDICT_CLASS[result.verdict], VERDICT_LABEL[result.verdict]), ` in the shove test. ${result.summary}`);
        } else {
            verdict.textContent = 'Running the shove test…';
        }
    }

    private renderAnalysis(): void {
        const a = this.analysis;
        byId('matrixSize').textContent = `${a.matrix.length} × ${a.rotorCount}`;

        const matrix = byId('matrix');
        matrix.replaceChildren();
        const head = el('tr');
        head.append(el('th'));
        for (const r of this.config.rotors) head.append(el('th', '', r.label));
        matrix.appendChild(head);
        a.matrix.forEach((row, i) => {
            const tr = el('tr');
            tr.append(el('td', '', WRENCH_LABELS[i]));
            for (const x of row) tr.append(el('td', Math.abs(x) < 5e-4 ? 'zero' : '', fmt(x, 2)));
            matrix.appendChild(tr);
        });

        const facts = byId('facts');
        facts.replaceChildren();
        const fact = (label: string, value: string, cls = '') => {
            const tr = el('tr');
            tr.append(el('td', '', label), el('td', cls, value));
            facts.appendChild(tr);
        };
        fact('Rank', `${a.rank} of ${WRENCH_DIMENSION}`, a.rank === WRENCH_DIMENSION ? 'good' : 'bad');
        fact('Singular values', a.singularValues.map(s => fmt(s, 2)).join('  '));
        fact('Condition number', formatCondition(a.conditionNumber));
        fact('Rotors', `${a.reversibleCount} reversible, ${a.oneWayCount} one-way`);
        fact('Every direction reachable', a.omnidirectional ? 'yes' : 'no', a.omnidirectional ? 'good' : 'bad');
        fact('Rests upright', a.restsUpright ? 'yes' : 'no', a.restsUpright ? 'good' : 'bad');
        fact('Full authority in', `${a.authoritySamples} of ${a.samples} orientations`,
            a.authoritySamples === a.samples ? 'good' : a.authoritySamples > 0 ? 'warn' : 'bad');
        if (a.constraints.length === 0) {
            fact('Fixed at zero', 'nothing', 'good');
        } else {
            a.constraints.forEach((v, i) => fact(i === 0 ? 'Fixed at zero' : '', formatDirection(v), 'bad'));
        }

        const axes = byId('axes');
        axes.replaceChildren();
        for (const sign of ['+', '−'] as const) {
            for (const axis of a.axes) {
                const ok = sign === '+' ? axis.plus : axis.minus;
                const cell = el('div', ok ? 'yes' : 'no', `${sign}${axis.label}`);
                cell.title = `${sign}${axis.label} on its own: ${ok ? 'reachable' : 'not reachable'}`;
                axes.appendChild(cell);
            }
        }
    }

    private buildRotorRows(): void {
        const box = byId('rotors');
        box.replaceChildren();
        this.rotorRows = this.config.rotors.map((rotor, i) => {
            const row = el('div', 'rotor');
            const slider = el('input');
            slider.type = 'range';
            slider.min = String(this.sim.allocator.lower[i]);
            slider.max = String(this.sim.allocator.upper[i]);
            slider.step = '0.1';
            slider.value = '0';
            slider.disabled = this.modeId !== 'manual';
            slider.addEventListener('input', () => { this.sim.manualCommands[i] = parseFloat(slider.value); });
            const value = el('span', 'value');
            const state = el('span', 'state');
            row.append(el('span', '', rotor.label), slider, value, state);
            row.title = `${rotor.reversible ? 'reversible' : 'one-way'}, spin ${rotor.spin > 0 ? '+' : '−'}`;
            box.appendChild(row);
            return { row, slider, value, state };
        });
        byId('rotorHint').textContent = this.modeId === 'manual' ? '(drag to set)' : '(set by the controller)';
    }

    // ------------------------------------------------------------- commands

    private runCommand(command: CommandId): void {
        switch (command) {
            case 'reset':
                this.sim.reset();
                this.trail.clear();
                this.paused = false;
                break;
            case 'kick':
                this.sim.kick(new Vector3(...PROBE.kickVelocity), new Vector3(...PROBE.kickSpin));
                break;
            case 'retarget':
                this.sim.retarget();
                break;
            case 'pause':
                this.paused = !this.paused;
                break;
            case 'thrust':
                this.model.showThrust = !this.model.showThrust;
                break;
            case 'trail':
                this.showTrail = !this.showTrail;
                this.trail.line.visible = this.showTrail;
                this.trail.clear();
                break;
            case 'follow':
                this.following = !this.following;
                break;
        }
        this.pauseButton.textContent = this.paused ? 'Resume' : 'Pause';
        this.pauseButton.classList.toggle('active', this.paused);
    }

    private bindKeys(): void {
        const flightCodes = new Set(FLIGHT_KEYS.flatMap(k => k.codes));
        // Keys pressed while a control has keyboard focus belong to that control (sliders use the
        // arrows, buttons use Space, Shift+Tab moves focus), so they do not fly the craft.
        const onControl = (e: KeyboardEvent) => e.target instanceof HTMLElement
            && e.target.closest('button, input, select, textarea, a, summary') !== null;
        window.addEventListener('focusin', e => {
            if (e.target instanceof HTMLElement && e.target.closest('button, input, select, textarea, a, summary')) this.held.clear();
        });
        window.addEventListener('keydown', e => {
            if (e.ctrlKey || e.metaKey || e.altKey || onControl(e)) return;
            if (flightCodes.has(e.code)) {
                this.held.add(e.code);
                e.preventDefault();
                return;
            }
            const command = COMMAND_KEYS.find(k => k.code === e.code);
            if (command && !e.repeat) {
                this.runCommand(command.command);
                e.preventDefault();
            }
        });
        window.addEventListener('keyup', e => this.held.delete(e.code));
        window.addEventListener('blur', () => this.held.clear());
    }

    private pilotInput(): PilotInput {
        if (this.held.size === 0) return NO_INPUT;
        const input = { ...NO_INPUT };
        for (const key of FLIGHT_KEYS) {
            if (key.codes.some(code => this.held.has(code))) input[key.axis] += key.sign;
        }
        return input;
    }

    // ----------------------------------------------------------------- loop

    private animate(time: number): void {
        requestAnimationFrame(t => this.animate(t));
        const elapsed = this.lastFrame ? Math.min((time - this.lastFrame) / 1000, 0.1) : 0;
        this.lastFrame = time;

        if (!this.paused) {
            this.accumulator += elapsed;
            const input = this.pilotInput();
            let steps = 0;
            while (this.accumulator >= TIME_STEP && steps < MAX_STEPS_PER_FRAME) {
                this.sim.step(input);
                this.accumulator -= TIME_STEP;
                steps++;
            }
            if (steps === MAX_STEPS_PER_FRAME) this.accumulator = 0;
            if (this.showTrail && steps > 0) this.trail.push(this.sim.position);
        }

        const limit = this.sim.allocator.limitState(this.sim.commands);
        this.model.setPose(this.sim.position, this.sim.orientation);
        this.model.setThrusts(this.sim.commands, limit.map(s => s === 'max' || s === 'min'));
        this.ghost.setPose(this.sim.targetPosition, this.sim.targetOrientation);
        if (this.following) this.scene.follow(this.sim.position.x, this.sim.position.y, this.sim.position.z, 0.08);

        if (this.frame++ % 3 === 0) this.renderLive(limit);
        this.scene.update();
        this.scene.render();
    }

    private renderLive(limit: string[]): void {
        const sim = this.sim;
        const spin = sim.spinRate();
        this.liveCells.positionError.textContent = `${fmt(sim.positionError(), 3)} m`;
        this.liveCells.attitudeError.textContent = `${fmt((sim.attitudeError() * 180) / Math.PI, 1)}°`;
        this.liveCells.spin.textContent = `${fmt(spin, 2)} rad/s`;
        const shortfall = sim.wrenchShortfall();
        this.liveCells.shortfall.textContent = fmt(shortfall, 3);
        this.liveCells.shortfall.className = shortfall > 1e-3 ? 'bad' : 'good';
        this.liveCells.time.textContent = `${fmt(sim.time, 1)} s${this.paused ? ' (paused)' : ''}`;

        const turnPerStep = spin * TIME_STEP;
        const onFloor = sim.position.z <= GROUND_HEIGHT;
        byId('warning').textContent = turnPerStep > COARSE_STEP_ANGLE
            ? `Turning ${fmt((turnPerStep * 180) / Math.PI, 0)}° between controller updates: from here on the numbers say more about the time step than about the craft.`
            : onFloor ? 'On the floor.' : '';

        for (let i = 0; i < WRENCH_DIMENSION; i++) {
            const asked = sim.requestedWrench[i], got = sim.achievedWrench[i];
            const missing = asked - got;
            const cells = this.wrenchCells[i];
            cells[0].textContent = fmt(asked, 2);
            cells[1].textContent = fmt(got, 2);
            cells[2].textContent = fmt(missing, 2);
            cells[2].className = Math.abs(missing) > 5e-3 ? 'short' : '';
        }

        this.rotorRows.forEach((r, i) => {
            const u = sim.commands[i];
            // In manual mode the slider shows what has been set (it becomes the command at the next step);
            // otherwise it shows what the controller commanded.
            r.slider.value = String(this.modeId === 'manual' ? sim.manualCommands[i] : u);
            r.value.textContent = `${fmt(u, 1)} N`;
            const s = limit[i];
            r.state.textContent = s === 'max' ? 'AT MAX' : s === 'min' ? 'AT MIN' : s === 'floor' ? 'at zero' : '';
            r.row.className = `rotor${s === 'max' || s === 'min' ? ' limit' : s === 'floor' ? ' floor' : ''}`;
        });
    }
}

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => new App());
} else {
    new App();
}
