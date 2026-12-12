import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { ownedJob } from '$lib/server/gallery';
import { referenceImageUrl } from '$lib/server/creative';
export const GET: RequestHandler = async ({ locals, params }) => {
  if (!locals.viewer) return json({ error: 'Sign in required' }, { status: 401 });
  if (!/^fc-[A-Za-z0-9_-]{1,96}$/.test(params.id))
    return json({ error: 'Image not found' }, { status: 404 });
  const job = await ownedJob(locals.viewer, params.id);
  if (!job) return json({ error: 'Image not found' }, { status: 404 });
  const url = await referenceImageUrl(locals.viewer, params.id);
  if (!url) return json({ error: 'Image not found' }, { status: 404 });
  return json({ id: params.id, url, ...job }, { headers: { 'cache-control': 'private, no-store' } });
};
