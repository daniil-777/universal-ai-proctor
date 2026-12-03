import { Navigate, type RouteObject } from 'react-router'

import { AskWorkspace } from '@/workspaces/Ask'

import { Layout, NotFound, RouteError } from './Layout'
import { DesignGallery, InspectWorkspace, PipelinesWorkspace, ResultsWorkspace, ReviewWorkspace } from './lazyRoutes'

/** The five workspaces of spec/09, plus the design gallery. "/" opens Ask. */
export const routes: RouteObject[] = [
  {
    path: '/',
    element: <Layout />,
    errorElement: <RouteError />,
    children: [
      { index: true, element: <Navigate to="/ask" replace /> },
      { path: 'ask', element: <AskWorkspace /> },
      { path: 'inspect', element: <InspectWorkspace /> },
      { path: 'results', element: <ResultsWorkspace /> },
      { path: 'review', element: <ReviewWorkspace /> },
      { path: 'pipelines', element: <PipelinesWorkspace /> },
      { path: 'design', element: <DesignGallery /> },
      { path: '*', element: <NotFound /> },
    ],
  },
]
