import { transformAsync } from "@babel/core";

import { reactCompilerGate } from "./react-compiler-gate.ts";

/**
 * planning#171 AC1: a component that breaks the Rules of React fails the gate; a component that follows them
 * passes silently. Each fixture runs through the real compiler with the options `apps/web/vite.config.ts` uses.
 */
const compliant = `
import { useState } from "react";
export function Counter({ step }) {
  const [count, setCount] = useState(0);
  return <button onClick={() => setCount(count + step)}>{count}</button>;
}
`;

// A hook called conditionally: the compiler cannot compile it and, at panicThreshold 'none', skips it silently.
const conditionalHook = `
import { useState } from "react";
export function Broken({ on }) {
  if (on) {
    const [count] = useState(0);
    return <p>{count}</p>;
  }
  return null;
}
`;

const optedOut = `
export function Unmemoized({ label }) {
  "use no memo";
  return <p>{label}</p>;
}
`;

async function compile(source: string, filename: string) {
  const gate = reactCompilerGate();
  const result = await transformAsync(source, {
    filename,
    babelrc: false,
    configFile: false,
    parserOpts: { plugins: ["jsx"] },
    plugins: [["babel-plugin-react-compiler", gate.options]],
  });
  return { gate, code: result?.code ?? "" };
}

test("planning#171 control: a component that follows the rules is compiled and passes the gate", async () => {
  const { gate, code } = await compile(compliant, "Counter.jsx");
  expect(code).toContain("react/compiler-runtime");
  expect(gate.skipped).toEqual([]);
  expect(() => gate.plugin.buildEnd()).not.toThrow();
});

test("planning#171 a component with a conditional hook fails the gate with its file and line", async () => {
  const { gate } = await compile(conditionalHook, "Broken.jsx");
  // Babel makes the file name absolute.
  expect(gate.skipped).toHaveLength(1);
  expect(gate.skipped[0]).toMatch(/Broken\.jsx:3 CompileError: Hooks must always be called/u);
  expect(() => gate.plugin.buildEnd()).toThrow(
    /^React Compiler skipped 1 function\(s\); make them follow the Rules of React:\n.*Broken\.jsx:3 CompileError/u,
  );
});

test("planning#171 an opt-out directive is a skip too", async () => {
  const { gate } = await compile(optedOut, "Unmemoized.jsx");
  expect(gate.skipped).toHaveLength(1);
  expect(gate.skipped[0]).toMatch(/Unmemoized\.jsx:2 CompileSkip: Skipped due to /u);
  expect(() => gate.plugin.buildEnd()).toThrow("Unmemoized.jsx:2 CompileSkip");
});

test("planning#171 a compiler crash is a skip, and an event with no file or location still names the event", () => {
  const gate = reactCompilerGate();
  gate.options.logger.logEvent(null, { kind: "PipelineError", fnLoc: null, data: "boom" });
  gate.options.logger.logEvent("Ok.jsx", { kind: "Timing" });
  expect(gate.skipped).toEqual(["unknown file PipelineError: boom"]);
  expect(gate.options.panicThreshold).toBe("none");
  expect(gate.plugin).toMatchObject({ name: "metro-react-compiler-gate", apply: "build" });
});
