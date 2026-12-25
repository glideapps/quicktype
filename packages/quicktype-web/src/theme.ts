export type ColorScheme = "light" | "dark";

export function themeFromPrefersDark(prefersDark: boolean): ColorScheme {
	return prefersDark ? "dark" : "light";
}

export function getPreferredTheme(): ColorScheme {
	if (typeof window === "undefined" || window.matchMedia === undefined) {
		return "dark";
	}
	return themeFromPrefersDark(
		window.matchMedia("(prefers-color-scheme: dark)").matches,
	);
}

export function applyTheme(theme: ColorScheme) {
	document.documentElement.dataset.theme = theme;
	document.documentElement.style.colorScheme = theme;
	const meta = document.querySelector('meta[name="theme-color"]');
	if (meta) {
		meta.setAttribute("content", theme === "dark" ? "#0f0f0f" : "#ffffff");
	}
}

export function subscribeTheme(
	listener: (theme: ColorScheme) => void,
): () => void {
	const mq = window.matchMedia("(prefers-color-scheme: dark)");
	const sync = () => {
		const theme = themeFromPrefersDark(mq.matches);
		applyTheme(theme);
		listener(theme);
	};
	sync();
	mq.addEventListener("change", sync);
	return () => mq.removeEventListener("change", sync);
}
