import ace from "./ace-global";

import "ace-builds/css/ace.css";
import "ace-builds/css/theme/github.css";
import "ace-builds/css/theme/github_dark.css";
import "ace-builds/src-noconflict/theme-github";
import "ace-builds/src-noconflict/theme-github_dark";
import "ace-builds/src-noconflict/mode-json5";

// Prefer the static CSS imports above. Ace's JS themes also try to inject
// <style> tags; CSP-strict mode skips that so we don't get a double sheet.
ace.config.set("useStrictCSP", true);

export default ace;
