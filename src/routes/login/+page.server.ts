import { redirect, fail } from '@sveltejs/kit';
import { account, sendLoginCode, consumeLoginCode, establishSession, normaliseEmail, checkSameOrigin, takeSlot, refundSlot } from '$lib/server/security';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = ({ locals }) => {
  if (locals.viewer) redirect(303, '/');
  return {};
};

export const actions: Actions = {
  request: async ({ request, getClientAddress }) => {
    if (!checkSameOrigin(request)) return fail(403, { message: 'Request origin rejected.' });
    const data = await request.formData();
    const email = normaliseEmail(String(data.get('email') || ''));
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) {
      return fail(400, { message: 'Enter a valid email address.' });
    }
    const ipLimit = await takeSlot('LOGIN-IP#' + getClientAddress(), 'code-15m-v2', 10, 900);
    const emailLimit = await takeSlot('LOGIN-EMAIL#' + email, 'code-15m-v2', 3, 900);
    if (!ipLimit.allowed || !emailLimit.allowed) return fail(429, { message: 'Too many code requests. Try again later.' });
    const user = await account(email);
    if (user) {
      try { await sendLoginCode(email); }
      catch (error) {
        console.error('SES login email could not be sent', error);
        await Promise.all([
          refundSlot('LOGIN-IP#' + getClientAddress(), 'code-15m-v2', 900),
          refundSlot('LOGIN-EMAIL#' + email, 'code-15m-v2', 900)
        ]);
        return fail(503, { message: 'Unable to send the code right now. Try again shortly.' });
      }
    }
    return { sent: true, email, message: 'If this address has access, a six-digit code is on its way.' };
  },
  verify: async ({ request, cookies, getClientAddress, url }) => {
    if (!checkSameOrigin(request)) return fail(403, { message: 'Request origin rejected.' });
    const data = await request.formData();
    const email = normaliseEmail(String(data.get('email') || ''));
    const code = String(data.get('code') || '').trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !/^\d{6}$/.test(code)) return fail(400, { sent: true, email, message: 'Enter the six-digit code.' });
    const ipLimit = await takeSlot('VERIFY-IP#' + getClientAddress(), '15m', 30, 900);
    const emailLimit = await takeSlot('VERIFY-EMAIL#' + email, '15m', 10, 900);
    if (!ipLimit.allowed || !emailLimit.allowed) return fail(429, { sent: true, email, message: 'Too many attempts. Request another code later.' });
    const user = await account(email);
    if (!user || !(await consumeLoginCode(email, code))) return fail(400, { sent: true, email, message: 'That code is invalid or has expired.' });
    await establishSession(cookies, user.email, user.sessionVersion, url.protocol === 'https:');
    redirect(303, '/');
  }
};
