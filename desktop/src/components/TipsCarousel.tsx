import { useState, useEffect, useRef } from 'react'
import { motion } from 'framer-motion'
import { Lightbulb, Zap, MousePointerClick, Sparkles, BookOpen, Keyboard } from 'lucide-react'

const API_BASE = (import.meta as any).env?.VITE_API_URL || 'http://localhost:8000'

const ICONS = [Lightbulb, Zap, MousePointerClick, Sparkles, BookOpen, Keyboard]
const COLORS = [
  'text-amber-400', 'text-sky-400', 'text-emerald-400',
  'text-violet-400', 'text-rose-400', 'text-cyan-400',
]

interface Props {
  streaming: boolean
}

function RippleText({ text, animate }: { text: string; animate: boolean }) {
  if (!animate) return <span className="text-ios-text-primary/85">{text}</span>
  return (
    <span className="text-ios-text-primary/85">
      {text.split('').map((ch, i) => (
        <motion.span
          key={i}
          className="inline-block"
          animate={{ y: [0, -4, 0] }}
          transition={{
            duration: 0.6,
            delay: i * 0.04,
            repeat: Infinity,
            repeatDelay: 3,
            ease: 'easeInOut',
          }}
        >
          {ch === ' ' ? ' ' : ch}
        </motion.span>
      ))}
    </span>
  )
}

export default function TipsCarousel({ streaming }: Props) {
  const [tips, setTips] = useState<string[]>([])
  const [index, setIndex] = useState(0)
  const timerRef = useRef<ReturnType<typeof setInterval>>()

  useEffect(() => {
    fetch(`${API_BASE}/tips`)
      .then((r) => r.json())
      .then((d) => { if (d.tips?.length) setTips(d.tips) })
      .catch(() => {})
  }, [])

  useEffect(() => {
    if (tips.length === 0) return
    timerRef.current = setInterval(() => setIndex((i) => (i + 1) % tips.length), 5000)
    return () => clearInterval(timerRef.current)
  }, [tips.length])

  if (tips.length === 0) return null

  const Icon = ICONS[index % ICONS.length]
  const color = COLORS[index % COLORS.length]

  return (
    <div className="flex items-center gap-2.5 px-4 py-2 rounded-full glass-item"
         style={{ fontSize: '13px', lineHeight: '1.4' }}>
      <Icon size={13} strokeWidth={1.5} className={`flex-shrink-0 ${color}`} />
      <RippleText text={tips[index]} animate={streaming} />
    </div>
  )
}