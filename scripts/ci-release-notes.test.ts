import { describe, expect, it } from "bun:test";
import { enumerateChangelogVersions, mergePackageSection } from "./ci-release-notes";

const CHANGELOG = `# Changelog

## [Unreleased]

## [17.2.13-zh.1] - 2026-08-13

### Added

- Added the next fork release.

## [17.2.13] - 2026-08-13

### Fixed

- Upstream-only entry.

## [17.2.12-zh.2] - 2026-08-12

### Fixed

- Fixed the second fork revision.

## [17.2.12-zh.1] - 2026-08-12

### Added

- Added the first fork release.
`;

describe("fork release notes", () => {
	it("enumerates complete fork versions and excludes upstream headings", () => {
		expect(enumerateChangelogVersions(CHANGELOG).map(entry => entry.version)).toEqual([
			"17.2.13-zh.1",
			"17.2.12-zh.2",
			"17.2.12-zh.1",
		]);
	});

	it("merges only fork releases in the requested range", () => {
		const merged = mergePackageSection(CHANGELOG, "17.2.12-zh.1", "17.2.13-zh.1");

		expect(merged).toContain("Added the next fork release.");
		expect(merged).toContain("Fixed the second fork revision.");
		expect(merged).not.toContain("Upstream-only entry.");
		expect(merged).not.toContain("Added the first fork release.");
	});

	it("uses exact target matching when no published floor exists", () => {
		const merged = mergePackageSection(CHANGELOG, null, "17.2.12-zh.1");

		expect(merged).toContain("Added the first fork release.");
		expect(merged).not.toContain("Fixed the second fork revision.");
	});
});
