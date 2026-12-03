import { randomUUID } from "node:crypto";
import mongoose from "mongoose";

export async function connectChatTestDatabase(t, options = {}) {
  await mongoose.connect("mongodb://127.0.0.1:27017", {
    dbName: `chat_verification_${randomUUID().replaceAll("-", "")}`,
    serverSelectionTimeoutMS: 5000,
    ...options,
  });
  t.after(async () => {
    try {
      await mongoose.connection.dropDatabase();
    } finally {
      await mongoose.disconnect();
    }
  });
}
