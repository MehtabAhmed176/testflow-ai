import { Router } from "express";
import multer from "multer";
import mongoose from "mongoose";
import { createRateLimit } from "../middleware/rateLimit.js";
import { CustomerRequirementsSource } from "../models/CustomerRequirementsSource.js";
import type { createPdfIntake } from "../service/pdfIntake.js";

const maxSingleUpload = 10 * 1024 * 1024;

export function createDocumentRoutes(intake: ReturnType<typeof createPdfIntake>, {
  maxBytes = Number(process.env.UPLOAD_MAX_BYTES) || maxSingleUpload,
  concurrency = 2,
  uploadTimeoutMs = 20_000,
  requests = 30,
  windowMs = 60_000,
  now = Date.now,
  autoProcess = true,
} = {}) {
  maxBytes = Math.max(1, Math.min(maxBytes, maxSingleUpload));
  const uploads = Router();
  const documentsRouter = Router();
  const limit = createRateLimit(requests, windowMs, now);
  const parseUpload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: maxBytes + 1, files: 1, fields: 0, parts: 2 },
  }).single("file");
  let active = 0;

  uploads.post("/", limit, (req, res, next) => {
    if (active >= concurrency) {
      res.status(503).json({ message: "Upload capacity reached. Try again shortly." });
      return;
    }
    active++;
    let released = false;
    const timeout = setTimeout(() => {
      res.set("Connection", "close").status(408).json({ message: "Upload timed out" });
    }, uploadTimeoutMs);
    function release() {
      if (released) return;
      released = true;
      active--;
      clearTimeout(timeout);
    }
    res.once("finish", release);
    res.once("close", release);

    parseUpload(req, res, (error) => {
      clearTimeout(timeout);
      if (req.aborted || res.writableEnded || res.destroyed) return;
      const oversized = error instanceof multer.MulterError && error.code === "LIMIT_FILE_SIZE";
      const file = req.file;
      if (oversized || (file && file.size > maxBytes)) {
        res.status(413).json({ message: "PDF exceeds the upload size limit" });
        return;
      }
      if (error || !file || file.size === 0 || !file.buffer.subarray(0, 5).equals(Buffer.from("%PDF-"))) {
        res.status(400).json({ message: "Upload one nonempty PDF in the file field" });
        return;
      }
      intake.submit(file.originalname, file.buffer).then((document) => {
        if (!document) {
          res.status(503).json({ message: "Intake capacity reached. Try again later." });
          return;
        }
        res.status(202).json({ submissionId: document.id });
        if (autoProcess) void intake.drain().catch(console.error);
      }).catch(next);
    });
  });

  documentsRouter.get("/", async (_req, res, next) => {
    try {
      const documents = await CustomerRequirementsSource.find()
        .select("filename size status createdAt")
        .sort({ createdAt: -1 })
        .limit(100)
        .lean();
      res.json(documents);
    } catch (error) {
      next(error);
    }
  });
  documentsRouter.get("/:id", async (req, res, next) => {
    try {
      if (!mongoose.isObjectIdOrHexString(req.params.id)) {
        res.status(400).json({ message: "Invalid document ID" });
        return;
      }
      const document = await CustomerRequirementsSource.findById(req.params.id).lean();
      if (!document) {
        res.status(404).json({ message: "Document not found" });
        return;
      }
      res.json(document);
    } catch (error) {
      next(error);
    }
  });
  return { uploads, documentsRouter };
}
