/**
 * planning#171: the React Compiler skips a component or hook it cannot compile and, with `panicThreshold: 'none'`,
 * says nothing, so the app silently loses its memoization. This gate collects every skip the compiler's logger
 * reports during `vite build` and fails the build once the transforms are done, naming each skipped function.
 * `panicThreshold` stays `'none'` so one bad file does not stop the transform of the rest; the gate reports them all.
 */

/**
 * The parts of babel-plugin-react-compiler 1.0.0's `LoggerEvent` the gate reads (its `dist/index.d.ts`). Written
 * here because that file is typed against Babel 7 and does not type-check next to `@babel/core` 8.
 */
type LoggerEvent =
  | { kind: "CompileError"; fnLoc: Location | null; detail: { reason: string } }
  | { kind: "CompileSkip"; fnLoc: Location | null; reason: string }
  | { kind: "PipelineError"; fnLoc: Location | null; data: string }
  | {
      kind:
        | "CompileSuccess"
        | "CompileDiagnostic"
        | "Timing"
        | "AutoDepsDecorations"
        | "AutoDepsEligible";
    };
interface Location {
  start: { line: number };
}

/** Why the compiler left a function uncompiled, or undefined when the event is not a skip. */
function skipReason(event: LoggerEvent): string | undefined {
  if (event.kind === "CompileError") return event.detail.reason;
  if (event.kind === "CompileSkip") return event.reason;
  if (event.kind === "PipelineError") return event.data;
  return undefined;
}

export function reactCompilerGate() {
  const skipped: string[] = [];
  const options = {
    panicThreshold: "none" as const,
    logger: {
      logEvent(filename: string | null, event: LoggerEvent) {
        const reason = skipReason(event);
        if (reason === undefined) return;
        const line = "fnLoc" in event ? event.fnLoc?.start.line : undefined;
        const where = `${filename ?? "unknown file"}${line === undefined ? "" : `:${line}`}`;
        skipped.push(`${where} ${event.kind}: ${reason}`);
      },
    },
  };
  const plugin = {
    name: "metro-react-compiler-gate",
    apply: "build" as const,
    buildEnd() {
      if (skipped.length > 0)
        throw new Error(
          `React Compiler skipped ${skipped.length} function(s); make them follow the Rules of React:\n${skipped.join("\n")}`,
        );
    },
  };
  return { options, skipped, plugin };
}
