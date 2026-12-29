export const id = "imap-special-layouts";
export const bug = "Infinite mind map special layouts (fishbone right/left, timelines, tree list, radial, org chart, sequences, snake, table): no card covers another, every child has its connector from its mother to its own side, branch sizes still shrink, a card's own special layout works";

export async function run(page, h) {
	const cards = [{ id: "A", text: "Effect", x: 0, y: 0, width: 160, height: 60 }];
	const edges = [];
	const kids = ["B", "C", "D", "E", "F", "G"];
	kids.forEach((k, i) => {
		cards.push({ id: k, text: `Cause ${i + 1}`, x: 300, y: i * 90, width: 160, height: 60 });
		edges.push({ id: `e${k}`, fromNode: "A", toNode: k, fromSide: "right", toSide: "left" });
	});
	for (const k of ["B", "C"])
		for (const j of [1, 2]) {
			cards.push({ id: `${k}${j}`, text: `Sub ${k}${j}`, x: 600, y: 0, width: 160, height: 60 });
			edges.push({ id: `e${k}${j}`, fromNode: k, toNode: `${k}${j}`, fromSide: "right", toSide: "left" });
		}
	await h.board(cards);
	await page.evaluate((edges) => window.canvasRef.importData({ nodes: [], edges }), edges);
	await page.evaluate(() => window.openMap({ gridSizes: true }));
	await h.wait(200);
	const near = (a, b, tol = 2) => Math.abs(a - b) <= tol;
	for (const shape of ["fishbone-right", "fishbone-left", "timeline", "timeline-h", "outline", "radial", "organic", "fan", "shelves", "org", "chain-down", "chain-right", "chain-left", "snake", "table"]) {
		const st = await page.evaluate(async (shape) => {
			window.imapSettings.shape = shape;
			window.imap.refreshAll();
			await new Promise((r) => setTimeout(r, 150));
			window.imap.cam = window.imap.fitCamera("A");
			window.imap.refreshAll();
			await new Promise((r) => setTimeout(r, 150));
			return window.imap.debugState();
		}, shape);
		if (process.env.SHOT) await page.screenshot({ path: `/tmp/w/imap/${shape}.png` });
		const by = Object.fromEntries(st.shown.map((s) => [s.id, s]));
		if (Object.keys(by).length !== cards.length) return `${shape}: ${Object.keys(by).length} of ${cards.length} cards shown`;
		const list = st.shown;
		for (let i = 0; i < list.length; i++)
			for (let j = i + 1; j < list.length; j++) {
				const a = list[i];
				const b = list[j];
				if (a.x < b.x + b.w - 0.5 && b.x < a.x + a.w - 0.5 && a.y < b.y + b.h - 0.5 && b.y < a.y + a.h - 0.5) return `${shape}: ${a.id} covers ${b.id}`;
			}
		for (const k of shape === "table" ? [] : [...kids, "B1", "C2"]) {
			const w = st.wires[k];
			if (!w?.length) return `${shape}: ${k} has no connector`;
			const [, , ex, ey] = w[w.length - 1];
			const c = by[k];
			const onEdge = (near(ex, c.x) || near(ex, c.x + c.w)) && ey >= c.y - 2 && ey <= c.y + c.h + 2 ? true : (near(ey, c.y) || near(ey, c.y + c.h)) && ex >= c.x - 2 && ex <= c.x + c.w + 2;
			if (!onEdge) return `${shape}: ${k}'s connector ends at ${ex.toFixed(0)},${ey.toFixed(0)}, not on its side (${c.x.toFixed(0)},${c.y.toFixed(0)} ${c.w.toFixed(0)}x${c.h.toFixed(0)})`;
		}
		// Sizes shrink with the level in every layout.
		if (!(by.B1.w < by.B.w && by.B.w < by.A.w)) return `${shape}: sizes do not shrink (A ${by.A.w}, B ${by.B.w}, B1 ${by.B1.w})`;
		const A = by.A;
		if (shape === "fishbone-right" && !(by.D.x > by.B.x && by.B.y + by.B.h < A.y + A.h / 2 && by.C.y > A.y + A.h / 2)) return "fishbone-right: B above, C below, D further right expected";
		if (shape === "fishbone-left" && !(by.D.x < by.B.x && by.B.x + by.B.w < A.x)) return "fishbone-left: the spine does not go left";
		if (shape === "timeline" && !(by.B.x > A.x + A.w / 2 && by.C.x + by.C.w < A.x + A.w / 2 && by.C.y > by.B.y && by.B.y > A.y + A.h)) return "timeline: B right, C left and lower expected";
		if (shape === "org" && !(by.B.y > A.y + A.h && by.C.y === by.B.y && by.B1.y > by.B.y + by.B.h && by.B1.x > by.B.x)) return "org: not a row below with lists under it";
		if (shape === "chain-down" && !(by.C.y > by.B.y + by.B.h && by.D.y > by.C.y)) return "chain-down: not one after the other downward";
		if (shape === "chain-right" && !(by.C.x > by.B.x + by.B.w && by.D.x > by.C.x)) return "chain-right: not one after the other to the right";
		if (shape === "chain-left" && !(by.C.x + by.C.w < by.B.x && by.D.x < by.C.x)) return "chain-left: not one after the other to the left";
		if (shape === "table") {
			// Cells: each child's border round it, its children in the next column.
			const cell = st.wires.B;
			if (!cell || cell.length !== 4) return `table: B has no cell (${JSON.stringify(cell)})`;
			const xs = cell.flatMap(([x1, , x2]) => [x1, x2]);
			const ys = cell.flatMap(([, y1, , y2]) => [y1, y2]);
			if (!(Math.min(...xs) <= by.B.x && Math.max(...xs) >= by.B.x + by.B.w && Math.min(...ys) <= by.B1.y && Math.max(...ys) >= by.B2.y + by.B2.h - 1)) return "table: B's cell does not hold its rows";
			if (!(by.B1.x > by.B.x + by.B.w && by.C.y > by.B2.y)) return "table: not levels in columns";
		}
		if (shape === "snake" && !(Math.max(...list.map((x) => x.y)) > A.y + A.h)) return "snake: no second row";
		if (shape === "outline" && !(by.B.y > A.y + A.h && by.B.x > A.x && by.B1.y > by.B.y + by.B.h && by.B1.x > by.B.x && by.C.y > by.B2.y)) return "outline: not an indented list";
	}
	// A card's own special layout, the map's as before.
	const own = await page.evaluate(async () => {
		window.imapSettings.shape = "right";
		window.extra.set("B", { ...(window.extra.get("B") ?? {}), mapKidsShape: "timeline" });
		window.imap.refreshAll();
		await new Promise((r) => setTimeout(r, 200));
		return window.imap.debugState();
	});
	const o = Object.fromEntries(own.shown.map((s) => [s.id, s]));
	if (!(o.B1.y > o.B.y + o.B.h && o.B2.x + o.B2.w < o.B1.x)) return "a card's own timeline layout did not apply";
	if (!(o.C.x > o.A.x + o.A.w)) return "the map's own layout changed with the card's";
	return null;
}
