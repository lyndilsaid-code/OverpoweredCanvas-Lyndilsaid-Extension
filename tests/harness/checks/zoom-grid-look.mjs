export const id = "zoom-grid-look";
export const bug = "Zoom grid (23 Dec, session 10): a new grid beside the classic one, with the same cards and groups, drawn as a table (a line between all cards, a colored outline inside it for groups), cards at their real size by default, groups shown by their cards' color (background or text) when chosen; the classic grid keeps its look";
const spec = [
	{ id: "A", text: "Alpha", x: 0, y: 0, width: 160, height: 60 },
	{ id: "B", text: "Beta", x: 0, y: 100, width: 160, height: 60 },
	{ id: "C", text: "Gamma", x: 0, y: 200, width: 160, height: 60 },
	{ id: "D", text: "Delta", x: 0, y: 300, width: 160, height: 60 },
];
const arrangement = { "page:": { rows: [[{ id: "g1", color: "#1971c2", colorSet: true, tree: { dir: "row", items: ["A", "B"] } }, { id: "C", tree: "C" }], [{ id: "D", tree: "D" }]] } };
export async function run(page) {
	const open = (kind, patch = {}) =>
		page.evaluate(
			([kind, spec, arrangement, patch]) => {
				window.grid?.destroy();
				window.openGrid(kind, spec, [], arrangement, patch);
			},
			[kind, spec, arrangement, patch],
		);
	const look = () =>
		page.evaluate(() => {
			const el = document.querySelector(".opc-toc");
			const cell = (id) => el.querySelector(`.opc-toc-cell[data-id="${id}"]`);
			const st = (e) => (e ? getComputedStyle(e) : null);
			const a = cell("A");
			const g = el.querySelector(".opc-toc-block.is-group");
			return {
				zoom: el.classList.contains("is-zoom-grid"),
				cells: [...el.querySelectorAll(".opc-toc-cell")].map((c) => c.dataset.id),
				cellBorder: st(a)?.borderTopWidth,
				rowGap: st(el.querySelector(".opc-toc-row"))?.columnGap,
				groupBorder: st(g)?.borderTopColor,
				groupPad: st(g)?.paddingLeft,
				fill: st(a)?.backgroundColor,
				textColor: st(a?.querySelector(".opc-toc-card"))?.color,
				actual: !!a?.querySelector(".opc-toc-card.is-actual"),
				cascade: !!el.querySelector(".opc-toc-cascade"),
				lookButton: !!el.querySelector(".opc-toc-look"),
			};
		});
	// 1. The classic grid keeps its look.
	await open("classic");
	await page.waitForTimeout(300);
	const classic = await look();
	if (classic.zoom || classic.cells.join() !== "A,B,C,D") return `the classic grid did not show the cards: ${JSON.stringify(classic)}`;
	if (classic.cellBorder !== "0px" || classic.rowGap === "0px") return `the classic grid's look changed: ${JSON.stringify(classic)}`;
	// 2. The zoom grid: the same cards, as a table, real size, the group's color outline, its own look button, no cascade.
	await open("zoom");
	await page.waitForTimeout(300);
	const z = await look();
	if (!z.zoom || z.cells.join() !== "A,B,C,D") return `the zoom grid did not show the same cards: ${JSON.stringify(z)}`;
	if (z.cellBorder !== "1px" || z.rowGap !== "0px") return `the zoom grid is not drawn as a table: ${JSON.stringify(z)}`;
	if (!z.actual) return "the zoom grid does not show cards at their real size by default";
	if (z.groupBorder !== "rgb(25, 113, 194)" || z.groupPad !== "0px") return `the group's colored outline is not inside the table: ${JSON.stringify(z)}`;
	if (!z.lookButton || z.cascade) return `the zoom grid's own buttons are wrong: ${JSON.stringify(z)}`;
	// 3. Groups by color: on the background, then on the text.
	await page.evaluate(() => {
		window.gridOpts.zoomGrid = { actualSize: true, groupLook: "colors", paint: "fill" };
		window.grid.refresh();
	});
	await page.waitForTimeout(300);
	const f = await look();
	if (f.groupBorder !== "rgb(0, 0, 0)" && f.groupBorder !== "rgba(0, 0, 0, 0)" && !/^rgb\(\d+, \d+, \d+\)$/.test(f.groupBorder ?? "")) return `bad group border: ${f.groupBorder}`;
	const pad = await page.evaluate(() => getComputedStyle(document.querySelector(".opc-toc-block.is-group")).borderTopStyle);
	if (pad !== "none") return `groups by color still have an outline: ${pad}`;
	if (!f.fill || /^rgba?\(255, 255, 255|^rgba\(0, 0, 0, 0\)/.test(f.fill)) return `the group's cards are not colored: ${f.fill}`;
	const other = await page.evaluate(() => getComputedStyle(document.querySelector('.opc-toc-cell[data-id="C"]')).backgroundColor);
	if (other === f.fill) return "a card outside the group got the group's color";
	await page.evaluate(() => {
		window.gridOpts.zoomGrid = { actualSize: true, groupLook: "colors", paint: "text" };
		window.grid.refresh();
	});
	await page.waitForTimeout(300);
	const tx = await look();
	if (tx.textColor !== "rgb(25, 113, 194)") return `with color on the text, the group's cards' text is not its color: ${tx.textColor}`;
	// 4. The look button offers the choices, and a choice is kept in the options.
	await page.evaluate(() => document.querySelector(".opc-toc-look").click());
	await page.waitForTimeout(100);
	const items = await page.evaluate(() => window.menuLog);
	// Four looks, then (session 11) real size or set width.
	if (!items || items.filter((x) => x !== "---").length !== 6) return `the look button does not offer the six choices: ${JSON.stringify(items)}`;
	await page.evaluate(() => window.lastMenu.click(window.lastMenu.items[0].title));
	if (await page.evaluate(() => window.gridOpts.zoomGrid?.groupLook) !== "frames") return "choosing Groups with their outline was not kept";
	await page.evaluate(() => document.querySelector(".opc-toc-look").click());
	await page.waitForTimeout(100);
	await page.evaluate(() => window.lastMenu.click(window.lastMenu.items.filter((i) => !i.sep).at(-1).title));
	if (await page.evaluate(() => window.gridOpts.zoomGrid?.actualSize) !== false) return "choosing cards as wide as set was not kept";
	return "";
}
