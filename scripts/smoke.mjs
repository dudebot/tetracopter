/**
 * Headless-browser smoke check of a built or deployed copy of the page.
 *
 *   node scripts/smoke.mjs <url> <screenshot-dir> [label]
 *
 * Walks every vehicle, rotor type and controller, holds flight keys, and
 * fails (exit 1) on any console error, page error or failed request.
 * Every wait has a timeout: a hang fails loudly.
 */
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';

const [url, outDir, label = 'smoke'] = process.argv.slice(2);
if (!url || !outDir) { console.error('usage: smoke.mjs <url> <screenshot-dir> [label]'); process.exit(2); }
mkdirSync(outDir, { recursive: true });
const TIMEOUT = 20000;

// Software WebGL. A machine-wide Vulkan driver filter would hide the software driver, so drop it for the browser only.
const env = { ...process.env };
delete env.VK_LOADER_DRIVERS_SELECT;
const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH || undefined,
    args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
    env,
    timeout: TIMEOUT,
});
const problems = [];
let exitCode = 0;
try {
    const page = await browser.newPage({ viewport: { width: 1500, height: 900 } });
    page.setDefaultTimeout(TIMEOUT);
    page.on('console', m => { if (m.type() === 'error') problems.push(`console error: ${m.text()}`); });
    page.on('pageerror', e => problems.push(`page error: ${e.message}`));
    page.on('requestfailed', r => problems.push(`request failed: ${r.url()} ${r.failure()?.errorText}`));
    page.on('response', r => { if (r.status() >= 400) problems.push(`HTTP ${r.status()}: ${r.url()}`); });

    await page.goto(url, { waitUntil: 'load', timeout: TIMEOUT });
    await page.waitForFunction(() => window.tetracopter && document.querySelectorAll('#vehicles button').length > 0, null, { timeout: TIMEOUT });
    const title = await page.title();
    const assets = await page.evaluate(() => [...document.querySelectorAll('script[src]')].map(s => s.getAttribute('src')));
    console.log(`loaded "${title}" from ${url}`);
    console.log(`script assets: ${assets.join(', ')}`);

    const state = () => page.evaluate(() => window.tetracopter.state());
    const ids = sel => page.$$eval(sel, bs => bs.map(b => b.dataset.vehicle || b.dataset.override || b.dataset.mode));
    const vehicles = await ids('#vehicles button');
    const overrides = await ids('#overrides button');
    const modes = await ids('#modes button');
    const pick = async mode => {
        const b = page.locator(`#modes button[data-mode="${mode}"]`);
        if (await b.isDisabled()) return false;
        await b.click();
        return true;
    };
    console.log(`vehicles: ${vehicles.join(', ')}\nrotor types: ${overrides.join(', ')}\ncontrollers: ${modes.join(', ')}`);

    // Wait until every probe badge the page shows has been computed.
    const probesDone = () => page.waitForFunction(
        () => ![...document.querySelectorAll('.chip')].some(c => c.textContent.includes('testing')), null, { timeout: 60000 });

    const keys = ['KeyW', 'KeyA', 'Space', 'ArrowUp', 'ArrowLeft', 'KeyE', 'KeyS', 'KeyD', 'ShiftLeft', 'ArrowDown', 'ArrowRight', 'KeyQ'];
    let visited = 0;
    const skipped = [];
    for (const override of overrides) {
        await page.click(`#overrides button[data-override="${override}"]`);
        for (const vehicle of vehicles) {
            await page.click(`#vehicles button[data-vehicle="${vehicle}"]`);
            for (const mode of modes) {
                if (!(await pick(mode))) { skipped.push(`${vehicle}/${override}/${mode}`); continue; }
                await page.keyboard.press('KeyR');
                for (const key of keys.slice(0, 3)) { await page.keyboard.down(key); await page.waitForTimeout(60); await page.keyboard.up(key); }
                await page.keyboard.press('KeyK');
                await page.waitForTimeout(120);
                const s = await state();
                if (s.vehicle !== vehicle || s.rotorType !== override || s.mode !== mode) problems.push(`selection mismatch: wanted ${vehicle}/${override}/${mode}, page says ${s.vehicle}/${s.rotorType}/${s.mode}`);
                if (![s.positionError, s.attitudeError, s.spinRate, ...s.commands].every(Number.isFinite)) problems.push(`non-finite state in ${vehicle}/${override}/${mode}`);
                visited++;
            }
        }
        await probesDone();
        const badges = await page.$$eval('#vehicles button', bs => bs.map(b => b.textContent.replace(/\s+/g, ' ').trim()));
        console.log(`[${override}] vehicle badges: ${badges.join(' | ')}`);
    }
    console.log(`visited ${visited} vehicle × rotor-type × controller combinations; ${skipped.length} more are disabled by the page: ${skipped.join(', ')}`);

    // Manual mode: drag a slider and see the command follow.
    await page.click('#overrides button[data-override="as-designed"]');
    await page.click('#vehicles button[data-vehicle="cube-tangent"]');
    await page.click('#modes button[data-mode="manual"]');
    await probesDone();
    await page.$eval('#rotors input', i => { i.value = '5'; i.dispatchEvent(new Event('input', { bubbles: true })); });
    await page.waitForTimeout(500);
    const manual = await state();
    console.log(`manual: first slider set to 5 -> commands [${manual.commands.map(c => c.toFixed(1))}]`);
    if (Math.abs(manual.commands[0] - 5) > 1e-9) problems.push(`manual slider set to 5 but the command is ${manual.commands[0]}`);
    await page.keyboard.press('KeyR');
    await page.waitForTimeout(300);
    const sliderAfterReset = await page.$eval('#rotors input', i => i.value);
    console.log(`manual: after Reset the slider reads ${sliderAfterReset} and the command is ${(await state()).commands[0].toFixed(1)}`);
    if (Number(sliderAfterReset) !== 0) problems.push(`after Reset the manual slider still reads ${sliderAfterReset}`);

    // A focused slider keeps its arrow keys; they must not fly the craft.
    await page.focus('#rotors input');
    const before = await state();
    await page.keyboard.down('ArrowRight'); await page.waitForTimeout(300); await page.keyboard.up('ArrowRight');
    const sliderAfterArrow = await page.$eval('#rotors input', i => i.value);
    const after = await state();
    console.log(`manual: ArrowRight on the focused slider -> slider ${sliderAfterArrow}, target moved ${Math.hypot(...after.target.map((x, i) => x - before.target[i])).toFixed(3)} m`);
    if (Number(sliderAfterArrow) <= 0) problems.push('ArrowRight on a focused slider did not move it');
    await page.evaluate(() => document.activeElement && document.activeElement.blur());

    // The address bar is live.
    await page.evaluate(() => { location.hash = 'v=tetra-alternating&r=as-designed&m=balance'; });
    await page.waitForTimeout(300);
    const hashed = await state();
    console.log(`hash change -> ${hashed.vehicle}/${hashed.rotorType}/${hashed.mode}`);
    if (hashed.vehicle !== 'tetra-alternating' || hashed.mode !== 'balance') problems.push('changing the URL hash did not change the selection');

    // Fly each vehicle with the keyboard in "hold" and report how well it follows.
    await page.click('#overrides button[data-override="as-designed"]');
    for (const vehicle of vehicles) {
        await page.click(`#vehicles button[data-vehicle="${vehicle}"]`);
        await page.click('#modes button[data-mode="hold"]');
        await page.keyboard.press('KeyR');
        await page.waitForTimeout(1000);
        const hover = await state();
        for (const key of keys) { await page.keyboard.down(key); await page.waitForTimeout(700); await page.keyboard.up(key); }
        const flown = await state();
        await page.waitForTimeout(4000);
        const settled = await state();
        await probesDone();
        await page.screenshot({ path: `${outDir}/${label}-${vehicle}.png` });
        const verdict = await page.$eval('#verdict', e => e.textContent.slice(0, 40)).catch(() => '');
        // The page's own verdict and what just happened under the keys must agree for a craft the page says HOLDS.
        if (verdict.startsWith('HOLDS') && (settled.positionError > 0.05 || settled.attitudeError > 0.05)) {
            problems.push(`${vehicle}: page says HOLDS but after flying it is ${settled.positionError.toFixed(3)} m and ${(settled.attitudeError * 180 / Math.PI).toFixed(1)}° off`);
        }
        console.log(`${vehicle.padEnd(18)} rank ${settled.rank} | hover 1 s: pos err ${hover.positionError.toFixed(3)} m, att err ${(hover.attitudeError * 180 / Math.PI).toFixed(1)}°` +
            ` | after 12 keys the target is at (${flown.target.map(x => x.toFixed(2))})` +
            ` | 4 s hands-off: pos err ${settled.positionError.toFixed(3)} m, att err ${(settled.attitudeError * 180 / Math.PI).toFixed(1)}°, spin ${settled.spinRate.toFixed(1)} rad/s | page says: ${verdict}`);
    }

    // The tetrahedron that can fly: mixed spin under the balance regulator, with the keys that mode honours.
    await page.click('#vehicles button[data-vehicle="tetra-alternating"]');
    if (await pick('balance')) {
        await page.keyboard.press('KeyR');
        await page.waitForTimeout(500);
        for (const key of ['KeyW', 'KeyA', 'Space', 'ArrowLeft', 'KeyW']) { await page.keyboard.down(key); await page.waitForTimeout(700); await page.keyboard.up(key); }
        await page.keyboard.press('KeyK');
        await page.waitForTimeout(6000);
        await probesDone();
        const s = await state();
        await page.screenshot({ path: `${outDir}/${label}-tetra-alternating-balance.png` });
        const verdict = await page.$eval('#verdict', e => e.textContent.slice(0, 40)).catch(() => '');
        if (s.positionError > 0.05 || s.spinRate > 0.05) problems.push(`tetra-alternating in balance did not recover: ${s.positionError.toFixed(3)} m off, spinning ${s.spinRate.toFixed(2)} rad/s`);
        console.log(`tetra-alternating in balance: target at (${s.target.map(x => x.toFixed(2))}), craft at (${s.position.map(x => x.toFixed(2))}), pos err ${s.positionError.toFixed(3)} m, spin ${s.spinRate.toFixed(2)} rad/s after keys, a shove and 6 s | page says: ${verdict}`);
    } else {
        problems.push('balance mode is disabled for tetra-alternating');
    }

    // The one-click lesson: six rotors, reversible vs one-way.
    await page.click('#vehicles button[data-vehicle="cube-tangent"]');
    for (const override of overrides) {
        await page.click(`#overrides button[data-override="${override}"]`);
        await page.click('#modes button[data-mode="hold"]');
        await page.keyboard.press('KeyK');
        await page.waitForTimeout(5000);
        await probesDone();
        const s = await state();
        const facts = await page.$$eval('#facts tr', rs => rs.map(r => r.textContent.replace(/\s+/g, ' ').trim()).filter(t => /Rank|Every|Full authority/.test(t)));
        await page.screenshot({ path: `${outDir}/${label}-cube-tangent-${override}.png` });
        console.log(`cube-tangent [${override}] ${facts.join('; ')} | 5 s after a shove: pos err ${s.positionError.toFixed(3)} m, att err ${(s.attitudeError * 180 / Math.PI).toFixed(1)}°`);
    }
} catch (e) {
    problems.push(`smoke script failed: ${e.message}`);
} finally {
    await browser.close();
}
if (problems.length) {
    console.log(`\nPROBLEMS (${problems.length}):`);
    for (const p of [...new Set(problems)]) console.log(`  ${p}`);
    exitCode = 1;
} else {
    console.log('\nno console errors, page errors, failed requests or HTTP errors');
}
process.exit(exitCode);
