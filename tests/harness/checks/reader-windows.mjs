import { makePdf } from "../lib/pdf.mjs";

export const id = "reader-windows";
export const bug = "Windows on the page (30 Dec): a part of the page in a small window that stays put; edges show more or scale; several, listed by page number, closed, opened again, deleted, saved; underline inside; arrows from a window to the page and back";

const hl = (id, page, line) => ({ id, anchor: `page=${page}&selection=${line - 1},0,${line - 1},20`, color: "#ffd43b", text: `${id} words`, at: 1, style: "underline" });

export async function run(page, h) {
	const saved = { version: 1, highlights: [hl("A", 2, 2), hl("F", 30, 3), hl("G", 30, 5)] };
	await page.evaluate(([b, s]) => window.openReader(b, { windowsMany: true }, s), [makePdf(40, 14), saved]);
	await h.wait(900);
	const button = (cls) => page.evaluate((c) => document.querySelector(`.opc-reader-bar .${c}`)?.click(), cls);
	const send = (type, x, y, how) => page.evaluate(([type, x, y, how]) => {
		const o = { bubbles: true, cancelable: true, pointerId: 7, pointerType: how, isPrimary: true, clientX: x, clientY: y, button: 0 };
		(document.elementFromPoint(x, y) ?? document.body).dispatchEvent(new PointerEvent(type, o));
	}, [type, x, y, how]);
	const drag = async (a, b, how) => {
		await send("pointerdown", a.x, a.y, how);
		for (let i = 1; i <= 6; i++) await send("pointermove", a.x + ((b.x - a.x) * i) / 6, a.y + ((b.y - a.y) * i) / 6, how);
		await send("pointerup", b.x, b.y, how);
	};
	const rect = (sel) => page.evaluate((s) => { const r = document.querySelector(s)?.getBoundingClientRect(); return r ? { l: r.left, t: r.top, r: r.right, b: r.bottom, w: r.width, h: r.height, x: r.left + r.width / 2, y: r.top + r.height / 2 } : null; }, sel);
	const count = (sel) => page.$$eval(sel, (l) => l.length);
	const stored = () => page.evaluate(() => JSON.parse(window.readerFiles.get("Book.pdf.highlights.json")).windows ?? []);
	const shot = async (n) => process.env.SHOTS && (await page.screenshot({ path: `${process.env.SHOTS}/win-${n}.png` }));
	/** Where the underline of `key` is, in a window (or in the book). */
	const mark = (key, win) => page.evaluate(([k, w]) => { const r = document.querySelector(`${w ? ".opc-reader-window" : ".opc-reader-stage"} .opc-reader-hl[data-key="${k}"]`)?.getBoundingClientRect(); return r ? { x: r.left + r.width / 2, y: r.top + r.height / 2, l: r.left, t: r.top, w: r.width } : null; }, [key, win]);

	// Drawn with the pen round the underline of page 2.
	await page.evaluate(() => window.reader.surface.goToPage(2));
	await h.wait(700);
	if (!(await page.$(".opc-reader-window-button"))) return "no window button in the bar";
	await button("opc-reader-window-button");
	const a = await mark("A", false);
	await drag({ x: a.l - 20, y: a.t - 40 }, { x: a.l + 380, y: a.t + 140 }, "pen");
	await h.wait(900);
	if ((await count(".opc-reader-window")) !== 1) return "drawing round a part opens no window";
	const inWin = await mark("A", true);
	const body = await rect(".opc-reader-window-body");
	if (!inWin) return "the underline is not shown in the window";
	if (Math.abs(inWin.l - body.l - 20) > 3 || Math.abs(inWin.t - body.t - 40) > 3 || Math.abs(inWin.w - a.w) > 2) return `the window shows another part or size: ${JSON.stringify([a, inWin, body])}`;
	if (Math.abs(body.w - 400) > 5 || Math.abs(body.h - 180) > 5) return `its size: ${JSON.stringify(body)}`;
	await shot("1");

	// It stays while the book goes on.
	await page.evaluate(() => window.reader.surface.goToPage(30));
	await h.wait(900);
	const still = await rect(".opc-reader-window-body");
	if (still.l !== body.l || still.t !== body.t || !(await mark("A", true))) return "the window moved with the book";

	// Moved by its bar, by a finger.
	const bar = await rect(".opc-reader-window-bar .opc-reader-box-title");
	await drag(bar, { x: bar.x - 60, y: bar.y + 50 }, "touch");
	const moved = await rect(".opc-reader-window-body");
	if (Math.abs(moved.l - body.l + 60) > 2 || Math.abs(moved.t - body.t - 50) > 2) return `moved: ${JSON.stringify([body, moved])}`;

	// The left edge uncovers more of the page: same size of the words, still in their place.
	const m0 = await mark("A", true);
	const left = await rect(".opc-reader-window-edge.is-left");
	await drag(left, { x: left.x - 15, y: left.y }, "pen");
	await h.wait(100);
	const more = await rect(".opc-reader-window-body");
	const m1 = await mark("A", true);
	if (Math.abs(more.w - moved.w - 15) > 2 || Math.abs(more.r - moved.r) > 2 || more.h !== moved.h) return `more of the page: ${JSON.stringify([moved, more])}`;
	if (Math.abs(m1.w - m0.w) > 1 || Math.abs(m1.l - m0.l) > 2) return `showing more changed or moved the words: ${JSON.stringify([m0, m1])}`;
	// The corner with the other choice: all of it larger, the same part.
	await page.evaluate(() => document.querySelector('.opc-reader-window [data-window="edge"]').click());
	const corner = await rect(".opc-reader-window-edge.is-foot-left");
	await drag(corner, { x: corner.x - more.w / 2, y: corner.y + 10 }, "touch");
	await h.wait(900);
	const large = await rect(".opc-reader-window-body");
	const m2 = await mark("A", true);
	const k = large.w / more.w;
	if (Math.abs(k - 1.5) > 0.03 || Math.abs(large.h / more.h - k) > 0.02) return `scaled out of proportion: ${JSON.stringify([more, large])}`;
	if (Math.abs(m2.w / m1.w - k) > 0.03 || Math.abs((m2.l - large.l) / (m1.l - more.l) - k) > 0.08 || Math.abs((m2.t - large.t) / (m1.t - more.t) - k) > 0.08) return `another part after scaling: ${JSON.stringify([m1, more, m2, large])}`;
	await shot("2");

	// Zoomed inside (two fingers, or Ctrl and the wheel): around its middle, the window stays.
	const mid = { x: large.x, y: large.y };
	for (const dy of [-60, 60]) {
		await page.evaluate(([x, y, d]) => document.elementFromPoint(x, y).dispatchEvent(new WheelEvent("wheel", { bubbles: true, cancelable: true, ctrlKey: true, deltaY: d })), [mid.x, mid.y, dy]);
		await h.wait(700);
		const m = await mark("A", true);
		const z = m.w / m2.w;
		if (dy < 0 && (Math.abs(z - Math.exp(0.2)) > 0.03 || Math.abs((m.l - mid.x) / (m2.l - mid.x) - z) > 0.03 || Math.abs((m.t - mid.y) / (m2.t - mid.y) - z) > 0.06)) return `zoomed inside: ${JSON.stringify([m2, m, mid])}`;
		if (dy > 0 && (Math.abs(m.l - m2.l) > 3 || Math.abs(m.t - m2.t) > 3)) return `zoomed in and back: ${JSON.stringify([m2, m])}`;
	}

	// Arrows: from the underline in the window to one of page 30, and from the page into the window.
	await button("opc-reader-arrows-button");
	await h.wait(150);
	const f = await mark("F", false);
	const f0 = { x: f.l + 6, y: f.y };
	await drag({ x: m2.l + 40, y: m2.y }, f0, "pen");
	const mother = (key) => page.evaluate((q) => window.reader.store.motherOf(q), key);
	if ((await mother("F")) !== "A") return `an arrow from the window to the page: mother of F is ${await mother("F")} (${JSON.stringify([m2, f])})`;
	await h.wait(150);
	await shot("3");
	if (!(await page.$(".opc-reader-stage .opc-reader-arrow-sign")) || !(await page.$(".opc-reader-window .opc-reader-arrow-sign"))) return "the page number of the other end is not shown at both ends";
	await page.evaluate(() => window.reader.unlinkArrows(["F"]));
	await drag(f0, { x: m2.l + 40, y: m2.y }, "pen");
	if ((await mother("A")) !== "F") return "an arrow from the page into the window makes no child there";

	// Underlined inside the window.
	await button("opc-reader-underline-button");
	const before = await page.evaluate(() => window.reader.store.all().length);
	const line = await page.evaluate(() => { const w = document.querySelector(".opc-reader-window-body").getBoundingClientRect(); const s = [...document.querySelectorAll(".opc-reader-window .opc-pdf-page[data-page='2'] .opc-pdf-text span")][2].getBoundingClientRect(); return { l: Math.max(w.left, s.left) + 10, y: s.top + s.height / 2 }; });
	await drag({ x: line.l, y: line.y }, { x: line.l + 150, y: line.y }, "pen");
	const now = await page.evaluate(() => window.reader.store.all().at(-1));
	if ((await page.evaluate(() => window.reader.store.all().length)) !== before + 1 || !now.anchor.startsWith("page=2&selection=2,")) return `underlining in the window: ${JSON.stringify(now)}`;
	await button("opc-reader-underline-button");

	// A second one with a finger's tap; the list, by page number.
	await button("opc-reader-window-button");
	await send("pointerdown", 620, 640, "touch");
	await send("pointerup", 620, 640, "touch");
	await h.wait(700);
	if ((await count(".opc-reader-window")) !== 2) return "a finger's tap opens no window";
	await button("opc-reader-window-list-button");
	const names = await page.$$eval(".opc-reader-window-row", (l) => l.map((e) => e.textContent));
	if (names.length !== 2 || !names[0].includes("2") || !names[1].includes("30")) return `the list: ${JSON.stringify(names)}`;
	await shot("4");

	// Closed it stays there and opens again as it was; deleted it is gone.
	const at = (await stored()).find((w) => w.page === 2);
	await page.evaluate((i) => document.querySelector(`.opc-reader-window[data-id="${i}"] [data-window="close"]`).click(), at.id);
	if ((await count(".opc-reader-window")) !== 1 || (await count(".opc-reader-window-row")) !== 2) return "closing a window does not keep it in the list";
	await page.evaluate((i) => document.querySelector(`.opc-reader-window-row[data-id="${i}"]`).click(), at.id);
	await h.wait(800);
	const again = await mark("A", true);
	if (!again || Math.abs(again.l - m2.l) > 3 || Math.abs(again.t - m2.t) > 3) return `opened again elsewhere: ${JSON.stringify([m2, again])}`;
	await page.evaluate((i) => document.querySelector(`.opc-reader-window-row[data-id="${i}"] button[aria-label^=\"Delete\"]`).click(), at.id);
	if ((await count(".opc-reader-window")) !== 1 || (await stored()).length !== 1) return "deleting a window leaves it";

	// Saved with the book: back when it opens again.
	const file = await page.evaluate(() => JSON.parse(window.readerFiles.get("Book.pdf.highlights.json")));
	await page.evaluate(([b, s]) => window.openReader(b, { windowsMany: true }, s), [makePdf(40, 14), file]);
	await h.wait(900);
	if ((await count(".opc-reader-window canvas")) < 1) return "the window is not back when the book opens again";
}
