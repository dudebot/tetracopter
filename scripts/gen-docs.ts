/**
 * Fills the generated blocks of docs/PHYSICS.md and README.md from the
 * vehicle data. Every number in those blocks comes from here.
 *
 *   npm run docs          rewrite the blocks
 *   npm run docs -- --check   exit 1 if a block is out of date
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { CONFIGS } from '../src/vehicle/configs';
import { analyseAllocation, HOVER_MARGIN, HOVER_SAMPLES, WRENCH_LABELS } from '../src/vehicle/allocation';
import { capabilitySentences, formatCondition, formatDirection, formatPercent } from '../src/vehicle/describe';
import { BALANCE_WEIGHTS, designBalance } from '../src/sim/balance';
import { applyRotorOverride, ROTOR_OVERRIDES, VehicleConfig } from '../src/vehicle/types';
import { GAINS, MODES, TIME_STEP, GROUND_HEIGHT, TARGET_SPEED, TARGET_TURN_RATE } from '../src/sim/Simulation';
import { PROBE, runProbe, VERDICT_LABEL } from '../src/sim/probe';
import { KEY_MAP } from '../src/ui/keys';

const f = (x: number, d = 3) => (Math.abs(x) < 5e-10 ? 0 : x).toFixed(d);
const yes = (b: boolean) => (b ? 'yes' : 'no');
const variants = (base: VehicleConfig) => ROTOR_OVERRIDES
    .map(o => ({ label: o.label, config: applyRotorOverride(base, o.id), id: o.id }))
    .filter(v => v.id === 'as-designed' || v.config.rotors.some((r, i) => r.reversible !== base.rotors[i].reversible));
const autoModes = MODES.filter(m => m.id !== 'manual');

function probeCell(config: VehicleConfig, mode: typeof autoModes[number]): string {
    const balance = designBalance(config);
    if (mode.id === 'balance' && !balance.available) return 'not available';
    return VERDICT_LABEL[runProbe(config, mode.id, balance).verdict];
}

function summaryTable(): string {
    const head = ['Vehicle', 'Rotors', 'One-way', 'Rank', 'Condition', 'Every direction reachable', 'Rests upright',
        'Orientations with full authority', ...autoModes.map(m => `Shove test: ${m.name.toLowerCase()}`)];
    const lines = [`| ${head.join(' | ')} |`, `|${head.map(() => '---').join('|')}|`];
    for (const base of CONFIGS) {
        for (const v of variants(base)) {
            const a = analyseAllocation(v.config);
            const name = v.id === 'as-designed' ? `**${base.name}**` : `${base.name}, ${v.label.toLowerCase()}`;
            lines.push(`| ${[name, a.rotorCount, a.oneWayCount, a.rank, formatCondition(a.conditionNumber), yes(a.omnidirectional), yes(a.restsUpright),
                `${a.authoritySamples} of ${a.samples}`, ...autoModes.map(m => probeCell(v.config, m))].join(' | ')} |`);
        }
    }
    return lines.join('\n');
}

function vehicleSections(): string {
    const out: string[] = [];
    for (const base of CONFIGS) {
        const a = analyseAllocation(base);
        out.push(`### ${base.name}`, '', base.description, '');
        out.push('| Rotor | Position r (m) | Thrust axis n | Spin s | Reversible |', '|---|---|---|---|---|');
        base.rotors.forEach((r, i) => {
            const n = a.matrix.slice(0, 3).map(row => row[i]);
            out.push(`| ${r.label} | (${r.position.map(x => f(x)).join(', ')}) | (${n.map(x => f(x)).join(', ')}) | ${r.spin > 0 ? '+1' : '−1'} | ${yes(r.reversible)} |`);
        });
        out.push('', `Allocation matrix A (columns in rotor order; κ = ${base.torqueRatio} m):`, '', '```');
        a.matrix.forEach((row, i) => out.push(`${WRENCH_LABELS[i]}  [ ${row.map(x => f(x).padStart(7)).join(' ')} ]`));
        out.push('```', '');
        out.push(`- Rank: ${a.rank}`);
        out.push(`- Singular values (torque rows divided by ${base.characteristicLength} m): ${a.singularValues.map(s => f(s, 4)).join(', ')}`);
        out.push(`- Condition number: ${formatCondition(a.conditionNumber)}`);
        out.push(`- Wrench combinations fixed at zero (left null space): ${a.constraints.length ? a.constraints.map(v => '`' + formatDirection(v) + ' = 0`').join(', ') : 'none'}`);
        out.push(`- Single components it can produce alone: ${a.axes.map(x => (x.plus && x.minus ? `±${x.label}` : x.plus ? `+${x.label}` : x.minus ? `−${x.label}` : '')).filter(Boolean).join(', ') || 'none'}`);
        out.push('', ...capabilitySentences(a).map(s => `> ${s}`), '');
        for (const v of variants(base)) {
            if (v.id === 'as-designed') continue;
            const b = analyseAllocation(v.config);
            out.push(`With **${v.label.toLowerCase()}** rotors instead:`, '', ...capabilitySentences(b).map(s => `> ${s}`), '');
        }
    }
    return out.join('\n');
}

function probeTable(): string {
    const out: string[] = [];
    out.push('| Vehicle | Mode | Verdict | Measured |', '|---|---|---|---|');
    for (const base of CONFIGS) {
        for (const v of variants(base)) {
            const balance = designBalance(v.config);
            for (const m of autoModes) {
                const name = `${base.name}${v.id === 'as-designed' ? '' : ', ' + v.label.toLowerCase()}`;
                if (m.id === 'balance' && !balance.available) {
                    out.push(`| ${name} | ${m.name} | not available | ${balance.reason} |`);
                    continue;
                }
                const r = runProbe(v.config, m.id, balance);
                out.push(`| ${name} | ${m.name} | ${VERDICT_LABEL[r.verdict]} | ${r.summary} |`);
            }
        }
    }
    return out.join('\n');
}

function parameters(): string {
    const c = CONFIGS[0];
    const same = CONFIGS.every(x => x.mass === c.mass && x.maxThrust === c.maxThrust && x.torqueRatio === c.torqueRatio
        && x.inertia.every((v, i) => v === c.inertia[i]));
    if (!same) throw new Error('vehicles no longer share one body; rewrite the parameters block');
    return [
        '| Quantity | Value |', '|---|---|',
        `| Mass m | ${c.mass} kg |`,
        `| Principal inertias I | ${c.inertia.join(', ')} kg·m² |`,
        `| Reaction torque ratio κ | ${c.torqueRatio} m |`,
        `| Thrust limit per rotor | ${c.maxThrust} N |`,
        `| Time step | ${TIME_STEP} s |`,
        `| Floor height | ${GROUND_HEIGHT} m |`,
        `| Position gains (x, y, z) | P ${GAINS.positionP.join(', ')} s⁻², D ${GAINS.positionD.join(', ')} s⁻¹ |`,
        `| Attitude gains | P ${GAINS.attitudeP} N·m/rad, D ${GAINS.attitudeD} N·m·s/rad |`,
        `| Target speed while a key is held | ${TARGET_SPEED} m/s, ${((TARGET_TURN_RATE * 180) / Math.PI).toFixed(0)}°/s |`,
        `| Orientation test | ${HOVER_SAMPLES} orientations spread over the sphere; full authority = ${formatPercent(HOVER_MARGIN)} of weight to spare in each signed wrench component |`,
        `| Balance regulator weights | position ${BALANCE_WEIGHTS.position}, velocity ${BALANCE_WEIGHTS.velocity}, tilt ${BALANCE_WEIGHTS.attitude}, angular rate ${BALANCE_WEIGHTS.rate}, thrust ${BALANCE_WEIGHTS.thrust} |`,
        `| Shove test | shove of (${PROBE.kickVelocity.join(', ')}) m/s and (${PROBE.kickSpin.join(', ')}) rad/s at ${PROBE.kickTime} s; judged over the last ${PROBE.duration / 4} s of ${PROBE.duration} s |`,
        `| Shove test thresholds | held: within ${PROBE.positionTolerance} m and ${((PROBE.attitudeTolerance * 180) / Math.PI).toFixed(0)}°; unstable: beyond ${PROBE.positionLost} m or ${PROBE.spinLost} rad/s |`,
    ].join('\n');
}

function keyTable(): string {
    return ['| Key | Action |', '|---|---|', ...KEY_MAP.map(k => `| ${k.keys} | ${k.action} |`)].join('\n');
}

/** One paragraph per vehicle for the README: what it is (data) and what was computed about it. */
function vehicleList(): string {
    return CONFIGS.map(base => {
        const a = analyseAllocation(base);
        const balance = designBalance(base);
        const flights = autoModes.map(m => `${m.name.toLowerCase()}: ${probeCell(base, m)}`).join('; ');
        return `- **${base.name}.** ${base.description} ${capabilitySentences(a).join(' ')} Shove test: ${flights}.`
            + (balance.available ? '' : ` (${balance.reason})`);
    }).join('\n');
}

const blocks: Record<string, () => string> = {
    summary: summaryTable,
    vehicles: vehicleSections,
    vehiclelist: vehicleList,
    probe: probeTable,
    parameters,
    keys: keyTable,
    modes: () => MODES.map(m => `- **${m.name}.** ${m.description}`).join('\n'),
};

/** The generated blocks each file must contain; a missing one is an error, not a pass. */
const required: Record<string, string[]> = {
    'docs/PHYSICS.md': ['parameters', 'summary', 'modes', 'probe', 'vehicles'],
    'README.md': ['summary', 'vehiclelist', 'modes', 'keys'],
};

const cache = new Map<string, string>();
function fill(path: string): boolean {
    const before = readFileSync(path, 'utf8');
    const present = [...before.matchAll(/<!-- BEGIN GENERATED:(\w+) -->/g)].map(m => m[1]);
    const missing = required[path].filter(name => !present.includes(name));
    if (missing.length) { console.error(`${path} is missing generated block(s): ${missing.join(', ')}`); return false; }
    const after = before.replace(/(<!-- BEGIN GENERATED:(\w+) -->)[\s\S]*?(<!-- END GENERATED -->)/g, (_, open: string, name: string, close: string) => {
        if (!blocks[name]) throw new Error(`${path}: unknown generated block "${name}"`);
        if (!cache.has(name)) cache.set(name, blocks[name]());
        return `${open}\n${cache.get(name)}\n${close}`;
    });
    if (process.argv.includes('--check')) {
        if (after !== before) { console.error(`${path} is out of date: run npm run docs`); return false; }
        console.log(`${path} is up to date`);
        return true;
    }
    writeFileSync(path, after);
    console.log(`wrote ${path}`);
    return true;
}

const ok = Object.keys(required).map(fill).every(Boolean);
process.exit(ok ? 0 : 1);
