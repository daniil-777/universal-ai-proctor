import { create } from 'zustand'

export interface SnackbarOptions {
  /** One optional action, such as Undo. */
  action?: { label: string; onAction: () => void }
  /** Milliseconds before it leaves by itself. Default 5 s, 8 s when there is an action. */
  duration?: number
}

interface SnackbarItem extends SnackbarOptions {
  id: number
  message: string
}

interface SnackbarState {
  queue: SnackbarItem[]
  show: (message: string, options?: SnackbarOptions) => number
  dismiss: (id?: number) => void
}

let nextId = 1

export const useSnackbarStore = create<SnackbarState>((set) => ({
  queue: [],
  show: (message, options) => {
    const id = nextId++
    set((state) => ({ queue: [...state.queue, { id, message, ...options }] }))
    return id
  },
  dismiss: (id) => {
    set((state) => ({ queue: id === undefined ? state.queue.slice(1) : state.queue.filter((item) => item.id !== id) }))
  },
}))

/** Imperative API: `snackbar.show('Saved')`. Messages queue and are shown one at a time. */
export const snackbar = {
  show: (message: string, options?: SnackbarOptions) => useSnackbarStore.getState().show(message, options),
  dismiss: (id?: number) => {
    useSnackbarStore.getState().dismiss(id)
  },
}
