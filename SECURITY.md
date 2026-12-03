# Security policy

## Report a vulnerability privately

Use GitHub private vulnerability reporting: open the **Security** tab of [KyaniteLabs/tastecheck](https://github.com/KyaniteLabs/tastecheck) and choose **Report a vulnerability** (a private security advisory). Please do not open a public issue for a security problem.

Include what you did, what you expected, what happened, and the version or commit.

## What is in scope

- Forging or tampering with receipts, ledgers or review bindings so the gate returns SHIP when it should return HOLD
- Any gate bypass: a way to pass a required check without evidence
- Unsafe execution in the CLI, installer or scripts (path traversal, symlink writes outside the target, command injection)
- Leaking secrets or personal data through reports, receipts or logs
- The Hermes plugin (`plugins/tastecheck-hermes`): a way to release its completion gate without a valid SHIP, forge or replay ledger entries, clear the gate latch without a newer SHIP or HOLD, or make it disclose URL credentials or other workspaces' targets in status output
- The plugin's dashboard file endpoints (`/files/root`, `/files/list`, `/files/stat`, `/files/read`): reading outside the authorized workspace, reading the Hermes data directory, or reading file types they should refuse
- Exposure of the plugin's ledger signing key (`plugin-data/tastecheck-hermes/ledger.key`) to another OS user. A process running as the same OS user can read it by design; that limit is documented in the plugin README

## Out of scope

- Disagreement with a subjective design verdict
- Issues in third-party tools or in your own project being checked

## What to expect

We aim to acknowledge reports within a few days and will tell you when a fix ships.

## Supported versions

Only the latest release is supported: the newest version tag on [GitHub](https://github.com/KyaniteLabs/tastecheck) (the `main` branch) and the Hermes plugin version that ships in that tag. The `@kyanitelabs/tastecheck` package on npm can lag the repository; if your report is against an npm version, say which one (`tastecheck --version`). Fixes land in the repository first.
