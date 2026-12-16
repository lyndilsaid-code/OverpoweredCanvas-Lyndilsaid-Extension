export const id = "schema-standard-free";
export const bug = "Standard mode must place freely like the grid: small cards stack beside a tall one where they are let go, nothing else moves; a card on the middle of a card offers a box with it and a child box (16 Dec 16:43)";

const nodes = (page) => page.evaluate(() => Object.fromEntries([...window.nodes.values()].map((n) => [n.id, { x: n.x, y: n.y, w: n.width, h: n.height }])));
async function drag(page, h, from, to, pick) {
	await page.evaluate(() => window.paper.select([]));
	await h.wait(80);
	await page.mouse.move(from.x + 600, from.y + 400);
	await page.mouse.down();
	await page.mouse.move(to.x + 600, to.y + 400, { steps: 14 });
	await h.wait(120);
	const labels = await page.evaluate(() => [...document.querySelectorAll(".opc-schema-zone")].map((e) => e.getAttribute("aria-label")));
	if (pick) {
		const el = await page.$(`.opc-schema-zone[aria-label="${pick}"]`);
		if (el) {
			const b = await el.boundingBox();
			await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 5 });
			await h.wait(80);
		}
	}
	await page.mouse.up();
	await h.wait(300);
	return labels;
}

export async function run(page, h) {
	await h.board([
		{ id: "T", text: "T", x: -300, y: -250, width: 120, height: 300 },
		{ id: "Z", text: "Z", x: -300, y: 120, width: 120, height: 60 },
		{ id: "a", text: "a", x: 150, y: -250, width: 100, height: 60 },
		{ id: "b", text: "b", x: 150, y: -150, width: 100, height: 60 },
		{ id: "c", text: "c", x: 150, y: -50, width: 100, height: 60 },
		{ id: "P", text: "P", x: 0, y: 120, width: 140, height: 80 },
		{ id: "Q", text: "Q", x: 250, y: 120, width: 100, height: 60 },
	]);
	await h.button("Schema mode");
	await page.click(".opc-schema-style");
	await h.wait(150);
	const name = await page.evaluate(() => document.querySelector(".opc-schema-style-name")?.textContent);
	if (name !== "Standard") return `not in standard mode: ${name}`;
	const start = await nodes(page);
	const T = start.T;
	// Three small cards right of the tall T, each let go at its own height.
	for (const [id, fy] of [["a", 0.12], ["b", 0.47], ["c", 0.82]]) {
		const c = (await nodes(page))[id];
		await drag(page, h, { x: c.x + 50, y: c.y + 30 }, { x: T.x + T.w + 25, y: T.y + T.h * fy });
	}
	let n = await nodes(page);
	for (const id of ["T", "Z", "P", "Q"]) if (n[id].x !== start[id].x || n[id].y !== start[id].y) return `${id} moved: ${JSON.stringify(n[id])}`;
	const col = ["a", "b", "c"].map((id) => n[id]);
	for (const c of col) if (c.x < T.x + T.w || c.x > T.x + T.w + 40) return `not beside T: ${JSON.stringify(n)}`;
	const ys = col.map((c) => c.y);
	if (!(ys[0] < ys[1] && ys[1] < ys[2])) return `not stacked in the order let go: ${ys}`;
	for (let i = 1; i < 3; i++) if (col[i].y < col[i - 1].y + col[i - 1].h) return `overlap in the stack: ${JSON.stringify(col)}`;
	if (ys[2] + col[2].h > T.y + T.h + 1) return `the stack runs past T: ${JSON.stringify(col)}`;
	// Q on the middle of P: "Box with this" and "Child box"; Child box makes a box linked from P.
	const labels = await drag(page, h, { x: n.Q.x + 50, y: n.Q.y + 30 }, { x: n.P.x + n.P.w / 2, y: n.P.y + n.P.h / 2 }, "Child box");
	if (!labels.includes("Box with this") || !labels.includes("Child box")) return `middle of P offers ${JSON.stringify(labels)}`;
	const shapes = await h.shapes();
	if (!shapes.some((s) => s.kind === "box") || !shapes.some((s) => s.kind === "link" && s.from === "P")) return `no child box of P: ${JSON.stringify(shapes.map((s) => s.kind))}`;
	const ol = (await h.outline()).split("\n").map((l) => l.replace(/#\d+ /, ""));
	const pi = ol.findIndex((l) => l.trim() === "P");
	if (pi < 0 || !(ol[pi + 1] ?? "").includes("Q") || ol[pi + 1].search(/\S/) <= ol[pi].search(/\S/)) return `Q is not read under P: ${JSON.stringify(ol)}`;
	return null;
}
