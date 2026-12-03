import { useEffect } from 'react'
import { create } from 'zustand'
import { persist } from 'zustand/middleware'

export type ThemeMode = 'system' | 'light' | 'dark'
export const THEME_STORAGE_KEY = 'docsight.studio.theme'

interface ThemeState {
  mode: ThemeMode
  setMode: (mode: ThemeMode) => void
}

/** The person's choice. `system` follows the operating system; public/theme-init.js reads the same key. */
export const useThemeStore = create<ThemeState>()(
  persist(
    (set) => ({
      mode: 'system',
      setMode: (mode) => {
        set({ mode })
      },
    }),
    { name: THEME_STORAGE_KEY },
  ),
)

/** Reflects the mode on <html>: no attribute means "follow the system" (see styles/base.css). */
export function applyTheme(mode: ThemeMode, root: HTMLElement = document.documentElement): void {
  if (mode === 'system') delete root.dataset.theme
  else root.dataset.theme = mode
}

/** Keeps <html data-theme> in step with the store. Mount once, at the root. */
export function useApplyTheme(): void {
  const mode = useThemeStore((state) => state.mode)
  useEffect(() => {
    applyTheme(mode)
  }, [mode])
}
