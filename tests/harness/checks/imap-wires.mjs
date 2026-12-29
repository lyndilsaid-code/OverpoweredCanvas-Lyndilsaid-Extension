export const id = "imap-wires";
export const bug = "Infinite mind map: connectors never cross each other and never run under a card, in every layout, also when a card's children spread round it in groups (reported twice, 17 Dec)";

// A map whose first card has many children of different sizes (they spread above, beside and
// below it), some with branches of their own, like the map in the report. With MAP=<file.canvas>
// it loads that map instead (a copy of the tester's map; not kept in the repository).
function sample() {
	const cards = [{ id: "R", text: "Root", x: 0, y: 0, width: 300, height: 120 }];
	const edges = [];
	let seed = 7;
	const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff), seed / 0x7fffffff);
	const ids = ["R"];
	for (let i = 0; i < 30; i++) {
		const p = i < 10 ? "R" : ids[1 + Math.floor(rnd() * Math.min(ids.length - 1, 14))];
		const id = `N${i}`;
		cards.push({ id, text: `Card ${i}`, x: 400, y: i * 100, width: Math.round(120 + rnd() * 300), height: Math.round(50 + rnd() * 150) });
		edges.push({ id: `e${id}`, fromNode: p, toNode: id, fromSide: "right", toSide: "left" });
		ids.push(id);
	}
	return { cards, edges, root: {} };
}

export async function run(page, h) {
	let map = sample();
	if (process.env.MAP) {
		const { readFile } = await import("node:fs/promises");
		const d = JSON.parse(await readFile(process.env.MAP, "utf8"));
		const cards = d.nodes.filter((n) => n.type === "text").map((n) => ({ ...n, text: n.text ?? "" }));
		const ok = new Set(cards.map((c) => c.id));
		map = { cards, edges: d.edges.filter((e) => ok.has(e.fromNode) && ok.has(e.toNode)), root: d["x-opc"] ?? {} };
	}
	await h.board([]);
	await page.evaluate(({ cards, edges, root }) => {
		window.rootData = root;
		window.canvasRef.importData({ nodes: cards, edges });
	}, map);
	await page.evaluate((f) => { window.FOCUS = f; window.openMap({}); }, process.env.FOCUS ?? null);
	await h.wait(200);
	const shapes = (process.env.SHAPES ?? "right,left,down,up,both,vertical,compact,fishbone-right,timeline,radial,organic,org,outline").split(",");
	const out = [];
	for (const shape of shapes) {
		const probs = await page.evaluate(async (shape) => {
			window.imapSettings.shape = shape;
			window.imap.refreshAll();
			await new Promise((r) => setTimeout(r, 100));
			return window.imap.debugWires();
		}, shape);
		if (process.env.SHOT) {
			await page.evaluate(() => { window.imap.cam = window.imap.fitCamera(window.FOCUS ?? window.imap.roots[0]); window.imap.refreshAll(); });
			await h.wait(200);
			await page.screenshot({ path: `/tmp/w/imap/wires-${shape}.png` });
		}
		if (probs.length) out.push(`${shape}: ${probs.length} (${probs.slice(0, 3).map((p) => `${p.kind} ${p.a}/${p.b}`).join(", ")})`);
	}
	if (out.length) return `connectors cross or run under cards: ${out.join("; ")}`;
}
