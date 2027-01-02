/**
 * Builds the page of the app into the Android assets: the plugin's own modules from ../../src on the
 * stand-in for Obsidian in src/. One plain script: Android opens it from a file, where modules do
 * not load. `node build.mjs [folder]`
 */
import { copyFile, mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const esbuild = createRequire(join(here, "../../package.json"))("esbuild");
const out = process.argv[2] ?? join(here, "../app/src/main/assets/web");
await mkdir(out, { recursive: true });

/** Parts of Obsidian that only modules outside the app use. */
const nothing = {
	name: "nothing",
	setup(b) {
		b.onResolve({ filter: /^(elk-worker-source|ocr-worker-source|emoji-data.*|@codemirror\/.*|@lezer\/.*|electron)$/ }, (a) => ({ path: a.path, namespace: "nothing" }));
		b.onLoad({ filter: /.*/, namespace: "nothing" }, () => ({
			contents:
				"export default ''; const f=()=>({}); export const EditorView={theme:f,updateListener:{of:f}},StateField={define:f},StateEffect={define:f},Decoration={mark:f,widget:f,replace:f,line:f,none:{}},ViewPlugin={fromClass:f},Prec={highest:f,high:f},keymap={of:f},EditorState={},Facet={define:f},Annotation={define:f},Transaction={}; export class WidgetType{}; export class RangeSetBuilder{}; export const syntaxTree=f, EditorSelection={};",
			loader: "js",
		}));
	},
};
/** The icons the sources name, from the set Obsidian has. */
const icons = {
	name: "app-icons",
	setup(b) {
		b.onResolve({ filter: /^app-icons$/ }, () => ({ path: "app-icons", namespace: "icons" }));
		b.onLoad({ filter: /.*/, namespace: "icons" }, async () => {
			const dir = join(here, "node_modules/lucide-static/icons");
			const words = new Set();
			const walk = async (d) => {
				for (const e of await readdir(d, { withFileTypes: true })) {
					if (e.isDirectory()) e.name !== "locales" && (await walk(join(d, e.name)));
					else if (e.name.endsWith(".ts")) for (const m of (await readFile(join(d, e.name), "utf8")).matchAll(/["'`]([a-z][a-z0-9]*(?:-[a-z0-9]+)*)["'`]/g)) words.add(m[1]);
				}
			};
			await walk(join(here, "../../src"));
			await walk(join(here, "src"));
			const set = {};
			for (const f of await readdir(dir)) {
				const name = f.replace(/\.svg$/, "");
				if (words.has(name)) set[name] = (await readFile(join(dir, f), "utf8")).replace(/^[\s\S]*?<svg[^>]*>/, "").replace(/<\/svg>\s*$/, "").replace(/\s+/g, " ").trim();
			}
			// Names Obsidian still knows, from before the set renamed them.
			for (const [old, now] of [["more-vertical", "ellipsis-vertical"], ["more-horizontal", "ellipsis"], ["alert-circle", "circle-alert"], ["check-circle", "circle-check"], ["file-edit", "file-pen"]])
				if (words.has(old) && !set[old]) set[old] = (await readFile(join(dir, `${now}.svg`), "utf8")).replace(/^[\s\S]*?<svg[^>]*>/, "").replace(/<\/svg>\s*$/, "").replace(/\s+/g, " ").trim();
			return { contents: `export default ${JSON.stringify(set)}`, loader: "js" };
		});
	},
};
/** The plugin's words in English only: the other languages and the tutorials are most of its size, and an old tablet reads them all at every start. */
const words = {
	name: "words",
	setup(b) {
		b.onLoad({ filter: /i18n[\\/]locales[\\/](hi|ja|ru|zh)\.ts$/ }, (a) => ({ contents: `export const ${a.path.slice(-5, -3)} = {};`, loader: "js" }));
		b.onLoad({ filter: /i18n[\\/]locales[\\/]tutorials[\\/]en\.ts$/ }, () => ({ contents: "export const tutorialsEn = {};", loader: "js" }));
	},
};
const common = { bundle: true, minify: true, charset: "utf8", logLevel: "warning", target: "chrome80", loader: { ".woff2": "base64", ".bin": "base64" } };
await esbuild.build({ ...common, entryPoints: [join(here, "src/app.ts")], outfile: join(out, "app.js"), format: "iife", alias: { obsidian: join(here, "src/obsidian.ts") }, plugins: [nothing, icons, words], nodePaths: [join(here, "node_modules"), join(here, "../../node_modules")] });
await esbuild.build({ ...common, entryPoints: [join(here, "src/app.css")], outfile: join(out, "app.css") });
const pdf = join(here, "node_modules/pdfjs-dist/legacy/build");
// Its "legacy" files still hold syntax an old WebView (83, Android 11 as sold) cannot read.
const older = async (file) => (await esbuild.transform(await readFile(join(pdf, file), "utf8"), { minify: true, charset: "utf8", target: "chrome80", legalComments: "inline" })).code;
const [lib, worker] = await Promise.all(["pdf.min.js", "pdf.worker.min.js"].map(older));
await writeFile(join(out, "pdf.js"), lib);
// A page opened from a file starts a worker only from its text.
await writeFile(join(out, "pdf-worker.js"), `window.pdfWorkerText = ${JSON.stringify(worker)};`);
await copyFile(join(here, "src/index.html"), join(out, "index.html"));
