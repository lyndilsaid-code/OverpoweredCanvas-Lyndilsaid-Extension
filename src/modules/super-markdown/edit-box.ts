/**
 * The box a block is edited in. By default Obsidian's own editor (24 Dec): the block keeps its look
 * while the cursor is in it, as in the normal view's live preview (a link shows its brackets only
 * when the cursor is inside them), with link suggestions and the mobile toolbar. Where that editor
 * cannot be made (tests, an Obsidian that changed it), a plain text box does the same job.
 */
import type { App, TFile } from "obsidian";

export interface EditBox {
	readonly el: HTMLElement;
	/** True for Obsidian's own editor (live preview). */
	readonly live: boolean;
	value: string;
	readonly selectionStart: number;
	readonly selectionEnd: number;
	setSelectionRange(a: number, b: number): void;
	focus(): void;
	hasFocus(): boolean;
	/** Grows to its text (the live editor grows by itself). */
	grow(): void;
	onInput(cb: () => void): void;
	destroy(): void;
}

/** A plain text box (the old editor). */
export function textareaBox(doc: Document): EditBox {
	const ta = doc.createElement("textarea");
	const inputs: (() => void)[] = [];
	ta.addEventListener("input", () => inputs.forEach((f) => f()));
	return {
		el: ta,
		live: false,
		get value() {
			return ta.value;
		},
		set value(v: string) {
			ta.value = v;
		},
		get selectionStart() {
			return ta.selectionStart;
		},
		get selectionEnd() {
			return ta.selectionEnd;
		},
		setSelectionRange: (a, b) => ta.setSelectionRange(a, b),
		focus: () => ta.focus({ preventScroll: true }),
		hasFocus: () => doc.activeElement === ta,
		grow: () => {
			ta.style.height = "auto";
			ta.style.height = `${ta.scrollHeight + 2}px`;
		},
		onInput: (cb) => inputs.push(cb),
		destroy: () => ta.remove(),
	};
}

interface CmLike {
	state: { doc: { toString(): string; length: number }; selection: { main: { from: number; to: number } } };
	dispatch(spec: unknown): void;
	focus(): void;
	hasFocus: boolean;
	contentDOM: HTMLElement;
}

// Obsidian's editor class, found once (the way other plugins with editable cards find it).
let EditorClass: (new (app: App, el: HTMLElement, owner: unknown) => { cm: CmLike; set(v: string, clear?: boolean): void; destroy?(): void; unload?(): void; load?(): void; editor?: unknown }) | null | undefined;

function editorClass(app: App): typeof EditorClass {
	if (EditorClass !== undefined) return EditorClass;
	EditorClass = null;
	try {
		const registry = (app as unknown as { embedRegistry?: { embedByExtension?: { md?: (info: unknown, file: unknown, sub: string) => any } } }).embedRegistry;
		const make = registry?.embedByExtension?.md;
		if (!make) return null;
		const md = make({ app, containerEl: activeDocument.createElement("div"), state: {} }, null, "");
		md.load();
		md.editable = true;
		md.showEditor();
		const proto = Object.getPrototypeOf(Object.getPrototypeOf(md.editMode));
		md.unload();
		EditorClass = proto?.constructor ?? null;
	} catch {
		EditorClass = null;
	}
	return EditorClass;
}

/** Obsidian's own editor in a box, or null when it cannot be made. */
export function liveBox(app: App, file: () => TFile | null): EditBox | null {
	const Base = editorClass(app);
	if (!Base) return null;
	const el = activeDocument.createElement("div");
	el.addClass("opc-smd-live");
	const inputs: (() => void)[] = [];
	let editor: InstanceType<NonNullable<typeof EditorClass>>;
	const owner: Record<string, unknown> = { app, containerEl: el, contentEl: el, onMarkdownScroll: () => {}, getMode: () => "source", getSelection: () => (owner.editor as { getSelection?(): string } | undefined)?.getSelection?.() ?? "" };
	try {
		const Live = class extends (Base as any) {
			onUpdate(update: { docChanged?: boolean }, changed: boolean) {
				super.onUpdate?.(update, changed);
				if (update?.docChanged) inputs.forEach((f) => f());
			}
			updateBottomPadding() {}
			get file() {
				return file();
			}
		};
		Object.defineProperty(owner, "file", { get: file });
		editor = new (Live as any)(app, el, owner);
		owner.editMode = editor;
		owner.editor = editor.editor;
		editor.load?.();
		editor.set("");
	} catch {
		return null;
	}
	const cm = editor.cm;
	if (!cm?.state) return null;
	// The keyboard's own commands (bold, link…) and the mobile toolbar act on this editor while it has the focus.
	// It must be the whole owner (26 Dec: an object without getMode made Obsidian's toolbar fail, in every
	// note opened afterwards), and it is given back as soon as this editor is left.
	const ws = app.workspace as unknown as { activeEditor: unknown };
	let before: unknown = null;
	const release = () => {
		try {
			if (ws.activeEditor === owner) ws.activeEditor = before;
		} catch {
			/* read-only in some versions */
		}
		before = null;
	};
	el.addEventListener("focusin", () => {
		try {
			if (ws.activeEditor === owner) return;
			before = ws.activeEditor;
			ws.activeEditor = owner;
		} catch {
			/* read-only in some versions */
		}
	});
	return {
		el,
		live: true,
		get value() {
			return cm.state.doc.toString();
		},
		set value(v: string) {
			editor.set(v, true);
		},
		get selectionStart() {
			return cm.state.selection.main.from;
		},
		get selectionEnd() {
			return cm.state.selection.main.to;
		},
		setSelectionRange: (a, b) => {
			const n = cm.state.doc.length;
			cm.dispatch({ selection: { anchor: Math.min(a, n), head: Math.min(b, n) } });
		},
		focus: () => cm.focus(),
		hasFocus: () => cm.hasFocus,
		grow: () => {},
		onInput: (cb) => inputs.push(cb),
		destroy: () => {
			release();
			try {
				editor.destroy?.();
				editor.unload?.();
			} catch {
				/* already gone */
			}
			el.remove();
		},
	};
}
