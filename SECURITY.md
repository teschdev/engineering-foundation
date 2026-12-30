# Private security reports

Use [Report a vulnerability](https://github.com/teschdev/engineering-foundation/security/advisories/new) for confidential reports. If unavailable, withhold details until a private channel is verified. Never post exploit details, tokens, project files or personal data in public issues, PRs or discussions.

Once a confidential route is confirmed, report the EFT revision, environment, affected operation, impact, minimal synthetic reproduction and safe contact preference. Remove identifying paths, credentials and target reports. Do not test other people's systems.

The security contact, eft.security@gmail.com, handles confidential reports. No backup is designated. See [Privacy and reporting](PRIVACY.md). No response time is guaranteed.

## Response

1. Restrict access, acknowledge privately, preserve minimal redacted evidence and suspend affected automation or distribution. Never paste a discovered value into a ticket.
2. Have the credential owner revoke or rotate suspected credentials promptly. Assess logs, artifacts, caches, history, forks and affected users. Deleting the current line is insufficient. History rewriting requires separate authority.
3. Reproduce in isolation using synthetic data. Assign severity and ownership, review the fix independently and add a regression when feasible.
4. Confirm containment and new checks. Coordinate any notice, remediation instructions and timing with the owner and affected parties. Record residual risk and follow-up privately.

See [passive inspection limits](docs/architecture/SECURITY-MODEL.md) and [contribution threats](docs/community/COMMUNITY-SECURITY-MODEL.md).
