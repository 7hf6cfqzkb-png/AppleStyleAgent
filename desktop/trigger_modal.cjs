const { chromium } = require('playwright');

(async () => {
  const browser = await chromium.launch({ headless: false });
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });

  await page.goto('http://localhost:5173', { waitUntil: 'networkidle' });
  console.log('Page loaded');

  // Trigger the AskUserModal with sample data
  await page.evaluate(() => {
    window.__triggerAskUser(
      '选择一种实现方案',
      [
        { label: '方案 A：异步消息队列', description: '使用 RabbitMQ 解耦服务，吞吐量高，但运维复杂' },
        { label: '方案 B：gRPC 直连', description: '低延迟，强类型，适合内部微服务调用' },
        { label: '方案 C：WebSocket 长连接', description: '实时双向通信，适合需要推送的场景' },
      ],
      false // single select
    );
  });

  console.log('Modal triggered');
  await page.waitForTimeout(500);

  // Screenshot
  await page.screenshot({
    path: 'D:/Users/Documents/00_Workspace/31_Agents/03_Agents/python-agent-project/desktop/modal_screenshot.png',
    fullPage: false
  });
  console.log('Screenshot saved');

  // Wait for user to see it
  console.log('Browser is open - close it manually or wait 10s...');
  await page.waitForTimeout(10000);
  await browser.close();
})();
