export const id = "view-carry-signs";
export const bug = "Cards dragged in from a panel (1 Jan 18:09): every grid, the table, the columns in a line and the map at grid sizes show where the card would stand, in words and at each side (sibling above, below, beside; child; group), and it then stands there; the same signs as for a card of the view itself; a locked grid says so.";

const kids = ["a", "b", "c", "d", "e", "f"];
const card = (id, text, x, y) => ({ id, type: "text", text, x, y, width: 160, height: 60 });
const nodes = [card("R", "Root", -600, 0), card("m", "Mother", -400, 0), ...kids.map((id, i) => card(id, `Card ${id}`, -180, i * 100 - 250))];
const edges = [["R", "m"], ...kids.map((k) => ["m", k])].map(([fromNode, toNode]) => ({ id: `e${toNode}`, fromNode, toNode, fromSide: "right", toSide: "left" }));
const arr = { m: { rows: [[{ id: "b-a", tree: "a" }, { id: "b-d", tree: "d" }], [{ id: "g1", tree: { dir: "col", items: ["b", "c"] } }, { id: "b-e", tree: "e" }], [{ id: "b-f", tree: "f" }]] } };
const before = "a d / (b c) e / f";

export async function run(page, h) {
	const errs = [];
	page.on("console", (m) => /change failed|carried to/.test(m.text()) && errs.push(m.text().slice(0, 300)));
	page.on("pageerror", (e) => errs.push(e.message));
	const open = async (view, ways) => {
		await h.board([]);
		await page.evaluate(([n, e, arr, view, ways]) => {
			document.querySelectorAll(".opc-columns, .opc-paper, .opc-gp, .opc-imap, .opc-toc").forEach((x) => x.remove());
			window.kept = undefined;
			window.canvasRef.importData({ nodes: n, edges: e });
			window.rootData = { tocLayouts: arr };
			if (view === "columns") {
				window.enableModes();
				Object.assign(window.moduleSettings.presentation.settings, { columnVertical: false, columnWays: ways });
				window.openModes([{ id: "columns", state: { card: "m", zoom: 0.5 } }]);
			} else if (view === "pages") window.openGridPages(n, e, { tocLayouts: arr }, "m");
			else if (view === "table") window.openMap({}, true);
			else if (view === "map") window.openMap({ gridSizes: true });
			else window.openGrid(view === "zoom" ? "zoom" : "classic", n, e, arr), window.grid.goDeep("m");
		}, [nodes, edges, structuredClone(arr), view, ways]);
		await h.wait(450);
		await page.evaluate((s) => { window.openCarry(s, [["T", "U"]]); window.carryModeHost.get = () => "move"; window.second.wrapperEl.style.left = "1190px"; }, [card("T", "Target", 60, 60), card("U", "Under", 60, 240)]);
		await h.wait(60);
	};
	const at = (c, fy) => page.evaluate(([c, fy]) => { const r = document.querySelector(`.opc-toc-cell[data-id="${c}"], .opc-columns-card[data-id="${c}"], .opc-imap-card[data-id="${c}"]`)?.getBoundingClientRect(); return r ? { x: r.left + r.width / 2, y: r.top + r.height * fy } : null; }, [c, fy]);
	const send = (t, p, id = 9, kind = "pen") => page.evaluate(([t, p, id, kind]) => void ((t === "pointerdown" ? (window.held = document.elementFromPoint(p.x, p.y)) : id === 7 ? window.held : document.body) ?? document.body).dispatchEvent(new PointerEvent(t, { bubbles: true, cancelable: true, pointerId: id, isPrimary: true, pointerType: kind, button: t === "pointermove" ? -1 : 0, buttons: t === "pointerup" ? 0 : 1, clientX: p.x, clientY: p.y })), [t, p, id, kind]);
	const now = () => page.evaluate(() => {
		const N = window.canvasRef.nodes;
		const tree = (x) => (typeof x === "string" ? (N.get(x)?.text === "Target" ? "T" : N.has(x) ? x : "?") : `(${x.items.map((i) => tree(i.tree ?? i)).join(" ")})`);
		const t = [...N.values()].find((n) => n.text === "Target");
		const up = t && [...window.canvasRef.edges.values()].find((e) => e.to.node === t)?.from.node.id;
		return { grid: window.rootData.tocLayouts.m.rows.map((r) => r.map((b) => tree(b.tree)).join(" ")).join(" / "), up, here: !!t, under: [...N.values()].some((n) => n.text === "Under"), there: window.second.nodes.size };
	});
	const pt = (c, fx, fy) => page.evaluate(([c, fx, fy]) => { const el = [...document.querySelectorAll(`.opc-toc-cell[data-id="${c}"], .opc-columns-card[data-id="${c}"], .opc-imap-card[data-id="${c}"]`)][0]; const r = el?.getBoundingClientRect(); return r ? { x: r.left + r.width * fx, y: r.top + r.height * fy } : null; }, [c, fx, fy]);
	// What is in sight on screen: our signs by place, or the grid's own guide and its two round signs.
	const sign = () => page.evaluate(() => {
		const seen = (e) => { const r = e?.getBoundingClientRect(); return !!r && r.width > 0 && r.height > 0 && r.left >= 0 && r.right <= innerWidth && r.bottom <= innerHeight; };
		const p = document.querySelector(".opc-place");
		if (p) return seen(p.querySelector(".opc-place-label")) ? p.dataset.place : "no words";
		const g = [...document.querySelectorAll(".opc-toc-guide")].find(seen);
		const i = [...document.querySelectorAll(".opc-toc-drop-icons")].find(seen);
		return g ? `${g.dataset.what}${i ? `+${i.dataset.on}` : ""}` : "";
	});
	// [card, across, down, sign, the grid after, its mother]
	const top = ["b", 0.5, 0.06, "top", "a d / (T b c) e / f", "m"];
	const bottom = ["b", 0.5, 0.94, "bottom", "a d / (b T c) e / f", "m"];
	const left = ["b", 0.04, 0.5, "left", "a d / ((T b) c) e / f", "m"];
	const right = ["b", 0.96, 0.5, "right", "a d / ((b T) c) e / f", "m"];
	const child = ["b", 0.4, 0.5, "in", before, "b"];
	const sub = ["b", 0.65, 0.5, "group", "a d / ((b T) c) e / f", "m"];
	const group = ["a", 0.65, 0.5, "group", "(a T) d / (b c) e / f", "m"];
	const own = [["b", 0.5, 0.06, "join", top[4], "m"], ["b", 0.5, 0.94, "join", bottom[4], "m"], ["b", 0.96, 0.5, "join", right[4], "m"], ["b", 0.3, 0.5, "inside+into", before, "b"], ["b", 0.65, 0.5, "sub+group", sub[4], "m"], ["a", 0.65, 0.5, "group+group", group[4], "m"], ["a", 0.5, 0.94, "stack", "(a T) d / (b c) e / f", "m"]];
	const cases = [["grid", "", own], ["pages", "", own], ["columns", "last", own], ["zoom", "", [top, bottom, left, right, child, sub, group]], ["table", "", [top, bottom, child, sub, group]], ["map", "", [top, bottom, child, sub, group]], ["columns", "line", [top, bottom, child, sub, group]], ["columns", "attached", [top, bottom, left, right, child, sub, group]]];
	const shot = async (n) => process.env.SHOTS && page.screenshot({ path: `${process.env.SHOTS}/${n}.png` });
	const out = [];
	for (const [view, ways, drops] of cases)
		for (const [c, fx, fy, want, grid, up] of drops) {
			const name = `${view} ${ways} on ${c} at ${fx}, ${fy}`;
			await open(view, ways);
			await page.evaluate(() => window.cardCarryHost.begin({ canvas: window.second, ids: ["T"] }, { el: window.second.wrapperEl, pointerId: 9 }));
			const p = await pt(c, fx, fy);
			if (!p) { out.push(`${name}: no such card`); continue; }
			await send("pointermove", { x: p.x - 1, y: p.y });
			await send("pointermove", p);
			const s = await sign();
			if (s !== want) out.push(`${name}: the sign is "${s}", not "${want}"`);
			await shot(`${view}${ways}-${c}-${want}`);
			await send("pointerup", p);
			await h.wait(60);
			const d = await now();
			if (d.grid !== grid || d.up !== up) out.push(`${name}: ${JSON.stringify(d)}`);
			if (await sign()) out.push(`${name}: the sign stays`);
			await page.evaluate(() => window.closeCarry());
		}
	// A locked grid says so, and nothing lands.
	await open("columns", "last");
	await page.evaluate(() => { window.rootData = { ...window.rootData, tocLocked: true }; window.cardCarryHost.begin({ canvas: window.second, ids: ["T"] }, { el: window.second.wrapperEl, pointerId: 9 }); });
	const p = await pt("b", 0.5, 0.94);
	await send("pointermove", p);
	if (!(await page.evaluate(() => document.querySelector(".opc-place-label.is-no")?.textContent))) out.push("a locked grid: no word of it");
	await send("pointerup", p);
	await h.wait(60);
	if ((await now()).here) out.push("a locked grid takes the card");
	// The way out is at hand; and no pad of the view hides the place (the recording of 1 Jan).
	await page.evaluate(() => { document.querySelector(".opc-unlock")?.click(); const pad = document.createElement("div"); pad.className = "opc-walk-pad"; pad.style.cssText = "position:fixed;inset:0;z-index:9999"; pad.appendChild(document.createElement("button")).style.cssText = "width:100%;height:100%"; document.querySelector(".opc-columns").parentElement.appendChild(pad); });
	if (await page.evaluate(() => window.rootData.tocLocked)) out.push("the notice does not unlock the grid");
	await h.wait(200);
	await open("columns", "last");
	await page.evaluate(() => window.cardCarryHost.begin({ canvas: window.second, ids: ["T"] }, { el: window.second.wrapperEl, pointerId: 9 }));
	const q = await pt("b", 0.5, 0.94);
	await send("pointermove", { x: q.x - 1, y: q.y });
	await send("pointermove", q);
	if (!(await sign()).startsWith("join")) out.push(`under the pad: the sign is "${await sign()}"`);
	await send("pointerup", q);
	return [...out, ...errs].join("\n");
}
