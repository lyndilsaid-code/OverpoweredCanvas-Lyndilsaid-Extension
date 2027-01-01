export const id = "view-columns-move";
export const bug = "Column view, cards moved by dragging (30 Dec 18:48): held over a card the levels go there, the mother it would get is lit, let go = child or next to it, with its branch; elsewhere, or into its own branch, nothing changes; without the button a drag moves the view";

const all = ["R", "m", "n", "a", "b", "x", "c", "d"];
const nodes = all.map((id, i) => ({ id, type: "text", text: `Card ${id}\n\nwith text`, x: id === "R" ? 0 : 300, y: i * 100, width: 260, height: 80 }));
const edges = [["R", "m"], ["R", "n"], ["m", "a"], ["m", "b"], ["b", "x"], ["n", "c"], ["n", "d"]].map(([fromNode, toNode]) => ({ id: `e${toNode}`, fromNode, toNode, fromSide: "right", toSide: "left" }));

export async function run(page, h) {
	const shot = async (n) => process.env.SHOTS && page.screenshot({ path: `${process.env.SHOTS}/${n}.png` });
	const box = (id) => page.evaluate((id) => { const r = document.querySelector(`.opc-columns-card[data-id="${id}"]`)?.getBoundingClientRect(); return r ? { x: r.left, y: r.top, w: r.width, h: r.height } : null; }, id);
	const mothers = () => page.evaluate(() => Object.fromEntries([...window.canvasRef.edges.values()].map((e) => [e.to.node.id, e.from.node.id])));
	const now = () => page.evaluate(() => document.querySelector(".opc-columns .is-current")?.dataset.id);
	const lit = () => page.evaluate(() => ({ on: document.querySelector(".opc-columns-drop")?.dataset.id, mother: document.querySelector(".is-drop-mother")?.dataset.id, says: document.querySelector(".opc-columns-ghost-to")?.textContent, hot: document.querySelector(".opc-place")?.dataset.place ?? "" }));
	const pick = async (id) => { const b = await box(id); await page.mouse.move(b.x + b.w / 2, b.y + b.h / 2); await page.mouse.down(); await page.mouse.move(b.x + b.w / 2 + 12, b.y + b.h / 2 + 4, { steps: 3 }); };
	await page.addStyleTag({ content: ":root{--size-2-1:2px;--size-2-2:4px;--size-2-3:6px;--size-4-2:8px;--size-4-3:12px;--size-4-4:16px}" });
	for (const vertical of [false, true]) for (const way of ["line", "last"]) {
		const at = `${vertical ? "rows" : "columns"}, ${way}`;
		// The corner of a card for each kind of drop.
		const spot = (b, kind) => (kind === "child" ? [b.x + b.w * 0.4, b.y + b.h / 2] : vertical ? [b.x + b.w - 8, b.y + b.h / 2] : [b.x + 20, b.y + b.h - 6]);
		await h.board([]);
		await page.evaluate(([n, e, vertical, way]) => {
			document.querySelectorAll(".opc-columns, .opc-paper").forEach((x) => x.remove());
			window.kept = undefined;
			window.rootData = {};
			window.canvasRef.importData({ nodes: n, edges: e });
			window.enableModes();
			Object.assign(window.moduleSettings.presentation.settings, { columnVertical: vertical, columnWays: way });
		}, [nodes, edges, vertical, way]);
		await page.evaluate(() => window.openModes([{ id: "columns", state: { card: "m", zoom: 1 } }]));
		await h.wait(500);
		const before = JSON.stringify(await mothers());
		await pick("b");
		await page.mouse.up();
		await h.wait(200);
		if (await page.evaluate(() => !!document.querySelector(".opc-columns-ghost")) || JSON.stringify(await mothers()) !== before) return `${at}: without the button a drag moves a card`;
		await page.click('[data-tool="move"]');
		await h.wait(200);
		await page.evaluate(() => document.querySelector(".opc-columns .is-current").click());
		await h.wait(500);
		// Held over the mother's sister, her family opens.
		await pick("b");
		let n = await box("n");
		await page.mouse.move(n.x + n.w / 2, n.y + n.h / 2, { steps: 6 });
		if ((await lit()).on !== "n") return `${at}: the card under the drag is not lit: ${JSON.stringify(await lit())}`;
		if ((await now()) !== "m") return `${at}: it opens at once`;
		await h.wait(1000);
		if ((await now()) !== "n") return `${at}: held over a card, the levels do not go there`;
		const c = await box("c");
		if (!c) return `${at}: the children of the card opened are not in sight`;
		await page.mouse.move(...spot(c, "sibling"), { steps: 6 });
		await h.wait(80);
		const l = await lit();
		await shot(`mv-${vertical ? "down" : "across"}-${way}`);
		if (l.on !== "c" || l.mother !== "n" || l.hot !== (vertical ? "right" : "bottom") || !l.says.includes("Card c") || !l.says.includes("Card n")) return `${at}: over a child of the other family: ${JSON.stringify(l)}`;
		await page.mouse.up();
		await h.wait(600);
		let m = await mothers();
		if (m.b !== "n" || m.x !== "b") return `${at}: not next to c with its branch: ${JSON.stringify(m)}`;
		const order = await page.evaluate(() => [...document.querySelectorAll(".opc-columns-card")].map((k) => k.dataset.id).filter((k) => "bcd".includes(k)).join(""));
		if (order !== "cbd") return `${at}: its place among the sisters is ${order}`;
		if ((await now()) !== "b") return `${at}: the card moved is not the one in hand`;
		// Into its own branch, and beside the cards: nothing.
		const same = JSON.stringify(await mothers());
		await pick("b");
		const x = await box("x");
		await page.mouse.move(x.x + x.w / 2, x.y + x.h / 2, { steps: 5 });
		await h.wait(100);
		if ((await lit()).on) return `${at}: a card can go into its own branch`;
		await page.mouse.up();
		await h.wait(400);
		if (JSON.stringify(await mothers()) !== same) return `${at}: a drop into its own branch changes the map`;
		// As a child.
		await pick("b");
		n = await box("n");
		const d = await box("d");
		await page.mouse.move(...spot(d, "child"), { steps: 5 });
		await h.wait(80);
		if ((await lit()).hot !== "in") return `${at}: the child's place is not lit: ${JSON.stringify(await lit())}`;
		await page.mouse.up();
		await h.wait(500);
		m = await mothers();
		if (m.b !== "d" || m.x !== "b") return `${at}: not a child of d: ${JSON.stringify(m)}`;
		if (await page.evaluate(() => document.querySelectorAll(".opc-columns-ghost, .opc-place, .is-carried, .is-drop-mother").length)) return `${at}: signs of the drag stay`;
	}
	return "";
}
