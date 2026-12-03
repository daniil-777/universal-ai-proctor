import { QueryClient } from '@tanstack/react-query'

import { shouldRetry } from '@/api/hooks'

/** Server state settings: fresh for 30 s, one retry for server and network failures, none for client errors. */
export function createQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: { staleTime: 30_000, retry: shouldRetry, retryDelay: 400, refetchOnWindowFocus: false },
    },
  })
}
