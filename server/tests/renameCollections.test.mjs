import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import mongoose from "mongoose";
import { CustomerRequirementsSource } from "../src/models/CustomerRequirementsSource.ts";
import { TestFormDraft } from "../src/models/TestFormDraft.ts";
import { Conversation } from "../src/models/Conversation.ts";
import { renameCollections } from "../scripts/renameCollections.mjs";
import { connectChatTestDatabase } from "./chatTestDatabase.mjs";

test("migrates existing sources and drafts while preserving indexes and references", async (t) => {
  await connectChatTestDatabase(t, { autoCreate: false, autoIndex: false });
  const db = mongoose.connection.db;
  const source = await db.collection("customerdocuments").insertOne({ filename: "existing.pdf" });
  await db.collection("customerdocuments").createIndex({ filename: 1 });
  const draft = await db.collection("forms").insertOne({
    title: "Existing draft", sourceDocumentId: source.insertedId,
  });
  const chat = await db.collection("conversations").insertOne({
    conversationId: randomUUID(), formId: draft.insertedId,
  });

  assert.equal(await renameCollections(db), 2);
  await db.createCollection("test_form_drafts");
  await assert.rejects(renameCollections(db, { apply: true }), /Both forms/);
  assert.equal(await db.collection("customerdocuments").countDocuments(), 1);
  await db.dropCollection("test_form_drafts");

  assert.equal(await renameCollections(db, { apply: true }), 2);
  assert.equal(await renameCollections(db, { apply: true }), 0);
  assert.equal(await CustomerRequirementsSource.findById(source.insertedId).then((row) => row.filename), "existing.pdf");
  const loaded = await TestFormDraft.findById(draft.insertedId).populate("sourceDocumentId");
  assert.equal(loaded.sourceDocumentId.filename, "existing.pdf");
  const history = await Conversation.findById(chat.insertedId).populate("formId");
  assert.equal(history.formId.title, "Existing draft");
  assert.ok((await db.collection("customer_requirements_sources").indexes())
    .some((index) => index.name === "filename_1"));
});
