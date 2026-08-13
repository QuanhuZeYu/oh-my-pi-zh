import { EN_MESSAGES, type MessageCatalog, type MessageKey } from "./catalogs/en";
import { ZH_CN_MESSAGES } from "./catalogs/zh-CN";

export const SUPPORTED_LOCALES = ["en", "zh-CN"] as const;
export type Locale = (typeof SUPPORTED_LOCALES)[number];

export const DEFAULT_LOCALE: Locale = "zh-CN";

const zhCnCatalog: Partial<MessageCatalog> = ZH_CN_MESSAGES;
let currentLocale: Locale = DEFAULT_LOCALE;
let localeRevision = 0;

type MessageArgs<K extends MessageKey> = MessageCatalog[K] extends (...args: infer A) => string ? A : [];

export function getLocale(): Locale {
	return currentLocale;
}

export function getLocaleRevision(): number {
	return localeRevision;
}

export function setLocale(value: unknown): Locale {
	const next: Locale = value === "en" ? "en" : DEFAULT_LOCALE;
	if (next !== currentLocale) {
		currentLocale = next;
		localeRevision++;
	}
	return currentLocale;
}

export function t<K extends MessageKey>(key: K, ...args: MessageArgs<K>): string {
	const localized = currentLocale === "zh-CN" ? zhCnCatalog[key] : undefined;
	const message = localized ?? EN_MESSAGES[key];
	if (typeof message === "function") {
		const formatter = message as (...values: MessageArgs<K>) => string;
		return formatter(...args);
	}
	return message as string;
}

/** Reset process-global locale state between tests. */
export function resetI18nForTest(): void {
	currentLocale = DEFAULT_LOCALE;
	localeRevision++;
}
