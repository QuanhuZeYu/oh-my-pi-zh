import { afterEach, describe, expect, it } from "bun:test";
import { createHash } from "node:crypto";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { $ } from "bun";

const REPO_ROOT = path.resolve(import.meta.dir, "..", "..");
const INSTALL_PS = path.join(REPO_ROOT, "scripts", "install.ps1");
const TAG = "v17.2.12-zh.test";
const BINARY_LEAF = "omp-zh-windows-x64.exe";
const TARGET_NAME = "omp-zh.exe";

const tempDirs: string[] = [];

afterEach(async () => {
	await Promise.all(tempDirs.splice(0).map(dir => fs.rm(dir, { recursive: true, force: true })));
});

async function hasPowershell(): Promise<boolean> {
	const probe = await $`powershell.exe -NoProfile -NonInteractive -Command "exit 0"`.quiet().nothrow();
	return probe.exitCode === 0;
}

const psAvailable = await hasPowershell();

const HARNESS_PS = `
param(
    [string]$ScriptPath,
    [string]$FixtureDir,
    [string]$InstallDir,
    [string]$HomeDir,
    [string]$Tag,
    [string]$LockTarget,
    [string]$FakeGit,
    [switch]$UseSource,
    [switch]$CompileOnly,
    [switch]$CompileFail,
    [switch]$FakeGitOk,
    [switch]$FakeBun,
    [string]$RepoSkeleton,
    [string]$ExtraPath
)

$ErrorActionPreference = "Stop"

if ($ExtraPath) {
    $env:Path = $ExtraPath + ";" + $env:Path
}

# Native git does not throw on failure; to exercise the installer's
# $LASTEXITCODE checks offline, shadow \`git\` with a fake that fails branch
# clones and always fails checkout (matching the ref-not-found fallback path).
# \`cmd /c exit N\` is used because only native commands set $LASTEXITCODE.
if ($FakeGit) {
    function git {
        param([Parameter(ValueFromRemainingArguments = $true)][string[]]$CmdArgs)
        if ($CmdArgs[0] -eq "clone") {
            if ($CmdArgs -contains "--branch") { cmd /c exit 1; return }
            cmd /c exit 0
            return
        }
        if ($CmdArgs[0] -eq "checkout") { cmd /c exit 1; return }
        if ($CmdArgs[0] -eq "lfs") { cmd /c exit 0; return }
        cmd /c exit 0
    }
}

# Success-path git: the shallow --branch clone still fails (forcing the
# fallback full clone), the full clone materializes $RepoSkeleton's contents
# at the clone destination (which the installer pre-creates, so the copy must
# merge children, not nest the skeleton), and checkout succeeds — so the
# source build steps run.
if ($FakeGitOk) {
    function git {
        param([Parameter(ValueFromRemainingArguments = $true)][string[]]$CmdArgs)
        if ($CmdArgs[0] -eq "clone") {
            if ($CmdArgs -contains "--branch") { cmd /c exit 1; return }
            if (-not (Test-Path -LiteralPath $RepoSkeleton)) { throw "fake git: repo skeleton missing: $RepoSkeleton" }
            Copy-Item -Path (Join-Path $RepoSkeleton "*") -Destination $CmdArgs[-1] -Recurse -Force -ErrorAction Stop
            cmd /c exit 0
            return
        }
        if ($CmdArgs[0] -eq "checkout") { cmd /c exit 0; return }
        if ($CmdArgs[0] -eq "lfs") { cmd /c exit 0; return }
        cmd /c exit 0
    }
}

# Offline bun: reports a sufficient version and makes every build step exit
# 0 without installing or compiling anything.
if ($FakeBun) {
    function bun {
        param([Parameter(ValueFromRemainingArguments = $true)][string[]]$CmdArgs)
        if ($CmdArgs[0] -eq "--version") { Write-Output "1.3.14" }
        cmd /c exit 0
    }
}

if ($CompileOnly -or $CompileFail) {
    $exe = Join-Path $FixtureDir "${BINARY_LEAF}"
    if ($CompileFail) {
        Add-Type -TypeDefinition 'public class InstallSmokeProbe { public static int Main() { System.Console.WriteLine("omp-zh 17.2.12-zh.test"); return 1; } }' -OutputAssembly $exe -ErrorAction Stop
    } else {
        Add-Type -TypeDefinition 'public class InstallSmokeProbe { public static void Main() { System.Console.WriteLine("omp-zh 17.2.12-zh.test"); } }' -OutputAssembly $exe -ErrorAction Stop
    }
    if (-not (Test-Path -LiteralPath $exe)) { throw "smoke exe not produced" }
    exit 0
}

function Invoke-RestMethod {
    param([string]$Uri, [int]$TimeoutSec = 60)
    $jsonPath = Join-Path $FixtureDir "release.json"
    if (-not (Test-Path -LiteralPath $jsonPath)) { throw "fixture missing: $jsonPath" }
    return (Get-Content -LiteralPath $jsonPath -Raw | ConvertFrom-Json)
}

function Invoke-WebRequest {
    param([string]$Uri, [string]$OutFile, [int]$TimeoutSec = 900, [switch]$UseBasicParsing)
    $leaf = $Uri.Substring($Uri.LastIndexOf("/") + 1)
    $src = Join-Path $FixtureDir $leaf
    if (-not (Test-Path -LiteralPath $src)) { throw "fixture missing for $Uri (looking for $src)" }
    Copy-Item -LiteralPath $src -Destination $OutFile -Force -ErrorAction Stop
}

$env:PI_INSTALL_DIR = $InstallDir
$env:USERPROFILE = $HomeDir

$savedUserPath = [Environment]::GetEnvironmentVariable("Path", "User")
$lock = $null
$rc = 0
try {
    if ($LockTarget) {
        $lock = [System.IO.File]::Open($LockTarget, [System.IO.FileMode]::Open, [System.IO.FileAccess]::Read, [System.IO.FileShare]::None)
    }
    if ($UseSource) {
        & $ScriptPath -Source -Ref $Tag
    } else {
        & $ScriptPath -Binary -Ref $Tag
    }
} catch {
    Write-Output "INSTALL-FAILED: $($_.Exception.Message)"
    $rc = 1
} finally {
    if ($lock) { $lock.Close() }
    $currentPath = [Environment]::GetEnvironmentVariable("Path", "User")
    if ($currentPath -ne $savedUserPath) {
        [Environment]::SetEnvironmentVariable("Path", $savedUserPath, "User")
    }
}
exit $rc
`;

interface ReleaseFixture {
	digest: string | null;
	manifest: string | null;
}

function releaseJson(opts: ReleaseFixture): string {
	const binaryAsset: Record<string, unknown> = {
		url: `https://api.github.com/repos/QuanhuZeYu/oh-my-pi-zh/releases/assets/2`,
		id: 2,
		name: BINARY_LEAF,
		label: null,
		uploader: { login: "quanhu", id: 11, type: "User" },
		content_type: "application/octet-stream",
		state: "uploaded",
		size: 111,
		browser_download_url: `https://github.com/QuanhuZeYu/oh-my-pi-zh/releases/download/${TAG}/${BINARY_LEAF}`,
	};
	if (opts.digest !== null) {
		binaryAsset.digest = `sha256:${opts.digest}`;
	}
	const uploader = { login: "quanhu", id: 11, type: "User" };
	const release = {
		url: `https://api.github.com/repos/QuanhuZeYu/oh-my-pi-zh/releases/1`,
		tag_name: TAG,
		name: TAG,
		assets: [
			{
				url: `https://api.github.com/repos/QuanhuZeYu/oh-my-pi-zh/releases/assets/1`,
				id: 1,
				name: "omp-zh-browser-relay-extension.zip",
				label: null,
				uploader,
				content_type: "application/zip",
				state: "uploaded",
				size: 999,
				browser_download_url: `https://github.com/QuanhuZeYu/oh-my-pi-zh/releases/download/${TAG}/omp-zh-browser-relay-extension.zip`,
			},
			binaryAsset,
			{
				url: `https://api.github.com/repos/QuanhuZeYu/oh-my-pi-zh/releases/assets/3`,
				id: 3,
				name: "SHA256SUMS.txt",
				label: null,
				uploader,
				content_type: "text/plain",
				state: "uploaded",
				size: 44,
				browser_download_url: `https://github.com/QuanhuZeYu/oh-my-pi-zh/releases/download/${TAG}/SHA256SUMS.txt`,
			},
		],
	};
	return JSON.stringify(release, null, 2);
}

async function runPowerShell(args: string[]): Promise<{ exitCode: number; stdout: string }> {
	const result = await $`powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass ${args}`.nothrow().quiet();
	return { exitCode: result.exitCode, stdout: result.text() };
}

interface FixtureCtx {
	workDir: string;
	fixtureDir: string;
	installDir: string;
	exeBytes: Buffer;
	harnessPath: string;
}

async function prepareFixture(mode: "ok" | "fail" = "ok"): Promise<FixtureCtx> {
	const workDir = await fs.mkdtemp(path.join(os.tmpdir(), "omp-install-ps-"));
	tempDirs.push(workDir);
	const fixtureDir = path.join(workDir, "fixtures");
	const installDir = path.join(workDir, "install");
	const homeDir = path.join(workDir, "home");
	await Promise.all([
		fs.mkdir(fixtureDir, { recursive: true }),
		fs.mkdir(installDir, { recursive: true }),
		fs.mkdir(homeDir, { recursive: true }),
	]);
	const harnessPath = path.join(workDir, "harness.ps1");
	await fs.writeFile(harnessPath, HARNESS_PS);

	const compile = await runPowerShell([
		"-File",
		harnessPath,
		"-FixtureDir",
		fixtureDir,
		...(mode === "fail" ? ["-CompileFail"] : ["-CompileOnly"]),
	]);
	if (compile.exitCode !== 0) {
		throw new Error(`failed to compile smoke exe: ${compile.stdout}`);
	}
	const exeBytes = await fs.readFile(path.join(fixtureDir, BINARY_LEAF));
	return { workDir, fixtureDir, installDir, exeBytes, harnessPath };
}

async function writeReleaseFixture(fixtureDir: string, opts: ReleaseFixture): Promise<void> {
	await fs.writeFile(path.join(fixtureDir, "release.json"), releaseJson(opts));
	if (opts.manifest !== null) {
		await fs.writeFile(path.join(fixtureDir, "SHA256SUMS.txt"), opts.manifest);
	}
}

async function runInstallPs(
	harnessPath: string,
	installDir: string,
	extraArgs: string[] = [],
): Promise<{
	exitCode: number;
	stdout: string;
}> {
	const homeDir = path.join(path.dirname(harnessPath), "home");
	const fixtureDir = path.join(path.dirname(harnessPath), "fixtures");
	return runPowerShell([
		"-File",
		harnessPath,
		"-ScriptPath",
		INSTALL_PS,
		"-FixtureDir",
		fixtureDir,
		"-InstallDir",
		installDir,
		"-HomeDir",
		homeDir,
		"-Tag",
		TAG,
		...extraArgs,
	]);
}

async function dirEntries(dir: string): Promise<string[]> {
	return (await fs.readdir(dir)).sort();
}

async function userPath(): Promise<string> {
	const result = await runPowerShell(["-Command", "[Environment]::GetEnvironmentVariable('Path','User')"]);
	return result.stdout.trim();
}

describe.skipIf(!psAvailable)("install.ps1 binary mode (Windows PowerShell 5.1, stubbed network)", () => {
	it("downloads to a unique temp file, verifies digest and smoke, then safely replaces the target", async () => {
		const ctx = await prepareFixture();
		const binaryHash = createHash("sha256").update(ctx.exeBytes).digest("hex");
		await writeReleaseFixture(ctx.fixtureDir, { digest: binaryHash, manifest: null });
		const targetPath = path.join(ctx.installDir, TARGET_NAME);
		await fs.writeFile(targetPath, "OLD-PLACEHOLDER");
		const pathBefore = await userPath();

		const result = await runInstallPs(ctx.harnessPath, ctx.installDir);

		expect(result.exitCode).toBe(0);
		expect(await fs.readFile(targetPath)).toEqual(ctx.exeBytes);
		expect(await dirEntries(ctx.installDir)).toEqual([TARGET_NAME]);
		expect(await userPath()).toBe(pathBefore);
	}, 30_000);

	it("aborts on hash mismatch and leaves the old binary untouched", async () => {
		const ctx = await prepareFixture();
		await writeReleaseFixture(ctx.fixtureDir, { digest: "0".repeat(64), manifest: null });
		const targetPath = path.join(ctx.installDir, TARGET_NAME);
		await fs.writeFile(targetPath, "OLD-PLACEHOLDER");

		const result = await runInstallPs(ctx.harnessPath, ctx.installDir);

		expect(result.exitCode).not.toBe(0);
		expect(await fs.readFile(targetPath, "utf8")).toBe("OLD-PLACEHOLDER");
		expect(await dirEntries(ctx.installDir)).toEqual([TARGET_NAME]);
	}, 30_000);

	it("falls back to the unique SHA256SUMS.txt manifest when the asset has no digest", async () => {
		const ctx = await prepareFixture();
		const exeHash = createHash("sha256").update(ctx.exeBytes).digest("hex");
		await writeReleaseFixture(ctx.fixtureDir, { digest: null, manifest: null });
		await fs.writeFile(
			path.join(ctx.fixtureDir, "SHA256SUMS.txt"),
			[`${"a".repeat(64)}  omp-zh-browser-relay-extension.zip`, `${exeHash}  ${BINARY_LEAF}`].join("\n"),
		);

		const result = await runInstallPs(ctx.harnessPath, ctx.installDir);

		expect(result.exitCode).toBe(0);
		expect(await fs.readFile(path.join(ctx.installDir, TARGET_NAME))).toEqual(ctx.exeBytes);
		expect(await dirEntries(ctx.installDir)).toEqual([TARGET_NAME]);
	}, 30_000);

	it("rejects a malformed manifest entry and leaves the old binary untouched", async () => {
		const ctx = await prepareFixture();
		await writeReleaseFixture(ctx.fixtureDir, { digest: null, manifest: null });
		await fs.writeFile(path.join(ctx.fixtureDir, "SHA256SUMS.txt"), `${"A".repeat(64)}  ${BINARY_LEAF}`);
		const targetPath = path.join(ctx.installDir, TARGET_NAME);
		await fs.writeFile(targetPath, "OLD-PLACEHOLDER");

		const result = await runInstallPs(ctx.harnessPath, ctx.installDir);

		expect(result.exitCode).not.toBe(0);
		expect(await fs.readFile(targetPath, "utf8")).toBe("OLD-PLACEHOLDER");
		expect(await dirEntries(ctx.installDir)).toEqual([TARGET_NAME]);
	});

	it("fails cleanly when the target is locked, keeping the old binary and no temp litter", async () => {
		const ctx = await prepareFixture();
		const binaryHash = createHash("sha256").update(ctx.exeBytes).digest("hex");
		await writeReleaseFixture(ctx.fixtureDir, { digest: binaryHash, manifest: null });
		const targetPath = path.join(ctx.installDir, TARGET_NAME);
		await fs.writeFile(targetPath, "OLD-PLACEHOLDER");

		const result = await runInstallPs(ctx.harnessPath, ctx.installDir, ["-LockTarget", targetPath]);

		expect(result.exitCode).not.toBe(0);
		expect(await fs.readFile(targetPath, "utf8")).toBe("OLD-PLACEHOLDER");
		expect(await dirEntries(ctx.installDir)).toEqual([TARGET_NAME]);
	}, 30_000);

	it("rejects a case-mismatched asset name and keeps the old binary", async () => {
		const ctx = await prepareFixture();
		await writeReleaseFixture(ctx.fixtureDir, { digest: "0".repeat(64), manifest: null });
		const releasePath = path.join(ctx.fixtureDir, "release.json");
		const release = JSON.parse(await fs.readFile(releasePath, "utf8"));
		release.assets[1].name = BINARY_LEAF.toUpperCase();
		await fs.writeFile(releasePath, JSON.stringify(release));
		const targetPath = path.join(ctx.installDir, TARGET_NAME);
		await fs.writeFile(targetPath, "OLD-PLACEHOLDER");

		const result = await runInstallPs(ctx.harnessPath, ctx.installDir);

		expect(result.exitCode).not.toBe(0);
		expect(result.stdout).toContain("exactly one asset");
		expect(result.stdout).toContain(BINARY_LEAF);
		expect(await fs.readFile(targetPath, "utf8")).toBe("OLD-PLACEHOLDER");
		expect(await dirEntries(ctx.installDir)).toEqual([TARGET_NAME]);
	}, 30_000);

	it("rejects a case-mismatched checksum manifest entry and keeps the old binary", async () => {
		const ctx = await prepareFixture();
		await writeReleaseFixture(ctx.fixtureDir, { digest: null, manifest: null });
		await fs.writeFile(
			path.join(ctx.fixtureDir, "SHA256SUMS.txt"),
			`${"a".repeat(64)}  ${BINARY_LEAF.toUpperCase()}`,
		);
		const targetPath = path.join(ctx.installDir, TARGET_NAME);
		await fs.writeFile(targetPath, "OLD-PLACEHOLDER");

		const result = await runInstallPs(ctx.harnessPath, ctx.installDir);

		expect(result.exitCode).not.toBe(0);
		expect(result.stdout).toContain("no entry");
		expect(await fs.readFile(targetPath, "utf8")).toBe("OLD-PLACEHOLDER");
		expect(await dirEntries(ctx.installDir)).toEqual([TARGET_NAME]);
	}, 30_000);

	it("aborts when the downloaded binary fails its smoke test, keeping the old binary", async () => {
		const ctx = await prepareFixture("fail");
		const binaryHash = createHash("sha256").update(ctx.exeBytes).digest("hex");
		await writeReleaseFixture(ctx.fixtureDir, { digest: binaryHash, manifest: null });
		const targetPath = path.join(ctx.installDir, TARGET_NAME);
		await fs.writeFile(targetPath, "OLD-PLACEHOLDER");

		const result = await runInstallPs(ctx.harnessPath, ctx.installDir);

		expect(result.exitCode).not.toBe(0);
		expect(result.stdout).toContain("cannot start");
		expect(await fs.readFile(targetPath, "utf8")).toBe("OLD-PLACEHOLDER");
		expect(await dirEntries(ctx.installDir)).toEqual([TARGET_NAME]);
	}, 30_000);

	it("throws a clear error when git checkout of the ref fails after the shallow clone fallback", async () => {
		const ctx = await prepareFixture();
		await writeReleaseFixture(ctx.fixtureDir, { digest: "0".repeat(64), manifest: null });

		const result = await runInstallPs(ctx.harnessPath, ctx.installDir, ["-FakeGit", "1", "-UseSource"]);

		expect(result.exitCode).not.toBe(0);
		expect(result.stdout).toContain("checkout");
		expect(result.stdout).toContain(TAG);
	}, 30_000);

	it("refuses to publish a source build whose only artifact is extensionless dist\\omp-zh, keeping the old target", async () => {
		const ctx = await prepareFixture();
		const skeletonDist = path.join(ctx.workDir, "skeleton", "packages", "coding-agent", "dist");
		await fs.mkdir(skeletonDist, { recursive: true });
		// The fake bun "build" leaves only an extensionless artifact; a
		// Windows install must never publish a binary that was not built as
		// dist\omp-zh.exe and therefore never smoked.
		await fs.writeFile(path.join(skeletonDist, "omp-zh"), "extensionless build artifact");
		const targetPath = path.join(ctx.installDir, TARGET_NAME);
		await fs.writeFile(targetPath, "OLD-PLACEHOLDER");

		const result = await runInstallPs(ctx.harnessPath, ctx.installDir, [
			"-FakeGitOk",
			"-FakeBun",
			"-RepoSkeleton",
			path.join(ctx.workDir, "skeleton"),
			"-UseSource",
		]);

		expect(result.exitCode).not.toBe(0);
		expect(result.stdout).toContain("did not produce dist\\omp-zh.exe");
		expect(await fs.readFile(targetPath, "utf8")).toBe("OLD-PLACEHOLDER");
		expect(await dirEntries(ctx.installDir)).toEqual([TARGET_NAME]);
	}, 30_000);

	it("writes a BOM-less UTF-8 settings.json with shellPath after a successful install", async () => {
		const ctx = await prepareFixture();
		const binaryHash = createHash("sha256").update(ctx.exeBytes).digest("hex");
		await writeReleaseFixture(ctx.fixtureDir, { digest: binaryHash, manifest: null });
		// Find-BashShell falls back to bash.exe on PATH; the fake guarantees
		// the write path runs even where Git Bash is not installed.
		const fakeBinDir = path.join(ctx.workDir, "fake-bin");
		await fs.mkdir(fakeBinDir, { recursive: true });
		await fs.writeFile(path.join(fakeBinDir, "bash.exe"), "dummy");
		const targetPath = path.join(ctx.installDir, TARGET_NAME);
		await fs.writeFile(targetPath, "OLD-PLACEHOLDER");

		const result = await runInstallPs(ctx.harnessPath, ctx.installDir, ["-ExtraPath", fakeBinDir]);

		expect(result.exitCode).toBe(0);
		const settingsPath = path.join(ctx.workDir, "home", ".omp-zh", "agent", "settings.json");
		const bytes = await fs.readFile(settingsPath);
		// Windows PowerShell 5.1's Set-Content -Encoding UTF8 would emit a
		// BOM that strict JSON consumers choke on; the contract is raw UTF-8.
		expect(bytes.subarray(0, 3)).not.toEqual(Buffer.from([0xef, 0xbb, 0xbf]));
		const settings = JSON.parse(bytes.toString("utf8"));
		expect(typeof settings.shellPath).toBe("string");
		expect(settings.shellPath.length).toBeGreaterThan(0);
	}, 30_000);
});
