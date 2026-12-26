export const id = "zoom-grid-modes";
export const bug = "Zoom grid (23 Dec, session 12): sub-grids shown with a card's button (kept whatever the zoom, back to a card from the sub-grid or from inside it), all at once, with a tap, or small under the card's text past a line (third way); a level never arranged fills column by column when set, in the outline's order";
const spec = [
	{ id: "A", text: "Alpha", x: 0, y: 0, width: 160, height: 60 },
	{ id: "B", text: "Beta", x: 0, y: 100, width: 160, height: 60 },
	{ id: "C", text: "Gamma", x: 0, y: 200, width: 160, height: 60 },
	{ id: "A1", text: "One", x: 300, y: 0, width: 160, height: 60 },
	{ id: "A2", text: "Two", x: 300, y: 100, width: 160, height: 60 },
	{ id: "B1", text: "Bee one", x: 300, y: 400, width: 160, height: 60 },
];
const edges = [
	{ id: "e1", fromNode: "A", toNode: "A1" },
	{ id: "e2", fromNode: "A", toNode: "A2" },
	{ id: "e5", fromNode: "B", toNode: "B1" },
];
const base = { actualSize: true, groupLook: "frames", paint: "fill", reveal: "zoom", tap: false, order: "rows", per: 4 };
export async function run(page) {
	const open = (zg) =>
		page.evaluate(([spec, edges, zg]) => {
			window.grid?.destroy();
			window.openGrid("zoom", spec, edges, {}, { zoomGrid: zg });
		}, [spec, edges, zg]);
	const state = () =>
		page.evaluate(() => {
			const g = window.grid;
			return {
				level: g.level.parent,
				subs: [...document.querySelectorAll(".opc-zg-sub")].filter((b) => b.style.display !== "none").map((b) => b.dataset.id),
				pins: [...g.sheet.querySelectorAll(".opc-zg-pin")].map((b) => b.dataset.id),
				unpins: [...document.querySelectorAll(".opc-zg-unpin")].map((b) => b.dataset.id),
				lines: document.querySelectorAll(".opc-zg-line").length,
				all: !!document.querySelector(".opc-toc-zg-all"),
				mode: !!document.querySelector(".opc-toc-zg-options"),
			};
		});
	const wait = (ms) => page.waitForTimeout(ms);
	// 1. With the button: each card with children has one; pressed, its sub-grid shows at once (no zoom).
	await open({ ...base, reveal: "icon" });
	await wait(250);
	let s = await state();
	if (!s.mode) return "the zoom grid has no button to choose how sub-grids show";
	if (s.pins.sort().join() !== "A,B") return `cards with children should have the sub-grid button (A, B): ${s.pins.join()}`;
	await page.evaluate(() => document.querySelector('.opc-zg-pin[data-id="A"]').click());
	await wait(250);
	s = await state();
	if (s.subs.join() !== "A") return `the button did not show the card's sub-grid: ${JSON.stringify(s)}`;
	if (!s.unpins.includes("A")) return "a shown sub-grid has no way back to a card";
	// Zooming out and in keeps it.
	await page.evaluate(() => window.grid.zoomBy(0.7));
	await wait(250);
	if (!(await state()).subs.includes("A")) return "with the button, zooming out hid the sub-grid";
	await page.evaluate(() => document.querySelector('.opc-zg-unpin[data-id="A"]').click());
	await wait(250);
	s = await state();
	if (s.subs.length) return `back to a card did not hide the sub-grid: ${s.subs.join()}`;
	// All at once, and all back.
	await page.evaluate(() => document.querySelector(".opc-toc-zg-all").click());
	await wait(250);
	s = await state();
	if (s.subs.sort().join() !== "A,B") return `"show every sub-grid" missed some: ${s.subs.join()}`;
	await page.evaluate(() => document.querySelector(".opc-toc-zg-all").click());
	await wait(250);
	if ((await state()).subs.length) return "\"every card back to a card\" left sub-grids";
	// 2. A tap on a card (option): its sub-grid shows once no second tap follows.
	await open({ ...base, reveal: "icon", tap: true });
	await wait(250);
	await page.evaluate(() => {
		const el = document.querySelector('.opc-toc-card[data-id="B"]');
		const r = el.getBoundingClientRect();
		const o = { pointerId: 5, pointerType: "mouse", clientX: r.left + 20, clientY: r.top + 20, bubbles: true, button: 0, buttons: 1, isPrimary: true };
		el.dispatchEvent(new PointerEvent("pointerdown", o));
		el.dispatchEvent(new PointerEvent("pointerup", { ...o, buttons: 0 }));
	});
	await wait(700);
	if (!(await state()).subs.includes("B")) return "with the tap option, a tap on a card did not show its sub-grid";
	// 3. Inside a shown sub-grid (zoomed in), its bar has the way back to a card.
	for (let i = 0; i < 40 && (await state()).level !== "B"; i++) {
		await page.evaluate(() => {
			const b = document.querySelector('.opc-zg-sub[data-id="B"]');
			if (!b) return;
			const r = b.getBoundingClientRect();
			window.grid.zoomBy(1.15, { x: r.left + r.width / 2, y: r.top + r.height / 2 });
		});
		await wait(120);
	}
	if ((await state()).level !== "B") return "zooming into a sub-grid shown with the button did not go into it";
	const back = await page.$(".opc-toc > .opc-toc-clip .opc-zg-tocard");
	if (!back) return "inside the sub-grid there is no button back to its card";
	await back.click();
	await wait(300);
	s = await state();
	if (s.level !== "" || s.subs.includes("B")) return `back to a card from inside did not go up with B a card again: ${JSON.stringify(s)}`;
	// 4. Small under its text: zoomed in, the card keeps its text, a line, then the sub-grid.
	await open({ ...base, reveal: "inline" });
	await wait(250);
	for (let i = 0; i < 30 && !(await state()).subs.includes("A"); i++) {
		await page.evaluate(() => {
			const c = window.grid.sheet.querySelector('.opc-toc-card[data-id="A"]');
			const r = c.getBoundingClientRect();
			window.grid.zoomBy(1.15, { x: r.left + r.width / 2, y: r.top + r.height / 2 });
		});
		await wait(120);
	}
	const inl = await page.evaluate(() => {
		const card = window.grid.sheet.querySelector('.opc-toc-card[data-id="A"]');
		const kid = card?.firstElementChild;
		const box = document.querySelector('.opc-zg-sub[data-id="A"]')?.getBoundingClientRect();
		const line = document.querySelector(".opc-zg-line")?.getBoundingClientRect();
		const text = kid?.getBoundingClientRect();
		return { inline: card?.classList.contains("is-zg-inline"), hidden: kid ? getComputedStyle(kid).visibility : "", boxTop: box?.top, lineTop: line?.top, textBottom: text?.bottom, cardBottom: card?.getBoundingClientRect().bottom, boxBottom: box?.bottom };
	});
	if (!inl.inline) return `small under the text: the card does not hold its sub-grid that way: ${JSON.stringify(inl)}`;
	if (inl.hidden === "hidden") return "small under the text: the card's own text was hidden";
	if (!(inl.lineTop > 0) || !(inl.boxTop > inl.lineTop)) return `small under the text: no line between the text and the sub-grid: ${JSON.stringify(inl)}`;
	if (inl.boxBottom > inl.cardBottom + 1) return `small under the text: the sub-grid runs out of its card: ${JSON.stringify(inl)}`;
	// 5. Column by column (2 per column): Alpha over Beta, Gamma to the right; read in the outline's order.
	await open({ ...base, order: "columns", per: 2 });
	await wait(250);
	const col = await page.evaluate(() => {
		const r = (id) => window.grid.sheet.querySelector(`.opc-toc-card[data-id="${id}"]`).getBoundingClientRect();
		const a = r("A");
		const b = r("B");
		const c = r("C");
		return { aboveB: Math.abs(a.left - b.left) < 2 && b.top > a.top, cRight: c.left > a.left + 10 && Math.abs(c.top - a.top) < 40 };
	});
	if (!col.aboveB || !col.cRight) return `column by column did not fill top to bottom, then left to right: ${JSON.stringify(col)}`;
}
