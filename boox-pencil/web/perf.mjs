/**
 * How much work the page does while the pen writes and while a finger moves the sheet, on a tablet's
 * screen and a processor slowed down: `NOTE=<a .canvas> APP_DIR=<built page> node perf.mjs`.
 */
import { createRequire } from "node:module";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
const { chromium } = createRequire(import.meta.url)("playwright");
const dir = process.env.APP_DIR ?? join(import.meta.dirname, "../app/src/main/assets/web");
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 936, height: 1248 }, deviceScaleFactor: 1.5, hasTouch: true });
page.on("pageerror", (e) => console.log("ERROR", e.message));
await page.addInitScript(`window.FAST = ${!!process.env.FAST}`);
await page.addInitScript(() => (window.fast = FAST, window.Native = { list: () => "[]", read: () => "", write: () => true, remove: () => {}, version: () => "", fastInk: () => !!window.fast, ink: () => {}, refresh: () => {}, drawing: () => !!window.fast, report: () => "", method: () => 1, setMethod: () => {}, ready: () => {} }));
await page.goto(`file://${dir}/index.html`);
await page.waitForFunction(() => window.appReady);
const note = process.env.NOTE ? await readFile(process.env.NOTE, "utf8") : "";
await page.evaluate((text) => text ? window.appHost.picked("", "real.canvas", text) : document.querySelector(".app-home button").click(), note);
await page.waitForTimeout(2500);
const cdp = await page.context().newCDPSession(page);
await cdp.send("Emulation.setCPUThrottlingRate", { rate: Number(process.env.SLOW ?? 5) });
await page.evaluate(() => {
	window.long = [];
	new PerformanceObserver((l) => l.getEntries().forEach((e) => window.long.push(e.duration))).observe({ entryTypes: ["longtask"] });
});
const busy = async (name, act) => {
	const get = async () => Object.fromEntries((await cdp.send("Performance.getMetrics")).metrics.map((m) => [m.name, m.value]));
	await page.evaluate(() => (window.long = []));
	const [a, t] = [await get(), Date.now()];
	const n = await act();
	await page.waitForTimeout(600);
	const b = await get();
	const ms = (k) => Math.round((b[k] - a[k]) * 1000);
	const long = await page.evaluate(() => window.long);
	console.log(`${name}: ${Date.now() - t} ms in all, ${n} events; page busy ${ms("TaskDuration")} ms (script ${ms("ScriptDuration")}, layout ${ms("LayoutDuration")}, style ${ms("RecalcStyleDuration")}); longest ${Math.round(Math.max(0, ...long))} ms, ${long.length} over 50 ms`);
};
await cdp.send("Performance.enable");
const pen = async (x, y) => {
	const at = (type, x, y, buttons) => cdp.send("Input.dispatchMouseEvent", { type, x, y, button: "left", buttons, clickCount: 1, pointerType: "pen", force: 0.5 });
	await at("mousePressed", x, y, 1);
	for (let i = 1; i <= 40; i++) await at("mouseMoved", x + i * 3, y + Math.sin(i / 3) * 20, 1);
	await at("mouseReleased", x + 120, y, 0);
	return 42;
};
await busy("rest", async () => 0);
await busy("one stroke", () => pen(200, 500));
await busy("ten strokes", async () => { for (let i = 0; i < 10; i++) await pen(200 + (i % 3) * 180, 560 + i * 40); return 420; });
await busy("finger moves the sheet", async () => {
	const at = (type, y) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x: 450, y }] });
	await at("touchStart", 900);
	for (let i = 1; i <= 40; i++) await at("touchMove", 900 - i * 10);
	await at("touchEnd");
	return 42;
});
await busy("two fingers zoom", async () => {
	const at = (type, d) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x: 450 - d, y: 600, id: 1 }, { x: 450 + d, y: 600, id: 2 }] });
	await at("touchStart", 60);
	for (let i = 1; i <= 40; i++) await at("touchMove", 60 + i * 4);
	await at("touchEnd");
	return 42;
});
await browser.close();
