import { fork } from "node:child_process";
import { fileURLToPath } from "node:url";
import { CustomerRequirementsSource } from "../models/CustomerRequirementsSource.js";

type Pages = { pageNumber: number; text: string }[];
type ParsePdf = (pdf: Buffer, maxPages: number, timeoutMs: number) => Promise<Pages>;

const parsePdf: ParsePdf = (pdf, maxPages, timeoutMs) => new Promise((resolve, reject) => {
  const worker = fork(fileURLToPath(new URL("./readPdf.mjs", import.meta.url)), {
    execArgv: ["--max-old-space-size=128"],
    serialization: "advanced",
    silent: true,
    env: { SystemRoot: process.env.SystemRoot },
  });
  worker.stdout?.resume();
  worker.stderr?.resume();
  let pages: Pages | undefined;
  const timer = setTimeout(() => {
    worker.kill();
  }, timeoutMs);
  worker.once("message", (result) => {
    if (Array.isArray(result)) pages = result;
  });
  worker.once("error", (error) => {
    clearTimeout(timer);
    reject(error);
  });
  worker.once("exit", (code) => {
    clearTimeout(timer);
    if (code === 0 && pages) resolve(pages);
    else reject(new Error("PDF worker exited without a result"));
  });
  worker.send({ pdf, maxPages }, (error) => {
    if (error) worker.kill();
  });
});

export function createPdfIntake({
  queueLimit = 25,
  storageLimit = 100 * 1024 * 1024,
  maxPages = 100,
  timeoutMs = 15_000,
  parse = parsePdf,
} = {}) {
  let admission = Promise.resolve();
  let running: Promise<void> | undefined;
  let requested = false;

  function submit(filename: string, pdf: Buffer) {
    const write = admission.then(async () => {
      const [pending, totals] = await Promise.all([
        CustomerRequirementsSource.countDocuments({ status: { $in: ["queued", "processing"] } }),
        CustomerRequirementsSource.aggregate<{ bytes: number }>([{ $group: { _id: null, bytes: { $sum: "$size" } } }]),
      ]);
      if (pending >= queueLimit || (totals[0]?.bytes ?? 0) + pdf.length > storageLimit) return null;
      return CustomerRequirementsSource.create({ filename, size: pdf.length, status: "queued", pdf });
    });
    admission = write.then(() => undefined, () => undefined);
    return write;
  }

  function drain() {
    requested = true;
    running ??= (async () => {
      while (requested) {
        requested = false;
        while (true) {
          const item = await CustomerRequirementsSource.findOneAndUpdate(
            { status: "queued" }, { $set: { status: "processing" } },
            { sort: { createdAt: 1, _id: 1 }, returnDocument: "after" },
          ).select("+pdf");
          if (!item) break;
          let pages: Pages = [];
          let status: "text_extracted" | "needs_ocr" | "failed" = "failed";
          try {
            if (!item.pdf) throw new Error("Queued PDF is missing");
            pages = await parse(item.pdf, maxPages, timeoutMs);
            status = pages.some(({ text }) => text) ? "text_extracted" : "needs_ocr";
          } catch {
            // Failed files remain visible to reviewers. The next job can proceed.
          }
          await CustomerRequirementsSource.updateOne(
            { _id: item._id, status: "processing" },
            { $set: { status, pages }, $unset: { pdf: 1 } },
          );
        }
      }
    })().finally(() => {
      running = undefined;
      if (requested) return drain();
    });
    return running;
  }

  async function requeueInterrupted() {
    await CustomerRequirementsSource.updateMany(
      { status: "processing" }, { $set: { status: "queued" } },
    );
  }

  return { submit, drain, requeueInterrupted };
}
