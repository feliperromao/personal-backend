import { randomBytes } from 'node:crypto';
import { MongoMemoryServer } from 'mongodb-memory-server';

export async function startAuthenticatedMongo() {
  const username = 'test-admin';
  const password = randomBytes(32).toString('hex');
  const mongo = await MongoMemoryServer.create({
    auth: { enable: true, customRootName: username, customRootPwd: password },
  });

  const uri = new URL(mongo.getUri());
  uri.username = username;
  uri.password = password;
  uri.searchParams.set('authSource', 'admin');
  return { mongo, uri: uri.toString() };
}
