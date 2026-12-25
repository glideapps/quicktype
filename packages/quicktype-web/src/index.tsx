import "./ace-setup";
import * as lodash from "lodash";
import { createRoot } from "react-dom/client";
import { Provider } from "react-redux";
import type { Store } from "redux";
import App from "./components/App";
import * as analytics from "./analytics";
import { configureStore } from "./store";
import "@fontsource-variable/inter-tight";
import "./styles/index.css";
import { subscribeTheme } from "./theme";
import type { RootState } from "./types";
import { TooltipProvider } from "./ui";

function render(store: Store<RootState>) {
	const root = createRoot(document.getElementById("root") as HTMLElement);
	root.render(
		<TooltipProvider>
			<Provider store={store}>
				<App store={store} />
			</Provider>
		</TooltipProvider>,
	);
}

async function main() {
	lodash.templateSettings.interpolate = /{{([\s\S]+?)}}/g;
	analytics.initialize();

	(window as any).embedded = (() => {
		try {
			return window.self !== window.top;
		} catch (e) {
			return true;
		}
	})();

	const store = configureStore({});

	subscribeTheme(() => undefined);

	render(store);
}

main();
