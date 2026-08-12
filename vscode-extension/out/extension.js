"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
Object.defineProperty(exports, "__esModule", { value: true });
exports.activate = activate;
exports.deactivate = deactivate;
const vscode = __importStar(require("vscode"));
const child_process_1 = require("child_process");
const promises_1 = require("timers/promises");
const http = __importStar(require("http"));
const path = __importStar(require("path"));
const fs = __importStar(require("fs"));
let backendProc = null;
let viewProvider = null;
async function activate(context) {
    viewProvider = new YourAgentViewProvider(context);
    // Secondary side bar entry — the sole chat surface.
    context.subscriptions.push(vscode.window.registerWebviewViewProvider('your-agent.chatViewSecondary', viewProvider, { webviewOptions: { retainContextWhenHidden: true } }));
    context.subscriptions.push(vscode.commands.registerCommand('your-agent.open', async () => {
        // Focus the secondary side bar view.
        await vscode.commands.executeCommand('workbench.view.extension.your-agent-secondary');
        await vscode.commands.executeCommand('your-agent.chatViewSecondary.focus');
        // Ensure backend is up after the view is visible.
        try {
            await ensureBackend(context);
        }
        catch (e) {
            void vscode.window.showErrorMessage(`Agent Grap: failed to start backend — ${e}`);
        }
    }), vscode.commands.registerCommand('your-agent.stop', async () => {
        await stopBackend();
        void vscode.window.showInformationMessage('Agent Grap: backend stopped.');
    }), vscode.commands.registerCommand('your-agent.forceRestart', async () => {
        await stopBackend();
        await killPort8000();
        await new Promise((r) => setTimeout(r, 1500));
        try {
            await ensureBackend(context);
            void vscode.window.showInformationMessage('Agent Grap: backend restarted.');
        }
        catch (e) {
            void vscode.window.showErrorMessage(`Agent Grap: force restart failed — ${e}`);
        }
    }), vscode.commands.registerCommand('your-agent.openStandalone', async () => {
        // Launch AgentGrap.exe WITHOUT the headless env var → it starts the
        // FastAPI backend (or reuses the extension's if already up on :8000)
        // and opens the native Tauri window. Independent of the webview.
        const exe = resolveBackendPath(config().backendPath, context);
        if (!exe) {
            void vscode.window.showErrorMessage('Agent Grap: backendPath not found — set "yourAgent.backendPath" or bundle the backend in the extension.');
            return;
        }
        const { host, port } = config();
        const child = (0, child_process_1.spawn)(exe, [], {
            cwd: path.dirname(exe),
            env: {
                ...process.env,
                // Intentionally NO YOUR_AGENT_NO_WINDOW — we want the Tauri window.
                YOUR_AGENT_HOST: host,
                YOUR_AGENT_PORT: String(port),
            },
            windowsHide: false,
            detached: true,
            stdio: 'ignore',
        });
        child.unref();
        void vscode.window.showInformationMessage('Agent Grap: standalone window launching.');
    }));
}
async function deactivate() {
    // Do NOT kill the backend on window close — requirement 1.3:
    // "最后一个窗口关闭，不杀后端".  The backend survives so other
    // windows / standalone instances can keep using it.  Use the
    // explicit "Agent Grap: Stop" command to terminate it.
}
// ── Webview view (lives in the side bar) ─────────────────────────────
class YourAgentViewProvider {
    constructor(context) {
        this.context = context;
    }
    async resolveWebviewView(view) {
        // Try to start the backend; the iframe will load once it's up.
        try {
            await ensureBackend(this.context);
        }
        catch (e) {
            // Render an error placeholder so the user sees something useful.
            this.renderError(view, String(e));
            return;
        }
        this.renderApp(view);
        // Forward the active editor's file to the iframe so the chat can offer
        // it as a default attachment. Re-sent whenever the active editor changes.
        const sendActiveFile = () => {
            const p = vscode.window.activeTextEditor?.document?.uri?.fsPath ?? null;
            view.webview.postMessage({ type: 'activeFile', path: p });
        };
        sendActiveFile();
        this.context.subscriptions.push(vscode.window.onDidChangeActiveTextEditor(sendActiveFile));
        // Send the VSCode workspace root so the frontend can auto-register it
        // as a workspace. When no folder is open, sends null.
        const sendWorkspaceRoot = () => {
            const root = vscode.workspace.workspaceFolders?.[0]?.uri?.fsPath ?? null;
            view.webview.postMessage({ type: 'workspaceRoot', path: root });
        };
        sendWorkspaceRoot();
        // Re-send the workspace root whenever the user opens, closes, or
        // switches folders so the frontend stays in sync without a reload.
        this.context.subscriptions.push(vscode.workspace.onDidChangeWorkspaceFolders(sendWorkspaceRoot));
        // Respond to the iframe's ready signal — the initial sendActiveFile
        // above races the iframe load, so the frontend may miss it. When the
        // app mounts it posts {type:'ready'}; we reply with the current
        // active file and the cursor line.
        view.webview.onDidReceiveMessage((msg) => {
            if (msg?.type === 'ready') {
                sendActiveFile();
                sendActiveLine();
                sendWorkspaceRoot();
            }
            if (msg?.type === 'pickFolder') {
                vscode.window.showOpenDialog({
                    canSelectFolders: true,
                    canSelectMany: false,
                    title: '选择工作空间文件夹',
                }).then((uris) => {
                    if (uris && uris.length > 0) {
                        view.webview.postMessage({ type: 'folderPicked', path: uris[0].fsPath });
                    }
                });
            }
        });
        // When the user clicks a line in the editor, send that line as an
        // optional attachment (debounced — selection fires on every cursor
        // move).
        let lineTimer;
        const sendActiveLine = () => {
            clearTimeout(lineTimer);
            lineTimer = setTimeout(() => {
                const ed = vscode.window.activeTextEditor;
                if (!ed)
                    return;
                const line = ed.selection.active.line;
                const text = ed.document.lineAt(line).text;
                view.webview.postMessage({
                    type: 'activeLine',
                    path: ed.document.uri.fsPath,
                    line: line + 1, // 1-based for display
                    text,
                });
            }, 400);
        };
        this.context.subscriptions.push(vscode.window.onDidChangeTextEditorSelection(sendActiveLine), { dispose: () => clearTimeout(lineTimer) });
        // If the backend comes up later (e.g. the user fixes backendPath),
        // reload the view.
        view.onDidChangeVisibility(() => {
            if (view.visible) {
                void ensureBackend(this.context).then(() => this.renderApp(view), (e) => this.renderError(view, String(e)));
            }
        });
    }
    renderApp(view) {
        const { host, port } = config();
        const root = vscode.workspace.workspaceFolders?.[0]?.uri?.fsPath ?? '';
        const wsRootParam = root ? `?wsRoot=${encodeURIComponent(root)}` : '';
        const url = `http://${host}:${port}${wsRootParam}`;
        view.webview.options = { enableScripts: true };
        view.webview.html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<meta http-equiv="Content-Security-Policy"
      content="default-src 'none'; frame-src http://${host}:${port} http://localhost:${port}; style-src 'unsafe-inline'; script-src 'unsafe-inline'" />
<style>
  html, body { margin: 0; padding: 0; height: 100vh; background: #fff; }
  iframe { width: 100vw; height: 100vh; border: 0; display: block; }
</style>
</head>
<body>
  <iframe id="app-frame" src="${url}" title="Agent Grap" allow="microphone"></iframe>
  <script>
    // Relay extension messages (e.g. activeFile) into the embedded app.
    window.addEventListener('message', (e) => {
      const f = document.getElementById('app-frame');
      if (f && e.data) f.contentWindow.postMessage(e.data, '*');
    });
  </script>
</body>
</html>`;
    }
    renderError(view, message) {
        view.webview.html = `<!DOCTYPE html>
<html><head><meta charset="UTF-8" />
<style>
  body { font-family: var(--vscode-font-family); padding: 16px; color: var(--vscode-errorForeground); }
  h3 { margin-top: 0; }
  pre { white-space: pre-wrap; }
</style></head>
<body>
  <h3>Agent Grap backend not started</h3>
  <pre>${message}</pre>
  <p>Configure <code>yourAgent.backendPath</code> in Settings, then run
  <code>Agent Grap: Stop</code> and re-open this view.</p>
</body></html>`;
    }
}
// ── Backend lifecycle ────────────────────────────────────────────────
function config() {
    const c = vscode.workspace.getConfiguration('yourAgent');
    return {
        backendPath: c.get('backendPath', ''),
        host: c.get('host', '127.0.0.1'),
        port: c.get('port', 8000),
    };
}
async function isBackendUp(host, port) {
    return new Promise((resolve) => {
        const req = http.get(`http://${host}:${port}/health`, { timeout: 1500 }, (res) => {
            let body = '';
            res.on('data', (c) => (body += c));
            res.on('end', () => resolve(res.statusCode === 200 && body.includes('ok')));
        });
        req.on('error', () => resolve(false));
        req.on('timeout', () => { req.destroy(); resolve(false); });
    });
}
async function killPort8000() {
    return new Promise((resolve) => {
        // taskkill /T kills the process tree (your-agent + child claude.exe etc.)
        const cmd = `powershell -NoProfile -Command "$ids=(Get-NetTCPConnection -LocalPort 8000 -State Listen -ErrorAction SilentlyContinue|Select -Expand OwningProcess -Unique);if($ids){$ids|%%{& taskkill /PID \\$_ /T /F};Write-Host 'killed'}"`;
        (0, child_process_1.exec)(cmd, { timeout: 8000 }, (err, stdout) => {
            if (err) {
                resolve(false);
                return;
            }
            resolve(stdout.includes('killed'));
        });
    });
}
async function ensureBackend(context) {
    const { host, port, backendPath } = config();
    if (await isBackendUp(host, port)) {
        // Port is already serving a healthy backend — reuse it regardless of
        // which process owns it (packaged exe, dev uvicorn, etc.).  This is
        // the multi-window port-reuse requirement: first backend wins, later
        // windows just connect.  Use "Agent Grap: Force Restart" to replace.
        return;
    }
    const exe = resolveBackendPath(backendPath, context);
    if (!exe) {
        throw new Error('backendPath not set. Configure "yourAgent.backendPath" to point at AgentGrap.exe (from the green package).');
    }
    backendProc = (0, child_process_1.spawn)(exe, [], {
        cwd: path.dirname(exe),
        env: {
            ...process.env,
            YOUR_AGENT_NO_WINDOW: '1',
            YOUR_AGENT_HOST: host,
            YOUR_AGENT_PORT: String(port),
        },
        windowsHide: true,
        detached: false,
    });
    const out = vscode.window.createOutputChannel('Agent Grap');
    backendProc.on('error', (e) => out.appendLine(`spawn error: ${e.message}`));
    backendProc.on('exit', (code) => {
        out.appendLine(`backend exited (code ${code})`);
        backendProc = null;
    });
    for (let i = 0; i < 60; i++) {
        await (0, promises_1.setTimeout)(500);
        if (await isBackendUp(host, port))
            return;
    }
    throw new Error('backend did not become healthy within 30s');
}
function resolveBackendPath(configured, context) {
    // The installer writes the ACTUAL user-chosen install dir into
    // yourAgent.backendPath (configure-settings.ps1), so `configured` is the
    // source of truth on any machine. The candidates below are only fallbacks
    // for dev / self-contained builds — we deliberately do NOT guess a default
    // install location, because users install to arbitrary custom dirs.
    if (configured) {
        return fs.existsSync(configured) ? configured : null;
    }
    const candidates = [
        path.join(context.extensionPath, 'backend', 'AgentGrap.exe'), // self-contained vsix
        path.join(context.extensionPath, '..', 'dist', 'AgentGrap', 'AgentGrap.exe'), // dev
    ];
    for (const c of candidates) {
        if (fs.existsSync(c))
            return c;
    }
    return null;
}
async function stopBackend() {
    if (!backendProc || !backendProc.pid)
        return;
    // Tree-kill on Windows: the SDK spawns claude.exe as a child of
    // AgentGrap.exe. Killing the parent does NOT kill children on
    // Windows, leaving 253 MB orphans. taskkill /T kills the full tree.
    const pid = backendProc.pid;
    try {
        if (process.platform === 'win32') {
            (0, child_process_1.exec)(`taskkill /PID ${pid} /T /F`, { timeout: 5000 });
        }
        else {
            backendProc.kill('SIGKILL');
        }
    }
    catch { /* ignore */ }
    await (0, promises_1.setTimeout)(800);
    backendProc = null;
}
