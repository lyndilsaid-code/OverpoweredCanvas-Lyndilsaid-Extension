/** Opens the built page in Chromium as a tablet would and uses it with a pen. `node check.mjs [folder of screenshots]` */
import { createRequire } from "node:module";
import { mkdir, readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const { chromium } = createRequire(import.meta.url)("playwright");
const shots = process.argv[2];
if (shots) await mkdir(shots, { recursive: true });
const built = process.env.APP_DIR ?? join(here, "../app/src/main/assets/web");
// A microphone that beeps, allowed without asking.
const browser = await chromium.launch({ args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"] });
const context = await browser.newContext({ viewport: { width: 936, height: 702 }, deviceScaleFactor: 2, hasTouch: true, locale: "it-IT" });
const page = await context.newPage();
page.setDefaultTimeout(4000);
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
// The Android side, as far as the page sees it.
await page.addInitScript(() => {
	const store = {};
	const vault = (window.vault = {});
	window.inkSaid = [];
	window.Native = {
		list: () => JSON.stringify(Object.keys(store)),
		read: (id) => store[id] ?? "",
		write: (id, t) => ((store[id] = t), true),
		remove: (id) => void delete store[id],
		pick: () => {},
		writeBytes: (id, b) => ((store[id] = b), true),
		pickBooks: (folder) => {
			store["book1.pdf"] = "its bytes are in the check";
			setTimeout(() => window.appHost.books(folder, JSON.stringify([{ id: "book1.pdf", name: "Heart.pdf" }])), 10);
		},
		saveAs: (name, text) => {
			vault[`uri:${name}`] = text;
			setTimeout(() => window.appHost.saved(`uri:${name}`, name), 10);
		},
		readLink: (u) => vault[u] ?? "",
		writeLink: (u, t) => ((vault[u] = t), true),
		share: (name, data, type) => (window.shared = { name, type, text: new TextDecoder().decode(Uint8Array.from(atob(data), (c) => c.charCodeAt(0))) }),
		events: () => "1.000 an event",
		note: () => {},
		awake: (on) => (window.awakes ??= []).push(on),
		fastInk: () => true,
		ink: (s) => window.inkSaid.push(JSON.parse(s)),
		refresh: () => {},
		moved: () => (window.movedTimes = (window.movedTimes ?? 0) + 1),
		clean: () => (window.cleaned = true),
		hand: () => window.handWay ?? 1,
		setHand: (w) => (window.handWay = w),
		// Onyx's pencil, as a plain dark box round the stroke.
		pencil: (json) => {
			const o = JSON.parse(json);
			(window.pencils ??= []).push(o);
			const xs = o.pts.filter((_v, i) => i % 3 === 0);
			const ys = o.pts.filter((_v, i) => i % 3 === 1);
			const [l, t] = [Math.floor(Math.min(...xs)), Math.floor(Math.min(...ys))];
			const [w, h] = [Math.ceil(Math.max(...xs)) - l + 1, Math.ceil(Math.max(...ys)) - t + 1];
			return `${l},${t},${w},${h};${btoa(String.fromCharCode(200).repeat(w * h))}`;
		},
		drawing: () => !!window.firmware,
		report: () => "",
		method: () => 1,
		setMethod: () => {},
		version: () => "0.3",
		readerReady: (id, lang) => setTimeout(() => window.appHost.inkRead(id, window.langs?.includes(lang) ? "yes" : "", ""), 5),
		readerPrepare: (id, lang) => setTimeout(() => ((window.langs ??= []).push(lang), window.appHost.inkRead(id, "yes", "")), 5),
		readerRead: (id, lang, line) => {
			(window.linesRead ??= []).push(JSON.parse(line));
			setTimeout(() => window.appHost.inkRead(id, lang === "it" ? (window.says ?? "arco aortico") : "", ""), 5);
		},
	};
});
// A book, as the Android side hands out the app's own files.
const printer = await (await browser.newContext()).newPage();
await printer.setContent(`<h1>Cardiology</h1>${"<p>The mitral valve closes at the first heart sound.</p>".repeat(25)}<h2 style="break-before:page">Signs</h2>${Array.from({ length: 9 }, (_, k) => `<p>Sign ${k} is heard over the heart while the person breathes out and it grows for as long as the valve stays open, which is a <b>clear sign</b> of its kind and of nothing else in the chest.</p>`).join("")}<ul><li>first point</li><li>second point</li></ul><svg width="200" height="120"><rect width="200" height="120" fill="#c33"/></svg>`);
const book = await printer.pdf({ format: "A4" });
await printer.close();
await page.route("https://app.files/**", async (r) => r.fulfill({ body: r.request().url().endsWith(".bin") ? Buffer.from(await page.evaluate((id) => window.Native.read(id), r.request().url().split("/").pop()), "base64") : book, headers: { "access-control-allow-origin": "*" } }));
await page.goto(`file://${join(built, "index.html")}`);
await page.waitForFunction(() => window.appReady, null, { timeout: 15000 });

let failed = 0;
const step = async (name, run) => {
	let wrong;
	try {
		wrong = await run();
	} catch (e) {
		wrong = String(e?.message ?? e);
	}
	if (!wrong && errors.length) wrong = `errors: ${errors.join(" | ").slice(0, 900)}`;
	errors.length = 0;
	if (wrong) failed++;
	console.log(`${wrong ? "FAIL" : "PASS"}  ${name}${wrong ? `\n      ${wrong}` : ""}`);
	if (shots) await page.screenshot({ path: join(shots, `${name.replace(/[^a-z0-9]+/gi, "-").slice(0, 40)}.png`) });
};
const cdp = await context.newCDPSession(page);
/** A stroke of the pen through the points. */
const pen = async (points) => {
	const at = (type, [x, y], buttons) => cdp.send("Input.dispatchMouseEvent", { type, x, y, button: "left", buttons, clickCount: 1, pointerType: "pen", force: 0.5 });
	await at("mousePressed", points[0], 1);
	for (let i = 1; i < points.length; i++)
		for (let k = 1; k <= 5; k++) await at("mouseMoved", [points[i - 1][0] + ((points[i][0] - points[i - 1][0]) * k) / 5, points[i - 1][1] + ((points[i][1] - points[i - 1][1]) * k) / 5], 1);
	await at("mouseReleased", points.at(-1), 0);
	await page.waitForTimeout(250);
};
const data = () => page.evaluate(() => window.appTest.view.canvas.getData());
const strokes = (d) => d.nodes.flatMap((n) => n["x-opc"]?.strokes ?? []).length;
const press = async (label) => {
	const button = page.locator(`[aria-label="${label}"]:visible`).first();
	// What the lasso holds can have more to do than its menu shows at first.
	if (!(await button.count()) && (await page.locator('.opc-lasso-menu [aria-label="More"]:visible').count())) await page.locator('.opc-lasso-menu [aria-label="More"]').click();
	await button.click();
};

await step("home shows", async () => ((await page.locator(".app-home h1").textContent()) === "I miei fogli" ? "" : "no title"));
await step("the home page tells where every button is", async () => {
	await page.getByText("Guida: dove sono i pulsanti").click();
	const rows = await page.locator(".app-guide-row").count();
	const bare = await page.locator(".app-guide-icon:not(:has(svg *))").count();
	if (shots) await page.screenshot({ path: join(shots, "guide.png") });
	await page.keyboard.press("Escape");
	if (await page.locator(".app-guide").count()) await page.locator(".modal-close-button").first().click();
	return rows > 15 && !bare && !(await page.locator(".app-guide").count()) ? "" : `${rows} rows, ${bare} without a picture`;
});
await step("new sheet opens in the paper", async () => {
	await page.getByText("Nuovo foglio").click();
	await page.waitForTimeout(500);
	return (await page.locator(".opc-paper").count()) ? "" : "no paper";
});
await step("pen draws", async () => {
	if (!(await page.locator(".opc-ink-toolbar:visible").count())) return "the pen is not ready";
	await page.waitForTimeout(200);
	await pen([[250, 300], [350, 350], [300, 420], [420, 450]]);
	const n = strokes(await data());
	return n === 1 ? "" : `${n} strokes: ${JSON.stringify(await data()).slice(0, 300)}`;
});
await step("fast ink told", async () => {
	await page.waitForTimeout(200);
	const last = await page.evaluate(() => window.inkSaid.at(-1));
	return last?.on && last.width > 0 && last.out.length > 1 ? "" : JSON.stringify(last);
});
await step("fast ink free over the sheet", async () => {
	const { area, out } = await page.evaluate(() => window.inkSaid.at(-1));
	// Points all over the sheet: most must be in no part left out (0.4 left out the whole sheet).
	let free = 0;
	for (let i = 1; i < 10; i++) for (let j = 1; j < 10; j++) {
		const [x, y] = [area[0] + ((area[2] - area[0]) * i) / 10, area[1] + ((area[3] - area[1]) * j) / 10];
		if (!out.some(([l, t, r, b]) => x >= l && x <= r && y >= t && y <= b)) free++;
	}
	return free > 60 ? "" : `${free} of 81 free: ${JSON.stringify(out)}`;
});
await step("a tap on the pen in use opens its panel", async () => {
	await page.locator(".opc-ink-pen.is-active").click();
	await page.waitForTimeout(150);
	const parts = await page.locator(".opc-ink-pen-panel .opc-ink-part-title").allTextContents();
	return parts.length === 6 ? "" : JSON.stringify(parts);
});
await step("fast ink off while a panel covers the page", async () => {
	const last = await page.evaluate(() => window.inkSaid.at(-1));
	return last && (!last.on || last.out.length > 2) ? "" : JSON.stringify(last);
});
await step("pencil, width on the paper", async () => {
	await page.locator(".opc-ink-type", { hasText: "Pencil" }).click();
	await page.locator(".opc-ink-choice button").nth(1).click();
	await page.waitForTimeout(150);
	return (await page.locator(".opc-ink-choice button.is-active").textContent()) === "Fixed on the paper" ? "" : "not kept";
});
const camera = () => page.evaluate(() => window.appTest.paper().state().cam);
await step("a pencil stroke is shown with the Boox's own pencil, once made", async () => {
	await page.mouse.click(600, 600);
	await page.waitForTimeout(200);
	const n = strokes(await data());
	await pen([[600, 250], [700, 330]]);
	await page.waitForTimeout(300);
	const look = () => page.evaluate(() => {
		// In the box and far from the line: only Onyx's picture has ink there.
		const [x, y] = [690, 262];
		return [...document.querySelectorAll(".opc-paper canvas")].some((c) => {
			const r = c.getBoundingClientRect();
			const d = c.getContext("2d").getImageData(Math.round((x - r.left) * (c.width / r.width)), Math.round((y - r.top) * (c.height / r.height)), 1, 1).data;
			return d[3] > 150 && d[0] < 40;
		});
	});
	const shown = await look();
	const p = await page.evaluate(() => window.pencils?.filter((o) => o.pen === "pencil").at(-1));
	const made = await page.evaluate(() => window.pencils?.filter((o) => o.pen === "pencil").length ?? 0);
	const near = p && Math.hypot(p.pts[0] - 1200, p.pts[1] - 500) < 2 && p.width > 0;
	const last = await page.evaluate(() => window.inkSaid.at(-1));
	await page.evaluate(() => window.appTest.paper().refresh());
	await page.waitForTimeout(200);
	const after = await page.evaluate(() => window.pencils?.filter((o) => o.pen === "pencil").length ?? 0);
	return strokes(await data()) === n + 1 && shown && near && Math.abs(p.width - last.width) < 0.2 && made === 1 && after === 1 ? "" : JSON.stringify({ shown, near, made, after, w: [p?.width, last.width], p: p?.pts.slice(0, 3) });
});
await step("the pencil's picture follows a zoom, and the screen is told", async () => {
	const before = await page.evaluate(() => window.movedTimes ?? 0);
	const z = (await camera()).z;
	await page.evaluate(() => window.appTest.paper().zoomAt(2, 600, 250));
	await page.waitForTimeout(500);
	const s = await page.evaluate(() => ({ moved: window.movedTimes ?? 0, made: window.pencils.filter((o) => o.pen === "pencil").length }));
	const dark = await page.evaluate(() => [...document.querySelectorAll(".opc-paper canvas")].some((c) => {
		const r = c.getBoundingClientRect();
		const d = c.getContext("2d").getImageData(Math.round((780 - r.left) * (c.width / r.width)), Math.round((274 - r.top) * (c.height / r.height)), 1, 1).data;
		return d[3] > 150 && d[0] < 40;
	}));
	await page.evaluate(() => window.appTest.paper().zoomAt(0.5, 600, 250));
	await page.waitForTimeout(400);
	return s.moved > before && s.made === 1 && dark ? "" : JSON.stringify({ ...s, before, dark, z });
});
await step("under the Boox's ink a stroke changes nothing on the page; a button shows it", async () => {
	await page.waitForTimeout(400);
	await page.evaluate(() => (window.firmware = true));
	await pen([[300, 560], [380, 570]]);
	const n = strokes(await data());
	await page.evaluate(() => {
		window.changes = [];
		window.watcher = new MutationObserver((l) => l.filter((m) => !m.target.closest?.(".canvas-wrapper > .canvas") && !(m.target.nodeName === "g" && m.attributeName === "transform")).forEach((m) => window.changes.push(`${m.type} ${m.target.className?.baseVal ?? m.target.className} ${m.attributeName ?? ""} ${[...m.addedNodes, ...m.removedNodes].map((v) => v.className?.baseVal ?? v.className ?? v.nodeName)}`)));
		window.watcher.observe(document.body, { subtree: true, childList: true, attributes: true, characterData: true });
	});
	const look = () => page.evaluate(() => [...document.querySelectorAll(".opc-paper canvas")].map((c) => {
		const d = c.getContext("2d").getImageData(0, 0, c.width, c.height).data;
		let sum = 0;
		for (let i = 3; i < d.length; i += 4) sum = (sum * 31 + d[i] + d[i - 1]) % 1000003;
		return sum;
	}).join());
	const before = await look();
	await pen([[300, 600], [380, 640], [420, 610]]);
	await pen([[300, 500], [380, 520], [420, 510]]);
	await page.waitForTimeout(500);
	const during = await look();
	const changes = await page.evaluate(() => (window.watcher.disconnect(), window.changes));
	const added = strokes(await data()) - n;
	await page.locator('[aria-label="More options"]').click();
	await page.waitForTimeout(200);
	const after = await look();
	await page.locator('[aria-label="More options"]').click();
	await page.evaluate(() => (window.firmware = false));
	return added === 2 && before === during && after !== during && !changes.length ? "" : JSON.stringify({ added, same: before === during, shown: after !== during, changes: [...new Set(changes)].slice(0, 20) });
});
await step("a tap Android drops, or whose button was drawn again, still works, once", async () => {
	const more = () => page.locator(".opc-ink-more").count();
	const drop = (replace) => page.evaluate((replace) => {
		const b = document.querySelector('[aria-label="More options"]');
		const r = b.getBoundingClientRect();
		const ev = (type, x) => b.dispatchEvent(new PointerEvent(type, { bubbles: true, isPrimary: true, pointerId: 77, pointerType: "pen", button: 0, clientX: x, clientY: r.top + r.height / 2 }));
		ev("pointerdown", r.left + 12);
		const black = b.classList.contains("is-pressed");
		ev("pointermove", r.left + 22);
		ev("pointercancel", r.left + 22);
		return black;
	}, replace);
	const was = await more();
	const black = await drop();
	await page.waitForTimeout(200);
	const open = await more();
	await page.locator('[aria-label="More options"]').click();
	await page.waitForTimeout(250);
	const closed = await more();
	return was === 0 && black && open === 1 && closed === 0 ? "" : JSON.stringify({ was, black, open, closed });
});
await step("more options in parts", async () => {
	await page.mouse.click(600, 600);
	await page.locator('[aria-label="More options"]').click();
	return (await page.locator(".opc-ink-more .opc-ink-part").count()) === 3 ? "" : "parts";
});
const differ = (a, b) => {
	const [p, q] = [JSON.stringify(a) ?? "", JSON.stringify(b) ?? ""];
	let i = 0;
	while (i < p.length && p[i] === q[i]) i++;
	return `${p.slice(Math.max(0, i - 40), i + 60)} → ${q.slice(Math.max(0, i - 40), i + 60)}`;
};
await page.evaluate(async () => {
	window.paperOf = () => window.appTest.paper();
});
await step("a pen's stroke is shown with the Boox's own pen too, and made again after a zoom", async () => {
	const n = () => page.evaluate(() => (window.pencils ?? []).filter((o) => o.pen === "ballpoint" || o.pen === "pen" || o.pen === "fountain").length);
	if ((await n()) < 2) return `${await n()} made`;
	await page.waitForTimeout(900);
	const all = await page.evaluate(() => window.appTest.view.canvas.getData().nodes.flatMap((v) => v["x-opc"]?.strokes ?? []).filter((v) => !v.grain).length);
	const zoom = async (by, times) => {
		const at = await n();
		for (let i = 0; i < times; i++) {
			await page.evaluate((f) => window.paperOf().zoomAt(f, 450, 380), by);
			await page.waitForTimeout(90);
		}
		const during = (await n()) - at;
		await page.waitForTimeout(1100);
		return [during, (await n()) - at - during];
	};
	// A hardly changed zoom needs no new pictures; a larger one makes each once, when it rests. Never while it moves.
	const little = await zoom(1.02, 3);
	const large = await zoom(1.2, 4);
	const back = await zoom(1 / 1.2, 4);
	return little[0] + little[1] + large[0] + back[0] === 0 && large[1] <= all && back[1] <= all && large[1] > 0 ? "" : JSON.stringify({ all, little, large, back });
});
await step("moving the sheet keeps it as sharp as at rest, only zooming draws coarser", async () => {
	const width = () => page.evaluate(() => document.querySelector(".opc-paper canvas").width);
	const rest = await width();
	const cam = await camera();
	const at = await page.evaluate(async (c) => {
		const p = window.paperOf();
		const w = [];
		for (let i = 1; i < 4; i++) {
			p.setCamera({ ...c, cx: c.cx + i * 5 });
			p.draw();
			w.push(document.querySelector(".opc-paper canvas").width);
		}
		p.setCamera(c);
		p.zoomAt(1.1, 400, 300);
		p.draw();
		w.push(document.querySelector(".opc-paper canvas").width);
		p.zoomAt(1 / 1.1, 400, 300);
		return w;
	}, cam);
	await page.waitForTimeout(500);
	return at.slice(0, 3).every((w) => w === rest) && at[3] < rest && (await width()) === rest ? "" : JSON.stringify({ rest, at });
});
const noteData = async () => (await data()).nodes.filter((n) => n["x-opc"]?.inkNote);
const inkOn = () => page.evaluate(() => window.inkSaid.at(-1));
await step("lassoed words get a note: ring, cloud, its window with its own paper", async () => {
	await page.mouse.click(600, 600);
	await page.evaluate(() => window.paperOf().fitAll());
	await page.waitForTimeout(900);
	const before = await camera();
	const n = strokes(await data());
	await page.evaluate(() => window.appTest.tool("select"));
	await page.waitForTimeout(150);
	await pen([[60, 130], [860, 130], [860, 560], [60, 560], [60, 131]]);
	await press("Add a note to this handwriting");
	await page.waitForTimeout(500);
	const made = (await noteData())[0];
	const open = await page.locator(".opc-note-head").count();
	const el = await page.locator(".opc-paper").boundingBox();
	// Written in the window: on the note's own page.
	await page.evaluate(() => window.appTest.tool("ballpoint"));
	await page.waitForTimeout(300);
	const fast = await inkOn();
	const mid = [el.x + el.width / 2, el.y + el.height / 2];
	await pen([[mid[0], mid[1]], [mid[0] + 60, mid[1] + 30]]);
	const d = await data();
	const inner = d.nodes.filter((v) => v["x-opc"]?.strokes && v["x-opc"]?.page).length;
	await page.locator('.opc-note-head [aria-label="Paper kind"]').click();
	await page.locator(".menu-item", { hasText: "Squares" }).click();
	await page.waitForTimeout(300);
	if (shots) await page.screenshot({ path: join(shots, "note-window.png") });
	await press("Close the note");
	await page.waitForTimeout(400);
	const after = await camera();
	const cloud = await page.locator(".opc-note-cloud").count();
	const same = Math.abs(after.cx - before.cx) + Math.abs(after.cy - before.cy) < 0.001 && Math.abs(after.z / before.z - 1) < 1e-6;
	const ok = made?.["x-opc"].inkNote.ink.length > 0 && open === 1 && el.width < 936 && strokes(d) === n + 1 && inner === 1 && fast.on && fast.area[0] >= el.x * 2 - 2 && cloud === 1 && same && (await noteData())[0]["x-opc"].inkNote.paper === "grid";
	return ok ? "" : JSON.stringify({ made: made?.["x-opc"], open, el, inner, fast, cloud, same, before, after, n, now: strokes(d) });
});
await step("the cloud opens it with the pen in hand; text is kept and shown formatted", async () => {
	await page.locator(".opc-note-cloud").click();
	await page.waitForTimeout(400);
	await press("Its text");
	await page.locator(".opc-note-area").fill("prova");
	await page.locator('.opc-note-tools [aria-label="List"]').click();
	await page.waitForTimeout(200);
	const off = await inkOn();
	await page.locator('.opc-note-tools [aria-label="Show it formatted"]').click();
	const li = await page.locator(".opc-note-shown li").textContent();
	await press("Whole page");
	const wide = await page.locator(".opc-note-text").boundingBox();
	if (shots) await page.screenshot({ path: join(shots, "note-text.png") });
	await press("Back to a window");
	await press("Close the note");
	await page.waitForTimeout(300);
	const text = (await noteData())[0]["x-opc"].inkNote.text;
	return text === "- prova" && li === "prova" && !off.on && wide.width > 900 && !(await page.locator(".opc-note-head, .opc-note-text, .opc-note-behind").count()) ? "" : JSON.stringify({ text, li, off, wide });
});
await step("a sticky note where the paper is tapped; moved, and deleted with its paper", async () => {
	await press("Sticky note");
	await page.mouse.click(700, 420);
	await page.waitForTimeout(500);
	const open = await page.locator(".opc-note-head").count();
	await press("Close the note");
	await page.waitForTimeout(300);
	const c = page.locator(".opc-note-cloud").last();
	const b = await c.boundingBox();
	const near = Math.hypot(b.x + b.width / 2 - 700, b.y + b.height / 2 - 420);
	await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
	await page.mouse.down();
	await page.mouse.move(600, 380, { steps: 4 });
	await page.mouse.up();
	await page.waitForTimeout(300);
	const m = await c.boundingBox();
	const moved = Math.hypot(m.x - b.x + 100, m.y - b.y + 40);
	const still = await page.locator(".opc-note-head").count();
	const pages = (await data())["x-opc"].pages.length;
	await c.click({ button: "right" });
	await page.locator(".menu-item", { hasText: "Delete the note" }).click();
	await page.waitForTimeout(300);
	const d = await data();
	const left = (await noteData()).length;
	if (shots) await page.screenshot({ path: join(shots, "note-ring.png") });
	return open === 1 && near < 4 && moved < 4 && !still && pages === 2 && left === 1 && d["x-opc"].pages.length === 1 ? "" : JSON.stringify({ open, near, moved, still, pages, left, now: d["x-opc"].pages });
});
await step("handwriting is read, searched with the rest, and corrected", async () => {
	await press("Search the notes");
	await page.locator(".opc-words-row button", { hasText: "Reading handwriting" }).click();
	await page.locator(".opc-words button", { hasText: "Download" }).first().click();
	await page.waitForTimeout(200);
	if (shots) await page.screenshot({ path: join(shots, "words-settings.png") });
	await page.locator(".opc-words .modal-close-button").click();
	await press("Search the notes");
	await page.locator(".opc-words-row button", { hasText: "Words of this note" }).click();
	await page.locator(".opc-words-free").fill("esame di anatomia");
	await page.locator(".opc-words-row button", { hasText: "Read now" }).click();
	await page.waitForTimeout(600);
	const lines = await page.locator(".opc-words-line input").count();
	if (shots) await page.screenshot({ path: join(shots, "words-note.png") });
	await page.locator(".opc-words-line input").first().fill("vena cava");
	await page.locator(".opc-words-line input").first().press("Tab");
	await page.locator(".opc-words .modal-close-button").click();
	await page.waitForTimeout(200);
	const found = {};
	for (const q of ["vena cava", "anatomia", "zzzz"]) {
		await press("Search the notes");
		await page.locator(".opc-words-field").fill(q);
		await page.waitForTimeout(450);
		found[q] = await page.locator(".opc-words-found").count();
		if (q === "vena cava") {
			if (shots) await page.screenshot({ path: join(shots, "words-search.png") });
			await page.locator(".opc-words-found").first().click();
			await page.waitForTimeout(700);
			if (shots) await page.screenshot({ path: join(shots, "words-shown.png") });
		} else await page.locator(".opc-words .modal-close-button").click();
	}
	const kept = (await page.evaluate(() => window.appTest.view.canvas.getData()["x-opc"])) ?? {};
	const read = await page.evaluate(() => window.linesRead?.length);
	return lines > 0 && read > 0 && found["vena cava"] === 1 && found.anatomia === 1 && !found.zzzz && kept.inkData === "esame di anatomia" && kept.inkWords.some((w) => w.own && w.text === "vena cava") ? "" : JSON.stringify({ lines, read, found, kept: kept.inkWords, data: kept.inkData });
});

await step("with the pen in use a held finger copies and pastes a link to a place, which leads there", async () => {
	const held = async (x, y, item) => {
		await page.waitForTimeout(1000); // one long press at a time
		await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
		await page.waitForTimeout(750);
		await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
		if (shots) await page.screenshot({ path: join(shots, "place-held.png") });
		await page.locator(".menu .menu-item", { hasText: item }).first().click({ timeout: 4000 });
		await page.waitForTimeout(500);
	};
	const signs = async () => (await data()).nodes.filter((n) => n["x-opc"]?.inkNote?.place);
	await held(300, 300, "Copy a link to this place");
	await held(420, 560, "Paste the link here:");
	const two = await signs();
	if (shots) await page.screenshot({ path: join(shots, "place-links.png") });
	const paired = two.length === 2 && two[0]["x-opc"].inkNote.twin === two[1].id && two[1]["x-opc"].inkNote.twin === two[0].id;
	// Tapped: it goes to the other end. Then both away, one from its menu.
	await page.locator(".opc-note-cloud.is-link").last().click();
	await page.waitForTimeout(900);
	const at = await camera();
	const ends = two.map((n) => n["x-opc"].inkNote.place);
	const came = ends.some((e) => Math.abs(e.cx - at.cx) < 1 && Math.abs(e.cy - at.cy) < 1 && Math.abs(e.z / at.z - 1) < 0.01);
	for (let i = 0; i < 2; i++) {
		await page.evaluate((id) => { const c = window.appTest.view.canvas; c.removeNode(c.nodes.get(id)); c.requestSave(); }, two[i]?.id);
	}
	await page.waitForTimeout(400);
	return paired && came ? "" : JSON.stringify({ n: two.length, came, at, ends });
});

await step("what the lasso holds has its menu beside it: copy, paste, cut, a link, another page", async () => {
	await page.evaluate(() => { const p = window.paperOf(); p.setCamera({ cx: 90000, cy: 90000, z: 1 }); if (!p.isInking()) p.toggleInk(); window.appTest.tool("ballpoint"); });
	await page.waitForTimeout(700);
	const r = await page.locator(".opc-paper").boundingBox();
	const [x, y] = [r.x + 200, r.y + 260];
	const near = async () => (await data()).nodes.filter((n) => n.x > 80000 && n["x-opc"]?.strokes).flatMap((n) => n["x-opc"].strokes).length;
	const sent = async () => (await data()).nodes.filter((n) => n["x-opc"]?.strokes && n["x-opc"]?.page).length;
	await pen([[x, y], [x + 40, y + 20], [x + 90, y]]);
	await pen([[x, y + 30], [x + 40, y + 50], [x + 90, y + 30]]);
	await page.evaluate(() => window.appTest.tool("select"));
	await page.waitForTimeout(150);
	const round = () => pen([[x - 30, y - 30], [x + 130, y - 30], [x + 130, y + 80], [x - 30, y + 80], [x - 30, y - 29]]);
	await round();
	await page.waitForTimeout(250);
	const menu = await page.locator(".opc-lasso-menu").boundingBox();
	const names = await page.locator(".opc-lasso-name").allTextContents();
	if (shots) await page.screenshot({ path: join(shots, "lasso-menu.png") });
	const counts = [await near()];
	await press("Copy this handwriting");
	// A tap of the lasso elsewhere offers to paste there.
	await pen([[x + 300, y + 250], [x + 300, y + 250]]);
	await page.waitForTimeout(200);
	const offered = await page.locator(".opc-lasso-name").allTextContents();
	await press("Paste the handwriting");
	await page.waitForTimeout(400);
	counts.push(await near());
	await press("Cut this handwriting");
	await page.waitForTimeout(300);
	counts.push(await near());
	await round();
	await page.waitForTimeout(200);
	await press("Copy a link to this part");
	const kept = await page.evaluate(() => window.paperOf().camera());
	const pages = await sent();
	await press("Move to another page");
	await page.locator(".menu-item", { hasText: "New page" }).click();
	await page.locator(".modal input, .app-modal input").first().press("Enter");
	await page.waitForTimeout(600);
	const sum = { beside: menu && menu.y > y + 40 && menu.y < y + 200, names: ["Cut", "Copy", "Convert", "Copy link", "To a page", "More"].every((n) => names.includes(n)), offered, counts, kept: Math.round(kept.z * 100) / 100, moved: (await sent()) - pages };
	await page.evaluate(() => document.querySelectorAll(".notice").forEach((n) => n.remove()));
	await page.evaluate(() => window.appTest.tool("ballpoint"));
	return JSON.stringify(sum) === JSON.stringify({ beside: true, names: true, offered: ["Paste"], counts: [2, 4, 2], kept: 1, moved: 2 }) ? "" : JSON.stringify({ ...sum, menu, all: names });
});
await step("two taps of a finger turn handwriting into typed words, and the menu puts it back", async () => {
	const all = async () => (await data()).nodes.flatMap((n) => n["x-opc"]?.strokes ?? []);
	const before = (await all()).length;
	// Clear of what is already there.
	const spot = await page.evaluate(() => {
		const e = document.elementFromPoint(260, 620);
		return !!e?.closest(".opc-infinite-paper, .canvas-wrapper");
	});
	await pen([[230, 600], [215, 612], [230, 630]]);
	await pen([[240, 600], [240, 630]]);
	await pen([[250, 600], [265, 615], [250, 630]]);
	const wrote = (await all()).length - before;
	const tap = async () => {
		for (let i = 0; i < 2; i++) {
			await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: 240, y: 615 }] });
			await page.waitForTimeout(40);
			await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
			await page.waitForTimeout(90);
		}
		await page.waitForTimeout(700);
	};
	await tap();
	const typed = (await all()).filter((s) => s.typed);
	if (shots) await page.screenshot({ path: join(shots, "neat-typed.png") });
	await tap();
	await page.locator(".menu .menu-item", { hasText: "Back to my handwriting" }).click();
	await page.waitForTimeout(400);
	const after = await all();
	for (let i = 0; i < 5; i++) await page.evaluate(() => window.appTest.view.canvas.undo());
	await page.waitForTimeout(300);
	const end = (await all()).length;
	return spot && wrote === 3 && typed.length > 0 && typed.map((s) => s.typed.text).join(" ") === "arco aortico" && !after.some((s) => s.typed) && after.length === before + 3 && end === before ? "" : JSON.stringify({ spot, before, wrote, typed: typed.map((s) => s.typed.text), after: after.length, end });
});
await step("two taps on a handwritten fraction set it as a formula", async () => {
	const all = async () => (await data()).nodes.flatMap((n) => n["x-opc"]?.strokes ?? []);
	const before = (await all()).length;
	await page.evaluate(() => (window.says = "1 2"));
	await pen([[250, 560], [250, 590]]);
	await pen([[226, 600], [276, 600]]);
	await pen([[240, 617], [241, 613], [244, 611], [248, 609], [252, 609], [255, 610], [258, 613], [260, 616], [260, 619], [259, 623], [256, 625], [255, 625], [249, 631], [241, 638], [250, 637], [263, 638]]);
	for (let i = 0; i < 2; i++) {
		await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: 250, y: 600 }] });
		await page.waitForTimeout(40);
		await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
		await page.waitForTimeout(90);
	}
	await page.waitForTimeout(900);
	const typed = (await all()).filter((s) => s.typed).map((s) => (s.typed.math ? "" : "words: ") + s.typed.text);
	if (shots) await page.screenshot({ path: join(shots, "formula.png") });
	await page.evaluate(() => (window.says = undefined));
	for (let i = 0; i < 4; i++) await page.evaluate(() => window.appTest.view.canvas.undo());
	await page.waitForTimeout(300);
	return typed.join() === "\\frac{1}{2}" && (await all()).length === before ? "" : JSON.stringify({ typed, before, end: (await all()).length });
});
await step("lassoed handwriting becomes a chapter and gets a tag; the list finds the sheet by it", async () => {
	const root = async () => (await data())["x-opc"];
	await pen([[230, 600], [215, 612], [230, 630]]);
	await pen([[240, 600], [240, 630]]);
	const circle = async () => {
		await page.evaluate(() => window.appTest.tool("select"));
		await page.waitForTimeout(200);
		await pen([[205, 590], [255, 590], [255, 640], [205, 640], [205, 592]]);
		await page.waitForTimeout(300);
	};
	await circle();
	await press("Add to the contents");
	await page.locator(".modal input").first().waitFor();
	const words = await page.locator(".modal input").inputValue();
	await page.locator(".modal .mod-cta").click();
	await page.waitForTimeout(300);
	const line = await page.locator(".opc-paper-marks .opc-paper-mark-go").allInnerTexts();
	if (shots) await page.screenshot({ path: join(shots, "contents.png") });
	await page.locator(".opc-paper-marks-head button").last().click();
	await circle();
	await press("Tags of this handwriting");
	await page.locator(".modal input").fill("cuore, da ripassare");
	await page.locator(".modal .mod-cta").click();
	await page.evaluate(() => window.appTest.command("ink-words:note-tags"));
	await page.locator(".modal input").fill("esame");
	if (shots) await page.screenshot({ path: join(shots, "tags.png") });
	await page.locator(".modal .mod-cta").click();
	await page.evaluate(() => window.appTest.command("ink-words:search-notes"));
	await page.locator(".opc-words-tag", { hasText: "cuore" }).click();
	await page.waitForTimeout(200);
	const found = await page.locator(".opc-words-found").count();
	if (shots) await page.screenshot({ path: join(shots, "tag-search.png") });
	await page.locator(".modal-close-button").click();
	const x = await root();
	await page.evaluate(() => window.appTest.tool("ballpoint"));
	await page.waitForTimeout(200);
	return words === "arco aortico" && line.join() === words && x.paperMarks?.at(-1)?.level === 1 && x.inkTagged?.[0]?.tags.join() === "cuore,da-ripassare" && x.inkTags?.join() === "esame" && found === 1 ? "" : JSON.stringify({ words, line, tagged: x.inkTagged, tags: x.inkTags, found });
});
await step("a link to another sheet: new one made, followed, back again; the graph joins them", async () => {
	await page.evaluate(() => window.paperOf().stickyAt(700, 420, true));
	await page.locator(".prompt-input").fill("Cuore");
	await page.locator(".suggestion-item", { hasText: "Cuore" }).last().click();
	await page.waitForTimeout(300);
	const cloud = page.locator(".opc-note-cloud.is-link").first();
	const label = (await cloud.textContent()).trim();
	await cloud.click();
	await page.waitForTimeout(500);
	const there = await page.locator(".app-name").textContent();
	await page.locator(".app-bar [aria-label]").first().click();
	await page.waitForTimeout(500);
	const back = await page.locator(".app-name").textContent();
	const graphs = [];
	await press("Graph of notes");
	await page.waitForTimeout(700);
	for (const deep of [false, true]) {
		if (deep) await page.locator('.opc-graph [aria-label="Three dimensions"]').click();
		await page.waitForTimeout(700);
		graphs.push(await page.locator(".opc-graph-list button").count());
		if (shots) await page.screenshot({ path: join(shots, deep ? "graph-3d.png" : "graph.png") });
	}
	await page.locator('.opc-graph [aria-label="Three dimensions"]').click();
	await page.locator(".opc-graph-list button").first().click();
	const other = await page.locator(".opc-graph-head strong").textContent();
	await page.locator(".opc-graph .modal-close-button").click();
	await page.locator(".opc-note-cloud.is-link").first().click({ button: "right" });
	await page.locator(".menu-item", { hasText: "Delete the link" }).click();
	await page.waitForTimeout(300);
	const left = await page.locator(".opc-note-cloud.is-link").count();
	return label === "Cuore" && there === "Cuore" && back !== "Cuore" && graphs.join() === "1,1" && other === "Cuore" && !left ? "" : JSON.stringify({ label, there, back, graphs, other, left });
});
await step("very deep zoom keeps drawing", async () => {
	await page.mouse.click(600, 600);
	const before = (await camera()).z;
	const count = strokes(await data());
	for (let i = 0; i < 60; i++) await page.evaluate(() => window.paperOf().zoomAt(1.6, 450, 380));
	await page.waitForTimeout(300);
	await pen([[300, 300], [500, 340], [420, 480]]);
	const depth = await page.evaluate(() => window.paperOf().zoomLog10());
	const now = strokes(await data());
	return depth > 11 && now === count + 1 ? "" : `10^${depth}, strokes ${count} → ${now}, from ${before}`;
});
await step("undo takes the deep stroke back, redo brings it", async () => {
	const n = strokes(await data());
	await page.locator(".app-steps .canvas-control-item").first().click();
	await page.waitForTimeout(200);
	const u = strokes(await data());
	await page.locator(".app-steps .canvas-control-item").nth(1).click();
	await page.waitForTimeout(200);
	return u === n - 1 && strokes(await data()) === n ? "" : `${n} → ${u}`;
});
await step("page format", async () => {
	await page.evaluate(() => window.paperOf().fitAll());
	await page.locator('.canvas-card-menu [aria-label="Page format"], .canvas-card-menu .opc-paper-item:has(.lucide-file-text)').first().click();
	await page.waitForTimeout(300);
	return (await page.locator(".modal").count()) ? "" : "no window";
});
await step("sheet chosen", async () => {
	const texts = await page.locator(".modal button, .modal select").allTextContents();
	const cta = page.locator(".modal button.mod-cta").first();
	if (await cta.count()) await cta.click();
	else return JSON.stringify(texts);
	await page.waitForTimeout(500);
	const d = await data();
	return d["x-opc"]?.paper ? "" : JSON.stringify(d["x-opc"]);
});
await step("a stroke past the sheet's edge asks for a new page", async () => {
	await page.locator(".modal-close-button").click({ timeout: 300 }).catch(() => {});
	await page.evaluate(() => window.paperOf().fitAll());
	await page.waitForTimeout(700);
	await page.evaluate(() => window.paperOf().zoomAt(0.25, 300, 200));
	await page.waitForTimeout(200);
	const box = await page.evaluate(() => {
		const p = window.paperOf();
		const s = p.sheets[0];
		const r = p.el.getBoundingClientRect();
		const x = (v) => (v - p.cam.cx) * p.cam.z + r.left + r.width / 2;
		return { left: x(s.x), right: x(s.x + s.width) };
	});
	const y = 330;
	// As when the Boox draws the live stroke.
	await page.evaluate(() => (window.firmware = true));
	await pen([[box.right - 120, y], [box.right - 40, y + 10], [box.right + 40, y + 15]]);
	await page.evaluate(() => (window.firmware = false));
	await page.waitForTimeout(600);
	return (await page.locator(".opc-paper-ask").count()) ? "" : `no question ${JSON.stringify(box)}`;
});
await step("the page is made and opened", async () => {
	await page.locator(".opc-paper-ask button", { hasText: /link|new page/i }).first().click({ timeout: 2000 });
	await page.waitForTimeout(200);
	const name = page.locator(".modal input").first();
	if (await name.count()) {
		await name.fill("Dettagli");
		await page.locator(".modal button.mod-cta").first().click();
	}
	await page.waitForTimeout(700);
	const d = await data();
	return (d["x-opc"]?.pages ?? []).length || d.nodes.some((n) => n["x-opc"]?.page) ? "" : JSON.stringify(d["x-opc"]);
});
await step("sent to Obsidian as a new note", async () => {
	await page.locator(".app-bar button").last().click();
	await page.locator(".menu-item", { hasText: "Salva come nuova nota" }).click();
	await page.waitForTimeout(200);
	const same = await page.evaluate(() => {
		const { view, files } = window.appTest;
		return Object.values(window.vault)[0] === files.read(view.file);
	});
	return same ? "" : "other text";
});
await step("a change in Obsidian too: asks", async () => {
	await pen([[300, 300], [330, 340]]);
	await page.evaluate(() => {
		const k = Object.keys(window.vault)[0];
		const d = JSON.parse(window.vault[k]);
		d.nodes.push({ id: "fromvault", type: "text", text: "Vault", x: 0, y: 0, width: 200, height: 60 });
		window.vault[k] = JSON.stringify(d);
	});
	await page.locator(".app-bar button").last().click();
	await page.locator(".menu-item", { hasText: "Invia a Foglio" }).click();
	await page.waitForTimeout(150);
	const n = await page.locator(".modal .app-choices button").count();
	await page.locator(".modal .app-choices button").nth(1).click();
	await page.waitForTimeout(400);
	const d = await data();
	return n === 4 && d.nodes.some((x) => x.id === "fromvault") ? "" : `${n} choices`;
});
if (process.env.NOTE) {
	const text = await readFile(process.env.NOTE, "utf8");
	await step("a real note comes back whole", async () => {
		await page.evaluate((t) => ((window.vault["uri:real"] = t), window.appHost.picked("uri:real", "Real.canvas", t)), text);
		await page.waitForTimeout(2500);
		if (!(await page.locator(".opc-ink-toolbar:visible").count())) await page.locator(".opc-card-drawing").click();
		await page.waitForTimeout(200);
		await pen([[300, 300], [330, 340], [360, 300]]);
		await page.waitForTimeout(1200);
		const back = JSON.parse(await page.evaluate(() => window.appTest.files.read(window.appTest.view.file)));
		const from = JSON.parse(text);
		const wrong = [];
		for (const kind of ["nodes", "edges"]) {
			const now = new Map(back[kind].map((x) => [x.id, x]));
			for (const x of from[kind]) {
				const y = now.get(x.id);
				if (!y) wrong.push(`${kind} ${x.id} lost`);
				else for (const k of new Set([...Object.keys(x), ...Object.keys(y)])) if (JSON.stringify(x[k]) !== JSON.stringify(y[k])) wrong.push(`${x.id}.${k}: ${differ(x[k], y[k])}`);
			}
		}
		for (const k of Object.keys(from)) if (k !== "nodes" && k !== "edges" && JSON.stringify(from[k]) !== JSON.stringify(back[k])) wrong.push(`root ${k}`);
		console.log(`      ${from.nodes.length} cards, ${from.edges.length} connectors, ${back.nodes.length - from.nodes.length} new`);
		return wrong.length ? `${wrong.length} differences: ${wrong.slice(0, 8).join("; ")}` : "";
	});
}
await step("what the hand does on the sheet is chosen", async () => {
	if (!(await page.locator(".app-bar:visible").count())) await page.locator(".app-item-main").first().click();
	await page.waitForTimeout(300);
	await page.locator('.app-bar button:visible').last().click();
	await page.locator(".menu-item", { hasText: "Mano sul foglio" }).click({ timeout: 2000 });
	await page.locator(".modal button", { hasText: "Solo la penna" }).click();
	await page.waitForTimeout(300);
	const on = await page.locator(".modal button.mod-cta", { hasText: "Solo la penna" }).count();
	await page.locator(".modal-close-button").click();
	return on && (await page.evaluate(() => window.handWay)) === 2 ? "" : "not chosen";
});
await step("the log is shared from the sheet's menu", async () => {
	if (!(await page.locator(".app-bar:visible").count())) await page.locator(".app-item-main").first().click();
	await page.waitForTimeout(300);
	await page.locator('.app-bar button:visible').last().click();
	await page.getByText("Condividi il log").click({ timeout: 2000 });
	const s = await page.evaluate(() => window.shared);
	return s?.type === "text/plain" && /^foglio-infinito-log-.*\.txt$/.test(s.name) && s.text.includes("an event") && s.text.includes("PAGINA") ? "" : JSON.stringify(s);
});
await step("a sheet goes into a folder, and its tag finds it from the list", async () => {
	while (await page.evaluate(() => window.appHost.back())) await page.waitForTimeout(50);
	await page.locator(".app-tag", { hasText: "#esame" }).click();
	const tagged = await page.locator(".app-item .app-item-name").allInnerTexts();
	await page.locator('.app-item [aria-label="Invia a Obsidian"]').first().click();
	await page.locator(".menu .menu-item", { hasText: "Sposta in una cartella" }).click();
	await page.locator(".menu .menu-item", { hasText: "Nuova cartella" }).click();
	await page.locator(".modal input").fill("Anatomia/Cuore");
	await page.locator(".modal .mod-cta").click();
	await page.locator(".app-tag", { hasText: "#esame" }).click();
	await page.locator(".app-item", { hasText: "Anatomia" }).locator(".app-item-main").click();
	await page.locator(".app-item", { hasText: "Cuore" }).locator(".app-item-main").first().click();
	const inside = await page.locator(".app-item:not(.app-folder-head) .app-item-name").allInnerTexts();
	if (shots) await page.screenshot({ path: join(shots, "folders.png") });
	await page.locator(".app-folder-head button").click();
	await page.locator(".app-folder-head button").click();
	return tagged.length === 1 && inside.join() === tagged.join() ? "" : JSON.stringify({ tagged, inside });
});
await step("a book is taken in, read beside a sheet and marked with the pen", async () => {
	while (await page.evaluate(() => window.appHost.back())) await page.waitForTimeout(50);
	await page.locator(".app-actions").getByText("Libri").click();
	await page.locator(".opc-library-actions button").last().click();
	await page.locator(".opc-library-tile.is-book img").waitFor();
	await page.locator(".app-side .app-bar button").first().click();
	await page.getByText("Nuovo foglio").click();
	await press("Apri accanto al foglio");
	await page.locator(".suggestion-item", { hasText: "Heart" }).click();
	await page.locator(".app-side .opc-pdf-pages canvas").first().waitFor();
	await page.waitForTimeout(500);
	await page.locator('.app-side .opc-reader-bar [aria-label="Highlighter: drag over words to highlight them in the chosen color"]').click();
	const s = await page.locator(".app-side .opc-reader-stage").boundingBox();
	await pen([[s.x + 30, s.y + 70], [s.x + 120, s.y + 70], [s.x + 200, s.y + 70]]);
	await page.waitForTimeout(600);
	const marks = await page.evaluate(() => window.appTest.files.read(window.appTest.files.get("Library/Heart.pdf.highlights.json")));
	return /mitral/.test(marks) ? "" : marks.slice(0, 200);
});
await step("a note between the lines of the book: the text makes room, the fast ink goes there and back", async () => {
	await page.locator(".app-side .opc-reader-flow-button").click();
	await page.locator(".app-side .opc-pdf-text.is-flow span").first().waitFor();
	await page.waitForTimeout(400);
	await page.locator(".app-side .opc-reader-note-button").click();
	const w = await page.evaluate(() => { const s = [...document.querySelectorAll(".app-side .opc-pdf-text.is-flow span[data-idx]")].filter((x) => /mitral/.test(x.textContent))[1].getClientRects()[0]; return [s.left + 40, s.top + s.height / 2]; });
	await pen([w, w]);
	await page.locator(".opc-note-pad.is-writing").waitFor();
	await page.waitForTimeout(400);
	const b = await page.locator(".opc-note-pad.is-writing").boundingBox();
	const said = await page.evaluate(() => window.inkSaid.at(-1));
	if (!said.on || Math.abs(said.area[0] / 2 - b.x) > 2 || Math.abs(said.area[1] / 2 - b.y) > 2) return `the fast ink is not on the note: ${JSON.stringify([said, b]).slice(0, 300)}`;
	const dark = () => page.evaluate(() => [...document.querySelectorAll(".opc-note-pad.is-writing canvas")].map((c) => { const d = c.getContext("2d").getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 3; i < d.length; i += 4) n += d[i] > 60; return n; }));
	// The firmware shows the stroke: the page keeps it back, and draws it when that gives way.
	await page.evaluate(() => (window.firmware = true));
	await pen([[b.x + 30, b.y + 40], [b.x + 80, b.y + 60], [b.x + 130, b.y + 40]]);
	await page.waitForTimeout(300);
	const held = await dark();
	await page.evaluate(() => (window.firmware = false));
	await page.locator(".opc-book-note-done").click();
	await page.waitForTimeout(900);
	const [shown] = await page.evaluate(() => [...document.querySelectorAll(".opc-note-pad canvas")].slice(0, 1).map((c) => { const d = c.getContext("2d").getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 3; i < d.length; i += 4) n += d[i] > 60; return n; }));
	const kept = await page.evaluate(() => { const f = window.appTest.files.get("Library/Heart.pdf.notes.json"); return f ? JSON.parse(window.appTest.files.read(f)).notes : [window.appTest.files.every().map((x) => x.path), document.querySelectorAll(".opc-book-note").length]; });
	await page.waitForTimeout(200);
	const back = await page.evaluate(() => window.inkSaid.at(-1));
	if (shots) await page.screenshot({ path: `${shots}/book-note.png` });
	if (back.area && Math.abs(back.area[1] / 2 - b.y) < 2) return "the fast ink stays on a closed note";
	return held[0] === 0 && held[1] === 0 && shown > 50 && kept.length === 1 && kept[0].ink.strokes.length === 1 ? "" : JSON.stringify({ held, shown, kept }).slice(0, 400);
});
const both = () => page.evaluate(() => [window.appTest.view, window.appTest.side.leaf.view].map((v) => v.canvas.getData().nodes.flatMap((n) => n["x-opc"]?.strokes ?? []).length));
await step("a study book from the PDF: read, marked in the PDF too, put in order, more added, written out", async () => {
	const side = page.locator(".app-side");
	const data = () => page.evaluate(() => { const f = window.appTest.files.every().find((x) => x.path.endsWith(".study.md")); return f ? window.appTest.files.read(f) : ""; });
	await side.locator(".opc-reader-study-button").click();
	await page.locator(".menu-item", { hasText: "Study book from this PDF" }).click();
	await page.locator(".opc-study-pages").fill("2");
	await page.locator(".modal button", { hasText: "Apply" }).click();
	await side.locator(".opc-study-words").nth(3).waitFor();
	const n = await side.locator(".opc-study-piece").count();
	if (n < 10 || !(await side.locator(".opc-study-piece h1, .opc-study-piece h2").count())) return `pieces: ${n}`;
	// Words of the third paragraph, with the highlighter.
	await side.locator(".opc-study-marker").click();
	const w = await side.locator(".opc-study-piece").nth(2).boundingBox();
	await pen([[w.x + 40, w.y + w.height / 2], [w.x + 90, w.y + w.height / 2], [w.x + 160, w.y + w.height / 2]]);
	await side.locator(".opc-study-piece").nth(2).locator(".opc-study-mark").first().waitFor({ timeout: 4000 });
	const marked = await side.locator(".opc-study-mark").count();
	const words = await side.locator(".opc-study-mark").first().innerText();
	if (marked !== 1 || !/^breathes/.test(words)) return `marks shown: ${marked} ${words}`;
	await side.locator(".opc-study-marker").click();
	// The second one goes, one's own words come, a page is added from the PDF beside it.
	await side.locator(".opc-study-piece").nth(1).click();
	if (shots) await page.screenshot({ path: join(shots, "study-actions.png") });
	await side.locator(".opc-study-actions .is-trash-2").click();
	if ((await side.locator(".opc-study-piece").count()) !== n - 1) return "not deleted";
	await side.locator(".opc-study-own").click();
	await side.locator(".opc-study-area").fill("My **own** words");
	await side.locator(".opc-study-area-tools button").first().click();
	await side.locator(".opc-study-piece.is-own strong").waitFor();
	await side.locator(".opc-study-add").click();
	await page.locator(".suggestion-item", { hasText: "Heart" }).click();
	await side.locator(".opc-study-side-head .opc-study-page").fill("2");
	await side.locator(".opc-study-side-head .opc-study-page").press("Tab");
	await side.locator(".opc-study-choice.is-there").nth(3).waitFor();
	await side.locator(".opc-study-choice").nth(1).click();
	await side.locator(".opc-study-choice").nth(2).click();
	if (shots) await page.screenshot({ path: join(shots, "study.png") });
	await side.locator(".opc-study-take").click();
	await page.waitForTimeout(700);
	const text = await data();
	const many = text.split("%%opc-piece").length - 1;
	if (many !== n + 2 || !text.includes("My **own** words")) return `in the file: ${many} of ${n + 2}`;
	await page.evaluate(() => { window.shared = []; });
	await side.locator(".opc-study-markdown").click();
	await page.waitForTimeout(300);
	// The library has it, and its own list.
	await side.locator('.opc-study-bar [aria-label="Library"]').click();
	await side.locator(".opc-library-study").click();
	const tiles = await side.locator(".opc-library-tile").allInnerTexts();
	if (shots) await page.screenshot({ path: join(shots, "study-list.png") });
	if (tiles.length !== 1 || !/study/i.test(tiles[0])) return JSON.stringify(tiles);
	await side.locator(".opc-library-tile").click();
	await side.locator(".opc-study-words").first().waitFor();
	await side.locator('.opc-study-bar [aria-label="Library"]').click();
	await side.locator(".opc-library-study").waitFor();
	if (await side.locator(".opc-library-study.is-active").count()) await side.locator(".opc-library-study").click();
	await side.locator(".opc-library-name").getByText("Heart", { exact: true }).click();
	await side.locator(".opc-pdf-pages").waitFor();
	return "";
});
await step("the same sheet beside itself: what is written in one is in the other, and nothing is lost", async () => {
	await page.evaluate(() => window.appTest.side.open(window.appTest.view.file));
	await page.waitForTimeout(700);
	const spots = await page.evaluate(() => [window.appTest.view, window.appTest.side.leaf.view].map((v) => { const r = v.contentEl.getBoundingClientRect(); return [r.left + 60, r.top + 150]; }));
	for (const [i, [x, y]] of [...spots, ...spots].entries()) {
		const d = i > 1 ? 40 : 0;
		await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y: y + d, pointerType: "pen" });
		await page.waitForTimeout(200);
		const area = await page.evaluate(() => window.inkSaid.at(-1).area);
		if (!area || Math.abs(area[0] / 2 - (x - 60)) > 2) return `the fast ink is not where the pen is: ${area}`;
		await pen([[x, y + d], [x + 50, y + 20 + d], [x + 90, y + d]]);
	}
	await page.waitForTimeout(1800);
	const n = await both();
	return n[0] === 4 && n[1] === 4 ? "" : `strokes ${n}`;
});
await step("a sheet in a floating panel, kept out of the fast ink below", async () => {
	await page.evaluate(() => (window.appTest.side.close(), window.appTest.keep()));
	await page.locator(".opc-reader-window .opc-paper").waitFor();
	await page.waitForTimeout(500);
	const r = await page.locator(".opc-reader-window").boundingBox();
	const out = await page.evaluate(() => window.inkSaid.at(-1));
	const there = out.out?.some((b) => Math.abs(b[0] / 2 - r.x) < 2 && Math.abs(b[3] / 2 - r.y - r.height) < 2);
	await page.locator(".opc-reader-outside .opc-reader-box button").last().click();
	return there ? "" : JSON.stringify([r, out]).slice(0, 400);
});
await step("a mind map by hand: rectangles become cards, arrows connectors", async () => {
	while (await page.evaluate(() => window.appHost.back())) await page.waitForTimeout(50);
	await page.getByText("Nuovo foglio").click();
	await page.waitForTimeout(500);
	const z = await page.evaluate(() => window.paperOf().camera().z);
	const now = async () => {
		const d = await data();
		const cards = d.nodes.filter((n) => n["x-opc"]?.kind !== "ink");
		return { cards, edges: d.edges, ink: d.nodes.filter((n) => n["x-opc"]?.kind === "ink"), free: strokes({ nodes: d.nodes.filter((n) => !n["x-opc"]?.anchor) }) };
	};
	const word = async (x, y) => {
		await pen([[x, y], [x + 12, y + 30], [x + 24, y], [x + 36, y + 30]]);
		await pen([[x + 50, y + 30], [x + 62, y + 4], [x + 74, y + 30]]);
	};
	const rect = (x, y, w, h) => pen([[x, y], [x + w, y + 3], [x + w - 2, y + h], [x + 2, y + h - 2], [x + 3, y + 4]]);
	// Off: a rectangle stays a drawing.
	await word(150, 200);
	await rect(130, 180, 130, 76);
	const off = await now();
	await page.evaluate(() => window.appTest.view.canvas.undo());
	await page.waitForTimeout(200);
	await press("Mind map by hand");
	await rect(130, 180, 130, 76);
	const one = await now();
	// An arrow to empty paper, then writing in the new card, and a second card connected by a line.
	await pen([[262, 215], [395, 215], [380, 204], [395, 215], [381, 228]]);
	const two = await now();
	await word(430, 200);
	const written = await now();
	await word(170, 420);
	await rect(150, 400, 130, 76);
	await pen([[200, 260], [205, 396]]);
	await page.waitForTimeout(300);
	const all = await now();
	if (shots) await page.screenshot({ path: join(shots, "hand-map.png") });
	// Undone: the line is there again as it was drawn.
	await page.evaluate(() => window.appTest.view.canvas.undo());
	await page.waitForTimeout(200);
	const undone = await now();
	await page.evaluate(() => window.appTest.view.canvas.redo());
	await page.waitForTimeout(200);
	// Very deep in the zoom: the same, and the handwriting goes along with its card.
	await page.evaluate(() => { const p = window.paperOf(); const c = p.camera(); p.setCamera({ ...c, cx: c.cx + 900, z: c.z * 1e5 }); });
	await page.waitForTimeout(600);
	await word(150, 200);
	await rect(130, 180, 130, 76);
	await pen([[262, 215], [395, 215], [380, 204], [395, 215], [381, 228]]);
	await word(430, 200);
	const deep = await now();
	if (shots) await page.screenshot({ path: join(shots, "hand-map-deep.png") });
	await press("Mind map by hand");
	await page.evaluate(() => window.paperOf().toggleInk());
	const at = () => page.evaluate((id) => { const p = window.paperOf(); p.build?.(); p.localize?.(); const c = p.cards.find((v) => v.id === id); const k = p.carriers.find((v) => window.appTest.view.canvas.nodes.get(v.id).getData()["x-opc"].anchor === id); return [c.x, c.y, k.frame.x, k.frame.y].map((v) => v * p.cam.z); }, deep.cards.find((c) => !all.cards.some((a) => a.id === c.id)).id);
	const before = await at();
	await page.mouse.move(250, 250);
	await page.mouse.down();
	await page.mouse.move(300, 330, { steps: 5 });
	await page.mouse.up();
	await page.waitForTimeout(300);
	const moved = (await at()).map((v, i) => Math.round(v - before[i]));
	if (shots) await page.screenshot({ path: join(shots, "hand-map-deep.png") });
	const first = one.cards[0];
	const sum = { off: [off.cards.length, off.free], one: [one.cards.length, one.free, strokes({ nodes: one.ink }), Math.round((first?.width * z) / 2) * 2], two: [two.cards.length, two.edges.length, two.free], written: [written.cards.length, written.free], all: [all.cards.length, all.edges.length, all.free, all.edges.map((e) => `${e.fromSide}-${e.toSide}`)], undone: [undone.edges.length, undone.free], deep: [deep.cards.length, deep.edges.length, deep.free], moved };
	return JSON.stringify(sum) === JSON.stringify({ off: [0, 3], one: [1, 0, 2, 130], two: [2, 1, 0], written: [2, 0], all: [3, 2, 0, ["right-left", "bottom-top"]], undone: [1, 1], deep: [5, 3, 0], moved: [50, 80, 50, 80] }) ? "" : JSON.stringify(sum);
});
await step("a ruler on the paper: the pen draws along its edge, the lasso measures and resizes; a dashed see-through pen", async () => {
	await page.evaluate(() => { const p = window.paperOf(); window.appTest.view.canvas.setReadonly?.(false); p.setCamera({ f: "", cx: 90000, cy: 90000, z: 1 }); if (!document.querySelector(".opc-ink-toolbar")) p.toggleInk(); });
	await page.waitForTimeout(500);
	const ids = () => page.evaluate(() => window.appTest.view.canvas.getData().nodes.flatMap((n) => (n["x-opc"]?.strokes ?? []).map((s) => s.id)));
	const old = new Set(await ids());
	const fresh = () => page.evaluate((old) => window.appTest.view.canvas.getData().nodes.flatMap((n) => (n["x-opc"]?.strokes ?? []).map((s) => ({ ...s, ox: n.x, oy: n.y }))).filter((s) => !old.includes(s.id)), [...old]);
	await page.locator('.opc-ink-toolbar [aria-label="Ruler"]').click();
	const shape = page.locator(".opc-ruler-shape");
	const r = await shape.boundingBox();
	await page.waitForTimeout(300);
	const why = await page.evaluate(() => window.inkSaid.at(-1).why);
	// By the upper edge, the hand unsteady.
	await pen([[r.x + 60, r.y - 8], [r.x + 110, r.y + 4], [r.x + 170, r.y - 14], [r.x + 249, r.y - 5]]);
	const [line] = await fresh();
	const ys = line.pts.filter((_v, i) => i % 3 === 1);
	const xs = line.pts.filter((_v, i) => i % 3 === 0);
	const straight = Math.max(...ys) - Math.min(...ys);
	const said = await page.locator(".opc-ruler-readout").textContent();
	// The finger moves it; its buttons turn and change it.
	await page.locator('.opc-ruler [aria-label="Turn by 15 degrees"]').click();
	const turned = await page.locator(".opc-ruler-readout").textContent();
	if (shots) await page.screenshot({ path: join(shots, "ruler.png") });
	await page.locator('.opc-ruler [aria-label="Ruler, set square or circle"]').click();
	if (shots) await page.screenshot({ path: join(shots, "ruler-square.png") });
	await page.locator('.opc-ruler [aria-label="Ruler, set square or circle"]').click();
	const round = await shape.evaluate((el) => el.tagName);
	if (shots) await page.screenshot({ path: join(shots, "ruler-circle.png") });
	await page.locator('.opc-ruler [aria-label="Put the ruler away"]').click();
	const away = await page.locator(".opc-ruler").count();
	// The lasso round it: its size, and another one.
	await page.locator('.opc-ink-toolbar [aria-label^="Lasso select"]').first().click();
	await pen([[r.x + 30, r.y - 60], [r.x + 290, r.y - 60], [r.x + 290, r.y + 40], [r.x + 30, r.y + 40], [r.x + 30, r.y - 58]]);
	await press("Measure and resize");
	const width = page.locator(".opc-ink-measure input").first();
	const was = Number(await width.inputValue());
	if (shots) await page.screenshot({ path: join(shots, "measure.png") });
	await width.fill("10");
	await width.press("Enter");
	await page.waitForTimeout(300);
	const [big] = await fresh();
	const bx = big.pts.filter((_v, i) => i % 3 === 0);
	const long = Math.max(...bx) - Math.min(...bx);
	await page.evaluate(() => window.appTest.view.canvas.undo());
	await page.waitForTimeout(200);
	const back = (await fresh())[0].pts.length === line.pts.length && Math.abs((await fresh())[0].size - line.size) < 0.01;
	// Another pen: dashes, half see-through.
	await page.evaluate(() => { const p = window.paperOf(); p.toggleInk(); p.toggleInk(); });
	// (The first may be the pencil by now, which has no dashes.)
	await page.locator(".opc-ink-pen").nth(1).click();
	if (!(await page.locator(".opc-ink-pen-panel").count())) await page.locator(".opc-ink-pen.is-active").click();
	await page.getByRole("button", { name: "Dashed" }).click();
	if (!(await page.locator(".opc-ink-pen-panel").count())) await page.locator(".opc-ink-pen.is-active").click();
	await page.locator(".opc-ink-pen-panel input[type=range][min='10']").evaluate((el) => { el.value = "50"; el.dispatchEvent(new Event("input", { bubbles: true })); });
	if (shots) await page.screenshot({ path: join(shots, "pen-panel.png") });
	await page.keyboard.press("Escape").catch(() => {});
	await page.evaluate(() => { const p = window.paperOf(); if (document.querySelector(".opc-ink-pop")) document.body.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true })); if (!document.querySelector(".opc-ink-toolbar")) p.toggleInk(); });
	await pen([[150, 560], [300, 540], [450, 580]]);
	const dashed = (await fresh()).at(-1);
	if (shots) await page.screenshot({ path: join(shots, "dashed.png") });
	const sum = { why, straight: straight < 0.6, length: Math.round(Math.max(...xs) - Math.min(...xs)), said, turned, round, away, was: Math.abs(was - 5) < 0.1, long: Math.round(long / (96 / 2.54)), back, dash: dashed.dash, opacity: dashed.opacity };
	return JSON.stringify(sum) === JSON.stringify({ why: "righello", straight: true, length: 189, said: "0°", turned: "15°", round: "circle", away: 0, was: true, long: 10, back: true, dash: "dash", opacity: 0.5 }) ? "" : JSON.stringify(sum);
});
await step("layers: new ink goes on the active one; hidden it is gone, locked it stays as it is", async () => {
	while (await page.evaluate(() => window.appHost.back())) await page.waitForTimeout(50);
	await page.getByText("Nuovo foglio").click();
	await page.waitForTimeout(500);
	const ink = async () => (await data()).nodes.filter((n) => n["x-opc"]?.kind === "ink");
	const seen = () => page.evaluate(() => { const p = window.paperOf(); p.build(); return p.carriers.length; });
	await pen([[150, 250], [300, 250]]);
	await press("Open layers panel");
	await page.waitForTimeout(300);
	await press("New layer");
	await page.waitForTimeout(300);
	if (shots) await page.screenshot({ path: join(shots, "layers.png") });
	const rows = await page.locator(".opc-layers-item").count();
	const away = () => page.evaluate(() => window.appTest.app.workspace.closeDrawer());
	await away();
	await pen([[150, 400], [300, 400]]);
	await page.waitForTimeout(200);
	const layers = (await ink()).map((n) => !!n["x-opc"].layer);
	const toggle = async (label) => {
		await press("Open layers panel");
		await page.waitForTimeout(200);
		await page.locator(".opc-layers-item").first().locator(`[aria-label="${label}"]`).click();
		await page.waitForTimeout(300);
		await away();
	};
	await toggle("Hide layer");
	const hidden = await seen();
	await toggle("Show layer");
	const shown = await seen();
	await toggle("Lock layer");
	await page.locator('.opc-ink-toolbar [aria-label^="Eraser"]').first().click();
	await pen([[200, 380], [205, 420]]);
	await pen([[200, 230], [205, 270]]);
	const left = (await ink()).map((n) => !!n["x-opc"].layer);
	const sum = { rows, layers, hidden, shown, left };
	return JSON.stringify(sum) === JSON.stringify({ rows: 2, layers: [false, true], hidden: 1, shown: 2, left: [true] }) ? "" : JSON.stringify(sum);
});
await step("open sheets are tabs: changed with a tap, each where it was left, closed one by one", async () => {
	const names = () => page.locator(".app-tab").count();
	await press("Apri un altro foglio in una scheda");
	if ((await page.locator(".menu").getByText("Chiudi le altre schede").count())) await page.getByText("Chiudi le altre schede").click();
	else await page.keyboard.press("Escape");
	const one = await names();
	const first = await page.evaluate(() => window.appTest.view.file.path);
	await page.evaluate(() => { const p = window.paperOf(); p.setCamera({ ...p.camera(), cx: 4321, z: 2.5 }); });
	await page.waitForTimeout(900);
	await press("Apri un altro foglio in una scheda");
	await page.locator(".menu").getByText("Nuovo foglio").click();
	await page.waitForTimeout(600);
	const two = await names();
	const other = await page.evaluate(() => window.appTest.view.file.path);
	if (shots) await page.screenshot({ path: join(shots, "tabs.png") });
	await page.locator(".app-tab-name").first().click();
	await page.waitForTimeout(700);
	const back = await page.evaluate(() => [window.appTest.view.file.path, Math.round(window.paperOf().camera().cx), window.paperOf().camera().z]);
	await page.locator('.app-tab [aria-label="Chiudi la scheda di questo foglio"]').click();
	await page.waitForTimeout(500);
	const left = [await names(), await page.evaluate(() => window.appTest.view.file.path)];
	const sum = { one, two, back: back[0] === first && back[1] === 4321 && Math.abs(back[2] - 2.5) < 0.01, left: left[0] === 1 && left[1] === other };
	return JSON.stringify(sum) === JSON.stringify({ one: 1, two: 2, back: true, left: true }) ? "" : JSON.stringify({ ...sum, at: back });
});
await step("a recording: its sign on the paper, heard from when a stroke was written, deleted with its sound", async () => {
	const signs = async () => (await noteData()).filter((n) => n["x-opc"].inkNote.sound);
	const sounds = () => page.evaluate(() => JSON.parse(window.Native.list()).filter((f) => /\.(m4a|webm|ogg)$|\.bin$/.test(f)).length);
	const had = await sounds();
	await page.locator(".opc-ink-pen").nth(1).click();
	await pen([[150, 300], [300, 300]]);
	await press("Record sound");
	await page.locator(".opc-sound").waitFor();
	await page.waitForTimeout(1500);
	await pen([[150, 450], [300, 450]]);
	await page.waitForTimeout(500);
	if (shots) await page.screenshot({ path: join(shots, "recording.png") });
	await page.locator('.opc-sound [aria-label="Stop recording"]').click();
	await page.waitForTimeout(700);
	const [made] = await signs();
	const sound = made?.["x-opc"].inkNote.sound;
	const marks = Object.values(sound?.said ?? {});
	const kept = (await sounds()) - had;
	await page.locator('.opc-note-cloud[aria-label="Listen"]').click();
	await page.waitForTimeout(900);
	const heard = await page.evaluate(() => { const a = document.querySelector(".opc-sound audio"); return a ? [a.currentTime > 0.2, a.error?.message ?? ""] : null; });
	if (shots) await page.screenshot({ path: join(shots, "listening.png") });
	await page.locator('.opc-sound [aria-label="Close the player"]').click();
	// The message that it was kept lies over the pens for a moment.
	await page.evaluate(() => document.querySelectorAll(".notice").forEach((n) => n.remove()));
	await page.locator('.opc-ink-toolbar [aria-label^="Lasso select"]').first().click();
	await pen([[120, 420], [330, 420], [330, 480], [120, 480], [120, 420]]);
	await page.waitForTimeout(400);
	const ask = page.locator('[aria-label="Hear what was said while writing this"]:visible');
	if (shots) await page.screenshot({ path: join(shots, "hear.png") });
	const offered = await ask.count();
	if (offered) await ask.first().click();
	await page.waitForTimeout(400);
	const plays = await page.locator(".opc-sound audio").count();
	if (plays) await page.locator('.opc-sound [aria-label="Close the player"]').click();
	await page.locator(".opc-note-cloud").last().click({ button: "right" });
	await page.locator(".menu-item", { hasText: "Delete the recording" }).click();
	await page.waitForTimeout(400);
	const sum = { kept, text: /\[\[Recordings\/Recording .*\]\]/.test(made?.text ?? ""), len: sound?.len > 1.5 && sound.len < 6, marks: marks.length === 1 && marks[0] >= 1, heard, offered, plays, left: [(await signs()).length, (await sounds()) - had], awake: await page.evaluate(() => window.awakes) };
	return JSON.stringify(sum) === JSON.stringify({ kept: 1, text: true, len: true, marks: true, heard: [true, ""], offered: 1, plays: 1, left: [0, 0], awake: [true, false] }) ? "" : JSON.stringify({ ...sum, made });
});
await step("a recording goes on over another sheet, and ends up in its own", async () => {
	const path = () => page.evaluate(() => window.appTest.view.file.path);
	const own = await path();
	await press("Record sound");
	await page.locator(".opc-sound").waitFor();
	await press("Apri un altro foglio in una scheda");
	await page.locator(".menu").getByText("Nuovo foglio").click();
	await page.waitForTimeout(900);
	const other = await path();
	await page.locator('.opc-sound [aria-label="Stop recording"]').click();
	await page.waitForTimeout(700);
	const here = (await noteData()).filter((n) => n["x-opc"].inkNote.sound).length;
	await page.locator(".app-tab-name").first().click();
	await page.waitForTimeout(800);
	const there = (await noteData()).filter((n) => n["x-opc"].inkNote.sound).length;
	const sum = { moved: own !== other, back: (await path()) === own, here, there, strips: await page.locator(".opc-sound").count() };
	return JSON.stringify(sum) === JSON.stringify({ moved: true, back: true, here: 0, there: 1, strips: 0 }) ? "" : JSON.stringify(sum);
});
await browser.close();
console.log(failed ? `\n${failed} failed` : "\nall passed");
process.exit(failed ? 1 : 0);
