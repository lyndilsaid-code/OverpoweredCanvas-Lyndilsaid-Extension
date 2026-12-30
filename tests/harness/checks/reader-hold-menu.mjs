import { makePdf } from "../lib/pdf.mjs";

export const id = "reader-hold-menu";
export const bug = "Long press in the reader (30 Dec): an arrow is hard to catch, so a highlight or underline held still, linked or not, opens a menu with the arrow box first; a press that moves still draws an arrow, marks or drags";

const hl = (id, page, line, extra = {}) => ({ id, anchor: `page=${page}&selection=${line - 1},0,${line - 1},20`, color: "#ffd43b", text: `${id}: line ${line}`, at: 1, ...extra });

export async function run(page, h) {
	const saved = { version: 1, highlights: [hl("A", 1, 1), hl("B", 1, 4, { parent: "A", style: "underline" }), hl("C", 1, 6)] };
	await page.evaluate(([b, s]) => window.openReader(b, {}, s), [makePdf(3, 14), saved]);
	await h.wait(1200);
	const send = (type, x, y, how) => page.evaluate(([type, x, y, how]) => {
		const o = { bubbles: true, cancelable: true, pointerId: 7, pointerType: how, isPrimary: true, clientX: x, clientY: y, button: 0 };
		(document.elementFromPoint(x, y) ?? document.body).dispatchEvent(new PointerEvent(type, o));
	}, [type, x, y, how]);
	const mid = (key) => page.evaluate((k) => { const r = window.reader.surface.rectsOf(k)[0]; return { x: r.left + r.width / 2, y: r.top + r.height / 2, right: r.right }; }, key);
	const menu = () => page.evaluate(() => JSON.stringify(window.menuLog ?? []));
	const mode = async (m) => { await page.evaluate((v) => window.reader.setMode(v), m); await h.wait(150); };
	const stored = () => page.evaluate(() => JSON.parse(window.readerFiles.get("Book.pdf.highlights.json") ?? "{}"));
	const hold = async (at, how, ms = 750) => {
		await page.evaluate(() => (window.menuLog = []));
		await send("pointerdown", at.x, at.y, how);
		await h.wait(80);
		await send("pointermove", at.x + 2, at.y + 1, how);
		await h.wait(ms);
		const open = await menu();
		await send("pointerup", at.x + 2, at.y + 1, how);
		await h.wait(60);
		return open;
	};
	const keep = "Keep in the arrow box";
	for (const m of ["arrow", "mark", "under"]) {
		await mode(m);
		for (const key of ["A", "B", "C"]) for (const how of ["pen", "touch"]) {
			const before = JSON.stringify((await stored()).highlights ?? null);
			const said = await hold(await mid(key), how);
			if (!said.includes(keep)) return `${m}: ${how} held on ${key} opens no menu with the box (${said.slice(0, 200)})`;
			if (JSON.stringify((await stored()).highlights ?? null) !== before) return `${m}: ${how} held on ${key} changed the book`;
			if (await page.$(".opc-reader-arrow-live")) return `${m}: an arrow is still being drawn after the menu`;
		}
	}
	// Linked: its own arrow and its mother's.
	await mode("arrow");
	const b = await mid("B");
	if (!(await hold(b, "pen")).includes("mother's arrow")) return "a linked underline does not offer its mother's arrow";
	await page.evaluate((k) => window.lastMenu.click(k), "Keep its mother's arrow in the arrow box");
	await h.wait(80);
	if ((await stored()).box?.map((x) => x.id).join() !== "A") return `the box holds ${JSON.stringify((await stored()).box)}`;
	// Just beside it is enough with the arrows on.
	const c = await mid("C");
	if (!(await hold({ x: c.right + 9, y: c.y }, "pen")).includes(keep)) return "a pen held just beside a highlight does not find it";
	// Let go early, or moved: no menu from the hold, and the arrow is drawn.
	await page.evaluate(() => (window.menuLog = []));
	const a = await mid("A");
	await send("pointerdown", a.x, a.y, "pen");
	for (let i = 1; i <= 5; i++) await send("pointermove", a.x + ((c.x - a.x) * i) / 5, a.y + ((c.y - a.y) * i) / 5, "pen");
	await h.wait(750);
	await send("pointerup", c.x, c.y, "pen");
	await h.wait(100);
	if ((await menu()) !== "[]") return "a drawn arrow opened the menu";
	if ((await page.evaluate(() => window.reader.store.motherOf("C"))) !== "A") return "an arrow drawn slowly was lost";
	// Reading: held, it is picked up; let go in place, the menu; moved, only the drag.
	await mode("read");
	await page.evaluate(() => (window.dragHeld = true));
	for (const far of [false, true]) {
		await page.evaluate(() => (window.menuLog = []));
		await send("pointerdown", c.x, c.y, "touch");
		await h.wait(500);
		if (far) await send("pointermove", c.x + 60, c.y + 60, "touch");
		await page.evaluate(() => window.endDrag(null));
		await send("pointerup", c.x, c.y, "touch");
		const said = await menu();
		if (said.includes(keep) === far) return far ? "a highlight dragged away opened the menu" : "reading: held and let go in place, no menu";
	}
	await page.evaluate(() => (window.dragHeld = false));
}
