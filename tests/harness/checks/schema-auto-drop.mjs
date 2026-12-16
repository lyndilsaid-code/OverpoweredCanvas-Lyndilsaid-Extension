export const id = "schema-auto-drop";
export const bug = "Schema automatic mode: a card dragged onto another card or a box border goes where the indicator says, nothing overlaps (15 Dec 21:00)";

const center = async (page, sel) => {
	const el = await page.$(sel);
	if (!el) return null;
	const b = await el.boundingBox();
	return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
};
/** Drags a card (board coordinates of a point on it) to a point, then onto the indicator `sel`. */
async function dragTo(page, h, from, over, sel) {
	await page.mouse.move(from.x + 600, from.y + 400);
	await page.mouse.down();
	await page.mouse.move(over.x + 600, over.y + 400, { steps: 12 });
	await h.wait(80);
	const at = await center(page, sel);
	if (!at) {
		const shown = await page.evaluate(() => [...document.querySelectorAll(".opc-schema-zone")].map((e) => e.dataset.opt));
		await page.mouse.up();
		return `no indicator ${sel}; shown: ${JSON.stringify(shown)}`;
	}
	await page.mouse.move(at.x, at.y, { steps: 6 });
	await h.wait(60);
	const active = await page.evaluate(() => document.querySelector(".opc-schema-zone.is-active")?.dataset.opt ?? null);
	await page.mouse.up();
	await h.wait(250);
	return active ? null : "the indicator under the pointer was not lit";
}
const nodes = (page) => page.evaluate(() => Object.fromEntries([...window.nodes.values()].map((n) => [n.id, { x: n.x, y: n.y, w: n.width, h: n.height }])));
const overlap = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

export async function run(page, h) {
	await h.board([
		{ id: "A", text: "A", x: -300, y: -100, width: 120, height: 60 },
		{ id: "B", text: "B", x: -150, y: -100, width: 120, height: 60 },
		{ id: "M", text: "M", x: 200, y: 150, width: 120, height: 60 },
		{ id: "N", text: "N", x: 200, y: 260, width: 120, height: 60 },
	]);
	await h.button("Schema mode");
	if (!(await page.$(".opc-schema-bar"))) return "no schema bar at the top";
	// 1. M onto A's right side, lower half: sibling to the right.
	let err = await dragTo(page, h, { x: 260, y: 180 }, { x: -240, y: -70 }, '.opc-schema-zone[data-opt*="\\"sibling\\""][data-opt*="\\"right\\""]');
	if (err) return `sibling right: ${err}`;
	let n = await nodes(page);
	if (!(n.M.x > n.A.x + n.A.w && n.M.x + n.M.w < n.B.x)) return `sibling right: M not between A and B ${JSON.stringify(n)}`;
	if (Math.abs(n.M.y - n.A.y) > 0.5) return `sibling right: M not on A's row (${n.M.y} vs ${n.A.y})`;
	h.expect(await h.outline(), "A\nM\nB\nN", "outline after sibling right");
	// 2. N onto A's bottom side, left half: child under it, with an arrow.
	err = await dragTo(page, h, { x: 260, y: 290 }, { x: n.A.x + 60, y: n.A.y + 30 }, '.opc-schema-zone[data-opt*="\\"child\\""][data-opt*="\\"bottom\\""]');
	if (err) return `child below: ${err}`;
	n = await nodes(page);
	if (!(n.N.y > n.A.y + n.A.h)) return `child below: N not under A ${JSON.stringify(n)}`;
	// Mind map mode (16 Dec 15:49): a real connector from A to N, as in the mind map (no arrow sign).
	const edges = await page.evaluate(() => [...window.canvasRef.edges.values()].map((e) => [e.from.node.id, e.to.node.id, e.from.side]));
	if (!edges.some(([f, t, side]) => f === "A" && t === "N" && side === "bottom")) return `child below: no connector from A to N ${JSON.stringify(edges)}`;
	if ((await h.shapes()).some((s) => s.kind === "conseq")) return "child below: an arrow sign was drawn as well as the connector";
	h.expect(await h.outline(), "A\n  N\nM\nB", "outline after child below");
	for (const a of ["A", "B", "M", "N"]) for (const b of ["A", "B", "M", "N"]) if (a < b && overlap(n[a], n[b])) return `${a} overlaps ${b}`;
	return null;
}
