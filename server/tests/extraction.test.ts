import { afterEach, beforeEach, expect, jest, test } from "@jest/globals";
import express from "express";
import { createRequire } from "node:module";

const request = createRequire(import.meta.url)("supertest");
const pages = [
    { pageNumber: 1, text: "A neighborhood picnic is planned for Saturday." },
    { pageNumber: 2, text: "Bring a blanket and something to share." },
];
const rejection = { accepted: false, hits: 0, minMatches: 3, matched: [], reason: "Unrelated text" };
const form = { title: "Test form", description: "", fields: [] };
const quickCheck = jest.fn((_text: string) => rejection);
const extractForm = jest.fn(async (_pages: typeof pages) => form);

jest.unstable_mockModule("../src/intake/quickCheck.js", () => ({ quickCheck }));
jest.unstable_mockModule("../src/service/extractForm.js", () => ({
    extractForm, ExtractionError: class extends Error {},
}));

const { extractionRouter } = await import("../src/routes/extraction.js");
const { CustomerRequirementsSource } = await import("../src/models/CustomerRequirementsSource.js");
const app = express();
app.use(extractionRouter);
const documentId = "507f1f77bcf86cd799439011";
const route = `/${documentId}/extract-form`;

beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(CustomerRequirementsSource, "findById")
        .mockReturnValue({ lean: async () => ({ status: "text_extracted", pages }) } as unknown as
            ReturnType<typeof CustomerRequirementsSource.findById>);
    jest.spyOn(console, "info").mockImplementation(() => {});
});

afterEach(() => {
    jest.restoreAllMocks();
});

test("rejects unrelated text before calling extractForm", async () => {
    await request(app).post(route).expect(422, {
        code: "NOT_REQUIREMENTS_DOCUMENT", message: rejection.reason, hits: 0, minMatches: 3,
    });
    expect(quickCheck).toHaveBeenCalledWith(pages.map((page) => page.text).join("\n"));
    expect(extractForm).not.toHaveBeenCalled();
    expect(console.info).toHaveBeenCalledWith("Requirements pre-check", {
        documentId, accepted: false, hits: 0, minMatches: 3, force: false,
    });
});

test("runs and logs the check but calls extractForm when force is true", async () => {
    await request(app).post(`${route}?force=true`).expect(200, form);
    expect(quickCheck).toHaveBeenCalledWith(pages.map((page) => page.text).join("\n"));
    expect(extractForm).toHaveBeenCalledTimes(1);
    expect(extractForm).toHaveBeenCalledWith(pages);
    expect(console.info).toHaveBeenCalledWith("Requirements pre-check", {
        documentId, accepted: false, hits: 0, minMatches: 3, force: true,
    });
});
