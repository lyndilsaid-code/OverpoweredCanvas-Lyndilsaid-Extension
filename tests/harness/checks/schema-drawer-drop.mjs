export const id = "schema-drawer-drop";
export const bug = "Schema mode: entries dragged from the drawer showed no indicators and did not land like a card (16 Dec 15:49)";

const nodes = (page) => page.evaluate(() => Object.fromEntries([...window.nodes.values()].map((n) => [n.id, { x: n.x, y: n.y, w: n.width, h: n.height }])));

export async function run(page, h) {
	await h.board([
		{ id: "A", text: "A", x: -300, y: -200, width: 120, height: 60 },
		{ id: "B", text: "B", x: -300, y: -100, width: 120, height: 60 },
	]);
	await h.button("Schema mode");
	await page.click(".opc-schema-style");
	await h.wait(150);
	const n = await nodes(page);
	// An entry held just under A (as the drawer's drag asks the paper on every move).
	const r = await page.evaluate(({ x, y }) => {
		const spot = window.paper.spotAt(x, y);
		const guide = document.querySelector(".opc-schema-guide");
		const seen = { side: guide?.dataset.side ?? null, target: guide?.dataset.target ?? null };
		const ok = spot?.drop([{ text: "Q", children: [] }]) ?? false;
		return { seen, ok };
	}, { x: n.A.x + 40 + 600, y: n.A.y + n.A.h + 12 + 400 });
	await h.wait(300);
	if (r.seen.target !== "A" || r.seen.side !== "bottom") return `no guide under A while the entry is held: ${JSON.stringify(r.seen)}`;
	if (!r.ok) return "the entry was not dropped";
	const after = await nodes(page);
	const q = Object.entries(after).find(([id]) => id.startsWith("blk"))?.[1];
	if (!q) return "no card for the entry";
	const gap = q.y - (n.A.y + n.A.h);
	if (Math.abs(q.x - n.A.x) > 1 || gap <= 0 || gap > 40) return `the entry is not right under A: ${JSON.stringify({ A: n.A, Q: q })}`;
	if (after.B.y < q.y + q.h) return `B overlaps the entry: ${JSON.stringify({ Q: q, B: after.B })}`;
	return null;
}
