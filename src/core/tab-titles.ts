/**
 * The tabs' titles. Several times a restored tab (mostly a PDF) showed an empty or half title until
 * it was tapped (last 26 Dec): Obsidian writes a tab's title when its view opens, and a tab that is
 * not in front may be restored without its view, or get its file later. Here every tab is compared
 * with what it holds, a title or icon that is missing or old is written again, and the tab strip is
 * painted once more after the start. What was found goes into the debug log.
 */
import { setIcon, type App, type WorkspaceLeaf } from "obsidian";
import { logTrace } from "./log";

interface LeafLike {
	id?: string;
	isDeferred?: boolean;
	view?: { getViewType(): string; getDisplayText?(): string; getIcon?(): string; file?: { basename: string } | null };
	getViewState(): { type: string; state?: Record<string, unknown> };
	updateHeader?(): void;
	tabHeaderEl?: HTMLElement;
	tabHeaderInnerTitleEl?: HTMLElement;
	tabHeaderInnerIconEl?: HTMLElement;
}

/** The icon of a tab whose view cannot tell it (not made yet). */
const ICONS: Record<string, string> = { "opc-reader": "book-open", pdf: "file-text", "opc-super-md": "notebook-pen", "opc-home": "home", "opc-text-pages": "book-open" };
/** Types whose title is the name of their file. */
const BY_FILE = new Set(["opc-reader", "opc-super-md", "pdf"]);

/** The name a tab should show: its file's for the types that show a file, else what its view says. */
export function tabName(leaf: LeafLike): string {
	const s = leaf.getViewState();
	const file = typeof s.state?.file === "string" ? s.state.file : "";
	if (BY_FILE.has(s.type) && file) return leaf.view?.file?.basename ?? file.split("/").pop()!.replace(/\.[^.]+$/, "");
	return leaf.view?.getDisplayText?.() ?? "";
}

/** Writes a tab's title and icon again when they are not what they should be; says what was wrong ("" = nothing). */
export function fixTab(leaf: LeafLike): string {
	const s = leaf.getViewState();
	const title = leaf.tabHeaderInnerTitleEl;
	const icon = leaf.tabHeaderInnerIconEl;
	if (!title || !(BY_FILE.has(s.type) || s.type.startsWith("opc-"))) return "";
	const want = tabName(leaf);
	const shown = () => (title.textContent ?? "").trim();
	const noIcon = () => !!icon && !icon.querySelector("svg");
	if (!want || (shown() === want.trim() && !noIcon())) return "";
	const wrong = `"${shown()}"${noIcon() ? " without icon" : ""} instead of "${want}"`;
	leaf.updateHeader?.();
	if (shown() !== want.trim()) title.textContent = want;
	if (noIcon()) setIcon(icon!, leaf.view?.getIcon?.() || ICONS[s.type] || "file");
	leaf.tabHeaderEl?.setAttribute("aria-label", want);
	return wrong;
}

/** Each tab as one line: what it holds and what its title really shows. */
export function tabLines(app: App): string[] {
	const out: string[] = [];
	const front = app.workspace.getMostRecentLeaf?.();
	app.workspace.iterateRootLeaves((leaf) => {
		const l = leaf as unknown as LeafLike;
		try {
			const s = l.getViewState();
			const t = l.tabHeaderInnerTitleEl;
			const r = l.tabHeaderEl?.getBoundingClientRect();
			const kind = (l.view as { constructor?: { name?: string }; saved?: unknown } | undefined)?.saved ? "WAITING " : l.isDeferred ? "not opened yet " : "";
			out.push(
				`${out.length + 1}. ${leaf === front ? "[front] " : ""}${kind}${s.type} ${typeof s.state?.file === "string" ? s.state.file : "no file"} | should show "${tabName(l)}" | shows "${t?.textContent ?? "nothing"}" ${t ? `${Math.round(t.getBoundingClientRect().width)} px` : ""} icon ${l.tabHeaderInnerIconEl?.querySelector("svg") ? "yes" : "NO"} | tab ${r ? `${Math.round(r.width)}x${Math.round(r.height)} at ${Math.round(r.left)}` : "none"}`,
			);
		} catch (e) {
			out.push(`${out.length + 1}. could not read (${String(e)})`);
		}
	});
	return out;
}

/** Keeps the titles right: on every change of the tabs, and a few times after the start. */
export class TabTitles {
	private timer = 0;
	private last = "";
	private readonly starts: number[] = [];

	constructor(
		private readonly app: App,
		/** Also done at each check (tabs still waiting for their view). */
		private readonly also: () => void = () => {},
	) {}

	start(): void {
		// Restored tabs settle over the first seconds.
		for (const ms of [0, 600, 2000, 5000]) this.starts.push(window.setTimeout(() => this.check(ms > 0), ms));
	}

	stop(): void {
		window.clearTimeout(this.timer);
		for (const t of this.starts) window.clearTimeout(t);
	}

	soon(): void {
		if (this.timer) return;
		this.timer = window.setTimeout(() => {
			this.timer = 0;
			this.check(false);
		}, 120);
	}

	check(repaint: boolean): void {
		this.also();
		this.app.workspace.iterateRootLeaves((leaf: WorkspaceLeaf) => {
			const l = leaf as unknown as LeafLike;
			try {
				const wrong = fixTab(l);
				if (wrong) logTrace(`tabs: title put right: ${wrong} (${l.getViewState().type}${l.isDeferred ? ", not opened yet" : ""})`);
				if (repaint) this.repaint(l);
			} catch (e) {
				logTrace(`tabs: could not check a title (${String(e)})`);
			}
		});
		// Logged only when a tab or its title changed (not where it stands in the strip).
		const lines = tabLines(this.app).map((x) => x.replace("[front] ", "").replace(/ \| tab [^|]*$/, "").replace(/" \d+ px/, '"'));
		const now = lines.join("\n");
		if (now !== this.last) for (const x of lines) logTrace(`tab ${x}`);
		this.last = now;
	}

	/** The right text may still not be painted (iPad): the title is taken out of the page and put back. */
	private repaint(l: LeafLike): void {
		const t = l.tabHeaderInnerTitleEl;
		if (!t?.isConnected) return;
		const was = t.style.display;
		t.style.display = "none";
		void t.offsetWidth;
		t.style.display = was;
	}
}
