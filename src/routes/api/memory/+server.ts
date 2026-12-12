import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { checkSameOrigin } from '$lib/server/security';
import { getCreativeMemory, saveCreativeMemory } from '$lib/server/creative';
export const GET: RequestHandler = async ({ locals }) => {
  if (!locals.viewer) return json({ error: 'Sign in required' }, { status: 401 });
  const notes = await getCreativeMemory(locals.viewer);
  return json({ notes }, { headers: { 'cache-control': 'private, no-store' } });
};
export const PUT: RequestHandler = async ({ locals, request }) => {
  if (!locals.viewer) return json({ error: 'Sign in required' }, { status: 401 });
  if (!checkSameOrigin(request)) return json({ error: 'Origin rejected' }, { status: 403 });
  let body: unknown;
  try { body = await request.json(); } catch { return json({ error: 'Invalid JSON' }, { status: 400 }); }
  if (!body || typeof body !== 'object' || typeof (body as {notes?:unknown}).notes !== 'string' ||
      (body as {notes:string}).notes.length > 1500) {
    return json({ error: 'Creative memory must be 1,500 characters or fewer.' }, { status: 400 });
  }
  await saveCreativeMemory(locals.viewer, (body as {notes:string}).notes.trim());
  return json({ saved: true }, { headers: { 'cache-control': 'private, no-store' } });
};
