# cheqd Studio examples

Runnable example projects for [cheqd Studio](https://studio.cheqd.net). Each project runs on its own.

| Folder                                             | What it shows                                                                                       |
| -------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| [`sdk`](./sdk)                                     | Issue, hold and verify credentials with the Credo SDK on cheqd testnet: one project for each stage  |
| [`agents/agent-held-key`](./agents/agent-held-key) | Preview: an agent registers its own key, and an MCP server accepts a KYA-OS delegation only from it |

The examples run on cheqd **testnet** only. The `sdk` examples use the staging Studio API; `agents/agent-held-key` uses the
Studio API with testnet DIDs. See [`sdk/README.md`](./sdk/README.md) to get started, and each folder's README for what it
needs.

## Licence

[Apache 2.0](./LICENSE).
