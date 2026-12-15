import { AllocationAnalysis, HOVER_MARGIN, WRENCH_LABELS } from './allocation';

/**
 * Turns computed analysis into words. Used by the page and by the document
 * generator, so the two cannot disagree. Every statement about what a
 * vehicle can do is produced here from an AllocationAnalysis.
 */

/** "0.100·Fx − 0.995·τy" */
export function formatDirection(v: number[]): string {
    const terms: string[] = [];
    v.forEach((x, i) => {
        if (Math.abs(x) < 1e-9) return;
        const magnitude = Math.abs(x).toFixed(3);
        const sign = x < 0 ? '−' : '+';
        terms.push(terms.length === 0 ? `${x < 0 ? '−' : ''}${magnitude}·${WRENCH_LABELS[i]}` : `${sign} ${magnitude}·${WRENCH_LABELS[i]}`);
    });
    return terms.join(' ') || '0';
}

export function formatCondition(c: number): string {
    return Number.isFinite(c) ? c.toFixed(2) : '∞';
}

export function formatPercent(fraction: number): string {
    return `${(100 * fraction).toFixed(0)}%`;
}

/** The six degrees of freedom of a rigid body: the size of a wrench. */
export const WRENCH_DIMENSION = WRENCH_LABELS.length;

/** "3 of 200" */
export function formatSamples(count: number, total: number): string {
    return count === total ? `all ${total}` : count === 0 ? `none of the ${total}` : `${count} of the ${total}`;
}

/** Plain-language account of a vehicle's capability, one sentence per entry. */
export function capabilitySentences(a: AllocationAnalysis): string[] {
    const out: string[] = [];
    const missing = WRENCH_DIMENSION - a.rank;
    const rotorWords = `${a.rotorCount} rotors` +
        (a.oneWayCount === 0 ? ', all reversible' : a.reversibleCount === 0 ? ', all one-way' : ` (${a.oneWayCount} one-way)`);

    if (a.rotorCount < WRENCH_DIMENSION) {
        out.push(`${rotorWords}. That is fewer than the ${WRENCH_DIMENSION} components of force and torque a rigid body has, so they cannot set all ${WRENCH_DIMENSION} independently at any instant, whatever the controller.`);
    } else {
        out.push(`${rotorWords}. That is enough in number to set all ${WRENCH_DIMENSION} components of force and torque independently, if they are arranged to be independent.`);
    }

    if (missing > 0) {
        out.push(`The allocation matrix has rank ${a.rank}: the rotors produce only ${a.rank} independent combinations of force and torque. ${missing} ${missing === 1 ? 'combination is' : 'combinations are'} fixed at zero whatever the commands.`);
    } else {
        out.push(`The allocation matrix has rank ${a.rank}: the rotors' contributions are independent in all ${WRENCH_DIMENSION} directions (condition number ${formatCondition(a.conditionNumber)}; 1 would mean every direction is equally cheap in rotor effort).`);
    }

    if (missing === 0) {
        if (a.omnidirectional) {
            out.push(a.oneWayCount > 0
                ? 'Even though the rotors only push one way, every force-and-torque direction is reachable: the rotors can all push against each other at once with no net effect, and steer by easing off.'
                : 'Because the rotors reverse, every force-and-torque direction is reachable in both senses.');
        } else {
            const blocked = a.axes.filter(x => !x.plus || !x.minus).map(x => {
                if (!x.plus && !x.minus) return `${x.label} alone in either sense`;
                return `${x.plus ? '−' : '+'}${x.label} alone`;
            });
            out.push(`But ${a.oneWayCount} of the rotors only push one way, and that is not enough to reach every direction: the reachable wrenches form a cone, not the whole space` +
                (blocked.length ? ` (for example it cannot produce ${blocked.slice(0, 3).join(', ')})` : '') + '.');
        }
        const margin = formatPercent(HOVER_MARGIN);
        if (a.authoritySamples === a.samples) {
            out.push(`In ${formatSamples(a.authoritySamples, a.samples)} orientations sampled it can carry its weight with at least ${margin} of it to spare in every direction, inside its thrust limits.`);
        } else {
            out.push(`It can carry its weight with ${margin} of it to spare in every direction in ${formatSamples(a.authoritySamples, a.samples)} orientations sampled` +
                (a.authorityUpright ? ', upright included.' : '; upright is not one of them.') +
                (a.authoritySamples > 0 ? ' Those are the orientations in which gravity loads every rotor, so each can both add and shed thrust.' : ''));
        }
    } else {
        const others = `${formatSamples(a.restingSamples, a.samples)} other orientations sampled`;
        if (a.restsUpright) {
            out.push('Upright, it has a resting point: rotor commands that carry its weight and leave no other force or torque. ' +
                (a.restingSamples === 0 ? `It has none in the ${a.samples} other orientations sampled` : `It has one in ${others}`) +
                (a.restingSamples < a.samples ? ', so it cannot sit still at whatever tilt is chosen.' : '.') +
                ' Whether it can be kept at a resting point is up to the controller, not the matrix: try the balance controller.');
        } else if (a.restingSamples > 0) {
            out.push(`Upright, it has no resting point: carrying its weight there always leaves some force or torque over. It has one in ${others}.`);
        } else {
            out.push(`It has no resting point upright or in any of the ${a.samples} other orientations sampled: carrying its weight always leaves some force or torque over.`);
        }
    }
    return out;
}
