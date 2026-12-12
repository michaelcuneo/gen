import { createHash, createHmac, randomInt, timingSafeEqual } from 'node:crypto';
import { SignJWT, jwtVerify } from 'jose';
import { Resource } from 'sst';
import { DynamoDBClient, GetItemCommand, PutItemCommand, UpdateItemCommand, DeleteItemCommand } from '@aws-sdk/client-dynamodb';
import type { Cookies } from '@sveltejs/kit';
import { SESv2Client, SendEmailCommand } from '@aws-sdk/client-sesv2';
import { SESv2Client, SendEmailCommand } from '@aws-sdk/client-sesv2';

const db = new DynamoDBClient({});
const ses = new SESv2Client({});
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

const codeTTL = 10 * 60;
const codeKey = (email: string) => 'CODE#' + accountKey(email);
function codeDigest(email: string, code: string): string {
  return createHmac('sha256', key()).update(normaliseEmail(email) + ':' + code).digest('hex');
}

export async function sendLoginCode(email: string) {
  const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
  const now = Math.floor(Date.now() / 1000);
  // A new code replaces the previous code, with a fixed ten-minute expiry.
  await db.send(new PutItemCommand({
    TableName: Resource.GenAccounts.name,
    Item: {
      pk: { S: codeKey(email) },
      digest: { S: codeDigest(email, code) },
      attempts: { N: '0' },
      expiresAt: { N: String(now + codeTTL) }
    }
  }));
  const from = Resource.MailFrom.value;
  if (!from) throw new Error('MailFrom is not configured');
  await ses.send(new SendEmailCommand({
    FromEmailAddress: from,
    Destination: { ToAddresses: [email] },
    Content: {
      Simple: {
        Subject: { Data: 'Your Gen sign-in code', Charset: 'UTF-8' },
        Body: {
          Text: { Data: 'Your Gen sign-in code is ' + code + '. It expires in 10 minutes. If you did not request this, you can ignore this message.', Charset: 'UTF-8' },
          Html: { Data: '<div style="font-family:Arial,sans-serif;max-width:500px;padding:30px"><h1>Gen.</h1><p>Enter this code to sign in:</p><p style="font-size:36px;font-weight:700;letter-spacing:8px">' + code + '</p><p>This code expires in 10 minutes.</p><p>If you did not request this, ignore this email.</p></div>', Charset: 'UTF-8' }
        }
      }
    }
  }));
}

export async function consumeLoginCode(email: string, code: string): Promise<boolean> {
  const now = Math.floor(Date.now() / 1000);
  // Serialise attempts using a single conditional write. The successful attempt
  // consumes the digest atomically, preventing a second login with the same code.
  const digest = codeDigest(email, code);
  try {
    await db.send(new UpdateItemCommand({
      TableName: Resource.GenAccounts.name,
      Key: { pk: { S: codeKey(email) } },
      ConditionExpression: 'attribute_exists(pk) AND expiresAt > :now AND attempts < :max AND digest = :digest',
      UpdateExpression: 'REMOVE digest SET attempts = :max',
      ExpressionAttributeValues: {
        ':now': { N: String(now) }, ':max': { N: '5' }, ':digest': { S: digest }
      }
    }));
    return true;
  } catch (error) {
    if (!(error instanceof Error && error.name === 'ConditionalCheckFailedException')) throw error;
  }
  // Wrong codes consume an attempt. No digest is returned to the client.
  try {
    await db.send(new UpdateItemCommand({
      TableName: Resource.GenAccounts.name,
      Key: { pk: { S: codeKey(email) } },
      ConditionExpression: 'attribute_exists(pk) AND expiresAt > :now AND attempts < :max AND attribute_exists(digest)',
      UpdateExpression: 'ADD attempts :one',
      ExpressionAttributeValues: { ':now': { N: String(now) }, ':max': { N: '5' }, ':one': { N: '1' } }
    }));
  } catch (error) {
    if (!(error instanceof Error && error.name === 'ConditionalCheckFailedException')) throw error;
  }
  return false;
}

export async function account(email: string) {
  const response = await db.send(new GetItemCommand({
    TableName: Resource.GenAccounts.name,
    Key: { pk: { S: accountKey(email) } },
    ConsistentRead: true
  }));
  const item = response.Item;
  if (!item?.email?.S || item.disabled?.BOOL) return null;
  return { email: item.email.S, sessionVersion: Number(item.sessionVersion?.N || '1') };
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
}const codeTTL = 600;
const codeKey = (email: string) => 'CODE#' + accountKey(email);
function codeDigest(email: string, code: string): string {
  return createHmac('sha256', key()).update(normaliseEmail(email) + ':' + code).digest('hex');
}
export async function sendLoginCode(email: string) {
  const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
  const now = Math.floor(Date.now() / 1000);
  await db.send(new PutItemCommand({
    TableName: Resource.GenAccounts.name,
    Item: {
      pk: { S: codeKey(email) },
      digest: { S: codeDigest(email, code) },
      attempts: { N: '0' },
      expiresAt: { N: String(now + codeTTL) }
    }
  }));
  const from = Resource.MailFrom.value;
  if (!from) throw new Error('MailFrom is not configured');
  await ses.send(new SendEmailCommand({
    FromEmailAddress: from,
    Destination: { ToAddresses: [email] },
    Content: { Simple: {
      Subject: { Data: 'Your Gen sign-in code' },
      Body: {
        Text: { Data: 'Your Gen sign-in code is ' + code + '. It expires in 10 minutes. If you did not request it, ignore this message.' },
        Html: { Data: '<div style="font-family:Arial,sans-serif;padding:24px"><h1>Gen.</h1><p>Your sign-in code:</p><p style="font-size:36px;font-weight:bold;letter-spacing:7px">' + code + '</p><p>Expires in 10 minutes.</p></div>' }
      }
    } }
  }));
}
export async function consumeLoginCode(email: string, code: string): Promise<boolean> {
  const now = Math.floor(Date.now() / 1000);
  try {
    await db.send(new UpdateItemCommand({
      TableName: Resource.GenAccounts.name,
      Key: { pk: { S: codeKey(email) } },
      ConditionExpression: 'attribute_exists(pk) AND expiresAt > :now AND attempts < :max AND digest = :digest',
      UpdateExpression: 'REMOVE digest SET attempts = :max',
      ExpressionAttributeValues: { ':now': { N: String(now) }, ':max': { N: '5' }, ':digest': { S: codeDigest(email, code) } }
    }));
    return true;
  } catch (error) {
    if (!(error instanceof Error && error.name === 'ConditionalCheckFailedException')) throw error;
  }
  try {
    await db.send(new UpdateItemCommand({
      TableName: Resource.GenAccounts.name,
      Key: { pk: { S: codeKey(email) } },
      ConditionExpression: 'attribute_exists(pk) AND expiresAt > :now AND attempts < :max AND attribute_exists(digest)',
      UpdateExpression: 'ADD attempts :one',
      ExpressionAttributeValues: { ':now': { N: String(now) }, ':max': { N: '5' }, ':one': { N: '1' } }
    }));
  } catch (error) {
    if (!(error instanceof Error && error.name === 'ConditionalCheckFailedException')) throw error;
  }
  return false;
}

export async function account(email: string) {
  const response = await db.send(new GetItemCommand({
    TableName: Resource.GenAccounts.name,
    Key: { pk: { S: accountKey(email) } },
    ConsistentRead: true
  }));
  const item = response.Item;
  if (!item?.email?.S || item.disabled?.BOOL) return null;
  return { email: item.email.S, sessionVersion: Number(item.sessionVersion?.N || '1') };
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
