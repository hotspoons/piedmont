// Where a dry run happens (dryrun.ts): off the page, so that it can be stopped.
import { dryRunHere } from './dryrun'

self.onmessage = (e: MessageEvent<string>) => { void dryRunHere(e.data).then((r) => self.postMessage(r)) }
self.postMessage('ready')
