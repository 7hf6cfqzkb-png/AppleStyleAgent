import { useRef, useCallback, forwardRef } from 'react'

interface Props {
  value: string
  onChange: (value: string) => void
  onSubmit: () => void
  disabled: boolean
  placeholder?: string
  onUp?: () => void
  onDown?: () => void
}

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

  return (
    <textarea
      ref={textareaRef}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      onKeyDown={handleKeyDown}
      disabled={disabled}
      placeholder={placeholder}
      rows={1}
      className="w-full resize-none bg-transparent text-ui-body text-ios-text-primary
                 placeholder:text-ios-text-secondary outline-none py-2 px-0
                 disabled:opacity-50"
    />
  )
})

export default TextInput
