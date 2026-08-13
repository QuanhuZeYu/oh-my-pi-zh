import { describe, expect, it } from "bun:test";
import { formatChecksums } from "../ci-release-checksums";
import { lookupChecksum, parseAssetDigest, parseChecksumLine, selectBinaryAsset } from "./installer-contract";

describe("parseChecksumLine", () => {
	it("accepts the exact manifest format: <64 lowercase hex>  <basename>", () => {
		expect(parseChecksumLine(`${"a".repeat(64)}  omp-zh-linux-x64`)).toEqual({
			basename: "omp-zh-linux-x64",
			sha256: "a".repeat(64),
		});
	});

	it("rejects wrong-length, uppercase, or single-space hashes", () => {
		expect(parseChecksumLine(`${"a".repeat(63)}  omp-zh-linux-x64`)).toBeNull();
		expect(parseChecksumLine(`${"A".repeat(64)}  omp-zh-linux-x64`)).toBeNull();
		expect(parseChecksumLine(`${"a".repeat(64)} omp-zh-linux-x64`)).toBeNull();
		expect(parseChecksumLine("")).toBeNull();
		expect(parseChecksumLine(`${"a".repeat(64)}  `)).toBeNull();
	});

	it("rejects trailing content after the basename", () => {
		expect(parseChecksumLine(`${"a".repeat(64)}  omp-zh-linux-x64 extra`)).toBeNull();
	});
});

describe("lookupChecksum", () => {
	it("resolves the unique strictly formatted line for the target basename", () => {
		const manifest = [
			`${"a".repeat(64)}  omp-zh-darwin-arm64`,
			`${"b".repeat(64)}  omp-zh-linux-x64`,
			`${"c".repeat(64)}  omp-zh-windows-x64.exe`,
		].join("\n");
		expect(lookupChecksum(manifest, "omp-zh-linux-x64")).toEqual({
			ok: true,
			sha256: "b".repeat(64),
		});
	});

	it("rejects duplicate entries for the target basename", () => {
		const manifest = [`${"b".repeat(64)}  omp-zh-linux-x64`, `${"c".repeat(64)}  omp-zh-linux-x64`].join("\n");
		expect(lookupChecksum(manifest, "omp-zh-linux-x64")).toEqual({
			ok: false,
			reason: "duplicate",
		});
	});

	it("reports malformed when the basename appears without the strict format", () => {
		const malformed = [`${"A".repeat(64)}  omp-zh-linux-x64`, `${"b".repeat(64)}  omp-zh-darwin-arm64`].join("\n");
		expect(lookupChecksum(malformed, "omp-zh-linux-x64")).toEqual({
			ok: false,
			reason: "malformed",
		});
	});

	it("reports missing when the basename never appears", () => {
		const manifest = `${"b".repeat(64)}  omp-zh-darwin-arm64`;
		expect(lookupChecksum(manifest, "omp-zh-linux-x64")).toEqual({
			ok: false,
			reason: "missing",
		});
	});

	it("parses the manifest emitted by the release checksum generator", () => {
		const manifest = formatChecksums([
			{ name: "omp-zh-windows-x64.exe", sha256: "c".repeat(64) },
			{ name: "omp-zh-linux-x64", sha256: "b".repeat(64) },
		]);
		expect(lookupChecksum(manifest, "omp-zh-linux-x64")).toEqual({
			ok: true,
			sha256: "b".repeat(64),
		});
	});

	it("ignores the empty trailing line from a final newline", () => {
		expect(lookupChecksum(`${"b".repeat(64)}  omp-zh-linux-x64\n`, "omp-zh-linux-x64")).toEqual({
			ok: true,
			sha256: "b".repeat(64),
		});
	});
});

describe("parseAssetDigest", () => {
	it("accepts exactly sha256:<64 lowercase hex>", () => {
		expect(parseAssetDigest(`sha256:${"a".repeat(64)}`)).toEqual({
			ok: true,
			sha256: "a".repeat(64),
		});
	});

	it("treats a missing digest as absent", () => {
		expect(parseAssetDigest(null)).toEqual({ ok: false, reason: "absent" });
		expect(parseAssetDigest(undefined)).toEqual({ ok: false, reason: "absent" });
		expect(parseAssetDigest("")).toEqual({ ok: false, reason: "absent" });
	});

	it("rejects malformed digests: wrong scheme, uppercase, short hex", () => {
		expect(parseAssetDigest(`sha512:${"a".repeat(64)}`)).toEqual({
			ok: false,
			reason: "malformed",
		});
		expect(parseAssetDigest(`sha256:${"A".repeat(64)}`)).toEqual({
			ok: false,
			reason: "malformed",
		});
		expect(parseAssetDigest(`sha256:${"a".repeat(63)}`)).toEqual({
			ok: false,
			reason: "malformed",
		});
		expect(parseAssetDigest(42)).toEqual({ ok: false, reason: "malformed" });
	});
});

describe("selectBinaryAsset", () => {
	const baseAsset = (name: string) => ({
		name,
		browser_download_url: `https://example.com/download/${name}`,
	});

	it("selects the unique asset whose name matches the basename", () => {
		expect(
			selectBinaryAsset(
				[
					baseAsset("omp-zh-linux-x64"),
					baseAsset("omp-zh-windows-x64.exe"),
					{ name: "SHA256SUMS.txt", browser_download_url: "u" },
				],
				"omp-zh-linux-x64",
			),
		).toEqual({ ok: true, asset: baseAsset("omp-zh-linux-x64") });
	});

	it("rejects duplicates and non-matching or missing asset lists", () => {
		expect(
			selectBinaryAsset([baseAsset("omp-zh-linux-x64"), baseAsset("omp-zh-linux-x64")], "omp-zh-linux-x64"),
		).toEqual({
			ok: false,
			reason: "duplicate",
		});
		expect(selectBinaryAsset([baseAsset("omp-zh-darwin-arm64")], "omp-zh-linux-x64")).toEqual({
			ok: false,
			reason: "missing",
		});
		expect(selectBinaryAsset(null, "omp-zh-linux-x64")).toEqual({ ok: false, reason: "missing" });
		expect(selectBinaryAsset([], "omp-zh-linux-x64")).toEqual({ ok: false, reason: "missing" });
	});
});
