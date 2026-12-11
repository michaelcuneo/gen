import { json } from '@sveltejs/kit';
import { Resource } from 'sst';
import type { RequestHandler } from './$types';

const modes = new Set(['design', 'photography', 'fast']);
const aspects = new Set(['square', 'landscape', 'portrait', 'wide', 'tall']);
const resolutions = new Set(['small', 'medium', 'large']);
const qualities = new Set(['draft', 'standard', 'high']);

export const POST: RequestHandler = async ({ request }) => {
  let body: unknown;
  try { body = await request.json(); }
  catch { return json({ error: 'Invalid request body.' }, { status: 400 }); }

  if (!body || typeof body !== 'object') {
    return json({ error: 'Invalid request.' }, { status: 400 });
  }
  const { prompt, mode, aspect, resolution, quality } = body as Record<string, unknown>;
  if (
    typeof prompt !== 'string' || !prompt.trim() || prompt.length > 2000 ||
    typeof mode !== 'string' || !modes.has(mode) ||
    typeof aspect !== 'string' || !aspects.has(aspect) ||
    typeof resolution !== 'string' || !resolutions.has(resolution) ||
    typeof quality !== 'string' || !qualities.has(quality)
  ) {
    return json({ error: 'Invalid prompt or generation settings.' }, { status: 400 });
  }

  // ModalUrl can retain the /generate suffix from the original deployment.
  const modal = Resource.ModalUrl.value.replace(/\/(generate|submit)\/?$/, '').replace(/\/$/, '');
  const token = Resource.ModalToken.value;
  if (!modal || !token) return json({ error: 'Modal is not configured.' }, { status: 503 });

  try {
    const response = await fetch(modal + '/submit', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer ' + token },
      body: JSON.stringify({ prompt: prompt.trim(), mode, aspect, resolution, quality }),
      signal: AbortSignal.timeout(20000)
    });
    if (!response.ok) {
      console.error('Modal submit failed', response.status, await response.text());
      return json({ error: 'Modal could not accept the generation job.' }, { status: 502 });
    }
    const result = await response.json() as { id?: string; status?: string };
    if (!result.id) throw new Error('No job ID returned');
    return json({ id: result.id, status: result.status ?? 'queued' }, { headers: { 'cache-control': 'no-store' } });
  } catch (error) {
    console.error('Modal job submission error', error);
    return json({ error: 'Could not reach the image backend.' }, { status: 504 });
  }
};
