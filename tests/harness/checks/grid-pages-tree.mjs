export const id = "grid-pages-tree";
export const bug = "Grid pages, the map of grids (31 Dec 12:43): each level of child grids is drawn smaller, close to its mother, with a layout round her right side closer than the others, no grid over another and no connectors crossing; only the way to the grid in hand, level by level: a card with children opens their grid and frames it, a title goes back to the mother grid; the rest faded; connectors in the mother's color, tapped to the child and back, or hidden; a grid moved by hand keeps every size; a double tap still edits";
const spec = [{ id: "R", text: "Heart", x: 0, y: 0, width: 200, height: 70 }];
const edges = [];
const child = (m, k, color) => {
	spec.push({ id: k, text: `Card ${k}`, x: 0, y: spec.length * 100, width: 180, height: 70, color });
	edges.push({ id: `e-${k}`, fromNode: m, toNode: k });
};
["a", "b", "c", "d", "e"].forEach((a, i) => {
	child("R", a, String(i + 1));
	for (const b of ["1", "2", "3"].slice(0, 1 + (i % 3))) {
		child(a, a + b, String(i + 1));
		for (const c of ["x", "y", "z"].slice(0, 2 + (i % 2))) child(a + b, a + b + c);
	}
});
const upOf = (k) => (k === "R" ? null : k.length === 1 ? "R" : k.slice(0, -1));
export async function run(page) {
	const errors = [];
	page.on("pageerror", (e) => errors.push(e.message));
	const wait = (ms = 700) => page.waitForTimeout(ms);
	const shot = (n) => (process.env.SHOTS ? page.screenshot({ path: `${process.env.SHOTS}/tree-${n}.png` }) : null);
	const pick = async (c) => {
		await page.click(`[data-choice="${c}"]`, { timeout: 4000 });
		await wait();
	};
	const state = () =>
		page.evaluate(() => {
			const gp = window.gp;
			const grids = [...gp.placed].map(([id, p]) => {
				const el = gp.views.get(id).element();
				const r = el.getBoundingClientRect();
				return { id, x: p.x, y: p.y, r: p.x + p.w, b: p.y + p.h, s: p.s, sx: r.left, sy: r.top, sw: r.width, sh: r.height, faded: getComputedStyle(el).opacity < 0.9 };
			});
			const lines = [...document.querySelectorAll(".opc-gp-line")].map((l) => ({ to: l.dataset.to, color: getComputedStyle(l).stroke, faded: getComputedStyle(l).opacity < 0.9, w: parseFloat(l.style.strokeWidth), pts: Array.from({ length: 121 }, (_, i) => l.getPointAtLength((l.getTotalLength() * i) / 120)) }));
			const turn = (p, q, r) => (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);
			let cross = 0;
			lines.forEach((a, k) =>
				lines.slice(k + 1).forEach((b) => {
					for (let i = 1; i < 121; i++) for (let j = 1; j < 121; j++) if (turn(a.pts[i - 1], a.pts[i], b.pts[j - 1]) * turn(a.pts[i - 1], a.pts[i], b.pts[j]) < 0 && turn(b.pts[j - 1], b.pts[j], a.pts[i - 1]) * turn(b.pts[j - 1], b.pts[j], a.pts[i]) < 0) cross++;
				}),
			);
			return { zoom: gp.zoom, hand: gp.hand, cross, grids, lines: lines.map(({ pts, ...l }) => ({ ...l, mid: { x: pts[60].x, y: pts[60].y } })) };
		});
	const of = (s, id) => s.grids.find((g) => g.id === id);
	const ids = (s) => s.grids.map((g) => g.id).sort().join(" ");
	const over = (s) => {
		for (const [i, a] of s.grids.entries()) for (const b of s.grids.slice(i + 1)) if (Math.min(a.r, b.r) - Math.max(a.x, b.x) > 0.01 && Math.min(a.b, b.b) - Math.max(a.y, b.y) > 0.01) return `${a.id} over ${b.id}`;
		return s.cross ? `${s.cross} connectors cross` : "";
	};
	const sized = (s, k) => s.grids.find((g) => g.id !== "R" && Math.abs(g.s / of(s, upOf(g.id)).s - k) > 0.001);
	const room = (s) => (Math.max(...s.grids.map((g) => g.r)) - Math.min(...s.grids.map((g) => g.x))) * (Math.max(...s.grids.map((g) => g.b)) - Math.min(...s.grids.map((g) => g.y)));
	/** A press at the middle of an element, or at a place in it. */
	const tap = async (sel, dx = 0.5, dy = 0.5, times = 1) => {
		const at = await page.evaluate(([q, x, y]) => { const r = document.querySelector(q)?.getBoundingClientRect(); return r && [r.left + r.width * x, r.top + r.height * y]; }, [sel, dx, dy]);
		if (!at) throw new Error(`not there: ${sel}`);
		await page.mouse.click(at[0], at[1], { clickCount: times, delay: 20 });
		await wait(1100);
	};
	const title = (id) => tap(`.opc-toc[data-grid="${id}"] .opc-toc-head`, 0.3);
	const card = (id) => tap(`.opc-toc[data-grid="${upOf(id)}"] .opc-toc-cell[data-id="${id}"]`, 0.4, 0.8);
	const framed = (s, id) => {
		const g = of(s, id);
		return g.sx >= -1 && g.sy >= 0 && g.sx + g.sw <= 1201 && g.sy + g.sh <= 801 && (g.sw > 380 || g.sh > 250 || s.zoom * g.s > 1.3);
	};
	await page.addStyleTag({ content: ":root { --size-4-4: 16px; }" });
	await page.evaluate(([s, e]) => window.openGridPages(s, e, {}, null, { cells: "grid" }, true), [spec, edges]);
	await wait(1200);
	// 1. Smaller level by level, in their mother's color; as close as can be round her.
	let s = await state();
	await shot("open");
	const all = ids(s);
	if (s.grids.length !== 15) return `${s.grids.length} grids of 15`;
	if (over(s) || sized(s, 0.55)) return `opened: ${over(s)} ${sized(s, 0.55)?.id ?? ""}`;
	const [l1, l2] = [s.lines.find((l) => l.to === "a"), s.lines.find((l) => l.to === "a1")];
	if (!l1 || !l2 || l1.color === l2.color) return `connectors in their mother grid's color: ${l1?.color} ${l2?.color}`;
	const right = room(s);
	await page.click(".opc-gp-bar .opc-gp-flows");
	await pick("flow-around");
	s = await state();
	await shot("around");
	if (over(s)) return `round the right side: ${over(s)}`;
	if (room(s) > right * 0.95) return `round the right side should be closer together: ${room(s)} of ${right}`;
	if (s.grids.some((g) => g.id !== "R" && g.x < of(s, upOf(g.id)).x - 0.01)) return "a grid is past its mother's left side";
	await page.evaluate(() => { const i = document.querySelector('[data-choice="shrink"]'); i.value = "35"; i.dispatchEvent(new Event("change")); });
	await wait();
	s = await state();
	if (over(s) || sized(s, 0.35)) return `at 35%: ${over(s)} ${sized(s, 0.35)?.id ?? ""}`;
	// 2. Only the way to the grid in hand.
	await pick("trail-way");
	await page.click(".opc-gp-bar .opc-gp-flows");
	await wait();
	s = await state();
	if (ids(s) !== "R a b c d e") return `the first level: ${ids(s)}`;
	await card("c");
	s = await state();
	await shot("way");
	if (ids(s) !== "R a b c c1 c2 c3 d e" || s.hand !== "c") return `a tap on c: ${ids(s)}, in hand ${s.hand}`;
	if (over(s) || !framed(s, "c")) return `c opened: ${over(s) || `not framed ${JSON.stringify(of(s, "c"))}`}`;
	await card("c2");
	s = await state();
	if (s.hand !== "c2" || !framed(s, "c2")) return `a tap on c2: in hand ${s.hand}, ${JSON.stringify(of(s, "c2"))}`;
	await title("c2");
	s = await state();
	if (s.hand !== "c" || !framed(s, "c")) return `the title should go back to the mother grid: ${s.hand}`;
	await tap('.opc-toc[data-grid="c"] .opc-gp-dot[data-id="c3"]');
	await title("c3");
	await title("c");
	s = await state();
	if (s.hand !== "R" || ids(s) !== "R a b c d e") return `back at the first grid: ${s.hand}, ${ids(s)}`;
	// A sister of the mother: her own children come, the others go.
	await tap('.opc-toc[data-grid="b"] .opc-toc-cell[data-id="b1"]', 0.4, 0.8);
	s = await state();
	if (s.hand !== "b1" && s.hand !== "b") return `a tap in the grid of b: ${s.hand}`;
	// 3. Every grid, the rest faded.
	await page.evaluate(() => window.gp.changeMap({ trail: "all", fade: true }));
	await page.evaluate(() => window.gp.goTo("d"));
	await wait(1000);
	s = await state();
	await shot("fade");
	const clear = s.grids.filter((g) => !g.faded).map((g) => g.id).sort().join(" ");
	if (ids(s) !== all || clear !== "R d d1") return `not faded should be the way and the child grids of d: ${clear}`;
	if (s.lines.some((l) => l.faded === ["d", "d1"].includes(l.to))) return "the connectors fade with their grids";
	// 4. A connector goes to the child and back.
	const press = async (to) => {
		const at = await page.evaluate((k) => {
			const l = document.querySelector(`.opc-gp-line-touch[data-link="${k}"]`);
			const o = document.querySelector(".opc-gp-stage").getBoundingClientRect();
			for (let i = 1; i < 40; i++) {
				const p = l.getPointAtLength((l.getTotalLength() * i) / 40);
				if (document.elementFromPoint(o.left + p.x, o.top + p.y) === l) return [o.left + p.x, o.top + p.y];
			}
			return null;
		}, to);
		if (!at) return false;
		await page.mouse.click(at[0], at[1]);
		await wait(1000);
		return true;
	};
	if (!(await press("d1"))) return "the connector to d1 cannot be tapped";
	s = await state();
	if (s.hand !== "d1" || !framed(s, "d1")) return `a tap on the connector should go to d1: ${s.hand}`;
	if (!(await press("d1"))) return "the connector cannot be tapped from the child";
	s = await state();
	if (s.hand !== "d" || !framed(s, "d")) return `a second tap should come back to d: ${s.hand}`;
	await page.evaluate(() => window.gp.changeMap({ fade: false, links: false }));
	await wait();
	s = await state();
	if (s.lines.length || s.grids.some((g) => g.faded)) return "no connectors and nothing faded";
	if (await page.evaluate(() => !!window.rootData.gridPages?.map?.grids)) return "only looking kept places";
	// 5. Moved by hand: every grid keeps its size, also with another choice for the new ones.
	await page.evaluate(() => { window.gp.changeMap({ links: true }); window.gp.goTo("R"); });
	await wait(1000);
	const was = await state();
	const at = await page.evaluate(() => { const r = document.querySelector('.opc-toc[data-grid="a"] .opc-toc-head').getBoundingClientRect(); return [r.left + r.width * 0.3, r.top + r.height / 2]; });
	await page.mouse.move(...at);
	await page.mouse.down();
	await page.mouse.move(at[0] + 20, at[1] - 60, { steps: 6 });
	await page.mouse.up();
	await wait();
	await page.evaluate(() => window.gp.changeMap({ shrink: 80 }));
	await wait();
	s = await state();
	const other = s.grids.find((g) => Math.abs(g.s / of(was, g.id).s - 1) > 0.001 || (g.id !== "a" && Math.hypot(g.x - of(was, g.id).x, g.y - of(was, g.id).y) > 1));
	if (other) return `after a move by hand ${other.id} changed`;
	if (Math.abs(of(s, "a").y - of(was, "a").y) < 20) return "the grid did not move";
	// 6. A double tap still edits.
	await page.evaluate(() => window.gp.goTo("R"));
	await wait(1000);
	await tap('.opc-toc[data-grid="R"] .opc-toc-cell[data-id="a"]', 0.3, 0.3, 2);
	if (!(await page.$('.opc-toc[data-grid="R"] textarea'))) return "a double tap should edit the card";
	return errors.length ? `errors: ${errors.join("; ")}` : "";
}
