import * as vscode from 'vscode'
import { ChildProcess, spawn, exec } from 'child_process'
import { setTimeout as sleep } from 'timers/promises'
import * as http from 'http'
import * as path from 'path'
import * as fs from 'fs'

let backendProc: ChildProcess | null = null
let viewProvider: YourAgentViewProvider | null = null

export async function activate(context: vscode.ExtensionContext): Promise<void> {
  viewProvider = new YourAgentViewProvider(context)
  // Primary side bar (activity bar) entry.
  context.subscriptions.push(
    vscode.window.registerWebviewViewProvider(
      'your-agent.chatView',
      viewProvider,
      { webviewOptions: { retainContextWhenHidden: true } },
    ),
  )
  // Secondary side bar entry — same provider, distinct view id, so the
  // chat is reachable from both side bars like the Codex / Claude Code
  // extensions.
  context.subscriptions.push(
    vscode.window.registerWebviewViewProvider(
      'your-agent.chatViewSecondary',
      viewProvider,
      { webviewOptions: { retainContextWhenHidden: true } },
    ),
  )

  context.subscriptions.push(
    vscode.commands.registerCommand('your-agent.open', async () => {
      // Focus the side-bar view (opens the secondary side bar if hidden).
      await vscode.commands.executeCommand('workbench.view.extension.your-agent-sidebar')
      await vscode.commands.executeCommand('your-agent.chatView.focus')
      // Ensure backend is up after the view is visible.
      try {
        await ensureBackend(context)
      } catch (e) {
        void vscode.window.showErrorMessage(`Agent Grap: failed to start backend — ${e}`)
      }
    }),

    vscode.commands.registerCommand('your-agent.stop', async () => {
      await stopBackend()
      void vscode.window.showInformationMessage('Agent Grap: backend stopped.')
    }),

    vscode.commands.registerCommand('your-agent.forceRestart', async () => {
      await stopBackend()
      await killPort8000()
      await new Promise((r) => setTimeout(r, 1500))
      try {
        await ensureBackend(context)
        void vscode.window.showInformationMessage('Agent Grap: backend restarted.')
      } catch (e) {
        void vscode.window.showErrorMessage(`Agent Grap: force restart failed — ${e}`)
      }
    }),

    vscode.commands.registerCommand('your-agent.openStandalone', async () => {
      // Launch your-agent.exe WITHOUT the headless env var → it starts the
      // FastAPI backend (or reuses the extension's if already up on :8000)
      // and opens the native Tauri window. Independent of the webview.
      const exe = resolveBackendPath(config().backendPath, context)
      if (!exe) {
        void vscode.window.showErrorMessage(
          'Agent Grap: backendPath not found — set "yourAgent.backendPath" or bundle the backend in the extension.',
        )
        return
      }
      const { host, port } = config()
      const child = spawn(exe, [], {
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
      })
      child.unref()
      void vscode.window.showInformationMessage('Agent Grap: standalone window launching.')
    }),
  )
}

export async function deactivate(): Promise<void> {
  await stopBackend()
}

// ── Webview view (lives in the side bar) ─────────────────────────────

class YourAgentViewProvider implements vscode.WebviewViewProvider {
  constructor(private readonly context: vscode.ExtensionContext) {}

  async resolveWebviewView(view: WebviewViewLike): Promise<void> {
    // Try to start the backend; the iframe will load once it's up.
    try {
      await ensureBackend(this.context)
    } catch (e) {
      // Render an error placeholder so the user sees something useful.
      this.renderError(view, String(e))
      return
    }
    this.renderApp(view)

    // Forward the active editor's file to the iframe so the chat can offer
    // it as a default attachment. Re-sent whenever the active editor changes.
    const sendActiveFile = () => {
      const p = vscode.window.activeTextEditor?.document?.uri?.fsPath ?? null
      view.webview.postMessage({ type: 'activeFile', path: p })
    }
    sendActiveFile()
    this.context.subscriptions.push(
      vscode.window.onDidChangeActiveTextEditor(sendActiveFile),
    )

    // Send the VSCode workspace root so the frontend can auto-register it
    // as a workspace. When no folder is open, sends null.
    const sendWorkspaceRoot = () => {
      const root = vscode.workspace.workspaceFolders?.[0]?.uri?.fsPath ?? null
      view.webview.postMessage({ type: 'workspaceRoot', path: root })
    }
    sendWorkspaceRoot()

    // Respond to the iframe's ready signal — the initial sendActiveFile
    // above races the iframe load, so the frontend may miss it. When the
    // app mounts it posts {type:'ready'}; we reply with the current
    // active file and the cursor line.
    view.webview.onDidReceiveMessage((msg: any) => {
      if (msg?.type === 'ready') {
        sendActiveFile()
        sendActiveLine()
        sendWorkspaceRoot()
      }
    })

    // When the user clicks a line in the editor, send that line as an
    // optional attachment (debounced — selection fires on every cursor
    // move).
    let lineTimer: ReturnType<typeof setTimeout> | undefined
    const sendActiveLine = () => {
      clearTimeout(lineTimer)
      lineTimer = setTimeout(() => {
        const ed = vscode.window.activeTextEditor
        if (!ed) return
        const line = ed.selection.active.line
        const text = ed.document.lineAt(line).text
        view.webview.postMessage({
          type: 'activeLine',
          path: ed.document.uri.fsPath,
          line: line + 1, // 1-based for display
          text,
        })
      }, 400)
    }
    this.context.subscriptions.push(
      vscode.window.onDidChangeTextEditorSelection(sendActiveLine),
      { dispose: () => clearTimeout(lineTimer) },
    )

    // If the backend comes up later (e.g. the user fixes backendPath),
    // reload the view.
    view.onDidChangeVisibility(() => {
      if (view.visible) {
        void ensureBackend(this.context).then(
          () => this.renderApp(view),
          (e) => this.renderError(view, String(e)),
        )
      }
    })
  }

  private renderApp(view: WebviewViewLike): void {
    const { host, port } = config()
    const url = `http://${host}:${port}`
    view.webview.options = { enableScripts: true }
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
  <iframe id="app-frame" src="${url}" title="Agent Grap"></iframe>
  <script>
    // Relay extension messages (e.g. activeFile) into the embedded app.
    window.addEventListener('message', (e) => {
      const f = document.getElementById('app-frame');
      if (f && e.data) f.contentWindow.postMessage(e.data, '*');
    });
  </script>
</body>
</html>`
  }

  private renderError(view: WebviewViewLike, message: string): void {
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
</body></html>`
  }
}

// Minimal WebviewView shape (the real API type is structurally compatible).
interface WebviewViewLike {
  webview: {
    html: string
    options: { enableScripts?: boolean }
    postMessage(msg: unknown): Thenable<boolean>
    onDidReceiveMessage(cb: (msg: unknown) => void): { dispose(): void }
  }
  visible?: boolean
  onDidChangeVisibility(cb: () => void): { dispose(): void }
}

// ── Backend lifecycle ────────────────────────────────────────────────

function config() {
  const c = vscode.workspace.getConfiguration('yourAgent')
  return {
    backendPath: c.get<string>('backendPath', ''),
    host: c.get<string>('host', '127.0.0.1'),
    port: c.get<number>('port', 8000),
  }
}

async function isBackendUp(host: string, port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const req = http.get(
      `http://${host}:${port}/health`,
      { timeout: 1500 },
      (res) => {
        let body = ''
        res.on('data', (c) => (body += c))
        res.on('end', () => resolve(res.statusCode === 200 && body.includes('ok')))
      },
    )
    req.on('error', () => resolve(false))
    req.on('timeout', () => { req.destroy(); resolve(false) })
  })
}

async function killPort8000(): Promise<boolean> {
  return new Promise<boolean>((resolve) => {
    // taskkill /T kills the process tree (your-agent + child claude.exe etc.)
    const cmd = `powershell -NoProfile -Command "$ids=(Get-NetTCPConnection -LocalPort 8000 -State Listen -ErrorAction SilentlyContinue|Select -Expand OwningProcess -Unique);if($ids){$ids|%%{& taskkill /PID \\$_ /T /F};Write-Host 'killed'}"`;
    exec(cmd, { timeout: 8000 }, (err, stdout) => {
      if (err) { resolve(false); return }
      resolve(stdout.includes('killed'))
    })
  })
}

async function isPortOccupiedByOurBackend(port: number): Promise<boolean> {
  return new Promise<boolean>((resolve) => {
    const cmd = `powershell -NoProfile -Command "$p=(Get-NetTCPConnection -LocalPort ${port} -State Listen -ErrorAction SilentlyContinue|Select -First 1 -Expand OwningProcess);if($p){$n=(Get-Process -Id $p -ErrorAction SilentlyContinue).ProcessName;if($n -eq 'your-agent'){'YES'}else{'NO'}}else{'NONE'}"`;
    exec(cmd, { timeout: 5000 }, (err, stdout) => {
      if (err) { resolve(false); return }
      resolve(stdout.trim() === 'YES')
    })
  })
}

async function ensureBackend(context: vscode.ExtensionContext): Promise<void> {
  const { host, port, backendPath } = config()
  if (await isBackendUp(host, port)) {
    if (await isPortOccupiedByOurBackend(port)) return // already our backend — reuse
    // Port is occupied by something else (dev uvicorn, stale process).
    // Offer to clean it up and start the correct backend.
    const clean = await vscode.window.showWarningMessage(
      `端口 ${port} 被其他进程占用（非打包版 Agent Grap）。是否自动清理并启动？`,
      { modal: true },
      '清理并启动',
    )
    if (clean !== '清理并启动') {
      throw new Error(`Port ${port} occupied by another process. Use "Agent Grap: Force Restart Backend" to clear it.`)
    }
    await killPort8000()
    await new Promise((r) => setTimeout(r, 1500))
    // Fall through to spawn below
  }

  const exe = resolveBackendPath(backendPath, context)
  if (!exe) {
    throw new Error(
      'backendPath not set. Configure "yourAgent.backendPath" to point at your-agent.exe (from the green package).',
    )
  }

  backendProc = spawn(exe, [], {
    cwd: path.dirname(exe),
    env: {
      ...process.env,
      YOUR_AGENT_NO_WINDOW: '1',
      YOUR_AGENT_HOST: host,
      YOUR_AGENT_PORT: String(port),
    },
    windowsHide: true,
    detached: false,
  })

  const out = vscode.window.createOutputChannel('Agent Grap')
  backendProc.on('error', (e) => out.appendLine(`spawn error: ${e.message}`))
  backendProc.on('exit', (code) => {
    out.appendLine(`backend exited (code ${code})`)
    backendProc = null
  })

  for (let i = 0; i < 60; i++) {
    await sleep(500)
    if (await isBackendUp(host, port)) return
  }
  throw new Error('backend did not become healthy within 30s')
}

function resolveBackendPath(configured: string, context: vscode.ExtensionContext): string | null {
  // The installer writes the ACTUAL user-chosen install dir into
  // yourAgent.backendPath (configure-settings.ps1), so `configured` is the
  // source of truth on any machine. The candidates below are only fallbacks
  // for dev / self-contained builds — we deliberately do NOT guess a default
  // install location, because users install to arbitrary custom dirs.
  if (configured) {
    return fs.existsSync(configured) ? configured : null
  }
  const candidates = [
    path.join(context.extensionPath, 'backend', 'AgentGrap.exe'), // self-contained vsix
    path.join(context.extensionPath, '..', 'dist', 'AgentGrap', 'AgentGrap.exe'), // dev
  ]
  for (const c of candidates) {
    if (fs.existsSync(c)) return c
  }
  return null
}

async function stopBackend(): Promise<void> {
  if (!backendProc || !backendProc.pid) return
  // Tree-kill on Windows: the SDK spawns claude.exe as a child of
  // your-agent.exe. Killing the parent does NOT kill children on
  // Windows, leaving 253 MB orphans. taskkill /T kills the full tree.
  const pid = backendProc.pid
  try {
    if (process.platform === 'win32') {
      exec(`taskkill /PID ${pid} /T /F`, { timeout: 5000 })
    } else {
      backendProc.kill('SIGKILL')
    }
  } catch { /* ignore */ }
  await sleep(800)
  backendProc = null
}
