export const id = "space-3d";
export const bug = "3D view (23 Dec, session 15; blocks and tree, 26 Dec): every card a block in space, drawn by the graphics card; the tree grows up from the first card; nothing is drawn while idle; a drag turns the map, by the speed chosen; a tap flies to a card (middle, its branch bright, the others dim, path on the bar, the whole card in a panel) and Up goes back one level; texts only on blocks near enough; options from an icon on the bar; one child per face when chosen; cone and sphere stay; the auto spin runs only while on; 2,000 long cards open and turn quickly; a second tap shows the card on the board; Esc closes";
const card = (id, text, x, y) => ({ id, text, x, y, width: 200, height: 60 });
export async function run(page) {
	const wait = (ms = 300) => page.waitForTimeout(ms);
	const kids = ["Valves", "Rhythm", "Vessels", "Muscle"];
	const spec = [card("R", "Heart", 0, 0)];
	const edges = [];
	kids.forEach((k, i) => {
		spec.push(card(`k${i}`, k, 300, i * 100));
		edges.push({ id: `e${i}`, fromNode: "R", toNode: `k${i}` });
		for (let j = 0; j < 3; j++) {
			spec.push(card(`k${i}-${j}`, `${k} ${j + 1}`, 600, i * 100 + j * 30));
			edges.push({ id: `e${i}-${j}`, fromNode: `k${i}`, toNode: `k${i}-${j}` });
		}
	});
	await page.evaluate(([s, e]) => window.openSpace(s, e, null, { reading: true }), [spec, edges]);
	await wait(700);
	const box = (id) => page.evaluate((id) => window.space.screenOf(id), id);
	const n = await page.evaluate(() => document.querySelectorAll(".opc-3d-spot").length);
	if (n !== spec.length) return `${n} cards in space for ${spec.length} on the board`;
	// Something is painted where a card is.
	const inked = await page.evaluate(() => {
		window.space.draw();
		const c = document.querySelector(".opc-3d-canvas");
		const r = c.getBoundingClientRect();
		const p = window.space.screenOf("R");
		const o = document.createElement("canvas");
		[o.width, o.height] = [c.width, c.height];
		const g = o.getContext("2d");
		g.drawImage(c, 0, 0);
		return g.getImageData(((p.x - r.left) / r.width) * c.width, ((p.y - r.top) / r.height) * c.height, 1, 1).data[3];
	});
	if (inked !== 255) return `nothing painted where the first card is (${inked})`;
	const r0 = await box("R");
	const k0 = await box("k0");
	const leaf = await box("k0-0");
	if (!r0 || !k0 || !leaf || !(r0.y > k0.y && r0.y > leaf.y)) return `the tree should grow up from the first card: ${JSON.stringify({ r0, k0, leaf })}`;
	if (!r0.text || !k0.text) return `blocks near the eye should show their text: ${JSON.stringify({ r0, k0, has: await page.evaluate(() => [...window.space.blocks.values()].map((b) => [b.id, !!b.pic, b.pic?.used]).join(" ") + " " + window.space.draws) })}`;
	// Idle: nothing drawn.
	let d0 = await page.evaluate(() => window.space.draws);
	await wait(1000);
	let d1 = await page.evaluate(() => window.space.draws);
	if (d1 !== d0) return `the view draws while idle (${d1 - d0} frames in 1 s)`;
	// A drag turns the map.
	const stage = await page.evaluate(() => { const r = document.querySelector(".opc-3d-stage").getBoundingClientRect(); return { x: r.left + 40, y: r.top + r.height - 40 }; });
	const yaw0 = await page.evaluate(() => window.space.cam.yaw);
	const before = await box("k1");
	await page.mouse.move(stage.x, stage.y);
	await page.mouse.down();
	await page.mouse.move(stage.x + 150, stage.y, { steps: 8 });
	await page.mouse.up();
	await wait();
	const after = await box("k1");
	const yaw1 = await page.evaluate(() => window.space.cam.yaw);
	// Twice the speed: twice the turn.
	await page.evaluate(() => (window.spaceOpts.turnSpeed = 200));
	await page.mouse.move(stage.x + 150, stage.y);
	await page.mouse.down();
	await page.mouse.move(stage.x, stage.y, { steps: 8 });
	await page.mouse.up();
	await wait(100);
	const yaw2 = await page.evaluate(() => window.space.cam.yaw);
	if (Math.abs((yaw2 - yaw1) / (yaw1 - yaw0) + 2) > 0.1) return `the turning speed is not kept: ${yaw0} ${yaw1} ${yaw2}`;
	await page.evaluate(() => (window.spaceOpts.turnSpeed = 100));
	if (Math.abs(yaw1 - yaw0) < 0.3 || !after || Math.abs(after.x - before.x) < 10) return `a drag did not turn the map: yaw ${yaw0} -> ${yaw1}`;
	if ((await page.evaluate(() => window.space.focus)) !== null) return "a drag should not pick a card";
	// A tap flies to a card.
	const k2 = await box("k2");
	await page.mouse.click(k2.x, k2.y);
	await wait(900);
	const f = await page.evaluate(() => ({ focus: window.space.focus, path: document.querySelector(".opc-3d-path").textContent, mid: (() => { const r = document.querySelector(".opc-3d-stage").getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, w: r.width, h: r.height }; })() }));
	if (f.focus !== "k2") return `a tap did not go to the card: ${f.focus}`;
	if (!f.path.includes("Heart") || !f.path.includes("Vessels")) return `the bar does not show the path: ${f.path}`;
	const k2b = await box("k2");
	if (!k2b || Math.abs(k2b.x - f.mid.x) > f.mid.w * 0.15) return `the tapped card is not in the middle: ${JSON.stringify(k2b)} vs ${JSON.stringify(f.mid)}`;
	if (!(await page.evaluate(() => document.querySelector(".opc-3d-read")?.textContent.includes("Vessels")))) return "the card flown to should show whole in the panel";
	const kid = await box("k2-1");
	const other = await box("k0");
	if (kid?.dim) return "the tapped card's branch should stay bright";
	if (other && !other.dim) return "other branches should be dimmed";
	await page.click(".opc-3d-nav-mother");
	await wait(900);
	if ((await page.evaluate(() => window.space.focus)) !== "R") return "Up did not go to the mother";
	// Zoomed far out: no texts to make.
	await page.evaluate(() => { for (let i = 0; i < 14; i++) document.querySelector(".opc-3d-nav-farther").click(); });
	await wait();
	if ((await box("R"))?.text) return "far away, blocks should be plain";
	// Options from the bar: one child per face, cone, sphere.
	await page.click(".opc-3d-home");
	await wait(800);
	await page.click(".opc-3d-options");
	await page.click('[data-choice="faces-kids"]');
	await wait(900);
	const faces = await page.evaluate(() => { const b = window.space.blocks.get("R"); return { on: window.spaceOpts.faces, cells: b.cells.map((c) => c.cell.face), high: b.half.y === b.half.x }; });
	if (!faces.on || new Set(faces.cells).size !== 4 || !faces.high) return `one child per face: four children on four faces of a cube: ${JSON.stringify(faces)}`;
	await page.click('[data-choice="layout-cone"]');
	await wait(900);
	const c0 = await box("R");
	const c1 = await box("k0");
	if (await page.evaluate(() => window.spaceOpts.faces)) return "the cone has the same text on every face";
	if (!c0 || !c1 || !(c0.y < c1.y)) return `the cone hangs from the first card: ${JSON.stringify({ c0, c1 })}`;
	await page.click('[data-choice="layout-sphere"]');
	await wait(900);
	const sr = await box("R");
	const sides = await Promise.all(["k0", "k1", "k2", "k3"].map(box));
	const xs = sides.filter(Boolean).map((b) => b.x);
	if (!sr || !(Math.min(...xs) < sr.x && sr.x < Math.max(...xs))) return `on the sphere the first card should be in the middle: ${JSON.stringify({ sr, xs })}`;
	await page.click('[data-choice="layout-tree"]');
	await page.click(".opc-3d-options");
	await wait(900);
	// Auto spin: runs while on, stops when off.
	await page.click(".opc-3d-spin");
	d0 = await page.evaluate(() => window.space.draws);
	await wait(600);
	d1 = await page.evaluate(() => window.space.draws);
	if (d1 - d0 < 10) return `the auto spin does not turn the map (${d1 - d0} frames)`;
	await page.click(".opc-3d-spin");
	await wait(200);
	d0 = await page.evaluate(() => window.space.draws);
	await wait(600);
	d1 = await page.evaluate(() => window.space.draws);
	if (d1 !== d0) return `the auto spin goes on once off (${d1 - d0} frames)`;
	// Second tap on a card: shown on the board (view closed, card selected).
	await page.evaluate(() => window.space.home(false));
	await wait();
	const k1 = await box("k1");
	await page.mouse.click(k1.x, k1.y);
	await wait(80);
	await page.mouse.click(k1.x, k1.y);
	await wait(300);
	const closed = await page.evaluate(() => ({ gone: !document.querySelector(".opc-3d"), closed: !!window.spaceClosed, sel: [...window.space.canvas.selection].map((n) => n.id) }));
	if (!closed.gone || !closed.closed || closed.sel.join() !== "k1") return `a second tap should show the card on the board: ${JSON.stringify(closed)}`;
	// Esc closes.
	await page.evaluate(([s, e]) => window.openSpace(s, e), [spec, edges]);
	await wait(400);
	await page.keyboard.press("Escape");
	await wait(200);
	if (await page.evaluate(() => !!document.querySelector(".opc-3d"))) return "Esc did not close the 3D view";
	// A big map of long cards opens at once, and a frame costs little.
	const big = await page.evaluate(() => {
		const cards = [{ id: "R", text: "Big", x: 0, y: 0, width: 200, height: 60 }];
		const links = [];
		for (let i = 0; cards.length < 2000; i++) {
			cards.push({ id: `n${i}`, text: `Card ${i} ` + "long text of a card ".repeat(40), x: 0, y: i, width: 200, height: 900 });
			links.push({ id: `e${i}`, fromNode: i < 6 ? "R" : `n${Math.floor(i / 6) - 1}`, toNode: `n${i}` });
		}
		const t = performance.now();
		window.openSpace(cards, links);
		const open = performance.now() - t;
		const t1 = performance.now();
		for (let i = 0; i < 20; i++) {
			window.space.cam.yaw += 0.03;
			window.space.draw();
		}
		return { open, frame: (performance.now() - t1) / 20, dom: document.querySelectorAll(".opc-3d *").length };
	});
	if (big.open > 2500 || big.frame > 12 || big.dom > 200) return `2,000 long cards are slow in space: ${JSON.stringify(big)}`;
}
