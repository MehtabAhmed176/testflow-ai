import express from "express";
import cors from "cors";
import mongoose from "mongoose";
import { errorHandler } from "./middleware/errorHandler.js";
import { formsRouter } from "./routes/forms.js";
import { createDocumentRoutes } from "./routes/documents.js";
import { createReviewerAuth } from "./middleware/reviewerAuth.js";
import { createPdfIntake } from "./service/pdfIntake.js";
import { extractionRouter } from "./routes/extraction.js";
import { acceptanceRouter } from "./routes/acceptance.js";
import { formChatRouter } from "./routes/formChat.js";

export function createApp({
  intake = createPdfIntake(),
  authOptions,
  uploadOptions,
}: {
  intake?: ReturnType<typeof createPdfIntake>;
  authOptions?: Omit<Parameters<typeof createReviewerAuth>[0], "origin">;
  uploadOptions?: Parameters<typeof createDocumentRoutes>[1];
} = {}) {
  const app = express();
  const origin = process.env.CLIENT_ORIGIN || "http://localhost:5173";
  const { router: auth, requireReviewer } = createReviewerAuth({ ...authOptions, origin });
  const { uploads, documentsRouter } = createDocumentRoutes(intake, uploadOptions);
  app.use(cors({
    origin,
    credentials: true,
  }));

  app.use("/api/documents", uploads);
  app.use("/api/forms", requireReviewer);
  app.use("/api/documents", requireReviewer);
  app.use("/api/auth", auth);
  // Let route schemas validate valid JSON primitives (including null) as bodies.
  app.use(express.json({ limit: "1mb", strict: false }));

  app.get("/api/health", (_req, res) => {
    const connected = mongoose.connection.readyState === 1;
    res.status(connected ? 200 : 503).json({
      status: connected ? "ok" : "unavailable",
      database: connected ? "connected" : "disconnected",
    });
  });

  app.use("/api/forms", formsRouter);
  app.use("/api/forms", formChatRouter);
  app.use("/api/documents", documentsRouter);
  app.use("/api/documents", extractionRouter);
  app.use("/api/documents", acceptanceRouter);
  app.use(errorHandler);

  return app;
}
