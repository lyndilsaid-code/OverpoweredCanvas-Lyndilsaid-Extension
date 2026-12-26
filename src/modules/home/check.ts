/**
 * The home screen check: everything that decides whether a home tab is drawn, written into a note
 * the tester can send (a black home tab on a tablet could not be reproduced elsewhere).
 */
import { apiVersion, Platform, type App, type WorkspaceLeaf } from "obsidian";
import { logTrace } from "../../core/log";
import { tabLines } from "../../core/tab-titles";

/** What the home screen changed (tabs it filled, opened or put back), newest last: in the debug log and in the check note. */
export const homeActs: string[] = [];
export function homeAct(line: string): void {
	homeActs.push(`${new Date().toISOString().slice(11, 23)} ${line}`);
	if (homeActs.length > 80) homeActs.shift();
	logTrace(`home: ${line}`);
}

/** One element as a line: what it is and how it is drawn. */
function describeEl(el: Element): string {
	const win = el.ownerDocument.defaultView ?? window;
	const s = win.getComputedStyle(el);
	const r = el.getBoundingClientRect();
	const cls = typeof el.className === "string" && el.className ? `.${el.className.trim().split(/\s+/).slice(0, 8).join(".")}` : "";
	const parts = [
		`${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : ""}${cls}`,
		`box ${Math.round(r.left)},${Math.round(r.top)} ${Math.round(r.width)}x${Math.round(r.height)}`,
		`display ${s.display}`,
	];
	if (s.visibility !== "visible") parts.push(`visibility ${s.visibility}`);
	if (s.opacity !== "1") parts.push(`opacity ${s.opacity}`);
	if (s.position !== "static") parts.push(`position ${s.position}`);
	if (s.zIndex !== "auto") parts.push(`z ${s.zIndex}`);
	if (s.transform !== "none") parts.push(`transform ${s.transform}`);
	if (s.contain !== "none") parts.push(`contain ${s.contain}`);
	if (s.overflow !== "visible") parts.push(`overflow ${s.overflow}`);
	if (s.filter !== "none") parts.push(`filter ${s.filter}`);
	if (s.clipPath !== "none") parts.push(`clip ${s.clipPath}`);
	parts.push(`bg ${s.backgroundColor}`, `color ${s.color}`);
	return parts.join(" · ");
}

interface LeafLike {
	containerEl?: HTMLElement;
	parent?: { children?: unknown[]; currentTab?: number; containerEl?: HTMLElement; type?: string };
	view?: { getViewType(): string; containerEl: HTMLElement; contentEl?: HTMLElement };
	tabHeaderEl?: HTMLElement;
	getViewState?(): unknown;
}

/** The report for `leaf` (a home tab), as Markdown. */
export function homeReport(app: App, leaf: WorkspaceLeaf | null, info: Record<string, unknown>): string {
	const out: string[] = ["# Home screen check", ""];
	const plugins = (app as unknown as { plugins?: { enabledPlugins?: Set<string>; plugins?: Record<string, { manifest?: { version?: string } }> } }).plugins;
	const customCss = (app as unknown as { customCss?: { theme?: string; enabledSnippets?: Set<string> } }).customCss;
	const header: Record<string, unknown> = {
		date: new Date().toISOString(),
		obsidian: apiVersion,
		plugin: plugins?.plugins?.["overpoweredcanvas-lyndilsaid-extension"]?.manifest?.version ?? "?",
		platform: `${Platform.isIosApp ? "iOS" : Platform.isAndroidApp ? "Android" : Platform.isDesktopApp ? "desktop" : "?"}${Platform.isTablet ? " tablet" : Platform.isPhone ? " phone" : ""}`,
		screen: `${window.innerWidth}x${window.innerHeight} @${window.devicePixelRatio}`,
		theme: customCss?.theme || "default",
		snippets: [...(customCss?.enabledSnippets ?? [])].join(", "),
		plugins: [...(plugins?.enabledPlugins ?? [])].join(", "),
		...info,
	};
	out.push("```", ...Object.entries(header).map(([k, v]) => `${k}: ${typeof v === "string" ? v : JSON.stringify(v)}`), "```", "");

	out.push("## All the tabs", "```", ...tabLines(app), "```", "");
	out.push("## What the home screen did since the start", "```", ...(homeActs.length ? homeActs : ["nothing"]), "```", "");
	const l = leaf as unknown as LeafLike | null;
	if (!l) {
		out.push("No home tab found.");
		return out.join("\n");
	}
	const group = l.parent;
	const index = group?.children?.indexOf(l) ?? -1;
	out.push("## The tab", "```");
	out.push(`view: ${l.view?.getViewType() ?? "none"}`);
	out.push(`state: ${JSON.stringify(l.getViewState?.() ?? null)}`);
	out.push(`active: ${app.workspace.getMostRecentLeaf() === leaf} · tab ${index} of ${group?.children?.length ?? "?"} · current tab ${group?.currentTab ?? "?"} · group ${group?.type ?? "?"}`);
	out.push(`tab header: ${l.tabHeaderEl ? describeEl(l.tabHeaderEl) : "none"}`);
	const content = l.view?.contentEl;
	out.push(`content: ${content ? `${content.childElementCount} children, ${content.textContent?.length ?? 0} characters of text` : "none"}`);
	const viewEl = l.view?.containerEl;
	out.push(`view in the page: ${viewEl?.isConnected ?? "none"} · view inside its tab: ${!!viewEl && !!l.containerEl && l.containerEl.contains(viewEl)}`);
	out.push(`tab holds: ${l.containerEl ? Array.from(l.containerEl.children).map((c) => describeEl(c)).join(" | ") || "nothing" : "none"}`);
	out.push(`body: ${document.body.className}`);
	out.push("```", "");

	// From the view's content up to the page: one hidden or zero-sized level hides the whole tab.
	out.push("## From the home screen up to the page", "```");
	const start = content ?? l.view?.containerEl ?? l.containerEl ?? null;
	for (let el: Element | null = start; el; el = el.parentElement) out.push(describeEl(el));
	out.push("```", "");

	// What is on top where the tab should be (something drawn over it would show as black).
	const box = (l.containerEl ?? start)?.getBoundingClientRect();
	if (box && box.width > 0 && box.height > 0) {
		out.push("## What is on top of the tab", "```");
		for (const [fx, fy] of [
			[0.5, 0.5],
			[0.5, 0.15],
			[0.15, 0.85],
		] as const) {
			const x = box.left + box.width * fx;
			const y = box.top + box.height * fy;
			out.push(`at ${Math.round(x)},${Math.round(y)}:`);
			for (const el of document.elementsFromPoint(x, y).slice(0, 6)) out.push(`  ${describeEl(el)}`);
		}
		out.push("```", "");
	} else out.push("The tab has no size on screen.", "");

	// The first part of what the view holds.
	if (content) out.push("## The start of its content", "```html", content.outerHTML.slice(0, 1500), "```", "");
	return out.join("\n");
}
