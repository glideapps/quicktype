import classNames from "classnames";
import type { ReactNode } from "react";

import type { IconColor } from "../iconColors";
import { Icon, type IconName } from "./icons";

export type TreeNodeInfo = {
	id: string | number;
	label: ReactNode;
	icon?: IconName;
	iconColor?: IconColor;
	isSelected?: boolean;
	isExpanded?: boolean;
	hasCaret?: boolean;
	childNodes?: TreeNodeInfo[];
};

export function Tree({
	contents,
	onNodeClick,
	onNodeExpand,
	onNodeCollapse,
}: {
	contents: TreeNodeInfo[];
	onNodeClick?: (node: TreeNodeInfo) => void;
	onNodeExpand?: (node: TreeNodeInfo) => void;
	onNodeCollapse?: (node: TreeNodeInfo) => void;
}) {
	return (
		<div className="qt-tree">
			{contents.map((node) => (
				<TreeNode
					key={node.id}
					node={node}
					depth={0}
					onNodeClick={onNodeClick}
					onNodeExpand={onNodeExpand}
					onNodeCollapse={onNodeCollapse}
				/>
			))}
		</div>
	);
}

function TreeNode({
	node,
	depth,
	onNodeClick,
	onNodeExpand,
	onNodeCollapse,
}: {
	node: TreeNodeInfo;
	depth: number;
	onNodeClick?: (node: TreeNodeInfo) => void;
	onNodeExpand?: (node: TreeNodeInfo) => void;
	onNodeCollapse?: (node: TreeNodeInfo) => void;
}) {
	const hasChildren = (node.childNodes?.length ?? 0) > 0;
	return (
		<div>
			<div
				className={classNames("qt-tree-node", {
					"qt-tree-node-selected": node.isSelected,
				})}
				style={{ paddingLeft: 8 + depth * 16 }}
			>
				{node.hasCaret || hasChildren ? (
					<button
						type="button"
						className="qt-tree-caret"
						onClick={(event) => {
							event.stopPropagation();
							if (node.isExpanded) {
								onNodeCollapse?.(node);
							} else {
								onNodeExpand?.(node);
							}
						}}
						aria-label={node.isExpanded ? "Collapse" : "Expand"}
					>
						<Icon
							icon={node.isExpanded ? "chevron-down" : "chevron-right"}
							size={12}
						/>
					</button>
				) : (
					<span className="qt-tree-caret-spacer" />
				)}
				<button
					type="button"
					className="qt-tree-label"
					onClick={() => onNodeClick?.(node)}
				>
					<Icon icon={node.icon} size={14} color={node.iconColor} />
					<span>{node.label}</span>
				</button>
			</div>
			{node.isExpanded
				? node.childNodes?.map((child) => (
						<TreeNode
							key={child.id}
							node={child}
							depth={depth + 1}
							onNodeClick={onNodeClick}
							onNodeExpand={onNodeExpand}
							onNodeCollapse={onNodeCollapse}
						/>
					))
				: null}
		</div>
	);
}
