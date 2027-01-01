import { makePdfOf } from "../lib/pdf.mjs";

export const id = "reader-flow";
export const bug = "Reflow in the reader (29 Dec): titles, paragraphs and figures keep their order, highlights, areas, arrows and squares are the same places in both views, the place read stays, nothing is written, and the printed pages come back exactly as they were";

const line = (s, x, y, size = 11, font = "F1") => `BT /${font} ${size} Tf 1 0 0 1 ${x} ${y} Tm (${s}) Tj ET `;
const FULL = "words that go from the left margin of this page to the right one and so fill the whole";
const pageOf = (n) => [
	line(`Chapter ${n}`, 60, 730, 20, "F2"),
	line(`First ${n} ${FULL}`, 60, 700), line(`second ${FULL} obstruc-`, 60, 686), line("tion ends here.", 60, 672),
	line(`Under it ${n} ${FULL}`, 60, 650), line("this one ends too.", 60, 636),
	"0.4 0.6 0.9 rg 100 480 140 110 re f 0 g 2 w 240 535 m 330 535 l S 330 490 90 90 re S ", line("Ureter", 350, 530),
	line(`After the figure ${n} ${FULL}`, 60, 450), line("is the last paragraph.", 60, 436),
].join("");

export async function run(page, h) {
	const pdf = makePdfOf([1, 2, 3, 4, 5, 6].map(pageOf));
	const saved = { version: 1, highlights: [
		{ id: "m", anchor: "page=2&selection=2,7,3,15", color: "#ffd43b", text: "x", at: 1 },
		{ id: "k", anchor: "page=2&selection=8,0,8,9", color: "#8ce99a", text: "y", at: 2, parent: "m", style: "underline", width: 5 },
		{ id: "f", anchor: "page=2&rect=95,475,425,595", color: "#74c0fc", text: "", at: 3 },
		{ id: "s", anchor: "page=2&relay=500,560", color: "#ffd43b", text: "", at: 4, parent: "k", kind: "relay" },
	] };
	await page.evaluate(([b, s]) => window.openReader(b, {}, s), [pdf, saved]);
	await page.waitForFunction(() => window.reader.surface.pages[1].drawn, null, { timeout: 8000 });
	await page.evaluate(() => (window.reader.setMode("arrow"), window.reader.surface.goTo("page=2&selection=2,7,3,15")));
	const drawn = (flow) => page.waitForFunction((f) => { const s = window.reader.surface; return s.flowing === f && s.pages[1].drawn; }, flow, { timeout: 8000 }).then(() => h.wait(250));
	await drawn(false);
	const look = () => page.evaluate(() => {
		const s = window.reader.surface;
		const p = s.pages[1];
		const items = p.items.map((i) => i.str);
		return { items, words: s.textOf("page=2&selection=2,7,3,15"), boxes: p.boxes.map((b) => ({ ...b })), hits: s.arrowHits.length, squares: s.squareBoxes.length, size: [p.el.offsetWidth, p.el.offsetHeight], style: p.el.getAttribute("style"), top: s.position() };
	});
	const before = await look();
	if (!before.items[3]?.startsWith("second")) return `the test's PDF reads otherwise: ${JSON.stringify(before.items)}`;
	const topOf = () => page.evaluate(() => { const s = window.reader.surface; const r = s.topWord(); const w = window.kept ??= r; return Math.round(s.pages[w.n - 1].spans[w.i].getBoundingClientRect().top); });
	const top0 = await topOf();
	await page.click(".opc-reader-flow-button");
	await drawn(true);
	if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/reader-flow.png` });
	const top1 = await topOf();
	if (Math.abs(top1 - top0) > 6) return `the place read moved: ${top0} to ${top1}`;
	const flow = await look();
	const built = await page.evaluate(() => Array.from(window.reader.surface.pages[1].textEl.children).filter((e) => !e.matches(".opc-flow-number, span")).map((e) => `${e.className.split(" ")[0].slice(9)}:${e.textContent.slice(0, 9)}`));
	const want = ["title:Chapter 2", "text:First 2 w", "text:Under it ", "figure:Ureter", "text:After the"];
	if (built.join("|") !== want.join("|")) return `the page is read as ${built.join(" | ")}`;
	if (flow.words !== before.words) return "a highlight has other words";
	for (const k of ["m", "k", "f"]) if (!flow.boxes.some((b) => b.key === k && b.w > 5)) return `highlight ${k} is not drawn on the flowing text`;
	if (flow.hits !== before.hits || !flow.hits || flow.squares !== 1) return `arrows ${before.hits} then ${flow.hits}, squares ${flow.squares}`;
	// The mark lies on its words, the area on the figure.
	const off = await page.evaluate(() => {
		const s = window.reader.surface;
		const p = s.pages[1];
		const r = s.selRects(p, [8, 0, 8, 9])[0];
		const at = s.highlightAt(r.left + r.width / 2, r.top + r.height / 2);
		const f = p.figures[0].el.getBoundingClientRect();
		const a = s.rectsOf("f")[0];
		const area = s.areaAnchor({ left: f.left + 2, top: f.top + 2, right: f.right - 2, bottom: f.bottom - 2 });
		const q = s.squareBoxes[0].box;
		const o = s.pagesEl.getBoundingClientRect();
		return { at, a: [a.left - f.left, a.right - f.right, a.top - f.top, a.bottom - f.bottom].map(Math.round), area, square: s.pointAnchor(o.left + q.x + q.w / 2, o.top + q.y + q.h / 2) };
	});
	if (off.at !== "k") return `the highlight under the word is ${off.at}`;
	if (off.a.some((v) => Math.abs(v) > 12)) return `the area is not on its figure: ${off.a}`;
	const rect = /rect=(-?\d+),(-?\d+),(-?\d+),(-?\d+)/.exec(off.area ?? "")?.slice(1).map(Number);
	if (!rect || Math.abs(rect[0] - 98) > 8 || Math.abs(rect[1] - 478) > 8 || Math.abs(rect[2] - 421) > 8 || Math.abs(rect[3] - 592) > 8) return `the figure picked is ${off.area}`;
	// The highlighter over flowing words gives the place the printed page would.
	const ends = await page.evaluate(() => {
		window.reader.setMode("mark");
		const s = window.reader.surface;
		const p = s.pages[1];
		const a = s.selRects(p, [5, 0, 5, 1])[0];
		const b = s.selRects(p, [6, 14, 6, 17]).at(-1);
		return [a.left + 1, a.top + a.height / 2, b.right - 1, b.top + b.height / 2];
	});
	await page.mouse.move(ends[0], ends[1]);
	await page.mouse.down();
	await page.mouse.move((ends[0] + ends[2]) / 2, (ends[1] + ends[3]) / 2, { steps: 4 });
	await page.mouse.move(ends[2], ends[3], { steps: 4 });
	await page.mouse.up();
	await h.wait(150);
	const made = await page.evaluate(() => window.reader.store.all().at(-1));
	if (made.anchor !== "page=2&selection=5,0,6,18" && made.anchor !== "page=2&selection=5,0,6,17") return `the highlighter made ${made.anchor}`;
	if (/\u00ad/.test(made.text)) return "a soft hyphen went into the quote";
	await page.evaluate(() => (window.reader.undoHighlight(), window.reader.setMode("arrow")));
	// Larger letters, a narrow view: nothing sticks out, the place stays.
	const wide = await page.evaluate(async () => {
		const r = window.reader;
		r.contentEl.style.width = "390px";
		await r.ctx.updateSettings({ flow: { ...r.ctx.settings.flow, size: 100 } });
		await new Promise((ok) => setTimeout(ok, 900));
		const el = r.surface.el;
		const out = [el.scrollWidth - el.clientWidth, r.surface.pages[1].drawn];
		r.contentEl.style.width = "";
		return out;
	});
	if (wide[0] > 1) return `flowing text sticks out by ${wide[0]} px in a narrow view`;
	// The text's panel (1 Jan): + goes on tap after tap, up to 100, and the number beside it follows; it stopped one step after 18.
	const panel = await page.evaluate(async () => {
		const r = window.reader;
		await r.ctx.updateSettings({ flow: { ...r.ctx.settings.flow, size: 18 } });
		r.toggleLook(r.contentEl);
		const tap = async (n, i) => { for (let k = 0; k < n; k++) { document.querySelectorAll(".opc-reader-look-row")[0].querySelectorAll("button")[i].click(); await new Promise((ok) => setTimeout(ok, 5)); } return [r.ctx.settings.flow.size, Number(document.querySelector(".opc-reader-look-value").textContent)]; };
		const out = [await tap(4, 1), await tap(60, 1), await tap(80, 0)];
		r.toggleLook(r.contentEl);
		await r.ctx.updateSettings({ flow: { ...r.ctx.settings.flow, size: 26 } });
		return out;
	});
	if (panel[0][0] < 22 || panel[1][0] !== 100 || panel[2][0] !== 10 || panel.some(([a, b]) => a !== b)) return `the size of the flowing text from its panel (set, shown): ${JSON.stringify(panel)}`;
	await h.wait(500);
	const writes = await page.evaluate(() => window.readerWrites.length);
	// And back.
	await page.click(".opc-reader-flow-button");
	await drawn(false);
	await page.evaluate(() => window.reader.surface.goTo("page=2&selection=2,7,3,15"));
	await h.wait(400);
	const after = await look();
	if ((await page.evaluate(() => window.readerWrites.length)) !== writes) return "changing the view wrote in the highlights' file";
	for (const k of ["items", "words", "hits", "squares", "size", "style"]) if (JSON.stringify(after[k]) !== JSON.stringify(before[k])) return `back on the printed page, ${k} differ: ${JSON.stringify(before[k]).slice(0, 150)} / ${JSON.stringify(after[k]).slice(0, 150)}`;
	if (after.boxes.length !== before.boxes.length || after.boxes.some((b, i) => ["x", "y", "w", "h"].some((q) => Math.abs(b[q] - before.boxes[i][q]) > 0.6))) return "back on the printed page, highlights lie elsewhere";
	const own = await page.evaluate(() => window.reader.store.all().map((x) => [x.id, x.anchor, x.parent ?? ""].join()));
	if (own.join("|") !== saved.highlights.map((x) => [x.id, x.anchor, x.parent ?? ""].join()).join("|")) return "highlights or arrows changed";
	return null;
}
