import { useGlassShine } from '../hooks/useGlassShine'
import { useCardControls } from '../hooks/useCardControls'
import { useLayout } from '../hooks/useLayout'
import { useConfigStore } from '../store'

interface Props {
  logoSrc?: string
}

export default function BrandCard({ logoSrc }: Props) {
  const shineRef = useGlassShine()
  const { breakpoint } = useLayout()
  const controlsRef = useCardControls({ storageKey: `brand-${breakpoint}` })
  const theme = useConfigStore((s) => s.settings.theme)
  const companyLogo = theme === 'dark' ? '/company-logo-dark.png' : '/company-logo-light.png'

  // Like the sidebar, the brand card shrinks with the window: on
  // narrow/medium only the small grape icon remains; the company
  // wordmark returns at wide.
  const isCompact = breakpoint !== 'wide'

  return (
    <div
      ref={controlsRef}
      className="absolute z-40 layout-spring top-[clamp(32px,5vh,48px)] left-[clamp(12px,2vw,20px)]"
    >
      <div
        ref={shineRef}
        className={`glass-card flex items-center select-none ${
          isCompact ? 'gap-0 px-1.5 py-1.5' : 'gap-2.5 px-3 py-2'
        }`}
      >
        {/* Grape icon — no background box, floats transparent on the glass */}
        <div
          className={`relative z-10 flex-shrink-0 flex items-center justify-center ${
            isCompact ? 'w-6 h-6' : 'w-7 h-7'
          }`}
        >
          {logoSrc ? (
            <img
              src={logoSrc}
              alt="Logo"
              className="w-full h-full object-contain"
              style={{ filter: 'drop-shadow(0 2px 4px rgba(0,0,0,0.18))' }}
            />
          ) : (
            <span className="text-lg">⚡</span>
          )}
        </div>
        {/* Company wordmark — hidden when compact so only the grape shows */}
        {!isCompact && (
          <img
            src={companyLogo}
            alt="Company"
            className="relative z-10 h-5 w-auto object-contain"
            style={{ filter: 'drop-shadow(0 1px 2px rgba(0,0,0,0.12))' }}
          />
        )}
      </div>
    </div>
  )
}
