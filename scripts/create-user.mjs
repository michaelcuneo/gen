import { randomBytes, scrypt as scryptCallback, createHash } from 'node:crypto';
import { promisify } from 'node:util';
import { Resource } from 'sst';
import { DynamoDBClient, PutItemCommand } from '@aws-sdk/client-dynamodb';

const email = (process.argv[2] || '').trim().toLowerCase();
if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
  console.error('Usage: npx sst shell --stage dev -- node scripts/create-user.mjs email@example.com');
  process.exit(1);
}
const password = randomBytes(24).toString('base64url');
const salt = randomBytes(16);
const derived = await promisify(scryptCallback)(password, salt, 64);
const passwordHash = 'scrypt:' + salt.toString('hex') + ':' + derived.toString('hex');
const pk = 'USER#' + createHash('sha256').update(email).digest('hex');
await new DynamoDBClient({}).send(new PutItemCommand({
  TableName: Resource.GenAccounts.name,
  Item: { pk: { S: pk }, email: { S: email }, passwordHash: { S: passwordHash }, sessionVersion: { N: '1' }, createdAt: { S: new Date().toISOString() } },
  ConditionExpression: 'attribute_not_exists(pk)'
}));
console.log('Created account:', email);
console.log('Initial password (shown once, share securely):', password);
