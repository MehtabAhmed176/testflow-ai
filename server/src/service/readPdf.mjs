import { PDFParse } from "pdf-parse";

async function readPdf({ pdf, maxPages }) {
  const parser = new PDFParse({ data: pdf });
  try {
    const info = await parser.getInfo();
    if (info.total > maxPages) throw new Error("PDF page limit exceeded");
    const result = await parser.getText();
    if (Buffer.byteLength(result.text) > 1024 * 1024) throw new Error("PDF text limit exceeded");
    return result.pages.map((page) => ({ pageNumber: page.num, text: page.text.trim() }));
  } finally {
    await parser.destroy();
  }
}

process.once("message", async (input) => {
  try {
    const pages = await readPdf(input);
    if (process.connected) process.send(pages);
  } catch {
    process.exitCode = 1;
  } finally {
    if (process.connected) process.disconnect();
  }
});
