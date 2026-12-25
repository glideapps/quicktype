import ace from "ace-builds/src-noconflict/ace";

(globalThis as unknown as { ace: typeof ace }).ace = ace;

export default ace;
