# Your Agent

Apple-style AI agent client as a VS Code extension. Spawns the Your Agent
backend (FastAPI + claude-agent-sdk) in headless mode and hosts the React
chat UI in a webview panel.

## Requirements

- The green package built at `dist/your-agent/your-agent.exe` (run
  `python build.py --clean` from the project root). The extension spawns
  this exe with `YOUR_AGENT_NO_WINDOW=1` so it runs headless (no Tauri
  window) — the webview IS the UI.

## Configure

`yourAgent.backendPath` — absolute path to `your-agent.exe`. Leave empty
to auto-detect at `<extension>/../dist/your-agent/your-agent.exe`
(convenient during development).

## Commands

- **Your Agent: Open** — ensure backend is running, then open the chat
  webview panel.
- **Your Agent: Stop Backend** — kill the spawned backend process.

The backend auto-starts on extension activation; it stops on
deactivation.
