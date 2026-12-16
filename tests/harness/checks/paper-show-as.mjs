export const id = "paper-show-as";
export const bug = "Enhanced Markdown (phase 8): on the Infinite paper a card and its children shown as a mind map, grid or table (Show as); the first card keeps its place, the table follows the cards and what is typed in it goes back to them";

const nodes = (page) => page.evaluate(() => Object.fromEntries([...window.nodes.values()].map((n) => [n.id, { x: n.x, y: n.y, w: n.width, h: n.height, text: n.text, type: n.getData().type, rep: n.getData()["x-opc"]?.rep }])));
const overlap = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

export async function run(page, h) {
	await h.board([
		{ id: "H", text: "Heart", x: 0, y: 0, width: 160, height: 60 },
		{ id: "A", text: "Atria", x: 40, y: 30, width: 160, height: 60 },
		{ id: "B", text: "Ventricles", x: -100, y: 300, width: 160, height: 60 },
		{ id: "R", text: "Right", x: 50, y: 50, width: 160, height: 60 },
	]);
	await page.evaluate(() => {
		const e = (id, a, b) => ({ id, fromNode: a, toNode: b, fromSide: "right", toSide: "left" });
		window.canvasRef.importData({ nodes: [], edges: [e("e1", "H", "A"), e("e2", "H", "B"), e("e3", "A", "R")] });
		window.paper.boardChanged();
		window.paper.select(["H"]);
	});
	await h.wait(150);
	if (!(await page.$(".opc-paper-sel-bar .opc-paper-rep"))) return "no Show as button on the selection bar of a card with children";
	await page.evaluate(() => window.paper.representAs("tree", ["H"]));
	await h.wait(150);
	let n = await nodes(page);
	if (n.H.x !== 0 || n.H.y !== 0) return `tree: the first card moved: ${JSON.stringify(n.H)}`;
	const cards = ["H", "A", "B", "R"].map((k) => n[k]);
	for (let i = 0; i < 4; i++) for (let j = i + 1; j < 4; j++) if (overlap(cards[i], cards[j])) return `tree: cards on each other: ${JSON.stringify(n)}`;
	if (!(n.A.x > n.H.x + n.H.w && n.R.x > n.A.x + n.A.w)) return `tree: levels not to the side: ${JSON.stringify(n)}`;
	const edges = await page.evaluate(() => window.canvasRef.edges.size);
	if (edges !== 3) return `tree: connectors added where there were already (${edges})`;
	// A grid: one framed column per branch.
	await page.evaluate(() => window.paper.representAs("grid", ["H"]));
	await h.wait(150);
	n = await nodes(page);
	const groups = Object.values(n).filter((c) => c.type === "group");
	if (groups.length !== 2) return `grid: expected 2 frames, got ${groups.length}`;
	if (!(n.B.x > n.A.x + n.A.w && n.R.y > n.A.y && n.R.x > n.A.x)) return `grid: columns wrong: ${JSON.stringify(n)}`;
	// A table card tied to the cards.
	await page.evaluate(() => window.paper.representAs("table", ["H"]));
	await h.wait(200);
	n = await nodes(page);
	const tableId = Object.keys(n).find((k) => n[k].rep);
	if (!tableId) return "table: no table card";
	if (!n[tableId].text.includes("**Heart**") || !n[tableId].text.includes("| Atria | Right |") || !n[tableId].text.includes("| Ventricles |  |")) return `table: wrong text ${JSON.stringify(n[tableId].text)}`;
	if (n[tableId].x < n.R.x + n.R.w && n[tableId].x < n.B.x + n.B.w) return "table: on the cards";
	// A card changes: the table follows.
	await page.evaluate(() => {
		window.nodes.get("A").setData({ text: "Atria (two)" });
		window.paper.boardChanged();
	});
	await h.wait(200);
	n = await nodes(page);
	if (!n[tableId].text.includes("| Atria (two) | Right |")) return `table did not follow a card: ${JSON.stringify(n[tableId].text)}`;
	// Typed in the table: the card changes.
	await page.evaluate((id) => {
		const t = window.nodes.get(id);
		t.setData({ text: t.text.replace("| Right |", "| Right atrium |") });
		window.paper.boardChanged();
	}, tableId);
	await h.wait(200);
	n = await nodes(page);
	if (n.R.text !== "Right atrium") return `a cell typed in did not go to its card: ${JSON.stringify(n.R.text)}`;
	// A new child of a card in the table comes in.
	await page.evaluate(() => {
		window.canvasRef.importData({ nodes: [{ id: "N", type: "text", text: "Thick wall", x: 900, y: 900, width: 160, height: 60 }], edges: [{ id: "e4", fromNode: "B", toNode: "N", fromSide: "right", toSide: "left" }] });
		window.paper.boardChanged();
	});
	await h.wait(200);
	n = await nodes(page);
	if (!n[tableId].text.includes("| Ventricles | Thick wall |")) return `a new child is not in the table: ${JSON.stringify(n[tableId].text)}`;
	if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/show-as.png` });
	return null;
}
