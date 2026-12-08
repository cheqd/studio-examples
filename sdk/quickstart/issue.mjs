import { issuer } from './agent.mjs'
import { app } from './config.mjs'
import { acceptOffer } from './wallet.mjs'

await issuer.initialize()
app.listen(3101)

// 1. Create the issuer's DID on cheqd
const { didState } = await issuer.dids.create({
  method: 'cheqd',
  options: {
    network: 'testnet',
    methodSpecificIdAlgo: 'uuid',
    createKey: { type: { kty: 'OKP', crv: 'Ed25519' } },
  },
})
if (didState.state !== 'finished') throw new Error(didState.reason)
console.log('Issuer DID  ', didState.did)

// 2. Say what you issue
const { issuerId } = await issuer.openid4vc.issuer.createIssuer({
  credentialConfigurationsSupported: {
    CourseCertificate: {
      format: 'dc+sd-jwt',
      vct: 'CourseCertificate',
      scope: 'CourseCertificate',
      proof_types_supported: { jwt: { proof_signing_alg_values_supported: ['EdDSA'] } },
      cryptographic_binding_methods_supported: ['did:key'],
    },
  },
})

// 3. Offer it to a wallet
const { credentialOffer } = await issuer.openid4vc.issuer.createCredentialOffer({
  issuerId,
  credentialConfigurationIds: ['CourseCertificate'],
  preAuthorizedCodeFlowConfig: {},
  version: 'v1',
})
console.log('Offer       ', credentialOffer)

// 4. The wallet accepts, and checks the signature against the ledger
const credential = await acceptOffer(credentialOffer)
console.log('In the wallet', credential)
process.exit()
