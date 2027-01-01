import { makePdf } from "../lib/pdf.mjs";

export const id = "reader-panel-views";
export const bug = "The universal panel (31 Dec 15:57): what a tab shows (a map in the columns on one of its pages, a plain canvas, a note) saved with its view, place and zoom, opened again just so in a panel beside the PDF windows, also from the reader's list; the tab's own place untouched; folders and sub-folders, names, moving by drag and by menu; a view that cannot open says so";

export async function run(page, h) {
	const saved = { version: 1, highlights: [], windows: [{ id: "v1", page: 2, x: 60, y: 760, scale: 1, left: 100, top: 120, w: 300, h: 200, open: false }] };
	await page.evaluate(([b, s]) => { window.withTabs(["Heart.canvas", "Notes/Drugs.md"]); return window.openReader(b, {}, s); }, [makePdf(6, 14), saved]);
	await h.wait(600);
	await page.evaluate(() => { window.reader.contentEl.style.visibility = "hidden"; window.openOutside().toggle(); });
	await h.wait(300);
	const O = ".opc-reader-outside";
	const click = async (sel, wait = 200) => {
		if (!(await page.evaluate((s) => { const e = document.querySelector(s); e?.click(); return !!e; }, sel))) throw new Error(`no ${sel}`);
		await h.wait(wait);
	};
	const kept = () => page.evaluate(() => JSON.parse(JSON.stringify(window.readerSettings.windowsKept)));
	const rows = (o = O) => page.$$eval(`${o} .opc-reader-window-row`, (l) => l.map((e) => "-".repeat(Number(e.style.getPropertyValue("--depth"))) + e.querySelector(".opc-reader-box-text").textContent));
	const panel = () => page.evaluate(() => { const l = window.panelLeaves(); const v = l[0]?.view; const c = v?.canvas; return { n: l.length, type: v?.getViewType(), file: v?.file?.path, eph: l[0]?.eph, ...(c ? { x: c.tx, y: c.ty, zoom: c.tZoom, page: window.pageOf.get(c) ?? "", columns: window.columns.get(c) ?? null, seen: window.seen.includes(c), own: window.inPanel(c) } : {}) }; });
	const shot = async (n) => process.env.SHOTS && (await page.screenshot({ path: `${process.env.SHOTS}/views-${n}.png` }));

	// Nothing open: said, nothing saved.
	await click('[data-window="keep"]');
	if ((await kept()).length) return "a view was saved though no file is open";

	// A map in the columns, on a page.
	await page.evaluate(async () => {
		const l = window.ws.getLeaf();
		await l.setViewState({ type: "canvas", state: { file: "Heart.canvas" } });
		await new Promise((r) => setTimeout(r, 350));
		const c = l.view.canvas;
		Object.assign(c, { tx: 120, ty: -40, tZoom: -1 });
		window.pageOf.set(c, "p2");
		window.columns.set(c, { card: "n", zoom: 1.5 });
	});
	await click('[data-window="keep"]', 1100);
	const one = await kept();
	if (one.length !== 1 || !one[0].open && one[0].view?.file !== "Heart.canvas") return `saved: ${JSON.stringify(one)}`;
	const A = one[0].id;
	const p1 = await panel();
	if (p1.n !== 1 || p1.x !== 120 || p1.y !== -40 || p1.zoom !== -1 || p1.page !== "p2" || p1.columns?.card !== "n" || p1.columns?.zoom !== 1.5) return `the panel shows another view: ${JSON.stringify(p1)}`;
	if (!p1.seen || !p1.own) return `the plugin does not know the panel's canvas: ${JSON.stringify(p1)}`;
	const name = (await rows()).find((r) => r.includes("Heart"));
	if (name !== "Heart · Column view") return `its name: ${name}`;
	const box = await page.evaluate(() => { const b = document.querySelector(".opc-reader-window-body").getBoundingClientRect(), l = document.querySelector(".opc-reader-window-body .workspace-leaf > *").getBoundingClientRect(); return [b.width - l.width, b.height - l.height]; });
	if (box.some((d) => Math.abs(d) > 2)) return `the view does not fill the panel: ${box}`;
	await shot("columns");

	// Moved inside: kept. Out of its view, or on another file: the saved one stays.
	await page.evaluate(() => { const c = window.panelLeaves()[0].view.canvas; window.columns.set(c, { card: "m", zoom: 2 }); });
	await h.wait(2300);
	if ((await kept())[0].view.spot.modes[0].state.card !== "m") return "what was moved in the panel is not kept";
	await page.evaluate(() => window.columns.delete(window.panelLeaves()[0].view.canvas));
	await h.wait(2300);
	if (!(await kept())[0].view.spot.modes) return "leaving the columns in the panel changed the saved view";
	if ((await page.evaluate(() => window.columns.get(window.tabs[0].view.canvas)?.card)) !== "n") return "the tab moved with the panel";

	// A note takes its turn; back to the map, in its view again.
	await page.evaluate(async () => { const l = window.ws.getLeaf(); await l.setViewState({ type: "markdown", state: { file: "Notes/Drugs.md", mode: "source" } }, { scroll: 42 }); });
	await click('[data-window="keep"]', 700);
	const p2 = await panel();
	if (p2.n !== 1 || p2.type !== "markdown" || p2.eph.scroll !== 42 || p2.eph.focus) return `the note: ${JSON.stringify(p2)}`;
	const B = (await kept()).find((w) => w.view.type === "markdown").id;
	const row = (i) => `.opc-reader-window-row[data-id="${i}"]`;
	await click(`${O} ${row(A)}`, 1100);
	const p3 = await panel();
	if (p3.n !== 1 || p3.columns?.card !== "m" || p3.page !== "p2") return `back to the map: ${JSON.stringify(p3)}`;
	if (await page.evaluate(() => window.seen.length !== 2)) return "a closed panel's canvas is still followed";
	// Then a page of the PDF, in the same panel's place.
	await click(`${O} ${row("v1")}`, 900);
	if ((await panel()).n || (await page.$$(`${O} .opc-reader-window .opc-pdf-pages`)).length !== 1) return "the PDF window does not take its turn after a view";
	await click(`${O} ${row(A)}`, 1100);

	// Folded away to the side (1 Jan): a small tab, that brings it back as it was.
	const W = `${O} .opc-reader-window`;
	const where = () => page.evaluate((w) => { const e = [...document.querySelectorAll(w)].find((x) => x.querySelector(".workspace-leaf")); const r = e?.getBoundingClientRect(); const t = document.querySelector(".opc-reader-window-tab")?.getBoundingClientRect(); return { w: Math.round(r?.width ?? 0), l: Math.round(r?.left ?? 0), tab: t ? { w: t.width, side: Math.min(t.left, innerWidth - t.right) } : null }; }, W);
	const open = await where();
	await click('[data-window="tuck"]');
	const away = await where();
	if (away.w || !away.tab || away.tab.w > 44 || Math.abs(away.tab.side) > 2) return `folded away: ${JSON.stringify(away)}`;
	await shot("tucked");
	await click(".opc-reader-window-tab", 400);
	const again = await where();
	if (again.tab || again.w !== open.w || again.l !== open.l) return `brought back: ${JSON.stringify([open, again])}`;

	// Folders: a new one, one inside, names.
	const ask = async (text) => { await page.evaluate((v) => window.lastModal.onSubmit(v), text); await h.wait(80); };
	const pick = async (sel, title) => { await click(`${sel} [aria-label="Rename, move to a folder"]`, 60); await page.evaluate((t) => { if (!window.lastMenu.click(t)) throw new Error(`no ${t} in ${JSON.stringify(window.menuLog)}`); }, title); await h.wait(80); };
	await click('[data-window="folder"]');
	await ask("Cardiology");
	const F = ".opc-reader-window-row[data-folder]";
	await pick(F, "New folder inside");
	await ask("Drugs");
	await pick(row(B), "Move to “Cardiology / Drugs”");
	await pick(row(A), "Rename");
	await ask("The map");
	let r = await rows();
	if (r.join("|") !== "Cardiology|-Drugs|--Drugs|Book · page 2|The map" && r.join("|") !== "Cardiology|-Drugs|--Drugs|Book · p. 2|The map") return `folders: ${JSON.stringify(r)}`;
	// Dragged into the folder, then above the other in the top level.
	const send = (type, x, y) => page.evaluate(([type, x, y]) => (document.elementFromPoint(x, y) ?? document.body).dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 7, pointerType: "touch", isPrimary: true, clientX: x, clientY: y, button: 0 })), [type, x, y]);
	const drag = async (from, to, at) => {
		const [a, b] = await page.evaluate(([f, t, at]) => { const g = document.querySelector(`${f} .opc-reader-window-grip`).getBoundingClientRect(), q = document.querySelector(t).getBoundingClientRect(); return [[g.x + g.width / 2, g.y + g.height / 2], [g.x + g.width / 2, q.y + q.height * at]]; }, [from, to, at]);
		await send("pointerdown", ...a);
		for (let i = 1; i <= 5; i++) await send("pointermove", a[0], a[1] + ((b[1] - a[1]) * i) / 5);
		if (at === 0.6) await shot("drag");
		await send("pointerup", ...b);
		await h.wait(80);
	};
	await drag(row(A), row("v1"), 0.2);
	r = await rows();
	if (r[3] !== "The map") return `dragged above: ${JSON.stringify(r)}`;
	await drag(row(A), F, 0.6);
	r = await rows();
	if (r.slice(0, 4).join("|") !== "Cardiology|-Drugs|--Drugs|-The map") return `dragged into the folder: ${JSON.stringify(r)}`;
	// Folded, and the same in the reader's own list.
	await click(F);
	if ((await rows()).length !== 2) return "a folded folder shows what is in it";
	await click(F);
	await shot("folders");
	await page.evaluate(() => { window.outside.toggle(); window.reader.contentEl.style.visibility = ""; window.reader.changeWindowList({ open: true }); });
	await h.wait(300);
	const R = "#wrap";
	const inReader = await rows("body");
	if (!inReader.includes("-The map")) return `the reader's list: ${JSON.stringify(inReader)}`;
	await page.evaluate(() => { window.leafBroken = true; });
	await page.evaluate((i) => [...document.querySelectorAll(`.opc-reader-window-row[data-id="${i}"]`)].pop().click(), B);
	await h.wait(500);
	const said = await page.evaluate(() => (window.notices ?? []).pop());
	if (!said?.includes("Drugs")) return `a view that cannot open says nothing: ${said}`;
	if ((await kept()).find((w) => w.id === B).open) return "a view that cannot open stays open";
	return "";
}
