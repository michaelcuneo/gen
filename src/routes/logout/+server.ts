import { redirect } from '@sveltejs/kit';
import { checkSameOrigin, endSession } from '$lib/server/security';
import type { RequestHandler } from './$types';

export const POST: RequestHandler = async ({ request, cookies }) => {
  if (!checkSameOrigin(request)) return new Response('Forbidden', { status: 403 });
  endSession(cookies);
  redirect(303, '/login');
};
