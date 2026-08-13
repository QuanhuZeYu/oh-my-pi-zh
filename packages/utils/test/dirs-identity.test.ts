import { afterEach, describe, expect, it } from "bun:test";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import {
	__resetDirsFromEnvForTests,
	APP_NAME,
	CONFIG_DIR_NAME,
	getConfigDirName,
	getDocumentConversionCacheDir,
	getProjectAgentDir,
	setAgentDir,
} from "@oh-my-pi/pi-utils/dirs";
import { Snowflake } from "@oh-my-pi/pi-utils/snowflake";

const originalConfigDir = process.env.PI_CONFIG_DIR;
const originalAgentDir = process.env.PI_CODING_AGENT_DIR;
const originalXdgCacheHome = process.env.XDG_CACHE_HOME;

function restoreEnv(key: string, value: string | undefined): void {
	if (value === undefined) delete process.env[key];
	else process.env[key] = value;
}

afterEach(() => {
	restoreEnv("PI_CONFIG_DIR", originalConfigDir);
	restoreEnv("PI_CODING_AGENT_DIR", originalAgentDir);
	restoreEnv("XDG_CACHE_HOME", originalXdgCacheHome);
	__resetDirsFromEnvForTests();
});

describe("omp-zh directory identity", () => {
	it("uses an isolated application and project config name by default", () => {
		delete process.env.PI_CONFIG_DIR;
		__resetDirsFromEnvForTests();

		expect(APP_NAME).toBe("omp-zh");
		expect(CONFIG_DIR_NAME).toBe(".omp-zh");
		expect(getConfigDirName()).toBe(".omp-zh");
		expect(getProjectAgentDir(path.join("tmp", "project"))).toBe(path.join("tmp", "project", ".omp-zh"));
	});

	it("does not adopt an existing official omp XDG cache root", async () => {
		if (process.platform === "win32") return;
		const xdgCacheHome = path.join(os.tmpdir(), "omp-zh-xdg-isolation", Snowflake.next());
		await fs.mkdir(path.join(xdgCacheHome, "omp"), { recursive: true });
		try {
			delete process.env.PI_CONFIG_DIR;
			process.env.XDG_CACHE_HOME = xdgCacheHome;
			const defaultAgentDir = path.join(os.homedir(), CONFIG_DIR_NAME, "agent");
			setAgentDir(defaultAgentDir);

			expect(getDocumentConversionCacheDir()).toBe(path.join(defaultAgentDir, "cache", "document-conversions"));
			expect(getDocumentConversionCacheDir()).not.toContain(path.join(xdgCacheHome, "omp"));
		} finally {
			await fs.rm(xdgCacheHome, { recursive: true, force: true });
		}
	});
});
