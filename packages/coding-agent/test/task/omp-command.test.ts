import { afterEach, describe, expect, it } from "bun:test";
import { resolveOmpCommand } from "../../src/task/omp-command";

const originalArgvEntry = process.argv[1];
const originalSubprocessCmd = Bun.env.PI_SUBPROCESS_CMD;

afterEach(() => {
	process.argv[1] = originalArgvEntry;
	if (originalSubprocessCmd === undefined) {
		delete Bun.env.PI_SUBPROCESS_CMD;
	} else {
		Bun.env.PI_SUBPROCESS_CMD = originalSubprocessCmd;
	}
});

describe("resolveOmpCommand subprocess identity", () => {
	it("uses the explicit PI_SUBPROCESS_CMD when set", () => {
		Bun.env.PI_SUBPROCESS_CMD = "/custom/omp-zh";
		process.argv[1] = "/usr/local/bin/omp-zh";
		expect(resolveOmpCommand()).toEqual({
			cmd: "/custom/omp-zh",
			args: [],
			shell: process.platform === "win32",
		});
	});

	it("re-enters the TS entry when launched from source", () => {
		delete Bun.env.PI_SUBPROCESS_CMD;
		process.argv[1] = "/repo/packages/coding-agent/src/cli.ts";
		expect(resolveOmpCommand()).toEqual({
			cmd: process.execPath,
			args: ["/repo/packages/coding-agent/src/cli.ts"],
			shell: false,
		});
	});

	it("defaults to the fork binary name (omp-zh) with no env override", () => {
		delete Bun.env.PI_SUBPROCESS_CMD;
		process.argv[1] = "/usr/local/bin/omp-zh";
		const expected = process.platform === "win32" ? "omp-zh.exe" : "omp-zh";
		expect(resolveOmpCommand()).toEqual({
			cmd: expected,
			args: [],
			shell: process.platform === "win32",
		});
	});
});
