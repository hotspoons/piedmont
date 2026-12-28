// A piston engine by its figures, written out as a script the simulator can run.
//
// The simulator (@apex/enginesim) comes with twenty engines, each hundreds of lines long. What tells one engine
// from another by ear is on its data sheet: how many cylinders, how they stand, when each fires, how big they
// are, how fast it turns, and what its exhaust goes through. A recipe is that sheet, a vehicle's document can carry
// one (`sounds.recipe`), and `engineScript` writes the rest: a crank whose pins are where that firing order needs
// them, a rod, a piston, valves that fit the bore, an ignition, a pipe.
//
// WHAT THE SIMULATOR CANNOT DO, and what is done instead:
//   - it knows four strokes only. A TWO-STROKE's cylinder is written as two that take turns, so that one fires on every
//     turn of the crank, and each lets its gas go at 95 degrees after the top, where the port of a two-stroke
//     opens. The pulses come when they should; the crankcase, the scavenging and the tuned pipe are not simulated;
//   - it burns a mixture behind a throttle. A DIESEL is its high compression, a faster and rougher burn, and a throttle
//     that never quite shuts; the injector's knock and the turbo are not simulated;
//   - a RADIAL has its real master rod and its slaves.

export interface EngineRecipe {
  name?: string
  layout: 'inline' | 'v' | 'flat' | 'radial'
  cylinders: number
  /** v: degrees between the banks */
  bank_deg?: number
  /** which bank each cylinder is in, 0 or 1; absent, the odd ones in the first and the even ones in the second */
  banks?: number[]
  bore_mm: number
  stroke_mm: number
  /** centre to centre; absent, 1.7 times the stroke */
  rod_mm?: number
  compression?: number
  /** the cylinders in the order they fire, from 1; absent, the usual one for the layout */
  firing_order?: number[]
  /** crank degrees at which each of them fires, in that order; absent, evenly */
  firing_deg?: number[]
  strokes?: 2 | 4
  fuel?: 'petrol' | 'diesel'
  idle_rpm: number
  redline_rpm: number
  /** how long the valves are open, crank degrees at 0.05 inch of lift: 190 is mild, 280 is a racing engine */
  cam_deg?: number
  /** how many pipes come out, each with its own share of the cylinders: 1, one for a bank, or one for each */
  exhaust?: 'one' | 'banks' | 'each'
  /** what the pipe goes through */
  muffler?: 'open' | 'sharp' | 'mild' | 'quiet'
  /** m from the valves to where the pipes join */
  header_m?: number
  /** 0…1: how uneven its burning is from one stroke to the next */
  rough?: number
}

/** firing orders that go without saying */
const ORDERS: Record<string, number[]> = {
  inline1: [1], inline2: [1, 2], inline3: [1, 3, 2], inline4: [1, 3, 4, 2], inline5: [1, 2, 4, 5, 3], inline6: [1, 5, 3, 6, 2, 4],
  v2: [1, 2], v4: [1, 3, 2, 4], v6: [1, 2, 3, 4, 5, 6], v8: [1, 8, 7, 2, 6, 5, 4, 3], v10: [1, 6, 5, 10, 2, 7, 3, 8, 4, 9], v12: [1, 12, 5, 8, 3, 10, 6, 7, 2, 11, 4, 9],
  flat2: [1, 2], flat4: [1, 3, 2, 4], flat6: [1, 6, 2, 4, 3, 5],
}
export function firingOrder(r: EngineRecipe): number[] {
  if (r.firing_order) return r.firing_order
  // a radial fires every other cylinder, twice round
  if (r.layout === 'radial') return Array.from({ length: r.cylinders }, (_, i) => ((i * 2) % r.cylinders) + 1)
  return ORDERS[`${r.layout}${r.cylinders}`] ?? Array.from({ length: r.cylinders }, (_, i) => i + 1)
}
/** crank degrees from one round of every cylinder to the next */
export const roundDeg = (r: EngineRecipe): number => (r.strokes === 2 ? 360 : 720)
/** when each cylinder fires, crank degrees, by its number */
export function firingAt(r: EngineRecipe): number[] {
  const order = firingOrder(r), out = Array<number>(r.cylinders).fill(0)
  order.forEach((c, i) => { out[c - 1] = r.firing_deg?.[i] ?? (i * roundDeg(r)) / r.cylinders })
  return out
}
/** the angle each cylinder leans at, degrees from upright */
export function leanOf(r: EngineRecipe, c: number): number {
  if (r.layout === 'radial') return ((r.cylinders - c + 1) % r.cylinders) * (360 / r.cylinders)
  if (r.layout === 'inline') return 0
  const half = r.layout === 'flat' ? 90 : (r.bank_deg ?? 90) / 2
  return (r.banks?.[c - 1] ?? (c - 1) % 2) ? -half : half
}
export const litres = (r: EngineRecipe): number => (Math.PI / 4) * r.bore_mm ** 2 * r.stroke_mm * r.cylinders * 1e-6

/** what is wrong with a recipe, in words for whoever wrote it; empty when it can be built */
export function recipeFaults(r: EngineRecipe): string[] {
  const bad: string[] = [], n = r.cylinders
  if (!Number.isInteger(n) || n < 1 || n > 18) return [`${n} cylinders: 1 to 18 can be built`]
  if (r.strokes !== undefined && r.strokes !== 2 && r.strokes !== 4) bad.push('strokes is 2 or 4')
  if (r.layout === 'radial' && (n % 2 === 0 || n < 3 || r.strokes === 2)) bad.push('a radial has an odd number of cylinders, 3 or more, and four strokes')
  if (r.layout !== 'radial' && n * (r.strokes === 2 ? 2 : 1) > 16) bad.push('more than 16 cylinders, or 8 of a two-stroke, cannot be built')
  const order = firingOrder(r)
  if (order.length !== n || new Set(order).size !== n || order.some((c) => !Number.isInteger(c) || c < 1 || c > n)) bad.push(`the firing order must name each of the ${n} cylinders once`)
  if (r.firing_deg && (r.firing_deg.length !== n || r.firing_deg.some((d, i, a) => d < 0 || d >= roundDeg(r) || (i > 0 && d < a[i - 1])))) bad.push(`firing_deg wants ${n} angles that rise from 0 to under ${roundDeg(r)}`)
  if (r.banks && (r.banks.length !== n || r.banks.some((b) => b !== 0 && b !== 1))) bad.push(`banks wants ${n} numbers, each 0 or 1`)
  if (!(r.redline_rpm > r.idle_rpm)) bad.push('the redline must be over the idle')
  return bad
}

const PIPE = {
  open: { ir: 'minimal_muffling_01', volume: 0.5 },
  sharp: { ir: 'minimal_muffling_03', volume: 0.5 },
  mild: { ir: 'mild_exhaust_0_reverb', volume: 1 },
  quiet: { ir: 'default_0', volume: 4 },
}
const f = (v: number) => (Math.round(v * 1e5) / 1e5).toString()

/**
 * The script of an engine. Throws on a recipe that `recipeFaults` finds something wrong with. `alike`: every cylinder has
 * the same pipe, to check the crank by (pipelines/sounds/engines.mjs); no real engine is made so.
 */
export function engineScript(r: EngineRecipe, alike = false): string {
  const bad = recipeFaults(r)
  if (bad.length) throw new Error(bad.join('; '))
  const two = r.strokes === 2, diesel = r.fuel === 'diesel', radial = r.layout === 'radial'
  const at = firingAt(r)
  // every cylinder the simulator is given: which one it is, and when it fires in the 720 degrees
  const cyl = two ? at.flatMap((d, c) => [{ c, d }, { c, d: d + 360 }]) : at.map((d, c) => ({ c, d }))
  const n = cyl.length, bore = r.bore_mm, stroke = r.stroke_mm, rod = r.rod_mm ?? stroke * 1.7, deck = 0.35 * bore + 5
  const swept = (Math.PI / 4) * bore * bore * stroke / 1000, chamber = swept / ((r.compression ?? (diesel ? 17 : two ? 7.5 : 10)) - 1)
  const total = (swept * r.cylinders) / 1000, revs = r.redline_rpm
  const cam = r.cam_deg ?? (diesel ? 190 : Math.min(270, 195 + revs / 150))
  // valves pass what the bore and the revs ask for: a published head of a 100 mm bore at 6500 rpm is 1
  const flow = Math.max(0.12, (swept / 700) * (revs / 6500)), lift = Math.max(5, bore * 0.105)
  const air = Math.max(25, (total * revs) / 3456 * 61 * 1.1), port = (Math.PI / 4) * (bore * 0.4) ** 2 / 100
  const hz = Math.round(Math.min(30000, Math.max(8000, 9000 * Math.cbrt(500 / swept) * Math.max(1, revs / 7000))) / 500) * 500
  const pipe = PIPE[r.muffler ?? 'mild'], rough = r.rough ?? (diesel ? 0.5 : 0.25)
  const mode = alike ? 'one' : r.exhaust ?? (radial || r.layout === 'inline' ? 'one' : 'banks')
  const pipeOf = (c: number) => (mode === 'one' ? 0 : mode === 'each' ? c : radial ? (c * 2 >= r.cylinders ? 1 : 0) : r.banks?.[c] ?? c % 2)
  const pipes = Math.max(...cyl.map((k) => pipeOf(k.c))) + 1
  const mass = 0.09 * (bore / 60) ** 3, header = r.header_m ?? 0.5
  const leans = [...new Set(cyl.map((k) => leanOf(r, k.c + 1)))]
  // the exhaust opens at a two-stroke's port, or before the bottom as valves do; degrees before and after the top between the strokes
  const exAt = two ? 148 : 112, inAt = two ? 95 : 110, exDur = two ? 215 : cam + 6, inDur = two ? 200 : cam
  const master = cyl.findIndex((k) => k.c === 0)
  const o: string[] = []
  const p = (s: string) => { o.push(s) }
  p(`import "engine_sim.mr"

units units()
constants constants()
impulse_response_library ir_lib()

label cycle(2 * 360 * units.deg)

private node valves {
    input parameters;
    input intake_camshaft;
    input exhaust_camshaft;
    alias output __out: head;

    function intake_flow(50 * units.thou)
    function exhaust_flow(50 * units.thou)`)
  const IN = [0, 58, 103, 156, 214, 249, 268, 280, 280, 281], EX = [0, 37, 72, 113, 160, 196, 222, 235, 245, 246], reach = lift / 11.5
  for (let i = 0; i < 10; i++) {
    p(`    intake_flow.add_sample(${f(i * 50 * reach)} * units.thou, k_28inH2O(${f(IN[i] * flow)}))`)
    p(`    exhaust_flow.add_sample(${f(i * 50 * reach)} * units.thou, k_28inH2O(${f(EX[i] * flow)}))`)
  }
  p(`
    generic_cylinder_head head(
        chamber_volume: ${f(chamber)} * units.cc,
        intake_runner_volume: ${f(swept * 0.3)} * units.cc,
        intake_runner_cross_section_area: ${f(port * 1.4)} * units.cm2,
        exhaust_runner_volume: ${f(swept * 0.12)} * units.cc,
        exhaust_runner_cross_section_area: ${f(port)} * units.cm2,
        intake_port_flow: intake_flow,
        exhaust_port_flow: exhaust_flow,
        valvetrain: standard_valvetrain(intake_camshaft: intake_camshaft, exhaust_camshaft: exhaust_camshaft)
    )
}

private node made {
    alias output __out: engine;

    engine engine(
        name: "${(r.name ?? `${r.layout} ${r.cylinders}`).replace(/[^\w .,()/-]/g, '').slice(0, 60)}",
        starter_torque: ${f(40 + total * 60)} * units.lb_ft,
        starter_speed: ${f(Math.min(500, r.idle_rpm * 0.6))} * units.rpm,
        redline: ${f(revs)} * units.rpm,
        fuel: fuel(max_burning_efficiency: ${diesel ? '1.0' : '0.95'}, burning_efficiency_randomness: ${f(0.15 + rough * 0.8)}${diesel ? ', max_turbulence_effect: 4.0' : ''}),
        throttle_gamma: ${diesel ? '1.2' : '2.0'},
        hf_gain: ${f(0.004 + rough * 0.012)},
        noise: ${f(0.3 + rough)},
        jitter: ${f(0.08 + rough * 0.7)},
        simulation_frequency: ${hz}
    )

    crankshaft c0(
        throw: ${f(stroke / 2)} * units.mm,
        flywheel_mass: ${f(2 + total * 3)} * units.kg,
        mass: ${f(3 + total * 5)} * units.kg,
        friction_torque: ${f(0.5 + total)} * units.lb_ft,
        moment_of_inertia: ${f(0.02 + total * 0.06)},
        position_x: 0.0,
        position_y: 0.0,
        tdc: constants.pi / 2
    )

    piston_parameters piston_params(
        mass: ${f(mass * 1000)} * units.g,
        compression_height: ${f(deck)} * units.mm,
        wrist_pin_position: 0.0,
        displacement: 0.0
    )

    intake intake(
        plenum_volume: ${f(Math.max(0.3, total * 0.6))} * units.L,
        plenum_cross_section_area: ${f(8 + total * 6)} * units.cm2,
        intake_flow_rate: k_carb(${f(air * (diesel ? 1.6 : 1.1))}),
        runner_flow_rate: k_carb(${f((air / r.cylinders) * 2.2)}),
        runner_length: ${f(diesel ? 0.3 : 0.25)} * units.m,
        idle_flow_rate: k_carb(0.0),
        idle_throttle_plate_position: ${diesel ? '0.985' : '0.9955'},
        velocity_decay: 0.6
    )

    exhaust_system_parameters es_params(
        outlet_flow_rate: k_carb(${f(Math.max(150, air * 2.2))}),
        primary_tube_length: ${f(header)} * units.m,
        primary_flow_rate: k_carb(${f(Math.max(60, (air / r.cylinders) * 3.2))}),
        velocity_decay: ${two ? '0.6' : '0.9'},
        volume: ${f(4 + total * 6)} * units.L
    )

    harmonic_cam_lobe intake_lobe(duration_at_50_thou: ${f(inDur)} * units.deg, gamma: ${two ? '1.4' : '1.1'}, lift: ${f(lift)} * units.mm, steps: 100)
    harmonic_cam_lobe exhaust_lobe(duration_at_50_thou: ${f(exDur)} * units.deg, gamma: ${two ? '1.6' : '1.1'}, lift: ${f(lift * 0.97)} * units.mm, steps: 100)
    camshaft_parameters cam_params(advance: 0.0, base_radius: ${f(Math.max(14, bore * 0.2))} * units.mm)

    cylinder_head_parameters head_params()
    cylinder_bank_parameters bank_params(bore: ${f(bore)} * units.mm, deck_height: ${f(stroke / 2 + rod + deck)} * units.mm)`)
  for (let i = 0; i < pipes; i++) p(`    exhaust_system pipe${i}(es_params, length: ${f(1.5 + 0.1 * i)} * units.m, audio_volume: ${f((pipe.volume / Math.max(1, pipes)) * (i ? 0.85 : 1))}, impulse_response: ir_lib.${pipe.ir})`)
  // the rods: on a pin each, or a radial's slaves round its master
  const slave = stroke * 0.38
  p(`    connecting_rod_parameters rod_params(mass: ${f(mass * 1200)} * units.g, moment_of_inertia: ${f((mass * 1.2 * (rod / 1000) ** 2) / 12)}, center_of_mass: 0.0, length: ${f(radial ? rod - slave : rod)} * units.mm)`)
  if (radial) {
    p(`    rod_journal pin0(angle: 0.0)
    c0.add_rod_journal(pin0)
    connecting_rod master(connecting_rod_parameters(rod_params, slave_throw: ${f(slave)} * units.mm, length: ${f(rod)} * units.mm))`)
    for (let i = 0; i < n; i++) p(`    rod_journal slave${i}(angle: ${f(leanOf(r, cyl[i].c + 1))} * units.deg)\n    master.add_slave_journal(slave${i})`)
  } else for (let i = 0; i < n; i++) {
    // the pin stands under its cylinder at the moment that fires
    p(`    rod_journal pin${i}(angle: ${f((cyl[i].d + leanOf(r, cyl[i].c + 1) + 720) % 360)} * units.deg)\n    c0.add_rod_journal(pin${i})`)
  }
  for (let i = 0; i < n; i++) p(`    ignition_wire wire${i}()`)
  leans.forEach((lean, b) => {
    const mine = cyl.map((k, i) => ({ ...k, i })).filter((k) => leanOf(r, k.c + 1) === lean)
    p(`    camshaft in${b}(cam_params, lobe_profile: intake_lobe)\n    camshaft ex${b}(cam_params, lobe_profile: exhaust_lobe)\n    cylinder_bank bank${b}(bank_params, angle: ${f(lean)} * units.deg)`)
    for (const k of mine) {
      p(`    in${b}.add_lobe(${f((360 + inAt + k.d) % 720)} * units.deg)\n    ex${b}.add_lobe(${f((360 - exAt + k.d + 720) % 720)} * units.deg)`)
      p(`    bank${b}.add_cylinder(
        piston: piston(piston_params, blowby: k_28inH2O(${f(0.02 + 0.03 * ((k.i * 7) % 3))})),
        connecting_rod: ${radial && k.i === master ? 'master' : 'connecting_rod(rod_params)'},
        rod_journal: ${radial ? (k.i === master ? 'pin0' : `slave${k.i}`) : `pin${k.i}`},
        intake: intake,
        exhaust_system: pipe${pipeOf(k.c)},
        ignition_wire: wire${k.i},
        primary_length: ${f(header * (0.05 + (alike ? 0 : 0.04) * ((k.c * 3) % 4)))} * units.m,
        sound_attenuation: ${f(alike ? 1 : 0.92 + 0.03 * ((k.c * 5) % 4))}
    )`)
    }
    p(`    bank${b}.set_cylinder_head(valves(parameters: head_params, intake_camshaft: in${b}, exhaust_camshaft: ex${b}))\n    engine.add_cylinder_bank(bank${b})`)
  })
  p(`    engine.add_crankshaft(c0)

    function timing_curve(${f(revs / 5)} * units.rpm)
    timing_curve
        .add_sample(0, ${diesel ? 8 : 12} * units.deg)
        .add_sample(${f(revs * 0.33)} * units.rpm, ${diesel ? 12 : 24} * units.deg)
        .add_sample(${f(revs * 0.66)} * units.rpm, ${diesel ? 16 : 32} * units.deg)
        .add_sample(${f(revs * 1.2)} * units.rpm, ${diesel ? 18 : 34} * units.deg)

    ignition_module ignition(timing_curve: timing_curve, rev_limit: ${f(revs * 1.03)} * units.rpm, limiter_duration: 0.1)`)
  for (let i = 0; i < n; i++) p(`    ignition.connect_wire(wire${i}, ${f(cyl[i].d)} * units.deg)`)
  p(`    engine.add_ignition_module(ignition)
}

public node main {
    set_engine(made())
    set_vehicle(vehicle())
    set_transmission(transmission().add_gear(3.0))
}
`)
  return o.join('\n')
}
