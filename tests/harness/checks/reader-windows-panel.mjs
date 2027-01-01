import { makePdf } from "../lib/pdf.mjs";

export const id = "reader-windows-panel";
export const bug = "Windows on the page (30 Dec 15:52 and 16:00): the saved views take turns in one panel that stays where it was put, each with its own part, zoom and size; a new view kept from the panel; several at once as a choice; the same windows over the other views, without the reader";

export async function run(page, h) {
	const w = (id, pg, x, y, scale, ww, hh, open = false) => ({ id, page: pg, x, y, scale, left: 100, top: 120, w: ww, h: hh, open });
	const saved = { version: 1, highlights: [{ id: "A", anchor: "page=2&selection=1,0,1,20", color: "#ffd43b", text: "A", at: 1 }], windows: [w("v1", 2, 60, 760, 1, 300, 200, true), w("v2", 5, 60, 500, 1.6, 420, 160), w("v3", 9, 60, 700, 0.8, 240, 260, true)] };
	const other = { b64: makePdf(6, 14), saved: { version: 1, highlights: [], windows: [w("o1", 3, 60, 700, 1.2, 320, 180)] } };
	await page.evaluate(([b, s, o]) => window.openReader(b, {}, s, { "Other.pdf": o }), [makePdf(40, 14), saved, other]);
	await h.wait(900);
	const q = (sel) => page.$$eval(sel, (l) => l.map((e) => { const r = e.getBoundingClientRect(); return { id: e.dataset.id, l: Math.round(r.left), t: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height) }; }));
	const stored = (f = "Book.pdf") => page.evaluate((f) => JSON.parse(window.readerFiles.get(`${f}.highlights.json`)).windows ?? [], f);
	const click = async (sel, wait = 700) => {
		if (!(await page.evaluate((s) => { const e = document.querySelector(s); e?.click(); return !!e; }, sel))) throw new Error(`no ${sel}`);
		await h.wait(wait);
	};
	const send = (type, x, y) => page.evaluate(([type, x, y]) => (document.elementFromPoint(x, y) ?? document.body).dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 7, pointerType: "touch", isPrimary: true, clientX: x, clientY: y, button: 0 })), [type, x, y]);
	const drag = async (sel, dx, dy) => {
		const p = await page.evaluate((s) => { const r = document.querySelector(s).getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; }, sel);
		await send("pointerdown", p.x, p.y);
		for (let i = 1; i <= 5; i++) await send("pointermove", p.x + (dx * i) / 5, p.y + (dy * i) / 5);
		await send("pointerup", p.x + dx, p.y + dy);
		await h.wait(150);
	};
	const shot = async (n) => process.env.SHOTS && (await page.screenshot({ path: `${process.env.SHOTS}/panel-${n}.png` }));
	const all = "body .opc-reader-window";
	const title = `${all} .opc-reader-window-bar .opc-reader-box-title`;
	/** The part shown: page, corner and scale of the surface in the panel. */
	const part = (from) => page.evaluate((f) => { const s = window[f].windows.surfaces()[0]; return { ...s.corner(), scale: s.pxPerUnit }; }, from);
	const same = (p, v) => p.page === v.page && Math.hypot(p.x - v.x, p.y - v.y) < 3 && Math.abs(p.scale - v.scale) < 0.01;

	// Two were open from before: one stays.
	if ((await q(all)).length !== 1) return "several panels open though the views take turns";
	await click(".opc-reader-window-list-button", 200);
	const row = (id) => `.opc-reader-window-row[data-id="${id}"]`;
	await click(row("v1"));
	await drag(title, 330, 210);
	const at = (await q(all))[0];
	await page.evaluate(() => (document.querySelector(".opc-reader-window").dataset.mine = "1"));
	for (const [id, i] of [["v2", 1], ["v3", 2], ["v1", 0], ["v2", 1]]) {
		await click(row(id));
		const now = await q(all);
		const v = saved.windows[i];
		if (now.length !== 1 || now[0].id !== id) return `${id} did not take its turn: ${JSON.stringify(now)}`;
		if (now[0].l !== at.l || now[0].t !== at.t) return `${id}: the panel moved from ${at.l},${at.t} to ${now[0].l},${now[0].t}`;
		if (now[0].w !== v.w || Math.abs(now[0].h - v.h - 34) > 1) return `${id}: size ${JSON.stringify(now[0])}`;
		const p = await part("reader");
		if (!same(p, v)) return `${id} shows another part: ${JSON.stringify([p, v])}`;
	}
	if (!(await page.$('.opc-reader-window[data-mine="1"]'))) return "the panel was made anew at each turn";
	await shot("one");
	// Quickly one after the other: the last tapped is shown, the others keep their places.
	for (const id of ["v3", "v1", "v3"]) await click(row(id), 20);
	await h.wait(900);
	if (!same(await part("reader"), saved.windows[2])) return "tapping fast mixed the views";
	const kept = await stored();
	for (const v of saved.windows) if (!same({ ...kept.find((k) => k.id === v.id) }, v)) return `${v.id} was changed by the others' turns: ${JSON.stringify(kept)}`;
	// Scrolled, then kept as a new one: the first stays as it was.
	await click(row("v1"));
	await page.evaluate(() => { document.querySelector(".opc-reader-window .opc-reader-scroll").scrollTop += 150; });
	await h.wait(100);
	await click('.opc-reader-window [data-window="new"]');
	const four = await stored();
	const made = four.find((k) => !["v1", "v2", "v3"].includes(k.id));
	if (four.length !== 4 || !made?.open || !same(four.find((k) => k.id === "v1"), saved.windows[0])) return `keeping a new view: ${JSON.stringify(four)}`;
	if (Math.abs(made.y - (saved.windows[0].y - 150)) > 4) return `the new view shows another part: ${JSON.stringify(made)}`;
	// Several at once, when chosen.
	await click('[data-window="many"]', 200);
	await click(row("v2"));
	if ((await q(all)).length !== 2) return "several at once does not work";
	await click('[data-window="many"]', 300);
	if ((await q(all)).length !== 1) return "back to one panel: more than one stayed";

	// Outside the reader: over the paper, all books' windows.
	await page.evaluate(() => { window.reader.onUnloadFile?.(window.reader.file); window.reader.contentEl.style.visibility = "hidden"; window.reader.windows?.destroy(); window.openOutside().toggle(); });
	await h.wait(500);
	const O = ".opc-reader-outside";
	const names = await page.$$eval(`${O} .opc-reader-window-row`, (l) => l.map((e) => e.textContent));
	if (names.length !== 5 || !names.some((n) => n.includes("Other") && n.includes("3"))) return `the list outside: ${JSON.stringify(names)}`;
	await click(`${O} ${row("o1")}`, 1200);
	const o1 = await q(`${O} .opc-reader-window`);
	if (o1.length !== 1 || !same(await part("outside"), other.saved.windows[0])) return `another book's window outside: ${JSON.stringify([o1, await part("outside")])}`;
	await drag(`${O} .opc-reader-window-bar .opc-reader-box-title`, 90, 60);
	const spot = (await q(`${O} .opc-reader-window`))[0];
	await click(`${O} ${row("v2")}`, 1200);
	const v2 = (await q(`${O} .opc-reader-window`))[0];
	if (v2.id !== "v2" || v2.l !== spot.l || v2.t !== spot.t) return `outside, the panel moved: ${JSON.stringify([spot, v2])}`;
	await shot("outside");
	// Zoomed there: kept for the reader too; the list closed, the panel goes on.
	await page.evaluate((o) => { const r = document.querySelector(`${o} .opc-reader-window-body`).getBoundingClientRect(); document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2).dispatchEvent(new WheelEvent("wheel", { bubbles: true, cancelable: true, ctrlKey: true, deltaY: -60 })); }, O);
	await h.wait(900);
	const z = (await stored()).find((k) => k.id === "v2").scale;
	if (Math.abs(z - 1.6 * Math.exp(0.2)) > 0.02) return `zoomed outside, the reader's view has ${z}`;
	await page.evaluate(() => window.outside.toggle());
	await h.wait(100);
	if ((await page.$(`${O} .opc-reader-window-list`)) || (await q(`${O} .opc-reader-window`)).length !== 1) return "closing the list closed the panel";
	await click(`${O} [data-window="close"]`, 200);
	if (await page.$(O)) return "nothing open, but the layer stayed over the view";
	// A press on the panel is not the paper's.
	return "";
}
