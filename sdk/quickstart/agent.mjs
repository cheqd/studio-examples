import { Agent, DidsModule } from '@credo-ts/core'
import { agentDependencies } from '@credo-ts/node'
import { CheqdDidRegistrar, CheqdDidResolver, CheqdModule, CheqdModuleConfig } from '@credo-ts/cheqd'
import { OpenId4VcModule } from '@credo-ts/openid4vc'
import { app, baseUrl, storage } from './config.mjs'
import { toCredential } from './credential.mjs'

export const issuer = new Agent({
  config: { allowInsecureHttpUrls: true }, // for localhost only
  dependencies: agentDependencies,
  modules: {
    askar: storage('issuer'),
    dids: new DidsModule({
      registrars: [new CheqdDidRegistrar()],
      resolvers: [new CheqdDidResolver()],
    }),
    cheqd: new CheqdModule(new CheqdModuleConfig({
      networks: [{ network: 'testnet', cosmosPayerSeed: process.env.CHEQD_PAYER_MNEMONIC }],
    })),
    openid4vc: new OpenId4VcModule({
      app,
      issuer: { baseUrl, credentialRequestToCredentialMapper: toCredential },
    }),
  },
})
