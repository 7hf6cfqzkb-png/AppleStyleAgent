import { useState } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import { Check, X } from 'lucide-react'

interface AskUserOption {
  label: string
  description: string
}

interface AskUserData {
  question: string
  options: AskUserOption[]
  multi_select: boolean
}

interface Props {
  data: AskUserData | null
  onAnswer: (selected: string[]) => void
}

export default function AskUserModal({ data, onAnswer }: Props) {
  const [selected, setSelected] = useState<string[]>([])

  if (!data) return null

  const toggle = (label: string) => {
    if (data.multi_select) {
      setSelected((prev) =>
        prev.includes(label) ? prev.filter((l) => l !== label) : [...prev, label]
      )
    } else {
      setSelected([label])
    }
  }

  const handleSubmit = () => {
    onAnswer(selected)
    setSelected([])
  }

  return (
    <AnimatePresence>
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        className="fixed inset-0 z-[100] flex items-center justify-center bg-black/30 backdrop-blur-sm"
      >
        <motion.div
          initial={{ opacity: 0, scale: 0.94, y: 20 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={{ opacity: 0, scale: 0.94, y: 20 }}
          transition={{ type: 'spring', stiffness: 350, damping: 28 }}
          className="glass-panel rounded-2xl p-6 max-w-md w-[90%] shadow-2xl"
        >
          <h3 className="text-ui-title font-semibold text-ios-text-primary mb-1">
            {data.question}
          </h3>
          <p className="text-ui-caption text-ios-text-secondary mb-4">
            {data.multi_select ? 'Select all that apply' : 'Select one option'}
          </p>

          <div className="space-y-2 mb-5">
            {data.options.map((opt) => {
              const isSelected = selected.includes(opt.label)
              return (
                <button
                  key={opt.label}
                  onClick={() => toggle(opt.label)}
                  className={`w-full text-left px-4 py-3 rounded-xl transition-all duration-150 border ${
                    isSelected
                      ? 'glass-item-active border-blue-400/30 text-ios-text-primary'
                      : 'glass-item border-transparent text-ios-text-secondary hover:text-ios-text-primary'
                  }`}
                >
                  <div className="flex items-center gap-3">
                    <div
                      className={`w-5 h-5 rounded-md flex items-center justify-center flex-shrink-0 border transition-colors ${
                        isSelected
                          ? 'bg-blue-500 border-blue-500'
                          : 'border-ios-border'
                      }`}
                    >
                      {isSelected && <Check size={12} strokeWidth={3} className="text-white" />}
                    </div>
                    <div>
                      <div className="text-ui-body font-medium">{opt.label}</div>
                      {opt.description && (
                        <div className="text-ui-caption text-ios-text-secondary mt-0.5">
                          {opt.description}
                        </div>
                      )}
                    </div>
                  </div>
                </button>
              )
            })}
          </div>

          <div className="flex justify-end gap-2">
            <button
              onClick={() => onAnswer([])}
              className="flex items-center gap-1.5 px-4 py-2 rounded-xl text-ui-caption
                         glass-item text-ios-text-secondary transition-all duration-150"
            >
              <X size={13} strokeWidth={1.5} />
              Cancel
            </button>
            <button
              onClick={handleSubmit}
              disabled={selected.length === 0}
              className="flex items-center gap-1.5 px-4 py-2 rounded-xl text-ui-caption
                         glass-item-active text-ios-text-primary transition-all duration-150
                         disabled:opacity-40"
            >
              <Check size={13} strokeWidth={1.5} />
              Confirm
            </button>
          </div>
        </motion.div>
      </motion.div>
    </AnimatePresence>
  )
}
