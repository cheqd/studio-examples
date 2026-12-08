import { Agent, DidsModule, KeyDidRegistrar, KeyDidResolver } from '@credo-ts/core'
import { agentDependencies } from '@credo-ts/node'
import { CheqdDidResolver, CheqdModule, CheqdModuleConfig } from '@credo-ts/cheqd'
import { OpenId4VcModule } from '@credo-ts/openid4vc'
import { storage } from './config.mjs'

export const acceptOffer = async (offer) => {
  const wallet = new Agent({
    config: { allowInsecureHttpUrls: true },
    dependencies: agentDependencies,
    modules: {
      askar: storage('wallet'),
      dids: new DidsModule({ registrars: [new KeyDidRegistrar()], resolvers: [new CheqdDidResolver(), new KeyDidResolver()] }),
      cheqd: new CheqdModule(new CheqdModuleConfig({ networks: [{ network: 'testnet' }] })),
      openid4vc: new OpenId4VcModule(),
    },
  })
  await wallet.initialize()
  const { didState } = await wallet.dids.create({ method: 'key', options: { createKey: { type: { kty: 'OKP', crv: 'Ed25519' } } } })
  const resolvedCredentialOffer = await wallet.openid4vc.holder.resolveCredentialOffer(offer)
  const token = await wallet.openid4vc.holder.requestToken({ resolvedCredentialOffer })
  const { credentials } = await wallet.openid4vc.holder.requestCredentials({
    resolvedCredentialOffer,
    ...token,
    credentialBindingResolver: () => ({ method: 'did', didUrls: [didState.didDocument.verificationMethod[0].id] }),
  })
  const compactSdJwtVc = credentials[0].record.firstCredential.compact
  const { isValid, sdJwtVc } = await wallet.sdJwtVc.verify({ compactSdJwtVc })
  const { name, course } = sdJwtVc.prettyClaims
  return { verified: isValid, name, course }
}
