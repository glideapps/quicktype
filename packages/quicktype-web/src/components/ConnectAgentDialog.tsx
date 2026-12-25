import classNames from "classnames";
import * as React from "react";

import {
	Button,
	Dialog,
	Icon,
	Intent,
	Tab,
	TabList,
	TabPanel,
	Tabs,
} from "../ui";

import * as analytics from "../analytics";
import Toaster from "./Toaster";

import "../styles/ConnectAgentDialog.css";

export const MCP_SERVER_URL = "https://mcp.quicktype.io/mcp";
const MCP_SITE_URL = "https://mcp.quicktype.io";

const CURSOR_INSTALL_URL = `https://cursor.com/en-US/install-mcp?name=quicktype&config=${encodeURIComponent(
	btoa(JSON.stringify({ url: MCP_SERVER_URL })),
)}`;

const CURSOR_CONFIG = JSON.stringify(
	{ mcpServers: { quicktype: { url: MCP_SERVER_URL } } },
	null,
	2,
);

const CLAUDE_CODE_COMMAND = `claude mcp add --transport http quicktype ${MCP_SERVER_URL}`;

function sendEvent(action: string, label?: string) {
	analytics.sendEvent("ConnectAgent", action, label);
}

async function copyText(text: string, what: string) {
	try {
		await navigator.clipboard.writeText(text);
		Toaster.show({
			message: `Copied ${what}`,
			intent: Intent.SUCCESS,
			icon: "tick",
			timeout: 2500,
		});
		sendEvent("copy", what);
	} catch {
		Toaster.show({
			message: "Couldn't copy — select the text and copy it manually.",
			intent: Intent.DANGER,
			icon: "error",
		});
	}
}

function Snippet({
	code,
	label,
	what,
	wrap = false,
}: {
	code: string;
	label?: string;
	what: string;
	/// Wrap long single-line snippets (commands, URLs) instead of scrolling.
	wrap?: boolean;
}) {
	return (
		<div className="qt-snippet">
			{label ? <div className="qt-snippet-label">{label}</div> : null}
			<div className="qt-snippet-box">
				<pre className={classNames("qt-snippet-code", { wrap })}>{code}</pre>
				<Button
					minimal={true}
					icon="copy"
					className="qt-snippet-copy"
					aria-label={`Copy ${what}`}
					onClick={() => copyText(code, what)}
				/>
			</div>
		</div>
	);
}

function Step({ n, children }: { n: number; children: React.ReactNode }) {
	return (
		<li className="qt-step">
			<span className="qt-step-number">{n}</span>
			<div className="qt-step-body">{children}</div>
		</li>
	);
}

export default function ConnectAgentDialog({
	open,
	onClose,
}: {
	open: boolean;
	onClose: () => void;
}) {
	return (
		<Dialog
			open={open}
			onClose={onClose}
			title="connect your agent to quicktype"
			className="connect-agent"
		>
			<p className="connect-agent-intro">
				quicktype lets agents understand data the way humans do: by its shape,
				or type. hand it any amount of JSON and it returns the types, so your
				agent sees the structure without spending context on the data itself.
			</p>

			<Tabs defaultValue="cursor">
				<TabList>
					<Tab value="cursor">Cursor</Tab>
					<Tab value="claude-code">Claude Code</Tab>
					<Tab value="other">other clients</Tab>
				</TabList>

				<TabPanel value="cursor">
					<ol className="qt-steps">
						<Step n={1}>
							<div className="connect-agent-row">
								<span>install with one click, then approve in Cursor.</span>
								<Button
									className="qt-btn-primary"
									icon="external-link"
									onClick={() => {
										sendEvent("open link", "cursor install");
										window.open(CURSOR_INSTALL_URL, "_blank");
									}}
								>
									add to Cursor
								</Button>
							</div>
						</Step>
						<Step n={2}>
							or add it by hand to <code>.cursor/mcp.json</code> in your
							project, or <code>~/.cursor/mcp.json</code> for every project.
							<Snippet code={CURSOR_CONFIG} what="Cursor config" />
						</Step>
					</ol>
				</TabPanel>

				<TabPanel value="claude-code">
					<ol className="qt-steps">
						<Step n={1}>
							run this once in your terminal.
							<Snippet code={CLAUDE_CODE_COMMAND} what="command" wrap={true} />
						</Step>
						<Step n={2}>
							start a new Claude Code session and run <code>/mcp</code> to
							confirm <code>quicktype</code> is connected.
						</Step>
					</ol>
				</TabPanel>

				<TabPanel value="other">
					<ol className="qt-steps">
						<Step n={1}>
							add a remote MCP server (streamable HTTP transport) with this
							URL. no authentication is required.
							<Snippet code={MCP_SERVER_URL} what="server URL" wrap={true} />
						</Step>
					</ol>
				</TabPanel>
			</Tabs>

			<footer className="connect-agent-footer">
				<Icon icon="cloud" size={14} />
				<span>
					hosted at{" "}
					<a
						href={MCP_SITE_URL}
						target="_blank"
						rel="noopener noreferrer"
						onClick={() => sendEvent("open link", MCP_SITE_URL)}
					>
						mcp.quicktype.io
					</a>
				</span>
			</footer>
		</Dialog>
	);
}
