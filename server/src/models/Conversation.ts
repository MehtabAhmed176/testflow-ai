import mongoose, { Schema } from "mongoose";
import { z } from "zod";

const conversationIdSchema = z.string().uuid();

const messageSchema = new Schema(
  {
    role: { type: String, required: true, enum: ["user", "assistant"] as const },
    content: { type: String, required: true },
    createdAt: { type: Date, required: true, default: Date.now },
  },
  { _id: false },
);

const conversationSchema = new Schema(
  {
    conversationId: {
      type: String,
      required: true,
      unique: true,
      validate: {
        validator: (value: string) => conversationIdSchema.safeParse(value).success,
        message: "Conversation ID must be a valid UUID.",
      },
    },
    formId: {
      type: Schema.Types.ObjectId,
      required: true,
      ref: "TestFormDraft",
    },
    messages: { type: [messageSchema], default: [] },
  },
  { timestamps: true },
);

conversationSchema.index({ formId: 1, updatedAt: -1, _id: -1 });

export const Conversation = mongoose.model("Conversation", conversationSchema);
