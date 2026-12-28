export const id = "space-columns-rows";
export const bug = "3D columns in rows (28 Dec): a column of six in two rows, one behind the other, with a button for each row that brings it to the front; rows by color; one finger moves the plane with its tilt kept, a tap goes to a card with the same tilt; the reading card folds into a button and back; idle draws nothing";

export async function run(page) {
	const spec = [{ id: "R", text: "Root", x: 0, y: 0, width: 260, height: 80 }];
	const edges = [];
	const add = (cid, up, color) => (spec.push({ id: cid, text: `Card ${cid}`, x: 300, y: spec.length, width: 260, height: 80, color }), edges.push({ id: `e-${cid}`, fromNode: up, toNode: cid }));
	for (let i = 0; i < 6; i++) add(`k${i}`, "R", i % 2 ? "4" : "1");
	for (let i = 0; i < 3; i++) add(`k1-${i}`, "k1");
	const rest = async () => { await page.waitForTimeout(80); await page.waitForFunction(() => !window.space.fly && !window.space.frame, null, { timeout: 8000 }); };
	const open = async (o) => { await page.evaluate(([s, e, o]) => { window.space?.destroy(); window.openSpace(s, e, null, { mode: "columns", ...o }); }, [spec, edges, o]); await rest(); };
	const now = () => page.evaluate(() => { const v = window.space; const r = document.querySelector(".opc-3d-stage").getBoundingClientRect(); return { focus: v.focus, draws: v.draws, w: r.width, h: r.height, cam: v.cam, marks: [...document.querySelectorAll(".opc-3d-rows")].map((b) => `${b.dataset.id}:${[...b.children].map((c) => (c.classList.contains("is-active") ? "*" : "") + c.textContent).join()}`).join(" "), at: Object.fromEntries([...v.pos].map(([id, p]) => [id, { ...p, box: v.boxOf(id) }])) }; });
	const front = (s, up = "R") => Object.keys(s.at).filter((k) => (up === "R" ? /^k\d$/ : /^k1-/).test(k) && s.at[k].z === 0).sort().join();

	await open({ columnsSplit: "count", perRow: 3 });
	let s = await now();
	if (front(s) !== "k0,k1,k2") return `the first row in front: ${front(s)}`;
	if (!(s.at.k3.z < 0) || s.at.k3.z !== s.at.k5.z) return "the second row should stand behind the first";
	if (s.marks !== "R:*1,2") return `the row buttons: ${s.marks}`;
	await page.click('.opc-3d-rows[data-id="R"] > :nth-child(2)');
	await rest();
	s = await now();
	if (front(s) !== "k3,k4,k5" || s.marks !== "R:1,*2") return `the second row did not come to the front: ${front(s)} ${s.marks}`;
	for (const k of ["k3", "k4", "k5"]) { const b = s.at[k].box; if (b.l < 0 || b.r > s.w || b.t < 0 || b.b > s.h) return `${k} is out of sight`; }
	const d0 = s.draws;
	await page.waitForTimeout(350);
	if ((await now()).draws !== d0) return "draws while idle";

	// The way to the current card always runs through the front.
	await page.evaluate(() => window.space.focusOn("k1", true));
	await rest();
	s = await now();
	if (front(s) !== "k0,k1,k2") return `the row of the current card is not in front: ${front(s)}`;

	await open({ columnsSplit: "color" });
	s = await now();
	if (front(s) !== "k0,k2,k4" || s.at.k1.z !== s.at.k3.z) return `rows by color: ${front(s)}`;

	// One finger moves the plane; the tilt stays, also when a tap goes to a card.
	await open({ slide: true });
	await page.evaluate(() => { const v = window.space; v.cam = { ...v.cam, yaw: 0.5, pitch: 0.4 }; v.stale = true; v.draw(); });
	const a = await now();
	const [x, y] = [(a.at.k2.box.l + a.at.k2.box.r) / 2, (a.at.k2.box.t + a.at.k2.box.b) / 2];
	const stage = await page.evaluate(() => { const r = document.querySelector(".opc-3d-stage").getBoundingClientRect(); return { l: r.left, t: r.top }; });
	await page.mouse.move(stage.l + x, stage.t + y);
	await page.mouse.down();
	await page.mouse.move(stage.l + x - 90, stage.t + y + 40, { steps: 5 });
	await page.mouse.up();
	await rest();
	s = await now();
	if (s.cam.yaw !== a.cam.yaw || s.cam.pitch !== a.cam.pitch) return "sliding turned the view";
	const b = s.at.k2.box;
	if (Math.abs((b.l + b.r) / 2 - (x - 90)) > 12 || Math.abs((b.t + b.b) / 2 - (y + 40)) > 12) return `the card did not stay under the finger: ${JSON.stringify([x, y, b])}`;
	await page.mouse.click(stage.l + (b.l + b.r) / 2, stage.t + (b.t + b.b) / 2);
	await rest();
	s = await now();
	if (s.focus !== "k2" || s.cam.yaw !== a.cam.yaw || s.cam.pitch !== a.cam.pitch) return `a tap should go to the card with the same tilt: ${s.focus}`;

	// The reading card: folded into a button, small when open.
	if (await page.$(".opc-3d-read")) return "the reading card shows although it is folded away";
	await page.click(".opc-3d-read-open");
	const big = await page.evaluate(() => document.querySelector(".opc-3d-read").getBoundingClientRect().width / document.querySelector(".opc-3d-stage").clientWidth);
	if (big > 0.3) return `the reading card takes ${Math.round(big * 100)} % of the view`;
	await page.click(".opc-3d-read-close");
	return (await page.$(".opc-3d-read-open")) ? "" : "the reading card did not fold away";
}
