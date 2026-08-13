import { afterEach, describe, expect, it } from "bun:test";
import { createHash } from "node:crypto";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { $ } from "bun";

const REPO_ROOT = path.resolve(import.meta.dir, "..", "..");
const TAG = "v17.2.12-zh.test";
const BINARY_LEAF = "omp-zh-linux-x64";

const tempDirs: string[] = [];

afterEach(async () => {
	await Promise.all(tempDirs.splice(0).map(dir => fs.rm(dir, { recursive: true, force: true })));
});

async function hasSh(): Promise<boolean> {
	const probe = await $`sh -c "exit 0"`.quiet().nothrow();
	return probe.exitCode === 0;
}

const shAvailable = await hasSh();

async function hasJsonParser(): Promise<boolean> {
	const py = await $`sh -c "command -v python3 || command -v python"`.quiet().nothrow();
	if (py.exitCode === 0) return true;
	const js = await $`sh -c "command -v node || command -v bun"`.quiet().nothrow();
	return js.exitCode === 0;
}

const jsonParserAvailable = await hasJsonParser();

const SMOKE_BINARY = `#!/bin/sh
echo "omp-zh 17.2.12-zh.test"
exit 0
`;

const SMOKE_FAIL_BINARY = `#!/bin/sh
echo "omp-zh 17.2.12-zh.test"
exit 1
`;

const DEAD_TOOL = `#!/bin/sh
exit 1
`;

const FAKE_UNAME = `#!/bin/sh
case "$1" in
    -s) echo "Linux" ;;
    -m) echo "x86_64" ;;
    *) echo "Linux" ;;
esac
exit 0
`;

const FAKE_BUN = `#!/bin/sh
case "$1" in
    --version) echo "1.3.14" ;;
    -e) echo "x64" ;;
    *) exit 1 ;;
esac
exit 0
`;

const FAKE_GIT = `#!/bin/sh
case "$1" in
    clone)
        for arg in "$@"; do
            if [ "$arg" = "--branch" ]; then
                echo "fatal: branch not found" >&2
                exit 1
            fi
        done
        exit 0
        ;;
    checkout)
        echo "fatal: ref not found" >&2
        exit 1
        ;;
    lfs)
        exit 0
        ;;
    *)
        exit 0
        ;;
esac
`;

const FAKE_CURL = `#!/bin/sh
out=""
url=""
while [ $# -gt 0 ]; do
    case "$1" in
        -o) out="$2"; shift 2 ;;
        --connect-timeout|--max-time|--speed-limit|--speed-time) shift 2 ;;
        -f|-s|-S|-L|-fsSL) shift ;;
        *) url="$1"; shift ;;
    esac
done
[ -n "$url" ] || { echo "fake curl: no url" >&2; exit 1; }
case "$url" in
    *api.github.com*)
        src="$OMP_FAKE_FIXTURES/release.json"
        ;;
    *releases/download/*)
        leaf="\${url##*/}"
        src="$OMP_FAKE_FIXTURES/downloads/$leaf"
        ;;
    *)
        echo "fake curl: unexpected url: $url" >&2
        exit 1
        ;;
esac
[ -f "$src" ] || { echo "fake curl: missing fixture: $src" >&2; exit 1; }
if [ -n "$out" ]; then
    cat "$src" > "$out"
else
    cat "$src"
fi
exit 0
`;

const TOOL_SCRIPTS: Record<string, string> = {
	curl: FAKE_CURL,
	uname: FAKE_UNAME,
	bun: FAKE_BUN,
	git: FAKE_GIT,
};

interface ReleaseFixture {
	digest: string | null;
	manifest: string | null;
	compact?: boolean;
	smokeFails?: boolean;
	binTools?: string[];
	deadTools?: string[];
	// Override the asset's browser_download_url: undefined keeps the default
	// URL, null omits the field entirely, "" emits an empty string.
	binaryUrl?: string | null;
	sumsUrl?: string | null;
}

const DOWNLOAD_BASE = `https://github.com/QuanhuZeYu/oh-my-pi-zh/releases/download/${TAG}`;

function urlLine(url: string | null | undefined, leaf: string): string {
	if (url === null) {
		return "";
	}
	const value = url === undefined ? `${DOWNLOAD_BASE}/${leaf}` : url;
	return `      "browser_download_url": ${JSON.stringify(value)}`;
}

// Compose the binary asset object; digest and browser_download_url are both
// optional and trail the fixed fields, so when neither is present the size
// line must not dangle a trailing comma.
function binaryAssetEntry(opts: ReleaseFixture): string {
	const fields = [
		`      "url": "https://api.github.com/repos/QuanhuZeYu/oh-my-pi-zh/releases/assets/2",`,
		'      "id": 2,',
		`      "name": "${BINARY_LEAF}",`,
		'      "label": null,',
		'      "uploader": {',
		'        "login": "quanhu",',
		'        "id": 11,',
		'        "type": "User"',
		"      },",
		'      "content_type": "application/octet-stream",',
		'      "state": "uploaded",',
		'      "size": 111,',
	];
	if (opts.digest !== null) {
		fields.push(`      "digest": "sha256:${opts.digest}",`);
	}
	const url = urlLine(opts.binaryUrl, BINARY_LEAF);
	if (url !== "") {
		fields.push(url);
	}
	if (opts.digest === null && opts.binaryUrl === null) {
		fields[fields.length - 1] = fields[fields.length - 1].replace(/,$/, "");
	}
	return fields.join("\n");
}

function sumsAssetEntry(opts: ReleaseFixture): string {
	const fields = [
		'      "url": "https://api.github.com/repos/QuanhuZeYu/oh-my-pi-zh/releases/assets/3",',
		'      "id": 3,',
		'      "name": "SHA256SUMS.txt",',
		'      "label": null,',
		'      "uploader": {',
		'        "login": "quanhu",',
		'        "id": 11,',
		'        "type": "User"',
		"      },",
		'      "content_type": "text/plain",',
		'      "state": "uploaded",',
		'      "size": 44,',
	];
	const url = urlLine(opts.sumsUrl, "SHA256SUMS.txt");
	if (url !== "") {
		fields.push(url);
	}
	if (opts.sumsUrl === null) {
		fields[fields.length - 1] = fields[fields.length - 1].replace(/,$/, "");
	}
	return fields.join("\n");
}

function releaseJson(opts: ReleaseFixture): string {
	const lines = [
		"{",
		'  "url": "https://api.github.com/repos/QuanhuZeYu/oh-my-pi-zh/releases/1",',
		`  "tag_name": "${TAG}",`,
		`  "name": "${TAG}",`,
		'  "assets": [',
		"    {",
		'      "url": "https://api.github.com/repos/QuanhuZeYu/oh-my-pi-zh/releases/assets/1",',
		'      "id": 1,',
		'      "name": "omp-zh-browser-relay-extension.zip",',
		'      "label": null,',
		'      "uploader": {',
		'        "login": "quanhu",',
		'        "id": 11,',
		'        "type": "User"',
		"      },",
		'      "content_type": "application/zip",',
		'      "state": "uploaded",',
		'      "size": 999,',
		`      "browser_download_url": "https://github.com/QuanhuZeYu/oh-my-pi-zh/releases/download/${TAG}/omp-zh-browser-relay-extension.zip"`,
		"    },",
		"    {",
		binaryAssetEntry(opts),
		"    },",
		"    {",
		sumsAssetEntry(opts),
		"    }",
		"  ]",
		"}",
	];
	return `${lines.join("\n")}\n`;
}

function releaseJsonCompact(opts: ReleaseFixture): string {
	const downloadUrl = (leaf: string) => `https://github.com/QuanhuZeYu/oh-my-pi-zh/releases/download/${TAG}/${leaf}`;
	const assets = [
		{
			name: "omp-zh-browser-relay-extension.zip",
			browser_download_url: downloadUrl("omp-zh-browser-relay-extension.zip"),
		},
		{
			name: BINARY_LEAF,
			browser_download_url: downloadUrl(BINARY_LEAF),
			...(opts.digest === null ? {} : { digest: `sha256:${opts.digest}` }),
		},
		{ name: "SHA256SUMS.txt", browser_download_url: downloadUrl("SHA256SUMS.txt") },
	];
	return JSON.stringify({ tag_name: TAG, name: TAG, assets });
}

async function setupFixture(opts: ReleaseFixture): Promise<{
	workDir: string;
	installDir: string;
	binaryContent: Buffer;
}> {
	const workDir = await fs.mkdtemp(path.join(os.tmpdir(), "omp-install-sh-"));
	tempDirs.push(workDir);
	const fixturesDir = path.join(workDir, "fixtures");
	const downloadsDir = path.join(fixturesDir, "downloads");
	const binDir = path.join(workDir, "fake-bin");
	const installDir = path.join(workDir, "install");
	const homeDir = path.join(workDir, "home");
	await Promise.all([
		fs.mkdir(downloadsDir, { recursive: true }),
		fs.mkdir(binDir, { recursive: true }),
		fs.mkdir(installDir, { recursive: true }),
		fs.mkdir(homeDir, { recursive: true }),
	]);

	const binaryContent = Buffer.from(opts.smokeFails ? SMOKE_FAIL_BINARY : SMOKE_BINARY, "utf8");
	const toolWrites = (opts.binTools ?? ["curl", "uname"]).map(tool =>
		fs.writeFile(path.join(binDir, tool), TOOL_SCRIPTS[tool], { mode: 0o755 }),
	);
	const deadWrites = (opts.deadTools ?? []).map(tool =>
		fs.writeFile(path.join(binDir, tool), DEAD_TOOL, { mode: 0o755 }),
	);
	await Promise.all([
		...toolWrites,
		...deadWrites,
		fs.writeFile(path.join(downloadsDir, BINARY_LEAF), binaryContent, { mode: 0o755 }),
		fs.writeFile(path.join(fixturesDir, "release.json"), opts.compact ? releaseJsonCompact(opts) : releaseJson(opts)),
	]);
	if (opts.manifest !== null) {
		await fs.writeFile(path.join(downloadsDir, "SHA256SUMS.txt"), opts.manifest);
	}
	return { workDir, installDir, binaryContent };
}

async function toMsysPath(p: string): Promise<string> {
	if (process.platform !== "win32") {
		return p;
	}
	const probe = await $`sh -c "cygpath -u \"\$1\"" -- ${p}`.quiet().nothrow();
	return probe.exitCode === 0 ? probe.text().trim() : p;
}

async function msysPathFor(extra: string): Promise<string> {
	if (process.platform !== "win32") {
		return `${extra}:${process.env.PATH}`;
	}
	// Git-for-Windows' MSYS sh needs a POSIX-style PATH (/c/..., colon
	// separated); a colon-joined Windows PATH breaks the mount conversion.
	const probe = await $`sh -c "cygpath -p \"\$PATH\""`.quiet().nothrow();
	if (probe.exitCode !== 0) {
		return `${extra}:${process.env.PATH}`;
	}
	const extraPosix = extra.replace(/\\/g, "/").replace(/^([A-Za-z]):/, "/$1");
	return `${extraPosix}:${probe.text().trim()}`;
}

// Absolute executable path for MSYS sh. Bun.spawn resolves argv[0] against
// the *passed* env PATH, which under MSYS is POSIX-form (/c/...) and cannot
// yield a native sh.exe; spawning the resolved absolute path avoids that.
async function shExecutablePath(): Promise<string> {
	const probe = await $`sh -c "command -v sh"`.quiet().nothrow();
	if (probe.exitCode !== 0) {
		return "sh";
	}
	const posix = probe.text().trim();
	if (process.platform !== "win32") {
		return posix;
	}
	const win = await $`sh -c "cygpath -w \"\$1\"" -- ${posix}`.quiet().nothrow();
	return win.exitCode === 0 ? win.text().trim() : "sh";
}

const shExecutable = await shExecutablePath();

async function runInstallSh(
	workDir: string,
	extraArgs: string[] = ["--binary", "--ref", TAG],
): Promise<{ exitCode: number; stdout: string }> {
	const binDir = path.join(workDir, "fake-bin");
	const installDir = path.join(workDir, "install");
	const homeDir = path.join(workDir, "home");
	const fixturesDir = path.join(workDir, "fixtures");
	const env = {
		...process.env,
		HOME: await toMsysPath(homeDir),
		PI_INSTALL_DIR: await toMsysPath(installDir),
		OMP_FAKE_FIXTURES: await toMsysPath(fixturesDir),
		PATH: await msysPathFor(binDir),
	};
	// Bun.spawn, not the `$` shell: Bun's shell prepends its own resolved
	// PATH before the env PATH, burying the fake tools behind the real
	// /usr/bin entries under MSYS and silently disabling the fixture.
	const proc = Bun.spawn([shExecutable, "scripts/install.sh", ...extraArgs], {
		cwd: REPO_ROOT,
		env,
		stdout: "pipe",
		stderr: "pipe",
	});
	const [exitCode, stdout] = await Promise.all([
		proc.exited,
		new Response(proc.stdout).text(),
		new Response(proc.stderr).text(),
	]);
	return { exitCode, stdout };
}

async function dirEntries(dir: string): Promise<string[]> {
	return (await fs.readdir(dir)).sort();
}

describe.skipIf(!shAvailable || !jsonParserAvailable)("install.sh binary mode (POSIX, fake curl)", () => {
	it("passes a syntax check under sh -n", async () => {
		const result = await $`sh -n scripts/install.sh`.cwd(REPO_ROOT).nothrow();
		expect(result.exitCode).toBe(0);
	});

	it("downloads to a temp sibling, verifies hash and smoke, then atomically replaces the target", async () => {
		const binaryHash = createHash("sha256").update(SMOKE_BINARY).digest("hex");
		const { workDir, installDir, binaryContent } = await setupFixture({
			digest: binaryHash,
			manifest: null,
		});
		const target = path.join(installDir, "omp-zh");
		await fs.writeFile(target, "OLD-PLACEHOLDER");

		const { exitCode } = await runInstallSh(workDir);

		expect(exitCode).toBe(0);
		expect(await fs.readFile(target)).toEqual(binaryContent);
		// MSYS chmod does not map to Node's Windows stat bits, so the
		// executable-bit contract is asserted where it is real (POSIX CI).
		if (process.platform !== "win32") {
			await expect(fs.access(target, fs.constants.X_OK)).resolves.toBeUndefined();
			// The installed binary must be world-readable/executable (0755),
			// not the temp file's mktemp-derived 0700.
			expect((await fs.stat(target)).mode & 0o777).toBe(0o755);
		}
		expect(await dirEntries(installDir)).toEqual(["omp-zh"]);
	});

	it("aborts on hash mismatch and leaves the old binary untouched", async () => {
		const { workDir, installDir } = await setupFixture({
			digest: "0".repeat(64),
			manifest: null,
		});
		const target = path.join(installDir, "omp-zh");
		await fs.writeFile(target, "OLD-PLACEHOLDER");

		const { exitCode } = await runInstallSh(workDir);

		expect(exitCode).not.toBe(0);
		expect(await fs.readFile(target, "utf8")).toBe("OLD-PLACEHOLDER");
		expect(await dirEntries(installDir)).toEqual(["omp-zh"]);
	});

	it("falls back to the unique SHA256SUMS.txt manifest when the asset has no digest", async () => {
		const binaryHash = createHash("sha256").update(SMOKE_BINARY).digest("hex");
		const manifest = [`${"a".repeat(64)}  omp-zh-browser-relay-extension.zip`, `${binaryHash}  ${BINARY_LEAF}`].join(
			"\n",
		);
		const { workDir, installDir, binaryContent } = await setupFixture({
			digest: null,
			manifest,
		});

		const { exitCode } = await runInstallSh(workDir);

		expect(exitCode).toBe(0);
		expect(await fs.readFile(path.join(installDir, "omp-zh"))).toEqual(binaryContent);
		expect(await dirEntries(installDir)).toEqual(["omp-zh"]);
	});

	it("rejects a malformed manifest entry and leaves the old binary untouched", async () => {
		const manifest = `${"A".repeat(64)}  ${BINARY_LEAF}`;
		const { workDir, installDir } = await setupFixture({
			digest: null,
			manifest,
		});
		const target = path.join(installDir, "omp-zh");
		await fs.writeFile(target, "OLD-PLACEHOLDER");

		const { exitCode } = await runInstallSh(workDir);

		expect(exitCode).not.toBe(0);
		expect(await fs.readFile(target, "utf8")).toBe("OLD-PLACEHOLDER");
		expect(await dirEntries(installDir)).toEqual(["omp-zh"]);
	});

	it("aborts when the binary asset has no browser_download_url and leaves the old binary untouched", async () => {
		const { workDir, installDir } = await setupFixture({
			digest: null,
			manifest: null,
			binaryUrl: null,
		});
		const target = path.join(installDir, "omp-zh");
		await fs.writeFile(target, "OLD-PLACEHOLDER");

		const { exitCode, stdout } = await runInstallSh(workDir);

		expect(exitCode).not.toBe(0);
		expect(stdout).toContain(`${BINARY_LEAF} has no browser_download_url`);
		expect(await fs.readFile(target, "utf8")).toBe("OLD-PLACEHOLDER");
		expect(await dirEntries(installDir)).toEqual(["omp-zh"]);
	});

	it("aborts when the binary asset carries an empty browser_download_url", async () => {
		const { workDir, installDir } = await setupFixture({
			digest: null,
			manifest: null,
			binaryUrl: "",
		});
		const target = path.join(installDir, "omp-zh");
		await fs.writeFile(target, "OLD-PLACEHOLDER");

		const { exitCode, stdout } = await runInstallSh(workDir);

		expect(exitCode).not.toBe(0);
		expect(stdout).toContain(`${BINARY_LEAF} has no browser_download_url`);
		expect(await fs.readFile(target, "utf8")).toBe("OLD-PLACEHOLDER");
		expect(await dirEntries(installDir)).toEqual(["omp-zh"]);
	});

	it("aborts when the SHA256SUMS.txt asset has no browser_download_url and leaves the old binary untouched", async () => {
		const { workDir, installDir } = await setupFixture({
			digest: null,
			manifest: null,
			sumsUrl: null,
		});
		const target = path.join(installDir, "omp-zh");
		await fs.writeFile(target, "OLD-PLACEHOLDER");

		const { exitCode, stdout } = await runInstallSh(workDir);

		expect(exitCode).not.toBe(0);
		expect(stdout).toContain("SHA256SUMS.txt asset has no browser_download_url");
		expect(await fs.readFile(target, "utf8")).toBe("OLD-PLACEHOLDER");
		expect(await dirEntries(installDir)).toEqual(["omp-zh"]);
	});

	it("aborts when the SHA256SUMS.txt asset carries an empty browser_download_url", async () => {
		const { workDir, installDir } = await setupFixture({
			digest: null,
			manifest: null,
			sumsUrl: "",
		});
		const target = path.join(installDir, "omp-zh");
		await fs.writeFile(target, "OLD-PLACEHOLDER");

		const { exitCode, stdout } = await runInstallSh(workDir);

		expect(exitCode).not.toBe(0);
		expect(stdout).toContain("SHA256SUMS.txt asset has no browser_download_url");
		expect(await fs.readFile(target, "utf8")).toBe("OLD-PLACEHOLDER");
		expect(await dirEntries(installDir)).toEqual(["omp-zh"]);
	});

	it("parses compact single-line release metadata (no GitHub pretty-printing dependency)", async () => {
		const binaryHash = createHash("sha256").update(SMOKE_BINARY).digest("hex");
		const manifest = [`${"a".repeat(64)}  omp-zh-browser-relay-extension.zip`, `${binaryHash}  ${BINARY_LEAF}`].join(
			"\n",
		);
		const { workDir, installDir, binaryContent } = await setupFixture({
			digest: null,
			manifest,
			compact: true,
		});

		const { exitCode } = await runInstallSh(workDir);

		expect(exitCode).toBe(0);
		expect(await fs.readFile(path.join(installDir, "omp-zh"))).toEqual(binaryContent);
		expect(await dirEntries(installDir)).toEqual(["omp-zh"]);
	});

	it("aborts when the downloaded binary fails its smoke test and keeps the old target", async () => {
		const failBinaryHash = createHash("sha256").update(SMOKE_FAIL_BINARY).digest("hex");
		const { workDir, installDir } = await setupFixture({
			digest: failBinaryHash,
			manifest: null,
			smokeFails: true,
		});
		const target = path.join(installDir, "omp-zh");
		await fs.writeFile(target, "OLD-PLACEHOLDER");

		const { exitCode, stdout } = await runInstallSh(workDir);

		expect(exitCode).not.toBe(0);
		expect(stdout).toContain("cannot start");
		expect(await fs.readFile(target, "utf8")).toBe("OLD-PLACEHOLDER");
		expect(await dirEntries(installDir)).toEqual(["omp-zh"]);
	});

	it("reports a clear error when the ref cannot be checked out after the shallow clone fallback", async () => {
		const { workDir } = await setupFixture({
			digest: null,
			manifest: null,
			binTools: ["curl", "uname", "bun", "git"],
		});

		const { exitCode, stdout } = await runInstallSh(workDir, ["--source", "--ref", TAG]);

		expect(exitCode).not.toBe(0);
		expect(stdout).toContain("Could not find ref");
		expect(stdout).toContain(TAG);
	});

	it("fails with a clear dependency message when no structured JSON parser is available", async () => {
		const { workDir } = await setupFixture({
			digest: null,
			manifest: null,
			deadTools: ["python3", "python", "node", "bun"],
		});

		const { exitCode, stdout } = await runInstallSh(workDir);

		expect(exitCode).not.toBe(0);
		expect(stdout).toContain("No JSON parser available");
	});
});
