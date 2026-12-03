import mongoose, { Schema } from "mongoose";

const customerDocumentSchema = new Schema(
  {
    filename: { type: String, required: true },
    size: { type: Number, required: true },
    status: {
      type: String,
      enum: ["queued", "processing", "text_extracted", "needs_ocr", "failed"],
      required: true,
    },
    pdf: { type: Buffer, select: false },
    pages: [
      {
        _id: false,
        pageNumber: { type: Number, required: true },
        text: { type: String, default: "" },
      },
    ],
  },
  { timestamps: true },
);

customerDocumentSchema.index({ status: 1, createdAt: 1 });

export const CustomerDocument = mongoose.model(
  "CustomerDocument",
  customerDocumentSchema,
);
