import { redirect, fail } from '@sveltejs/kit';
import { account, checkPassword, establishSession, normaliseEmail, checkSameOrigin, takeSlot } from '$lib/server/security';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = ({ locals }) => {
  if (locals.viewer) redirect(303, '/');
  return {};
};

export const actions: Actions = {
  default: async ({ request, cookies, getClientAddress, url }) => {
    if (!checkSameOrigin(request)) return fail(403, { message: 'Request origin rejected.' });
    const data = await request.formData();
    const email = normaliseEmail(String(data.get('email') || ''));
    const password = String(data.get('password') || '');
    if (email.length > 254 || password.length > 256 || !email.includes('@') || !password) {
      return fail(400, { message: 'Enter a valid email and password.' });
    }
    const ipLimit = await takeSlot('LOGIN-IP#' + getClientAddress(), '15m', 20, 900);
    const emailLimit = await takeSlot('LOGIN-EMAIL#' + email, '15m', 8, 900);
    if (!ipLimit.allowed || !emailLimit.allowed) return fail(429, { message: 'Too many attempts. Try again later.' });
    const user = await account(email);
    if (!user || !(await checkPassword(password, user.passwordHash))) {
      return fail(400, { message: 'Invalid email or password.' });
    }
    await establishSession(cookies, user.email, user.sessionVersion, url.protocol === 'https:');
    redirect(303, '/');
  }
};
