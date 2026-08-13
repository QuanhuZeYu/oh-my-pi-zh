import * as path from "node:path";
import { APP_NAME, getDaemonRuntimeDir } from "@oh-my-pi/pi-utils";

/** Resolve the private runtime directory shared by omp processes in one project directory. */
export { getDaemonRuntimeDir as daemonRuntimeDir };

/** Resolve the Unix socket or Windows named pipe used by one daemon broker scope. */
export function daemonBrokerEndpoint(
	projectDir: string,
	runtimeDir: string,
	platform: NodeJS.Platform = process.platform,
): string {
	if (platform === "win32") {
		const key = Bun.hash.wyhash(path.resolve(projectDir)).toString(16).padStart(16, "0");
		return `\\\\.\\pipe\\${APP_NAME}-daemon-${key}`;
	}
	return path.join(runtimeDir, "broker.sock");
}
