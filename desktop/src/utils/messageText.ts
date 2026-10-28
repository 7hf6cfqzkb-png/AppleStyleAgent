import type { Message } from '../types'

/** Full text of a message — joined lazily so streaming never rebuilds it per chunk. */
export function messageText(m: Pick<Message, 'text' | 'chunks'>): string {
  if (m.chunks && m.chunks.length > 0) return m.chunks.join('')
  return m.text || ''
}

/** First `max` characters without joining the whole chunk list. */
export function messagePreview(m: Pick<Message, 'text' | 'chunks'>, max = 60): string {
  if (m.chunks && m.chunks.length > 0) {
    let out = ''
    for (const c of m.chunks) {
      out += c
      if (out.length >= max) break
    }
    return out.slice(0, max)
  }
  return (m.text || '').slice(0, max)
}

/** Character count without materialising the joined string. */
export function messageTextLength(m: Pick<Message, 'text' | 'chunks'>): number {
  if (m.chunks && m.chunks.length > 0) {
    let n = 0
    for (const c of m.chunks) n += c.length
    return n
  }
  return (m.text || '').length
}