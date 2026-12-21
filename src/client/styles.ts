import { STYLE_ID } from './constants'

// === 3. Styles ===
const CSS = `
.dsh-persona-panel {
  display: flex;
  flex-direction: column;
  gap: 10px;
  width: 100%;
  height: 100%;
  min-width: 0;
  min-height: 0;
  padding: 10px 12px 12px;
  box-sizing: border-box;
  background: transparent;
}
.dsh-persona-panel-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex: none;
  height: 40px;
  padding: 0 10px;
  border-radius: 14px;
  background: rgba(18, 20, 26, 0.56);
  backdrop-filter: blur(18px) saturate(135%);
  -webkit-backdrop-filter: blur(18px) saturate(135%);
  box-shadow: inset 0 0 0 1px rgba(255, 255, 255, 0.12), 0 8px 24px rgba(0, 0, 0, 0.18);
}
.dsh-persona-panel-tabs,
.dsh-persona-panel-actions {
  display: flex;
  align-items: center;
  gap: 4px;
  min-width: 0;
}
.dsh-persona-panel-tab,
.dsh-persona-panel-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 26px;
  padding: 0 10px;
  border: 0;
  border-radius: 999px;
  background: transparent;
  color: rgba(224, 229, 238, 0.76);
  font-size: 12px;
  font-weight: 500;
  line-height: 1;
  text-decoration: none;
  cursor: pointer;
  white-space: nowrap;
  transition: background-color 140ms ease, color 140ms ease;
}
.dsh-persona-panel-tab:hover,
.dsh-persona-panel-btn:hover {
  background: rgba(255, 255, 255, 0.1);
  color: rgba(241, 243, 247, 0.94);
}
.dsh-persona-panel-tab[aria-pressed="true"] {
  background: rgba(255, 255, 255, 0.16);
  color: rgba(245, 247, 252, 0.98);
}
.dsh-persona-telemetry {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex: none;
  min-height: 28px;
  padding: 0 11px;
  border-radius: 11px;
  background: rgba(15, 17, 23, 0.62);
  backdrop-filter: blur(18px) saturate(140%);
  -webkit-backdrop-filter: blur(18px) saturate(140%);
  box-shadow: inset 0 0 0 1px rgba(255, 255, 255, 0.09);
  color: rgba(224, 229, 238, 0.8);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
  overflow: hidden;
}
.dsh-persona-tel-group {
  display: flex;
  align-items: center;
  gap: 7px;
  min-width: 0;
  white-space: nowrap;
}
.dsh-persona-tel-dot {
  flex: none;
  width: 6px;
  height: 6px;
  border-radius: 999px;
  background: rgba(132, 224, 168, 0.78);
}
@keyframes dsh-persona-tel-pulse {
  0%, 100% { opacity: 1; transform: scale(1); }
  50% { opacity: 0.45; transform: scale(0.82); }
}
.dsh-persona-tel-dot[data-live="true"] {
  background: rgba(114, 196, 255, 0.96);
  box-shadow: 0 0 8px rgba(114, 196, 255, 0.72);
  animation: dsh-persona-tel-pulse 1.2s ease-in-out infinite;
}
.dsh-persona-tel-model {
  font-family: ui-monospace, "SF Mono", Menlo, Consolas, monospace;
  font-size: 11px;
  color: rgba(242, 245, 252, 0.94);
  overflow: hidden;
  text-overflow: ellipsis;
  max-width: 220px;
}
.dsh-persona-tel-sep {
  flex: none;
  width: 1px;
  height: 10px;
  background: rgba(255, 255, 255, 0.14);
}
.dsh-persona-tel-metric {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  color: rgba(214, 221, 234, 0.78);
}
.dsh-persona-tel-metric strong {
  font-weight: 600;
  color: rgba(244, 247, 252, 0.95);
}
.dsh-persona-tel-metric[data-accent="speed"] strong {
  color: rgba(138, 212, 255, 0.98);
}
.dsh-persona-tel-metric[data-accent="live"] strong {
  color: rgba(154, 218, 255, 0.98);
}
.dsh-persona-tel-ctx {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  cursor: default;
}
.dsh-persona-tel-bar {
  width: 44px;
  height: 4px;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.12);
  overflow: hidden;
}
.dsh-persona-tel-bar-fill {
  height: 100%;
  border-radius: 999px;
  background: rgba(116, 198, 255, 0.9);
  transition: width 260ms ease;
}
.dsh-persona-tel-bar-fill[data-level="warn"] {
  background: rgba(247, 194, 92, 0.92);
}
.dsh-persona-tel-bar-fill[data-level="high"] {
  background: rgba(248, 128, 128, 0.94);
}
.dsh-persona-panel-split {
  display: flex;
  flex: 1 1 auto;
  min-width: 0;
  min-height: 0;
  gap: 0;
}
.dsh-persona-panel-stage {
  position: relative;
  flex: 1 1 auto;
  min-width: 240px;
  min-height: 0;
  border-radius: 16px;
  overflow: hidden;
  background: transparent;
}
.dsh-persona-panel-frame {
  display: block;
  width: 100%;
  height: 100%;
  border: 0;
  background: transparent;
  color-scheme: dark;
}
.dsh-persona-panel-frame[data-dragging="true"] {
  pointer-events: none;
}
.dsh-persona-splitter {
  flex: none;
  width: 10px;
  cursor: col-resize;
  display: flex;
  align-items: center;
  justify-content: center;
  user-select: none;
}
.dsh-persona-splitter::after {
  content: '';
  width: 3px;
  height: 36px;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.16);
  transition: background-color 140ms ease, height 140ms ease;
}
.dsh-persona-splitter:hover::after {
  background: rgba(126, 192, 255, 0.65);
  height: 54px;
}
.dsh-persona-preview {
  display: flex;
  flex-direction: column;
  flex: none;
  min-width: 260px;
  min-height: 0;
  border-radius: 16px;
  overflow: hidden;
  background: rgba(18, 20, 26, 0.62);
  backdrop-filter: blur(20px) saturate(140%);
  -webkit-backdrop-filter: blur(20px) saturate(140%);
  box-shadow: inset 0 0 0 1px rgba(255, 255, 255, 0.12), 0 10px 30px rgba(0, 0, 0, 0.24);
  color: rgba(241, 243, 247, 0.92);
}
.dsh-persona-preview-tabs {
  display: flex;
  align-items: center;
  gap: 3px;
  padding: 6px 8px 0;
  overflow-x: auto;
  border-bottom: 1px solid rgba(255, 255, 255, 0.08);
  flex: none;
}
.dsh-persona-preview-tab {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  max-width: 170px;
  height: 26px;
  padding: 0 8px;
  border: 0;
  border-radius: 8px 8px 0 0;
  background: transparent;
  color: rgba(206, 213, 226, 0.65);
  font-size: 11px;
  cursor: pointer;
  white-space: nowrap;
}
.dsh-persona-preview-tab[data-active="true"] {
  background: rgba(255, 255, 255, 0.1);
  color: rgba(246, 248, 252, 0.96);
}
.dsh-persona-preview-tab-name {
  overflow: hidden;
  text-overflow: ellipsis;
}
.dsh-persona-preview-tab-x {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 15px;
  height: 15px;
  border-radius: 4px;
  opacity: 0.6;
}
.dsh-persona-preview-tab-x:hover {
  opacity: 1;
  background: rgba(255, 255, 255, 0.14);
}
.dsh-persona-preview-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 8px 12px;
  border-bottom: 1px solid rgba(255, 255, 255, 0.08);
  flex: none;
  min-width: 0;
}
.dsh-persona-preview-meta {
  display: flex;
  flex-direction: column;
  min-width: 0;
  gap: 1px;
}
.dsh-persona-preview-title {
  font-size: 13px;
  font-weight: 600;
  color: rgba(245, 247, 252, 0.96);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.dsh-persona-preview-path {
  font-size: 10px;
  color: rgba(206, 213, 226, 0.56);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.dsh-persona-preview-tools {
  display: flex;
  align-items: center;
  gap: 4px;
  flex: none;
}
.dsh-persona-preview-btn {
  height: 24px;
  padding: 0 8px;
  border: 0;
  border-radius: 7px;
  background: rgba(255, 255, 255, 0.07);
  color: rgba(230, 235, 244, 0.82);
  font-size: 11px;
  cursor: pointer;
  white-space: nowrap;
}
.dsh-persona-preview-btn:hover {
  background: rgba(255, 255, 255, 0.14);
  color: rgba(248, 250, 255, 0.98);
}
.dsh-persona-preview-btn[aria-pressed="true"] {
  background: rgba(126, 192, 255, 0.22);
  color: rgba(176, 220, 255, 0.98);
}
.dsh-persona-preview-body {
  flex: 1 1 auto;
  min-height: 0;
  overflow: auto;
  padding: 14px 16px;
  box-sizing: border-box;
}
.dsh-persona-preview-state {
  display: flex;
  align-items: center;
  justify-content: center;
  height: 100%;
  color: rgba(206, 213, 226, 0.65);
  font-size: 12px;
  text-align: center;
  padding: 16px;
}
.dsh-persona-preview-img {
  display: block;
  max-width: 100%;
  max-height: 100%;
  margin: auto;
  border-radius: 10px;
}
.dsh-persona-dir {
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.dsh-persona-dir-row {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  padding: 6px 8px;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: rgba(236, 240, 248, 0.9);
  font-size: 12px;
  text-align: left;
  cursor: pointer;
}
.dsh-persona-dir-row:hover {
  background: rgba(255, 255, 255, 0.08);
}
.dsh-persona-dir-kind {
  flex: none;
  font-size: 11px;
  color: rgba(206, 213, 226, 0.55);
}
.dsh-persona-code {
  margin: 0;
  font-family: ui-monospace, "SF Mono", Menlo, Consolas, monospace;
  font-size: 12px;
  line-height: 1.55;
  color: rgba(236, 240, 248, 0.9);
  tab-size: 2;
}
.dsh-persona-code-line {
  display: flex;
  gap: 12px;
  padding: 0 6px;
  border-radius: 4px;
}
.dsh-persona-code-line[data-hl="true"] {
  background: rgba(126, 192, 255, 0.18);
  box-shadow: inset 2px 0 0 rgba(126, 192, 255, 0.9);
}
.dsh-persona-code-ln {
  flex: none;
  width: 36px;
  text-align: right;
  color: rgba(206, 213, 226, 0.4);
  user-select: none;
}
.dsh-persona-code-txt {
  flex: 1 1 auto;
  white-space: pre;
}
.dsh-persona-md {
  font-size: 13px;
  line-height: 1.68;
  color: rgba(236, 240, 248, 0.9);
  word-break: break-word;
}
.dsh-persona-md h1,.dsh-persona-md h2,.dsh-persona-md h3,.dsh-persona-md h4 {
  margin: 14px 0 8px;
  color: rgba(248, 250, 255, 0.97);
  font-weight: 600;
  line-height: 1.35;
}
.dsh-persona-md h1 { font-size: 20px; padding-bottom: 6px; border-bottom: 1px solid rgba(255,255,255,0.1); }
.dsh-persona-md h2 { font-size: 16px; }
.dsh-persona-md h3 { font-size: 14px; }
.dsh-persona-md p { margin: 8px 0; }
.dsh-persona-md ul,.dsh-persona-md ol { margin: 8px 0; padding-left: 20px; }
.dsh-persona-md li { margin: 3px 0; }
.dsh-persona-md blockquote {
  margin: 8px 0;
  padding: 4px 12px;
  border-left: 3px solid rgba(126, 192, 255, 0.55);
  background: rgba(255, 255, 255, 0.04);
  color: rgba(220, 226, 236, 0.82);
  border-radius: 0 6px 6px 0;
}
.dsh-persona-md pre {
  margin: 10px 0;
  padding: 10px 12px;
  border-radius: 10px;
  background: rgba(10, 12, 16, 0.56);
  overflow-x: auto;
  font-family: ui-monospace, "SF Mono", Menlo, Consolas, monospace;
  font-size: 12px;
  line-height: 1.5;
}
.dsh-persona-md code {
  padding: 1px 5px;
  border-radius: 4px;
  background: rgba(255, 255, 255, 0.09);
  font-family: ui-monospace, "SF Mono", Menlo, Consolas, monospace;
  font-size: 12px;
}
.dsh-persona-md pre code { padding: 0; background: transparent; }
.dsh-persona-md table { width: 100%; border-collapse: collapse; margin: 10px 0; font-size: 12px; }
.dsh-persona-md th,.dsh-persona-md td { padding: 6px 8px; border: 1px solid rgba(255,255,255,0.12); text-align: left; }
.dsh-persona-md th { background: rgba(255,255,255,0.06); font-weight: 600; }
.dsh-persona-md hr { border: 0; border-top: 1px solid rgba(255,255,255,0.12); margin: 14px 0; }
.dsh-persona-md a { color: rgba(140, 204, 255, 0.96); text-decoration: none; }
.dsh-persona-md a:hover { text-decoration: underline; }
.dsh-persona-panel-loading {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 100%;
  height: 100%;
  color: rgba(224, 229, 238, 0.72);
  font-size: 13px;
}
.dsh-persona-offline {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 100%;
  height: 100%;
  padding: 24px;
  box-sizing: border-box;
}
.dsh-persona-offline-card {
  max-width: 440px;
  padding: 22px 24px;
  border-radius: 16px;
  background: rgba(18, 20, 26, 0.72);
  backdrop-filter: blur(22px) saturate(140%);
  -webkit-backdrop-filter: blur(22px) saturate(140%);
  box-shadow: inset 0 0 0 1px rgba(255, 255, 255, 0.12), 0 16px 40px rgba(0, 0, 0, 0.34);
  color: rgba(238, 242, 248, 0.92);
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.dsh-persona-offline-title {
  font-size: 15px;
  font-weight: 600;
  color: rgba(246, 248, 252, 0.98);
}
.dsh-persona-offline-desc {
  font-size: 12px;
  line-height: 1.6;
  color: rgba(214, 221, 234, 0.74);
}
.dsh-persona-offline-meta {
  padding: 7px 10px;
  border-radius: 9px;
  background: rgba(255, 255, 255, 0.05);
  font-family: ui-monospace, "SF Mono", Menlo, Consolas, monospace;
  font-size: 11px;
  color: rgba(196, 210, 232, 0.84);
}
.dsh-persona-offline-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-top: 4px;
}
.dsh-persona-offline-btn {
  height: 30px;
  padding: 0 13px;
  border: 0;
  border-radius: 9px;
  background: rgba(255, 255, 255, 0.1);
  color: rgba(244, 247, 252, 0.94);
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
}
.dsh-persona-offline-btn[data-primary="true"] {
  background: rgba(126, 192, 255, 0.24);
  color: rgba(196, 230, 255, 0.98);
}
.dsh-persona-offline-btn:hover {
  background: rgba(255, 255, 255, 0.16);
}

/* Unified single-scroll multi-source workspace sidebar */
.dsh-unified-ws {
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
  flex: 1 1 auto;
  width: 100%;
  padding: 2px 8px 8px;
  box-sizing: border-box;
  gap: 6px;
}
.dsh-unified-ws-filter {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 2px;
  flex: none;
  padding: 2px;
  border-radius: 10px;
  background: rgba(255, 255, 255, 0.06);
  box-shadow: inset 0 0 0 1px rgba(255, 255, 255, 0.08);
}
.dsh-unified-ws-pill {
  height: 24px;
  padding: 0 4px;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: rgba(224, 229, 238, 0.68);
  font-size: 11px;
  font-weight: 500;
  cursor: pointer;
  white-space: nowrap;
  transition: background-color 120ms ease, color 120ms ease;
}
.dsh-unified-ws-pill:hover {
  color: rgba(241, 243, 247, 0.92);
}
.dsh-unified-ws-pill[aria-pressed="true"] {
  background: rgba(255, 255, 255, 0.15);
  color: rgba(245, 247, 252, 0.98);
}
.dsh-unified-ws-search {
  flex: none;
  width: 100%;
  box-sizing: border-box;
  height: 28px;
  padding: 0 9px;
  border: 1px solid rgba(255, 255, 255, 0.1);
  border-radius: 8px;
  background: rgba(18, 20, 26, 0.42);
  color: rgba(241, 243, 247, 0.92);
  font-size: 12px;
  outline: none;
}
.dsh-unified-ws-search::placeholder {
  color: rgba(206, 213, 226, 0.48);
}
.dsh-unified-ws-search:focus {
  border-color: rgba(126, 192, 255, 0.55);
}
.dsh-unified-ws-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  flex: none;
  padding: 0 4px;
  color: rgba(206, 213, 226, 0.62);
  font-size: 11px;
  font-weight: 500;
}
.dsh-unified-ws-actions {
  display: inline-flex;
  align-items: center;
  gap: 2px;
}
.dsh-unified-ws-iconbtn {
  border: 0;
  background: transparent;
  color: inherit;
  font-size: 13px;
  line-height: 1;
  cursor: pointer;
  padding: 3px 6px;
  border-radius: 6px;
}
.dsh-unified-ws-iconbtn:hover {
  background: rgba(255, 255, 255, 0.1);
  color: rgba(241, 243, 247, 0.95);
}
.dsh-unified-ws-iconbtn:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}
.dsh-unified-ws-persona-btn {
  color: rgba(164, 212, 255, 0.88);
}
.dsh-unified-ws-scroll {
  flex: 1 1 auto;
  min-height: 0;
  overflow-y: auto;
  overflow-x: hidden;
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding-right: 2px;
}
.dsh-unified-ws-row {
  display: flex;
  align-items: center;
  gap: 6px;
  width: 100%;
  min-width: 0;
  padding: 6px 7px;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: rgba(235, 239, 246, 0.88);
  font-size: 12px;
  text-align: left;
  cursor: pointer;
  transition: background-color 120ms ease, color 120ms ease, opacity 120ms ease;
}
.dsh-unified-ws-row[data-offline="true"] {
  opacity: 0.62;
}
.dsh-unified-ws-row:hover {
  opacity: 1;
  background: rgba(255, 255, 255, 0.08);
  color: rgba(248, 250, 255, 0.98);
}
.dsh-unified-ws-row[data-active="true"] {
  opacity: 1;
  background: rgba(255, 255, 255, 0.14);
  color: rgba(248, 250, 255, 0.98);
}
.dsh-unified-ws-pinned {
  flex: none;
  background: rgba(255, 255, 255, 0.06);
  box-shadow: inset 0 0 0 1px rgba(255, 255, 255, 0.09);
  margin-bottom: 2px;
}
.dsh-unified-ws-badge {
  flex: none;
  padding: 1px 5px;
  border-radius: 5px;
  font-size: 10px;
  font-weight: 600;
  line-height: 14px;
  letter-spacing: 0.01em;
  background: color-mix(in srgb, var(--engine-color, #94a3b8) 18%, transparent);
  color: var(--engine-color, rgba(226, 232, 240, 0.94));
}
.dsh-unified-ws-badge[data-source="persona"] {
  --engine-color: #fbbf24;
  background: rgba(251, 191, 36, 0.18);
  color: rgba(253, 224, 130, 0.96);
}
.dsh-unified-ws-badge[data-source="dsh"] {
  --engine-color: #60a5fa;
  background: rgba(103, 216, 148, 0.18);
  color: rgba(142, 232, 178, 0.96);
}
.dsh-unified-ws-badge[data-source="agy"] {
  --engine-color: #5eead4;
  background: rgba(100, 202, 217, 0.18);
  color: rgba(140, 224, 238, 0.96);
}
.dsh-unified-ws-badge[data-source="codex"] {
  --engine-color: #a78bfa;
  background: rgba(163, 154, 255, 0.2);
  color: rgba(196, 190, 255, 0.96);
}
.dsh-unified-ws-badge[data-source="claude"] {
  --engine-color: #f97316;
  background: rgba(242, 168, 114, 0.2);
  color: rgba(252, 200, 158, 0.96);
}
@keyframes dsh-unified-ws-spin {
  to {
transform: rotate(360deg);
  }
}
.dsh-unified-ws-spinner {
  flex: none;
  width: 11px;
  height: 11px;
  box-sizing: border-box;
  border-radius: 999px;
  border: 1.5px solid rgba(126, 192, 255, 0.25);
  border-top-color: rgba(140, 210, 255, 0.96);
  animation: dsh-unified-ws-spin 0.8s linear infinite;
}
.dsh-unified-ws-row-main {
  flex: 1 1 auto;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 1px;
}
.dsh-unified-ws-row-title {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  line-height: 16px;
}
.dsh-unified-ws-row-sub {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: rgba(206, 213, 226, 0.5);
  font-size: 10px;
  line-height: 13px;
}
.dsh-unified-ws-row-time {
  flex: none;
  color: rgba(206, 213, 226, 0.52);
  font-size: 10px;
  font-variant-numeric: tabular-nums;
  align-self: flex-start;
  margin-top: 2px;
}
.dsh-unified-ws-empty,
.dsh-unified-ws-notice {
  padding: 8px 6px;
  color: rgba(206, 213, 226, 0.52);
  font-size: 11px;
}
.dsh-unified-ws-toast {
  flex: none;
  padding: 5px 8px;
  border-radius: 8px;
  background: rgba(248, 128, 128, 0.16);
  box-shadow: inset 0 0 0 1px rgba(248, 128, 128, 0.34);
  color: rgba(255, 212, 212, 0.94);
  font-size: 11px;
  line-height: 1.4;
}
.dsh-unified-ws-iconbtn[aria-pressed="true"] {
  background: rgba(126, 192, 255, 0.2);
  color: rgba(176, 220, 255, 0.98);
}
.dsh-unified-ws-archcount {
  margin-left: 2px;
  font-size: 10px;
  opacity: 0.78;
}
.dsh-unified-ws-row-wrap {
  position: relative;
  display: flex;
  align-items: center;
  min-width: 0;
}
.dsh-unified-ws-row-wrap:hover .dsh-unified-ws-row-time {
  opacity: 0;
}
.dsh-unified-ws-row-arch {
  position: absolute;
  right: 5px;
  top: 50%;
  transform: translateY(-50%);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  border: 0;
  border-radius: 6px;
  background: rgba(20, 22, 29, 0.86);
  box-shadow: inset 0 0 0 1px rgba(255, 255, 255, 0.14);
  color: rgba(226, 232, 242, 0.85);
  font-size: 11px;
  cursor: pointer;
  opacity: 0;
  pointer-events: none;
  transition: opacity 120ms ease, background-color 120ms ease, color 120ms ease;
}
.dsh-unified-ws-row-wrap:hover .dsh-unified-ws-row-arch,
.dsh-unified-ws-row-arch:focus-visible {
  opacity: 1;
  pointer-events: auto;
}
.dsh-unified-ws-row-arch:hover {
  background: rgba(126, 192, 255, 0.24);
  color: rgba(245, 248, 255, 0.98);
}
.dsh-unified-ws-row-actions {
  position: absolute;
  right: 5px;
  top: 50%;
  transform: translateY(-50%);
  display: inline-flex;
  align-items: center;
  gap: 3px;
  opacity: 0;
  pointer-events: none;
  transition: opacity 120ms ease;
}
.dsh-unified-ws-row-wrap:hover .dsh-unified-ws-row-actions,
.dsh-unified-ws-row-actions:focus-within {
  opacity: 1;
  pointer-events: auto;
}
.dsh-unified-ws-row-actbtn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  border: 0;
  border-radius: 6px;
  background: rgba(20, 22, 29, 0.88);
  box-shadow: inset 0 0 0 1px rgba(255, 255, 255, 0.14);
  color: rgba(226, 232, 242, 0.88);
  font-size: 11px;
  cursor: pointer;
  transition: background-color 120ms ease, color 120ms ease;
}
.dsh-unified-ws-row-actbtn:hover {
  background: rgba(126, 192, 255, 0.26);
  color: rgba(245, 248, 255, 0.98);
}
.dsh-unified-ws-row-actbtn[data-tone="promote"]:hover {
  background: rgba(168, 130, 255, 0.28);
  color: rgba(235, 222, 255, 0.98);
}

/* Attention Dispatch Console (v0.10.0) */
.dsh-att-mode-tabs {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 4px;
  padding: 3px;
  border-radius: 10px;
  background: rgba(16, 18, 24, 0.44);
  box-shadow: inset 0 0 0 1px rgba(255, 255, 255, 0.08);
  flex: none;
}
.dsh-att-mode-btn {
  border: 0;
  border-radius: 7px;
  background: transparent;
  color: rgba(226, 232, 242, 0.72);
  font-size: 11px;
  font-weight: 500;
  padding: 4px 6px;
  cursor: pointer;
  transition: background-color 120ms ease, color 120ms ease;
}
.dsh-att-mode-btn[aria-pressed="true"] {
  background: rgba(255, 255, 255, 0.12);
  color: rgba(246, 248, 252, 0.96);
}
.dsh-att-hero {
  display: flex;
  flex-direction: column;
  gap: 7px;
  padding: 9px 10px;
  border-radius: 12px;
  background: linear-gradient(135deg, rgba(126, 192, 255, 0.12), rgba(168, 130, 255, 0.1));
  box-shadow: inset 0 0 0 1px rgba(255, 255, 255, 0.12);
  flex: none;
}
.dsh-att-hero-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}
.dsh-att-hero-brand {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  font-weight: 600;
  color: rgba(244, 247, 252, 0.95);
  min-width: 0;
}
.dsh-att-dot {
  width: 7px;
  height: 7px;
  border-radius: 999px;
  flex: none;
  background: rgba(154, 166, 184, 0.7);
}
.dsh-att-dot[data-state="online"] {
  background: #4ade80;
  box-shadow: 0 0 8px rgba(74, 222, 128, 0.55);
}
.dsh-att-dot[data-state="stale"] {
  background: #fbbf24;
  box-shadow: 0 0 8px rgba(251, 191, 36, 0.45);
}
.dsh-att-dot[data-state="offline"] {
  background: #f87171;
}
.dsh-att-hero-status {
  font-size: 10px;
  font-weight: 500;
  padding: 1px 6px;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.08);
  color: rgba(226, 232, 242, 0.8);
}
.dsh-att-hero-stats {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}
.dsh-att-hero-chips {
  display: flex;
  align-items: center;
  gap: 5px;
  flex-wrap: wrap;
}
.dsh-att-chip {
  font-size: 10px;
  padding: 2px 6px;
  border-radius: 999px;
  background: rgba(16, 18, 24, 0.48);
  box-shadow: inset 0 0 0 1px rgba(255, 255, 255, 0.1);
  color: rgba(226, 232, 242, 0.85);
}
.dsh-att-chip[data-alert="true"] {
  background: rgba(248, 113, 113, 0.2);
  box-shadow: inset 0 0 0 1px rgba(248, 113, 113, 0.45);
  color: #fecaca;
  font-weight: 600;
}
.dsh-att-hero-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  border: 0;
  border-radius: 8px;
  padding: 4px 8px;
  background: rgba(255, 255, 255, 0.14);
  color: rgba(248, 250, 255, 0.96);
  font-size: 11px;
  font-weight: 500;
  cursor: pointer;
  flex: none;
  transition: background-color 120ms ease;
}
.dsh-att-hero-btn:hover {
  background: rgba(126, 192, 255, 0.28);
}
.dsh-att-section {
  display: flex;
  flex-direction: column;
  gap: 4px;
  margin-bottom: 8px;
}
.dsh-att-sec-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  padding: 2px 4px;
  font-size: 11px;
  font-weight: 600;
  color: rgba(214, 222, 236, 0.78);
  letter-spacing: 0.01em;
}
.dsh-att-sec-head-btn {
  display: flex;
  align-items: center;
  justify-content: space-between;
  width: 100%;
  border: 0;
  background: transparent;
  padding: 2px 4px;
  font-size: 11px;
  font-weight: 600;
  color: rgba(214, 222, 236, 0.78);
  cursor: pointer;
}
.dsh-att-sec-head-btn:hover {
  color: rgba(244, 247, 252, 0.96);
}
.dsh-att-sec-badge {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 16px;
  height: 16px;
  padding: 0 5px;
  border-radius: 999px;
  font-size: 10px;
  font-weight: 600;
  background: rgba(255, 255, 255, 0.1);
  color: rgba(226, 232, 242, 0.85);
}
.dsh-att-sec-badge[data-alert="true"] {
  background: rgba(239, 68, 68, 0.88);
  color: #fff;
  box-shadow: 0 0 8px rgba(239, 68, 68, 0.45);
}
.dsh-att-needs-row {
  border-left: 2px solid rgba(248, 113, 113, 0.82);
  background: rgba(248, 113, 113, 0.08);
}
.dsh-att-needs-row:hover {
  background: rgba(248, 113, 113, 0.16);
}
.dsh-att-progress {
  width: 100%;
  height: 3px;
  margin-top: 3px;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.09);
  overflow: hidden;
}
.dsh-att-progress-fill {
  height: 100%;
  border-radius: 999px;
  background: linear-gradient(90deg, rgba(126, 192, 255, 0.9), rgba(168, 130, 255, 0.9));
}
.dsh-att-ws-group {
  display: flex;
  flex-direction: column;
  gap: 2px;
  margin-bottom: 6px;
}
.dsh-att-ws-folder {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 3px 6px;
  font-size: 11px;
  font-weight: 600;
  color: rgba(196, 212, 236, 0.82);
}
.dsh-att-expand-btn {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 100%;
  margin-top: 2px;
  padding: 5px 8px;
  border: 0;
  border-radius: 8px;
  background: rgba(255, 255, 255, 0.055);
  box-shadow: inset 0 0 0 1px rgba(255, 255, 255, 0.08);
  color: rgba(204, 216, 236, 0.86);
  font-size: 11px;
  font-weight: 500;
  cursor: pointer;
  transition: background-color 120ms ease, color 120ms ease;
}
.dsh-att-expand-btn:hover {
  background: rgba(126, 192, 255, 0.16);
  color: rgba(246, 249, 255, 0.98);
}

/* Native Glass Command Home (v0.11.0, Compact-first / Container-first) */
.dsh-home-shell {
  width: 100%;
  height: 100%;
  min-width: 0;
  min-height: 0;
  overflow-y: auto;
  overflow-x: hidden;
  background: transparent;
  box-sizing: border-box;
  container-type: inline-size;
  container-name: dsh-home;
  color: rgba(244, 247, 252, 0.94);
  font-variant-numeric: tabular-nums;
}
.dsh-home-shell[data-standalone="false"] {
  padding: 2px;
}
.dsh-home-inner {
  width: 100%;
  max-width: 1240px;
  margin: 0 auto;
  padding: 14px 14px 28px;
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  gap: 12px;
  min-width: 0;
}
.dsh-home-shell[data-standalone="false"] .dsh-home-inner {
  max-width: none;
  padding: 10px 10px 16px;
  gap: 10px;
}
.dsh-home-glass {
  border-radius: 16px;
  background: rgba(255, 255, 255, 0.06);
  backdrop-filter: blur(22px) saturate(145%);
  -webkit-backdrop-filter: blur(22px) saturate(145%);
  border: 1px solid rgba(255, 255, 255, 0.13);
  box-shadow: 0 10px 30px rgba(0, 0, 0, 0.14), inset 0 1px 0 rgba(255, 255, 255, 0.12);
  min-width: 0;
  box-sizing: border-box;
}
.dsh-home-topbar {
  display: flex;
  flex-direction: column;
  align-items: stretch;
  gap: 10px;
  padding: 12px 14px;
}
.dsh-home-topbar-left {
  display: flex;
  align-items: center;
  gap: 8px 10px;
  flex-wrap: wrap;
  min-width: 0;
}
.dsh-home-greeting {
  font-size: 15px;
  font-weight: 600;
  letter-spacing: -0.01em;
  color: rgba(250, 252, 255, 0.98);
  white-space: nowrap;
}
.dsh-home-health-pills {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
  min-width: 0;
}
.dsh-home-health-pill {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 3.5px 9px;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.07);
  border: 1px solid rgba(255, 255, 255, 0.1);
  color: rgba(232, 238, 248, 0.9);
  font-size: 11px;
  line-height: 1.2;
  max-width: 100%;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.dsh-home-topbar-right {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  min-width: 0;
}
.dsh-home-launch-form {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  min-width: 0;
}
.dsh-home-launch-input {
  flex: 1 1 0;
  min-width: 0;
  height: 35px;
  border: 1px solid rgba(255, 255, 255, 0.14);
  border-radius: 10px;
  padding: 0 11px;
  background: rgba(255, 255, 255, 0.07);
  color: rgba(248, 250, 255, 0.96);
  font-size: 12.5px;
  outline: none;
  box-sizing: border-box;
  transition: border-color 140ms ease, background-color 140ms ease;
}
.dsh-home-launch-input::placeholder {
  color: rgba(214, 224, 240, 0.56);
}
.dsh-home-launch-input:focus {
  border-color: rgba(142, 198, 255, 0.55);
  background: rgba(255, 255, 255, 0.11);
}
.dsh-home-launch-btn {
  flex: 0 0 auto;
  height: 35px;
  padding: 0 13px;
  border: 1px solid rgba(186, 214, 255, 0.34);
  border-radius: 10px;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
  background: linear-gradient(135deg, rgba(126, 192, 255, 0.34), rgba(168, 130, 255, 0.36));
  color: rgba(250, 252, 255, 0.98);
  white-space: nowrap;
  transition: filter 120ms ease;
}
.dsh-home-launch-btn:hover:not(:disabled) {
  filter: brightness(1.12);
}
.dsh-home-launch-btn:disabled {
  opacity: 0.6;
  cursor: default;
}
.dsh-home-feedback {
  padding: 6px 12px;
  border-radius: 10px;
  background: rgba(126, 192, 255, 0.16);
  border: 1px solid rgba(154, 206, 255, 0.3);
  color: rgba(244, 248, 255, 0.96);
  font-size: 12px;
  align-self: flex-start;
  max-width: 100%;
  box-sizing: border-box;
}
.dsh-home-columns {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 12px;
  align-items: start;
  min-width: 0;
}
.dsh-home-panel {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 13px 14px;
  min-width: 0;
}
.dsh-home-panel[data-alert="true"] {
  background: linear-gradient(180deg, rgba(248, 113, 113, 0.11), rgba(255, 255, 255, 0.055));
  border-color: rgba(248, 113, 113, 0.32);
}
.dsh-home-panel-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  min-width: 0;
}
.dsh-home-panel-title {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  font-size: 13.5px;
  font-weight: 600;
  color: rgba(248, 250, 255, 0.96);
  min-width: 0;
}
.dsh-home-panel-dot {
  width: 8px;
  height: 8px;
  border-radius: 999px;
  flex: none;
}
.dsh-home-panel-dot[data-tone="alert"] {
  background: #f87171;
  box-shadow: 0 0 10px rgba(248, 113, 113, 0.7);
}
.dsh-home-panel-dot[data-tone="active"] {
  background: #7ec0ff;
  box-shadow: 0 0 10px rgba(126, 192, 255, 0.65);
}
.dsh-home-panel-dot[data-tone="done"] {
  background: #6ee7b7;
  box-shadow: 0 0 10px rgba(110, 231, 183, 0.55);
}
.dsh-home-stack {
  display: flex;
  flex-direction: column;
  gap: 7px;
  min-width: 0;
}
.dsh-home-right-col {
  display: flex;
  flex-direction: column;
  gap: 12px;
  min-width: 0;
}
.dsh-home-empty-clean {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 8px;
  padding: 22px 14px;
  border-radius: 13px;
  background: rgba(255, 255, 255, 0.035);
  border: 1px dashed rgba(255, 255, 255, 0.12);
  color: rgba(214, 224, 240, 0.72);
  font-size: 12.5px;
  text-align: center;
}
.dsh-home-empty-check {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 26px;
  height: 26px;
  border-radius: 999px;
  background: rgba(110, 231, 183, 0.16);
  border: 1px solid rgba(110, 231, 183, 0.34);
  color: #6ee7b7;
  font-size: 13px;
  font-weight: 700;
}
.dsh-home-needs-card {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 10px 12px;
  border-radius: 12px;
  background: rgba(255, 255, 255, 0.06);
  border: 1px solid rgba(255, 255, 255, 0.1);
  border-left: 3px solid rgba(248, 113, 113, 0.85);
  min-width: 0;
  transition: background-color 140ms ease, border-color 140ms ease;
}
.dsh-home-needs-card:hover {
  background: rgba(255, 255, 255, 0.1);
  border-color: rgba(248, 113, 113, 0.42);
}
.dsh-home-item-main {
  display: flex;
  flex-direction: column;
  gap: 3px;
  min-width: 0;
  flex: 1 1 0;
}
.dsh-home-item-top {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}
.dsh-home-item-title {
  font-size: 12.5px;
  font-weight: 600;
  color: rgba(246, 248, 253, 0.96);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  min-width: 0;
}
.dsh-home-item-sub {
  font-size: 11.5px;
  color: rgba(206, 216, 232, 0.74);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  min-width: 0;
}
.dsh-home-item-time {
  font-size: 11px;
  color: rgba(196, 206, 224, 0.62);
  flex: none;
}
.dsh-home-action-btn {
  flex: 0 0 auto;
  border: 1px solid rgba(248, 113, 113, 0.38);
  border-radius: 9px;
  padding: 5px 10px;
  background: rgba(248, 113, 113, 0.2);
  color: rgba(255, 246, 246, 0.98);
  font-size: 11.5px;
  font-weight: 600;
  cursor: pointer;
  white-space: nowrap;
  transition: background-color 120ms ease;
}
.dsh-home-action-btn:hover {
  background: rgba(248, 113, 113, 0.34);
}
.dsh-home-task-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  width: 100%;
  box-sizing: border-box;
  border: 1px solid rgba(255, 255, 255, 0.085);
  border-radius: 11px;
  padding: 9px 11px;
  text-align: left;
  background: rgba(255, 255, 255, 0.05);
  color: rgba(242, 246, 252, 0.94);
  cursor: pointer;
  min-width: 0;
  transition: background-color 130ms ease, border-color 130ms ease;
}
.dsh-home-task-row:hover {
  background: rgba(126, 192, 255, 0.14);
  border-color: rgba(126, 192, 255, 0.32);
}
.dsh-home-task-meta {
  display: flex;
  align-items: center;
  gap: 6px;
  flex: 0 0 auto;
}
.dsh-home-delivery-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 9px 11px;
  border-radius: 11px;
  background: rgba(255, 255, 255, 0.045);
  border: 1px solid rgba(255, 255, 255, 0.08);
  min-width: 0;
  transition: background-color 120ms ease;
}
.dsh-home-delivery-row:hover {
  background: rgba(255, 255, 255, 0.085);
}
.dsh-home-delivery-click {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
  flex: 1 1 0;
  border: 0;
  padding: 0;
  background: transparent;
  text-align: left;
  color: inherit;
  cursor: pointer;
}
.dsh-home-quote-btn {
  flex: 0 0 auto;
  border: 1px solid rgba(255, 255, 255, 0.14);
  border-radius: 8px;
  padding: 5px 9px;
  background: rgba(255, 255, 255, 0.07);
  color: rgba(238, 244, 252, 0.92);
  font-size: 11px;
  font-weight: 500;
  cursor: pointer;
  white-space: nowrap;
  transition: background-color 120ms ease;
}
.dsh-home-quote-btn:hover {
  background: rgba(126, 192, 255, 0.22);
}
.dsh-home-more-btn {
  align-self: center;
  border: 1px solid rgba(255, 255, 255, 0.12);
  border-radius: 999px;
  padding: 5px 14px;
  background: rgba(255, 255, 255, 0.06);
  color: rgba(226, 234, 248, 0.88);
  font-size: 11.5px;
  font-weight: 500;
  cursor: pointer;
  transition: background-color 120ms ease;
}
.dsh-home-more-btn:hover {
  background: rgba(255, 255, 255, 0.12);
}

/* First Screen: Independent 3-Column Model Quota Cards (v0.12.0) */
.dsh-home-quotas-section {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 12px 14px;
  min-width: 0;
}
.dsh-home-quotas-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
  min-width: 0;
}
.dsh-home-quotas-title {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  font-size: 13px;
  font-weight: 600;
  color: rgba(246, 249, 255, 0.96);
  min-width: 0;
}
.dsh-home-panel-dot[data-tone="quota"] {
  background: #5eead4;
  box-shadow: 0 0 10px rgba(94, 234, 212, 0.6);
}
.dsh-home-panel-dot[data-tone="warn"] {
  background: #fbbf24;
  box-shadow: 0 0 10px rgba(251, 191, 36, 0.65);
}
.dsh-home-quotas-tools {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}
.dsh-home-quotas-updated {
  font-size: 11px;
  color: rgba(196, 208, 228, 0.64);
  white-space: nowrap;
}
.dsh-home-quotas-refresh-btn {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 25px;
  padding: 0 9px;
  border: 1px solid rgba(255, 255, 255, 0.13);
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.065);
  color: rgba(236, 242, 252, 0.9);
  font-size: 11px;
  font-weight: 500;
  cursor: pointer;
  white-space: nowrap;
  transition: background-color 120ms ease, border-color 120ms ease;
}
.dsh-home-quotas-refresh-btn:hover:not(:disabled) {
  background: rgba(126, 192, 255, 0.2);
  border-color: rgba(154, 206, 255, 0.34);
}
.dsh-home-quotas-refresh-btn:disabled {
  opacity: 0.68;
  cursor: default;
}
.dsh-home-quotas-refresh-icon {
  flex: none;
}
.dsh-home-quotas-refresh-icon[data-spinning="true"] {
  animation: dsh-unified-ws-spin 0.85s linear infinite;
}
.dsh-home-quotas-grid {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 10px;
  align-items: stretch;
  min-width: 0;
}
.dsh-home-quota-card {
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  gap: 10px;
  padding: 12px 13px;
  border-radius: 13px;
  background: rgba(255, 255, 255, 0.048);
  border: 1px solid rgba(255, 255, 255, 0.105);
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.08);
  min-width: 0;
  box-sizing: border-box;
  transition: border-color 140ms ease, background-color 140ms ease;
}
.dsh-home-quota-card[data-tone="exhausted"] {
  background: linear-gradient(180deg, rgba(248, 113, 113, 0.1), rgba(255, 255, 255, 0.045));
  border-color: rgba(248, 113, 113, 0.32);
}
.dsh-home-quota-card[data-tone="low"] {
  background: linear-gradient(180deg, rgba(251, 191, 36, 0.08), rgba(255, 255, 255, 0.045));
  border-color: rgba(251, 191, 36, 0.26);
}
.dsh-home-quota-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  min-width: 0;
}
.dsh-home-quota-brand {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  min-width: 0;
}
.dsh-home-quota-dot {
  width: 7px;
  height: 7px;
  border-radius: 999px;
  flex: none;
}
.dsh-home-quota-dot[data-provider="antigravity"] {
  background: #5eead4;
  box-shadow: 0 0 8px rgba(94, 234, 212, 0.55);
}
.dsh-home-quota-dot[data-provider="codex"] {
  background: #a78bfa;
  box-shadow: 0 0 8px rgba(167, 139, 250, 0.55);
}
.dsh-home-quota-dot[data-provider="claude"] {
  background: #f97316;
  box-shadow: 0 0 8px rgba(249, 115, 22, 0.55);
}
.dsh-home-quota-dot[data-provider="dsh"] {
  background: #60a5fa;
  box-shadow: 0 0 8px rgba(96, 165, 250, 0.55);
}
.dsh-home-quota-name {
  font-size: 12.5px;
  font-weight: 600;
  color: rgba(246, 249, 255, 0.96);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.dsh-home-quota-badges {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  flex: none;
}
.dsh-home-quota-pill {
  display: inline-flex;
  align-items: center;
  padding: 1.5px 6.5px;
  border-radius: 999px;
  font-size: 10px;
  font-weight: 600;
  letter-spacing: 0.02em;
  line-height: 1.35;
  background: rgba(255, 255, 255, 0.08);
  border: 1px solid rgba(255, 255, 255, 0.12);
  color: rgba(226, 234, 248, 0.88);
  white-space: nowrap;
}
.dsh-home-quota-pill[data-tone="plan"] {
  background: rgba(167, 139, 250, 0.18);
  border-color: rgba(167, 139, 250, 0.36);
  color: rgba(233, 224, 255, 0.98);
}
.dsh-home-quota-pill[data-tone="exhausted"] {
  background: rgba(239, 68, 68, 0.24);
  border-color: rgba(248, 113, 113, 0.5);
  color: #fecaca;
}
.dsh-home-quota-pill[data-tone="low"] {
  background: rgba(245, 158, 11, 0.2);
  border-color: rgba(251, 191, 36, 0.44);
  color: #fde68a;
}
.dsh-home-quota-pill[data-tone="source"] {
  background: rgba(249, 115, 22, 0.16);
  border-color: rgba(251, 146, 60, 0.36);
  color: #fed7aa;
}
.dsh-home-quota-card-refresh-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 21px;
  height: 21px;
  padding: 0;
  border: 1px solid rgba(255, 255, 255, 0.14);
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.07);
  color: rgba(236, 242, 252, 0.88);
  cursor: pointer;
  flex: none;
  transition: background-color 120ms ease, border-color 120ms ease, color 120ms ease;
}
.dsh-home-quota-card-refresh-btn:hover:not(:disabled) {
  background: rgba(249, 115, 22, 0.22);
  border-color: rgba(251, 146, 60, 0.46);
  color: #fff7ed;
}
.dsh-home-quota-card-refresh-btn:disabled {
  opacity: 0.62;
  cursor: default;
}
.dsh-home-quota-card-foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 6px;
  padding-top: 2px;
  font-size: 10.5px;
  line-height: 1.35;
  color: rgba(198, 210, 228, 0.68);
}
.dsh-home-quota-card-updated {
  white-space: nowrap;
}
.dsh-home-quota-card-notice {
  color: rgba(186, 214, 255, 0.88);
}
.dsh-home-quota-card-notice[data-tone="warn"] {
  color: rgba(253, 224, 71, 0.9);
}
.dsh-home-quota-card-notice[data-tone="error"] {
  color: rgba(252, 165, 165, 0.92);
}
.dsh-home-quota-body {
  display: flex;
  flex-direction: column;
  gap: 9px;
  min-width: 0;
  flex: 1 1 auto;
}
.dsh-home-quota-group {
  display: flex;
  flex-direction: column;
  gap: 5px;
  min-width: 0;
}
.dsh-home-quota-group + .dsh-home-quota-group {
  padding-top: 7px;
  border-top: 1px solid rgba(255, 255, 255, 0.075);
}
.dsh-home-quota-group-title {
  font-size: 11px;
  font-weight: 600;
  color: rgba(202, 214, 234, 0.82);
  letter-spacing: 0.01em;
}
.dsh-home-quota-win {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}
.dsh-home-quota-win-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  flex-wrap: wrap;
  font-size: 11px;
  color: rgba(224, 232, 244, 0.88);
  min-width: 0;
}
.dsh-home-quota-win-label {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-weight: 500;
  color: rgba(238, 243, 252, 0.94);
  min-width: 0;
}
.dsh-home-quota-win-meta {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  margin-left: auto;
  min-width: 0;
  flex-wrap: wrap;
  justify-content: flex-end;
}
.dsh-home-quota-reset {
  font-size: 10.5px;
  color: rgba(192, 204, 224, 0.72);
  white-space: nowrap;
}
.dsh-home-quota-win[data-tone="exhausted"] .dsh-home-quota-reset {
  color: #fca5a5;
  font-weight: 500;
}
.dsh-home-quota-win[data-tone="low"] .dsh-home-quota-reset {
  color: #fcd34d;
}
.dsh-home-quota-pct {
  font-size: 11px;
  font-weight: 600;
  color: rgba(244, 248, 255, 0.95);
  white-space: nowrap;
}
.dsh-home-quota-win[data-tone="exhausted"] .dsh-home-quota-pct {
  color: #fca5a5;
}
.dsh-home-quota-win[data-tone="low"] .dsh-home-quota-pct {
  color: #fde68a;
}
.dsh-home-quota-bar {
  position: relative;
  width: 100%;
  height: 5px;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.1);
  overflow: hidden;
}
.dsh-home-quota-bar > span {
  display: block;
  height: 100%;
  border-radius: inherit;
  background: linear-gradient(90deg, rgba(94, 234, 212, 0.92), rgba(126, 192, 255, 0.94));
  transition: width 220ms ease;
}
.dsh-home-quota-bar[data-tone="low"] {
  background: rgba(251, 191, 36, 0.14);
}
.dsh-home-quota-bar[data-tone="low"] > span,
.dsh-home-quota-bar[data-low="true"] > span {
  background: linear-gradient(90deg, rgba(251, 191, 36, 0.96), rgba(249, 115, 22, 0.94));
}
.dsh-home-quota-bar[data-tone="exhausted"],
.dsh-home-quota-bar[data-exhausted="true"] {
  height: 6px;
  background: repeating-linear-gradient(
-45deg,
rgba(239, 68, 68, 0.34),
rgba(239, 68, 68, 0.34) 6px,
rgba(239, 68, 68, 0.18) 6px,
rgba(239, 68, 68, 0.18) 12px
  );
  box-shadow: inset 0 0 0 1px rgba(248, 113, 113, 0.52);
}
.dsh-home-quota-bar[data-exhausted="true"] > span {
  background: rgba(248, 113, 113, 0.95);
}
.dsh-home-quota-balance-hero {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 4px 0 2px;
}
.dsh-home-quota-balance-caption {
  font-size: 11px;
  color: rgba(196, 208, 228, 0.72);
}
.dsh-home-quota-amount {
  font-size: 22px;
  font-weight: 700;
  letter-spacing: -0.02em;
  line-height: 1.2;
  color: rgba(250, 252, 255, 0.98);
}
.dsh-home-quota-wallet-bar {
  display: flex;
  width: 100%;
  height: 5px;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.09);
  overflow: hidden;
  gap: 1px;
}
.dsh-home-quota-wallet-seg-topup {
  height: 100%;
  background: rgba(96, 165, 250, 0.92);
}
.dsh-home-quota-wallet-seg-grant {
  height: 100%;
  background: rgba(110, 231, 183, 0.88);
}
.dsh-home-quota-sub {
  font-size: 11.5px;
  color: rgba(212, 222, 238, 0.82);
  word-break: break-word;
}
.dsh-home-quotas-hidden-pill {
  display: inline-flex;
  align-items: center;
  padding: 1.5px 7px;
  border-radius: 999px;
  font-size: 10.5px;
  font-weight: 500;
  color: rgba(206, 218, 238, 0.78);
  background: rgba(255, 255, 255, 0.06);
  border: 1px solid rgba(255, 255, 255, 0.1);
  white-space: nowrap;
}
.dsh-home-quotas-manage-btn {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 25px;
  padding: 0 9px;
  border: 1px solid rgba(255, 255, 255, 0.13);
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.055);
  color: rgba(232, 238, 250, 0.88);
  font-size: 11px;
  font-weight: 500;
  cursor: pointer;
  white-space: nowrap;
  transition: background-color 120ms ease, border-color 120ms ease;
}
.dsh-home-quotas-manage-btn:hover:not(:disabled),
.dsh-home-quotas-manage-btn[data-active="true"] {
  background: rgba(126, 192, 255, 0.22);
  border-color: rgba(154, 206, 255, 0.42);
  color: #fff;
}
.dsh-home-quotas-manage-btn:disabled {
  opacity: 0.55;
  cursor: default;
}
.dsh-home-quotas-manage-bar {
  display: flex;
  flex-direction: column;
  gap: 9px;
  padding: 10px 12px;
  border-radius: 12px;
  background: rgba(255, 255, 255, 0.042);
  border: 1px solid rgba(255, 255, 255, 0.11);
}
.dsh-home-quotas-manage-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
}
.dsh-home-quotas-switch {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  font-size: 11.5px;
  color: rgba(232, 240, 252, 0.9);
  cursor: pointer;
  user-select: none;
}
.dsh-home-quotas-switch input {
  accent-color: #60a5fa;
  cursor: pointer;
}
.dsh-home-quotas-restore-row {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
  font-size: 11px;
  color: rgba(202, 214, 234, 0.78);
}
.dsh-home-quotas-restore-chip {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 23px;
  padding: 0 9px;
  border-radius: 999px;
  border: 1px solid rgba(94, 234, 212, 0.34);
  background: rgba(94, 234, 212, 0.12);
  color: rgba(226, 252, 246, 0.96);
  font-size: 11px;
  font-weight: 500;
  cursor: pointer;
}
.dsh-home-quotas-restore-chip:hover:not(:disabled) {
  background: rgba(94, 234, 212, 0.24);
}
.dsh-home-quota-erase-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: 20px;
  padding: 0 7px;
  border-radius: 999px;
  border: 1px solid rgba(248, 113, 113, 0.42);
  background: rgba(239, 68, 68, 0.16);
  color: #fecaca;
  font-size: 10px;
  font-weight: 600;
  cursor: pointer;
  white-space: nowrap;
}
.dsh-home-quota-erase-btn:hover:not(:disabled) {
  background: rgba(239, 68, 68, 0.3);
}
.dsh-home-quotas-empty-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
  padding: 10px 13px;
  border-radius: 12px;
  background: rgba(255, 255, 255, 0.032);
  border: 1px dashed rgba(255, 255, 255, 0.13);
  color: rgba(208, 218, 236, 0.8);
  font-size: 12px;
}
.dsh-home-quotas-empty-actions {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}
.dsh-home-quotas-form {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(170px, 1fr));
  gap: 8px;
  padding-top: 8px;
  border-top: 1px solid rgba(255, 255, 255, 0.08);
}
.dsh-home-quotas-field {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}
.dsh-home-quotas-field[data-wide="true"] {
  grid-column: 1 / -1;
}
.dsh-home-quotas-field label {
  font-size: 10.5px;
  color: rgba(200, 212, 232, 0.78);
}
.dsh-home-quotas-input {
  width: 100%;
  height: 28px;
  padding: 0 9px;
  border-radius: 8px;
  border: 1px solid rgba(255, 255, 255, 0.14);
  background: rgba(12, 16, 24, 0.56);
  color: rgba(244, 248, 255, 0.96);
  font-size: 11.5px;
  box-sizing: border-box;
  outline: none;
}
.dsh-home-quotas-input:focus {
  border-color: rgba(126, 192, 255, 0.55);
}
.dsh-home-quotas-form-actions {
  grid-column: 1 / -1;
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
  padding-top: 2px;
}
.dsh-home-quotas-form-error {
  margin-right: auto;
  font-size: 11px;
  color: #fca5a5;
}
.dsh-home-quota-empty {
  display: flex;
  align-items: center;
  justify-content: center;
  min-height: 54px;
  padding: 10px 12px;
  border-radius: 10px;
  background: rgba(255, 255, 255, 0.028);
  border: 1px dashed rgba(255, 255, 255, 0.1);
  color: rgba(198, 210, 228, 0.64);
  font-size: 11.5px;
  text-align: center;
}

/* Second Screen: Collapsible Cross-Engine Telemetry */
.dsh-home-telemetry-section {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 13px 14px;
}
.dsh-home-telemetry-toggle {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  width: 100%;
  border: 0;
  border-radius: 10px;
  padding: 4px 2px;
  background: transparent;
  color: rgba(242, 246, 252, 0.94);
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
  text-align: left;
}
.dsh-home-telemetry-toggle:hover {
  color: #fff;
}
.dsh-home-telemetry-toggle-hint {
  font-size: 11.5px;
  font-weight: 500;
  color: rgba(206, 218, 238, 0.78);
  flex: none;
}
@container dsh-home (max-width: 520px) {
  .dsh-home-launch-form {
flex-wrap: wrap;
  }
  .dsh-home-launch-input {
flex: 1 1 100%;
width: 100%;
  }
  .dsh-home-launch-btn {
width: 100%;
  }
  .dsh-home-needs-card,
  .dsh-home-delivery-row {
flex-wrap: wrap;
  }
  .dsh-an-kpis {
grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}
@container dsh-home (min-width: 560px) and (max-width: 859px) {
  .dsh-home-quotas-grid[data-count="1"] {
grid-template-columns: minmax(0, 1fr);
  }
  .dsh-home-quotas-grid[data-count="2"],
  .dsh-home-quotas-grid[data-count="3"],
  .dsh-home-quotas-grid[data-count="4"],
  .dsh-home-quotas-grid[data-count="many"] {
grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  .dsh-home-quotas-grid[data-count="3"] .dsh-home-quota-card:last-child:nth-child(odd),
  .dsh-home-quotas-grid[data-count="many"] .dsh-home-quota-card:last-child:nth-child(odd) {
grid-column: 1 / -1;
  }
}
@container dsh-home (min-width: 860px) {
  .dsh-home-inner {
padding: 22px 26px 40px;
gap: 18px;
  }
  .dsh-home-glass {
border-radius: 18px;
  }
  .dsh-home-topbar {
flex-direction: row;
align-items: center;
justify-content: space-between;
gap: 14px;
padding: 14px 18px;
  }
  .dsh-home-topbar-right {
flex: 1 1 360px;
max-width: 540px;
width: auto;
  }
  .dsh-home-columns {
grid-template-columns: minmax(0, 5fr) minmax(0, 7fr);
gap: 18px;
  }
  .dsh-home-right-col {
gap: 16px;
  }
  .dsh-home-panel {
padding: 16px 18px;
gap: 12px;
  }
  .dsh-home-telemetry-section {
padding: 14px 18px;
gap: 14px;
  }
  .dsh-home-quotas-section {
padding: 14px 18px;
gap: 12px;
  }
  .dsh-home-quotas-grid {
gap: 12px;
  }
  .dsh-home-quotas-grid[data-count="1"] {
grid-template-columns: minmax(0, 1fr);
  }
  .dsh-home-quotas-grid[data-count="2"] {
grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  .dsh-home-quotas-grid[data-count="3"] {
grid-template-columns: repeat(3, minmax(0, 1fr));
  }
  .dsh-home-quotas-grid[data-count="4"],
  .dsh-home-quotas-grid[data-count="many"] {
grid-template-columns: repeat(auto-fit, minmax(230px, 1fr));
  }
}

/* Phase 2: Cross-engine analytics dashboard & dsh-home widget */
.dsh-an-root {
  display: flex;
  flex-direction: column;
  gap: 12px;
  width: 100%;
  height: 100%;
  min-width: 0;
  min-height: 0;
  overflow: auto;
  padding: 14px 16px;
  box-sizing: border-box;
  border-radius: 16px;
  background: rgba(16, 18, 24, 0.62);
  backdrop-filter: blur(20px) saturate(140%);
  -webkit-backdrop-filter: blur(20px) saturate(140%);
  box-shadow: inset 0 0 0 1px rgba(255, 255, 255, 0.1);
  color: rgba(241, 243, 247, 0.92);
  font-variant-numeric: tabular-nums;
}
.dsh-an-root[data-compact="true"] {
  padding: 10px 12px;
  gap: 8px;
  border-radius: 12px;
  background: transparent;
  backdrop-filter: none;
  -webkit-backdrop-filter: none;
  box-shadow: none;
}
.dsh-an-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
}
.dsh-an-title {
  font-size: 14px;
  font-weight: 600;
  color: rgba(246, 248, 252, 0.96);
}
.dsh-an-ranges {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  padding: 2px;
  border-radius: 9px;
  background: rgba(255, 255, 255, 0.06);
  box-shadow: inset 0 0 0 1px rgba(255, 255, 255, 0.08);
}
.dsh-an-range-btn {
  height: 22px;
  padding: 0 8px;
  border: 0;
  border-radius: 7px;
  background: transparent;
  color: rgba(214, 221, 234, 0.72);
  font-size: 11px;
  cursor: pointer;
}
.dsh-an-range-btn[aria-pressed="true"] {
  background: rgba(255, 255, 255, 0.16);
  color: rgba(248, 250, 255, 0.98);
}
.dsh-an-kpis {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 8px;
}
.dsh-an-kpi {
  padding: 9px 11px;
  border-radius: 11px;
  background: rgba(255, 255, 255, 0.045);
  box-shadow: inset 0 0 0 1px rgba(255, 255, 255, 0.08);
  display: flex;
  flex-direction: column;
  gap: 3px;
}
.dsh-an-kpi-label {
  font-size: 11px;
  color: rgba(206, 213, 226, 0.62);
}
.dsh-an-kpi-val {
  font-size: 17px;
  font-weight: 600;
  color: rgba(246, 248, 252, 0.96);
}
.dsh-an-kpi-sub {
  font-size: 10px;
  color: rgba(176, 214, 255, 0.8);
}
.dsh-an-card {
  padding: 11px 13px;
  border-radius: 12px;
  background: rgba(255, 255, 255, 0.04);
  box-shadow: inset 0 0 0 1px rgba(255, 255, 255, 0.08);
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.dsh-an-card-title {
  font-size: 12px;
  font-weight: 600;
  color: rgba(236, 240, 248, 0.9);
  display: flex;
  align-items: center;
  justify-content: space-between;
}
.dsh-an-legend {
  display: inline-flex;
  align-items: center;
  gap: 10px;
  font-size: 10px;
  font-weight: 400;
  color: rgba(206, 213, 226, 0.72);
}
.dsh-an-legend-dot {
  display: inline-block;
  width: 7px;
  height: 7px;
  border-radius: 2px;
  margin-right: 4px;
}
.dsh-an-bars {
  display: flex;
  align-items: flex-end;
  gap: 6px;
  height: 82px;
  padding-top: 6px;
  overflow-x: auto;
}
.dsh-an-bar-col {
  flex: 1 0 22px;
  min-width: 22px;
  height: 100%;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: flex-end;
  gap: 4px;
}
.dsh-an-bar-stack {
  width: 100%;
  max-width: 26px;
  flex: 1 1 auto;
  display: flex;
  flex-direction: column;
  justify-content: flex-end;
  border-radius: 5px;
  overflow: hidden;
  background: rgba(255, 255, 255, 0.04);
}
.dsh-an-bar-lbl {
  font-size: 9px;
  color: rgba(206, 213, 226, 0.56);
}
.dsh-an-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 11px;
}
.dsh-an-table th {
  text-align: left;
  padding: 5px 6px;
  color: rgba(206, 213, 226, 0.58);
  font-weight: 500;
  border-bottom: 1px solid rgba(255, 255, 255, 0.08);
}
.dsh-an-table td {
  padding: 6px 6px;
  border-bottom: 1px solid rgba(255, 255, 255, 0.05);
  color: rgba(235, 239, 246, 0.9);
}
.dsh-an-speed-bar {
  display: inline-block;
  width: 48px;
  height: 4px;
  margin-left: 6px;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.1);
  overflow: hidden;
  vertical-align: middle;
}
.dsh-an-speed-fill {
  display: block;
  height: 100%;
  border-radius: 999px;
  background: rgba(126, 198, 255, 0.92);
}
.dsh-an-empty {
  padding: 20px 10px;
  text-align: center;
  font-size: 12px;
  color: rgba(206, 213, 226, 0.58);
}
.dsh-persona-preview-more {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 8px 12px;
  margin-top: 8px;
  border-radius: 8px;
  background: rgba(255, 255, 255, 0.05);
  box-shadow: inset 0 0 0 1px rgba(255, 255, 255, 0.08);
  font-size: 11px;
  color: rgba(206, 213, 226, 0.78);
}
.dsh-persona-preview-more-actions {
  display: flex;
  align-items: center;
  gap: 6px;
}
.dsh-unified-ws-loadmore {
  width: 100%;
  margin-top: 6px;
  padding: 6px 10px;
  border: 1px solid rgba(255, 255, 255, 0.12);
  border-radius: 8px;
  background: rgba(255, 255, 255, 0.05);
  color: rgba(226, 232, 240, 0.85);
  font-size: 11px;
  cursor: pointer;
  text-align: center;
}
.dsh-unified-ws-loadmore:hover {
  background: rgba(255, 255, 255, 0.1);
}
.dsh-home-shell[data-glass-preset="clear"] .dsh-home-glass {
  background: rgba(18, 20, 26, 0.22);
  backdrop-filter: blur(10px) saturate(125%);
  -webkit-backdrop-filter: blur(10px) saturate(125%);
}
.dsh-home-shell[data-glass-preset="solid"] .dsh-home-glass {
  background: rgba(18, 20, 26, 0.78);
  backdrop-filter: blur(24px) saturate(145%);
  -webkit-backdrop-filter: blur(24px) saturate(145%);
}
.dsh-home-settings-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 5px 9px;
  border-radius: 9px;
  border: 1px solid rgba(255, 255, 255, 0.12);
  background: rgba(255, 255, 255, 0.05);
  color: rgba(226, 232, 240, 0.9);
  font-size: 11px;
  font-weight: 500;
  cursor: pointer;
  white-space: nowrap;
}
.dsh-home-settings-btn:hover {
  background: rgba(255, 255, 255, 0.11);
  border-color: rgba(255, 255, 255, 0.22);
}
.dsh-home-local-pill {
  border-color: rgba(251, 191, 36, 0.26);
  background: rgba(251, 191, 36, 0.1);
  color: rgba(253, 230, 138, 0.94);
}
.dsh-settings-backdrop {
  position: fixed;
  inset: 0;
  z-index: 60;
  background: rgba(6, 8, 13, 0.56);
  backdrop-filter: blur(6px);
  display: flex;
  justify-content: flex-end;
  padding: 12px;
}
.dsh-settings-drawer {
  width: min(520px, 100%);
  max-height: 100%;
  display: flex;
  flex-direction: column;
  border-radius: 16px;
  border: 1px solid rgba(255, 255, 255, 0.14);
  background: rgba(18, 21, 29, 0.94);
  box-shadow: 0 22px 64px rgba(0, 0, 0, 0.56);
  color: rgba(241, 243, 247, 0.94);
  overflow: hidden;
}
.dsh-settings-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 12px 16px;
  border-bottom: 1px solid rgba(255, 255, 255, 0.1);
}
.dsh-settings-title {
  font-size: 14px;
  font-weight: 650;
}
.dsh-settings-body {
  flex: 1;
  overflow-y: auto;
  padding: 14px 16px;
  display: flex;
  flex-direction: column;
  gap: 14px;
}
.dsh-settings-section {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 10px 12px;
  border-radius: 12px;
  border: 1px solid rgba(255, 255, 255, 0.08);
  background: rgba(255, 255, 255, 0.03);
}
.dsh-settings-section-title {
  font-size: 12px;
  font-weight: 600;
  color: rgba(224, 229, 238, 0.92);
}
.dsh-settings-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 12px;
}
.dsh-settings-col {
  display: flex;
  flex-direction: column;
  gap: 4px;
  font-size: 12px;
}
.dsh-settings-input,
.dsh-settings-textarea {
  width: 100%;
  box-sizing: border-box;
  border-radius: 8px;
  border: 1px solid rgba(255, 255, 255, 0.13);
  background: rgba(12, 14, 20, 0.65);
  color: rgba(241, 243, 247, 0.94);
  font-size: 12px;
  padding: 6px 8px;
}
.dsh-settings-textarea {
  min-height: 54px;
  resize: vertical;
  font-family: ui-monospace, Menlo, monospace;
}
.dsh-settings-segmented {
  display: inline-flex;
  gap: 4px;
}
.dsh-settings-seg-btn {
  padding: 4px 10px;
  border-radius: 7px;
  border: 1px solid rgba(255, 255, 255, 0.12);
  background: rgba(255, 255, 255, 0.04);
  color: rgba(224, 229, 238, 0.85);
  font-size: 11px;
  cursor: pointer;
}
.dsh-settings-seg-btn[aria-pressed="true"] {
  background: rgba(96, 165, 250, 0.24);
  border-color: rgba(96, 165, 250, 0.55);
  color: #fff;
}
.dsh-settings-chip-list {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.dsh-settings-chip {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 3px 8px;
  border-radius: 999px;
  border: 1px solid rgba(255, 255, 255, 0.12);
  background: rgba(255, 255, 255, 0.05);
  font-size: 11px;
}
.dsh-settings-dot {
  width: 8px;
  height: 8px;
  border-radius: 999px;
  display: inline-block;
}
.dsh-settings-env-badge {
  font-size: 10px;
  padding: 1px 6px;
  border-radius: 999px;
  background: rgba(251, 191, 36, 0.16);
  color: rgba(253, 224, 130, 0.95);
}
.dsh-settings-foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 10px 16px;
  border-top: 1px solid rgba(255, 255, 255, 0.1);
}
.dsh-settings-inline-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 6px;
}
.dsh-settings-mini-btn {
  padding: 2px 7px;
  border-radius: 6px;
  border: 1px solid rgba(255, 255, 255, 0.14);
  background: rgba(255, 255, 255, 0.06);
  color: rgba(226, 232, 240, 0.9);
  font-size: 11px;
  cursor: pointer;
}
.dsh-settings-mini-btn:disabled {
  opacity: 0.4;
  cursor: default;
}
.dsh-confirm-backdrop {
  position: fixed;
  inset: 0;
  z-index: 80;
  background: rgba(6, 8, 13, 0.62);
  backdrop-filter: blur(6px);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 16px;
}
.dsh-confirm-dialog {
  width: min(420px, 100%);
  max-height: min(82vh, 520px);
  display: flex;
  flex-direction: column;
  border-radius: 14px;
  border: 1px solid rgba(255, 255, 255, 0.14);
  background: rgba(18, 21, 29, 0.96);
  box-shadow: 0 22px 64px rgba(0, 0, 0, 0.62);
  color: rgba(241, 243, 247, 0.94);
  overflow: hidden;
}
.dsh-confirm-body {
  flex: 1;
  overflow-y: auto;
  padding: 14px 16px;
  display: flex;
  flex-direction: column;
  gap: 10px;
  font-size: 12px;
  line-height: 1.5;
}
.dsh-confirm-summary,
.dsh-confirm-counts,
.dsh-confirm-more,
.dsh-confirm-note {
  margin: 0;
}
.dsh-confirm-counts {
  color: rgba(203, 213, 225, 0.9);
}
.dsh-confirm-list {
  margin: 0;
  padding: 8px 10px 8px 22px;
  border-radius: 10px;
  border: 1px solid rgba(255, 255, 255, 0.08);
  background: rgba(255, 255, 255, 0.03);
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.dsh-confirm-list-item {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.dsh-confirm-more,
.dsh-confirm-note {
  font-size: 11px;
  color: rgba(148, 163, 184, 0.92);
}
.dsh-confirm-actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  padding: 10px 16px;
  border-top: 1px solid rgba(255, 255, 255, 0.1);
}
.dsh-confirm-btn {
  padding: 5px 12px;
  border-radius: 8px;
  border: 1px solid rgba(255, 255, 255, 0.14);
  background: rgba(255, 255, 255, 0.07);
  color: rgba(241, 243, 247, 0.94);
  font-size: 12px;
  cursor: pointer;
}
.dsh-confirm-btn[data-tone="danger"] {
  border-color: rgba(248, 113, 113, 0.42);
  background: rgba(239, 68, 68, 0.22);
  color: rgba(254, 226, 226, 0.98);
}
`


export function ensureStyles(): () => void {
  if (typeof document === 'undefined') return () => {}
  let el = document.getElementById(STYLE_ID)
  if (!el) {
    el = document.createElement('style')
    el.id = STYLE_ID
    el.textContent = CSS
    document.head.appendChild(el)
  }
  return () => {
    const node = document.getElementById(STYLE_ID)
    if (node) node.remove()
  }
}
