import { editBodyMain, REAL } from "./post-review.ts";

// planning#248: `bun run pr:body <pr number> <body file>` edits a pull request body and keeps its Reviewer record.
process.exitCode = editBodyMain(process.argv.slice(2), REAL);
