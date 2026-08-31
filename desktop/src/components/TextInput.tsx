import { useRef, useCallback, useEffect, forwardRef } from 'react'

interface Props {
  value: string
  onChange: (value: string) => void
  onSubmit: () => void
  disabled: boolean
  placeholder?: string
  onUp?: () => void
  onDown?: () => void
}

const MIN_ROWS = 1
const MAX_ROWS = 12

const TextInput = forwardRef<HTMLTextAreaElement, Props>(function TextInput(
  { value, onChange, onSubmit, disabled, onUp, onDown, placeholder = 'Ask anything...' },
  ref,
) {
  const innerRef = useRef<HTMLTextAreaElement>(null)
  const textareaRef = (ref as React.RefObject<HTMLTextAreaElement>) || innerRef

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      if (e.key === 'ArrowUp' && onUp) {
        e.preventDefault()
        onUp()
        return
      }
      if (e.key === 'ArrowDown' && onDown) {
        e.preventDefault()
        onDown()
        return
      }
      if (e.key === 'Enter' && !e.shiftKey) {
        if (e.nativeEvent.isComposing || e.keyCode === 229) return
        e.preventDefault()
        if (value.trim() && !disabled) onSubmit()
      }
    },
    [value, disabled, onSubmit, onUp, onDown],
  )

  // Auto-resize: shrink to 0 so scrollHeight measures full content,
  // then clamp between MIN_ROWS and MAX_ROWS.
  const adjustHeight = useCallback(() => {
    const el = textareaRef.current
    if (!el) return
    el.style.height = '0px'
    const lineHeight = parseFloat(getComputedStyle(el).lineHeight) || 20
    const minH = lineHeight * MIN_ROWS
    const maxH = lineHeight * MAX_ROWS
    const scrollH = el.scrollHeight
    el.style.height = `${Math.min(Math.max(scrollH, minH), maxH)}px`
    el.style.overflowY = scrollH > maxH ? 'auto' : 'hidden'
  }, [textareaRef])

  // Adjust on value change and on window resize (line-wrapping changes)
  useEffect(() => { adjustHeight() }, [value, adjustHeight])
  useEffect(() => {
    window.addEventListener('resize', adjustHeight)
    return () => window.removeEventListener('resize', adjustHeight)
  }, [adjustHeight])

  return (
    <textarea
      ref={textareaRef}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      onKeyDown={handleKeyDown}
      disabled={disabled}
      placeholder={placeholder}
      rows={MIN_ROWS}
      className="w-full resize-none bg-transparent text-ui-body text-ios-text-primary
                 placeholder:text-ios-text-secondary outline-none py-2 px-0
                 disabled:opacity-50"
    />
  )
})

export default TextInput
