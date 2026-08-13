import { afterEach, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { $ } from "bun";

const repoRoot = path.join(import.meta.dir, "..");
const tempDirs: string[] = [];

afterEach(async () => {
	await Promise.all(tempDirs.splice(0).map(dir => fs.rm(dir, { recursive: true, force: true })));
});

async function hasSh(): Promise<boolean> {
	const probe = await $`sh -c "exit 0"`.quiet().nothrow();
	return probe.exitCode === 0;
}

const shAvailable = await hasSh();

// MSYS sh (Git for Windows, MSYS2) runs POSIX tools over a Windows
// filesystem: a Windows-style dir env var makes mktemp emit `C:\...` paths
// and sha256sum print them backslash-escaped (`\hash *C:\...`), which the
// strict 64-hex check rejects. Pass dirs in POSIX form (/c/...) via cygpath
// so the real sha256sum contract round-trips like on a Linux host.
async function toMsysPath(p: string): Promise<string> {
	if (process.platform !== "win32") {
		return p;
	}
	const probe = await $`sh -c "cygpath -u \"\$1\"" -- ${p}`.quiet().nothrow();
	return probe.exitCode === 0 ? probe.text().trim() : p;
}

async function run(
	command: string[],
	env: NodeJS.ProcessEnv = process.env,
): Promise<{ exitCode: number; stdout: string; stderr: string }> {
	const proc = Bun.spawn(command, {
		cwd: repoRoot,
		env,
		stdout: "pipe",
		stderr: "pipe",
	});
	const [exitCode, stdout, stderr] = await Promise.all([
		proc.exited,
		new Response(proc.stdout).text(),
		new Response(proc.stderr).text(),
	]);
	return { exitCode, stdout, stderr };
}

async function writeExecutable(directory: string, name: string, content: string): Promise<void> {
	const file = path.join(directory, name);
	await Bun.write(file, content);
	await fs.chmod(file, 0o755);
}

describe("musl release artifacts", () => {
	test("builds the requested x64 and arm64 musl asset names with Bun's musl targets", async () => {
		// process.execPath, not "bun": on Windows the PATH entry may be a
		// non-executable shim (e.g. npm's bun.ps1) that Bun.spawn cannot run.
		const result = await run([
			process.execPath,
			"scripts/ci-release-build-binaries.ts",
			"--dry-run",
			"--targets",
			"linux-musl-x64,linux-musl-arm64",
		]);

		expect(result.exitCode, result.stderr).toBe(0);
		expect(result.stdout).toContain(
			"Bun.build target=bun-linux-x64-musl-baseline outfile=packages/coding-agent/binaries/omp-zh-linux-musl-x64",
		);
		expect(result.stdout).toContain(
			"Bun.build target=bun-linux-arm64-musl outfile=packages/coding-agent/binaries/omp-zh-linux-musl-arm64",
		);
	});

	test.skipIf(!shAvailable)("selects the musl asset when the Linux host reports musl", async () => {
		const dir = await fs.mkdtemp(path.join(os.tmpdir(), "omp-musl-install-"));
		tempDirs.push(dir);
		const binDir = path.join(dir, "bin");
		const installDir = path.join(dir, "install");
		const fixturesDir = path.join(dir, "fixtures");
		const downloadsDir = path.join(fixturesDir, "downloads");
		await Promise.all([
			fs.mkdir(binDir, { recursive: true }),
			fs.mkdir(installDir, { recursive: true }),
			fs.mkdir(downloadsDir, { recursive: true }),
		]);

		// The downloaded artifact must be a runnable script: install.sh
		// smokes the temp binary (`--version`) before publishing it.
		const smokeBinary = '#!/bin/sh\necho "omp-zh v1.0.0"\nexit 0\n';
		const digest = createHash("sha256").update(smokeBinary).digest("hex");
		const leaf = "omp-zh-linux-musl-x64";
		const releaseJson = JSON.stringify({
			tag_name: "v1.0.0",
			name: "v1.0.0",
			assets: [
				{
					name: "omp-zh-browser-relay-extension.zip",
					browser_download_url: `https://github.com/QuanhuZeYu/oh-my-pi-zh/releases/download/v1.0.0/omp-zh-browser-relay-extension.zip`,
				},
				{
					name: leaf,
					digest: `sha256:${digest}`,
					browser_download_url: `https://github.com/QuanhuZeYu/oh-my-pi-zh/releases/download/v1.0.0/${leaf}`,
				},
				{
					name: "SHA256SUMS.txt",
					browser_download_url: `https://github.com/QuanhuZeYu/oh-my-pi-zh/releases/download/v1.0.0/SHA256SUMS.txt`,
				},
			],
		});
		await fs.writeFile(path.join(fixturesDir, "release.json"), releaseJson);
		await fs.writeFile(path.join(downloadsDir, leaf), smokeBinary, { mode: 0o755 });

		await writeExecutable(binDir, "uname", '#!/bin/sh\n[ "$1" = "-s" ] && echo Linux || echo x86_64\n');
		await writeExecutable(binDir, "ldd", "#!/bin/sh\necho 'musl libc (x86_64)'\n");
		// Fake curl serves the strict release contract from the fixture dir:
		// release metadata for api.github.com, downloaded bytes by basename
		// for releases/download. The `bun` on PATH is never shadowed here —
		// install.sh uses it (or python3) as its structured JSON parser.
		await writeExecutable(
			binDir,
			"curl",
			`#!/bin/sh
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
`,
		);

		const result = await run(["sh", "scripts/install.sh", "--binary"], {
			...process.env,
			PATH: `${binDir}:${process.env.PATH ?? ""}`,
			HOME: await toMsysPath(dir),
			PI_INSTALL_DIR: await toMsysPath(installDir),
			OMP_FAKE_FIXTURES: await toMsysPath(fixturesDir),
		});

		expect(result.exitCode, result.stderr).toBe(0);
		expect(result.stdout).toContain("Using version: v1.0.0");
		expect(result.stdout).toContain("Downloading omp-zh-linux-musl-x64...");
		expect(await Bun.file(path.join(installDir, "omp-zh")).text()).toBe(smokeBinary);
	});
});
