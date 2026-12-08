import { issuer } from './agent.mjs'

// Called when a wallet asks for the credential
export const toCredential = async ({ credentialConfiguration, holderBinding }) => {
  const [did] = await issuer.dids.getCreatedDids({ method: 'cheqd' })

  return {
    type: 'credentials',
    format: 'dc+sd-jwt',
    credentials: holderBinding.keys.map((holder) => ({
      payload: {
        vct: credentialConfiguration.vct,
        name: 'Ada Lovelace',
        course: 'Digital Identity',
      },
      holder,
      issuer: { method: 'did', didUrl: `${did.did}#key-1` },
      disclosureFrame: { _sd: ['name', 'course'] },
    })),
  }
}
