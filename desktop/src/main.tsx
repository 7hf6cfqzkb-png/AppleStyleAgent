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
