import { captureEntry, expectRejection, record, rejectionText, workflowJob } from "./test-support";

test("expectRejection passes when the promise rejects, with or without a message", async () => {
  await expectRejection(Promise.reject(new Error("boom")));
  await expectRejection(Promise.reject(new Error("boom happened")), "boom");
  await expectRejection(Promise.reject("plain string"), "plain");
});

test("expectRejection fails when the promise fulfils or the message does not match", async () => {
  expect(await rejectionText(expectRejection(Promise.resolve(1)))).toContain(
    "Expected the promise to reject",
  );
  expect(
    await rejectionText(expectRejection(Promise.reject(new Error("actual")), "other")),
  ).toContain("actual");
});

test("captureEntry returns the output and the exit code, and restores the caller's", async () => {
  const before = process.exitCode;
  const result = await captureEntry(() => {
    console.log("fine");
    console.error("broken");
    process.exitCode = 3;
  });
  expect(result).toEqual({ exitCode: 3, errors: ["broken"], logs: ["fine"] });
  expect(process.exitCode).toBe(before ?? 0);
});

test("a missing job, a job without steps or a value that is no object fails visibly", () => {
  expect(() => workflowJob("quality.yml", "none")).toThrow("jobs.none is not an object");
  const parse = jest.spyOn(Bun.YAML, "parse").mockReturnValue({ jobs: { called: { uses: "x" } } });
  try {
    expect(() => workflowJob("quality.yml", "called")).toThrow("steps is not a list");
  } finally {
    parse.mockRestore();
  }
  expect(() => record([], "a list")).toThrow("a list is not an object");
});
