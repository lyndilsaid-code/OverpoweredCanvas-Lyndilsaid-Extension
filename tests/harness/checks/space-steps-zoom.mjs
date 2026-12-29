export const id = "space-steps-zoom";
export const bug = "Table as buildings with infinite zoom (29 Dec, second report): with many deep children a mother's name could not be found any more; now her card is as large as her branch, zooming in never ends, and the mother's name stands beside what is looked at";

export async function run(page, h) {
	const spec = [{ id: "R", text: "Root", x: 0, y: 0, width: 260, height: 80 }];
	const edges = [];
	const add = (cid, up) => (spec.push({ id: cid, text: `Card ${cid}`, x: 300, y: spec.length * 90, width: 260, height: 80 }), edges.push({ id: `e-${cid}`, fromNode: up, toNode: cid }));
	const chain = ["R"];
	for (let l = 1; l <= 7; l++) {
		for (let i = 0; i < 9; i++) add(`${"abcdefg"[l - 1]}${i}`, chain.at(-1));
		chain.push(`${"abcdefg"[l - 1]}4`);
	}
	await page.addStyleTag({ content: "body{--background-primary:#fff;--text-normal:#222}" });
	const rest = async () => { await page.waitForTimeout(420); await page.waitForFunction(() => !window.space.fly && !window.space.frame, null, { timeout: 8000 }); };
	await page.evaluate(([s, e]) => window.openSpace(s, e, null, { mode: "steps", reading: false }), [spec, edges]);
	await rest();
	const { w, h: high, l, t } = await page.evaluate(() => { const r = document.querySelector(".opc-3d-stage").getBoundingClientRect(); return { w: r.width, h: r.height, l: r.left, t: r.top }; });
	const box = (cid) => page.evaluate((k) => window.space.boxOf(k), cid);
	const seen = async (cid, least) => {
		const b = await box(cid);
		if (!b) return `${cid} is behind the eye`;
		if (b.r - b.l < least) return `${cid} is ${Math.round(b.r - b.l)} px wide`;
		if (b.l < -2 || b.r > w + 2 || b.t < -2 || b.b > high + 2) return `${cid} is out of view (${[b.l, b.t, b.r, b.b].map(Math.round)})`;
		return null;
	};
	const shot = (n) => process.env.SHOTS && page.screenshot({ path: `${process.env.SHOTS}/steps-zoom-${n}.png` });
	await shot("home");
	let out = await seen("R", 150);
	if (out) return `all in view: ${out}`;
	// The deepest mother: she, hers and her children in view, large enough to read.
	const deep = chain.at(-2), kid = chain.at(-1);
	await page.evaluate((k) => window.space.focusOn(k, true), deep);
	await rest();
	await page.waitForFunction((k) => { const s = window.space.screenOf(k); return s?.text; }, deep, { timeout: 5000 });
	await page.waitForTimeout(600);
	await shot("deep");
	out = (await seen(deep, 90)) ?? (await seen(chain.at(-3), 90)) ?? (await seen(kid, 12));
	if (out) return `going deep: ${out}`;
	const drawn = await page.evaluate(() => { const c = document.querySelector(".opc-3d-stage canvas"); window.space.draw(); const gl = c.getContext("webgl2") ?? c.getContext("webgl"); const p = new Uint8Array(4 * c.width * c.height); gl.readPixels(0, 0, c.width, c.height, gl.RGBA, gl.UNSIGNED_BYTE, p); const s = new Set(); for (let i = 0; i < p.length; i += 4 * 97) s.add((p[i] << 16) | (p[i + 1] << 8) | p[i + 2]); return s.size; });
	if (drawn < 6) return `only ${drawn} colors drawn deep down`;
	// The wheel over a child: she stays under the pointer and grows until she can be read.
	const b0 = await box(kid);
	const at = [l + (b0.l + b0.r) / 2, t + (b0.t + b0.b) / 2];
	await page.mouse.move(...at);
	for (let i = 0; i < 12; i++) { await page.mouse.wheel(0, -120); await page.waitForTimeout(30); }
	await rest();
	await shot("wheel");
	const b1 = await box(kid);
	if (!b1 || b1.r - b1.l < (b0.r - b0.l) * 1.8) return `the wheel does not go on nearing: ${Math.round(b0.r - b0.l)} to ${b1 && Math.round(b1.r - b1.l)} px`;
	if (at[0] - l < b1.l - 12 || at[0] - l > b1.r + 12 || at[1] - t < b1.t - 12 || at[1] - t > b1.b + 12) return "the card under the pointer left it while zooming";
	out = await seen(deep, 60);
	if (out) return `after zooming in, the mother's name: ${out}`;
	const draws = await page.evaluate(() => window.space.draws);
	await page.waitForTimeout(400);
	if ((await page.evaluate(() => window.space.draws)) !== draws) return "draws while idle";
	// Out again, with the wheel only: the first card is as large as before.
	for (let i = 0; i < 90; i++) await page.mouse.wheel(0, 120);
	await rest();
	await page.evaluate(() => window.space.home(true));
	await rest();
	out = await seen("R", 150);
	if (out) return `back out: ${out}`;
	await page.evaluate(() => window.space.change({ stepsFit: false }));
	await rest();
	const own = await page.evaluate(() => { const v = window.space; return [v.blocks.get("g4").half.x, v.blocks.get("R").half.x, !!v.cam.deep]; });
	if (Math.abs(own[0] - own[1]) > 1 || own[2]) return `with the cards' own sizes: ${own}`;
	return null;
}
