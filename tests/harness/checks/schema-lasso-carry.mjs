export const id = "schema-lasso-carry";
export const bug = "Schema mode (16 Dec): a box selected with its cards (lasso) did not shrink with them and was left behind when they were moved; its bars too";

const nodes = (page) => page.evaluate(() => Object.fromEntries([...window.nodes.values()].map((n) => [n.id, { x: n.x, y: n.y, w: n.width, h: n.height }])));
const bounds = (pts) => {
	const xs = pts.map((p) => p.x);
	const ys = pts.map((p) => p.y);
	return { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) };
};
const holds = (b, c) => c.x >= b.x - 1 && c.y >= b.y - 1 && c.x + c.w <= b.x + b.w + 1 && c.y + c.h <= b.y + b.h + 1;

export async function run(page, h) {
	await h.board([
		{ id: "A", text: "A", x: -300, y: -150, width: 120, height: 60 },
		{ id: "B", text: "B", x: -300, y: 50, width: 120, height: 60 },
		{ id: "C", text: "C", x: 300, y: 250, width: 120, height: 60 },
	]);
	await h.button("Schema mode");
	await page.evaluate(() => window.paper.schemaGroup(["A", "B"]));
	await h.wait(250);
	let boxes = (await h.shapes()).filter((s) => s.kind === "box");
	if (boxes.length !== 1) return `expected one box, got ${boxes.length}`;
	const before = bounds(boxes[0].pts);
	// 1. Scale the selection (both cards, as a lasso round the box picks them) to 50 %.
	await page.evaluate(() => {
		window.paper.select(["A", "B"]);
		window.paper.scaleSelectionBy(0.5);
	});
	await h.wait(300);
	let n = await nodes(page);
	boxes = (await h.shapes()).filter((s) => s.kind === "box");
	if (boxes.length !== 1) return `after scaling: ${boxes.length} boxes`;
	let b = bounds(boxes[0].pts);
	if (!(b.w < before.w * 0.7 && b.h < before.h * 0.7)) return `the box did not shrink with its cards: ${JSON.stringify(before)} -> ${JSON.stringify(b)}`;
	if (!holds(b, n.A) || !holds(b, n.B)) return `the box does not hold its scaled cards: ${JSON.stringify({ b, n })}`;
	// 2. Drag the selection: the box goes with it.
	await page.evaluate(() => window.paper.select(["A", "B"]));
	await h.wait(150);
	const a = n.A;
	const from = { x: a.x + a.w / 2 + 600, y: a.y + a.h / 2 + 400 };
	await page.mouse.move(from.x, from.y);
	await page.mouse.down();
	await page.mouse.move(from.x + 200, from.y + 120, { steps: 15 });
	await h.wait(80);
	if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/lasso-carry.png` });
	await page.mouse.up();
	await h.wait(300);
	n = await nodes(page);
	if (Math.abs(n.A.x - a.x - 200) > 30) return `the cards did not move: ${JSON.stringify(n.A)}`;
	boxes = (await h.shapes()).filter((s) => s.kind === "box");
	b = bounds(boxes[0].pts);
	if (!holds(b, n.A) || !holds(b, n.B)) return `the box stayed behind: ${JSON.stringify({ b, A: n.A, B: n.B })}`;
	return null;
}
