export const id = "view-panel-room";
export const bug = "Little room (1 Jan 13:56): in a panel a view's bar covered the map in five rows, now it starts folded there and opens as one line that scrolls, no wider than the panel, its fold button in sight; the same bar in a tab stays as it was; a card's menu with a long item was as wide as the screen and could not be left, now there is room beside it to tap.";

const spec = [{ id: "R", type: "text", text: "Root", x: 0, y: 0, width: 260, height: 80 }, ...["a", "b", "c", "a1", "a2"].map((id, i) => ({ id, type: "text", text: `Card ${id}`, x: 300, y: i * 100, width: 260, height: 80 }))];
const edges = [["R", "a"], ["R", "b"], ["R", "c"], ["a", "a1"], ["a", "a2"]].map(([fromNode, toNode]) => ({ id: `e${toNode}`, fromNode, toNode, fromSide: "right", toSide: "left" }));

export async function run(page, h) {
	await page.addStyleTag({ content: ":root{--size-2-1:2px;--size-2-2:4px;--size-2-3:6px;--size-4-1:4px;--size-4-2:8px;--size-4-3:12px;--size-4-4:16px;--radius-m:8px;--radius-l:12px}" });
	const views = [
		["table", ".opc-imap-bar", () => window.openMap({}, true)],
		["map", ".opc-imap-bar", () => window.openMap({ splitFrom: 0 })],
		["sheets", ".opc-smd-bar:not(.opc-smd-colorbar)", () => window.openMd("# One\n\nText")],
		["grid", ".opc-toc-controls", () => window.openGrid("classic", window.gridSpec, window.gridEdges, null)],
		["zoom-grid", ".opc-toc-controls", () => window.openGrid("zoom", window.gridSpec, window.gridEdges, null)],
		["grid-pages", ".opc-gp-bar", () => window.openGridPages(window.gridSpec, window.gridEdges)],
		["columns", ".opc-columns-tools", () => { window.enableModes(); window.openModes([{ id: "columns", state: { card: "a", zoom: 1 } }]); }],
	];
	await page.evaluate(([s, e]) => Object.assign(window, { gridSpec: s, gridEdges: e }), [spec, edges]);
	const look = (sel) => page.evaluate((sel) => {
		const bar = [...document.querySelectorAll(sel)].at(-1);
		if (!bar) return null;
		const r = bar.getBoundingClientRect();
		const w = document.getElementById("wrap").getBoundingClientRect();
		const f = bar.querySelector(".opc-bar-fold").getBoundingClientRect();
		const top = document.elementFromPoint(f.left + f.width / 2, f.top + f.height / 2);
		return { folded: bar.classList.contains("is-bar-folded"), w: Math.round(r.width), h: Math.round(r.height), out: Math.round(Math.max(w.left - r.left, r.right - w.right)), hit: !!top?.closest(".opc-bar-fold"), top: top?.className, scrolls: bar.scrollWidth > bar.clientWidth + 2 };
	}, sel);
	const press = (sel) => page.evaluate((sel) => [...document.querySelectorAll(`${sel} .opc-bar-fold`)].at(-1).click(), sel);
	for (const [name, sel, open] of views) {
		const start = async (panel) => {
			await h.board([]);
			await page.evaluate(([s, e, panel]) => {
				document.querySelectorAll(".opc-columns, .opc-gp, .opc-toc").forEach((x) => x.remove());
				window.kept = undefined;
				window.rootData = {};
				window.withBars({});
				window.canvasRef.importData({ nodes: s, edges: e });
				const w = document.getElementById("wrap");
				w.classList.toggle("opc-reader-window-leaf", panel);
				Object.assign(w.style, panel ? { width: "380px", height: "420px" } : { width: "", height: "" });
			}, [spec, edges, panel]);
			await page.evaluate(open);
			await h.wait(350);
		};
		await page.evaluate(() => localStorage.clear());
		await start(true);
		const a = await look(sel);
		if (!a?.folded || !a.hit) return `${name} in a panel: its bar does not start folded ${JSON.stringify(a)}`;
		await press(sel);
		await h.wait(80);
		const b = await look(sel);
		if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/room-${name}.png` });
		if (b.folded || b.h > 64 || b.out > 0 || !b.hit) return `${name} in a panel, open: ${JSON.stringify(b)}`;
		await start(true);
		if ((await look(sel)).folded) return `${name} in a panel: opened by hand, it is folded again`;
		await start(false);
		const c = await look(sel);
		if (c.folded) return `${name} in a tab: its bar is folded`;
	}
	await page.evaluate(() => { const w = document.getElementById("wrap"); w.classList.remove("opc-reader-window-leaf"); w.style.width = w.style.height = ""; });
	const menu = await page.evaluate(async () => {
		const dom = document.body.createDiv({ cls: "menu" });
		dom.style.cssText = "position:fixed;left:0;top:0;display:flex;flex-direction:column;max-height:100%";
		const title = dom.createDiv({ cls: "menu-scroll" }).createDiv({ cls: "menu-item" }).createDiv({ cls: "menu-item-title", text: "A very long choice that says all it does, and then some more about it, ".repeat(4) });
		title.style.whiteSpace = "nowrap";
		window.fitMenu({ dom, items: [], select() {} });
		title.style.whiteSpace = "";
		await new Promise((r) => setTimeout(r, 30));
		const r = dom.getBoundingClientRect();
		const t = title.getBoundingClientRect();
		dom.remove();
		return { w: r.width, t: t.right - r.right, lines: t.height };
	});
	if (menu.w > 390 || menu.t > 1) return `a menu with a long item: ${JSON.stringify(menu)}`;
	return null;
}
