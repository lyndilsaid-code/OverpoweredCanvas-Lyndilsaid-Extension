import { makePdf } from "../lib/pdf.mjs";

export const id = "view-link-arrows";
export const bug = "Arrows between views (31 Dec 16:26): from a card of the infinite paper to an underlined sentence of a PDF panel and back, the sentence becomes a child with its link and its own children; between two maps, linked both ways or copied with the branch, look and handwriting; by two taps of a finger too; a finger still scrolls, the pen writes nothing, off means off; the right card found in the map, the columns and the grids; the reader's own arrows end on a card";

const card = (id, text, x, y, more = {}) => ({ id, type: "text", text, x, y, width: 200, height: 80, ...more });

export async function run(page, h) {
	const hl = (id, line, more = {}) => ({ id, anchor: `page=1&selection=${line - 1},0,${line - 1},20`, color: "#ffd43b", text: `${id} words`, at: 1, style: "underline", ...more });
	const saved = { version: 1, highlights: [hl("A", 2), hl("B", 4, { parent: "A" })], windows: [{ id: "v1", page: 1, x: 40, y: 790, scale: 1, left: 60, top: 420, w: 420, h: 300, open: false }] };
	const mark = (k) => page.evaluate((k) => { const r = document.querySelector(`.opc-reader-window .opc-reader-hl[data-key="${k}"]`)?.getBoundingClientRect(); return r ? { x: r.left + 20, y: r.top + r.height / 2 } : null; }, k);
	const send = (type, p, kind = "pen") => page.evaluate(([type, p, kind]) => void (document.elementFromPoint(p.x, p.y) ?? document.body).dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: kind === "pen" ? 7 : 3, pointerType: kind, isPrimary: true, clientX: p.x, clientY: p.y, button: 0, buttons: type === "pointerup" ? 0 : 1, pressure: 0.5 })), [type, p, kind]);
	const drag = async (a, b, kind, shot) => {
		await send("pointerdown", a, kind);
		for (let i = 1; i <= 5; i++) await send("pointermove", { x: a.x + ((b.x - a.x) * i) / 5, y: a.y + ((b.y - a.y) * i) / 5 }, kind);
		if (shot && process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/la-${shot}.png` });
		const live = await page.evaluate(() => document.querySelectorAll(".opc-link-arrows path").length);
		await send("pointerup", b, kind);
		await h.wait(80);
		return live;
	};
	const tap = async (p) => { await send("pointerdown", p, "touch"); await send("pointerup", p, "touch"); await h.wait(40); };
	const kidsOf = (id) => page.evaluate((id) => [...window.canvasRef.edges.values()].filter((e) => e.from.node.id === id).map((e) => ({ id: e.to.node.id, text: e.to.node.text })), id);
	const on = (v) => page.evaluate((v) => { if (window.linkArrowsHost.isOn() !== v) window.linkArrowsHost.toggle(); }, v);

	await page.evaluate(([b, s]) => window.openReader(b, {}, s), [makePdf(3, 14), saved]);
	await h.wait(500);
	// The reader's own arrow, let go on a card of the map beside it.
	await page.evaluate((s) => {
		window.setup([]);
		document.getElementById("wrap").appendChild(window.reader.contentEl);
		window.openArrows([s]);
		window.noteBlocksHost.place = (_c, item, at) => { window.placedAt = [at.node.id, item.text, item.children.length]; return []; };
		document.querySelector(".opc-reader-bar .opc-reader-arrows-button").click();
	}, card("T", "Target", 100, 40));
	await h.wait(150);
	const stage = await page.evaluate(() => { const r = document.querySelector('.opc-reader-stage .opc-reader-hl[data-key="A"]').getBoundingClientRect(); return { x: r.left + 20, y: r.top + r.height / 2 }; });
	await drag(stage, { x: 1040, y: 80 });
	const placed = await page.evaluate(() => window.placedAt ?? null);
	if (placed?.[0] !== "T" || !placed[1].includes("A words") || placed[2] !== 1) return `the reader's arrow does not end on a card: ${JSON.stringify(placed)}`;
	await page.evaluate(() => { document.querySelector(".opc-reader-bar .opc-reader-arrows-button").click(); window.closeArrows(); document.body.appendChild(window.reader.contentEl); window.reader.contentEl.style.display = "none"; });
	await h.board([card("P", "Mother", -350, -250), card("Q", "Other", -350, -120)]);
	await page.evaluate(([s, l]) => window.openArrows(s, l), [
		[card("T", "Target **one**", 100, 40, { color: "4", "x-opc": { v: 1, border: "dashed" } }), card("U", "Under", 100, 160, { width: 140 }), { id: "I", type: "text", text: "", x: 110, y: 60, width: 30, height: 20, "x-opc": { v: 1, kind: "ink", anchor: "T", strokes: [] } }],
		[["T", "U"]],
	]);
	await page.evaluate(() => window.openOutside().toggle());
	await h.wait(300);
	await page.evaluate(() => document.querySelector(".opc-reader-outside .opc-reader-window-row .opc-reader-box-text").click());
	await h.wait(900);
	const at = await page.evaluate(() => { const c = window.paper.cards ?? []; const r = window.paper.el.getBoundingClientRect(); return Object.fromEntries(c.map((k) => { const b = window.paper.screenBox(k); return [k.id, { x: r.left + b.x + b.w / 2, y: r.top + b.y + b.h / 2 }]; })); });
	const [A, B] = [await mark("A"), await mark("B")];
	if (!A || !B || !at.P) return `not set up: ${JSON.stringify({ A, B, at })}`;
	const T = await page.evaluate(() => { const r = window.second.nodes.get("T").nodeEl.getBoundingClientRect(); return { x: r.left + 100, y: r.top + 40 }; });

	// Off: nothing is taken.
	if (await drag(T, A)) return "an arrow is drawn while the arrows are off";
	if ((await kidsOf("P")).length) return "a card was made while the arrows are off";

	await on(true);
	await drag(at.P, A, "pen", "sentence");
	let kids = await kidsOf("P");
	if (kids.length !== 1 || !kids[0].text.includes("Book.pdf#page=1&selection=1,0") || !kids[0].text.includes("A words")) return `the sentence is not a child with its link: ${JSON.stringify(kids)}`;
	const under = await kidsOf(kids[0].id);
	if (under.length !== 1 || !under[0].text.includes("B words")) return `the sentence's own child did not come: ${JSON.stringify(under)}`;
	// From the sentence to a card.
	await drag(B, at.Q);
	kids = await kidsOf("Q");
	if (kids.length !== 1 || !kids[0].text.includes("B words")) return `from the sentence to the card: ${JSON.stringify(kids)}`;

	// Two maps: the two outcomes.
	await drag(at.P, T, "pen", "cards");
	const menu = await page.evaluate(() => window.menuLog);
	if (menu.length !== 2 || !menu[1].includes("2 cards")) return `the choices for two cards: ${JSON.stringify(menu)}`;
	await page.evaluate((t) => window.lastMenu.click(t), menu[0]);
	const texts = () => page.evaluate(() => [window.canvasRef.nodes.get("P").text, window.second.nodes.get("T").text]);
	const [p, t] = await texts();
	if (p !== "Mother\n\n[[Two.canvas#T|Target one]]" || t !== "Target **one**\n\n[[One.canvas#P|Mother]]") return `linked both ways: ${JSON.stringify([p, t])}`;
	await drag(at.P, T);
	await page.evaluate((t) => window.lastMenu.click(t), menu[0]);
	if ((await texts()).join() !== [p, t].join()) return "the same link was written twice";
	const n0 = await page.evaluate(() => window.canvasRef.nodes.size);
	await drag(at.P, T);
	await page.evaluate((t) => window.lastMenu.click(t), menu[1]);
	const copied = await page.evaluate(() => { const c = window.canvasRef; const l = [...c.nodes.values()].slice(-3).map((n) => ({ id: n.id, text: n.text, color: n.color, w: n.width, x: n.x, y: n.y, o: window.extra.get(n.id) ?? {} })); return { n: c.nodes.size, l, up: [...c.edges.values()].map((e) => `${e.from.node.id}>${e.to.node.id}`) }; });
	const [c1, c2, ink] = copied.l;
	if (copied.n !== n0 + 3 || !c1.text.startsWith("Target") || c1.color !== "4" || c1.o.border !== "dashed" || c1.w !== 200 || c2.text !== "Under" || c2.w !== 140) return `the copied branch: ${JSON.stringify(copied)}`;
	if (!copied.up.includes(`P>${c1.id}`) || !copied.up.includes(`${c1.id}>${c2.id}`)) return `the copied branch hangs elsewhere: ${copied.up}`;
	if (ink.o.kind !== "ink" || ink.o.anchor !== c1.id || ink.x - c1.x !== 10 || ink.y - c1.y !== 20) return `the handwriting did not come along: ${JSON.stringify(ink)}`;
	// The same map: also a connector.
	await drag(at.P, at.Q);
	if ((await page.evaluate(() => window.menuLog)).length !== 3) return "two cards of one map cannot be joined";
	await page.evaluate(() => window.lastMenu.click(window.menuLog[0]));
	if (!(await kidsOf("P")).some((k) => k.id === "Q")) return "the connector was not made";

	// A finger scrolls, and its two taps are an arrow.
	const before = (await kidsOf("Q")).length;
	if (await drag(at.Q, { x: at.Q.x + 40, y: at.Q.y + 30 }, "touch")) return "a finger draws instead of scrolling";
	await h.wait(700);
	const spots = await page.evaluate(() => { const r = window.paper.el.getBoundingClientRect(); const b = window.paper.screenBox(window.paper.cards.find((c) => c.id === "Q")); return { x: r.left + b.x + b.w / 2, y: r.top + b.y + b.h / 2 }; });
	await tap(spots);
	if (!(await page.$(".opc-link-arrows-hint.is-picked"))) return "a tap does not choose the first card";
	await tap(A);
	if ((await kidsOf("Q")).length !== before + 1) return "two taps do not make an arrow";
	// The pen on empty paper writes nothing.
	const count = () => page.evaluate(() => window.canvasRef.nodes.size);
	const n1 = await count();
	await drag({ x: 600, y: 700 }, { x: 760, y: 740 });
	if ((await count()) !== n1) return "the pen wrote while the arrows are on";
	await page.keyboard.press("Escape");
	if (await page.evaluate(() => window.linkArrowsHost.isOn())) return "Esc does not end the arrows";

	// The reader's own arrows, let go on a card of the map beside it.
	const q0 = (await kidsOf("Q")).length;
	const landed = await page.evaluate((p) => window.linkArrowsHost.land({ key: "z", name: "", boxes: [], item: () => ({ text: "[[Book.pdf#page=2|z]]", children: [] }) }, p.x, p.y), spots);
	if (!landed || (await kidsOf("Q")).length !== q0 + 1) return `an arrow of the reader does not land on a card: ${landed} ${await page.evaluate((p) => window.arrowEnd(p.x, p.y), spots)}`;

	// Which card is under the pen, in the other views.
	await page.evaluate(() => { window.outside.destroy(); window.outside = null; window.closeArrows(); });
	const spec = [card("R", "Root", 0, 0), ...["a", "b", "c"].map((id, i) => card(id, `Card ${id}`, 300, i * 100))];
	const edges = ["a", "b", "c"].map((k) => ({ id: `e${k}`, fromNode: "R", toNode: k, fromSide: "right", toSide: "left" }));
	await page.evaluate(([s, e]) => Object.assign(window, { gs: s, ge: e }), [spec, edges]);
	for (const [name, open, sel] of [
		["map", async () => { await h.board([]); await page.evaluate(() => { window.rootData = {}; window.canvasRef.importData({ nodes: window.gs, edges: window.ge }); window.openMap({ splitFrom: 0 }); }); }, null],
		["grid", () => page.evaluate(() => window.openGrid("classic", window.gs, window.ge, null)), ".opc-toc-card[data-id]"],
		["grid pages", () => page.evaluate(() => window.openGridPages(window.gs, window.ge)), ".opc-gp [data-id].opc-toc-card, .opc-gp .opc-columns-card[data-id]"],
	]) {
		await open();
		await h.wait(500);
		await page.evaluate(() => { window.openArrows(); document.getElementById("other-map").remove(); });
		const got = await page.evaluate((sel) => {
			const want = sel ? [...document.querySelectorAll(sel)].map((e) => { const r = e.getBoundingClientRect(); return [e.dataset.id, r.left + r.width / 2, r.top + r.height / 2]; }) : (() => { const r = window.imap.el.getBoundingClientRect(); return window.imap.debugState().shown.map((s) => [s.id, r.left + s.x + s.w / 2, r.top + s.y + s.h / 2]); })();
			return want.filter(([, x, y]) => x > 0 && y > 60 && x < innerWidth && y < innerHeight).map(([id, x, y]) => [id, window.arrowEnd(x, y)]);
		}, sel);
		if (got.length < (sel ? 1 : 3) || got.some(([id, e]) => e !== `one ${id}`)) return `${name}: the card under the pen: ${JSON.stringify(got)}`;
		await page.evaluate(() => window.closeArrows());
	}
	return "";
}
