/**
 * The window that manages the infinite mind map's saved views: the index (outline order, views
 * inside others one level in), and for each view its name, its ways of being shown (each with a
 * name, a layout and as-if-alone or hide-only), open, and delete.
 */
import { Modal, setIcon, type App } from "obsidian";
import type { ImapView, ImapViewLook } from "../../data/schema";
import { MENU_SHAPES, type MapShape } from "./layout";
import type { IndexEntry } from "./views";

/** What the window needs from the map. */
export interface ViewsOwner {
	viewsIndex(): IndexEntry[];
	viewName(v: ImapView): string;
	lookName(l: ImapViewLook, n: number): string;
	openView(id: string, look?: number): void;
	updateViews(change: (views: ImapView[]) => ImapView[]): void;
	readonly ctxT: (key: string, vars?: Record<string, string | number>) => string;
}

export class ViewsModal extends Modal {
	constructor(
		app: App,
		private readonly map: ViewsOwner,
	) {
		super(app);
	}

	override onOpen(): void {
		this.modalEl.addClass("opc-imap-views-modal");
		this.setTitle(this.map.ctxT("infiniteMap.views.manage"));
		this.draw();
	}

	override onClose(): void {
		this.contentEl.empty();
	}

	private change(id: string, f: (v: ImapView) => ImapView | null): void {
		this.map.updateViews((views) => views.flatMap((v) => (v.id === id ? (f(v) ?? []) : [v])));
		this.draw();
	}

	private draw(): void {
		const t = this.map.ctxT;
		const el = this.contentEl;
		el.empty();
		const idx = this.map.viewsIndex();
		if (!idx.length) {
			el.createDiv({ cls: "opc-imap-views-empty", text: t("infiniteMap.views.none") });
			return;
		}
		el.createDiv({ cls: "opc-imap-views-help", text: t("infiniteMap.views.help") });
		for (const e of idx) {
			const v = e.view;
			const row = el.createDiv({ cls: "opc-imap-view-row" });
			row.dataset.view = v.id;
			row.style.setProperty("--opc-depth", String(e.depth));
			const head = row.createDiv({ cls: "opc-imap-view-head" });
			const name = head.createEl("input", { cls: "opc-imap-view-name", attr: { type: "text", placeholder: this.map.viewName({ ...v, name: undefined }), "aria-label": t("infiniteMap.views.name") } });
			name.value = v.name ?? "";
			name.addEventListener("change", () => this.change(v.id, (x) => ({ ...x, name: name.value.trim() || undefined })));
			if (e.missing) head.createSpan({ cls: "opc-imap-view-missing", text: t("infiniteMap.views.missing") });
			const icon = (parent: HTMLElement, i: string, label: string, run: () => void, cls = "") => {
				const b = parent.createEl("button", { cls: `clickable-icon ${cls}`, attr: { "aria-label": label } });
				setIcon(b, i);
				b.addEventListener("click", (ev) => {
					ev.preventDefault();
					run();
				});
				return b;
			};
			if (!e.missing)
				icon(head, "scan-search", t("infiniteMap.views.open"), () => {
					this.map.openView(v.id);
					this.close();
				}, "opc-imap-view-open");
			icon(head, "trash-2", t("infiniteMap.views.delete"), () => this.change(v.id, () => null), "opc-imap-view-delete");
			const looks = v.looks?.length ? v.looks : [{}];
			looks.forEach((l, n) => {
				const lr = row.createDiv({ cls: "opc-imap-view-look" });
				lr.toggleClass("is-current", (v.look ?? 0) === n);
				const ln = lr.createEl("input", { cls: "opc-imap-look-name", attr: { type: "text", placeholder: this.map.lookName({ ...l, name: undefined }, n), "aria-label": t("infiniteMap.views.lookName") } });
				ln.value = l.name ?? "";
				const setLook = (patch: Partial<ImapViewLook>) =>
					this.change(v.id, (x) => {
						const next = (x.looks?.length ? x.looks : [{}]).map((y, k) => (k === n ? { ...y, ...patch } : y));
						for (const y of next) for (const k of Object.keys(y) as (keyof ImapViewLook)[]) if (y[k] === undefined) delete y[k];
						return { ...x, looks: next };
					});
				ln.addEventListener("change", () => setLook({ name: ln.value.trim() || undefined }));
				const shape = lr.createEl("select", { cls: "dropdown opc-imap-look-shape", attr: { "aria-label": t("infiniteMap.shape.name") } });
				shape.createEl("option", { value: "", text: t("infiniteMap.views.mapLayout") });
				for (const sh of MENU_SHAPES) shape.createEl("option", { value: sh, text: t(`infiniteMap.shape.${sh}`) });
				shape.value = l.shape ?? "";
				shape.addEventListener("change", () => setLook({ shape: (shape.value || undefined) as MapShape | undefined }));
				const mode = lr.createEl("select", { cls: "dropdown opc-imap-look-mode", attr: { "aria-label": t("infiniteMap.solo.name") } });
				mode.createEl("option", { value: "", text: t("infiniteMap.views.settingsMode") });
				mode.createEl("option", { value: "alone", text: t("superMd.zoom.alone") });
				mode.createEl("option", { value: "hide", text: t("superMd.zoom.hide") });
				mode.value = l.mode ?? "";
				mode.addEventListener("change", () => setLook({ mode: (mode.value || undefined) as "alone" | "hide" | undefined }));
				if (!e.missing)
					icon(lr, "eye", t("infiniteMap.views.open"), () => {
						this.map.openView(v.id, n);
						this.close();
					}, "opc-imap-look-open");
				if (looks.length > 1)
					icon(lr, "x", t("infiniteMap.views.removeLook"), () =>
						this.change(v.id, (x) => {
							const next = (x.looks ?? []).filter((_, k) => k !== n);
							const cur = x.look ?? 0;
							return { ...x, looks: next, look: Math.max(0, Math.min(cur > n ? cur - 1 : cur, next.length - 1)) };
						}),
					"opc-imap-look-remove");
			});
		}
	}
}
