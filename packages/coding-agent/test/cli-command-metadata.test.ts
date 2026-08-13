import { describe, expect, it, spyOn } from "bun:test";
import { APP_NAME, CONFIG_DIR_NAME } from "@oh-my-pi/pi-utils";
import {
	type CliConfig,
	type CommandCtor,
	type CommandMetadata,
	renderCommandHelp,
	renderRootHelp,
} from "@oh-my-pi/pi-utils/cli";
import { commands } from "../src/cli-commands";

function captureStdout(render: () => void): string {
	const chunks: string[] = [];
	const stdoutSpy = spyOn(process.stdout, "write").mockImplementation(chunk => {
		chunks.push(String(chunk));
		return true;
	});
	try {
		render();
	} finally {
		stdoutSpy.mockRestore();
	}
	return chunks.join("");
}

describe("CLI command help metadata", () => {
	it("renders the same root help as the loaded command classes", async () => {
		const metadata = new Map<string, CommandMetadata>();
		const constructors = new Map<string, CommandCtor>();
		for (const entry of commands) {
			expect(entry.help, `${entry.name} must provide static help metadata`).toBeDefined();
			if (!entry.help) continue;
			metadata.set(entry.name, entry.help);
			constructors.set(entry.name, await entry.load());
		}

		const base = { bin: APP_NAME, version: "test" };
		const metadataConfig: CliConfig<CommandMetadata> = { ...base, commands: metadata };
		const constructorConfig: CliConfig = { ...base, commands: constructors };
		const metadataRoot = captureStdout(() => renderRootHelp(metadataConfig));
		const constructorRoot = captureStdout(() => renderRootHelp(constructorConfig));
		expect(metadataRoot).toBe(constructorRoot);

		const visibleNames = commands.filter(entry => !entry.help?.hidden).map(entry => entry.name);
		const maxNameLength = Math.max(...visibleNames.map(name => name.length));
		for (const name of visibleNames) {
			const Command = constructors.get(name);
			if (!Command) throw new Error(`Missing loaded command: ${name}`);
			const commandOutput = captureStdout(() => renderCommandHelp(APP_NAME, name, Command));
			const description = commandOutput.split("\n", 1)[0];
			expect(metadataRoot).toContain(`  ${name.padEnd(maxNameLength + 2)}${description}`);
		}
	});

	it("renders representative commands and config paths with the fork identity", async () => {
		for (const name of ["agents", "auth-broker", "auth-gateway", "bench", "browser-relay", "token", "usage"]) {
			const entry = commands.find(command => command.name === name);
			if (!entry) throw new Error(`Missing command: ${name}`);
			const Command = await entry.load();
			const output = captureStdout(() => renderCommandHelp(APP_NAME, name, Command));
			expect(output).toContain(`${APP_NAME} ${name}`);
			expect(output).not.toMatch(/^\s*(?:\$\s+)?omp(?:\s|$)/m);
			expect(output).not.toContain("an 'omp' tab group");
			if (name === "agents") {
				expect(output).toContain(CONFIG_DIR_NAME);
				expect(output).not.toContain(".omp/agents");
			}
		}
	});
});
