// Direct CDP script — uses Node.js built-in WebSocket (v22+)
const { spawn } = require('child_process');

const DEBUG_PORT = 9223;

async function main() {
  const chromePath = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';

  console.log('Launching Chrome with remote debugging...');
  const chrome = spawn(chromePath, [
    `--remote-debugging-port=${DEBUG_PORT}`,
    '--no-first-run',
    '--no-default-browser-check',
    'http://localhost:5173',
  ], { stdio: 'ignore' });

  // Wait for Chrome to start
  await new Promise(r => setTimeout(r, 3000));

  // Get the WebSocket debugger URL
  let pages;
  try {
    const httpRes = await fetch(`http://localhost:${DEBUG_PORT}/json`);
    pages = await httpRes.json();
  } catch (e) {
    console.error('Failed to connect to Chrome debugging endpoint:', e.message);
    chrome.kill();
    process.exit(1);
  }

  if (!pages || pages.length === 0) {
    console.error('No debuggable pages found.');
    chrome.kill();
    process.exit(1);
  }

  const wsUrl = pages[0].webSocketDebuggerUrl;
  console.log('Connecting to CDP via', wsUrl.slice(0, 50) + '...');

  const ws = new WebSocket(wsUrl);

  await new Promise((resolve, reject) => {
    ws.onopen = resolve;
    ws.onerror = reject;
    setTimeout(() => reject(new Error('WebSocket timeout')), 5000);
  });

  console.log('Connected! Triggering AskUserModal...');

  function send(method, params = {}) {
    const id = Math.floor(Math.random() * 1e9);
    ws.send(JSON.stringify({ id, method, params }));
  }

  send('Runtime.enable');
  await new Promise(r => setTimeout(r, 300));

  // Trigger the modal — multi-select with 4 options
  send('Runtime.evaluate', {
    expression: `window.__triggerAskUser(
      '选择一种实现方案',
      [
        { label: '方案 A：异步消息队列', description: '使用 RabbitMQ 解耦服务，吞吐量高，但运维复杂' },
        { label: '方案 B：gRPC 直连', description: '低延迟，强类型，适合内部微服务调用' },
        { label: '方案 C：WebSocket 长连接', description: '实时双向通信，适合需要推送的场景' },
        { label: '方案 D：直接调 HTTP API', description: '最简单，快速上线，但耦合度高' },
      ],
      true
    )`
  });

  await new Promise(r => setTimeout(r, 500));
  console.log('✅ Modal popped up! You can now check options in the Chrome window.');
  console.log('   Chrome will stay open — close the window when done.');

  chrome.on('close', () => {
    ws.close();
    process.exit(0);
  });
}

main().catch(err => {
  console.error('Error:', err.message);
  process.exit(1);
});
