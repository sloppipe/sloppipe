// Light/dark: follows the system by default. The app-wide default is a UI
// setting (stored in the database); each device can override it with the
// toggle (stored in localStorage).

export type ColorPreference = "light" | "dark" | "system";

const KEY = "sloppipe.theme";
let appDefault: ColorPreference = "system";

export function isPreference(value: unknown): value is ColorPreference {
	return value === "light" || value === "dark" || value === "system";
}

function stored(): ColorPreference | null {
	try {
		const value = localStorage.getItem(KEY);
		return isPreference(value) ? value : null;
	} catch {
		return null;
	}
}

export function setAppDefault(value: ColorPreference) {
	appDefault = value;
	if (typeof window !== "undefined") apply();
}

export function preferenceSnapshot(): ColorPreference {
	if (typeof window === "undefined") return appDefault;
	return stored() ?? appDefault;
}

export const serverPreferenceSnapshot = (): ColorPreference => "system";

function apply() {
	const preference = preferenceSnapshot();
	const dark =
		preference === "dark" ||
		(preference === "system" &&
			window.matchMedia("(prefers-color-scheme: dark)").matches);
	document.documentElement.classList.toggle("dark", dark);
	document.documentElement.style.colorScheme = dark ? "dark" : "light";
}

export function setPreference(value: ColorPreference) {
	try {
		localStorage.setItem(KEY, value);
	} catch {
		/* still applies for this page */
	}
	apply();
	window.dispatchEvent(new Event("color-mode-change"));
}

export function subscribePreference(listener: () => void): () => void {
	const media = window.matchMedia("(prefers-color-scheme: dark)");
	const changed = () => {
		apply();
		listener();
	};
	window.addEventListener("storage", changed);
	window.addEventListener("color-mode-change", changed);
	media.addEventListener("change", changed);
	apply();
	return () => {
		window.removeEventListener("storage", changed);
		window.removeEventListener("color-mode-change", changed);
		media.removeEventListener("change", changed);
	};
}

/** Runs in <head> before paint so there is no light flash in dark mode. */
export function initialColorModeScript(
	defaultPreference: ColorPreference,
): string {
	const fallback = JSON.stringify(
		isPreference(defaultPreference) ? defaultPreference : "system",
	);
	return `(()=>{let v=${fallback};try{const s=localStorage.getItem(${JSON.stringify(KEY)});if(s==='light'||s==='dark'||s==='system')v=s}catch{}const d=v==='dark'||(v==='system'&&matchMedia('(prefers-color-scheme: dark)').matches);document.documentElement.classList.toggle('dark',d);document.documentElement.style.colorScheme=d?'dark':'light'})()`;
}
