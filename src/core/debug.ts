/**
 * Debug mode (a global setting, off by default): short messages on screen about what the plugin
 * did with a press, for devices without developer tools (a tablet). Kept in the plugin on purpose,
 * for checking future reports. The same messages always go to the debug log (Diagnostics), with
 * the setting off too: only the messages on screen need the setting.
 */
import { Notice } from "obsidian";
import type { I18nKey, I18nVars, Translate } from "../i18n";
import { logTrace } from "./log";

let on = false;
let translate: Translate | null = null;

export function configureDebug(enabled: boolean, t: Translate): void {
	on = enabled;
	translate = t;
}

/** Whether debug messages are made: always, for the debug log (on screen only in debug mode). */
export function debugMode(): boolean {
	return !!translate;
}

/** Records a debug message in the debug log, and shows it on screen in debug mode. */
export function debugNotice(key: I18nKey, vars?: I18nVars): void {
	if (!translate) return;
	logTrace("debug:", translate(key, vars));
	if (!on) return;
	// Click-through: these sit over the top corner (the bars' buttons) and fade on their own.
	new Notice(translate(key, vars), 5000).containerEl.addClass("opc-debug-notice");
}

/** A translated debug string, for building a message. */
export function debugText(key: I18nKey, vars?: I18nVars): string {
	return translate ? translate(key, vars) : "";
}

/** A short description of an element for debug messages: tag and first classes. */
export function describeElement(el: Element | null): string {
	if (!el) return "—";
	const cls = typeof el.className === "string" ? el.className.trim().split(/\s+/).filter(Boolean).slice(0, 3) : [];
	return el.tagName.toLowerCase() + (cls.length ? "." + cls.join(".") : "");
}
