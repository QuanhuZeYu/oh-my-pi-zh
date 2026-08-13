import { describe, expect, it } from "bun:test";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { extractIds, parseRepo } from "./setup-npm-trust";

describe("setup npm trust fork safety", () => {
	it("keeps pure helpers importable while the CLI is disabled", () => {
		expect(parseRepo("git+https://github.com/QuanhuZeYu/oh-my-pi-zh.git")).toBe("QuanhuZeYu/oh-my-pi-zh");
		expect(extractIds('{"id":"first"}\n{"id":"second"}')).toEqual(["first", "second"]);
	});

	it("hard-stops before invoking npm", async () => {
		const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "omp-npm-trust-"));
		const marker = path.join(tmpDir, "npm-invoked");
		const npmShim = path.join(tmpDir, process.platform === "win32" ? "npm.cmd" : "npm");

		try {
			if (process.platform === "win32") {
				await Bun.write(npmShim, '@echo off\r\n>"%NPM_TOUCH_MARKER%" echo invoked\r\nexit /b 0\r\n');
			} else {
				await Bun.write(npmShim, '#!/bin/sh\nprintf invoked > "$NPM_TOUCH_MARKER"\n');
				await fs.chmod(npmShim, 0o755);
			}

			const proc = Bun.spawn([process.execPath, path.join(import.meta.dir, "setup-npm-trust.ts")], {
				cwd: path.join(import.meta.dir, ".."),
				env: { ...process.env, PATH: tmpDir, NPM_TOUCH_MARKER: marker },
				stdin: "ignore",
				stdout: "pipe",
				stderr: "pipe",
			});
			const [stdout, stderr, exitCode] = await Promise.all([
				new Response(proc.stdout).text(),
				new Response(proc.stderr).text(),
				proc.exited,
			]);

			expect(exitCode).not.toBe(0);
			expect(`${stdout}\n${stderr}`).toContain(
				"npm publishing is disabled until omp-zh has fork-owned package coordinates.",
			);
			expect(await Bun.file(marker).exists()).toBe(false);
		} finally {
			await fs.rm(tmpDir, { recursive: true, force: true });
		}
	});
});
