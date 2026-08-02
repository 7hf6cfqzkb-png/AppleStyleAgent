import { useRef, useCallback } from 'react'

interface Props {
  value: string
  onChange: (value: string) => void
  onSubmit: () => void
  disabled: boolean
  placeholder?: string
}

export default function TextInput({ value, onChange, onSubmit, disabled, placeholder = 'Ask anything...' }: Props) {
  const ref = useRef<HTMLTextAreaElement>(null)

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      if (e.key === 'Enter' && !e.shiftKey) {
        // Strict: don't submit during ANY IME composition (pinyin, shuangpin, etc.)
        // Also check keyCode for older browsers that don't set isComposing reliably
        if (e.nativeEvent.isComposing || e.keyCode === 229) return
        e.preventDefault()
        if (value.trim() && !disabled) onSubmit()
      }
    },
    [value, disabled, onSubmit],
  )

  return (
    <textarea
      ref={ref}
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
}
