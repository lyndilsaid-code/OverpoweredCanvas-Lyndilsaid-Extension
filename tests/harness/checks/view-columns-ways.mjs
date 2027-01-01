export const id = "view-columns-ways";
export const bug = "Column view, ways to show the levels (30 Dec 18:42, 31 Dec 12:43), both ways: the last level always a grid, the Grid mode's own, that moves on with the card tapped, the one before back in a line and staying so when a sister is tapped; the zoom never changes; a grid's title goes to its mother; beside it its cards with children; the children's names beside the cards; the list stays open, nothing overlaps";

const kids = ["a", "b", "c", "d", "e", "f", "g"];
const under = { b: ["x", "y"], e: ["z"], x: ["p", "q"] };
const all = ["m", "n", ...kids, "x", "y", "z", "p", "q"];
const nodes = [{ id: "R", type: "text", text: "Root", x: 0, y: 0, width: 260, height: 80 }, ...all.map((id, i) => ({ id, type: "text", text: id === "m" ? "# Mother card" : `Card ${id}\n\nwith some text in it`, x: 300, y: i * 100, width: 260, height: 80 }))];
const pairs = [["R", "m"], ["R", "n"], ...kids.map((k) => ["m", k]), ...Object.entries(under).flatMap(([p, l]) => l.map((k) => [p, k]))];
const edges = pairs.map(([fromNode, toNode]) => ({ id: `e${toNode}`, fromNode, toNode, fromSide: "right", toSide: "left" }));

export async function run(page, h) {
	const shot = async (n) => process.env.SHOTS && page.screenshot({ path: `${process.env.SHOTS}/${n}.png` });
	const look = () => page.evaluate(() => {
		const el = document.querySelector(".opc-columns");
		const box = (e) => { const r = e.getBoundingClientRect(); return { x: r.left, y: r.top, r: r.right, b: r.bottom, w: r.width }; };
		return {
			cards: [...el.querySelectorAll(".opc-columns-card")].map((c) => ({ id: c.dataset.id, now: c.classList.contains("is-current"), beside: !!c.closest(".opc-columns-beside"), grid: c.closest(".opc-columns-grids") ? "full" : "", ...box(c) })),
			grids: [...el.querySelectorAll(".opc-columns-grids .opc-toc-sheet")].map((g) => ({ name: g.querySelector(".opc-toc-title")?.textContent, ...box(g) })),
			names: [...el.querySelectorAll(".opc-columns-name")].map((n) => n.dataset.kid),
			named: [...el.querySelectorAll(".opc-columns-names")].map((n) => ({ x: box(n).x, r: box(n.parentElement.querySelector(".opc-columns-card")).r })),
			sign: !!el.querySelector('[data-tool="gridSign"]'), list: !!el.querySelector(".opc-columns-ways"),
			zoom: new DOMMatrix(getComputedStyle(el.querySelector(".opc-columns-zoom")).transform).a,
		};
	});
	const tap = async (sel) => { await page.evaluate((s) => document.querySelector(s).click(), sel); await h.wait(420); return look(); };
	const press = async (sel) => { const r = await page.evaluate((s) => { const r = document.querySelector(s).getBoundingClientRect(); return { x: r.left + Math.min(20, r.width / 2), y: r.top + r.height / 2 }; }, sel); await page.mouse.click(r.x, r.y); await h.wait(800); return look(); };
	const card = async (id) => ((await page.evaluate((id) => !!document.querySelector(`.opc-columns-grids .opc-columns-card[data-id="${id}"]`), id)) ? press(`.opc-columns-grids .opc-columns-card[data-id="${id}"]`) : tap(`.opc-columns-card[data-id="${id}"]`));
	const way = async (w) => { await page.click(`.opc-columns-way[data-way="${w}"]`); await h.wait(420); return look(); };
	const ids = (l, f) => l.cards.filter(f).map((c) => c.id).join("");
	const over = (l) => { const s = l.cards; for (let i = 0; i < s.length; i++) for (let j = i + 1; j < s.length; j++) { const a = s[i], b = s[j]; if (a.x < b.r - 1 && b.x < a.r - 1 && a.y < b.b - 1 && b.y < a.b - 1) return `${a.id} and ${b.id} are one over the other`; } return ""; };
	const whole = (g) => g.x >= 0 && g.y >= 0 && g.r <= 1200 && g.b <= 800;
	await page.addStyleTag({ content: ":root{--size-2-1:2px;--size-2-2:4px;--size-2-3:6px;--size-4-2:8px;--size-4-3:12px;--size-4-4:16px;--radius-m:8px;--radius-l:12px}" });
	for (const vertical of [false, true]) for (const actual of [false, true]) {
		const at = `${vertical ? "rows" : "columns"}${actual ? ", real size" : ""}`;
		const name = `cw-${vertical ? "down" : "across"}${actual ? "-real" : ""}`;
		await h.board([]);
		await page.evaluate(([n, e, vertical, actual]) => {
			document.querySelectorAll(".opc-columns, .opc-paper").forEach((x) => x.remove());
			window.kept = undefined;
			window.rootData = {};
			window.canvasRef.importData({ nodes: n, edges: e });
			window.enableModes();
			Object.assign(window.moduleSettings.presentation.settings, { columnVertical: vertical, columnActualSize: actual, columnWays: "line" });
		}, [nodes, edges, vertical, actual]);
		await page.evaluate(() => window.openModes([{ id: "columns", state: { card: "m", zoom: 0.5 } }]));
		await h.wait(500);
		let l = await tap('.opc-columns-tool[data-tool="ways"]');
		if (!l.list || l.grids.length || !l.sign) return `${at}: at the start: ${JSON.stringify([l.list, l.grids.length, l.sign])}`;
		await shot(`${name}-list`);

		l = await way("last");
		await shot(`${name}-last`);
		if (!l.list) return `${at}: the list closes on a choice`;
		if (l.sign) return `${at}, last: the sign's button is still there`;
		if (l.grids.length !== 1 || l.grids[0].name !== "Mother card" || ids(l, (c) => c.grid) !== kids.join("")) return `${at}, last: the children are not the grid`;
		if (ids(l, (c) => !c.grid) !== "Rmn") return `${at}, last: the sisters are not in a line`;
		if (!whole(l.grids[0])) return `${at}, last: the grid is not whole in view ${JSON.stringify(l.grids[0])}`;
		if (l.grids[0].x < 390) return `${at}, last: the grid is under the open list`;
		if (over(l)) return `${at}, last: ${over(l)}`;
		if (l.zoom !== 0.5) return `${at}, last: the zoom went from 0.5 to ${l.zoom}`;
		l = await card("a");
		if (l.grids.length !== 1 || ids(l, (c) => c.grid) !== kids.join("")) return `${at}, last: a card without children takes the grid away`;
		l = await card("b");
		await shot(`${name}-last-b`);
		if (l.grids.length !== 1 || ids(l, (c) => c.grid) !== "xy" || ids(l, (c) => !c.grid) !== `Rmn${kids.join("")}`) return `${at}, last: on a cell: ${JSON.stringify(l.cards.map((c) => [c.id, c.grid]))}`;
		if (over(l)) return `${at}, last, on a cell: ${over(l)}`;
		if (!whole(l.grids[0])) return `${at}, last: the child's grid is not in view`;
		// 31 Dec: a sister of the mother, without children: her level stays in a line. With children: hers are the grid.
		l = await card("a");
		if (l.grids.length || ids(l, (c) => c.now) !== "a") return `${at}, last: a sister tapped turns her level into a grid`;
		l = await card("e");
		if (l.grids.length !== 1 || ids(l, (c) => c.grid) !== "z") return `${at}, last: a sister with children does not show them as the grid`;
		// The grid's title (1 Jan): back to its mother's level, that is the grid again; her children show when a card of it is tapped.
		await press(".opc-columns-grids .opc-toc-title");
		l = await look();
		if (l.grids.length !== 1 || ids(l, (c) => c.grid) !== kids.join("") || ids(l, (c) => c.now) !== "e" || ids(l, (c) => !c.grid) !== "Rmn") return `${at}, last: the title does not go back to the mother's level as the grid ${JSON.stringify(l.cards.map((c) => [c.id, c.grid, c.now]))}`;
		if (!whole(l.grids[0])) return `${at}, last: gone back, the grid is not in view`;
		l = await card("e");
		if (l.grids.length !== 1 || ids(l, (c) => c.grid) !== "z" || ids(l, (c) => !c.grid) !== `Rmn${kids.join("")}`) return `${at}, last: gone back, a tap on the card does not show her children again ${JSON.stringify(l.cards.map((c) => [c.id, c.grid]))}`;
		if (l.zoom !== 0.5) return `${at}, last: the zoom changed to ${l.zoom}`;
		// A zoom by hand stays, on opening too.
		await page.mouse.move(600, 300);
		await page.keyboard.down("Control");
		await page.mouse.wheel(0, 60);
		await page.keyboard.up("Control");
		await h.wait(200);
		const hand = (await look()).zoom;
		l = await card("m");
		if (hand === 0.5 || Math.abs(l.zoom - hand) > 0.0001) return `${at}, last: the zoom set by hand is lost (${hand} to ${l.zoom})`;

		l = await way("next");
		await shot(`${name}-next`);
		if (ids(l, (c) => c.beside) !== "be") return `${at}, next: beside the grid: ${ids(l, (c) => c.beside)}`;
		if (!l.cards.filter((c) => c.beside).every((c) => whole(c) && (vertical ? c.y > l.grids[0].b : c.x > l.grids[0].r))) return `${at}, next: not beside the grid, or out of view`;
		if (over(l)) return `${at}, next: ${over(l)}`;
		l = await tap('.opc-columns-beside .opc-columns-card[data-id="b"]');
		if (ids(l, (c) => c.grid) !== "xy" || ids(l, (c) => c.beside) !== "x" || l.cards.filter((c) => c.id === "b").length !== 1) return `${at}, next: going on: ${JSON.stringify(l.cards.map((c) => [c.id, c.grid, c.beside]))}`;
		await shot(`${name}-next-b`);

		await card("m");
		l = await way("names");
		await shot(`${name}-names`);
		if (l.names.join("") !== "xyz") return `${at}, names: ${l.names}`;
		if (over(l) || !whole(l.grids[0])) return `${at}, names: ${over(l) || "not whole in view"}`;
		if (!l.named.every((n) => n.x >= n.r - 1)) return `${at}, names: not beside their card ${JSON.stringify(l.named)}`;
		l = await tap('.opc-columns-name[data-kid="x"]');
		if (ids(l, (c) => c.now) !== "x" || ids(l, (c) => c.grid) !== "pq") return `${at}, names: a tap on a name does not go there`;

		l = await way("line");
		if (l.grids.length || l.names.length || !l.sign) return `${at}: back in a line, grids stay`;
		l = await tap('.opc-columns-tool[data-tool="ways"]');
		if (l.list) return `${at}: the list does not close`;
	}
	return "";
}
