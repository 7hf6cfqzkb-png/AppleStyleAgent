import type { Config } from 'tailwindcss'

export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  darkMode: 'class',
  theme: {
    extend: {
      screens: {
        'sidebar': '900px',
        'compact': '600px',
      },
      colors: {
        'ios-bg': 'var(--bg-primary)',
        'ios-sidebar': 'var(--bg-sidebar)',
        'ios-text-primary': 'var(--text-primary)',
        'ios-text-secondary': 'var(--text-secondary)',
        'ios-border': 'var(--border)',
      },
      fontFamily: {
        sans: ["-apple-system", "'Segoe UI Variable'", "sans-serif"],
        mono: ["'SF Mono'", "'Cascadia Code'", "'Fira Code'", "monospace"],
      },
      fontSize: {
        'ui-title': ['15px', { fontWeight: '600' }],
        'ui-body': ['14px', { fontWeight: '400' }],
        'ui-caption': ['12px', { fontWeight: '400' }],
        'ui-code': ['13px', { fontWeight: '400' }],
      },
      borderRadius: {
        'ios': '18px',
      },
      boxShadow: {
        'ios-sm': '0 1px 3px rgba(0,0,0,0.3)',
        'ios-md': '0 4px 12px rgba(0,0,0,0.4)',
        'ios-lg': '0 8px 30px rgba(0,0,0,0.5)',
        'ios-xl': '0 20px 60px rgba(0,0,0,0.6)',
      },
    },
  },
  plugins: [],
} satisfies Config
