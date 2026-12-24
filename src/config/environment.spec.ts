import { randomBytes } from 'node:crypto';
import { MongoClient } from 'mongodb';
import { readAppKey, readMongoUri } from './environment';

describe('startup environment', () => {
  const password = `${randomBytes(16).toString('hex')}@:/?#%`;
  const user = 'db-user@example.test';
  const local = {
    MONGODB_HOST: 'personal_mongo',
    MONGODB_PORT: '27017',
    MONGODB_USER: user,
    MONGODB_PWD: password,
  };

  it.each([undefined, '', ' '.repeat(32), 'short-signing-key'])(
    'rejects an invalid APP_KEY (%p)',
    (key) => {
      expect(() => readAppKey(key)).toThrow('APP_KEY');
    },
  );

  it('accepts a generated key with the same encoding as Render', () => {
    const key = randomBytes(32).toString('base64');
    expect(readAppKey(key)).toBe(key);
  });

  it('accepts an authenticated Atlas URI and gives it precedence over Compose variables', () => {
    const uri = `mongodb+srv://${encodeURIComponent(user)}:${encodeURIComponent(
      password,
    )}@cluster.example.test/personal`;
    expect(readMongoUri({ MONGODB_URI: uri, MONGODB_PWD: 'short' })).toBe(uri);
  });

  it('escapes Compose credentials for authentication against admin', () => {
    const { credentials, hosts } = new MongoClient(readMongoUri(local)).options;
    expect(credentials).toMatchObject({
      username: user,
      password,
      source: 'admin',
    });
    expect(hosts.map(String)).toEqual(['personal_mongo:27017']);
  });

  it.each(['MONGODB_HOST', 'MONGODB_USER', 'MONGODB_PWD'])(
    'rejects a missing %s',
    (key) => {
      expect(() => readMongoUri({ ...local, [key]: '' })).toThrow(key);
    },
  );

  it('rejects a weak Compose password', () => {
    expect(() => readMongoUri({ ...local, MONGODB_PWD: 'short' })).toThrow(
      'MONGODB_PWD',
    );
  });

  it('rejects a URI without database credentials', () => {
    expect(() =>
      readMongoUri({ ...local, MONGODB_URI: 'mongodb://localhost:27017' }),
    ).toThrow('MONGODB_URI');
  });

  it('rejects a malformed URI without exposing its contents', () => {
    const uri = `https://login:${password}@cluster.example.test/personal`;
    expect(() => readMongoUri({ ...local, MONGODB_URI: uri })).toThrow(
      /^Check MONGODB_URI for a valid MongoDB address\.$/,
    );
  });
});
