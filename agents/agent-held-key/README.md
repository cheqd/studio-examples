# An agent's own key, and a KYA-OS delegation bound to it

> **Preview, coming soon.** The cheqd Studio API for keys an agent holds, and KYA-OS delegations, are not released
> yet. Until they are, `npm run register-key` and `npm run grant-delegation` fail (delegations answer
> `403 feature_disabled` while they are switched off). `npm test` runs now: it needs neither.

An AI agent makes an Ed25519 key and keeps it. It proves to cheqd Studio that it holds the key, and Studio registers the
public key for the agent. A KYA-OS delegation that Studio issues for the agent then names that key as its subject. An MCP
server that verifies the delegation with `@kya-os/mcp` and `holderBinding: "enforce"` runs the tool only when the caller
proves, on that call, that it holds the key. A copy of the delegation is refused.

Testnet only: the scripts refuse an agent or organisation DID that is not `did:cheqd:testnet`.

## What is in it

| File                          | What it does                                                                              |
| ----------------------------- | ----------------------------------------------------------------------------------------- |
| `src/agent-key.ts`            | Makes the agent's Ed25519 key once and keeps it in `agent-key.json`, readable by you only |
| `src/key-proof.ts`            | Signs Studio's challenge with the key: a compact JWS with the public key in its header    |
| `src/register-key.ts`         | Gets a challenge, signs it, and registers the key with `POST /agents/{agentId}/own-keys`  |
| `src/grant-delegation.ts`     | The organisation grants the agent a delegation for `read:invoices`, valid for one hour    |
| `src/mcp-server.ts`           | An MCP server with one tool, gated by `@kya-os/mcp` in `enforce` mode                     |
| `src/agent-call.ts`           | The agent's call: the delegation and a request proof (`_kyaos_proof`) made with its key   |
| `src/demo.ts`                 | Calls the server as the agent, then with a copy of the delegation, against cheqd testnet  |
| `test/holder-binding.test.ts` | The same checks offline, with an organisation made in the test and no network             |

## Prerequisites

- Node.js 22.9 or later, and npm.
- A cheqd Studio account and an API key. The key acts for your whole account, so keep it out of the agent's prompt
  and logs. To register a key without giving the agent an API key, use the portal instead: it shows the challenge,
  and you paste back the proof that the agent signed.
- An agent registered in cheqd Studio on testnet (its id goes in `AGENT_ID`).
- An organisation DID on testnet with an Ed25519 key under `assertionMethod` (`TRUSTED_ISSUER_DID`), which issues the
  delegation.

## Run it

```sh
npm ci                     # the pinned versions from package-lock.json
npm run check              # type check
npm test                   # offline tests: no Studio, no ledger, no network
cp .env.example .env       # then fill it in. Never commit .env
npm run register-key       # makes the key if there is none, and registers it
npm run grant-delegation   # preview: 403 until delegations are switched on
npm run demo               # verifies the delegation against cheqd testnet
```

`npm run demo` prints a line for each call and exits with code 1 if any is not as expected:

```text
PASS the agent, with its own key: allowed ...
PASS a copy, without a proof: refused ... holder_binding_failed ...
PASS a copy, with another key: refused ... holder_binding_failed ...
```

To replace the key, move `agent-key.json` away and run `npm run register-key -- --replace`. Studio lists the
delegations and mandates that still name the old key and revokes none of them: revoke each and grant it again.

## What the server has to configure

- `trustedRootIssuers`: the organisation DIDs it accepts delegations from.
- A did:cheqd resolver, and a status list check that reads the Bitstring status lists Studio publishes and checks
  their proof. `src/mcp-server.ts` builds it from `createRevocationChecker` and `createStatusListProofVerifier`. The
  library's `CheqdStatusListResolver` reads StatusList2021 lists only.
- `holderBinding: "enforce"`. The default is `off`, which accepts the delegation from anyone who has a copy.
- The KYA-OS control arguments (`_kyaos_delegation`, `_kyaos_proof`) in the tool's `inputSchema`, or the MCP SDK drops
  them before the gate sees them.

The memory stores the library uses by default (nonces, grants) work in one process only. A server with more than one
instance needs shared stores; see the `@kya-os/mcp` README.

## Limits

- Keep delegations short. A server with holder binding `off` or `warn` accepts a copy.
- Replacing the agent's key does not move its delegations. They still name the old key until you grant them again.
- The agent's own keys are not in its DID document. A server learns the key from the delegation's subject.
- cheqd Studio issues root delegations only. This server refuses a chain (`maxChainLength: 1`).

## Licence

[Apache 2.0](../../LICENSE).
