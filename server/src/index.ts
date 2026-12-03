import "dotenv/config";
import mongoose from "mongoose";
import { createApp } from "./app.js";
import { createPdfIntake } from "./service/pdfIntake.js";

const port = Number(process.env.PORT || 4000);
const mongoUri = process.env.MONGODB_URI;

async function start() {
  if (!mongoUri) {
    throw new Error("MONGODB_URI is missing from server/.env");
  }

  await mongoose.connect(mongoUri);
  console.log("MongoDB connected");

  const intake = createPdfIntake();
  await intake.requeueInterrupted();
  void intake.drain().catch(console.error);
  createApp({ intake }).listen(port, () => {
    console.log(`Backend running at http://localhost:${port}`);
  });
}

start().catch((error: unknown) => {
  console.error(
    "Failed to start backend:",
    error instanceof Error ? error.message : error,
  );
  process.exit(1);
});
