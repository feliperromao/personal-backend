import { Module } from '@nestjs/common';
import { MongooseModule, MongooseModuleOptions } from '@nestjs/mongoose';
import { readMongoUri } from '@src/config/environment';

const mongoUri = readMongoUri(process.env);
const mongoOptions: MongooseModuleOptions = {
  dbName: process.env.MONGODB_NAME || 'personal',
  connectionFactory: (connection) => {
    connection.on('connected', () => {
      console.log('MongoDB connected');
    });
    connection.on('error', (err) => {
      console.error(`MongoDB connection error: ${err}`);
    });
    connection.on('disconnected', () => {
      console.log('MongoDB disconnected');
    });
    return connection;
  },
};

@Module({
  imports: [
    MongooseModule.forRoot(mongoUri, mongoOptions),
  ],
})
export class MongodbModule {}
