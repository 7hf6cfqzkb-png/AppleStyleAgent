import { describe, it, expect, beforeEach } from 'vitest'
import { useChatStore } from '../store'
import { orderMessages } from '../components/MessageList'
import { messageText } from '../utils/messageText'
import type { Message } from '../types'

const SID = 'sess_t1'

function reset() {
  useChatStore.setState({
    messages: [],
    messagesBySession: {},
    activeSessionId: SID,
    streaming: false,
    streamingSessionId: null,
    pendingToolCalls: new Map(),
    pendingPrompts: {},
    rejectedPrompt: null,
  })
}

function userMsg(turnId: number, text: string): Message {
  return {
    id: `turn-${turnId}`, type: 'assistant', text, role: 'user',
    timestamp: '', turnId,
  }
}

function botMsg(turnId: number, id: string, text: string): Message {
  return {
    id, type: 'assistant', text, role: 'assistant', timestamp: '', turnId,
  }
}

describe('turn attribution', () => {
  beforeEach(reset)

  it('renders the user bubble only on prompt_accepted', () => {
    useChatStore.getState().registerPendingPrompt(SID, {
      clientMsgId: 'c-1', text: 'hi', sentText: 'hi', attachments: [],
      timestamp: 'now',
    })
    expect(useChatStore.getState().messages).toHaveLength(0)

    const ok = useChatStore.getState().acceptPrompt(SID, 7, 'c-1')
    expect(ok).toBe(true)
    const msgs = useChatStore.getState().messages
    expect(msgs).toHaveLength(1)
    expect(msgs[0]).toMatchObject({ role: 'user', text: 'hi', turnId: 7 })

    // The ack is consumed once; a duplicate frame cannot double-insert.
    expect(useChatStore.getState().acceptPrompt(SID, 7, 'c-1')).toBe(false)
    expect(useChatStore.getState().messages).toHaveLength(1)
  })

  it('rejects without writing a message and hands the draft back', () => {
    useChatStore.getState().registerPendingPrompt(SID, {
      clientMsgId: 'c-2', text: 'draft', sentText: 'draft',
      attachments: [{ path: 'p', name: 'p' }], timestamp: 'now',
    })
    useChatStore.getState().rejectPrompt(SID, 'c-2', 'draft', 'busy')

    expect(useChatStore.getState().messages).toHaveLength(0)
    expect(useChatStore.getState().pendingPrompts[SID]).toBeUndefined()
    const rejected = useChatStore.getState().rejectedPrompt
    expect(rejected?.prompt.text).toBe('draft')
    expect(rejected?.prompt.attachments).toHaveLength(1)
    expect(rejected?.reason).toBe('busy')
  })

  it('ignores an ack carrying a different client_msg_id', () => {
    useChatStore.getState().registerPendingPrompt(SID, {
      clientMsgId: 'c-3', text: 'x', sentText: 'x', attachments: [], timestamp: '',
    })
    expect(useChatStore.getState().acceptPrompt(SID, 9, 'c-other')).toBe(false)
    expect(useChatStore.getState().messages).toHaveLength(0)
  })

  it('places a late frame inside its own turn, not below a newer one', () => {
    useChatStore.setState({
      messagesBySession: {
        [SID]: [userMsg(1, 'q1'), botMsg(1, 'a1', 'a1'), userMsg(2, 'q2')],
      },
      messages: [userMsg(1, 'q1'), botMsg(1, 'a1', 'a1'), userMsg(2, 'q2')],
    })
    useChatStore.getState().addMessageToSession(SID, botMsg(1, 'a1-late', 'late'))
    expect(useChatStore.getState().messages.map((m) => m.id))
      .toEqual(['turn-1', 'a1', 'a1-late', 'turn-2'])
  })

  it('merges thinking chunks into the turn tail and keeps turns apart', () => {
    useChatStore.setState({
      messagesBySession: { [SID]: [userMsg(1, 'q1')] },
      messages: [userMsg(1, 'q1')],
    })
    useChatStore.getState().mergeThinkingToSession(SID, 'a', 1)
    useChatStore.getState().mergeThinkingToSession(SID, 'b', 1)
    useChatStore.getState().addMessageToSession(SID, botMsg(1, 'a1', 'answer'))
    useChatStore.getState().mergeThinkingToSession(SID, 'c', 1)

    const msgs = useChatStore.getState().messages
    const thinking = msgs.filter((m) => m.type === 'thinking')
    expect(thinking).toHaveLength(2) // 'ab' before the answer, 'c' after it
    expect(messageText(thinking[0])).toBe('ab')
    expect(messageText(thinking[1])).toBe('c')
    expect(thinking.every((m) => m.turnId === 1)).toBe(true)
  })
})

describe('orderMessages', () => {
  it('keeps legacy rows first and groups frames by turn', () => {
    const legacy: Message = {
      id: 'old', type: 'assistant', text: 'old', role: 'assistant', timestamp: '',
    }
    const messages = [
      botMsg(2, 'b2', 'b2'),
      legacy,
      botMsg(2, 'b1', 'b1'),
      userMsg(2, 'q2'),
      botMsg(1, 'a1', 'a1'),
    ]
    const ordered = orderMessages(messages).map((m) => m.id)
    expect(ordered).toEqual(['old', 'a1', 'b2', 'b1', 'turn-2'])
  })

  it('sorts a fully read-back turn by seq', () => {
    const messages = [
      { ...botMsg(3, 'c', 'c'), seq: 30 },
      { ...userMsg(3, 'q3'), seq: 10 },
      { ...botMsg(3, 'a', 'a'), seq: 11 },
    ]
    expect(orderMessages(messages).map((m) => m.id)).toEqual(['turn-3', 'a', 'c'])
  })

  it('preserves arrival order for rows without turn identity', () => {
    const a: Message = { id: 'a', type: 'assistant', text: '', role: 'assistant', timestamp: '' }
    const b: Message = { id: 'b', type: 'assistant', text: '', role: 'assistant', timestamp: '' }
    expect(orderMessages([b, a]).map((m) => m.id)).toEqual(['b', 'a'])
  })
})