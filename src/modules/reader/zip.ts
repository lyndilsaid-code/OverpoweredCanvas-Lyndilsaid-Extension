/**
 * A small ZIP reader for EPUB files (Lyndilsaid Extension): the central directory, then each
 * entry stored or deflated. Inflating uses the platform's DecompressionStream ("deflate-raw"),
 * so nothing is bundled for it (iPad: iOS 16.4 and later).
 */

export interface ZipEntry {
	name: string;
	method: number;
	compressedSize: number;
	size: number;
	/** Where the entry's local header starts. */
	offset: number;
}

export class ZipArchive {
	readonly entries = new Map<string, ZipEntry>();
	private readonly view: DataView;

	constructor(private readonly data: Uint8Array) {
		this.view = new DataView(data.buffer, data.byteOffset, data.byteLength);
		this.readDirectory();
	}

	private readDirectory(): void {
		const v = this.view;
		// The end of central directory record: its signature, searched from the end (a comment may follow it).
		let end = -1;
		for (let i = this.data.length - 22; i >= Math.max(0, this.data.length - 22 - 0xffff); i--) {
			if (v.getUint32(i, true) === 0x06054b50) {
				end = i;
				break;
			}
		}
		if (end < 0) throw new Error("Not a ZIP file");
		const count = v.getUint16(end + 10, true);
		let p = v.getUint32(end + 16, true);
		const decoder = new TextDecoder();
		for (let i = 0; i < count && p + 46 <= this.data.length; i++) {
			if (v.getUint32(p, true) !== 0x02014b50) break;
			const method = v.getUint16(p + 10, true);
			const compressedSize = v.getUint32(p + 20, true);
			const size = v.getUint32(p + 24, true);
			const nameLen = v.getUint16(p + 28, true);
			const extraLen = v.getUint16(p + 30, true);
			const commentLen = v.getUint16(p + 32, true);
			const offset = v.getUint32(p + 42, true);
			const name = decoder.decode(this.data.subarray(p + 46, p + 46 + nameLen));
			this.entries.set(name, { name, method, compressedSize, size, offset });
			p += 46 + nameLen + extraLen + commentLen;
		}
	}

	has(name: string): boolean {
		return this.entries.has(name);
	}

	/** The entry's bytes (null when there is none, or it uses a method other than store or deflate). */
	async read(name: string): Promise<Uint8Array | null> {
		const e = this.entries.get(name) ?? this.entries.get(decodeURIComponent(name));
		if (!e) return null;
		const v = this.view;
		if (v.getUint32(e.offset, true) !== 0x04034b50) return null;
		const start = e.offset + 30 + v.getUint16(e.offset + 26, true) + v.getUint16(e.offset + 28, true);
		const raw = this.data.subarray(start, start + e.compressedSize);
		if (e.method === 0) return raw;
		if (e.method !== 8) return null;
		const stream = new Blob([raw as unknown as ArrayBuffer]).stream().pipeThrough(new DecompressionStream("deflate-raw" as CompressionFormat));
		return new Uint8Array(await new Response(stream).arrayBuffer());
	}

	async text(name: string): Promise<string | null> {
		const bytes = await this.read(name);
		return bytes ? new TextDecoder().decode(bytes) : null;
	}
}
