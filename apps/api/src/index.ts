import { createApp } from "./app";

// A named statement, not `export default createApp();`: istanbul counts no statement for a bare
// export-default expression, so the file would be missing from the coverage report.
const app = createApp();

export default app;
