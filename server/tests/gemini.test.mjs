import assert from "node:assert/strict";
import test from "node:test";
import { connectChatTestDatabase } from "./chatTestDatabase.mjs";
import { Conversation } from "../src/models/Conversation.ts";
import { chatWithForm } from "../src/service/chatWithForm.ts";
import { extractForm } from "../src/service/extractForm.ts";

const form = {
  title: "Pressure test",
  description: "Check the test range",
  fields: [
    { id: "enabled", label: "Enabled", type: "boolean", required: false },
    {
      id: "pressure",
      label: "Pressure",
      type: "number",
      required: false,
      min: 1,
      max: 3,
      unit: "bar",
      requiredWhen: { fieldId: "enabled", equals: true },
    },
  ],
};

function completion(text, finishReason = "STOP") {
  return { candidates: [{ finishReason, content: { role: "model", parts: [{ text }] } }] };
}

function mockGemini(t) {
  process.env.AI_PROVIDER = "gemini";
  process.env.GEMINI_API_KEY = "offline-test-key";
  process.env.GEMINI_MODEL = "offline-test-model";
  const requests = [];
  const responses = [];
  t.mock.method(globalThis, "fetch", async (url, init) => {
    requests.push({ url: String(url), body: JSON.parse(init.body) });
    return responses.shift();
  });
  return { requests, responses };
}

test("Gemini sends structured extraction and preserves validated chat turns", async (t) => {
  await connectChatTestDatabase(t);
  const { requests, responses } = mockGemini(t);
  const proposal = { ...form, title: "Proposed title" };
  responses.push(
    Response.json(completion(JSON.stringify(form))),
    Response.json(completion(JSON.stringify({ reply: "Try this", proposedForm: proposal }))),
    Response.json(completion(JSON.stringify({ reply: "Current title retained", proposedForm: null }))),
  );

  assert.deepEqual(await extractForm([{ pageNumber: 2, text: "Pressure range 1–3 bar" }]), form);
  assert.match(requests[0].url, /offline-test-model:generateContent/);
  assert.equal(requests[0].body.contents[0].parts[0].text, "Page 2:\nPressure range 1–3 bar");
  assert.equal(requests[0].body.generationConfig.responseMimeType, "application/json");
  assert.deepEqual(requests[0].body.generationConfig.responseJsonSchema.required, [
    "title", "description", "fields",
  ]);

  const input = {
    formId: "507f1f77bcf86cd799439011",
    extractedText: "Pressure range 1–3 bar",
    suggestedForm: JSON.stringify(form),
    CSMessage: "Propose a title",
  };
  const first = await chatWithForm(input);
  assert.equal(first.result.proposedForm.title, proposal.title);
  const unsavedForm = { ...form, title: "My unsaved title" };
  const followUp = await chatWithForm({
    ...input,
    conversationId: first.conversationId,
    suggestedForm: JSON.stringify(unsavedForm),
    CSMessage: "Keep my current title",
  });
  assert.equal(followUp.result.proposedForm, null);
  const { contents, generationConfig } = requests[2].body;
  assert.deepEqual(contents.map(({ role }) => role), ["user", "model", "user"]);
  assert.equal(JSON.parse(contents[1].parts[0].text).proposedForm.title, proposal.title);
  assert.deepEqual(JSON.parse(contents[2].parts[0].text).currentForm, unsavedForm);
  assert.ok(generationConfig.responseJsonSchema.properties.proposedForm.anyOf.some(
    ({ type }) => type === "null",
  ));
  responses.push(Response.json(completion("invalid JSON")));
  await assert.rejects(chatWithForm({ ...input, conversationId: first.conversationId }), {
    status: 502, message: "Gemini couldn’t reply. Please try again.",
  });
  const saved = await Conversation.findOne({ conversationId: first.conversationId }).lean();
  assert.equal(saved.messages.length, 4);
});

test("Gemini response and API failures surface controlled errors", async (t) => {
  const { responses } = mockGemini(t);
  const cases = [
    [Response.json(completion("not JSON")), 502, /invalid JSON/],
    [Response.json(completion("{}", "MAX_TOKENS")), 502, /cut off/],
    [Response.json({ promptFeedback: { blockReason: "SAFETY" } }), 502, /blocked/],
    [Response.json({}), 502, /could not complete/],
    [Response.json({ error: { message: "Quota exceeded", code: 429 } }, { status: 429 }), 503, /rate-limited/],
  ];
  for (const [response, status, message] of cases) {
    responses.push(response);
    await assert.rejects(extractForm([{ pageNumber: 1, text: "Sample" }]), { status, message });
  }
});
