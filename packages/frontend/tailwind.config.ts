import type { Config } from 'tailwindcss';

/**
 * Design tokens from the reference design system (IPR_DESIGN_SYSTEM.md).
 * Colours below are the only place those hex values live; pages use the token names.
 */
const config: Config = {
  content: [
    './src/**/*.{js,ts,jsx,tsx,mdx}'
  ],
  theme: {
    extend: {
      colors: {
        // Institutional crimson scale (reference --color-primary-*)
        primary: {
          50: '#fff1f2',
          100: '#ffe4e6',
          200: '#fecdd3',
          300: '#fda4af',
          400: '#fb7185',
          500: '#f43f5e',
          600: '#e11d48',
          700: '#be123c',
          800: '#9f1239',
          900: '#881337',
          950: '#4c0519'
        },
        brand: {
          DEFAULT: '#9b0000', // active pills, links, calendar highlights
          hover: '#7a0000',
          deep: '#821313', // primary action buttons
          deeper: '#5a0d0d',
          dark: '#6b0f0f',
          muted: '#903636' // certified badge / link accents
        },
        forest: {
          DEFAULT: '#4a5f51', // dossier section header bars
          dark: '#3a4b40',
          light: '#6fa881'
        },
        canvas: {
          DEFAULT: '#f8f6f0', // warm cream page background (ModernLayout)
          alt: '#fafafa',
          card: '#fcfbf9',
          sand: '#f4f2eb',
          line: '#e8e4d9', // warm parchment border
          lineStrong: '#dcd6cc',
          footer: '#f1e9e7',
          urgent: '#fcecec'
        }
      },
      fontFamily: {
        sans: ['Inter', 'system-ui', 'sans-serif'],
        serif: ['"Playfair Display"', 'serif']
      },
      boxShadow: {
        card: '0 1px 2px rgba(0,0,0,0.02)',
        float: '0 10px 30px rgba(0,0,0,0.04)',
        pop: '0 20px 50px rgba(0,0,0,0.15)'
      },
      keyframes: {
        'red-glow': {
          '0%, 100%': { opacity: '0.2', transform: 'scale(1) translate(0, 0)' },
          '50%': { opacity: '0.5', transform: 'scale(1.2) translate(5%, 5%)' }
        }
      },
      animation: {
        'red-glow': 'red-glow 6s ease-in-out infinite'
      }
    }
  },
  plugins: []
};

export default config;
