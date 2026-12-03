const request = require("supertest");

test("the Express app can serve requests without starting the production server", async () => {
  const { createApp } = await import("../src/app.ts");
  await request(createApp()).get("/api/health").expect(503, {
    status: "unavailable",
    database: "disconnected",
  });
});
