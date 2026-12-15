export const id = "schema-bars-follow";
export const bug = "Schema automatic mode: a card moved freely onto a bar makes the bar step round it at right angles, the card on the side its middle is (15 Dec 21:00)";

const nodes = (page) => page.evaluate(() => Object.fromEntries([...window.nodes.values()].map((n) => [n.id, { x: n.x, y: n.y, w: n.width, h: n.height }])));
const hits = (pts, c) =>
	pts.some((q, i) => {
		if (i === 0) return false;
		const p = pts[i - 1];
		return Math.max(q.y, p.y) > c.y + 1 && Math.min(q.y, p.y) < c.y + c.h - 1 && Math.max(q.x, p.x) > c.x + 1 && Math.min(q.x, p.x) < c.x + c.w - 1;
	});

export async function run(page, h) {
	await h.board([
		{ id: "A", text: "A", x: -200, y: -150, width: 120, height: 60 },
		{ id: "B", text: "B", x: 0, y: -150, width: 120, height: 60 },
		{ id: "C", text: "C", x: -200, y: 0, width: 120, height: 60 },
		{ id: "D", text: "D", x: 0, y: 0, width: 120, height: 60 },
		{ id: "M", text: "M", x: 300, y: 200, width: 120, height: 60 },
	]);
	await h.button("Schema mode");
	const ok = await page.evaluate(() => window.paper.schemaPlace("bar", "p1", { x: -40, y: -45 }));
	if (!ok) return "the + bar was not placed between the rows";
	const bar0 = (await h.shapes()).find((s) => s.kind === "bar");
	if (!bar0) return "no bar";
	const barY = bar0.pts[0].y;
	// M let go over the bar's right part, its middle just below it, on no card and no border.
	const to = { x: 200, y: barY + 10 };
	await page.mouse.move(360 + 600, 230 + 400);
	await page.mouse.down();
	await page.mouse.move(to.x + 600, to.y + 400, { steps: 14 });
	await h.wait(80);
	if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/follow-1.png` });
	await page.mouse.up();
	await h.wait(250);
	if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/follow-2.png` });
	const n = await nodes(page);
	if (Math.abs(n.M.y + n.M.h / 2 - to.y) > 2) return `M was not let go where dropped (${JSON.stringify(n.M)})`;
	const bar = (await h.shapes()).find((s) => s.kind === "bar");
	for (const [id, c] of Object.entries(n)) if (hits(bar.pts, c)) return `the bar still runs over ${id}: ${JSON.stringify(bar.pts)}`;
	for (let i = 1; i < bar.pts.length; i++) {
		const a = bar.pts[i - 1];
		const b = bar.pts[i];
		if (Math.abs(a.x - b.x) > 0.01 && Math.abs(a.y - b.y) > 0.01) return "a slanted run in the bar";
	}
	// M's middle was below the bar: the bar runs above M all along it.
	const xm = n.M.x + n.M.w / 2;
	const run = bar.pts.find((q, k) => k > 0 && Math.abs(q.y - bar.pts[k - 1].y) < 0.01 && Math.min(q.x, bar.pts[k - 1].x) <= xm && Math.max(q.x, bar.pts[k - 1].x) >= xm);
	if (!run || run.y > n.M.y) return `the bar does not pass above M: ${JSON.stringify(bar.pts)}`;
	// A and B stay above it, C and D below.
	for (const id of ["A", "B"]) if (n[id].y + n[id].h > Math.min(...bar.pts.map((q) => q.y))) return `${id} is no longer above the bar`;
	for (const id of ["C", "D"]) if (n[id].y < Math.max(...bar.pts.map((q) => q.y))) return `${id} is no longer below the bar`;
	return null;
}
