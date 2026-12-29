export const id = "space-present";
export const bug = "3D (26 Dec evening): the ways on the bar; cards close together as another layout; branches that go through rooms by windows; a tower in every room with a different card on each face; the citadel; furnished rooms, whose objects stay with their cards; a presentation in each of them (on, back, arrows by side, from another side, along the branch into the next room, zoom kept); the board does not show through the view";
const card = (id, text, x, y) => ({ id, text, x, y, width: 200, height: 60 });
export async function run(page) {
	const wait = (ms = 300) => page.waitForTimeout(ms);
	const spec = [card("R", "Heart", 0, 0)];
	const edges = [];
	const add = (p, id) => {
		spec.push(card(id, `Card ${id}`, 300 * id.length, spec.length * 70));
		edges.push({ id: `e${id}`, fromNode: p, toNode: id });
	};
	for (const k of ["a", "b", "c", "d", "e", "f", "g", "h"]) add("R", k);
	for (const k of ["a1", "a2", "a3"]) add("a", k);
	add("c", "c1");
	const open = (o) => page.evaluate(([s, e, o]) => { window.space?.destroy(); window.openSpace(s, e, null, o); }, [spec, edges, o]);
	const st = () => page.evaluate(() => {
		const v = window.space;
		const r = document.querySelector(".opc-3d-stage").getBoundingClientRect();
		const p = v.focus && v.screenOf(v.focus);
		return { focus: v.focus, count: document.querySelector(".opc-3d-present-count")?.textContent, x: p && (p.x - r.left) / r.width, y: p && (p.y - r.top) / r.height, w: p?.w, text: p?.text, dist: v.cam.dist, yaw: v.cam.yaw, moving: !!v.fly, draws: v.draws };
	});
	const settled = async () => {
		await wait(60);
		for (let i = 0; i < 60; i++) {
			if (!(await st()).moving) break;
			await wait(60);
		}
		await wait(60);
		return st();
	};
	const press = async (b) => {
		await page.click(`.opc-3d-present-${b}`);
		return settled();
	};
	const link = () => page.evaluate(() => { const { pos, parent } = window.space.placed; const d = [...parent].filter(([, m]) => pos.has(m)).map(([k, m]) => { const [a, b] = [pos.get(k), pos.get(m)]; return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z); }); return d.reduce((s, v) => s + v, 0) / d.length; });
	await open({ reading: false });
	await wait();
	// The board behind the view is not to be seen.
	const through = await page.evaluate(() => [...document.querySelector(".opc-3d").parentElement.children].filter((c) => !c.hasClass("opc-3d") && getComputedStyle(c).visibility !== "hidden").length);
	if (through) return `${through} parts of the board show behind the 3D view`;
	const tree = await link();
	const orders = { tree: ["R", "a", "a1", "a2", "a3", "b"], close: ["R", "a", "a1", "a2", "a3", "b"], house: ["R", "a", "a1", "a2", "a3", "b"], towers: ["R", "a", "b", "c", "d", "e", "f", "g", "h", "a1"] };
	orders.city = orders.furnished = orders.towers;
	orders.steps = orders.tree;
	for (const [name, o] of [["tree", {}], ["close", { layout: "close" }], ["house", { mode: "house" }], ["city", { mode: "city" }], ["furnished", { mode: "furnished", furnishedAs: "islands" }], ["towers", { mode: "towers" }], ["steps", { mode: "steps" }]]) {
		await open({ reading: false, ...o });
		await wait();
		if (name === "close" && (await link()) > tree * 0.9) return `the close layout is not close: ${await link()} for ${tree} in the tree`;
		if ((await page.evaluate(() => document.querySelectorAll(".opc-3d-modes button").length)) !== 9) return "the bar should have the nine ways";
		if (["house", "towers", "city", "furnished"].includes(name) && (await page.evaluate(() => window.space.house.rooms.size)) !== 3) return `${name}: a room for each card with children`;
		await page.click(".opc-3d-present");
		let s = await settled();
		for (const [i, want] of orders[name].entries()) {
			if (i) s = await press("next");
			if (s.focus !== want) return `${name}: card ${i + 1} should be ${want}, not ${s.focus}`;
			if (s.count !== `${i + 1} / ${spec.length}`) return `${name}: the count says ${s.count}`;
			// In a furnished room the object below the card shows too.
			const under = name === "furnished" && want !== "R";
			if (Math.abs(s.x - 0.5) > 0.05 || (under ? s.y < 0.12 || s.y > 0.5 : Math.abs(s.y - 0.5) > 0.06) || s.w < 300 || !s.text) return `${name}: ${want} is not shown near enough to read: ${JSON.stringify(s)}`;
			// Nothing in front of it.
			const top = await page.evaluate(([x, y]) => { const v = window.space; const r = document.querySelector(".opc-3d-stage").getBoundingClientRect(); return v.at(r.left + r.width * x, r.top + r.height * y); }, [s.x, s.y]);
			if (top !== want) return `${name}: ${top} stands in front of ${want}`;
		}
		s = await press("prev");
		if (s.focus !== orders[name].at(-2)) return `${name}: back went to ${s.focus}`;
		// From another side, and zoomed: the next card is seen the same way.
		const y0 = s.yaw;
		s = await press("turn");
		if (Math.abs(s.yaw - y0) < 0.4) return `${name}: the view did not go round the card`;
		await page.click(".opc-3d-nav-farther");
		const far = (await settled()).dist;
		s = await press("prev");
		if (Math.abs(s.dist / far - 1) > 0.3) return `${name}: the zoom was not kept: ${far} then ${s.dist}`;
		// Idle: nothing drawn.
		await wait(150);
		const d0 = (await st()).draws;
		await wait(400);
		if ((await st()).draws !== d0) return `${name}: draws while idle`;
		await page.keyboard.press("Escape");
		if (await page.evaluate(() => !!document.querySelector(".opc-3d-present-bar") || !document.querySelector(".opc-3d"))) return `${name}: Esc should end the presentation and leave the view open`;
	}
	// The objects of the furnished rooms are saved with the map, and a new card changes none of them.
	const things = () => page.evaluate(() => Object.fromEntries([...window.space.furnished.loci].map(([id, l]) => [id, JSON.stringify(l)])));
	await open({ reading: false, mode: "furnished", furnishedAs: "islands" });
	const had = await things();
	const kept = await page.evaluate(() => window.rootData.loci);
	if (kept.length !== spec.length * 9) return `the objects take ${kept.length} letters for ${spec.length} cards`;
	await page.evaluate(([s, e]) => { window.space.destroy(); window.openSpace([...s, { id: "new", text: "New", x: 300, y: 1, width: 200, height: 60 }], [{ id: "enew", fromNode: "R", toNode: "new" }, ...e], null, { reading: false, mode: "furnished", furnishedAs: "islands" }); }, [spec, edges]);
	const has = await things();
	const changed = Object.keys(had).find((id) => had[id] !== has[id]);
	if (changed || !has.new) return `after adding a card, ${changed ?? "new"} has another object: ${had[changed]} then ${has[changed]}`;
	await open({ reading: false, mode: "towers" });
	// A tower: the arrow down goes to the card below on the same side, right to the next side.
	await page.evaluate(() => window.space.focusOn("a", false));
	await page.click(".opc-3d-present");
	await settled();
	let s = await press("down");
	if (s.focus !== "b") return `below a stands b, not ${s.focus}`;
	s = await press("right");
	if (!["c", "d"].includes(s.focus)) return `right of the front side are c and d, not ${s.focus}`;
	// Along the branch: the eye passes the window into the next room.
	await page.evaluate(() => window.space.focusOn("a", false));
	const passed = await page.evaluate(async () => {
		const v = window.space;
		const w = v.house.ways.get("a")[0].at;
		v.focusOn("a1", true);
		let near = Infinity;
		while (v.fly) {
			const c = v.cam;
			const cp = Math.cos(c.pitch);
			near = Math.min(near, Math.hypot(c.target.x + c.dist * Math.sin(c.yaw) * cp - w.x, c.target.y - c.dist * Math.sin(c.pitch) - w.y, c.target.z + c.dist * Math.cos(c.yaw) * cp - w.z));
			await new Promise(requestAnimationFrame);
		}
		return near;
	});
	if (passed > 260) return `the eye did not follow the branch through its window (${Math.round(passed)} away)`;
	// The rooms with doors: the same bar, through the doors.
	await page.evaluate(([s, e]) => { window.space.destroy(); window.openRooms(s, e); }, [spec, edges]);
	await wait(400);
	await page.click(".opc-3d-present");
	const room = () => page.evaluate(() => ({ at: window.rooms.present.at, near: window.rooms.near, room: window.rooms.roomId }));
	const reach = async (at, where) => {
		for (let i = 0; i < 80; i++) {
			const r = await room();
			if (r.near === at && r.room === where && !(await page.evaluate(() => !!window.rooms.anim || window.rooms.passing))) return "";
			await wait(100);
		}
		return `rooms: ${at} in ${where} not reached: ${JSON.stringify(await room())}`;
	};
	let bad = await reach("R", "R");
	for (const [b, at, where] of [["next", "a", "R"], ["next", "a1", "a"], ["right", "a2", "a"], ["turn", "a2", "a"], ["up", "a", "R"], ["right", "b", "R"]]) {
		if (bad) return bad;
		await page.click(`.opc-3d-present-${b}`);
		await wait(80);
		bad = await reach(at, where);
	}
	if (bad) return bad;
	await page.evaluate((s) => document.querySelector(s).click(), ".opc-3d-to-towers");
	if (JSON.stringify(await page.evaluate(() => window.went)) !== '["towers","b"]') return "the bar of the rooms should lead to the other ways, on the same card";
	// Large maps stay quick with rooms too.
	const big = await page.evaluate(() => {
		window.rooms.destroy();
		const cards = [{ id: "R", text: "Big", x: 0, y: 0, width: 200, height: 60 }];
		const links = [];
		for (let i = 0; cards.length < 1500; i++) {
			cards.push({ id: `n${i}`, text: `Card ${i} ` + "long text ".repeat(20), x: 0, y: i, width: 200, height: 900 });
			links.push({ id: `e${i}`, fromNode: i < 5 ? "R" : `n${Math.floor(i / 5) - 1}`, toNode: `n${i}` });
		}
		return ["house", "towers", "city", "furnished"].map((mode) => {
			const t = performance.now();
			window.openSpace(cards, links, null, { mode, reading: false });
			const open = performance.now() - t;
			window.space.focusOn("n3", false);
			const t1 = performance.now();
			for (let i = 0; i < 20; i++) { window.space.cam.yaw += 0.03; window.space.draw(); }
			const frame = (performance.now() - t1) / 20;
			window.space.destroy();
			return { mode, open, frame };
		});
	});
	const slow = big.find((b) => b.open > 3000 || b.frame > 14);
	if (slow) return `1,500 cards are slow: ${JSON.stringify(big)}`;
}
