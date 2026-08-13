import { describe, expect, test } from "bun:test";
import { bumpVersion, resolveRequestedVersion, validateExplicitVersion } from "./release";

describe("validateExplicitVersion", () => {
	test("rejects malformed versions", () => {
		expect(validateExplicitVersion("999.bad")).toBe(null);
		expect(validateExplicitVersion("17")).toBe(null);
		expect(validateExplicitVersion("17.2")).toBe(null);
		expect(validateExplicitVersion("17.2.8.9")).toBe(null);
		expect(validateExplicitVersion("v17.2.8.9")).toBe(null);
		expect(validateExplicitVersion("abc")).toBe(null);
		expect(validateExplicitVersion("")).toBe(null);
		expect(validateExplicitVersion("v")).toBe(null);
		expect(validateExplicitVersion("17.2.8-")).toBe(null);
	});

	test("rejects leading zeroes in numeric segments", () => {
		expect(validateExplicitVersion("018.0.0")).toBe(null);
		expect(validateExplicitVersion("v018.0.0")).toBe(null);
		expect(validateExplicitVersion("18.00.0")).toBe(null);
		expect(validateExplicitVersion("18.0.00")).toBe(null);
	});

	test("rejects non-fork prerelease suffixes", () => {
		expect(validateExplicitVersion("17.2.8-rc.1")).toBe(null);
		expect(validateExplicitVersion("v17.2.8-beta")).toBe(null);
		expect(validateExplicitVersion("1.0.0-alpha")).toBe(null);
		expect(validateExplicitVersion("1.0.0-alpha.1.2")).toBe(null);
		expect(validateExplicitVersion("1.0.0-0.3.7")).toBe(null);
		expect(validateExplicitVersion("1.0.0-x.7.z.92")).toBe(null);
	});

	test("rejects upstream-style versions without a fork revision", () => {
		expect(validateExplicitVersion("17.2.8")).toBe(null);
		expect(validateExplicitVersion("0.0.0")).toBe(null);
		expect(validateExplicitVersion("1.0.0")).toBe(null);
	});

	test("accepts fork versions and normalizes a leading v", () => {
		expect(validateExplicitVersion("17.2.12-zh.1")).toBe("17.2.12-zh.1");
		expect(validateExplicitVersion("v17.2.12-zh.2")).toBe("17.2.12-zh.2");
		expect(validateExplicitVersion("V17.2.12-zh.1")).toBe(null);
		expect(validateExplicitVersion("17.2.12-zh.0")).toBe(null);
	});
});

describe("bumpVersion", () => {
	test("bumps from the current fork manifest baseline", () => {
		expect(bumpVersion("v17.2.12-zh.1", "patch")).toBe("17.2.13-zh.1");
		expect(bumpVersion("17.2.12-zh.1", "minor")).toBe("17.3.0-zh.1");
		expect(bumpVersion("17.2.12-zh.1", "major")).toBe("18.0.0-zh.1");
	});

	test("uses the manifest only as the first keyword bump base", () => {
		expect(resolveRequestedVersion("patch", null, "17.2.12-zh.1")).toEqual({
			version: "17.2.13-zh.1",
			comparisonTag: "v0.0.0-zh.0",
			bumpBase: "v17.2.12-zh.1",
		});
		expect(resolveRequestedVersion("17.2.12-zh.1", null, "17.2.12-zh.1")).toEqual({
			version: "17.2.12-zh.1",
			comparisonTag: "v0.0.0-zh.0",
			bumpBase: null,
		});
	});
});
