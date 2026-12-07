# Quickstart: issue a credential with Credo

The shortest working version of the journey, and the code in the "Issue a credential with Credo" video. It creates an
issuer `did:cheqd` on testnet, offers a credential over OpenID4VCI, and has a wallet accept and verify it.

| File             | What it does                                                          |
| ---------------- | --------------------------------------------------------------------- |
| `agent.mjs`      | The issuer: a Credo agent that can write to cheqd and serve OpenID4VCI |
| `credential.mjs` | What goes in the credential, and which claims can be disclosed alone  |
| `issue.mjs`      | Creates the DID, describes the credential and offers it               |
| `wallet.mjs`     | A holder agent that accepts the offer and verifies the credential     |
| `config.mjs`     | Storage and the local web server                                      |

## Run it

You need Node.js 20.19 or later, and a cheqd testnet account with at least 5,000 CHEQ. The [setup](../setup/) example
creates one and tops it up from the faucet.

```sh
npm ci
cp .env.example .env      # then add your testnet mnemonic
npm start
```

```text
Issuer DID   did:cheqd:testnet:164365ba-65d4-48e0-bb17-d83d7cea8680
Offer        openid-credential-offer://?credential_offer_uri=http%3A%2F%2Flocalhost%3A3101%2Foid4vci%2F…
In the wallet { verified: true, name: 'Ada Lovelace', course: 'Digital Identity' }
```

Each run creates a new DID, which costs about 2,500 testnet CHEQ and cannot be deleted.

## Before you build on it

- Storage is in memory, so the keys are gone when the script ends. Use a file or Postgres store, with a secret key.
- `allowInsecureHttpUrls` is for localhost. Remove it and serve the issuer over https.
- There is no status list, so the credential cannot be revoked. The [issue](../issue/) and [verify](../verify/) examples
  add one.
