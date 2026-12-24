/**
 * The React Compiler silently skips a component or hook it cannot compile, so the app would lose its memoization
 * unseen. This gate collects every skip during `vite build` and then fails the build, naming each one.
 */

/** The parts of babel-plugin-react-compiler's `LoggerEvent` the gate reads, without that package's Babel types. */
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
