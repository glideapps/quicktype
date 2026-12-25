import type { LucideIcon } from "lucide-react";
import {
	AlertTriangle,
	Check,
	ChevronDown,
	ChevronRight,
	Cloud,
	Code,
	Copy,
	Download,
	ExternalLink,
	Eye,
	EyeOff,
	FileText,
	Folder,
	GitBranch,
	HelpCircle,
	Info,
	MessageCircle,
	Plus,
	SlidersHorizontal,
	Trash2,
	X,
	XCircle,
} from "lucide-react";

const ICONS: Record<string, LucideIcon> = {
	chat: MessageCircle,
	cloud: Cloud,
	close: X,
	"external-link": ExternalLink,
	"git-branch": GitBranch,
	sliders: SlidersHorizontal,
	"eye-open": Eye,
	"eye-off": EyeOff,
	"folder-close": Folder,
	code: Code,
	copy: Copy,
	download: Download,
	plus: Plus,
	trash: Trash2,
	document: FileText,
	help: HelpCircle,
	tick: Check,
	error: XCircle,
	"warning-sign": AlertTriangle,
	"info-sign": Info,
	"chevron-down": ChevronDown,
	"chevron-right": ChevronRight,
};

export type IconName = keyof typeof ICONS | string;

export function Icon({
	icon,
	size = 16,
	className,
}: {
	icon?: IconName;
	size?: number;
	className?: string;
}) {
	if (!icon) {
		return null;
	}
	const Component = ICONS[icon] ?? HelpCircle;
	return (
		<Component
			size={size}
			strokeWidth={1.75}
			className={className}
			aria-hidden="true"
		/>
	);
}
