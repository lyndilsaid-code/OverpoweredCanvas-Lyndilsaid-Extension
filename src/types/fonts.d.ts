/** A font file, as base64 (see the `.woff2` loader in the builds). */
declare module "*.woff2" {
	const data: string;
	export default data;
}
