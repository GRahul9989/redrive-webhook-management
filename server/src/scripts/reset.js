import 'dotenv/config';
import mongoose from 'mongoose';
import { env } from '../config/env.js';
import { Destination, Delivery, Event, Source, User } from '../models/index.js';

await mongoose.connect(env.MONGODB_URI);
const results = await Promise.all([
  User.deleteMany({}),
  Source.deleteMany({}),
  Destination.deleteMany({}),
  Event.deleteMany({}),
  Delivery.deleteMany({}),
]);
console.log(`Cleared ${results.reduce((total, result) => total + result.deletedCount, 0)} documents.`);
await mongoose.disconnect();
