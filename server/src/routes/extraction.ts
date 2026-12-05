import { Router } from "express";
import mongoose from "mongoose";
import { quickCheck, type QuickCheckResult } from "../intake/quickCheck.js";
import { CustomerRequirementsSource } from "../models/CustomerRequirementsSource.js";
import { extractForm, ExtractionError } from "../service/extractForm.js";
import { formInputSchema } from "./forms.js";

export const extractionRouter = Router();

extractionRouter.post(
    "/:documentId/extract-form",
    async (req, res, next) => {
        try {
            const { documentId } = req.params;


            if (!mongoose.isObjectIdOrHexString(documentId)) {
                res.status(400).json({ message: "Invalid document ID" });
                return;
            }


            const customerDoc = await CustomerRequirementsSource.findById(documentId).lean()

            if (!customerDoc) {
                res.status(404).json({ message: "Document not found" });
                return;
            }

            if (customerDoc.status !== "text_extracted" ||
                !customerDoc.pages.some((page) => page.text?.trim())) {
                res.status(422).json({
                    message: "This document has no readable text. OCR is required before form extraction.",
                });
                return;
            }

            const text = customerDoc.pages.map((p) => p.text ?? "").join("\n");
            const force = req.query.force === "true";
            let check: QuickCheckResult | undefined;
            try {
                check = quickCheck(text);
            } catch (error) {
                console.error("Requirements pre-check failed; continuing extraction", { documentId, force, error });
            }

            if (check) {
                console.info("Requirements pre-check", {
                    documentId, accepted: check.accepted, hits: check.hits, minMatches: check.minMatches, force,
                });
                if (!check.accepted && !force) {
                    res.status(422).json({
                        code: "NOT_REQUIREMENTS_DOCUMENT",
                        message: check.reason,
                        hits: check.hits,
                        minMatches: check.minMatches,
                    });
                    return;
                }
            }

            const result = await extractForm(customerDoc.pages);
            const parsed = formInputSchema.safeParse(result);
            if (!parsed.success) {
                res.status(502).json({
                    message: "AI-generated form failed validation",
                    errors: parsed.error.issues,
                });
                return;
            }

            res.status(200).json(parsed.data);


        } catch (error) {
            if (error instanceof ExtractionError) {
                res.status(error.status).json({ message: error.message });
                return;
            }
            next(error);
        }
    },
);
