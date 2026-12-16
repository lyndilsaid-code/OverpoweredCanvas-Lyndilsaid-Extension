export const id = "schema-auto-subgroup";
export const bug = "Schema automatic mode: a card moved from one box onto a card of another box joins it as a sub-group between blue level-2 bars from that box's borders (15 Dec 21:00)";

const center = async (page, sel) => {
	const el = await page.$(sel);
	if (!el) return null;
	const b = await el.boundingBox();
	return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
};
async function dragTo(page, h, from, over, sel, shot, via) {
	await page.mouse.move(from.x + 600, from.y + 400);
	await page.mouse.down();
	// Round the other cards: through a point away from them first (as a hand would come to a border).
	if (via) await page.mouse.move(via.x + 600, via.y + 400, { steps: 12 });
	await page.mouse.move(over.x + 600, over.y + 400, { steps: 12 });
	let at = null;
	for (let i = 0; i < 10 && !at; i++) {
		await h.wait(60);
		at = await center(page, sel);
	}
	if (!at) {
		if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/fail.png` });
		const shown = await page.evaluate(() => [...document.querySelectorAll(".opc-schema-zone,.opc-schema-target")].map((e) => e.dataset.opt ?? e.className));
		await page.mouse.up();
		return `no indicator ${sel}; shown: ${JSON.stringify(shown)}`;
	}
	await page.mouse.move(at.x, at.y, { steps: 6 });
	await h.wait(60);
	if (shot && process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${shot}.png` });
	await page.mouse.up();
	await h.wait(250);
	return null;
}
const nodes = (page) => page.evaluate(() => Object.fromEntries([...window.nodes.values()].map((n) => [n.id, { x: n.x, y: n.y, w: n.width, h: n.height }])));
const inBox = (box, c) => {
	const xs = box.pts.map((p) => p.x);
	const ys = box.pts.map((p) => p.y);
	const cx = c.x + c.w / 2;
	const cy = c.y + c.h / 2;
	return cx > Math.min(...xs) && cx < Math.max(...xs) && cy > Math.min(...ys) && cy < Math.max(...ys);
};

export async function run(page, h) {
	await h.board([
		{ id: "A", text: "A", x: -300, y: -150, width: 120, height: 60 },
		{ id: "B", text: "B", x: -300, y: 0, width: 120, height: 60 },
		{ id: "C", text: "C", x: 150, y: -150, width: 120, height: 60 },
		{ id: "M", text: "M", x: 150, y: 50, width: 120, height: 60 },
	]);
	await h.button("Schema mode");
	const group = '.opc-schema-zone[data-opt*="\\"group\\""]';
	// Box X: B dropped on A. Box Y: M dropped on C.
	let err = await dragTo(page, h, { x: -240, y: 30 }, { x: -240, y: -120 }, group, "s1");
	if (err) return `box X: ${err}`;
	err = await dragTo(page, h, { x: 210, y: 80 }, { x: 210, y: -120 }, group, "s2");
	if (err) return `box Y: ${err}`;
	let shapes = await h.shapes();
	if (shapes.filter((s) => s.kind === "box").length !== 2) return `expected 2 boxes, got ${shapes.filter((s) => s.kind === "box").length}`;
	let n = await nodes(page);
	const X = shapes.find((s) => s.kind === "box" && inBox(s, n.A));
	// M (now in Y) onto B's "Box with this": a sub-group inside X.
	err = await dragTo(page, h, { x: n.M.x + 60, y: n.M.y + 30 }, { x: n.B.x + 60, y: n.B.y + 30 }, group, "s3");
	if (err) return `sub-group: ${err}`;
	shapes = await h.shapes();
	n = await nodes(page);
	const X2 = shapes.find((s) => s.id === X.id);
	if (!inBox(X2, n.M)) return "sub-group: M is not in the box of B";
	if (shapes.filter((s) => s.kind === "box").length !== 2) return "sub-group: a box was added instead of bars";
	// Level-2 bars with the automatic look (drawn in the level-2 preset: blue by default).
	const bars = shapes.filter((s) => s.kind === "bar" && s.look === "auto" && s.tags?.[0]?.level === 2);
	// B was the last row: one bar opens the sub-group (a lower one only when cards follow).
	if (bars.length !== 1) return `sub-group: expected 1 level-2 bar, got ${bars.length}`;
	// Each bar reaches the box's outline on both sides where it runs (the box follows its rows).
	const span = (y) => {
		let lo = Infinity;
		let hi = -Infinity;
		X2.pts.forEach((a, i) => {
			const b = X2.pts[(i + 1) % X2.pts.length];
			if (Math.min(a.y, b.y) - 0.01 > y || Math.max(a.y, b.y) + 0.01 < y) return;
			for (const x of Math.abs(a.y - b.y) < 0.01 ? [a.x, b.x] : [a.x + ((b.x - a.x) * (y - a.y)) / (b.y - a.y)]) {
				lo = Math.min(lo, x);
				hi = Math.max(hi, x);
			}
		});
		return [lo, hi];
	};
	for (const b of bars) {
		const bx = b.pts.map((p) => p.x);
		const [lo, hi] = span(b.pts[0].y);
		if (Math.abs(Math.min(...bx) - lo) > 1 || Math.abs(Math.max(...bx) - hi) > 1) return `sub-group: a bar does not reach both borders of the box (${JSON.stringify(b.pts)}, box ${JSON.stringify(X2.pts)})`;
	}
	await h.wait(300);
	if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/s4-after.png` });
	h.expect(await h.outline(), "A\n#2 B\n  M\nC", "outline with the sub-group");
	return null;
}
