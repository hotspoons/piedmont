// node rust/tools/network.mjs <site>/web <out.txt> : a map's roads and junctions as the core reads them
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { twin } from './bundle.mjs'
writeFileSync(process.argv[3], (await twin()).networkOf(JSON.parse(readFileSync(join(process.argv[2], 'manifest.json'), 'utf8'))))
