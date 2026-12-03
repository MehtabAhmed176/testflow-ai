import mongoose, { Schema } from "mongoose";

const customerRequirementsSourceSchema = new Schema(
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

customerRequirementsSourceSchema.index({ status: 1, createdAt: 1 });

export const CustomerRequirementsSource = mongoose.model(
  "CustomerRequirementsSource",
  customerRequirementsSourceSchema,
  "customer_requirements_sources",
);
