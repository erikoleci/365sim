/** @type {import('tailwindcss').Config} */
export default {
  content: [
    './index.html',
    './App.tsx',
    './index.tsx',
    './components/**/*.{ts,tsx}',
    './services/**/*.{ts,tsx}',
  ],
  theme: {
    extend: {
      colors: {
        brand: {
          header: '#126e51',
          headerDark: '#0e553f',
          bg: '#333333',
          panel: '#3b3b3b',
          text: '#e4e4e4',
          textMuted: '#a3a3a3',
          yellow: '#ffdf1b',
          accent: '#26ffbe',
          divider: '#4e4e4e',
        },
        // components/casino/fun/rush (free-coin games)
        rush: { bg: '#0F212E', panel: '#1A2C38', accent: '#00E701', brand: '#FFB800', muted: '#7B8BA8', secondary: '#B1BAD3' },
      },
      fontFamily: {
        sans: ['Verdana', 'sans-serif'],
      },
      keyframes: {
        slipIn: {
          '0%': { opacity: '0', transform: 'translateY(-6px)' },
          '100%': { opacity: '1', transform: 'translateY(0)' },
        },
      },
      animation: {
        'slip-in': 'slipIn 180ms ease-out',
      },
    },
  },
  plugins: [],
};
