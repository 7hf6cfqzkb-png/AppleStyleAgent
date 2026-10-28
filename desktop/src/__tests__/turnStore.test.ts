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

  it('stores meta-only reasoning deltas without growing a text buffer', () => {
    useChatStore.setState({
      messagesBySession: { [SID]: [userMsg(1, 'q1')] },
      messages: [userMsg(1, 'q1')],
    })
    useChatStore.getState().applyReasoningDelta(
      SID, { chars: 120, preview: 'tail-120' }, 1,
    )
    useChatStore.getState().applyReasoningDelta(
      SID, { chars: 480, preview: 'tail-480' }, 1,
    )

    const msgs = useChatStore.getState().messages
    const thinking = msgs.filter((m) => m.type === 'thinking')
    // One block for the whole turn, not one per delta.
    expect(thinking).toHaveLength(1)
    expect(thinking[0].chars).toBe(480)
    expect(thinking[0].preview).toBe('tail-480')
    // Nothing to join: the reasoning itself stayed on the server.
    expect(messageText(thinking[0])).toBe('')
  })

  it('appends full-text reasoning deltas to chunks when opted in', () => {
    useChatStore.setState({
      messagesBySession: { [SID]: [userMsg(1, 'q1')] },
      messages: [userMsg(1, 'q1')],
    })
    useChatStore.getState().applyReasoningDelta(
      SID, { text: 'alpha', chars: 5 }, 1,
    )
    useChatStore.getState().applyReasoningDelta(
      SID, { text: 'beta', chars: 9 }, 1,
    )

    const thinking = useChatStore.getState().messages
      .filter((m) => m.type === 'thinking')
    expect(thinking).toHaveLength(1)
    expect(messageText(thinking[0])).toBe('alphabeta')
    expect(thinking[0].chars).toBe(9)
  })

  it('does not touch a later turn when a delta for an older turn arrives', () => {
    useChatStore.setState({
      messagesBySession: {
        [SID]: [userMsg(1, 'q1'), botMsg(2, 'a2', 'answer-2')],
      },
      messages: [userMsg(1, 'q1'), botMsg(2, 'a2', 'answer-2')],
    })
    useChatStore.getState().applyReasoningDelta(
      SID, { chars: 10, preview: 'p' }, 1,
    )
    const msgs = useChatStore.getState().messages
    // Reasoning for turn 1 lands inside turn 1, before turn 2's answer.
    expect(msgs.map((m) => m.id).slice(0, 2)).toEqual(['turn-1', msgs[1].id])
    expect(msgs[1].type).toBe('thinking')
    expect(msgs[1].turnId).toBe(1)
    expect(msgs[2].id).toBe('a2')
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