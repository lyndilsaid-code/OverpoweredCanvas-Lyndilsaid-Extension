export const id = "space-rooms";
export const bug = "Rooms (23 Dec, session 16): a card with children is a room with its children on four walls (the room's card above the front wall); only the walls you face are drawn and nothing is drawn while idle; a drag or the turn buttons turn you to the other walls; a tap walks up to a card; a held card moves to another wall and the walls' order is saved; a door (a card with children) leads into its room, whose back wall has the way back, which brings you facing that door; 26 Dec: cards hang on boards like the grid's, a card with children is a box with its content small and a door to the floor; near a door it opens and only then the room behind it is loaded, you go through seeing it, the cards of both rooms show, and the door closes behind you; turning glides on after the finger and its speed follows the option; the bar shows the rooms' path and switches to the map in space; several first cards make a hall; a second tap shows the card on the board; Esc closes";
const card = (id, text, x, y) => ({ id, text, x, y, width: 200, height: 60 });
export async function run(page) {
	const wait = (ms = 300) => page.waitForTimeout(ms);
	const names = ["Valves", "Rhythm", "Vessels", "Muscle", "Nerves", "Blood", "Lungs", "Skin"];
	const spec = [card("R", "Heart", 0, 0)];
	const edges = [];
	names.forEach((k, i) => {
		spec.push(card(`k${i}`, k, 300, i * 100));
		edges.push({ id: `e${i}`, fromNode: "R", toNode: `k${i}` });
	});
	for (let j = 0; j < 3; j++) {
		spec.push(card(`k0-${j}`, `Valve ${j + 1}`, 600, j * 30));
		edges.push({ id: `e0-${j}`, fromNode: "k0", toNode: `k0-${j}` });
	}
	await page.evaluate(([s, e]) => window.openRooms(s, e), [spec, edges]);
	await wait(700);
	const shown = () => page.evaluate(() => [...document.querySelectorAll(".opc-room-card")].filter((c) => c.style.display !== "none").map((c) => c.dataset.id));
	const st = () => page.evaluate(() => ({ room: window.rooms.roomId, walls: window.rooms.room.walls, near: window.rooms.near, yaw: window.rooms.yaw, path: document.querySelector(".opc-3d-path").textContent }));
	let s = await st();
	if (s.room !== "R") return `the first room should be Heart's: ${s.room}`;
	if (JSON.stringify(s.walls) !== JSON.stringify([["k0", "k1"], ["k2", "k3"], ["k4", "k5"], ["k6", "k7"]])) return `children should be shared by the four walls in order: ${JSON.stringify(s.walls)}`;
	let on = await shown();
	if (!on.includes("R") || !on.includes("k0") || !on.includes("k1")) return `facing the front wall, its cards and the room's card should show: ${on}`;
	if (on.includes("k4") || on.includes("k5")) return `the back wall's cards should not be drawn while facing the front: ${on}`;
	const d0 = await page.evaluate(() => window.rooms.draws);
	await wait(1000);
	if ((await page.evaluate(() => window.rooms.draws)) !== d0) return "the rooms draw while idle";
	// Turn round with the buttons: the back wall.
	await page.click(".opc-3d-nav-left");
	await page.click(".opc-3d-nav-left");
	await wait(1300);
	on = await shown();
	if (!on.includes("k4") || !on.includes("k5") || on.includes("k0")) return `turned round, the back wall should show: ${on}`;
	// A drag turns too.
	const stage = await page.evaluate(() => { const r = document.querySelector(".opc-3d-stage").getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + 30, w: r.width }; });
	const y0 = (await st()).yaw;
	await page.mouse.move(stage.x, stage.y);
	await page.mouse.down();
	await page.mouse.move(stage.x + 200, stage.y, { steps: 8 });
	await page.mouse.up();
	await wait(1500);
	const turned = (await st()).yaw - y0;
	if (Math.abs(turned) < 0.2) return "a drag did not turn";
	// Faster when chosen in the options (an icon on the bar), and it glides on after the finger.
	await page.click(".opc-3d-options");
	const has = await page.evaluate(() => ["turnSpeed", "walkSpeed", "cardWidth"].filter((k) => !document.querySelector(`.opc-3d-panel [data-choice="${k}"]`)));
	if (has.length) return `the rooms' options lack ${has}`;
	await page.evaluate(() => { const i = document.querySelector('.opc-3d-panel [data-choice="turnSpeed"]'); i.value = "200"; i.dispatchEvent(new Event("change")); });
	await page.click(".opc-3d-options");
	const y1 = (await st()).yaw;
	await page.mouse.move(stage.x, stage.y);
	await page.mouse.down();
	await page.mouse.move(stage.x + 200, stage.y, { steps: 8 });
	await page.mouse.up();
	const atUp = (await st()).yaw;
	await wait(1500);
	const fast = (await st()).yaw - y1;
	if (fast < turned * 1.4) return `twice the turning speed should turn much more: ${turned} then ${fast}`;
	if ((await st()).yaw - atUp < 0.05) return "letting go while turning should glide on a little";
	await page.evaluate(() => (window.roomsOpts.turnSpeed = 100));
	// Face the right wall (k2, k3) and walk up to k2.
	await page.evaluate(() => { window.rooms.yaw = -Math.PI / 2; window.rooms.pitch = 0; window.rooms.draw(); });
	await wait();
	const box = (id) => page.evaluate((id) => { const el = document.querySelector(`.opc-room-card[data-id="${id}"]`); if (!el || el.style.display === "none") return null; const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, w: r.width }; }, id);
	let b = await box("k2");
	if (!b) return "facing the right wall, its cards should show";
	const w0 = b.w;
	await page.mouse.click(b.x, b.y);
	await wait(800);
	s = await st();
	b = await box("k2");
	if (s.near !== "k2" || !b || b.w < w0 * 1.3) return `a tap should walk up to the card: ${JSON.stringify({ near: s.near, w0, w: b?.w })}`;
	// Hold k2 (right wall, by the corner) and move it onto the front wall, after k1.
	await page.evaluate(() => { window.rooms.me = { x: 0, y: 0, z: 0 }; window.rooms.yaw = -Math.PI / 4; window.rooms.draw(); });
	await wait();
	const k3 = await box("k2");
	const k0 = await box("k1");
	if (!k3 || !k0) return `looking at the corner, both walls' cards should show: ${await shown()}`;
	await page.mouse.move(k3.x, k3.y);
	await page.mouse.down();
	await wait(650);
	if ((await page.evaluate(() => window.rooms.lifted)) !== "k2") { await page.mouse.up(); return "holding a card should lift it"; }
	await page.mouse.move(k0.x + k0.w * 0.4, k0.y, { steps: 10 });
	await page.mouse.up();
	await wait();
	const stored = await page.evaluate(() => window.rootData.rooms?.R);
	if (!stored || stored[0].join() !== "k0,k1,k2" || stored[1].join() !== "k3") return `the moved card should be first on the front wall and saved: ${JSON.stringify(stored)}`;
	// Boards like the grid's: Valves is a box with its content small and a door down to the floor.
	const board = await page.evaluate(() => { const r = window.rooms.room; const d = r.doors.find((x) => x.id === "k0"); return { box: r.boards.some((x) => x.id === "k0"), floor: d && d.v + d.h === r.H, mini: document.querySelector('.opc-room-card[data-id="k0"] .opc-room-mini')?.children.length, boards: r.boards.length }; });
	if (!board.box || !board.floor || board.mini !== 3) return `Valves should be a box with its three cards small and a door to the floor: ${JSON.stringify(board)}`;
	// In the middle no other room is loaded; walking up to a door opens it, walking off closes it.
	const loaded = () => page.evaluate(() => window.rooms.loaded);
	await page.evaluate(() => { window.rooms.me = { x: 0, y: 0, z: 0 }; window.rooms.yaw = 0; window.rooms.pitch = 0; window.rooms.draw(); });
	await wait();
	if ((await loaded()).length !== 1) return `in the middle of a room only that room should be loaded: ${await loaded()}`;
	await page.evaluate(() => { const d = window.rooms.room.doors.find((x) => x.id === "k0"); window.rooms.me = { x: -window.rooms.room.S / 2 + d.u + d.w / 2, y: 100, z: 0 }; });
	await page.mouse.move(stage.x, stage.y + 200);
	await page.mouse.wheel(0, -250);
	await wait(1300);
	const open = await page.evaluate(() => ({ t: window.rooms.opening?.t, room: window.rooms.roomId, seen: [...document.querySelectorAll(".is-behind .opc-room-card")].filter((c) => c.style.display !== "none" && getComputedStyle(c).visibility === "visible").map((c) => c.dataset.id) }));
	if (open.room !== "R" || open.t !== 1 || (await loaded()).join() !== "R,k0") return `near the door it should stand open on Valves' room: ${JSON.stringify(open)} ${await loaded()}`;
	if (!open.seen.includes("k0")) return `through the open door the next room's cards should show: ${open.seen}`;
	const d1 = await page.evaluate(() => window.rooms.draws);
	await wait(500);
	if ((await page.evaluate(() => window.rooms.draws)) !== d1) return "an open door keeps drawing while nothing moves";
	await page.mouse.wheel(0, 500);
	await wait(1300);
	if ((await loaded()).length !== 1) return "walking off, the door should close and its room be let go";
	// Through the door Valves (k0): its room, with the way back on its back wall. Both rooms' cards show on the way.
	const frames = page.evaluate(() => new Promise((done) => {
		const out = [];
		const t0 = performance.now();
		const vis = (q) => [...document.querySelectorAll(q)].filter((c) => c.style.display !== "none" && getComputedStyle(c).visibility === "visible").length;
		const f = () => {
			out.push({ room: window.rooms.roomId, front: vis(".is-front .opc-room-card"), behind: vis(".is-behind .opc-room-card"), t: window.rooms.opening?.t ?? 0 });
			if (performance.now() - t0 < 2600) requestAnimationFrame(f);
			else done(out);
		};
		f();
	}));
	b = await box("k0");
	await page.mouse.click(b.x, b.y);
	const seen = await frames;
	s = await st();
	if (s.room !== "k0") return `the door did not lead into its room: ${s.room}`;
	if (!seen.some((x) => x.room === "R" && x.behind && x.t > 0.9)) return "going in, the next room should show through the door";
	if ((await loaded()).join() !== "k0") return `inside, the door should have closed behind you: ${await loaded()}`;
	if (!(await shown()).includes("k0-0")) return `inside, its cards should show: ${await shown()}`;
	if (!s.path.includes("Heart") || !s.path.includes("Valves")) return `the bar should show the rooms' path: ${s.path}`;
	if (!(await page.evaluate(() => !!document.querySelector('.opc-room-back')))) return "a room below should have the way back";
	await page.click(".opc-3d-back");
	await wait(2600);
	s = await st();
	if (s.room !== "R") return `the way back did not return to Heart's room: ${s.room}`;
	if (Math.abs(Math.cos(s.yaw) - 1) > 0.01) return `back in the room, you should face the door you went through (front wall): yaw ${s.yaw}`;
	const home = await page.evaluate(() => ({ loaded: window.rooms.loaded, card: getComputedStyle(document.querySelector('.opc-room-card[data-id="k0"]')).visibility, leaf: document.querySelector('.is-front .opc-room-leaf[data-id="k0"]')?.style.display }));
	if (home.loaded.join() !== "R" || home.card !== "visible" || home.leaf !== "") return `back in the room, its cards should show and the door be closed: ${JSON.stringify(home)}`;
	// The same through the door in the back wall, on foot.
	await page.evaluate(() => window.rooms.goThrough("k0"));
	await wait(2600);
	await page.evaluate(() => { window.rooms.yaw = Math.PI; window.rooms.draw(); });
	await wait();
	const leaf = await page.evaluate(() => { const r = [...document.querySelectorAll(".opc-room-leaf")].find((x) => x.dataset.id.includes("back")).getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 3 }; });
	await page.mouse.click(leaf.x, leaf.y);
	await wait(3200);
	s = await st();
	if (s.room !== "R" || Math.abs(Math.cos(s.yaw) - 1) > 0.01) return `the door in the back wall should bring you back, turned to the door you used: ${s.room} ${s.yaw}`;
	// To the map in space.
	await page.evaluate((s) => document.querySelector(s).click(), ".opc-3d-to-map");
	if ((await page.evaluate(() => window.toMap)) !== "R") return "the map button should switch to the map in space on this room";
	// A second tap shows the card on the board.
	b = await box("k1");
	await page.mouse.click(b.x, b.y);
	await wait(60);
	await page.mouse.click(b.x, b.y);
	await wait(300);
	const closed = await page.evaluate(() => ({ gone: !document.querySelector(".opc-3d"), sel: [...window.rooms.canvas.selection].map((n) => n.id) }));
	if (!closed.gone || closed.sel.join() !== "k1") return `a second tap should show the card on the board: ${JSON.stringify(closed)}`;
	// Several first cards: a hall.
	const two = [card("A", "First", 0, 0), card("B", "Second", 0, 300), card("A1", "Under first", 300, 0)];
	await page.evaluate(([s, e]) => window.openRooms(s, e), [two, [{ id: "x", fromNode: "A", toNode: "A1" }]]);
	await wait(500);
	s = await st();
	if (s.room !== "*" || !(await shown()).includes("A")) return `several first cards should make a hall: ${s.room}`;
	await page.keyboard.press("Escape");
	await wait(200);
	if (await page.evaluate(() => !!document.querySelector(".opc-3d"))) return "Esc did not close the rooms";
}
