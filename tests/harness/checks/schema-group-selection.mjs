export const id = "schema-group-selection";
export const bug = "Schema automatic mode: Group on selected cards puts them side by side in reading order, in one box, at the same level (15 Dec 21:00)";

const nodes = (page) => page.evaluate(() => Object.fromEntries([...window.nodes.values()].map((n) => [n.id, { x: n.x, y: n.y, w: n.width, h: n.height }])));

export async function run(page, h) {
	await h.board([
		{ id: "C", text: "C", x: 100, y: 150, width: 120, height: 60 },
		{ id: "A", text: "A", x: -300, y: -150, width: 120, height: 60 },
		{ id: "B", text: "B", x: 200, y: -60, width: 120, height: 60 },
	]);
	await h.button("Schema mode");
	await page.evaluate(() => window.paper.schemaGroup(["C", "A", "B"]));
	await h.wait(250);
	if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/group-sel.png` });
	const n = await nodes(page);
	if (n.A.x !== -300 || n.A.y !== -150) return `the first card moved: ${JSON.stringify(n.A)}`;
	if (n.B.y !== n.A.y || n.C.y !== n.A.y) return `not in one row: ${JSON.stringify(n)}`;
	if (!(n.A.x + n.A.w < n.B.x && n.B.x + n.B.w < n.C.x)) return `not side by side in order: ${JSON.stringify(n)}`;
	const boxes = (await h.shapes()).filter((s) => s.kind === "box");
	if (boxes.length !== 1) return `expected one box, got ${boxes.length}`;
	h.expect(await h.outline(), "A\nB\nC", "outline");
	return null;
}
