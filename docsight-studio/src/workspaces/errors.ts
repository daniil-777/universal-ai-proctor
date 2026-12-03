import { ApiError } from '@/api/client'
import type { Translate } from '@/i18n'

/** A message for a failed request: the service's own detail when it sent one, a plain sentence otherwise. */
export function describeError(error: unknown, t: Translate): string {
  if (error instanceof ApiError) {
    if (error.code === 'network_error') return t('error.network')
    if (error.code === 'invalid_response') return t('error.invalidResponse')
    if (error.code === 'api.unauthorized') return t('error.unauthorized')
    if (error.code === 'api.not_implemented') return t('error.notYet', { detail: error.message })
    return error.message
  }
  return t('error.unknown')
}
