import type { LucideIcon } from "lucide-react";
import {
	Check,
	ChevronDown,
	ChevronRight,
	CircleQuestionMark,
	CircleX,
	Cloud,
	Code,
	Copy,
	Download,
	ExternalLink,
	Eye,
	EyeOff,
	FileText,
	FolderOpen,
	Info,
	Plug,
	Plus,
	Settings2,
	Share2,
	Spline,
	Trash2,
	TriangleAlert,
	X,
} from "lucide-react";

import { cssColor, type IconColor } from "../iconColors";

const ICONS: Record<string, LucideIcon> = {
	cloud: Cloud,
	close: X,
	"external-link": ExternalLink,
	share: Share2,
	sliders: Settings2,
	"eye-open": Eye,
	"eye-off": EyeOff,
	"folder-open": FolderOpen,
	code: Code,
	copy: Copy,
	download: Download,
	plug: Plug,
	plus: Plus,
	threads: Spline,
	trash: Trash2,
	document: FileText,
	help: CircleQuestionMark,
	tick: Check,
	error: CircleX,
	"warning-sign": TriangleAlert,
	"info-sign": Info,
	"chevron-down": ChevronDown,
	"chevron-right": ChevronRight,
};

/// Lucide has no brand icons, so this is GitHub's own mark from Octicons.
const GitHubMark = ({
	size,
	className,
}: {
	size: number;
	className?: string;
}) => (
	<svg
		width={size}
		height={size}
		viewBox="0 0 16 16"
		fill="currentColor"
		className={className}
		aria-hidden="true"
	>
		<path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0016 8c0-4.42-3.58-8-8-8z" />
	</svg>
);

export type IconName = keyof typeof ICONS | string;

export function Icon({
	icon,
	size = 16,
	className,
	color,
}: {
	icon?: IconName;
	size?: number;
	className?: string;
	/// Defaults to the color of the surrounding text.
	color?: IconColor;
}) {
	if (!icon) {
		return null;
	}
	if (icon === "github") {
		return <GitHubMark size={size} className={className} />;
	}
	const Component = ICONS[icon] ?? CircleQuestionMark;
	return (
		<Component
			size={size}
			strokeWidth={1.5}
			className={className}
			style={color && { color: cssColor(color) }}
			aria-hidden="true"
		/>
	);
}
