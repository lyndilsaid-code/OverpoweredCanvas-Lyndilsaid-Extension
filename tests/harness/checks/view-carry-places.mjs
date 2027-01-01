export const id = "view-carry-places";
export const bug = "Cards dragged into another map (1 Jan 13:56), in every view: no question, they are cut and pasted; they stand exactly where they were let go (in the group, the sub-group, the cell, or as children), not at the end of the grid; one undo in either map puts them back in both, one redo does it again; held with its menu open, a card still comes along.";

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
	// Where it is let go: [cell, how far down it], and what comes out in each view.
	const group = ["b", 0.9, "a d / (b T c) e / f", "m"];
	const cell = ["a", 0.92, "(a T) d / (b c) e / f", "m"];
	const child = (c) => [c, 0.5, before, c];
	const both = ["a", 0.5, "(a T) d / (b c) e / f", "m"];
	const cases = [["grid", "", [group, cell, both]], ["zoom", "", [group, cell, child("b")]], ["pages", "", [group, cell, both]], ["table", "", [["b", 0.97, group[2], "m"], ["a", 0.97, cell[2], "m"], child("b")]], ["columns", "last", [group, cell, both]], ["columns", "line", [group, cell, child("b")]]];
	// A finger holds a card until its menu opens, then goes on: the menu closes and the card goes to the other map.
	// The paper first: the other views take its element off the page.
	for (const [view, ways] of [["paper", ""], ["grid", ""], ["columns", "last"], ["columns", "line"]]) {
		const name = `held in ${view} ${ways}`;
		if (view === "paper") {
			await h.board([]);
			await page.evaluate(([n, e]) => { document.querySelectorAll(".opc-columns, .opc-gp, .opc-imap, .opc-toc").forEach((x) => x.remove()); window.canvasRef.importData({ nodes: n, edges: e }); window.paper.boardChanged(); }, [nodes.map((n) => ({ ...n, x: n.x + 250, y: n.y + 150 })), edges]);
			await h.wait(200);
			await page.evaluate((s) => { window.openCarry(s, [["T", "U"]]); window.carryModeHost.get = () => "move"; }, [card("T", "Target", 60, 60), card("U", "Under", 60, 240)]);
		} else {
			await open(view, ways);
			await page.evaluate(() => (window.second.wrapperEl.style.left = "840px"));
		}
		const p = view === "paper" ? await page.evaluate(() => { const r = window.paper.el.getBoundingClientRect(); const b = window.paper.screenBox(window.paper.cards.find((c) => c.id === "a")); return { x: r.left + b.x + b.w / 2, y: r.top + b.y + b.h / 2 }; }) : await at("a", 0.5);
		await send("pointerdown", p, 7, "touch");
		await h.wait(650);
		const to = await page.evaluate(() => { const r = window.second.nodes.get("U").nodeEl.getBoundingClientRect(); return { x: r.left + 80, y: r.top + 30 }; });
		for (let i = 1; i <= 6; i++) await send("pointermove", { x: p.x + ((to.x - p.x) * i) / 6, y: p.y + ((to.y - p.y) * i) / 6 }, 7, "touch");
		const z = await page.evaluate(() => { const r = document.querySelector(".opc-note-blocks-zone.is-child")?.getBoundingClientRect(); return r ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : null; });
		if (!z) return `${name}: it does not come along ${errs}`;
		await send("pointermove", z, 7, "touch");
		await send("pointerup", z, 7, "touch");
		await h.wait(80);
		const s = await page.evaluate(() => ({ left: window.canvasRef.nodes.has("a"), there: [...window.second.edges.values()].some((e) => e.from.node?.id === "U" && e.to.node?.text === "Card a") }));
		if (s.left || !s.there) return `${name}: ${JSON.stringify([s, errs])}`;
		await page.evaluate(() => window.closeCarry());
	}
	for (const [view, ways, drops] of cases)
		for (const [c, fy, grid, up] of drops) {
			const name = `${view} ${ways} on ${c} at ${fy}`;
			await open(view, ways);
			const p = await at(c, fy);
			if (!p) return `${name}: no such cell`;
			await page.evaluate(() => { window.menuLog = []; window.cardCarryHost.begin({ canvas: window.second, ids: ["T"] }, { el: window.second.wrapperEl, pointerId: 9 }); });
			await send("pointermove", { x: p.x - 3, y: p.y });
			await send("pointermove", p);
			await send("pointerup", p);
			await h.wait(60);
			if ((await page.evaluate(() => window.menuLog ?? [])).length) return `${name}: it asks`;
			let s = await now();
			if (s.grid !== grid || s.up !== up || !s.under || s.there) return `${name}: ${JSON.stringify([s, errs])}`;
			await page.evaluate(() => window.canvasRef.undo());
			s = await now();
			if (s.here || s.under || s.there !== 2) return `${name}: undone here, not back in both: ${JSON.stringify(s)}`;
			await page.evaluate(() => window.second.redo());
			s = await now();
			if (!s.here || !s.under || s.there) return `${name}: done again there, not in both: ${JSON.stringify(s)}`;
			await page.evaluate(() => window.second.undo());
			s = await now();
			if (s.here || s.there !== 2) return `${name}: undone there, not back in both: ${JSON.stringify(s)}`;
			if (view === "grid" && c === "b") {
				// The other map changed since: its later card stays, only the cards moved go back.
				await page.evaluate(() => { window.second.redo(); window.second.importData({ nodes: [{ id: "later", type: "text", text: "Later", x: 60, y: 400, width: 160, height: 60 }], edges: [] }); window.second.requestPushHistory.run(); window.canvasRef.undo(); });
				const there = await page.evaluate(() => [...window.second.nodes.values()].map((n) => n.text).sort().join());
				if ((await now()).here || there !== "Later,Target,Under") return `${name}: undone after the other map changed: ${there}`;
			}
			await page.evaluate(() => window.closeCarry());
		}
	return errs.join();
}
