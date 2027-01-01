/** The graph of notes on screen: flat or in three dimensions, moved with a finger, the pen or the mouse. */
import { Modal, setIcon, setTooltip, type App } from "obsidian";
import type { Translate } from "../../i18n";
import { capturePointer } from "../shared";
import { slowScreen } from "../infinite-paper/api";
import { around, arrange, only, plain, type NoteGraph, type Spot } from "./logic";

const KEEP = "opc-note-graph";
/** Above this many notes, the ones connected to nothing start hidden. */
const MANY = 150;

interface Kept {
	deep: boolean;
	mentions: boolean;
	loose?: boolean;
}

interface Dot {
	i: number;
	x: number;
	y: number;
	r: number;
	/** Nearer is bigger (1 = at the middle's depth). */
	near: number;
}

export class GraphModal extends Modal {
	private cv!: HTMLCanvasElement;
	private info!: HTMLElement;
	private bar!: HTMLElement;
	private all: NoteGraph = { notes: [], edges: [] };
	private shown: NoteGraph = { notes: [], edges: [] };
	private spots: Spot[] = [];
	private degree: number[] = [];
	private dots: Dot[] = [];
	private kept: Kept = { deep: false, mentions: true };
	/** Only what is around the note it was opened from. */
	private near = false;
	private query = "";
	private picked: string | null;
	private turn = { a: 0.5, b: 0.3 };
	private cam = { x: 0, y: 0, z: 1 };
	/** How far the eye is from the middle, in three dimensions (always well outside the graph). */
	private eye = 1000;
	private fingers = new Map<number, { x: number; y: number }>();
	private frame = 0;
	private last = 0;
	private resizer: ResizeObserver | null = null;

	constructor(
		app: App,
		private readonly t: Translate,
		private readonly load: (mentions: boolean) => Promise<NoteGraph>,
		private readonly from: string | null,
		private readonly openNote: (path: string) => void,
	) {
		super(app);
		this.picked = from;
		try {
			const k = JSON.parse(window.localStorage.getItem(KEEP) ?? "{}") as Partial<Kept>;
			this.kept = { deep: k.deep === true, mentions: k.mentions !== false, ...(typeof k.loose === "boolean" ? { loose: k.loose } : {}) };
		} catch {
			// Storage can be off: the usual choices.
		}
	}

	override onOpen(): void {
		this.modalEl.addClass("opc-graph");
		this.setTitle(this.t("noteGraph.title"));
		this.bar = this.contentEl.createDiv({ cls: "opc-graph-bar", attr: { role: "toolbar" } });
		const area = this.contentEl.createDiv({ cls: "opc-graph-area" });
		this.cv = area.createEl("canvas", { attr: { role: "img", "aria-label": this.t("noteGraph.title") } });
		this.info = this.contentEl.createDiv({ cls: "opc-graph-info", attr: { "aria-live": "polite" } });
		this.info.setText(this.t("noteGraph.reading"));
		this.drawBar();
		this.gestures();
		this.resizer = new ResizeObserver(() => this.draw());
		this.resizer.observe(area);
		void this.reload();
	}

	override onClose(): void {
		this.resizer?.disconnect();
		window.cancelAnimationFrame(this.frame);
		this.contentEl.empty();
	}

	private keep(patch: Partial<Kept>): void {
		this.kept = { ...this.kept, ...patch };
		try {
			window.localStorage.setItem(KEEP, JSON.stringify(this.kept));
		} catch {
			// Kept for this time only.
		}
	}

	private async reload(): Promise<void> {
		this.all = await this.load(this.kept.mentions);
		if (this.contentEl.isConnected) this.lay();
	}

	/** What is shown, and where. */
	private lay(): void {
		let g = this.near && this.from ? around(this.all, this.from) : this.all;
		const joined = new Set(g.edges.flatMap((e) => [e.a, e.b]));
		const loose = this.kept.loose ?? g.notes.length <= MANY;
		if (!loose) g = only(g, new Set(g.notes.flatMap((n, i) => (joined.has(i) || n.path === this.from ? [i] : []))));
		this.shown = g;
		this.degree = g.notes.map(() => 0);
		for (const e of g.edges) {
			this.degree[e.a]!++;
			this.degree[e.b]!++;
		}
		this.spots = arrange(g.notes.length, g.edges, this.kept.deep);
		this.fit();
		this.drawBar();
		this.tell();
		this.draw();
	}

	private fit(): void {
		const w = this.cv.parentElement?.clientWidth ?? 600;
		const h = this.cv.parentElement?.clientHeight ?? 400;
		let x0 = Infinity;
		let x1 = -Infinity;
		let y0 = Infinity;
		let y1 = -Infinity;
		let far = 0;
		for (const s of this.spots) {
			x0 = Math.min(x0, s.x);
			x1 = Math.max(x1, s.x);
			y0 = Math.min(y0, s.y);
			y1 = Math.max(y1, s.y);
			far = Math.max(far, Math.hypot(s.x, s.y, s.z));
		}
		this.eye = Math.max(600, far * 2.5);
		if (!this.spots.length) return void (this.cam = { x: 0, y: 0, z: 1 });
		// In three dimensions it must fit however it is turned.
		if (this.kept.deep) this.cam = { x: 0, y: 0, z: Math.min(2, Math.min(w, h) / (2.2 * far + 160)) };
		else this.cam = { x: (x0 + x1) / 2, y: (y0 + y1) / 2, z: Math.min(2, w / (x1 - x0 + 200), h / (y1 - y0 + 160)) };
	}

	private drawBar(): void {
		const t = this.t;
		const typing = this.bar.querySelector("input") === this.bar.ownerDocument.activeElement;
		if (!this.bar.firstChild) {
			const search = this.bar.createEl("input", { type: "search", attr: { placeholder: t("noteGraph.find"), "aria-label": t("noteGraph.find") } });
			search.addEventListener("input", () => {
				this.query = plain(search.value);
				this.draw();
			});
		}
		if (typing) return;
		for (const b of Array.from(this.bar.querySelectorAll("button"))) b.remove();
		const button = (icon: string, label: string, act: () => void, on?: boolean) => {
			const b = this.bar.createEl("button", { cls: "clickable-icon", attr: { "aria-label": label } });
			setIcon(b, icon);
			setTooltip(b, label);
			if (on !== undefined) {
				b.toggleClass("is-active", on);
				b.setAttribute("aria-pressed", String(on));
			}
			b.addEventListener("click", act);
		};
		button("box", t("noteGraph.deep"), () => (this.keep({ deep: !this.kept.deep }), this.lay()), this.kept.deep);
		button("text-search", t("noteGraph.mentions"), () => (this.keep({ mentions: !this.kept.mentions }), void this.reload()), this.kept.mentions);
		const loose = this.kept.loose ?? this.all.notes.length <= MANY;
		button("circle-dashed", t("noteGraph.loose"), () => (this.keep({ loose: !loose }), this.lay()), loose);
		if (this.from) button("locate-fixed", t("noteGraph.near"), () => ((this.near = !this.near), this.lay()), this.near);
		button("zoom-in", t("noteGraph.in"), () => this.zoom(1.4));
		button("zoom-out", t("noteGraph.out"), () => this.zoom(1 / 1.4));
		button("maximize", t("noteGraph.fit"), () => (this.fit(), this.draw()));
	}

	/** The note picked: what it is connected to, and the way to open it. */
	private tell(): void {
		const { info, shown } = this;
		info.empty();
		const at = shown.notes.findIndex((n) => n.path === this.picked);
		if (at < 0) {
			info.setText(shown.notes.length ? this.t("noteGraph.hint", { notes: String(shown.notes.length), links: String(shown.edges.length) }) : this.t("noteGraph.empty"));
			return;
		}
		const head = info.createDiv({ cls: "opc-graph-head" });
		head.createEl("strong", { text: shown.notes[at]!.title });
		const open = head.createEl("button", { text: this.t("noteGraph.open"), cls: "mod-cta" });
		open.addEventListener("click", () => {
			const path = shown.notes[at]!.path;
			this.close();
			this.openNote(path);
		});
		const list = info.createDiv({ cls: "opc-graph-list" });
		for (const e of shown.edges) {
			if (e.a !== at && e.b !== at) continue;
			const other = shown.notes[e.a === at ? e.b : e.a]!;
			const b = list.createEl("button", { text: other.title, attr: { "aria-label": `${other.title}: ${this.t(e.kind === "link" ? "noteGraph.link" : "noteGraph.mention")}` } });
			b.toggleClass("is-mention", e.kind === "mention");
			b.addEventListener("click", () => this.pick(other.path));
		}
		if (!list.firstChild) list.setText(this.t("noteGraph.alone"));
	}

	private pick(path: string | null): void {
		this.picked = path;
		this.tell();
		this.draw();
	}

	private zoom(by: number, x?: number, y?: number): void {
		const z = Math.min(8, Math.max(0.03, this.cam.z * by));
		const w = this.cv.clientWidth;
		const h = this.cv.clientHeight;
		if (!this.kept.deep && x !== undefined && y !== undefined) {
			// What is under the finger stays under it.
			this.cam.x += (x - w / 2) * (1 / this.cam.z - 1 / z);
			this.cam.y += (y - h / 2) * (1 / this.cam.z - 1 / z);
		}
		this.cam.z = z;
		this.later();
	}

	private gestures(): void {
		const cv = this.cv;
		let moved = false;
		cv.addEventListener("pointerdown", (e) => {
			e.preventDefault();
			capturePointer(cv, e.pointerId);
			if (!this.fingers.size) moved = false;
			// A press whose end never came (a lost pen) must not count as a second finger.
			if (e.isPrimary) this.fingers.clear();
			this.fingers.set(e.pointerId, { x: e.offsetX, y: e.offsetY });
		});
		cv.addEventListener("pointermove", (e) => {
			const was = this.fingers.get(e.pointerId);
			if (!was) return;
			const now = { x: e.offsetX, y: e.offsetY };
			if (!moved && Math.hypot(now.x - was.x, now.y - was.y) < 8) return;
			moved = true;
			const other = [...this.fingers].find(([id]) => id !== e.pointerId)?.[1];
			this.fingers.set(e.pointerId, now);
			if (other) {
				const d0 = Math.hypot(was.x - other.x, was.y - other.y);
				const d1 = Math.hypot(now.x - other.x, now.y - other.y);
				if (d0 > 5) this.zoom(d1 / d0, (now.x + other.x) / 2, (now.y + other.y) / 2);
			} else if (this.kept.deep) {
				this.turn.a += (now.x - was.x) * 0.008;
				this.turn.b = Math.min(1.5, Math.max(-1.5, this.turn.b + (now.y - was.y) * 0.008));
			} else {
				this.cam.x -= (now.x - was.x) / this.cam.z;
				this.cam.y -= (now.y - was.y) / this.cam.z;
			}
			this.later();
		});
		const end = (e: PointerEvent) => {
			if (!this.fingers.delete(e.pointerId)) return;
			if (moved) return void this.draw();
			if (e.type === "pointerup") this.pick(this.dotAt(e.offsetX, e.offsetY));
		};
		cv.addEventListener("pointerup", end);
		cv.addEventListener("pointercancel", end);
		cv.addEventListener("dblclick", (e) => {
			const path = this.dotAt(e.offsetX, e.offsetY);
			if (!path) return;
			this.close();
			this.openNote(path);
		});
		cv.addEventListener("wheel", (e) => {
			e.preventDefault();
			this.zoom(Math.exp(-e.deltaY * 0.0015), e.offsetX, e.offsetY);
		});
	}

	private dotAt(x: number, y: number): string | null {
		let best: Dot | null = null;
		let d = 24;
		for (const dot of this.dots) {
			const far = Math.max(0, Math.hypot(dot.x - x, dot.y - y) - dot.r);
			if (far < d || (far === d && best && dot.near > best.near)) {
				d = far;
				best = dot;
			}
		}
		return best ? this.shown.notes[best.i]!.path : null;
	}

	/** Draws soon: once a frame, less often on a slow screen. */
	private later(): void {
		if (this.frame) return;
		const run = () => {
			if (slowScreen.frameMs && performance.now() - this.last < slowScreen.frameMs) this.frame = window.requestAnimationFrame(run);
			else this.draw();
		};
		this.frame = window.requestAnimationFrame(run);
	}

	private draw(): void {
		window.cancelAnimationFrame(this.frame);
		this.frame = 0;
		this.last = performance.now();
		const { cv, shown } = this;
		const w = cv.parentElement?.clientWidth ?? 0;
		const h = cv.parentElement?.clientHeight ?? 0;
		const g = cv.getContext("2d");
		if (!g || !w || !h) return;
		const dpr = cv.win.devicePixelRatio || 1;
		if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) {
			cv.width = Math.round(w * dpr);
			cv.height = Math.round(h * dpr);
		}
		const css = getComputedStyle(this.contentEl);
		const color = (name: string, other: string) => css.getPropertyValue(name).trim() || other;
		const text = color("--text-normal", "#222");
		const back = color("--background-primary", "#fff");
		const line = color("--text-muted", "#666");
		const accent = color("--interactive-accent", text);
		g.setTransform(dpr, 0, 0, dpr, 0, 0);
		g.clearRect(0, 0, w, h);

		const [ca, sa, cb, sb] = [Math.cos(this.turn.a), Math.sin(this.turn.a), Math.cos(this.turn.b), Math.sin(this.turn.b)];
		const deep = this.kept.deep;
		const at: Dot[] = this.spots.map((s, i) => {
			let [x, y, near] = [s.x, s.y, 1];
			if (deep) {
				x = s.x * ca + s.z * sa;
				const z = s.z * ca - s.x * sa;
				y = s.y * cb - z * sb;
				near = this.eye / (this.eye - (z * cb + s.y * sb));
			}
			const k = this.cam.z * near;
			return { i, near, x: w / 2 + (x - this.cam.x) * k, y: h / 2 + (y - this.cam.y) * k, r: Math.min(16, 4 + Math.sqrt(this.degree[i]!) * 2) * (deep ? near : 1) };
		});
		this.dots = at;
		const picked = shown.notes.findIndex((n) => n.path === this.picked);
		const close = new Set(picked < 0 ? [] : [picked]);
		for (const e of shown.edges) if (e.a === picked || e.b === picked) close.add(e.a).add(e.b);
		const found = this.query ? new Set(shown.notes.flatMap((n, i) => (plain(n.title).includes(this.query) ? [i] : []))) : null;
		const lit = (i: number) => (found ? found.has(i) : picked < 0 || close.has(i));

		for (const e of shown.edges) {
			const a = at[e.a]!;
			const b = at[e.b]!;
			const on = e.a === picked || e.b === picked;
			g.globalAlpha = on ? 1 : found || picked >= 0 ? 0.35 : 0.75;
			g.strokeStyle = on ? accent : line;
			g.lineWidth = on ? 2 : 1.2;
			g.setLineDash(e.kind === "mention" ? [5, 5] : []);
			g.beginPath();
			g.moveTo(a.x, a.y);
			g.lineTo(b.x, b.y);
			g.stroke();
		}
		g.setLineDash([]);
		const order = [...at].sort((a, b) => a.near - b.near);
		for (const d of order) {
			g.globalAlpha = lit(d.i) ? 1 : 0.35;
			g.beginPath();
			g.arc(d.x, d.y, d.r, 0, Math.PI * 2);
			g.fillStyle = d.i === picked ? accent : shown.notes[d.i]!.path === this.from ? back : text;
			g.fill();
			g.lineWidth = 2;
			g.strokeStyle = d.i === picked ? accent : text;
			g.stroke();
		}
		// Names: the chosen ones first, then the most connected; none over another.
		const size = 13;
		g.font = `${size}px ${css.fontFamily || "sans-serif"}`;
		g.textAlign = "center";
		g.textBaseline = "top";
		const taken: [number, number, number, number][] = [];
		const rank = (d: Dot) => (d.i === picked ? 1e6 : 0) + (lit(d.i) && (found || picked >= 0) ? 1e5 : 0) + this.degree[d.i]! * 10 + d.near;
		for (const d of [...at].sort((a, b) => rank(b) - rank(a))) {
			if (d.x < -80 || d.y < -30 || d.x > w + 80 || d.y > h + 30) continue;
			const full = shown.notes[d.i]!.title;
			const name = full.length > 28 ? `${full.slice(0, 27)}…` : full;
			const half = g.measureText(name).width / 2 + 3;
			const box: [number, number, number, number] = [d.x - half, d.y + d.r + 3, d.x + half, d.y + d.r + 5 + size];
			if (d.i !== picked && taken.some((o) => box[0] < o[2] && box[2] > o[0] && box[1] < o[3] && box[3] > o[1])) continue;
			taken.push(box);
			g.globalAlpha = lit(d.i) ? 1 : 0.45;
			g.lineWidth = 4;
			g.strokeStyle = back;
			g.strokeText(name, d.x, box[1] + 1);
			g.fillStyle = text;
			g.fillText(name, d.x, box[1] + 1);
		}
		g.globalAlpha = 1;
	}
}
