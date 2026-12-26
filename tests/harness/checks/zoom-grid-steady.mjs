export const id = "zoom-grid-steady";
export const bug = "Zoom grid (26 Dec): the arrow into a card was covered by the card or its sub-grid; going into a sub-grid or back up changed the cards' sizes and gave the sub-grid thicker borders than the grid holding it; levels changed (with a stutter) while the fingers moved. New: every card opens past one zoom, sub-grids at real size";
const spec = [];
const edges = [];
const add = (id, parent, i) => {
	spec.push({ id, text: `${id} calcium stones form when urine holds too much`, x: 0, y: spec.length * 120, width: 160 + (i % 3) * 60, height: 80 + (i % 2) * 30 });
	if (parent) edges.push({ id: `e${id}`, fromNode: parent, toNode: id });
};
for (let a = 0; a < 4; a++) {
	add(`A${a}`, "", a);
	for (let b = 0; b < 4; b++) {
		add(`A${a}B${b}`, `A${a}`, b);
		for (let c = 0; c < 3; c++) add(`A${a}B${b}C${c}`, `A${a}B${b}`, c);
	}
}
const base = { actualSize: true, groupLook: "frames", paint: "fill", reveal: "zoom", tap: false, order: "rows", per: 4 };
export async function run(page) {
	const wait = (ms) => page.waitForTimeout(ms);
	const open = async (zg) => {
		await page.evaluate(([spec, edges, zg]) => {
			window.grid?.destroy();
			window.openGrid("zoom", spec, edges, {}, { zoomGrid: zg });
		}, [spec, edges, zg]);
		await wait(250);
	};
	const zoomAt = (id, f) =>
		page.evaluate(([id, f]) => {
			const v = window.grid.el.getBoundingClientRect();
			const c = id && [...document.querySelectorAll(`.opc-toc-card[data-id="${id}"]`)].at(-1)?.getBoundingClientRect();
			window.grid.zoomBy(f, c ? { x: c.left + c.width / 2, y: c.top + c.height / 2 } : { x: v.left + v.width / 2, y: v.top + v.height / 2 });
		}, [id, f]);
	/** Width on screen of a card (wherever it is drawn), and the thickness on screen of the lines around cells. */
	const look = () =>
		page.evaluate(() => {
			const width = (id) => document.querySelector(`.opc-toc-card[data-id="${id}"]`)?.getBoundingClientRect().width ?? 0;
			const line = (id) => {
				const c = document.querySelector(`.opc-toc-cell[data-id="${id}"]`);
				return c ? (parseFloat(getComputedStyle(c).borderTopWidth) * c.getBoundingClientRect().width) / c.offsetWidth : 0;
			};
			const covered = [...document.querySelectorAll(".opc-toc-open")].filter((b) => {
				const r = b.getBoundingClientRect();
				const [x, y] = [r.left + r.width / 2, r.top + r.height / 2];
				const v = window.grid.el.getBoundingClientRect();
				if (x < v.left || x > v.right || y < v.top + 60 || y > v.bottom - 60 || r.width < 4) return false;
				const top = document.elementFromPoint(x, y);
				return !(b === top || b.contains(top) || top?.closest(".opc-toc-controls"));
			});
			return { level: window.grid.level.parent, shown: [...window.grid.zgShown], w: [width("A1"), width("A0B1")], inner: line("A0B1"), outer: line("A1"), covered: covered.length };
		});
	// 1. In and back up: every card keeps its size on screen, lines inside are never thicker, arrows are never covered.
	await open(base);
	let total = 1;
	const first = [0, 0];
	const seen = new Set();
	const steps = [...Array(26).fill(1.12), ...Array(30).fill(1 / 1.12)];
	for (const f of steps) {
		await zoomAt(f > 1 ? "A0" : "", f);
		total *= f;
		await wait(110);
		const s = await look();
		seen.add(s.level);
		if (s.covered) return `${s.covered} arrows into cards are covered (level "${s.level}")`;
		for (const i of [0, 1]) {
			if (!s.w[i]) continue;
			const k = s.w[i] / total;
			if (!first[i]) first[i] = k;
			else if (Math.abs(k / first[i] - 1) > 0.03) return `${["a card", "a card of the sub-grid"][i]} changed size on its own (x${(k / first[i]).toFixed(2)}) at level "${s.level}"`;
		}
		if (s.inner && s.outer && s.inner > s.outer * 1.01) return `the sub-grid's lines (${s.inner.toFixed(1)}) are thicker than those of the grid holding it (${s.outer.toFixed(1)})`;
	}
	if (!seen.has("A0") || !seen.has("")) return `never went into the sub-grid and back: ${[...seen].join()}`;
	// 2. While the view moves the level does not change; it does once it stops.
	await open(base);
	for (let i = 0; i < 12 && !(await look()).shown.includes("A0"); i++) {
		await zoomAt("A0", 1.2);
		await wait(110);
	}
	await page.evaluate(() => (window.grid.zgWheelAt = performance.now() + 100000));
	for (let i = 0; i < 4; i++) {
		await zoomAt("A0", 1.15);
		await wait(80);
	}
	let share = await page.evaluate(() => document.querySelector('.opc-zg-sub[data-id="A0"]')?.getBoundingClientRect().width / window.grid.el.offsetWidth);
	for (let i = 0; i < 8 && share < 1; i++) {
		await zoomAt("A0", 1.15);
		await wait(80);
		share = await page.evaluate(() => (document.querySelector('.opc-zg-sub[data-id="A0"]')?.getBoundingClientRect().width ?? 9e9) / window.grid.el.offsetWidth);
	}
	if ((await look()).level !== "") return "the level changed while the view was moving";
	await page.evaluate(() => (window.grid.zgWheelAt = 0));
	await wait(250);
	if ((await look()).level !== "A0") return "the level did not change once the view stopped";
	// 3. Every card past one zoom: none before it, all after.
	await open({ ...base, when: "all", threshold: 1.2 });
	await zoomAt("", 1.1);
	await wait(150);
	if ((await look()).shown.length) return "cards opened before the general zoom";
	await zoomAt("", 1.15);
	await wait(300);
	const all = (await look()).shown.sort().join();
	if (all !== "A0,A1,A2,A3") return `past the general zoom not every card opened: ${all}`;
	// 4. Real size: the cards inside are at the scale of the others.
	await open({ ...base, when: "all", threshold: 1, subSize: "real" });
	await zoomAt("", 1.02);
	await wait(300);
	const real = await page.evaluate(() => {
		const k = (sel) => {
			const c = document.querySelector(sel);
			return c ? c.getBoundingClientRect().width / c.offsetWidth : 0;
		};
		const sub = document.querySelector('.opc-zg-sub[data-id="A0"]').getBoundingClientRect();
		const card = window.grid.sheet.querySelector('.opc-toc-card[data-id="A0"]').getBoundingClientRect();
		return { in: k('.opc-zg-sub .opc-toc-card[data-id="A0B1"]'), out: window.grid.view.zoom, holds: sub.left >= card.left - 1 && sub.right <= card.right + 1 && sub.bottom <= card.bottom + 1 };
	});
	if (Math.abs(real.in / real.out - 1) > 0.01) return `at real size the cards inside have another scale: ${JSON.stringify(real)}`;
	if (!real.holds) return "at real size the card does not grow to hold its sub-grid";
	return "";
}
