import { Notice, TFile } from "obsidian";
import { defineModule } from "../../core/module";
import { logError } from "../../core/log";
import type { InkWords } from "../../data/schema";
import type { CanvasLike } from "../../internals/types";
import { infinitePaperHost } from "../infinite-paper/api";
import { mutate } from "../shared";
import { inkWordsHost, type InkWordsApi } from "./api";
import { saidBy, type Found, type Searched } from "./find";
import { keptWords, keyOf, toRead, unread, withOwn, wordsFor, type InkFile } from "./lines";
import { makeNeat, type NeatSettings } from "./neat-tool";
import { inkLines } from "./lines";
import { countTags, hashtags, keptTagged, tagStrokes, taggedWith, tagsIn, type TagAt } from "./tags";
import { DataModal, ReadModal, SearchModal, TagModal, WriteModal, type ReadSettings } from "./windows";

interface Settings extends ReadSettings {
	neat: NeatSettings;
}

const DEFAULTS: Settings = { langs: ["it", "en"], onClose: true, idle: false, hour: "", neat: { auto: "off", font: "hand", bold: false, tap: true } };
/** Left alone this long (ms), the notes still to read are read. */
const IDLE = 120000;
const LAST = "opc-ink-words-last";

type Read = Map<string, { text: string; alt?: string }>;

/** What handwriting says: read where a reader is there (the Boox app), written by hand anywhere, and searched with everything else. */
export const inkWordsModule = defineModule<Settings>({
	id: "ink-words",
	name: "inkWords.name",
	description: "inkWords.desc",
	group: "vault",
	defaultEnabled: true,
	defaultSettings: DEFAULTS,
	sanitizeSettings(raw) {
		const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
		const langs = Array.isArray(r.langs) ? [...new Set(r.langs.filter((l): l is string => typeof l === "string" && /^[a-z]{2,3}(-[A-Z]{2})?$/.test(l)))].slice(0, 2) : [];
		return {
			langs: langs.length ? langs : DEFAULTS.langs,
			onClose: typeof r.onClose === "boolean" ? r.onClose : DEFAULTS.onClose,
			idle: r.idle === true,
			neat: (() => {
				const n = (r.neat && typeof r.neat === "object" ? r.neat : {}) as Record<string, unknown>;
				return { auto: n.auto === "neat" || n.auto === "text" ? n.auto : "off", font: typeof n.font === "string" && n.font.trim() ? n.font.slice(0, 80) : DEFAULTS.neat.font, bold: n.bold === true, tap: n.tap !== false };
			})(),
			hour: typeof r.hour === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(r.hour) ? r.hour : "",
		};
	},

	enable(ctx) {
		const { app, t } = ctx;
		const openCanvases = new Set<CanvasLike>();
		const dataOf = (canvas: CanvasLike): InkFile => canvas.getData() as unknown as InkFile;
		const shown = (path: string) => [...openCanvases].find((c) => c.view.file?.path === path);

		// ---- reading

		/** What each line of `file` still to read says. Null: no language is ready, or it was stopped. */
		const readLines = async (file: InkFile, again: boolean, stop: () => boolean = () => false): Promise<Read | null> => {
			const reader = inkWordsHost.reader;
			if (!reader) return null;
			const langs: string[] = [];
			for (const l of ctx.settings.langs) if (await reader.ready(l).catch(() => false)) langs.push(l);
			if (!langs.length) return null;
			const out: Read = new Map();
			let before = "";
			for (const line of unread(file, again)) {
				if (stop()) return out.size ? out : null;
				const ink = toRead(line);
				const said: string[] = [];
				if (ink) for (const l of langs) said.push((await reader.read(ink, l, said.length ? "" : before.slice(-20))).trim());
				before = said[0] ?? "";
				out.set(keyOf(line.ids), { text: said[0] ?? "", ...(said[1] ? { alt: said[1] } : {}) });
			}
			return out;
		};
		const keep = (canvas: CanvasLike, words: InkWords[]) => mutate(ctx, canvas, () => ctx.data.root(canvas).set({ inkWords: words.length ? words : undefined }));

		/** Reads the new handwriting of an open canvas. */
		const readOpen = async (canvas: CanvasLike, again: boolean): Promise<boolean> => {
			const read = await readLines(dataOf(canvas), again);
			if (!read || !openCanvases.has(canvas)) return false;
			if (read.size) keep(canvas, wordsFor(dataOf(canvas), read));
			return true;
		};
		/** Reads the new handwriting of a note: how many lines (-1: it could not). */
		const readFile = async (file: TFile, again: boolean, stop?: () => boolean): Promise<number> => {
			const open = shown(file.path);
			if (open) return (await readOpen(open, again)) ? 1 : -1;
			const text = await app.vault.read(file);
			// Cheap first: most notes have no handwriting at all.
			if (!text.includes('"strokes"')) return 0;
			let data: InkFile;
			try {
				data = JSON.parse(text) as InkFile;
			} catch {
				return 0;
			}
			if (!unread(data, again).length) return 0;
			const read = await readLines(data, again, stop);
			if (!read) return -1;
			// Opened meanwhile: its own canvas takes the words.
			const now = shown(file.path);
			if (now) {
				keep(now, wordsFor(dataOf(now), read));
				return read.size;
			}
			let was = "";
			const next = await app.vault.process(file, (fresh) => {
				was = fresh;
				const d = JSON.parse(fresh || "{}") as InkFile & { "x-opc"?: Record<string, unknown> };
				d["x-opc"] = { v: 1, ...(d["x-opc"] ?? {}), inkWords: wordsFor(d, read) };
				return JSON.stringify(d, null, "\t");
			});
			inkWordsHost.reader?.wrote?.(file.path, was, next);
			return read.size;
		};

		// One note at a time, in the order asked.
		let line: Promise<unknown> = Promise.resolve();
		const queued = <T>(job: () => Promise<T>): Promise<T> => {
			const next = line.then(job);
			line = next.catch((e) => logError("[overpowered-canvas] ink-words: reading failed", e));
			return next;
		};
		const readAll = async (tell: (text: string) => void, again: boolean, stop: () => boolean): Promise<void> => {
			const files = app.vault.getFiles().filter((f) => f.extension === "canvas");
			let lines = 0;
			for (let i = 0; i < files.length; i++) {
				if (stop()) return tell(t("inkWords.all.stopped", { lines }));
				tell(t("inkWords.all.at", { at: i + 1, of: files.length, name: files[i]!.basename }));
				const n = await queued(() => readFile(files[i]!, again, stop)).catch(() => 0);
				if (n < 0 && !stop()) return tell(t("inkWords.noLanguage"));
				lines += Math.max(0, n);
			}
			tell(t("inkWords.all.done", { lines }));
		};

		// ---- neat handwriting

		/** The file with only these strokes of handwriting in it. */
		const onlyInk = (canvas: CanvasLike, strokes: ReadonlySet<string>): InkFile => {
			const data = dataOf(canvas);
			return { ...data, "x-opc": undefined, nodes: (data.nodes ?? []).map((n) => {
				const x = n["x-opc"] as { strokes?: { id: string }[] } | undefined;
				return x?.strokes ? { ...n, "x-opc": { ...x, strokes: x.strokes.filter((s) => strokes.has(s.id)) } } : n;
			}) };
		};
		const neat = makeNeat({
			ctx,
			settings: () => ctx.settings.neat,
			update: (patch) => void ctx.updateSettings({ neat: { ...ctx.settings.neat, ...patch } }),
			reads: () => !!inkWordsHost.reader,
			async read(canvas, ids) {
				const out = new Map<string, string>();
				const kept = keptWords(dataOf(canvas));
				const only = onlyInk(canvas, ids);
				const left = new Set(ids);
				for (const line of inkLines(only)) {
					const key = keyOf(line.ids);
					// Written down by hand first, then what was read before.
					const was = kept.find((w) => w.own && keyOf(w.ids) === key) ?? kept.find((w) => keyOf(w.ids) === key && w.text);
					if (!was) continue;
					out.set(key, was.text);
					line.ids.forEach((id) => left.delete(id));
				}
				if (!left.size || !inkWordsHost.reader) return out;
				const read = await queued(() => readLines(onlyInk(canvas, left), true));
				for (const [key, v] of read ?? []) if (v.text) out.set(key, v.text);
				return out;
			},
		});

		// ---- searching

		const known = new Map<string, { stamp: string; said: Searched["said"]; tags: TagAt[] }>();
		const load = async (): Promise<Searched[]> => {
			const files = app.vault.getFiles().filter((f) => f.extension === "canvas" || f.extension === "md");
			const out: Searched[] = [];
			for (let i = 0; i < files.length; i += 40)
				out.push(
					...(await Promise.all(
						files.slice(i, i + 40).map(async (f) => {
							const open = shown(f.path);
							const stamp = f.stat.mtime && !open ? `${f.stat.mtime} ${f.stat.size}` : "";
							const was = known.get(f.path);
							if (stamp && was?.stamp === stamp) return { path: f.path, title: f.basename, said: was.said, tags: was.tags };
							let said: Searched["said"] = [];
							let tags: TagAt[] = [];
							try {
								if (open) {
									const data = dataOf(open);
									said = saidBy(data);
									tags = tagsIn(data);
								} else if (f.extension === "canvas") {
									const data = JSON.parse((await app.vault.cachedRead(f)) || "{}") as InkFile;
									said = saidBy(data);
									tags = tagsIn(data);
								} else {
									const text = await app.vault.cachedRead(f);
									said = text.split(/\n{2,}/).filter((p) => p.trim()).map((p) => ({ text: p }));
									const own = hashtags(text);
									if (own.length) tags = [{ tags: own }];
								}
								known.set(f.path, { stamp, said, tags });
							} catch {
								// A broken file is found by its title only.
							}
							return { path: f.path, title: f.basename, said, tags };
						}),
					)),
				);
			return out;
		};
		/** Shows what was found, once its note is open. */
		const showIn = (canvas: CanvasLike, said: Found["said"]) => {
			if (!said?.ids && !said?.card) return;
			const paper = infinitePaperHost.paper?.(canvas);
			if (paper) return void paper.showWords(said);
			const id = said.card ?? [...canvas.nodes.values()].find((n) => ctx.data.node(n).get().strokes?.some((s) => said.ids!.includes(s.id)))?.id;
			const node = id ? canvas.nodes.get(id) : undefined;
			if (node) canvas.zoomToBbox(node.getBBox());
		};
		const go = async (f: Found) => {
			const open = shown(f.path);
			if (open && open === ctx.activeCanvas()) return showIn(open, f.said);
			const file = app.vault.getAbstractFileByPath(f.path);
			if (!(file instanceof TFile)) return void new Notice(t("noteGraph.gone"));
			await app.workspace.getLeaf(false).openFile(file);
			// The canvas and its paper come up a moment later.
			for (let i = 0; i < 20; i++) {
				await new Promise((r) => window.setTimeout(r, 100));
				const canvas = shown(f.path);
				if (canvas && i > 3) return showIn(canvas, f.said);
			}
		};

		const api: InkWordsApi = {
			search(query = "") {
				const canvas = ctx.activeCanvas();
				new SearchModal(app, t, load, query, (f) => void go(f), [
					...(canvas ? [{ icon: "captions", label: t("inkWords.data"), act: () => api.openData(canvas) }, ...(canvas.readonly ? [] : [{ icon: "tags", label: t("inkWords.tags.note"), act: () => api.tag(canvas) }])] : []),
					...(inkWordsHost.reader ? [{ icon: "scan-text", label: t("inkWords.settings"), act: () => api.openSettings() }] : []),
				]).open();
			},
			openData(canvas) {
				const words = () => keptWords(dataOf(canvas));
				new DataModal(
					app,
					t,
					() => ({ free: ctx.data.root(canvas).get().inkData ?? "", words: words(), waiting: unread(dataOf(canvas)).length }),
					(text) => void mutate(ctx, canvas, () => ctx.data.root(canvas).set({ inkData: text.trim() ? text.trim() : undefined })),
					(w, text) => void keep(canvas, withOwn(words().filter((o) => keyOf(o.ids) !== keyOf(w.ids)), w.ids, text)),
					(w) => showIn(canvas, { text: w.text, ids: w.ids }),
					inkWordsHost.reader
						? async (again) => {
								if (!(await queued(() => readOpen(canvas, again)).catch(() => false))) {
									new Notice(t("inkWords.noLanguage"), 8000);
									api.openSettings();
								}
							}
						: null,
				).open();
			},
			writeDown(canvas, strokes) {
				if (canvas.readonly || !strokes.size) return;
				const ids = [...strokes];
				void api.guess(canvas, strokes).then((start) => new WriteModal(app, t, start, (text) => void keep(canvas, withOwn(keptWords(dataOf(canvas)), ids, text))).open());
			},
			async guess(canvas, strokes) {
				const words = keptWords(dataOf(canvas));
				const own = words.find((w) => w.own && w.ids.every((id) => strokes.has(id)));
				if (own) return own.text;
				const typed = [...canvas.nodes.values()].flatMap((n) => (ctx.data.node(n).get().strokes ?? []).filter((s) => strokes.has(s.id) && s.typed && !s.typed.math).map((s) => s.typed!.text));
				if (typed.length) return typed.join(" ");
				if (!inkWordsHost.reader) return words.filter((w) => !w.own && w.ids.some((id) => strokes.has(id))).map((w) => w.text).join(" ");
				// Only these strokes, read now.
				const r = await queued(() => readLines(onlyInk(canvas, strokes), true)).catch(() => null);
				return r ? [...r.values()].map((v) => v.text).join(" ") : "";
			},
			tag(canvas, strokes) {
				if (canvas.readonly || strokes?.size === 0) return;
				const root = ctx.data.root(canvas);
				// Typed words keep their handwriting, which may be what was tagged.
				const ids = new Set(strokes);
				if (strokes) for (const n of canvas.nodes.values()) for (const s of ctx.data.node(n).get().strokes ?? []) if (ids.has(s.id)) for (const w of s.typed?.was ?? []) ids.add(w.id);
				const now = strokes ? (taggedWith(keptTagged(dataOf(canvas)), ids)?.tags ?? []) : (root.get().inkTags ?? []);
				new TagModal(app, t, t(strokes ? "inkWords.tags.ink" : "inkWords.tags.note"), now, async () => countTags(await load()).map(([tag]) => tag), (tags) =>
					void mutate(ctx, canvas, () => {
						if (!strokes) return root.set({ inkTags: tags.length ? tags : undefined });
						const list = tagStrokes(keptTagged(dataOf(canvas)), ids, tags);
						root.set({ inkTagged: list.length ? list : undefined });
					}),
				).open();
			},
			neat: neat.menu,
			tapped: neat.tapped,
			typeAs: (canvas, strokes, texts) => void neat.type(canvas, strokes, texts),
			closed(path) {
				if (!ctx.settings.onClose || !inkWordsHost.reader) return;
				const file = app.vault.getAbstractFileByPath(path);
				if (file instanceof TFile && file.extension === "canvas") void queued(() => readFile(file, false)).catch(() => {});
			},
			openSettings() {
				new ReadModal(
					app,
					t,
					() => ctx.settings,
					(patch) => ctx.updateSettings(patch),
					(l) => inkWordsHost.reader?.ready(l) ?? Promise.resolve(false),
					(l) => inkWordsHost.reader?.prepare(l) ?? Promise.reject(new Error("no reader")),
					readAll,
				).open();
			},
		};
		inkWordsHost.api = api;
		ctx.register(() => {
			if (inkWordsHost.api === api) inkWordsHost.api = null;
		});

		// ---- by itself: when nobody is writing, and at the hour chosen

		let touched = performance.now();
		let busy = false;
		let restless = true;
		const touch = () => {
			touched = performance.now();
			restless = true;
		};
		for (const type of ["pointerdown", "pointermove", "keydown"] as const) ctx.registerDomEvent(window, type, touch, { capture: true, passive: true });
		const due = (): boolean => {
			const { hour } = ctx.settings;
			if (!hour) return false;
			const now = new Date();
			const at = new Date(now);
			at.setHours(Number(hour.slice(0, 2)), Number(hour.slice(3)), 0, 0);
			if (at > now) at.setDate(at.getDate() - 1);
			const last = Number(app.loadLocalStorage(LAST)) || 0;
			// Never done: from the next time on, not at once.
			if (!last) app.saveLocalStorage(LAST, String(now.getTime()));
			return !!last && last < at.getTime();
		};
		ctx.registerInterval(
			window.setInterval(() => {
				if (busy || !inkWordsHost.reader) return;
				const still = performance.now() - touched;
				const hour = still > 30000 && due();
				if (!hour && !(ctx.settings.idle && restless && still > IDLE)) return;
				busy = true;
				const from = touched;
				void readAll(() => {}, false, () => touched !== from).finally(() => {
					busy = false;
					if (touched !== from) return;
					restless = false;
					if (hour) app.saveLocalStorage(LAST, String(Date.now()));
				});
			}, 15000),
		);

		ctx.addCommand({ id: "search-notes", name: t("inkWords.search"), icon: "text-search", callback: () => api.search() });
		ctx.addCommand({
			id: "neat-page",
			name: t("inkWords.neat.all"),
			icon: "sparkles",
			checkCallback: (checking) => {
				const canvas = ctx.activeCanvas();
				if (!canvas || canvas.readonly) return false;
				if (!checking) {
					const r = canvas.wrapperEl.getBoundingClientRect();
					neat.menu(canvas, neat.all(canvas), { x: r.left + 24, y: r.top + 64 });
				}
				return true;
			},
		});
		ctx.addCommand({
			id: "note-tags",
			name: t("inkWords.tags.note"),
			icon: "tags",
			checkCallback: (checking) => {
				const canvas = ctx.activeCanvas();
				if (!canvas || canvas.readonly) return false;
				if (!checking) api.tag(canvas);
				return true;
			},
		});
		ctx.addCommand({
			id: "note-words",
			name: t("inkWords.data"),
			icon: "captions",
			checkCallback: (checking) => {
				const canvas = ctx.activeCanvas();
				if (!canvas) return false;
				if (!checking) api.openData(canvas);
				return true;
			},
		});
		ctx.onCanvas((canvas) => {
			openCanvases.add(canvas);
			return () => openCanvases.delete(canvas);
		});
	},
});
