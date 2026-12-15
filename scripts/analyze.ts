import { CONFIGS } from '../src/vehicle/configs';
import { analyseAllocation, WRENCH_LABELS } from '../src/vehicle/allocation';
import { applyRotorOverride, ROTOR_OVERRIDES } from '../src/vehicle/types';

const f = (x: number) => (Math.abs(x) < 5e-10 ? 0 : x).toFixed(3).padStart(7);
for (const base of CONFIGS) {
    for (const o of ROTOR_OVERRIDES) {
        const c = applyRotorOverride(base, o.id);
        if (o.id !== 'as-designed' && c.rotors.every((r, i) => r.reversible === base.rotors[i].reversible)) continue;
        const a = analyseAllocation(c);
        console.log(`\n== ${c.name} [${o.label}]  rotors=${a.rotorCount} (reversible ${a.reversibleCount}, one-way ${a.oneWayCount})`);
        a.matrix.forEach((row, i) => console.log(`  ${WRENCH_LABELS[i]} [${row.map(f).join(' ')} ]`));
        console.log(`  rank=${a.rank}  singular values=[${a.singularValues.map(s => s.toFixed(4)).join(', ')}]  cond=${a.conditionNumber.toFixed(3)}`);
        console.log(`  left-null constraints: ${a.constraints.map(v => '(' + v.map(f).join(',') + ')').join(' ') || 'none'}`);
        console.log(`  axes: ${a.axes.map(x => `${x.label}${x.plus ? '+' : '.'}${x.minus ? '−' : '.'}`).join(' ')}`);
        console.log(`  omnidirectional=${a.omnidirectional}  rests upright=${a.restsUpright}  resting samples=${a.restingSamples}/${a.samples}  full authority: upright=${a.authorityUpright} samples=${a.authoritySamples}/${a.samples}`);
    }
}
