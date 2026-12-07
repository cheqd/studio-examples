import { randomUUID } from 'node:crypto'
import express from 'express'
import { AskarModule } from '@credo-ts/askar'
import { NativeAskar } from '@openwallet-foundation/askar-nodejs'

export const app = express()
export const baseUrl = 'http://localhost:3101/oid4vci'
export const storage = (name) =>
  new AskarModule({
    askar: NativeAskar,
    store: { id: `${name}-${randomUUID()}`, key: randomUUID(), database: { type: 'sqlite', config: { inMemory: true } } },
  })
