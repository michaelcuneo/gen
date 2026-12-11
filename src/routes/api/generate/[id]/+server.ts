import { json } from '@sveltejs/kit';
import { Resource } from 'sst';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async ({ params }) => {
  const id = params.id;
  if (!/^fc-[a-zA-Z0-9_-]{1,96}$/.test(id)) {
    return json({ error: 'Invalid job ID.' }, { status: 400 });
  }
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
    return json(result, { headers: { 'cache-control': 'no-store' } });
  } catch (error) {
    console.error('Modal status error', error);
    return json({ error: 'Image backend unavailable.' }, { status: 504 });
  }
};
