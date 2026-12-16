export const id = "schema-auto-1216";
export const bug = "Schema automatic mode (16 Dec): the box is born when a card is put on another, follows the cards (steps, shrinks), its border opens the presets menu; symbols dragged from the bar take the look of their level";

const center = async (page, sel) => {
	const el = await page.$(sel);
	if (!el) return null;
	const b = await el.boundingBox();
	return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
};
async function dragTo(page, h, from, over, sel, shot, via) {
	await page.mouse.move(from.x + 600, from.y + 400);
	await page.mouse.down();
	// Round the other cards: through a point away from them first (as a hand would come to a border).
	if (via) await page.mouse.move(via.x + 600, via.y + 400, { steps: 12 });
	await page.mouse.move(over.x + 600, over.y + 400, { steps: 12 });
	let at = null;
	for (let i = 0; i < 10 && !at; i++) {
		await h.wait(60);
		at = await center(page, sel);
	}
	if (!at) {
		if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/fail.png` });
		const shown = await page.evaluate(() => [...document.querySelectorAll(".opc-schema-zone,.opc-schema-target")].map((e) => e.dataset.opt ?? e.className));
		await page.mouse.up();
		return `no indicator ${sel}; shown: ${JSON.stringify(shown)}`;
	}
	await page.mouse.move(at.x, at.y, { steps: 6 });
	await h.wait(60);
	if (shot && process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${shot}.png` });
	await page.mouse.up();
	await h.wait(250);
	return null;
}
const nodes = (page) => page.evaluate(() => Object.fromEntries([...window.nodes.values()].map((n) => [n.id, { x: n.x, y: n.y, w: n.width, h: n.height }])));
const inBox = (box, c) => {
	const xs = box.pts.map((p) => p.x);
	const ys = box.pts.map((p) => p.y);
	const cx = c.x + c.w / 2;
	const cy = c.y + c.h / 2;
	return cx > Math.min(...xs) && cx < Math.max(...xs) && cy > Math.min(...ys) && cy < Math.max(...ys);
};

const pixel = (page, x, y) =>
	page.evaluate(
		({ x, y }) => {
			const cvs = [...document.querySelectorAll("canvas")];
			for (const c of cvs) {
				const r = c.getBoundingClientRect();
				if (x < r.left || x > r.right || y < r.top || y > r.bottom) continue;
				const k = c.width / r.width;
				const d = c.getContext("2d").getImageData(Math.round((x - r.left) * k), Math.round((y - r.top) * k), 1, 1).data;
				if (d[3] > 0) return [d[0], d[1], d[2]];
			}
			return null;
		},
		{ x, y },
	);

export async function run(page, h) {
	await h.board([
		{ id: "A", text: "A", x: -300, y: -150, width: 120, height: 60 },
		{ id: "M", text: "M", x: 200, y: 100, width: 120, height: 60 },
		{ id: "N", text: "N", x: 200, y: 250, width: 120, height: 60 },
	]);
	await h.button("Schema mode");
	// 1. M as A's sibling on the right, no box yet: the box is born round A and M.
	let err = await dragTo(page, h, { x: 260, y: 130 }, { x: -240, y: -120 }, '.opc-schema-zone[data-opt*="sibling"][data-opt*="right"]', "b1");
	if (err) return `sibling: ${err}`;
	let shapes = await h.shapes();
	let boxes = shapes.filter((s) => s.kind === "box");
	let n = await nodes(page);
	if (boxes.length !== 1) return `no box born with the sibling (${boxes.length})`;
	if (boxes[0].look !== "auto" || !boxes[0].fit) return `the born box is not automatic: ${JSON.stringify(boxes[0])}`;
	if (!inBox(boxes[0], n.A) || !inBox(boxes[0], n.M)) return "A and M are not in the born box";
	// Drawn in the level-1 preset (purple): the box's top border, left of A.
	const xs = boxes[0].pts.map((p) => p.x);
	const ys = boxes[0].pts.map((p) => p.y);
	await h.wait(200);
	const px = await pixel(page, Math.min(...xs) + 10 + 600, Math.min(...ys) + 400);
	if (!px || !(px[0] > 110 && px[2] > 200 && px[1] < 140)) return `the box is not drawn purple: ${JSON.stringify(px)}`;
	// 2. N as A's child below: the box follows, stepped (A's row is wider than N's).
	err = await dragTo(page, h, { x: 260, y: 280 }, { x: n.A.x + 60, y: n.A.y + 30 }, '.opc-schema-zone[data-opt*="child"][data-opt*="bottom"]', "b2");
	if (err) return `child: ${err}`;
	shapes = await h.shapes();
	boxes = shapes.filter((s) => s.kind === "box");
	n = await nodes(page);
	if (boxes.length !== 1) return `a second box was made for the child (${boxes.length})`;
	if (!inBox(boxes[0], n.N)) return "the box did not take in the child";
	// 16 Dec 15:49: always a plain rectangle round its cards (the steps left holes).
	if (boxes[0].pts.length !== 4) return `the box is not a plain rectangle: ${JSON.stringify(boxes[0].pts)}`;
	for (let i = 0; i < boxes[0].pts.length; i++) {
		const a = boxes[0].pts[i];
		const b = boxes[0].pts[(i + 1) % boxes[0].pts.length];
		if (Math.abs(a.x - b.x) > 0.01 && Math.abs(a.y - b.y) > 0.01) return "the box has a slanted side";
	}
	h.expect(await h.outline(), "A\n  N\nM", "outline");
	// 3. A tap on the box's border: its menu, Automatic checked; choosing +++ makes it green.
	const bx = boxes[0].pts;
	const top = Math.min(...bx.map((p) => p.y));
	const left = Math.min(...bx.map((p) => p.x));
	await page.mouse.click(left + 30 + 600, top + 400);
	await h.wait(100);
	const menu = await page.evaluate(() => window.menuLog);
	if (!menu || !menu.includes("Automatic (color of its level) ✓")) return `no presets menu on the box border: ${JSON.stringify(menu)}`;
	// Automatic, then the presets in order: +, ++, +++.
	await page.evaluate(() => window.lastMenu.items[3].cb());
	await h.wait(150);
	const box3 = (await h.shapes()).find((s) => s.kind === "box");
	if (box3.look !== "p3" || box3.color !== "#10b981") return `the +++ preset was not applied to the box: ${JSON.stringify(box3)}`;
	// 4. The bar icon dragged inside the box between A's row and N: automatic look, level 1 tag.
	const icon = await center(page, '.opc-schema-item[data-kind="bar"]');
	await page.mouse.move(icon.x, icon.y);
	await page.mouse.down();
	n = await nodes(page);
	const gy = (n.A.y + n.A.h + n.N.y) / 2;
	await page.mouse.move(n.N.x + 60 + 600, gy + 400, { steps: 12 });
	await h.wait(60);
	await page.mouse.up();
	await h.wait(150);
	const bar = (await h.shapes()).find((s) => s.kind === "bar");
	if (!bar) return "the bar icon dragged made no bar";
	if (bar.look !== "auto" || bar.tags?.[0]?.level !== 1) return `the dragged bar has not the automatic look of level 1: ${JSON.stringify(bar)}`;
	// 5. M moved freely far away: the box shrinks back round A and N.
	await page.mouse.move(n.M.x + 60 + 600, n.M.y + 30 + 400);
	await page.mouse.down();
	await page.mouse.move(400 + 600, 300 + 400, { steps: 14 });
	await page.mouse.up();
	await h.wait(250);
	n = await nodes(page);
	const box5 = (await h.shapes()).find((s) => s.kind === "box");
	if (inBox(box5, n.M)) return "M moved out is still in the box";
	const right = Math.max(...box5.pts.map((p) => p.x));
	if (right > n.A.x + n.A.w + 40) return `the box did not shrink after M left (right ${right}, A ends ${n.A.x + n.A.w})`;
	if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/b5.png` });
	return null;
}
