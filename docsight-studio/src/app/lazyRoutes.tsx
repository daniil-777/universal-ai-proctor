import { lazy } from 'react'

/**
 * Ask is the landing page and ships in the first chunk. Every other workspace is its own chunk, fetched from
 * the Studio's own origin when it is first opened. The shell is there at once; while a chunk is on its way the
 * content area says that it is loading, and on navigation the current page stays until the next one is ready.
 */
export const InspectWorkspace = lazy(() => import('@/workspaces/Inspect').then((module) => ({ default: module.InspectWorkspace })))
export const ResultsWorkspace = lazy(() => import('@/workspaces/Results').then((module) => ({ default: module.ResultsWorkspace })))
export const ReviewWorkspace = lazy(() => import('@/workspaces/Review').then((module) => ({ default: module.ReviewWorkspace })))
export const PipelinesWorkspace = lazy(() => import('@/workspaces/Pipelines').then((module) => ({ default: module.PipelinesWorkspace })))

/** The gallery is a review surface, not part of daily work. */
export const DesignGallery = lazy(() => import('@/design/DesignGallery').then((module) => ({ default: module.DesignGallery })))
