/** The default near-black ink reads as near-white in dark themes (as on the board). */
export function inkColor(color: string, dark: boolean): string {
	return dark && color.toLowerCase() === "#1e1e1e" ? "#e8e8e8" : color;
}
