import { useEffect, useState } from 'react'
import { motion, AnimatePresence, useReducedMotion } from 'framer-motion'

// Apple-style "grape bloom" splash.
// The grape PNG has a transparent background, so:
//   - no card/box behind the icon (it floats directly on the gradient)
//   - the grape-tinted halo glows *through* the transparent areas
//   - a drop-shadow on the wrapper gives the icon depth without being clipped
//     (the img inside only animates blur/scale/opacity, so the parent's
//     drop-shadow stays intact and isn't overridden by framer's filter)
//
// Sequence (~2s):
//   1. deep plum gradient fades in
//   2. soft grape halo blooms behind the icon
//   3. icon materializes: scale 0.82 → 1, blur 18px → 0, opacity 0 → 1
//   4. company logo fades in below the grape
//   5. hold with a barely-perceptible float (−4px y)
//   6. exit: backdrop fades, halo contracts + fades, icon lifts + dissolves
// Reduced motion → plain cross-fade.

const grapeSrc = '/grape.png'
const HOLD_MS = 2200          // exit begins here — give the logo time to land
const EXIT_DURATION = 0.55    // → ~2.75s total

function pickCompanyLogo(): string {
  try {
    const t = localStorage.getItem('theme')
    return t === 'dark' ? '/company-logo-dark.png' : '/company-logo-light.png'
  } catch {
    return '/company-logo-light.png'
  }
}

function isDarkTheme(): boolean {
  try {
    return localStorage.getItem('theme') === 'dark'
  } catch {
    return false
  }
}

export default function Splash() {
  const [visible, setVisible] = useState(true)
  const reduce = useReducedMotion()
  const companyLogo = pickCompanyLogo()
  const dark = isDarkTheme()

  useEffect(() => {
    const t = setTimeout(() => setVisible(false), HOLD_MS)
    return () => clearTimeout(t)
  }, [])

  // Critically damped (bounce 0) — graceful, no overshoot on a non-momentum
  // entrance. Slower response for a weighty, unhurried feel.
  const spring = { type: 'spring' as const, bounce: 0, duration: 0.62 }

  return (
    <AnimatePresence>
      {visible && (
        <motion.div
          className={`splash-overlay ${dark ? 'dark' : ''}`}
          initial={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: EXIT_DURATION, ease: [0.42, 0, 0.2, 1] }}
        >
          {/* Soft grape-tinted halo — blooms behind the icon, contracts on exit */}
          {!reduce && (
            <motion.div
              className="splash-halo"
              initial={{ scale: 0.55, opacity: 0, filter: 'blur(34px)' }}
              animate={{ scale: 1, opacity: 1, filter: 'blur(22px)' }}
              exit={{ scale: 0.82, opacity: 0, filter: 'blur(40px)' }}
              transition={spring}
            />
          )}

          {/* Icon wrapper — drop-shadow lives here (parent) so framer's
              filter animation on the img doesn't clobber it */}
          <motion.div
            className="splash-icon-wrap"
            animate={reduce ? undefined : { y: [0, -4, 0] }}
            transition={reduce ? undefined : {
              duration: 2.0, ease: 'easeInOut', times: [0, 0.6, 1],
            }}
          >
            <motion.img
              src={grapeSrc}
              alt=""
              aria-hidden
              className="splash-grape"
              decoding="async"
              initial={reduce ? { opacity: 0 } : { scale: 0.82, opacity: 0, filter: 'blur(18px)' }}
              animate={reduce ? { opacity: 1 } : { scale: 1, opacity: 1, filter: 'blur(0px)' }}
              exit={reduce ? { opacity: 0 } : { scale: 1.06, opacity: 0, filter: 'blur(14px)' }}
              transition={reduce ? { duration: 0.3 } : spring}
            />
          </motion.div>

          {/* Product wordmark — the brand name, fading in just after the
              grape so the eye reads icon → name → company. */}
          <motion.div
            className="splash-wordmark"
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            transition={{ duration: 0.45, ease: [0.42, 0, 0.2, 1], delay: 0.15 }}
          >
            Agent Graps
          </motion.div>

          {/* Company logo — fades in right after the grape, no background */}
          <motion.img
            src={companyLogo}
            alt=""
            aria-hidden
            className="splash-company-logo"
            decoding="async"
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            transition={{ duration: 0.45, ease: [0.42, 0, 0.2, 1], delay: 0.2 }}
          />
        </motion.div>
      )}
    </AnimatePresence>
  )
}
