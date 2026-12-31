export const id = "view-columns-attached";
export const bug = "Column view, cards with their grid attached (31 Dec 12:43), both ways: every level in a line, each card in sight that has children with their grid drawn small beside it, no larger than its room and over no card; a tap on it shows the children as a grid at the same zoom, another puts them back; a change on a card shows in it; an idle view draws nothing";

const kids = ["a", "b", "c", "d", "e"];
const under = { a: ["p", "q", "r", "s"], c: ["x", "y"], n: ["z", "w"] };
const all = ["m", "n", "o", ...kids, ...Object.values(under).flat()];
const card = (id, i) => ({ id, type: "text", text: `Card ${id}${i % 3 ? "" : "\n\nwith some text in it"}`, x: 300, y: i * 100, width: 260, height: 80, ...(id === "x" ? { color: "#e03131" } : {}) });
const nodes = [{ id: "R", type: "text", text: "Root", x: 0, y: 0, width: 260, height: 80 }, ...all.map(card)];
const pairs = [["R", "m"], ["R", "n"], ["R", "o"], ...kids.map((k) => ["m", k]), ...Object.entries(under).flatMap(([p, l]) => l.map((k) => [p, k]))];
const edges = pairs.map(([fromNode, toNode]) => ({ id: `e${toNode}`, fromNode, toNode, fromSide: "right", toSide: "left" }));

export async function run(page, h) {
	const shot = async (n) => process.env.SHOTS && page.screenshot({ path: `${process.env.SHOTS}/${n}.png` });
	const look = () => page.evaluate(() => {
		const el = document.querySelector(".opc-columns");
		const box = (e) => { const r = e.getBoundingClientRect(); return { x: r.left, y: r.top, r: r.right, b: r.bottom, w: r.width, h: r.height }; };
		return {
			cards: [...el.querySelectorAll(".opc-columns-card[data-id]")].map((c) => ({ id: c.dataset.id, now: c.classList.contains("is-current"), grid: !!c.closest(".opc-columns-grids"), ...box(c) })),
			small: [...el.querySelectorAll(".opc-columns-small")].map((s) => ({ of: s.dataset.mother, open: s.getAttribute("aria-pressed") === "true", cells: s.querySelectorAll(".opc-toc-cell").length, part: box(s), ...box(s.querySelector(".opc-toc-sheet") ?? s), text: s.textContent })),
			big: [...el.querySelectorAll(".opc-columns > .opc-columns-grids > .opc-toc")].map((g) => g.dataset.grid),
			zoom: new DOMMatrix(getComputedStyle(el.querySelector(".opc-columns-zoom")).transform).a,
		};
	});
	const press = async (sel) => {
		const r = await page.evaluate((s) => { const r = document.querySelector(s)?.getBoundingClientRect(); return r && { x: r.left + r.width / 2, y: r.top + r.height / 2 }; }, sel);
		if (!r) throw new Error(`not there: ${sel}`);
		await page.mouse.click(r.x, r.y);
		await h.wait(700);
		return look();
	};
	await page.addStyleTag({ content: ":root{--size-2-1:2px;--size-2-2:4px;--size-2-3:6px;--size-4-2:8px;--size-4-3:12px;--size-4-4:16px;--radius-m:8px;--radius-l:12px;--background-modifier-border-hover:#999}" });
	for (const vertical of [false, true]) for (const actual of [false, true]) {
		const at = `${vertical ? "rows" : "columns"}${actual ? ", real size" : ""}`;
		const name = `ca-${vertical ? "down" : "across"}${actual ? "-real" : ""}`;
		await h.board([]);
		await page.evaluate(([n, e, vertical, actual]) => {
			document.querySelectorAll(".opc-columns, .opc-paper").forEach((x) => x.remove());
			window.kept = undefined;
			window.rootData = {};
			window.canvasRef.importData({ nodes: n, edges: e });
			window.enableModes();
			Object.assign(window.moduleSettings.presentation.settings, { columnVertical: vertical, columnActualSize: actual, columnWays: "attached" });
		}, [nodes, edges, vertical, actual]);
		await page.evaluate(() => window.openModes([{ id: "columns", state: { card: "m", zoom: 0.6 } }]));
		await h.wait(900);
		let l = await look();
		await shot(name);
		const has = l.small.map((s) => `${s.of}${s.cells}`).sort().join();
		if (has !== "a4,c2,m5,n2") return `${at}: small grids: ${has}`;
		if (l.big.length) return `${at}: a level is a grid before it is asked for`;
		const bad = (l) => {
			for (const s of l.small) {
				if (s.x < s.part.x - 1 || s.r > s.part.r + 1 || s.y < s.part.y - 1 || s.b > s.part.b + 1) return `the grid of ${s.of} is out of its place: ${JSON.stringify(s)}`;
				for (const c of l.cards) if (s.x < c.r - 1 && c.x < s.r - 1 && s.y < c.b - 1 && c.y < s.b - 1) return `the grid of ${s.of} lies over ${c.id}`;
			}
			for (const a of l.cards) for (const b of l.cards) if (a.id < b.id && a.x < b.r - 1 && b.x < a.r - 1 && a.y < b.b - 1 && b.y < a.b - 1) return `${a.id} and ${b.id} are one over the other`;
			return "";
		};
		if (bad(l)) return `${at}: ${bad(l)}`;
		// Beside its card (across), under it (down).
		const m = l.cards.find((c) => c.id === "m");
		const sm = l.small.find((s) => s.of === "m");
		if (vertical ? sm.y < m.b - 1 : sm.x < m.r - 1) return `${at}: the small grid is not after its card`;
		// The one of the card in hand: her children as a grid, and back.
		l = await press('.opc-columns-small[data-mother="m"]');
		await shot(`${name}-open`);
		if (l.big.join() !== "m" || !l.small.find((s) => s.of === "m")?.open) return `${at}: a tap on the small grid does not show the children as a grid: ${JSON.stringify([l.big, l.small.map((s) => [s.of, s.open])])}`;
		if (Math.abs(l.zoom - 0.6) > 1e-6) return `${at}: the zoom changed to ${l.zoom}`;
		if (bad(l)) return `${at}, open: ${bad(l)}`;
		l = await press('.opc-columns-small[data-mother="m"]');
		if (l.big.length || l.cards.some((c) => c.grid) || !l.cards.some((c) => c.id === "a")) return `${at}: a second tap does not put them back in a line`;
		// The one of another card goes there.
		l = await press('.opc-columns-small[data-mother="c"]');
		if (l.big.join() !== "c" || !l.cards.find((c) => c.id === "c")?.now) return `${at}: the small grid of a child does not go to her with her grid`;
		if (Math.abs(l.zoom - 0.6) > 1e-6) return `${at}: the zoom changed to ${l.zoom} on a child`;
		// Another card of the level: the usual way, no grid.
		await page.evaluate(() => document.querySelector('.opc-columns-column .opc-columns-card[data-id="a"]').click());
		await h.wait(700);
		l = await look();
		if (l.big.length || !l.cards.find((c) => c.id === "a").now) return `${at}: a sister does not open in a line`;
		// A change on a card shows in the small grid too.
		await page.evaluate(() => { const x = window.canvasRef.nodes.get("x"); x.setData({ ...x.getData(), text: "Changed" }); document.querySelector('.opc-columns-column .opc-columns-card[data-id="m"]').click(); });
		await h.wait(700);
		l = await look();
		if (!l.small.find((s) => s.of === "c")?.text.includes("Changed")) return `${at}: a change does not show in the small grid`;
		// At rest nothing is drawn or moved.
		const idle = await page.evaluate(async () => { let n = 0; const o = new MutationObserver((l) => (n += l.length)); o.observe(document.querySelector(".opc-columns"), { subtree: true, childList: true, attributes: true }); await new Promise((r) => setTimeout(r, 500)); o.disconnect(); return n; });
		if (idle) return `${at}: ${idle} changes in half a second at rest`;
	}
	return "";
}
