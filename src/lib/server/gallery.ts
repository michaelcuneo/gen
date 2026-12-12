import { Resource } from 'sst';
import { DynamoDBClient, GetItemCommand, PutItemCommand, QueryCommand, DeleteItemCommand } from '@aws-sdk/client-dynamodb';
import { S3Client, PutObjectCommand, GetObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import type { Viewer } from './security';

const db = new DynamoDBClient({});
const s3 = new S3Client({});
const table = () => Resource.GenGallery.name;
const bucket = () => Resource.GenImages.name;
const imageKey = (viewer: Viewer, id: string) => viewer.accountId + '/' + id + '.jpg';

export type JobSettings = {
  prompt: string; mode: string; aspect: string; resolution: string; quality: string; sourceId?: string;
};

export async function recordJob(viewer: Viewer, id: string, settings: JobSettings) {
  await db.send(new PutItemCommand({
    TableName: table(),
    Item: {
      pk: { S: 'JOB#' + id }, sk: { S: 'META' },
      owner: { S: viewer.accountId },
      prompt: { S: settings.prompt }, mode: { S: settings.mode },
      aspect: { S: settings.aspect }, resolution: { S: settings.resolution },
      quality: { S: settings.quality },
      createdAt: { S: new Date().toISOString() },
      ...(settings.sourceId ? { sourceId: { S: settings.sourceId } } : {})
    },
    ConditionExpression: 'attribute_not_exists(pk)'
  }));
  await db.send(new PutItemCommand({
    TableName: table(),
    Item: {
      pk: { S: viewer.accountId },
      sk: { S: 'PENDING#' + id },
      id: { S: id },
      createdAt: { S: new Date().toISOString() }
    }
  }));
}

export async function ownedJob(viewer: Viewer, id: string) {
  const response = await db.send(new GetItemCommand({
    TableName: table(), Key: { pk: { S: 'JOB#' + id }, sk: { S: 'META' } },
    ConsistentRead: true
  }));
  const item = response.Item;
  if (!item || item.owner?.S !== viewer.accountId) return null;
  return {
    prompt: item.prompt?.S || '', mode: item.mode?.S || 'fast',
    aspect: item.aspect?.S || 'square', resolution: item.resolution?.S || 'medium',
    quality: item.quality?.S || 'standard', createdAt: item.createdAt?.S || '', sourceId: item.sourceId?.S
  };
}

type Completed = {
  image: string; mime?: string; seed?: number; model?: string; width?: number; height?: number
};

export async function persistImage(viewer: Viewer, id: string, meta: JobSettings & {createdAt: string}, result: Completed) {
  if (!result.image || !/^[a-zA-Z0-9+/=]+$/.test(result.image)) throw new Error('Invalid generated image');
  const bytes = Buffer.from(result.image, 'base64');
  if (!bytes.length || bytes.length > 18_000_000) throw new Error('Image exceeds storage limit');
  if (result.mime && result.mime !== 'image/jpeg') throw new Error('Unsupported image MIME type');
  const key = imageKey(viewer, id);
  await s3.send(new PutObjectCommand({
    Bucket: bucket(), Key: key, Body: bytes,
    ContentType: 'image/jpeg', CacheControl: 'private, max-age=3600',
    Metadata: { generator: 'gen', owner: viewer.accountId.slice(0, 40) }
  }));
  const createdAt = meta.createdAt || new Date().toISOString();
  try {
    await db.send(new PutItemCommand({
      TableName: table(),
      Item: {
        pk: { S: viewer.accountId },
        sk: { S: 'IMAGE#' + createdAt + '#' + id },
        id: { S: id }, key: { S: key },
        prompt: { S: meta.prompt }, mode: { S: meta.mode },
        aspect: { S: meta.aspect }, resolution: { S: meta.resolution },
        quality: { S: meta.quality },
        seed: { N: String(result.seed ?? 0) },
        model: { S: result.model || meta.mode },
        width: { N: String(result.width ?? 0) },
        height: { N: String(result.height ?? 0) },
        createdAt: { S: createdAt },
        ...(meta.sourceId ? { sourceId: { S: meta.sourceId } } : {})
      },
      ConditionExpression: 'attribute_not_exists(pk)'
    }));
  } catch (error) {
    if (!(error instanceof Error && error.name === 'ConditionalCheckFailedException')) throw error;
  }
  await db.send(new DeleteItemCommand({
    TableName: table(),
    Key: { pk: { S: viewer.accountId }, sk: { S: 'PENDING#' + id } }
  }));
}

export async function listPending(viewer: Viewer) {
  const response = await db.send(new QueryCommand({
    TableName: table(),
    KeyConditionExpression: 'pk = :pk AND begins_with(sk, :prefix)',
    ExpressionAttributeValues: {
      ':pk': { S: viewer.accountId }, ':prefix': { S: 'PENDING#' }
    },
    Limit: 20
  }));
  return (response.Items || []).flatMap(item => item.id?.S ? [item.id.S] : []);
}

export async function listImages(viewer: Viewer, limit = 24) {
  const response = await db.send(new QueryCommand({
    TableName: table(),
    KeyConditionExpression: 'pk = :pk AND begins_with(sk, :prefix)',
    ExpressionAttributeValues: { ':pk': { S: viewer.accountId }, ':prefix': { S: 'IMAGE#' } },
    ScanIndexForward: false, Limit: Math.min(Math.max(limit, 1), 50)
  }));
  return await Promise.all((response.Items || []).map(async item => ({
    id: item.id?.S || '',
    url: await getSignedUrl(s3, new GetObjectCommand({ Bucket: bucket(), Key: item.key!.S! }), { expiresIn: 900 }),
    prompt: item.prompt?.S || '', mode: item.mode?.S || 'fast',
    model: item.model?.S || '', aspect: item.aspect?.S || 'square',
    resolution: item.resolution?.S || 'medium', quality: item.quality?.S || 'standard',
    width: Number(item.width?.N || 0), height: Number(item.height?.N || 0),
    seed: Number(item.seed?.N || 0), sourceId: item.sourceId?.S || null,
    at: Date.parse(item.createdAt?.S || '') || Date.now()
  })));
}
