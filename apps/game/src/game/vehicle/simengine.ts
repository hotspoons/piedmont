// A simulated engine that starts the right way round: crank.js goes into the audio thread first (it says why).
import { EngineSim, type EngineSimOptions } from '@apex/enginesim'
import crankUrl from './crank.js?url&no-inline'

export async function createEngine(context: BaseAudioContext, options: EngineSimOptions = {}): Promise<EngineSim> {
  await context.audioWorklet.addModule(crankUrl)
  return EngineSim.create(context, options)
}
