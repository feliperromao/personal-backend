const {
  MONGODB_NAME: database,
  MONGODB_USER: username,
  MONGODB_PWD: password,
  MONGO_INITDB_ROOT_USERNAME: rootUser,
  MONGO_INITDB_ROOT_PASSWORD: rootPassword,
} = process.env;

if (!database || !username || !password || !rootUser || !rootPassword ||
    username === rootUser || password === rootPassword ||
    Buffer.byteLength(password) < 16 || Buffer.byteLength(rootPassword) < 16) {
  throw new Error('Defina credenciais distintas para o MongoDB e para a aplicação.');
}

db.getSiblingDB('admin').createUser({
  user: username,
  pwd: password,
  roles: [{ role: 'readWrite', db: database }],
});
