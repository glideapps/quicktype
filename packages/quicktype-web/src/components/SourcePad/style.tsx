import styled from "styled-components";

import AceEditorBase from "react-ace";

export const AceEditor = styled(AceEditorBase)`
  flex: 1 1 0% !important;
  min-height: 0;
  height: auto !important;
  width: 100% !important;
  border-top: 1px solid var(--color-border);
  background-color: var(--editor-bg) !important;
  color: var(--editor-fg) !important;

  font-family: var(--font-mono);
  font-size: 14px;
  -webkit-font-smoothing: antialiased;

  &.ace_focus {
    outline: none;
  }
`;
