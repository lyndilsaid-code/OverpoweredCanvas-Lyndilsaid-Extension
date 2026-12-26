/**
 * Our tab types are known to Obsidian from the very start (24 Dec, 2nd report): modules start only
 * once the layout is ready, but Obsidian restores the saved tabs before that. A tab whose type
 * nobody had registered yet came back empty: readers and enhanced Markdown notes were closed on
 * restart, and the home screen then filled those empty tabs ("new tabs that restore themselves").
 *
 * Every type is registered in `onload` with a gate. Until its module gives the real view, a restored
 * tab holds a waiting view that keeps the tab's saved state (so a layout saved meanwhile keeps it),
 * and gets the real view as soon as the module starts.
 */
import { ItemView, type Plugin, type ViewStateResult, type WorkspaceLeaf } from "obsidian";

type Creator = (leaf: WorkspaceLeaf) => ItemView | import("obsidian").View;

export class WaitingView extends ItemView {
	saved: Record<string, unknown> = {};
	constructor(
		leaf: WorkspaceLeaf,
		private readonly type: string,
		private readonly text: () => { waiting: string; off: string },
	) {
		super(leaf);
	}
	getViewType(): string {
		return this.type;
	}
	getDisplayText(): string {
		const file = typeof this.saved.file === "string" ? this.saved.file : "";
		return file ? file.split("/").pop()!.replace(/\.[^.]+$/, "") : this.text().waiting;
	}
	override async setState(state: unknown, result: ViewStateResult): Promise<void> {
		if (state && typeof state === "object") this.saved = { ...(state as Record<string, unknown>) };
		await (super.setState as ((s: unknown, r: ViewStateResult) => Promise<void>) | undefined)?.call(this, state, result);
	}
	override getState(): Record<string, unknown> {
		return { ...this.saved };
	}
	override async onOpen(): Promise<void> {
		this.contentEl.empty();
		this.contentEl.createDiv({ cls: "opc-waiting-view", text: this.text().waiting });
	}
	/** The module of this tab did not start (turned off): say so, keep the tab as it was. */
	showOff(): void {
		this.contentEl.empty();
		this.contentEl.createDiv({ cls: "opc-waiting-view", text: this.text().off });
	}
}

export class ViewGate {
	private readonly creators = new Map<string, Creator>();
	private readonly known = new Set<string>();

	constructor(
		private readonly plugin: Plugin,
		private readonly text: () => { waiting: string; off: string },
	) {}

	/** In `onload`: Obsidian learns every type before it restores the tabs. */
	preregister(types: readonly string[]): void {
		for (const type of types) {
			if (this.known.has(type)) continue;
			this.known.add(type);
			this.plugin.registerView(type, (leaf) => this.make(type, leaf) as never);
		}
	}

	has(type: string): boolean {
		return this.known.has(type);
	}

	make(type: string, leaf: WorkspaceLeaf): ItemView | import("obsidian").View {
		const real = this.creators.get(type);
		return real ? real(leaf) : new WaitingView(leaf, type, this.text);
	}

	/** The module started: waiting tabs of this type get the real view, with their saved state. */
	open(type: string, creator: Creator): void {
		this.creators.set(type, creator);
		this.heal(type);
	}

	/**
	 * Waiting tabs whose module runs get the real view (also called later, when the tabs change, so
	 * none can stay "loading"). Obsidian keeps the view a tab has when its type stays the same: asking
	 * it for the same type again only handed the state back to the waiting view, which stayed for good
	 * (26 Dec: the note loaded forever after a restart). So the real view is put in the tab itself.
	 */
	heal(only?: string): number {
		let n = 0;
		for (const [type, creator] of this.creators) {
			if (only !== undefined && type !== only) continue;
			for (const leaf of this.waiting(type)) {
				if (this.swapping.has(leaf)) continue;
				this.swapping.add(leaf);
				n++;
				void this.swap(leaf, type, creator).finally(() => this.swapping.delete(leaf));
			}
		}
		return n;
	}

	private async swap(leaf: WorkspaceLeaf, type: string, creator: Creator): Promise<void> {
		const saved = { ...(leaf.view as WaitingView).saved };
		const { state: _old, ...rest } = leaf.getViewState();
		const file = typeof saved.file === "string" ? saved.file : "";
		try {
			await leaf.open(creator(leaf) as never);
			await leaf.setViewState({ ...rest, type, state: saved });
			(leaf as unknown as { updateHeader?(): void }).updateHeader?.();
			this.note?.(`restored tab ${type} ${file}: real view put in`);
		} catch (e) {
			this.note?.(`restored tab ${type} ${file}: could not open (${e instanceof Error ? e.message : String(e)})`);
		}
	}

	private readonly swapping = new Set<WorkspaceLeaf>();
	/** Told what happened to each restored tab (the debug log). */
	note: ((line: string) => void) | null = null;

	/** The module stopped: new tabs of this type wait again. */
	close(type: string): void {
		this.creators.delete(type);
	}

	/** After every module started: tabs whose module is off say so. */
	settle(): void {
		for (const type of this.known) if (!this.creators.has(type)) for (const leaf of this.waiting(type)) (leaf.view as WaitingView).showOff();
	}

	private waiting(type: string): WorkspaceLeaf[] {
		const out: WorkspaceLeaf[] = [];
		this.plugin.app.workspace.iterateAllLeaves((leaf) => {
			if (leaf.view instanceof WaitingView && leaf.view.getViewType() === type) out.push(leaf);
		});
		return out;
	}
}
