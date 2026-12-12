import { createHash, randomBytes, scrypt as scryptCallback, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { SignJWT, jwtVerify } from 'jose';
import { Resource } from 'sst';
import { DynamoDBClient, GetItemCommand, UpdateItemCommand } from '@aws-sdk/client-dynamodb';
import type { Cookies } from '@sveltejs/kit';

const db = new DynamoDBClient({});
const scrypt = promisify(scryptCallback);
const cookieName = 'gen_session';
const loginTTL = 60 * 60 * 24 * 7;

export function normaliseEmail(email: string) { return email.trim().toLowerCase(); }
export function accountKey(email: string) { return 'USER#' + createHash('sha256').update(normaliseEmail(email)).digest('hex'); }
export function safeCompare(a: string, b: string): boolean {
  const one = Buffer.from(a), two = Buffer.from(b);
  return one.length === two.length && timingSafeEqual(one, two);
}

function key() {
  const secret = Resource.SessionKey.value;
  if (!secret || Buffer.byteLength(secret) < 32) throw new Error('SessionKey must be at least 32 bytes');
  return new TextEncoder().encode(secret);
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const derived = await scrypt(password, salt, 64) as Buffer;
  return 'scrypt:' + salt.toString('hex') + ':' + derived.toString('hex');
}
export async function checkPassword(password: string, stored: string): Promise<boolean> {
  const parts = stored.split(':');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const salt = Buffer.from(parts[1], 'hex');
  const expected = Buffer.from(parts[2], 'hex');
  if (salt.length !== 16 || expected.length !== 64) return false;
  const actual = await scrypt(password, salt, 64) as Buffer;
  return timingSafeEqual(actual, expected);
}

export async function account(email: string) {
  const response = await db.send(new GetItemCommand({
    TableName: Resource.GenAccounts.name,
    Key: { pk: { S: accountKey(email) } },
    ConsistentRead: true
  }));
  const item = response.Item;
  if (!item?.email?.S || !item?.passwordHash?.S || item.disabled?.BOOL) return null;
  return { email: item.email.S, passwordHash: item.passwordHash.S, sessionVersion: Number(item.sessionVersion?.N || '1') };
}

export type Viewer = { email: string; accountId: string };
export async function getViewer(cookies: Cookies): Promise<Viewer | null> {
  const token = cookies.get(cookieName);
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, key(), { issuer: 'gen', audience: 'gen-web', algorithms: ['HS256'] });
    if (typeof payload.email !== 'string' || typeof payload.sub !== 'string' || typeof payload.version !== 'number') return null;
    const user = await account(payload.email);
    if (!user || user.sessionVersion !== payload.version || accountKey(user.email) !== payload.sub) return null;
    return { email: user.email, accountId: payload.sub };
  } catch { return null; }
}

export async function establishSession(cookies: Cookies, email: string, version: number, secure = true) {
  const token = await new SignJWT({ email: normaliseEmail(email), version })
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuer('gen').setAudience('gen-web').setSubject(accountKey(email))
    .setIssuedAt().setExpirationTime(loginTTL + 's').sign(key());
  cookies.set(cookieName, token, {
    path: '/', httpOnly: true, secure, sameSite: 'lax', maxAge: loginTTL
  });
}
export function endSession(cookies: Cookies) { cookies.delete(cookieName, { path: '/' }); }

export function checkSameOrigin(request: Request): boolean {
  const origin = request.headers.get('origin');
  if (!origin) return false;
  try { return new URL(origin).origin === new URL(request.url).origin; } catch { return false; }
}

export async function takeSlot(owner: string, scope: string, limit: number, seconds: number) {
  const now = Math.floor(Date.now() / 1000);
  const windowStart = Math.floor(now / seconds) * seconds;
  const pk = owner + '#' + scope + '#' + windowStart;
  try {
    const response = await db.send(new UpdateItemCommand({
      TableName: Resource.GenLimits.name,
      Key: { pk: { S: pk } },
      UpdateExpression: 'SET #expiresAt = :expires ADD #count :one',
      ConditionExpression: 'attribute_not_exists(#count) OR #count < :limit',
      ExpressionAttributeNames: { '#count': 'requests', '#expiresAt': 'expiresAt' },
      ExpressionAttributeValues: {
        ':expires': { N: String(windowStart + seconds + 86400) },
        ':one': { N: '1' }, ':limit': { N: String(limit) }
      },
      ReturnValues: 'UPDATED_NEW'
    }));
    return { allowed: true, remaining: Math.max(0, limit - Number(response.Attributes?.requests?.N || '1')), reset: windowStart + seconds };
  } catch (cause) {
    if (cause instanceof Error && cause.name === 'ConditionalCheckFailedException') return { allowed: false, remaining: 0, reset: windowStart + seconds };
    throw cause;
  }
}
