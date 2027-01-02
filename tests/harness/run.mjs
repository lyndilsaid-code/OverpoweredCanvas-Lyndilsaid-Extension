/**
 * Regression run in a real browser (Chromium + Playwright): builds the Infinite paper test page from
 * src/, serves it, runs every check in checks/ and says PASS or FAIL for each. `npm run regress`.
 * A check is a module exporting { id, bug, run(page, h) } where run throws (or returns a message) on failure.
 * See docs/REGRESSIONS.md: every bug that came back gets a check here or in src/regressions.
 */
import * as esbuild from "esbuild";
import { createServer } from "node:http";
import { readFile, readdir, mkdtemp, copyFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, dirname, extname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "../..");
const paper = join(here, "paper");
// A folder of its own for each run: runs side by side wrote over each other's page (one loaded without
// styles while another was copying them, and its check failed for nothing).
const out = await mkdtemp(join(tmpdir(), "opc-harness-"));

const stub = {
	name: "stub",
	setup(b) {
		b.onResolve({ filter: /^(elk-worker-source|ocr-worker-source|emoji-data.*|@codemirror\/.*|@lezer\/.*|electron)$/ }, (a) => ({ path: a.path, namespace: "stub" }));
		b.onLoad({ filter: /.*/, namespace: "stub" }, () => ({ contents: "export default ''; export const EditorView={}; export const StateField={define(){return {}}}; export const StateEffect={define(){return {}}}; export const Decoration={mark(){return{}},widget(){return{}},replace(){return{}},none:{}}; export class WidgetType{}; export const ViewPlugin={fromClass(){return{}}}; export const RangeSetBuilder=class{}; export const Prec={}; export const keymap={of(){return{}}}; export const EditorState={}; export const Facet={define(){return{}}}; export const Annotation={define(){return{}}}; export const Transaction={};", loader: "js" }));
	},
};
await esbuild.build({ entryPoints: [join(paper, "entry.ts")], bundle: true, format: "esm", splitting: true, outdir: out, entryNames: "bundle", alias: { obsidian: join(paper, "obsidian.ts") }, plugins: [stub], loader: { ".woff2": "base64" }, logLevel: "error", target: "es2022" });
// The plugin's own styles (built by `npm run build`).
await copyFile(join(root, "styles.css"), join(out, "plugin.css")).catch(() => console.warn("styles.css missing: run npm run build first"));
// The PDF.js worker for the reader's checks.
await copyFile(join(root, "node_modules/pdfjs-dist/build/pdf.worker.min.mjs"), join(out, "pdf.worker.min.mjs")).catch(() => console.warn("pdfjs-dist missing: run npm install"));

const types = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css" };
const server = createServer(async (req, res) => {
	try {
		const asked = decodeURIComponent((req.url ?? "/").split("?")[0]);
		const path = asked.startsWith("/out/") ? join(out, asked.slice(5)) : join(paper, asked);
		res.writeHead(200, { "content-type": types[extname(path)] ?? "application/octet-stream" });
		res.end(await readFile(path));
	} catch {
		res.writeHead(404).end();
	}
});
await new Promise((r) => server.listen(0, r));
const url = `http://localhost:${server.address().port}/index.html`;

// Playwright from the project, or the copy installed for the whole machine (the cloud test machine has one).
const { createRequire } = await import("node:module");
const require = createRequire(import.meta.url);
const pwPath = (() => {
	for (const from of [root, ...(process.env.NODE_PATH ?? "").split(":"), "/opt/node-tools"]) {
		try {
			return createRequire(join(from || root, "x.js")).resolve("playwright");
		} catch {
			/* next */
		}
	}
	return "playwright";
})();
const { chromium } = require(pwPath);
const browser = await chromium.launch();
const only = process.argv[2];
// SHARD=2/3: the second third of the checks, for runs side by side.
const [part, parts] = (process.env.SHARD ?? "1/1").split("/").map(Number);
const files = (await readdir(join(here, "checks"))).filter((f) => f.endsWith(".mjs") && (!only || f.includes(only))).sort().filter((_, i) => i % parts === part - 1);
let failed = 0;
for (const f of files) {
	const check = await import(pathToFileURL(join(here, "checks", f)).href);
	const page = await browser.newPage({ viewport: { width: 1200, height: 800 } });
	const errors = [];
	page.on("pageerror", (e) => errors.push(e.message));
	let result;
	try {
		await page.goto(url);
		await page.waitForFunction(() => window.ready);
		result = (await check.run(page, helpers(page))) || (errors.length ? `page errors: ${errors.join(" | ")}` : null);
	} catch (e) {
		result = String(e?.message ?? e);
	}
	await page.close();
	if (result) failed++;
	console.log(`${result ? "FAIL" : "PASS"}  ${check.id}  ${check.bug}${result ? `\n      ${result}` : ""}`);
}
await browser.close();
server.close();
await rm(out, { recursive: true, force: true });
console.log(failed ? `\n${failed} of ${files.length} checks failed` : `\nall ${files.length} checks passed`);
process.exit(failed ? 1 : 0);

/** Shared steps: open a board, press paper buttons, draw a stroke, read the schema outline. */
function helpers(page) {
	return {
		async board(cards, cam = { cx: 0, cy: 0, z: 1 }) {
			await page.evaluate(
				async ({ cards, cam }) => {
					const cv = window.setup(cards);
					window.rootData = {};
					Object.assign(cv, { selectOnly() {}, zoomToBbox() {}, updateSelection(f) { f(); } });
					window.open({ cam });
					await new Promise((r) => setTimeout(r, 150));
				},
				{ cards, cam },
			);
		},
		async button(label) {
			const el = await page.$(`.opc-paper-bar button[aria-label^="${label}"], .opc-paper-side button[aria-label^="${label}"], .opc-schema-bar button[aria-label^="${label}"]`);
			if (!el) throw new Error(`no button "${label}"`);
			await el.click();
		},
		/** A stroke in screen pixels (board point + 600,400 at zoom 1). */
		async stroke(pts) {
			await page.mouse.move(pts[0][0], pts[0][1]);
			await page.mouse.down();
			for (const q of pts.slice(1)) await page.mouse.move(q[0], q[1], { steps: 10 });
			await page.mouse.up();
			await page.waitForTimeout(40);
		},
		wait: (ms) => page.waitForTimeout(ms),
		shapes: () => page.evaluate(() => (window.rootData.schema ?? []).map((s) => ({ ...s }))),
		/** The outline as indented lines ("#1 " marks a heading). */
		async outline() {
			const items = await page.evaluate(() => window.paper.schema.outline());
			const pr = (list, d = 0) => list.flatMap((i) => [`${"  ".repeat(d)}${i.heading ? `#${i.heading} ` : ""}${i.text}`, ...pr(i.children, d + 1)]);
			return pr(items).join("\n");
		},
		expect(actual, expected, what) {
			if (actual !== expected) throw new Error(`${what}:\n--- expected\n${expected}\n--- got\n${actual}`);
		},
	};
}
