export const id = "view-card-carry";
export const bug = "Cards dragged from one map to another (31 Dec 19:46): from every view (paper, map, table, grid, grid sheets, columns, rooms, the board itself) over another map its places light up and the view's own go, let go = a menu: copy, move or link, with the whole branch, its looks and handwriting; the source keeps everything until Move; and every view takes cards from another map. Inside one map, and over nothing, a drag is what it was.";

const card = (id, text, x, y, more = {}) => ({ id, type: "text", text, x, y, width: 160, height: 60, ...more });
const all = ["R", "m", "n", "a", "b"];
const nodes = all.map((id, i) => card(id, `Card ${id}`, id === "R" ? -420 : id === "m" || id === "n" ? -180 : 40, -260 + i * 100));
const edges = [["R", "m"], ["R", "n"], ["m", "a"], ["m", "b"]].map(([fromNode, toNode]) => ({ id: `e${toNode}`, fromNode, toNode, fromSide: "right", toSide: "left" }));

export async function run(page, h) {
	const errs = [];
	page.on("console", (m) => /change failed|carried to/.test(m.text()) && errs.push(m.text().slice(0, 300)));
	page.on("pageerror", (e) => errs.push(e.message));
	const send = (type, p, kind = "pen") => page.evaluate(([type, p, kind]) => void ((type === "pointerdown" ? document.elementFromPoint(p.x, p.y) : (window.held ?? document.body)) ?? document.body).dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 7, isPrimary: true, pointerType: kind, clientX: p.x, clientY: p.y, button: type === "pointermove" ? -1 : 0, buttons: type === "pointerup" ? 0 : 1, pressure: 0.5 })) || (type === "pointerdown" && (window.held = document.elementFromPoint(p.x, p.y))), [type, p, kind]);
	const go = async (a, b, { hold = 0, kind = "pen", steps = 8, shot = "" } = {}) => {
		await send("pointerdown", a, kind);
		if (hold) await h.wait(hold);
		for (let i = 1; i <= steps; i++) await send("pointermove", { x: a.x + ((b.x - a.x) * i) / steps, y: a.y + ((b.y - a.y) * i) / steps }, kind);
		await h.wait(30);
		const seen = await page.evaluate(() => ({ ghost: document.querySelector(".opc-card-carry-ghost")?.textContent ?? null, zones: document.querySelectorAll(".opc-note-blocks-zone").length }));
		if (shot && process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/cc-${shot}.png` });
		return seen;
	};
	const up = async (p, kind) => { await page.evaluate(() => (window.menuLog = [])); await send("pointerup", p, kind); await h.wait(90); return page.evaluate(() => window.menuLog ?? []); };
	const state = () => page.evaluate(() => JSON.stringify([[...window.canvasRef.nodes.values()].map((n) => [n.id, n.text, n.x, n.y]), [...window.canvasRef.edges.values()].map((e) => `${e.from.node.id}>${e.to.node.id}`)]));
	const other = () => page.evaluate(() => ({ cards: [...window.second.nodes.values()].map((n) => ({ id: n.id, text: n.text, color: n.color, w: n.width, o: window.extra.get(n.id) ?? {} })), links: [...window.second.edges.values()].map((e) => [e.from.node?.text ?? `?${JSON.stringify(e.getData())}`, e.to.node?.text ?? "?"].join(">")) }));
	const click = (t) => page.evaluate((t) => window.lastMenu.click(t), t);
	const T = [card("T", "Target", 60, 60), card("U", "Under", 60, 240)];
	const carry = () => page.evaluate(([s, l]) => { window.openCarry(s, l); window.carryModeHost.get = () => "ask"; }, [T, [["T", "U"]]]);
	const target = { x: 840 + 60 + 80, y: 60 + 30 };
	// The middle of a sign on the other map.
	const sign = (kind) => page.evaluate((k) => { const r = document.querySelector(`.opc-note-blocks-zone.is-${k}`)?.getBoundingClientRect(); return r ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : null; }, kind);
	const dom = (sel) => () => page.evaluate((s) => { const r = document.querySelector(s)?.getBoundingClientRect(); return r ? { x: r.left + Math.min(60, r.width / 2), y: r.top + r.height / 2 } : null; }, sel);
	const onImap = () => page.evaluate(() => { const r = window.imap.el.getBoundingClientRect(); const s = window.imap.shown.find((v) => v.id === "m"); return s && { x: r.left + s.x + s.w / 2, y: r.top + s.y + s.h / 2 }; });
	const fresh = async () => { await h.board([]); await page.evaluate(([n, e]) => { document.querySelectorAll(".opc-columns, .opc-paper").forEach((x) => x.remove()); window.kept = undefined; window.rootData = {}; window.canvasRef.importData({ nodes: n, edges: e }); }, [nodes, edges]); };
	const views = [
		["paper", async () => { await h.board([]); await page.evaluate(([n, e]) => { window.canvasRef.importData({ nodes: n, edges: e }); window.paper.boardChanged(); }, [nodes, edges]); await h.wait(200); },
			() => page.evaluate(() => { const r = window.paper.el.getBoundingClientRect(); const b = window.paper.screenBox(window.paper.cards.find((c) => c.id === "m")); window.paper.sel = new Set(["m"]); return { x: r.left + b.x + b.w / 2, y: r.top + b.y + b.h / 2 }; }), {}],
		["map", async () => { await fresh(); await page.evaluate(() => window.openMap({ splitFrom: 0 })); }, onImap, {}],
		["table", async () => { await fresh(); await page.evaluate(() => window.openMap({}, true)); }, onImap, { hold: 600, kind: "touch" }],
		["map at grid sizes", async () => { await fresh(); await page.evaluate(() => window.openMap({ gridSizes: true })); }, onImap, { hold: 600, kind: "touch" }],
		["grid", () => page.evaluate(([n, e]) => window.openGrid("classic", n, e, null), [nodes, edges]), dom('.opc-toc-cell[data-id="R"]'), {}],
		["grid sheets", () => page.evaluate(([n, e]) => window.openGridPages(n, e), [nodes, edges]), dom('.opc-gp .opc-toc-cell[data-id="m"]'), {}],
		["columns", async () => { await fresh(); await page.evaluate(() => { window.enableModes(); Object.assign(window.moduleSettings.presentation.settings, { columnVertical: false, columnWays: "line" }); window.openModes([{ id: "columns", state: { card: "m", zoom: 1 } }]); }); await h.wait(500); await page.click('[data-tool="move"]'); }, dom('.opc-columns-card[data-id="m"]'), {}],
	];
	for (const [name, open, at, how] of views) {
		await open();
		await h.wait(500);
		await carry();
		const n = name === "grid" ? 5 : 3;
		const from = await at();
		if (!from) return `${name}: no card to drag`;
		const was = await state();
		const seen = await go(from, target, { ...how, shot: name.replace(/ /g, "-") });
		if (!seen.ghost?.endsWith(String(n)) || seen.zones !== 2) return `${name}: over the other map nothing shows: ${JSON.stringify([seen, errs])}`;
		const s = await sign("child");
		await send("pointermove", s, how.kind);
		const menu = await up(s, how.kind);
		await h.wait(80);
		if (menu.length !== 3 || !menu.every((m, i) => m.startsWith(["Copy here", "Move here", "Link"][i]))) return `${name}: the choices: ${JSON.stringify(menu)}`;
		if ((await state()) !== was) return `${name}: let go over another map, the cards moved in their own`;
		if (await page.evaluate(() => !!document.querySelector(".opc-card-carry-ghost, .opc-note-blocks-zone, .opc-toc-ghost, .opc-columns-ghost"))) return `${name}: signs of the drag are left`;
		await click(menu[0]);
		await h.wait(40);
		const links = (await other()).links;
		const want = name === "grid" ? ["Target>Card R", "Card R>Card m", "Card m>Card b"] : ["Target>Card m", "Card m>Card a", "Card m>Card b"];
		if (!want.every((w) => links.includes(w)) || (await state()) !== was) return `${name}: the copy: ${JSON.stringify(links)}`;
		// Back into its own map before it is let go: as if it had never left.
		if (how.kind !== "touch") {
			await go(from, target, how);
			await send("pointermove", from);
			if ((await up(from)).length || (await state()) !== was) return `${name}: brought back, it still moved`;
		}
		// The other way: a branch of the other map onto a card here.
		const to = await at();
		await page.evaluate(() => window.cardCarryHost.begin({ canvas: window.second, ids: ["T"] }, { el: window.second.wrapperEl, pointerId: 9 }));
		const ghostly = (type, p) => page.evaluate(([type, p]) => void document.body.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 9, pointerType: "pen", clientX: p.x, clientY: p.y })), [type, p]);
		await ghostly("pointermove", { x: to.x + 2, y: to.y });
		await ghostly("pointermove", to);
		const zone = await page.evaluate(() => { const r = document.querySelector('.opc-paper-zone[data-pick="child"]')?.getBoundingClientRect(); return r ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : null; });
		const end = zone ?? to;
		await ghostly("pointermove", end);
		await page.evaluate(() => (window.menuLog = []));
		await ghostly("pointerup", end);
		await h.wait(80);
		const back = await page.evaluate(() => window.menuLog);
		if (back.length < 2 || !back[1].startsWith("Move here")) return `into ${name}: the choices: ${JSON.stringify(back)}`;
		await click(back[1]);
		await h.wait(120);
		const got = await page.evaluate(() => ({ up: [...window.canvasRef.edges.values()].map((e) => [e.from.node?.text ?? `?${JSON.stringify(e.getData())}`, e.to.node?.text ?? "?"].join(">")), left: [...window.second.nodes.values()].map((n) => n.id) }));
		if (!got.up.some((l) => /^Card \w>Target$/.test(l)) || !got.up.includes("Target>Under") || got.left.includes("T") || got.left.includes("U")) return `moved into ${name}: ${JSON.stringify([got, await page.evaluate(() => window.notices), errs])}`;
		await page.evaluate(() => window.closeCarry());
	}
	// The lasso's cards go together, one under another only once; looks, handwriting and labels too; only a link; and what only its own map can hold is never taken away.
	await views[0][1]();
	await page.evaluate(() => {
		const c = window.canvasRef;
		window.extra.set("n", { shape: "ellipse" });
		c.nodes.get("n").color = "4";
		c.importData({ nodes: [{ id: "i1", type: "text", text: "", x: -170, y: -60, width: 20, height: 10, "x-opc": { kind: "ink", anchor: "n", strokes: "" } }], edges: [] });
		c.edges.get("ea").getData = () => ({ id: "ea", fromNode: "m", toNode: "a", label: "why" });
	});
	await carry();
	const from = await views[0][2]();
	const lasso = async (ids) => {
		await page.evaluate((ids) => (window.paper.sel = new Set(ids)), ids);
		const seen = await go(from, target);
		const s = await sign("child");
		await send("pointermove", s);
		return [seen, await up(s)];
	};
	let [seen, menu] = await lasso(["m", "n", "a"]);
	if (!seen.ghost.endsWith("4")) return `the lasso's cards: ${JSON.stringify(seen)}`;
	await click(menu[0]);
	await h.wait(40);
	let o = await other();
	const n = o.cards.find((c) => c.text === "Card n");
	const ink = o.cards.find((c) => c.o.kind === "ink");
	if (!["Target>Card m", "Target>Card n", "Card m>Card a"].every((l) => o.links.includes(l)) || o.links.includes("Target>Card a") || o.cards.filter((c) => c.text === "Card a").length !== 1) return `the lasso's cards, copied: ${o.links}`;
	if (!n || n.color !== "4" || n.o.shape !== "ellipse" || ink?.o.anchor !== n.id) return `the copy lost its look or handwriting: ${JSON.stringify([n, ink])}`;
	if (!(await page.evaluate(() => [...window.second.edges.values()].some((e) => e.label === "why" || e.getData().label === "why")))) return "the copy lost a connector's label";
	const before = await state();
	[seen, menu] = await lasso(["m"]);
	await click(menu[2]);
	await h.wait(40);
	const text = await page.evaluate(() => [window.canvasRef.nodes.get("m").text, window.second.nodes.get("T").text]);
	if (!/#T/.test(text[0]) || !/#m/.test(text[1]) || before === (await state())) return `only a link: ${text}`;
	await page.evaluate(() => window.extra.set("m", { portal: { file: "x.canvas" } }));
	[seen, menu] = await lasso(["m"]);
	await click(menu[1]);
	await h.wait(40);
	if (!(await page.evaluate(() => window.canvasRef.nodes.has("m") && window.canvasRef.nodes.has("a")))) return "a card that could not come along whole was taken out of its map";
	await page.evaluate(() => window.extra.set("m", {}));
	[seen, menu] = await lasso(["m", "n"]);
	await click(menu[1]);
	await h.wait(40);
	const kept = await page.evaluate(() => [...window.canvasRef.nodes.keys()].filter((id) => ["m", "n", "a", "b", "i1"].includes(id)));
	if (kept.length) return `moved, these stayed behind: ${kept}`;
	// The rooms of the 3D view: a card held goes out, and a card there takes children.
	await page.evaluate(() => { window.closeCarry(); document.querySelectorAll(".opc-paper").forEach((x) => x.remove()); });
	await page.evaluate(([n, e]) => window.openRooms(n, e), [nodes, edges]);
	await h.wait(700);
	await carry();
	const inRoom = () => page.evaluate(() => { const r = document.querySelector('.opc-room-card[data-id="m"]').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
	const hung = await inRoom();
	const rooms = await page.evaluate(() => JSON.stringify(window.rooms.room.walls));
	seen = await go(hung, target, { hold: 650, shot: "rooms" });
	const s1 = await sign("child");
	if (!seen.ghost || !s1) return `a card of a room over a map: ${JSON.stringify([seen, errs])}`;
	await send("pointermove", s1);
	menu = await up(s1);
	if (menu.length !== 3) return `a card of a room: the choices: ${menu}`;
	await click(menu[0]);
	await h.wait(40);
	if (!(await other()).links.includes("Target>Card m") || (await page.evaluate(() => JSON.stringify(window.rooms.room.walls))) !== rooms) return "a card of a room, copied, moved in its room (or was not copied)";
	const toRoom = await inRoom();
	const ghostly = (type, p) => page.evaluate(([type, p]) => void document.body.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 9, pointerType: "pen", clientX: p.x, clientY: p.y })), [type, p]);
	await page.evaluate(() => window.cardCarryHost.begin({ canvas: window.second, ids: ["U"] }, { el: window.second.wrapperEl, pointerId: 9 }));
	await ghostly("pointermove", toRoom);
	await page.evaluate(() => (window.menuLog = []));
	await ghostly("pointerup", toRoom);
	await h.wait(80);
	menu = await page.evaluate(() => window.menuLog);
	if (menu.length !== 3) return `into a room: the choices: ${menu}`;
	await click(menu[0]);
	await h.wait(60);
	if (!(await page.evaluate(() => [...window.canvasRef.edges.values()].some((e) => e.from.node.id === "m" && e.to.node.text === "Under")))) return `a card dropped on a card of a room is not its child: ${JSON.stringify([menu, errs, await state(), await page.evaluate(() => window.notices)])}`;
	// An Enhanced Markdown page: its lines go to a map with those under them, and cards land in it as lines.
	await page.evaluate(() => window.closeCarry());
	await h.board([]);
	await page.evaluate(() => document.querySelectorAll(".opc-columns, .opc-paper, .opc-3d").forEach((x) => x.remove()));
	await page.evaluate((t) => window.openMd(t, { portals: false }), ["- One", "\t- Two", "- Three"].join("\n"));
	await page.evaluate(() => window.smd.fitWidth());
	await h.wait(400);
	await carry();
	const line = (body) => page.evaluate((b) => { const s = window.smd; const i = s.blocks.findIndex((x) => x.body === b); const r = s.views[i].el.getBoundingClientRect(); return { x: r.left + 40, y: r.top + r.height / 2, h: r.height }; }, body);
	await page.evaluate(() => window.smd.select([window.smd.blocks.findIndex((x) => x.body === "One")]));
	const one = await line("One");
	seen = await go(one, target, { hold: 600, kind: "touch", shot: "smd" });
	const spot = await sign("child");
	if (!seen.ghost || !spot) return `a line over a map: ${JSON.stringify([seen, errs])}`;
	await send("pointermove", spot, "touch");
	await up(spot, "touch");
	await h.wait(60);
	o = await other();
	if (!["Target>One", "One>Two"].every((l) => o.links.includes(l))) return `a line dropped on a map: ${o.links}`;
	if (await page.evaluate(() => window.md.writes.length)) return "a line taken to a map changed its note";
	const three = await line("Three");
	await page.evaluate(() => window.cardCarryHost.begin({ canvas: window.second, ids: ["U"] }, { el: window.second.wrapperEl, pointerId: 9 }));
	await ghostly("pointermove", { x: three.x, y: three.y + three.h / 2 - 2 });
	if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/cc-into-smd.png` });
	await ghostly("pointerup", { x: three.x, y: three.y + three.h / 2 - 2 });
	await h.wait(200);
	const wrote = await page.evaluate(() => window.md.file);
	if (!/- One\n\t- Two\n- Three\n\s*- Under/.test(wrote)) return `a card dropped in a page: ${JSON.stringify(wrote)}`;
	return errs.join();
}
