import type { Handle } from '@sveltejs/kit';
import { getViewer } from '$lib/server/security';

export const handle: Handle = async ({ event, resolve }) => {
  event.locals.viewer = await getViewer(event.cookies);
  return resolve(event);
};
