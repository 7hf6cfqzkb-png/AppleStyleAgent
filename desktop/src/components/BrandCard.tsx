import { useGlassShine } from '../hooks/useGlassShine'
import { useCardControls } from '../hooks/useCardControls'
import { useLayout } from '../hooks/useLayout'

interface Props {
  logoSrc?: string
}

export default function BrandCard({ logoSrc }: Props) {
  const shineRef = useGlassShine()
  const { breakpoint } = useLayout()
  const controlsRef = useCardControls({ storageKey: `brand-${breakpoint}` })

  const isNarrow = breakpoint === 'narrow'

  return (
    <div
      ref={controlsRef}
      className={`absolute z-40 layout-spring ${isNarrow ? 'brand-hide-narrow' : 'top-[clamp(32px,5vh,48px)] left-[clamp(12px,2vw,20px)]'}`}
    >
      <div
        ref={shineRef}
        className="glass-card flex items-center gap-3 px-4 py-2.5 select-none"
      >
        <div className="relative z-10 w-8 h-8 rounded-lg overflow-hidden flex-shrink-0 bg-white/30 flex items-center justify-center">
          {logoSrc ? (
            <img src={logoSrc} alt="Logo" className="w-full h-full object-cover" />
          ) : (
            <span className="text-lg">⚡</span>
          )}
        </div>
        <span className="relative z-10 text-ui-title font-semibold tracking-tight text-ios-text-primary whitespace-nowrap">
          Your Agent
        </span>
      </div>
    </div>
  )
}
