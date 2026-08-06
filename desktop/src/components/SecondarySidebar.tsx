import { useState, useRef, useEffect } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import { FileText, X, ChevronLeft, Minimize2, Files } from 'lucide-react'
import { useChatStore } from '../store'
import { useLayout } from '../hooks/useLayout'

const API_BASE = import.meta.env.VITE_API_URL || 'http://localhost:8000'

interface Props {
  onExpandChange?: (expanded: boolean) => void
}

export default function SecondarySidebar({ onExpandChange }: Props) {
  const [expanded, setExpanded] = useState(false)
  const [collapsed, setCollapsed] = useState(false)
  const [activeIdx, setActiveIdx] = useState(0)
  const allFiles = useChatStore((s) => s.previewFiles)
  const activeSessionId = useChatStore((s) => s.activeSessionId)
  const clearPreviewFiles = useChatStore((s) => s.clearPreviewFiles)
  const scrollRef = useRef<HTMLDivElement>(null)
  const { sidebarCompact } = useLayout()
  const [compactHover, setCompactHover] = useState(false)

  // Only show files from the active session
  const files = allFiles.filter((f) => f.sessionId === activeSessionId)

  useEffect(() => {
    onExpandChange?.(expanded)
  }, [expanded, onExpandChange])

  // Reset UI state when switching sessions
  useEffect(() => {
    setExpanded(false)
    setCollapsed(false)
    setActiveIdx(0)
  }, [activeSessionId])

  // Reset collapsed when new files arrive for this session
  useEffect(() => {
    if (files.length > 0) setCollapsed(false)
  }, [files.length])

  // Reset compact hover state when breakpoint changes
  useEffect(() => {
    setCompactHover(false)
  }, [sidebarCompact])

  // State 1: empty
  if (files.length === 0) return null

  const activeFile = files[activeIdx] || files[0]
  const isPreviewable = (name: string) =>
    /\.(html|htm|md|txt|json|xml|svg|csv|log|py|js|ts|css|java|c|cpp|h|hpp)$/i.test(name)

  const handleWheel = (e: React.WheelEvent) => {
    if (expanded) return
    e.preventDefault()
    setActiveIdx((i) => {
      if (e.deltaY > 0) return Math.min(i + 1, files.length - 1)
      return Math.max(i - 1, 0)
    })
  }

  return (
    <>
      {/* Collapsed: small file icon pill at the right edge */}
      <AnimatePresence>
        {collapsed && !expanded && (
          <motion.button
            initial={{ opacity: 0, x: 16 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: 16 }}
            onClick={() => setCollapsed(false)}
            className="absolute top-[clamp(80px,15vh,160px)] right-2 z-50 flex items-center gap-1.5 px-2 py-1.5 rounded-l-xl
                       glass-item-active text-ios-text-primary text-[11px]"
            title={`${files.length} files`}
          >
            <Files size={13} strokeWidth={1.5} />
            <span className="bg-blue-500 text-white text-[9px] rounded-full w-4 h-4 flex items-center justify-center leading-none">
              {files.length}
            </span>
          </motion.button>
        )}
      </AnimatePresence>

      {/* State 2 & 3: thumbnail card — compact icon-only when sidebarCompact, full card otherwise */}
      <AnimatePresence>
        {!expanded && !collapsed && (
          <motion.div
            initial={{ opacity: 0, x: 24 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: 24 }}
            transition={{ type: 'spring', stiffness: 320, damping: 30 }}
            className="self-center mr-[clamp(24px,3vw,36px)] flex-shrink-0 z-30 layout-spring"
            style={{ width: sidebarCompact && !compactHover ? 'auto' : 'clamp(160px, 18vw, 240px)', height: sidebarCompact && !compactHover ? 'auto' : 'clamp(220px, 38vh, 400px)' }}
          >
            <motion.div
              initial={false}
              animate={{ width: sidebarCompact && !compactHover ? 42 : '100%' }}
              transition={{ type: 'spring', stiffness: 420, damping: 34 }}
              onMouseEnter={() => sidebarCompact && setCompactHover(true)}
              onMouseLeave={() => sidebarCompact && setCompactHover(false)}
              className="glass-card no-specular h-full flex flex-col select-none overflow-hidden"
            >
              {sidebarCompact && !compactHover ? (
                /* Compact icon-only mode */
                <div className="relative z-10 flex flex-col items-center justify-center w-[42px] h-full min-h-[120px] gap-1.5 py-3">
                  <FileText size={16} strokeWidth={1.5} className="text-ios-text-secondary" />
                  <span className="bg-blue-500 text-white text-[9px] rounded-full min-w-[16px] h-4 flex items-center justify-center leading-none px-1">
                    {files.length}
                  </span>
                </div>
              ) : (
                /* Full thumbnail card */
                <div className="relative z-10 flex flex-col h-full overflow-hidden">
                  <div className="flex items-center gap-2 px-3 py-2 flex-shrink-0"
                       style={{ borderBottom: '0.5px solid rgba(128,128,128,0.15)' }}>
                    <FileText size={14} strokeWidth={1.5} className="text-ios-text-secondary" />
                    <span className="text-ui-caption text-ios-text-primary flex-1">Files</span>
                    <span className="text-[10px] text-ios-text-secondary">{activeIdx + 1}/{files.length}</span>
                    <button onClick={() => setCollapsed(true)}
                      className="text-ios-text-secondary hover:text-ios-text-primary transition-colors"
                      title="最小化">
                      <Minimize2 size={13} strokeWidth={1.5} />
                    </button>
                    <button onClick={clearPreviewFiles}
                      className="text-[10px] text-ios-text-secondary hover:text-ios-text-primary transition-colors mr-1">
                      Clear
                    </button>
                  </div>

                  {/* iOS-style scrollable file cards */}
                  <div ref={scrollRef} onWheel={handleWheel}
                    className="flex-1 overflow-y-auto px-2 py-2 space-y-1.5 snap-y snap-mandatory">
                    {files.map((f, i) => {
                      const isActive = i === activeIdx
                      const ext = f.name.split('.').pop()?.toLowerCase() || ''
                      return (
                        <motion.div
                          key={f.path}
                          animate={{ scale: isActive ? 1 : 0.94, opacity: isActive ? 1 : 0.6 }}
                          onClick={() => { setActiveIdx(i); setExpanded(true) }}
                          className={`px-2.5 py-2 rounded-xl cursor-pointer snap-center transition-colors ${
                            isActive ? 'glass-item-active text-ios-text-primary' : 'glass-item text-ios-text-secondary hover:text-ios-text-primary'
                          }`}
                        >
                          <div className="flex items-center gap-2">
                            <span className="text-[10px] font-mono text-ios-text-secondary/60 w-6">{ext}</span>
                            <span className="text-[11px] truncate flex-1">{f.name}</span>
                          </div>
                        </motion.div>
                      )
                    })}
                  </div>
                </div>
              )}
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* State 4: expanded full-width preview */}
      <AnimatePresence>
        {expanded && (
          <motion.div
            initial={{ opacity: 0, scale: 0.96 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.96 }}
            transition={{ type: 'spring', stiffness: 300, damping: 30 }}
            className="absolute inset-0 z-[100] flex flex-col"
            style={{ top: 'clamp(8px,1vh,16px)', bottom: 'clamp(8px,1vh,16px)', left: 'clamp(8px,1vw,16px)', right: 'clamp(8px,1vw,16px)' }}
          >
            <div className="glass-card no-specular w-full h-full flex flex-col">
              <div className="flex items-center gap-2 px-4 py-2 flex-shrink-0"
                   style={{ borderBottom: '0.5px solid rgba(128,128,128,0.15)' }}>
                <button onClick={() => setExpanded(false)}
                  className="flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] glass-item text-ios-text-secondary hover:text-ios-text-primary transition-all">
                  <Minimize2 size={13} strokeWidth={1.5} />
                  收起
                </button>
                <span className="text-ui-caption text-ios-text-primary flex-1 text-center truncate">{activeFile.name}</span>
                <div className="flex items-center gap-1">
                  <button onClick={() => setActiveIdx(Math.max(0, activeIdx - 1))} disabled={activeIdx === 0}
                    className="px-2 py-1 rounded-lg text-[11px] glass-item text-ios-text-secondary disabled:opacity-30 transition-all">
                    <ChevronLeft size={13} strokeWidth={1.5} />
                  </button>
                  <span className="text-[10px] text-ios-text-secondary w-10 text-center">{activeIdx + 1}/{files.length}</span>
                  <button onClick={() => setActiveIdx(Math.min(files.length - 1, activeIdx + 1))} disabled={activeIdx === files.length - 1}
                    className="px-2 py-1 rounded-lg text-[11px] glass-item text-ios-text-secondary disabled:opacity-30 transition-all">
                    <ChevronLeft size={13} strokeWidth={1.5} className="rotate-180" />
                  </button>
                </div>
                <button onClick={() => { setExpanded(false); setCollapsed(true) }}
                  className="text-[10px] text-ios-text-secondary hover:text-ios-text-primary transition-colors">
                  <X size={14} strokeWidth={1.5} />
                </button>
              </div>

              <div className="flex-1 overflow-hidden m-2 rounded-lg bg-white">
                {isPreviewable(activeFile.name) ? (
                  <iframe
                    src={`${API_BASE}/preview?path=${encodeURIComponent(activeFile.path)}`}
                    className="w-full h-full border-0"
                    title="Preview"
                    sandbox="allow-scripts"
                  />
                ) : (
                  <div className="flex flex-col items-center justify-center h-full gap-3 text-ios-text-secondary">
                    <FileText size={48} strokeWidth={1} />
                    <span className="text-ui-caption">{activeFile.name}</span>
                    <span className="text-[10px] opacity-60">不支持预览此文件类型</span>
                  </div>
                )}
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  )
}