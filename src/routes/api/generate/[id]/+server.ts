import { json } from '@sveltejs/kit';
import { Resource } from 'sst';
import type { RequestHandler } from './$types';
import { ownedJob, persistImage } from '$lib/server/gallery';

export const GET: RequestHandler = async ({ params, locals }) => {
  const viewer = locals.viewer;
  if (!viewer) return json({ error: 'Authentication required.' }, { status: 401 });
  const id = params.id;
  if (!/^fc-[a-zA-Z0-9_-]{1,96}$/.test(id)) {
    return json({ error: 'Invalid job ID.' }, { status: 400 });
  }
  const job = await ownedJob(viewer, id);
  if (!job) return json({ error: 'Job not found.' }, { status: 404 });
  const modal = Resource.ModalUrl.value.replace(/\/(generate|submit)\/?$/, '').replace(/\/$/, '');
  const token = Resource.ModalToken.value;
  if (!modal || !token) return json({ error: 'Modal is not configured.' }, { status: 503 });
  try {
    const response = await fetch(modal + '/status/' + encodeURIComponent(id), {
      headers: { authorization: 'Bearer ' + token },
      signal: AbortSignal.timeout(15000)
    });
    if (!response.ok) {
      console.error('Modal status failed', response.status);
      return json({ error: 'Unable to retrieve generation status.' }, { status: 502 });
    }
    const result = await response.json();
    if (result.status === 'completed' && result.image) {
      await persistImage(viewer, id, job, result);
    }
    return json(result, { headers: { 'cache-control': 'no-store' } });
  } catch (error) {
    console.error('Modal status error', error);
    return json({ error: 'Image backend unavailable.' }, { status: 504 });
  }
};
