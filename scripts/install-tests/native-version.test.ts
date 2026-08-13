import { describe, expect, it } from "bun:test";
import { nativeVersionFromExports } from "./native-version";

describe("native addon release sentinel", () => {
	it("normalizes the unique version sentinel", () => {
		expect(nativeVersionFromExports(["load", "__piNativesV17_2_6", "other"])).toBe("17.2.6");
		expect(nativeVersionFromExports(["load", "__piNativesV17_2_12_zh_1", "other"])).toBe("17.2.12-zh.1");
	});

	it("rejects missing or ambiguous sentinels", () => {
		expect(nativeVersionFromExports(["load"])).toBeUndefined();
		expect(nativeVersionFromExports(["__piNativesV17_2_6", "__piNativesV17_2_7"])).toBeUndefined();
		expect(nativeVersionFromExports(["__piNativesV17_2_12_zh_0"])).toBeUndefined();
	});
});
