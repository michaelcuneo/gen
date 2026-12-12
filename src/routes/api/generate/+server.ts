import { json } from '@sveltejs/kit';
import { Resource } from 'sst';
import type { RequestHandler } from './$types';
import { checkSameOrigin, takeSlot } from '$lib/server/security';
import { recordJob, ownedJob } from '$lib/server/gallery';
import { getCreativeMemory, getRecentCreativePrompts, referenceImageUrl } from '$lib/server/creative';

const modes = new Set(['design', 'photography', 'fast', 'edit']);
const aspects = new Set(['square', 'landscape', 'portrait', 'wide', 'tall']);
const resolutions = new Set(['small', 'medium', 'large', '4k', '6k', '8k']);
const qualities = new Set(['draft', 'standard', 'high']);

export const POST: RequestHandler = async ({ request, locals }) => {
  const viewer = locals.viewer;
  if (!viewer) return json({ error: 'Sign in to generate images.' }, { status: 401 });
  if (!checkSameOrigin(request)) return json({ error: 'Origin denied.' }, { status: 403 });
  let body: unknown;
  try { body = await request.json(); }
  catch { return json({ error: 'Invalid request body.' }, { status: 400 }); }

  if (!body || typeof body !== 'object') {
    return json({ error: 'Invalid request.' }, { status: 400 });
  }
  const { prompt, mode, aspect, resolution, quality, sourceId, useMemory } = body as Record<string, unknown>;
  if (
    typeof prompt !== 'string' || !prompt.trim() || prompt.length > 12000 ||
    typeof mode !== 'string' || !modes.has(mode) ||
    typeof aspect !== 'string' || !aspects.has(aspect) ||
    typeof resolution !== 'string' || !resolutions.has(resolution) ||
    typeof quality !== 'string' || !qualities.has(quality) ||
    (useMemory !== undefined && typeof useMemory !== 'boolean') ||
    (mode === 'edit' && (typeof sourceId !== 'string' || !/^fc-[A-Za-z0-9_-]{1,96}$/.test(sourceId)))
  ) {
    return json({ error: 'Invalid prompt or generation settings.' }, { status: 400 });
  }

  // ModalUrl can retain the /generate suffix from the original deployment.
  const modal = Resource.ModalUrl.value.replace(/\/(generate|submit)\/?$/, '').replace(/\/$/, '');
  const token = Resource.ModalToken.value;
  if (!modal || !token) return json({ error: 'Modal is not configured.' }, { status: 503 });

  let sourceUrl: string | undefined;
  if (mode === 'edit') {
    const source = await ownedJob(viewer, sourceId as string);
    if (!source) return json({ error: 'Reference image not found.' }, { status: 404 });
    sourceUrl = (await referenceImageUrl(viewer, sourceId as string)) || undefined;
    if (!sourceUrl) return json({ error: 'Reference image not found.' }, { status: 404 });
  }
  const originalPrompt = prompt.trim();
  let finalPrompt = originalPrompt;
  if (useMemory === true && originalPrompt.length < 11900) {
    const notes = await getCreativeMemory(viewer);
    const recent = await getRecentCreativePrompts(viewer);
    const context = [
      ...(notes ? ['Creative preferences: ' + notes] : []),
      ...(recent.length ? ['Earlier ideas (context only): ' + recent.join(' | ')] : [])
    ].join('\n');
    // Preserve the complete user instruction; truncate optional context instead.
    const room = Math.max(0, 16000 - originalPrompt.length - 2);
    if (context && room > 0) finalPrompt = context.slice(0, Math.min(room, 3000)) + '\n\n' + originalPrompt;
  }
  // Atomic, persistent usage limits. One GPU submission consumes a quota slot.
  const minute = await takeSlot(viewer.accountId, 'generate-60s', 3, 60);
  if (!minute.allowed) return json({ error: 'Too many generations. Try again shortly.', retryAfter: minute.reset }, { status: 429, headers: { 'retry-after': String(Math.max(1, minute.reset - Math.floor(Date.now() / 1000))) } });
  const daily = await takeSlot(viewer.accountId, 'generate-day', 30, 86400);
  if (!daily.allowed) {
    const reset = daily.reset;
    return json({ error: 'Generation limit reached. Try again after the limit resets.', retryAfter: reset }, {
      status: 429, headers: { 'retry-after': String(Math.max(1, reset - Math.floor(Date.now() / 1000))) }
    });
  }
  try {
    const response = await fetch(modal + '/submit', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer ' + token },
      body: JSON.stringify({ prompt: finalPrompt, mode, aspect, resolution, quality, ...(sourceUrl ? { source_url: sourceUrl } : {}) }),
      signal: AbortSignal.timeout(20000)
    });
    if (!response.ok) {
      console.error('Modal submit failed', response.status, await response.text());
      return json({ error: 'Modal could not accept the generation job.' }, { status: 502 });
    }
    const result = await response.json() as { id?: string; status?: string };
    if (!result.id) throw new Error('No job ID returned');
    await recordJob(viewer, result.id, {
      prompt: prompt.trim(), mode, aspect, resolution, quality,
      ...(mode === 'edit' ? { sourceId: sourceId as string } : {})
    });
    return json({ id: result.id, status: result.status ?? 'queued' }, { headers: { 'cache-control': 'no-store' } });
  } catch (error) {
    console.error('Modal job submission error', error);
    return json({ error: 'Could not reach the image backend.' }, { status: 504 });
  }
};
