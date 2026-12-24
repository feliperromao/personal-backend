import { MongoClient } from 'mongodb';

export function readAppKey(value: string | undefined): string {
  if (!value || value !== value.trim() || Buffer.byteLength(value) < 32) {
    throw new Error(
      'APP_KEY must contain at least 32 bytes without surrounding whitespace. Generate a different key for each environment.',
    );
  }

  return value;
}

export function readMongoUri(env: NodeJS.ProcessEnv): string {
  const configuredUri = env.MONGODB_URI?.trim();
  const uri = configuredUri || legacyMongoUri(env);
  const source = configuredUri ? 'MONGODB_URI' : 'MONGODB_USER and MONGODB_PWD';

  let credentials: MongoClient['options']['credentials'];
  try {
    credentials = new MongoClient(uri).options.credentials;
  } catch {
    const address = configuredUri
      ? 'MONGODB_URI'
      : 'MONGODB_PROTOCOL, MONGODB_HOST and MONGODB_PORT';
    throw new Error(`Check ${address} for a valid MongoDB address.`);
  }

  const password = credentials?.password?.trim() ?? '';
  if (!credentials?.username?.trim() || Buffer.byteLength(password) < 16) {
    throw new Error(
      `Configure ${source} with a username and a password of at least 16 bytes.`,
    );
  }

  return uri;
}

function legacyMongoUri(env: NodeJS.ProcessEnv): string {
  const { MONGODB_HOST: host, MONGODB_USER: user, MONGODB_PWD: password } = env;
  if (!host?.trim() || !user?.trim() || !password?.trim()) {
    throw new Error(
      'Set MONGODB_URI or configure MONGODB_HOST, MONGODB_USER and MONGODB_PWD.',
    );
  }
  if (/[\s/?#@]/.test(host)) {
    throw new Error('MONGODB_HOST must contain a MongoDB hostname.');
  }

  const protocol = env.MONGODB_PROTOCOL || 'mongodb';
  const port = env.MONGODB_PORT ? `:${env.MONGODB_PORT}` : '';
  const credentials = `${encodeURIComponent(user)}:${encodeURIComponent(
    password,
  )}`;
  return `${protocol}://${credentials}@${host}${port}/?authSource=admin`;
}
