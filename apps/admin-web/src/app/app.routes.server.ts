import { RenderMode, ServerRoute } from '@angular/ssr';

/**
 * The admin app is an authenticated application: its screens render on the
 * client so the session cookie never has to be forwarded to the server renderer.
 * The server still serves the shell and static assets.
 */
export const serverRoutes: ServerRoute[] = [
  {
    path: '**',
    renderMode: RenderMode.Client,
  },
];
