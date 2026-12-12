import { json } from '@sveltejs/kit';
import { Resource } from 'sst';
import { listImages, listPending, ownedJob, persistImage } from '$lib/server/gallery';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async ({ locals }) => {
  const viewer = locals.viewer;
  if (!viewer) return json({ error: 'Authentication required.' }, { status: 401 });
  try {
    // Recover completed jobs after page reload or interrupted client polling.
    const pending = await listPending(viewer);
    const modal = Resource.ModalUrl.value.replace(/\/(generate|submit)\/?$/, '').replace(/\/$/, '');
    const token = Resource.ModalToken.value;
    for (const id of pending.slice(0, 4)) {
      try {
        const response = await fetch(modal + '/status/' + encodeURIComponent(id), {
          headers: { authorization: 'Bearer ' + token },
          signal: AbortSignal.timeout(3500)
        });
        if (!response.ok) continue;
        const result = await response.json();
        if (result.status !== 'completed' || !result.image) continue;
        const job = await ownedJob(viewer, id);
        if (job) await persistImage(viewer, id, job, result);
      } catch (error) {
        console.warn('Gallery recovery skipped:', id, error);
      }
    }
    const images = await listImages(viewer);
    return json({ images, pending: pending.length }, {
      headers: { 'cache-control': 'private, no-store' }
    });
  } catch (error) {
    console.error('Gallery error:', error);
    return json({ error: 'Could not load your gallery.' }, { status: 503 });
  }
};
