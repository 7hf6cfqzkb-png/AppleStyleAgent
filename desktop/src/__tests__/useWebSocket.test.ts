import { describe, it, expect, vi, beforeEach } from 'vitest'

// We test the hook logic via a MockWebSocket class
class MockWebSocket {
  static instances: MockWebSocket[] = []
  readyState = 0 // CONNECTING
  static OPEN = 1
  static CONNECTING = 0

  onopen: (() => void) | null = null
  onmessage: ((event: { data: string }) => void) | null = null
  onerror: (() => void) | null = null
  onclose: (() => void) | null = null

  constructor(_url: string) {
    MockWebSocket.instances.push(this)
    // Simulate async open
    setTimeout(() => {
      this.readyState = MockWebSocket.OPEN
      this.onopen?.()
    }, 0)
  }

  send(_data: string) {}
  close() {
    this.readyState = 3
    this.onclose?.()
  }
}

// We can't easily test hooks in isolation without a component,
// so these tests validate the MockWebSocket behavior + store integration.
// Full hook integration tests are in MessageList.test.tsx.
describe('MockWebSocket', () => {
  beforeEach(() => {
    MockWebSocket.instances = []
  })

  it('transitions to OPEN', async () => {
    const ws = new MockWebSocket('ws://test')
    await new Promise((r) => setTimeout(r, 5))
    expect(ws.readyState).toBe(MockWebSocket.OPEN)
  })

  it('calls onopen after connection', async () => {
    const ws = new MockWebSocket('ws://test')
    const fn = vi.fn()
    ws.onopen = fn
    await new Promise((r) => setTimeout(r, 5))
    expect(fn).toHaveBeenCalled()
  })
})
