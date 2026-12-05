const { randomUUID } = require("node:crypto");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const http = require("node:http");
const mongoose = require("mongoose");
const request = require("supertest");

// Test-first contract. These fixtures assume a local MongoDB instance.
const dbName = `intake_jest_${randomUUID().replaceAll("-", "")}`;
const mongoUri = `mongodb://127.0.0.1:27017/${dbName}`;
const formId = "507f1f77bcf86cd799439011";
const credentials = { username: "test-reviewer", password: "test-password" };
const pdf = readFileSync(join(__dirname, "../../test-fixtures/documents/01_One_Field_Sample_ID_1p.pdf"));
const maxBytes = 64 * 1024;
let app;
let createApp;
let createPdfIntake;
let intake;
const db = mongoose.connection;

jest.setTimeout(15000);

beforeAll(async () => {
  Object.assign(process.env, {
    REVIEWER_USERNAME: credentials.username,
    REVIEWER_PASSWORD: credentials.password,
    UPLOAD_MAX_BYTES: String(maxBytes),
    AI_PROVIDER: "gemini",
    GEMINI_API_KEY: " ",
  });
  ({ createApp } = await import("../src/app.ts"));
  ({ createPdfIntake } = await import("../src/service/pdfIntake.ts"));
  await mongoose.connect(mongoUri, { serverSelectionTimeoutMS: 2000 });
}, 45_000);

function setup({ authOptions, uploadOptions, intakeOptions } = {}) {
  intake = createPdfIntake(intakeOptions);
  app = createApp({ intake, authOptions, uploadOptions: { autoProcess: false, ...uploadOptions } });
}

beforeEach(async () => {
  await db.collection("customer_requirements_sources").deleteMany({});
  setup();
});

afterAll(async () => {
  try {
    if (db.readyState === 1) await db.dropDatabase();
  } finally {
    await mongoose.disconnect();
  }
});

function login(body = credentials) {
  return request(app).post("/api/auth/login").send(body);
}

async function reviewerCookie() {
  const response = await login();
  expect(response.status).toBe(200);
  const [cookie] = response.headers["set-cookie"] ?? [];
  expect(cookie).toBeTruthy();
  return cookie.split(";")[0];
}

function upload(...files) {
  const submission = request(app).post("/api/documents");
  if (!files.length) return submission.field("description", "Missing file");
  for (const file of files) {
    submission.attach("file", file, { filename: "sample.pdf", contentType: "application/pdf" });
  }
  return submission;
}

const protectedRoutes = [
  ["GET", "/documents"],
  ["GET", `/documents/${formId}`],
  ["POST", `/documents/${formId}/extract-form`],
  ["POST", `/documents/${formId}/accept-form`],
  ["GET", "/forms"],
  ["GET", `/forms/${formId}`],
  ["POST", "/forms"],
  ["PUT", `/forms/${formId}`],
  ["GET", `/forms/${formId}/chat`],
  ["POST", `/forms/${formId}/chat`],
];

test.each(protectedRoutes)("%s %s rejects an unauthenticated request", async (method, path) => {
  await request(app)[method.toLowerCase()](`/api${path}`).expect(401);
});

test("valid credentials create a reusable reviewer session", async () => {
  const cookie = await reviewerCookie();
  await request(app).get("/api/auth/session").set("Cookie", cookie)
    .expect("Cache-Control", "no-store").expect(200, { authenticated: true });
  for (let turn = 0; turn < 2; turn++) {
    await request(app).get("/api/documents").set("Cookie", cookie).expect(200);
  }
});

test("invalid credentials create no session", async () => {
  const response = await login({ ...credentials, password: "incorrect" });
  expect(response.status).toBe(401);
  expect(response.headers["set-cookie"]).toBeUndefined();
});

test("signing out invalidates the previous session", async () => {
  const cookie = await reviewerCookie();
  expect((await request(app).post("/api/auth/logout").set("Cookie", cookie)).ok).toBe(true);
  await request(app).get("/api/documents").set("Cookie", cookie).expect(401, {
    code: "REVIEWER_SESSION_REQUIRED", message: "Sign in to continue",
  });
});

test("a forged session value cannot grant access", async () => {
  const cookie = await reviewerCookie();
  const name = cookie.slice(0, cookie.indexOf("="));
  await request(app).get("/api/documents").set("Cookie", `${name}=invalid`).expect(401);
});

test("a protected write from an untrusted browser origin is rejected", async () => {
  const cookie = await reviewerCookie();
  await request(app).post("/api/forms")
    .set("Cookie", cookie)
    .set("Origin", "https://untrusted.example")
    .send({ title: "Test form", description: "", fields: [] })
    .expect(403);
});

test("anonymous upload returns a receipt, but only reviewers can read the stored submission", async () => {
  const response = await upload(pdf);
  expect(response.status).toBe(202);
  const { submissionId } = response.body;
  expect(submissionId).toMatch(/^[a-f\d]{24}$/i);
  expect(await db.collection("customer_requirements_sources").countDocuments({
    _id: new mongoose.Types.ObjectId(submissionId),
  })).toBe(1);
  await request(app).get(`/api/documents/${submissionId}`).expect(401);
  const cookie = await reviewerCookie();
  const inbox = await request(app).get("/api/documents").set("Cookie", cookie).expect(200);
  expect(inbox.body).toEqual(expect.arrayContaining([
    expect.objectContaining({ _id: submissionId, status: expect.any(String) }),
  ]));
});

test.each([
  ["missing", []],
  ["empty", [Buffer.alloc(0)]],
  ["multiple", [pdf, pdf]],
  ["spoofed PDF", [Buffer.from("plain text")]],
])("rejects a %s upload without creating a submission", async (_label, files) => {
  const collection = db.collection("customer_requirements_sources");
  const count = await collection.countDocuments();
  expect((await upload(...files)).status).toBe(400);
  expect(await collection.countDocuments()).toBe(count);
});

test("accepts the exact file limit and rejects one byte over without a new submission", async () => {
  const atLimit = Buffer.concat([pdf, Buffer.alloc(maxBytes - pdf.length, 32)]);
  expect((await upload(atLimit)).status).toBe(202);
  const collection = db.collection("customer_requirements_sources");
  const count = await collection.countDocuments();
  expect((await upload(Buffer.concat([atLimit, Buffer.from(" ")]))).status).toBe(413);
  expect(await collection.countDocuments()).toBe(count);
});

test("expires sessions under a controllable clock", async () => {
  let time = 0;
  setup({ authOptions: { now: () => time, sessionMs: 100 } });
  const cookie = await reviewerCookie();
  time = 100;
  await request(app).get("/api/documents").set("Cookie", cookie).expect(401);
});

test("limits repeated sign-in attempts and permits sign-in after the window resets", async () => {
  let time = 0;
  setup({ authOptions: { now: () => time, attempts: 2, attemptWindowMs: 1000 } });
  for (let attempt = 0; attempt < 2; attempt++) {
    await login({ ...credentials, password: "incorrect" }).expect(401);
  }
  await login().expect(429);
  time = 1000;
  await login().expect(200);
});

test("rate-limits uploads per client and restores capacity after the window resets", async () => {
  let time = 0;
  setup({ uploadOptions: { now: () => time, requests: 1, windowMs: 1000 } });
  await upload(pdf).expect(202);
  await upload(pdf).expect(429);
  time = 1000;
  await upload(pdf).expect(202);
});

async function openSlowUpload() {
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  const started = new Promise((resolve) => server.once("request", resolve));
  let client;
  const response = new Promise((resolve, reject) => {
    client = http.request({
      host: "127.0.0.1", port: server.address().port, method: "POST", path: "/api/documents",
      headers: { "Content-Type": "multipart/form-data; boundary=fixture" },
    }, (reply) => {
      reply.resume();
      resolve(reply.statusCode);
    });
    client.once("error", reject);
    client.write('--fixture\r\nContent-Disposition: form-data; name="file"; filename="sample.pdf"\r\n\r\n%PDF-');
  });
  // Wait for the partial request to reach the Express handler.
  response.catch(() => {});
  await started;
  return {
    response,
    cancel: () => client.destroy(),
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

test("enforces global upload concurrency across connections and releases cancelled slots", async () => {
  setup({ uploadOptions: { concurrency: 1 } });
  const slow = await openSlowUpload();
  try {
    await upload(pdf).expect(503);
    slow.cancel();
    await expect(slow.response).rejects.toBeDefined();
  } finally {
    slow.cancel();
    await slow.close();
  }
  expect(await db.collection("customer_requirements_sources").countDocuments()).toBe(0);
  await upload(pdf).expect(202);
});

test("ends timed-out uploads without leaving a partial file or queued job", async () => {
  setup({ uploadOptions: { concurrency: 1, uploadTimeoutMs: 150 } });
  const slow = await openSlowUpload();
  try {
    await expect(slow.response).resolves.toBe(408);
  } finally {
    slow.cancel();
    await slow.close();
  }
  expect(await db.collection("customer_requirements_sources").countDocuments()).toBe(0);
  await upload(pdf).expect(202);
});

test("refuses a full queue without issuing a confirmation", async () => {
  setup({ intakeOptions: { queueLimit: 1 } });
  const attempts = await Promise.all([upload(pdf), upload(pdf)]);
  expect(attempts.map(({ status }) => status).sort()).toEqual([202, 503]);
  expect(attempts.find(({ status }) => status === 503).body.submissionId).toBeUndefined();
  expect(await db.collection("customer_requirements_sources").countDocuments()).toBe(1);
});

test("enforces storage quota while keeping existing submissions accessible", async () => {
  setup({ intakeOptions: { storageLimit: pdf.length } });
  const first = await upload(pdf).expect(202);
  await upload(pdf).expect(503);
  await request(app).get(`/api/documents/${first.body.submissionId}`)
    .set("Cookie", await reviewerCookie()).expect(200);
});

test("moves queued PDFs into extracted, failed, or needs-OCR states without Gemini", async () => {
  const ai = jest.spyOn(globalThis, "fetch").mockRejectedValue(new Error("Unexpected AI call"));
  try {
    const scan = readFileSync(join(__dirname, "../../test-fixtures/ocr/16_Clean_Scan_Leak_Test_OCR_1p.pdf"));
    await upload(pdf).expect(202);
    await upload(Buffer.from("%PDF-corrupt")).expect(202);
    await upload(scan).expect(202);
    await intake.drain();
    const collection = db.collection("customer_requirements_sources");
    const documents = await collection.find().sort({ _id: 1 }).toArray();
    expect(documents.map(({ status }) => status)).toEqual(["text_extracted", "failed", "needs_ocr"]);
    expect(documents[0].pages[0].text).toMatch(/sample/i);
    expect(documents.every((document) => !("pdf" in document))).toBe(true);
    expect(ai).not.toHaveBeenCalled();
  } finally {
    ai.mockRestore();
  }
});

test("enforces the PDF page limit and continues with the next job", async () => {
  setup({ intakeOptions: { maxPages: 1 } });
  const multipage = readFileSync(join(__dirname, "../../test-fixtures/documents/13_Cross_Page_Dependency_2p.pdf"));
  await upload(multipage).expect(202);
  await upload(pdf).expect(202);
  await intake.drain();
  const documents = await db.collection("customer_requirements_sources").find().sort({ _id: 1 }).toArray();
  expect(documents.map(({ status }) => status)).toEqual(["failed", "text_extracted"]);
});

test("ends a PDF worker that exceeds its processing deadline", async () => {
  setup({ intakeOptions: { timeoutMs: 1 } });
  await upload(pdf).expect(202);
  await intake.drain();
  expect(await db.collection("customer_requirements_sources").countDocuments({ status: "failed" })).toBe(1);
});

test("resumes queued and interrupted work without duplicates", async () => {
  await upload(pdf).expect(202);
  await upload(pdf).expect(202);
  const collection = db.collection("customer_requirements_sources");
  await collection.updateOne({}, { $set: { status: "processing" } });
  const replacement = createPdfIntake();
  await replacement.requeueInterrupted();
  await replacement.drain();
  await replacement.requeueInterrupted();
  await replacement.drain();
  expect(await collection.countDocuments({ status: "text_extracted" })).toBe(2);
  expect(await collection.countDocuments()).toBe(2);
});

test("reviewer can extract, accept, save with revision protection, and reopen chat", async () => {
  const form = {
    title: "Test form", description: "",
    fields: [{ id: "sampleId", label: "Sample ID", type: "text", required: true }],
  };
  const fakeKey = process.env.GEMINI_API_KEY;
  process.env.GEMINI_API_KEY = "local-test-key";
  process.env.GEMINI_MODEL = "local-test-model";
  const ai = jest.spyOn(globalThis, "fetch").mockImplementation(async (url, options) => {
    expect(String(url)).toContain("generativelanguage.googleapis.com");
    const body = JSON.parse(options.body);
    const chat = "reply" in body.generationConfig.responseJsonSchema.properties;
    return Response.json({ candidates: [{
      finishReason: "STOP", content: { role: "model", parts: [{
        text: JSON.stringify(chat ? { reply: "Collect the sample ID.", proposedForm: null } : form),
      }] },
    }] });
  });
  try {
    const { body: { submissionId } } = await upload(pdf).expect(202);
    await intake.drain();
    const cookie = await reviewerCookie();
    const path = `/api/documents/${submissionId}`;
    const draft = await request(app).post(`${path}/extract-form?force=true`).set("Cookie", cookie).expect(200);
    const accepted = await request(app).post(`${path}/accept-form`).set("Cookie", cookie)
      .send({ form: draft.body }).expect(201);
    const formPath = `/api/forms/${accepted.body._id}`;
    const update = { form, expectedRevision: accepted.body.revision };
    await request(app).put(formPath).set("Cookie", cookie).send(update).expect(200);
    await request(app).put(formPath).set("Cookie", cookie).send(update).expect(409);
    const turn = await request(app).post(`${formPath}/chat`).set("Cookie", cookie)
      .send({ message: "What do I collect?", currentForm: form }).expect(200);
    const history = await request(app).get(`${formPath}/chat`).set("Cookie", cookie).expect(200);
    expect(history.body.conversationId).toBe(turn.body.conversationId);
    expect(history.body.messages.map(({ text }) => text)).toEqual(["What do I collect?", "Collect the sample ID."]);
    await request(app).post("/api/auth/logout").set("Cookie", cookie).expect(204);
    await request(app).get(formPath).set("Cookie", cookie).expect(401);
    await upload(pdf).expect(202);
    expect(ai).toHaveBeenCalledTimes(2);
  } finally {
    ai.mockRestore();
    process.env.GEMINI_API_KEY = fakeKey;
  }
});
