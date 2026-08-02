import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App'
import './index.css'
import { useChatStore } from './store'

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
)

// Expose for debugging / dev triggers
;(window as any).__triggerAskUser = (
  question: string,
  options: { label: string; description: string }[],
  multiSelect = false,
) => {
  useChatStore.getState().setAskUserData({
    question,
    options,
    multi_select: multiSelect,
  })
}

// --- DEV: auto-trigger modal on page load for testing ---
setTimeout(() => {
  ;(window as any).__triggerAskUser(
    '选择一种实现方案',
    [
      { label: '方案 A：异步消息队列', description: '使用 RabbitMQ 解耦服务，吞吐量高，但运维复杂' },
      { label: '方案 B：gRPC 直连', description: '低延迟，强类型，适合内部微服务调用' },
      { label: '方案 C：WebSocket 长连接', description: '实时双向通信，适合需要推送的场景' },
      { label: '方案 D：直接调 HTTP API', description: '最简单，快速上线，但耦合度高' },
    ],
    true  // multi-select — 可以勾选多个
  )
}, 800)
