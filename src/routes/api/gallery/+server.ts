import { json } from '@sveltejs/kit';
import { listImages } from '$lib/server/gallery';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async ({ locals }) => {
  if (!locals.viewer) return json({ error: 'Authentication required.' }, { status: 401 });
  try {
    const images = await listImages(locals.viewer);
    return json({ images }, { headers: { 'cache-control': 'private, no-store' } });
  } catch (error) {
    console.error('Gallery error:', error);
    return json({ error: 'Could not load your gallery.' }, { status: 503 });
  }
};
