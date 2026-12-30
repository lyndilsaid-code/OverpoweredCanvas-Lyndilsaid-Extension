import { makePdf } from "../lib/pdf.mjs";

export const id = "reader-windows-books";
export const bug = "Windows of another PDF (30 Dec): a window saved in one PDF opened beside another; underline inside it (saved in its own book); arrows both ways, saved in both books, signs with book and page, undone and erased in both; an entry of another book dropped on a highlight";

const hl = (id, page, line) => ({ id, anchor: `page=${page}&selection=${line - 1},0,${line - 1},20`, color: "#ffd43b", text: `${id} words`, at: 1, style: "underline" });
const win = { id: "w1", page: 3, x: 40, y: 780, scale: 1, left: 640, top: 90, w: 420, h: 260, open: true };

export async function run(page, h) {
	const mine = { version: 1, highlights: [hl("A", 1, 2), hl("B", 1, 5)] };
	const theirs = { version: 1, highlights: [hl("X", 3, 2), hl("Y", 3, 4)], windows: [win] };
	const pdf = makePdf(6, 14);
	await page.evaluate(([b, m, t]) => window.openReader(b, {}, m, { "Other.pdf": { b64: b, saved: t }, "Third.pdf": { b64: b } }), [pdf, mine, theirs]);
	await h.wait(900);
	const file = (book) => page.evaluate((b) => JSON.parse(window.readerFiles.get(`${b}.pdf.highlights.json`) ?? '{"highlights":[]}'), book);
	const button = (cls) => page.evaluate((c) => document.querySelector(`.opc-reader-bar .${c}`)?.click(), cls);
	const send = (type, x, y) => page.evaluate(([type, x, y]) => {
		(document.elementFromPoint(x, y) ?? document.body).dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 7, pointerType: "pen", isPrimary: true, clientX: x, clientY: y, button: 0 }));
	}, [type, x, y]);
	const drag = async (a, b) => {
		await send("pointerdown", a.x, a.y);
		for (let i = 1; i <= 6; i++) await send("pointermove", a.x + ((b.x - a.x) * i) / 6, a.y + ((b.y - a.y) * i) / 6);
		await send("pointerup", b.x, b.y);
		await h.wait(200);
	};
	const mark = (key, inWin) => page.evaluate(([k, w]) => { const r = document.querySelector(`${w ? ".opc-reader-window" : ".opc-reader-stage"} .opc-reader-hl[data-key="${k}"]`)?.getBoundingClientRect(); return r ? { x: r.left + 20, y: r.top + r.height / 2 } : null; }, [key, inWin]);
	const shot = async (n) => process.env.SHOTS && (await page.screenshot({ path: `${process.env.SHOTS}/books-${n}.png` }));
	/** [mother, child] of every arrow in a book's file, as "book anchor". */
	const arrows = async (book) => {
		const l = (await file(book)).highlights;
		const name = (q) => `${q.book ?? `${book}.pdf`} ${q.anchor}`;
		return l.filter((q) => q.parent).map((q) => `${name(l.find((m) => m.id === q.parent))} > ${name(q)}`);
	};
	const guests = async (book) => (await file(book)).highlights.filter((q) => q.kind === "guest").length;

	// The other book's window, from the list.
	await button("opc-reader-window-list-button");
	await page.evaluate(() => document.querySelector('.opc-reader-window-list [data-window="others"]').click());
	await h.wait(200);
	await page.evaluate(() => window.lastMenu.click(window.menuLog[0]));
	await h.wait(1200);
	const title = await page.evaluate(() => document.querySelector(".opc-reader-window .opc-reader-box-title")?.textContent);
	if (!title?.startsWith("Other · ")) return `the other book's window does not open: ${title}`;
	const [x, a] = [await mark("X", true), await mark("A", false)];
	if (!x || !a || (await mark("A", true))) return `the window shows other highlights: ${JSON.stringify([x, a])}`;
	if ((await file("Other")).windows?.length) return "the window is in its book and kept in every PDF too";

	// From the other book to this one.
	await button("opc-reader-arrows-button");
	await h.wait(150);
	await drag(x, a);
	const xa = `Other.pdf ${hl("X", 3, 2).anchor} > Book.pdf ${hl("A", 1, 2).anchor}`;
	for (const b of ["Book", "Other"]) if ((await arrows(b)).join() !== xa) return `an arrow from the other book, in ${b}: ${JSON.stringify(await arrows(b))}`;
	const signs = await page.$$eval(".opc-reader-arrow-sign", (l) => l.map((e) => [!!e.closest(".opc-reader-window"), e.textContent]));
	if (signs.length !== 2 || !signs.some(([w, t]) => w && t.startsWith("Book · ")) || !signs.some(([w, t]) => !w && t.startsWith("Other · "))) return `the signs do not name book and page: ${JSON.stringify(signs)}`;
	await shot("1");
	await page.evaluate(() => { const s = document.querySelector(".opc-reader-stage .opc-reader-arrow-sign"); const r = s.getBoundingClientRect(); for (const t of ["pointerdown", "pointerup"]) s.dispatchEvent(new PointerEvent(t, { bubbles: true, clientX: r.x + 5, clientY: r.y + 5 })); });
	const went = await page.evaluate(() => window.openedPlaces);
	if (went.length !== 1 || went[0][0] !== "Other.pdf" || !went[0][1].includes("page=3")) return `the sign leads elsewhere: ${JSON.stringify(went)}`;

	// Undone: gone from both, with nothing left behind.
	await page.evaluate(() => window.reader.undoHighlight());
	await h.wait(250);
	for (const b of ["Book", "Other"]) if ((await arrows(b)).length || (await guests(b))) return `undone, it is still in ${b}`;

	// From this book into the window; then another mother for it, in its own book.
	await drag(a, x);
	const ax = `Book.pdf ${hl("A", 1, 2).anchor} > Other.pdf ${hl("X", 3, 2).anchor}`;
	for (const b of ["Book", "Other"]) if ((await arrows(b)).join() !== ax) return `an arrow into the window, in ${b}: ${JSON.stringify(await arrows(b))}`;
	const out = await page.evaluate(() => window.reader.blocksOf([window.reader.entry("A")]).texts[0]);
	if (!/Book\.pdf#[^\n]*\n\t- .*Other\.pdf#page=3/.test(out)) return `taken out of the book, the child of the other PDF is not under it: ${out}`;
	await drag(await mark("Y", true), await mark("X", true));
	if ((await arrows("Book")).length || (await guests("Book"))) return "a new mother in its own book leaves the old arrow in this one";
	if ((await arrows("Other")).length !== 1) return `one mother only: ${JSON.stringify(await arrows("Other"))}`;

	// Underlined in the window: in its own book.
	const n = (await file("Other")).highlights.length;
	await button("opc-reader-underline-button");
	const line = await page.evaluate(() => { const w = document.querySelector(".opc-reader-window-body").getBoundingClientRect(); const s = [...document.querySelectorAll(".opc-reader-window .opc-pdf-page[data-page='3'] .opc-pdf-text span")][4].getBoundingClientRect(); return { l: Math.max(w.left, s.left) + 10, y: s.top + s.height / 2 }; });
	await drag({ x: line.l, y: line.y }, { x: line.l + 120, y: line.y });
	if ((await file("Other")).highlights.length !== n + 1 || (await file("Book")).highlights.length !== 2) return "an underline in the window is not in its own book";
	await button("opc-reader-underline-button");
	await shot("2");

	// An entry of a third book (the drawer) dropped on a highlight.
	const dropped = await page.evaluate(() => window.reader.linkFromDrop([{ text: "- [[Third.pdf#page=2&selection=1,0,1,10|📖]] third words" }], "B"));
	await h.wait(250);
	const tb = `Third.pdf page=2&selection=1,0,1,10 > Book.pdf ${hl("B", 1, 5).anchor}`;
	if (!dropped) return "an entry of another book makes no arrow";
	for (const b of ["Book", "Third"]) if ((await arrows(b)).join() !== tb) return `dropped entry, in ${b}: ${JSON.stringify(await arrows(b))}`;
	if (!(await file("Third")).highlights.some((q) => !q.kind && q.text === "third words")) return "the place of the entry has no words in its own book";

	// Its highlight deleted: the arrow goes in the other book too.
	await page.evaluate(() => window.reader.deleteHighlights(["B"]));
	await h.wait(300);
	if ((await arrows("Third")).length || (await guests("Third"))) return "a deleted highlight leaves its arrow in the other book";

	// Back in its own book only.
	await page.evaluate(() => document.querySelector('.opc-reader-window [data-window="pin"]').click());
	await h.wait(300);
	if ((await page.$(".opc-reader-window")) || (await file("Other")).windows?.length !== 1) return "unpinned, the window does not go back to its own book";
}
