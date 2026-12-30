import { makePdf } from "../lib/pdf.mjs";

export const id = "reader-arrow-box";
export const bug = "Arrow box (29 Dec): an arrow tapped is kept in a small panel; there: own color, short words, tap = whole text (closes outside), drag onto a far page = square of that mother, on a highlight = child; columns, sideways, size, removal; the book is not changed by the box";

const hl = (id, page, line, extra = {}) => ({ id, anchor: `page=${page}&selection=${line - 1},0,${line - 1},20`, color: "#ffd43b", text: `${id}: the words of line ${line}, long enough that the panel has to cut them somewhere`, at: 1, ...extra });

export async function run(page, h) {
	const saved = { version: 1, highlights: [hl("A", 1, 1), hl("B", 1, 3, { parent: "A" }), hl("C", 1, 4), hl("D", 1, 6, { parent: "C" }), hl("F", 30, 3)] };
	await page.evaluate(([b, s]) => window.openReader(b, {}, s), [makePdf(40, 14), saved]);
	await h.wait(1200);
	const button = (label) => page.evaluate((l) => [...document.querySelectorAll(".opc-reader-bar button")].find((b) => b.getAttribute("aria-label")?.startsWith(l))?.click(), label);
	const send = (type, x, y, how) => page.evaluate(([type, x, y, how]) => {
		const o = { bubbles: true, cancelable: true, pointerId: 7, pointerType: how, isPrimary: true, clientX: x, clientY: y, button: 0 };
		(document.elementFromPoint(x, y) ?? document.body).dispatchEvent(new PointerEvent(type, o));
	}, [type, x, y, how]);
	const drag = async (a, b, how) => {
		await send("pointerdown", a.x, a.y, how);
		for (let i = 1; i <= 6; i++) await send("pointermove", a.x + ((b.x - a.x) * i) / 6, a.y + ((b.y - a.y) * i) / 6, how);
		await send("pointerup", b.x, b.y, how);
	};
	const center = (sel) => page.evaluate((s) => { const r = document.querySelector(s)?.getBoundingClientRect(); return r ? { x: r.left + r.width / 2, y: r.top + r.height / 2, w: r.width, h: r.height } : null; }, sel);
	const onArrow = (key) => page.evaluate((k) => { const s = window.reader.surface; const p = s.arrowHits.find((q) => q.key === k).pts[8]; const r = s.pagesEl.getBoundingClientRect(); return { x: r.left + p.x, y: r.top + p.y }; }, key);
	const count = (sel) => page.$$eval(sel, (l) => l.length);
	const stored = () => page.evaluate(() => JSON.parse(window.readerFiles.get("Book.pdf.highlights.json")));

	if (!(await page.$(".opc-reader-box-button"))) return "no arrow box button in the bar";
	await button("Arrow box");
	if (!(await page.$(".opc-reader-box-empty"))) return "an empty box does not say how to fill it";
	await button("Arrow box");
	if (await page.$(".opc-reader-box")) return "the button does not close the box";

	// A tap on an arrow (pen, then finger) offers to keep it; the box opens.
	await button("Arrows between");
	await h.wait(200);
	for (const [key, how] of [["B", "pen"], ["D", "touch"]]) {
		const p = await onArrow(key);
		await page.evaluate(() => (window.menuLog = []));
		await send("pointerdown", p.x, p.y, how);
		await send("pointerup", p.x, p.y, how);
		if (!(await page.evaluate(() => JSON.stringify(window.menuLog ?? []).includes("Keep in the arrow box")))) return `${how} on an arrow: nothing offers to keep it (${JSON.stringify([p, await page.evaluate((q) => [document.elementFromPoint(q.x, q.y)?.className, window.reader.surface.arrowAt(q.x, q.y), window.reader.surface.highlightAt(q.x, q.y), window.reader.mode], p)])})`;
		await page.evaluate(() => window.lastMenu.click("Keep in the arrow box"));
		await h.wait(80);
	}
	if ((await count(".opc-reader-box-item")) !== 2) return `${await count(".opc-reader-box-item")} arrows in the box, not 2`;
	if ((await stored()).box?.map((b) => b.id).join() !== "A,C") return `saved with the book: ${JSON.stringify((await stored()).box)}`;
	const colors = await page.$$eval(".opc-reader-box-item", (l) => l.map((e) => getComputedStyle(e).borderLeftColor));
	if (colors[0] === colors[1]) return "two arrows of the box look the same";
	const cut = await page.$eval(".opc-reader-box-text", (e) => ({ dots: getComputedStyle(e).textOverflow, cut: e.scrollWidth > e.clientWidth, h: e.closest(".opc-reader-box-item").offsetHeight }));
	if (cut.dots !== "ellipsis" || !cut.cut || cut.h > 40) return `words beside an arrow: ${JSON.stringify(cut)}`;
	if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/box-1.png` });

	// A tap: the whole text; a tap outside closes it.
	const first = await center('.opc-reader-box-item[data-key="A"]');
	await send("pointerdown", first.x, first.y, "touch");
	await send("pointerup", first.x, first.y, "touch");
	const tip = await page.evaluate(() => document.querySelector(".opc-reader-square-tip")?.textContent ?? "");
	if (!tip.includes("somewhere")) return `the whole text is not shown: "${tip}"`;
	if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/box-tip.png` });
	await send("pointerdown", 1100, 700, "touch");
	await send("pointerup", 1100, 700, "touch");
	if (await page.$(".opc-reader-square-tip")) return "a tap outside does not close the text";

	// The panel stays while the book goes to page 30; from there an arrow of page 1.
	const was = await center(".opc-reader-box");
	await page.evaluate(() => window.reader.surface.goToPage(30));
	await h.wait(900);
	const now = await center(".opc-reader-box");
	if (was.x !== now.x || was.y !== now.y) return "the panel moved with the book";
	const item = await center('.opc-reader-box-item[data-key="A"]');
	await drag(item, { x: 900, y: 600 }, "pen");
	await h.wait(150);
	const made = (await stored()).highlights.find((x) => x.kind === "relay");
	if (!made || made.parent !== "A" || !made.anchor.startsWith("page=30")) return `dropped on page 30: ${JSON.stringify(made)}`;
	if (!(await page.$(".opc-reader-square"))) return "the square is not shown";
	const f = await page.evaluate(() => { const r = window.reader.surface.rectsOf("F")[0]; return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
	await drag({ x: 900, y: 600 }, f, "pen");
	if ((await page.evaluate(() => window.reader.store.motherOf("F"))) !== "A") return "an arrow from that square does not give a child to the mother on page 1";
	await drag(await center('.opc-reader-box-item[data-key="C"]'), f, "mouse");
	if ((await page.evaluate(() => window.reader.store.motherOf("F"))) !== "C") return "dropped on a highlight it does not become the child";
	if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/box-30.png` });

	// Look: no words, columns, sideways, size; kept in the settings.
	const opt = (n) => page.evaluate((k) => document.querySelector(`.opc-reader-box [data-box="${k}"]`).click(), n);
	await opt("lines");
	const cols = await page.$$eval(".opc-reader-box-item", (l) => l.map((e) => Math.round(e.getBoundingClientRect().top)));
	if (cols[0] !== cols[1]) return "two columns: the arrows are not side by side";
	await opt("text");
	if (await page.$(".opc-reader-box-text")) return "the words stay with their button off";
	await opt("way");
	const rows = await page.$$eval(".opc-reader-box-item", (l) => l.map((e) => { const r = e.getBoundingClientRect(); return [Math.round(r.left), Math.round(r.top)]; }));
	if (rows[0][0] !== rows[1][0] || rows[0][1] === rows[1][1]) return `sideways with two rows: ${JSON.stringify(rows)}`;
	await opt("text");
	if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/box-side.png` });
	const g = await center(".opc-reader-box-size");
	const b0 = await center(".opc-reader-box");
	await drag(g, { x: g.x - 120, y: g.y + 40 }, "touch");
	const b1 = await center(".opc-reader-box");
	if (Math.abs(b0.w - b1.w - 120) > 2 || Math.abs(b1.h - b0.h - 40) > 2) return `size: ${JSON.stringify([b0, b1])}`;

	// Out of the box: the arrows of the book stay.
	const c = await center('.opc-reader-box-item[data-key="C"]');
	await send("pointerdown", c.x, c.y, "touch");
	await send("pointerup", c.x, c.y, "touch");
	await page.evaluate(() => [...document.querySelectorAll(".opc-reader-tip-row button")].at(-1).click());
	const end = await stored();
	if (end.box.map((b) => b.id).join() !== "A") return `after taking C out: ${JSON.stringify(end.box)}`;
	if (end.highlights.find((x) => x.id === "D").parent !== "C") return "taking an arrow out of the box changed the book";
}
