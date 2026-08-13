import { APP_NAME } from "@oh-my-pi/pi-utils";
import packageJson from "../../package.json" with { type: "json" };

export function getOpenRouterHeaders(): Record<string, string> {
	return {
		"User-Agent": `${APP_NAME}/${packageJson.version}`,
		"HTTP-Referer": packageJson.homepage,
		"X-OpenRouter-Title": APP_NAME.toUpperCase(),
		"X-OpenRouter-Categories": "cli-agent",
		"X-OpenRouter-Cache": "true",
		"X-OpenRouter-Cache-TTL": "3600",
	};
}
