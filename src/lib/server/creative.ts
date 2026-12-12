import { Resource } from 'sst';
import { DynamoDBClient, GetItemCommand, PutItemCommand, QueryCommand } from '@aws-sdk/client-dynamodb';
import { S3Client, GetObjectCommand, HeadObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import type { Viewer } from './security';

const db = new DynamoDBClient({});
const s3 = new S3Client({});
const memoryKey = { S: 'MEMORY#PROFILE' };
const imageIdPattern = /^fc-[A-Za-z0-9_-]{1,96}$/;

/** Stored per account, never shared with another account. */
export async function getCreativeMemory(viewer: Viewer): Promise<string> {
  const record = await db.send(new GetItemCommand({
    TableName: Resource.GenGallery.name,
    Key: { pk: { S: viewer.accountId }, sk: memoryKey },
    ConsistentRead: true
  }));
  return record.Item?.notes?.S || '';
}

export async function saveCreativeMemory(viewer: Viewer, notes: string): Promise<void> {
  if (notes.length > 1500) throw new Error('Creative memory is too long');
  await db.send(new PutItemCommand({
    TableName: Resource.GenGallery.name,
    Item: {
      pk: { S: viewer.accountId },
      sk: memoryKey,
      notes: { S: notes },
      updatedAt: { S: new Date().toISOString() }
    }
  }));
}


/** Opt-in style context from the user's latest gallery prompts, not from other accounts. */
export async function getRecentCreativePrompts(viewer: Viewer): Promise<string[]> {
  const response = await db.send(new QueryCommand({
    TableName: Resource.GenGallery.name,
    KeyConditionExpression: 'pk = :owner AND begins_with(sk, :prefix)',
    ExpressionAttributeValues: {
      ':owner': { S: viewer.accountId },
      ':prefix': { S: 'IMAGE#' }
    },
    ScanIndexForward: false,
    Limit: 4,
    ProjectionExpression: 'prompt'
  }));
  return (response.Items || []).flatMap((item) =>
    item.prompt?.S ? [item.prompt.S.slice(0, 180)] : []
  );
}

/** Only files inside this account's prefix can ever be used as references. */
export async function referenceImageUrl(viewer: Viewer, id: string): Promise<string | null> {
  if (!imageIdPattern.test(id)) return null;
  const object = viewer.accountId + '/' + id + '.jpg';
  try {
    await s3.send(new HeadObjectCommand({ Bucket: Resource.GenImages.name, Key: object }));
  } catch (error) {
    if (error instanceof Error && ['NotFound', 'NoSuchKey', '404'].includes(error.name)) return null;
    throw error;
  }
  return getSignedUrl(s3, new GetObjectCommand({
    Bucket: Resource.GenImages.name, Key: object
  }), { expiresIn: 3600 });
}
