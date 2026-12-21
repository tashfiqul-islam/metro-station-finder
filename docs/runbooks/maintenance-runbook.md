# Maintenance runbook

Operator procedures run by the owner or on a trigger. The standing rules are in [maintenance](../agents/maintenance.md). Cloudflare token rotation, the expiry alarm and local tokens are in [tokens](maintenance-runbook-tokens.md).

## Tracker sync GitHub App (planning#153)

`.github/workflows/tracker-sync.yml` (and `tracker-start.yml` for a new ticket branch) moves the planning ticket a pull request names
([tracker](../agents/tracker.md)). `GITHUB_TOKEN` cannot write to another owner's repository or project, so the job
mints a short-lived installation token from a GitHub App owned by the org. Owner steps, once (agents never
change GitHub settings):

1. Org settings, Developer settings, GitHub Apps, New GitHub App: name `metro-tracker-sync`, homepage the
   code repository, webhook off, "Only on this account". Repository permissions: Issues read and write,
   Metadata read. Organization permissions: Projects read and write. Nothing else.
2. Note the Client ID; generate a private key (a `.pem` download). Keep the file outside any repository
   and delete it once stored.
3. Install the App on `metro-station-finder`, "Only select repositories": `planning`.
4. In `tashfiqul-islam/metro-station-finder`, Settings, Secrets and variables, Actions: variable
   `TRACKER_APP_CLIENT_ID` (the Client ID) and secret `TRACKER_APP_PRIVATE_KEY` (the whole `.pem` text).

The token is limited in the workflow to `planning`, Issues write and organization Projects write, and is
revoked when the job ends. Rotate by generating a new key, replacing the secret, then deleting the old key
in the App settings. The job runs the base commit's script, so a change to the script takes effect after it merges, and on the pull request that added it (planning#153, including its merge) the job only warned; the job is skipped while `TRACKER_APP_CLIENT_ID` is unset. If the job fails or the App is missing, move Status and close by hand. The workflow
moves with the repository at the transfer: after it, the App can be installed on the code repository too.
