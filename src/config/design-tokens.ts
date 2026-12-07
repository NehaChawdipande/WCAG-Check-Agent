export const TOKEN_HEX_MAP: Record<string, string> = {
  'bg-white': '#ffffff',
  'bg-slate-50': '#f8fafc',
  'bg-indigo-600': '#4f46e5',
  'bg-indigo-700': '#4338ca',
  'text-white': '#ffffff',
  'text-slate-900': '#0f172a',
  'text-slate-800': '#1e293b',
  'text-slate-700': '#334155',
  'text-slate-600': '#475569',
  'text-slate-400': '#94a3b8',
};

export const DESIGN_TOKENS = {
  surface: {
    card: 'rounded-xl border border-slate-200 bg-white p-6 shadow-sm',
    muted: 'rounded-lg bg-slate-50 p-4 border border-slate-200',
  },
  text: {
    heading: 'text-lg font-semibold text-slate-900',
    body: 'text-sm text-slate-700',
    muted: 'text-xs text-slate-600',
  },
  button: {
    primary:
      'inline-flex items-center justify-center rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 focus-visible:ring-offset-2',
    secondary:
      'inline-flex items-center justify-center rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-800 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 focus-visible:ring-offset-2',
  },
  form: {
    label: 'block text-sm font-medium text-slate-800 mb-1',
    input:
      'block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-600 focus:outline-none focus:ring-2 focus:ring-indigo-500',
  },
  focus: {
    ring: 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 focus-visible:ring-offset-2',
  },
};

export type DesignTokenCategory = keyof typeof DESIGN_TOKENS;
