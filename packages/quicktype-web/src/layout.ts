/// Below this width the app stacks into the single-pane mobile layout.
/// Keep in sync with the `max-width: 800px` media queries in the CSS.
export const NARROW_SCREEN_MAX_WIDTH = 800;

/// Below this width the options panel is collapsed by default because
/// there isn't room for three columns.
export const OPTIONS_AUTO_HIDE_MAX_WIDTH = 1100;

export function isNarrowScreen(): boolean {
	return (
		typeof window !== "undefined" &&
		window.innerWidth <= NARROW_SCREEN_MAX_WIDTH
	);
}
