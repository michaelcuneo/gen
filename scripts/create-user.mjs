import { createHash } from 'node:crypto';
import { Resource } from 'sst';
import { DynamoDBClient, PutItemCommand } from '@aws-sdk/client-dynamodb';

const email = (process.argv[2] || '').trim().toLowerCase();
if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) {
  console.error('Usage: npx sst shell --stage dev -- node scripts/create-user.mjs email@example.com');
  process.exit(1);
}
const pk = 'USER#' + createHash('sha256').update(email).digest('hex');
await new DynamoDBClient({}).send(new PutItemCommand({
  TableName: Resource.GenAccounts.name,
  Item: {
    pk: { S: pk },
    email: { S: email },
    sessionVersion: { N: '1' },
    createdAt: { S: new Date().toISOString() }
  },
  ConditionExpression: 'attribute_not_exists(pk)'
}));
console.log('Invited account:', email);
console.log('They can now request a sign-in code at /login. No password is needed.');
