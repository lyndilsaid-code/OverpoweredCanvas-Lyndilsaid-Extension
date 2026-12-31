export const id = "view-columns-edit";
export const bug = "Column view, the grid of the children is the Grid mode's own (31 Dec 12:43), both ways: a card dragged moves in it, a group too, by its handle; two cards in one cell; the cards are the cells, with their color, or have a box each; a finger beside the cards moves the view, two fingers zoom it; lasso, moving between branches and editing work on its cards, and the pen writes on them right where it passes";

const kids = ["a", "b", "c", "d", "e", "f"];
const all = ["m", "n", ...kids, "x"];
const nodes = [{ id: "R", type: "text", text: "Root", x: 0, y: 0, width: 260, height: 80 }, ...all.map((id, i) => ({ id, type: "text", text: `Card ${id}`, x: 300, y: i * 100, width: 260, height: 80, ...(id === "c" ? { color: "4", "x-opc": { background: "#a0e0b0" } } : {}) }))];
const pairs = [["R", "m"], ["R", "n"], ...kids.map((k) => ["m", k]), ["b", "x"]];
const edges = pairs.map(([fromNode, toNode]) => ({ id: `e${toNode}`, fromNode, toNode, fromSide: "right", toSide: "left" }));

export async function run(page, h) {
	const shot = async (n) => process.env.SHOTS && page.screenshot({ path: `${process.env.SHOTS}/${n}.png` });
	const box = (sel) => page.evaluate((s) => { const e = document.querySelector(s); if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height, r: r.right, b: r.bottom }; }, sel);
	const cell = (id) => box(`.opc-columns-grids .opc-toc-cell[data-id="${id}"]`);
	const zoom = () => page.evaluate(() => new DOMMatrix(getComputedStyle(document.querySelector(".opc-columns-zoom")).transform).a);
	const rows = () => page.evaluate(() => { const t = (x) => (typeof x === "string" ? x : `${x.group ? (x.group.plain ? "=" : "*") : ""}(${x.items.map(t).join(x.dir === "col" ? "/" : ",")})`); return (window.rootData.tocLayouts?.m?.rows ?? []).map((r) => r.map((b) => `${b.color || b.group || b.name ? "*" : ""}${t(b.tree)}`).join(" | ")).join(" ; "); });
	const drag = async (from, to) => {
		await page.mouse.move(from.x, from.y);
		await page.mouse.down();
		for (let i = 1; i <= 8; i++) await page.mouse.move(from.x + ((to.x - from.x) * i) / 8, from.y + ((to.y - from.y) * i) / 8);
		await h.wait(60);
		const hint = await page.evaluate(() => document.querySelector(".opc-columns-grids .opc-toc-guide-label")?.textContent);
		await page.mouse.up();
		await h.wait(350);
		return hint;
	};
	await page.addStyleTag({ content: ":root{--size-2-1:2px;--size-2-2:4px;--size-2-3:6px;--size-4-2:8px;--size-4-3:12px;--size-4-4:16px;--radius-m:8px;--radius-l:12px;--background-modifier-border-hover:#999}" });
	for (const vertical of [false, true]) {
		const at = vertical ? "rows" : "columns";
		await h.board([]);
		await page.evaluate(([n, e, vertical]) => {
			document.querySelectorAll(".opc-columns, .opc-paper").forEach((x) => x.remove());
			window.kept = undefined;
			window.rootData = {};
			window.canvasRef.importData({ nodes: n, edges: e });
			window.enableModes();
			Object.assign(window.moduleSettings.presentation.settings, { columnVertical: vertical, columnWays: "last", columnCells: true });
		}, [nodes, edges, vertical]);
		await page.evaluate(() => window.openModes([{ id: "columns", state: { card: "m", zoom: 0.8 } }]));
		await h.wait(600);
		await shot(`ce-${at}`);
		// The card is the cell: its own background to the lines.
		const fill = await page.evaluate(() => getComputedStyle(document.querySelector('.opc-columns-grids .opc-toc-cell[data-id="c"]')).backgroundColor);
		if (fill !== "rgb(160, 224, 176)") return `${at}: the cell does not wear its card's color: ${fill}`;
		// a between b and c: the column b, a, c.
		const a = await cell("a");
		const c = await cell("c");
		await drag({ x: a.x + 30, y: a.y + a.h / 2 }, { x: c.x + 40, y: c.y + 4 });
		const first = await rows();
		if (!/b\/a\/c/.test(first)) return `${at}: a card dragged under another stays: ${first}`;
		if (Math.abs((await zoom()) - 0.8) > 0.001) return `${at}: a drag changes the zoom`;
		const [b2, a2] = [await cell("b"), await cell("a")];
		if (!(a2.y > b2.y)) return `${at}: the grid does not show the move`;
		// d into a group with e (the right half of a card's middle).
		const d = await cell("d");
		const e = await cell("e");
		await drag({ x: d.x + 30, y: d.y + d.h / 2 }, { x: e.x + e.w * 0.62, y: e.y + e.h / 2 });
		const grouped = await page.evaluate(() => [...document.querySelectorAll(".opc-columns-grids :is(.opc-toc-block.is-group, .opc-toc-split.is-subgroup)")].map((g) => [...g.querySelectorAll(".opc-toc-cell")].map((x) => x.dataset.id).sort().join("")));
		if (!grouped.includes("de")) return `${at}: no group made: ${JSON.stringify(grouped)} ${await rows()}`;
		await shot(`ce-${at}-group`);
		// A finger beside the cards (on the grid's title bar it is the title's; here on the ground) moves everything; two fingers zoom.
		const cdp = await page.context().newCDPSession(page);
		const touch = (type, pts) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: pts.map(([x, y], id) => ({ x, y, id })) });
		const f1 = await cell("f");
		const z0 = await zoom();
		const p = [f1.x + f1.w / 2, f1.y + f1.h / 2];
		await touch("touchStart", [p]);
		await touch("touchStart", [p, [p[0] - 120, p[1]]]);
		for (let i = 1; i <= 5; i++) await touch("touchMove", [[p[0] + i * 12, p[1]], [p[0] - 120 - i * 12, p[1]]]);
		await touch("touchEnd", []);
		await h.wait(200);
		const z1 = await zoom();
		if (!(z1 > z0 * 1.5)) return `${at}: two fingers on the grid do not zoom (${z0} to ${z1})`;
		if (await page.evaluate(() => !!document.querySelector(".opc-toc-ghost"))) return `${at}: a pinch leaves a card dragged`;
		const k = (await cell("f")).w / f1.w;
		if (Math.abs(k - z1 / z0) > 0.02) return `${at}: the grid does not follow the zoom (${k})`;
		await page.evaluate((f) => { const r = document.querySelector(".opc-columns").getBoundingClientRect(); document.querySelector(".opc-columns").dispatchEvent(new WheelEvent("wheel", { deltaY: Math.log(f) * 300, ctrlKey: true, clientX: r.left + 600, clientY: r.top + 400, bubbles: true, cancelable: true })); }, z1 / 0.8);
		await h.wait(200);
		// A double tap edits in the cell.
		const f = await cell("f");
		await page.mouse.dblclick(f.x + 30, f.y + f.h / 2);
		await h.wait(200);
		if (!(await box('.opc-columns-grids .opc-toc-cell[data-id="f"] textarea'))) return `${at}: a double tap does not edit the card`;
		await page.keyboard.type("!");
		await page.keyboard.press("Escape");
		await h.wait(200);
		// Moving between branches: a card of the grid onto a card in a line.
		await page.click('.opc-columns-tool[data-tool="move"]');
		const n = await box('.opc-columns-column .opc-columns-card[data-id="n"]');
		const f2 = await cell("f");
		await shot(`ce-${at}-move`);
		await drag({ x: f2.x + 30, y: f2.y + f2.h / 2 }, vertical ? { x: n.x + n.w / 2, y: n.b - 6 } : { x: n.r - 6, y: n.y + n.h / 2 });
		await h.wait(300);
		const mother = await page.evaluate(() => window.canvasRef.getData().edges.find((x) => x.toNode === "f")?.fromNode);
		if (mother !== "n") return `${at}: with moving on, a card of the grid does not go under another (${mother})`;
		await page.click('.opc-columns-tool[data-tool="move"]');
		// The lasso picks them.
		await page.evaluate(() => document.querySelector('.opc-columns-column .opc-columns-card[data-id="m"]').click());
		await h.wait(500);
		await page.click('.opc-columns-tool[data-tool="pick"]');
		const b = await cell("b");
		await page.mouse.click(b.x + 30, b.y + b.h / 2);
		await h.wait(150);
		if (!(await box('.opc-columns-grids .opc-columns-card.is-picked[data-id="b"]'))) return `${at}: the lasso does not pick a card of the grid`;
		await page.click('.opc-columns-tool[data-tool="pick"]');
		// Each card with its own box, from the list of ways.
		await page.click('.opc-columns-tool[data-tool="ways"]');
		await page.click('.opc-columns-way[data-option="cells"]');
		await h.wait(400);
		await shot(`ce-${at}-boxed`);
		const boxed = await page.evaluate(() => { const c = document.querySelector('.opc-columns-grids .opc-toc-cell[data-id="c"]'); const k = c.querySelector(".opc-columns-card"); return [getComputedStyle(c).backgroundColor, getComputedStyle(k).backgroundColor, parseFloat(getComputedStyle(k).borderTopWidth) > 0]; });
		if (boxed[0] === "rgb(160, 224, 176)" || boxed[1] !== "rgb(160, 224, 176)" || !boxed[2]) return `${at}: no box of its own: ${JSON.stringify(boxed)}`;
		// The pen writes on a card of the grid, right where it passes.
		await page.evaluate(() => document.body.classList.add("opc-mod-drawing"));
		await page.click('.opc-columns-tool[data-tool="ways"]');
		await page.click('.opc-columns-tool[data-tool="ink"]');
		await h.wait(500);
		await shot(`ce-${at}-pen`);
		const ink = await page.evaluate(async () => {
			const card = document.querySelector('.opc-columns-grids .opc-columns-card[data-id="b"]');
			const over = document.querySelector(".opc-ink-overlay");
			if (!card || !over) return `card ${!!card}, pen ${!!over}`;
			const r = card.getBoundingClientRect();
			const [x, y] = [r.left + r.width * 0.3, r.top + r.height * 0.5];
			const fire = (type, x, y) => over.dispatchEvent(new PointerEvent(type, { pointerId: 7, pointerType: "pen", isPrimary: true, button: 0, buttons: type === "pointerup" ? 0 : 1, pressure: 0.5, clientX: x, clientY: y, bubbles: true, cancelable: true }));
			fire("pointerdown", x, y);
			for (let i = 1; i <= 8; i++) fire("pointermove", x + i * 5, y + (i % 2) * 4);
			fire("pointerup", x + 40, y);
			await new Promise((f) => setTimeout(f, 500));
			const n = [...window.nodes.values()].find((n) => n.getData()["x-opc"]?.kind === "ink");
			if (!n) return "nothing drawn";
			const b = window.nodes.get("b");
			const k = b.width / r.width;
			// Its middle (a drawing card has some room round the stroke).
			const [dx, dy] = [n.x + n.width / 2 - (b.x + (x + 20 - r.left) * k), n.y + n.height / 2 - (b.y + (y + 2 - r.top) * k)];
			if (Math.abs(dx) > 4 * k || Math.abs(dy) > 4 * k || n.width < 40 * k) return `the stroke is ${dx}, ${dy} off, ${n.width} wide for ${40 * k}`;
			const now = document.querySelector('.opc-columns-grids .opc-columns-card[data-id="b"] .opc-columns-ink');
			return now ? "" : "the stroke does not show on its card";
		});
		if (ink) return `${at}: the pen on a card of the grid: ${ink}`;
		await page.click('.opc-columns-tool[data-tool="ink"]');
	}
	return "";
}
