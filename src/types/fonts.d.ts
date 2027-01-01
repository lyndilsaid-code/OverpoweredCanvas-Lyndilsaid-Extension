/** A font file, as base64 (see the `.woff2` loader in the builds). */
declare module "*.woff2" {
	const data: string;
	export default data;
}

/** The small network that reads the signs of formulas (see ink-words/math-signs.ts), as base64. */
declare module "*.bin" {
	const data: string;
	export default data;
}
