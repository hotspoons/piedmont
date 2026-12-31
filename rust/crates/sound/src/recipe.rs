//! A piston engine by its data sheet, written out as a script the simulator can run: `game/vehicle/enginerecipe.ts`,
//! which says why each number is what it is. The two must write the same script (`tests/sheet.rs`).
use serde_json::Value;
use std::fmt::Write;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Layout { Inline, V, Flat, Radial }
#[derive(Clone, Debug, PartialEq)]
pub struct Recipe {
    pub name: Option<String>, pub layout: Layout, pub cylinders: usize, pub bank: Option<f64>, pub banks: Option<Vec<usize>>, pub bore: f64, pub stroke: f64, pub rod: Option<f64>, pub compression: Option<f64>,
    pub order: Option<Vec<usize>>, pub degrees: Option<Vec<f64>>, pub two: bool, pub diesel: bool, pub idle: f64, pub redline: f64, pub cam: Option<f64>, pub exhaust: Option<String>, pub muffler: Option<String>, pub header: Option<f64>, pub rough: Option<f64>,
}
impl Recipe {
    pub fn read(v: &Value) -> Option<Recipe> {
        let n = |k: &str| v[k].as_f64();
        let list = |k: &str| v[k].as_array().map(|a| a.iter().filter_map(Value::as_f64).collect::<Vec<_>>());
        let whole = |k: &str| list(k).map(|l| l.into_iter().map(|v| v as usize).collect());
        let text = |k: &str| v[k].as_str().map(String::from);
        Some(Recipe {
            name: text("name"), layout: match v["layout"].as_str()? { "inline" => Layout::Inline, "v" => Layout::V, "flat" => Layout::Flat, "radial" => Layout::Radial, _ => return None }, cylinders: n("cylinders")? as usize, bank: n("bank_deg"), banks: whole("banks"),
            bore: n("bore_mm")?, stroke: n("stroke_mm")?, rod: n("rod_mm"), compression: n("compression"), order: whole("firing_order"), degrees: list("firing_deg"), two: n("strokes") == Some(2.0), diesel: v["fuel"] == "diesel", idle: n("idle_rpm")?, redline: n("redline_rpm")?,
            cam: n("cam_deg"), exhaust: text("exhaust"), muffler: text("muffler"), header: n("header_m"), rough: n("rough"),
        })
    }
    fn order(&self) -> Vec<usize> {
        if let Some(o) = &self.order { return o.clone() }
        let n = self.cylinders;
        // a radial fires every other cylinder, twice round
        if self.layout == Layout::Radial { return (0..n).map(|i| (i * 2) % n + 1).collect() }
        match (self.layout, n) {
            (Layout::Inline, 3) => vec![1, 3, 2], (Layout::Inline, 4) => vec![1, 3, 4, 2], (Layout::Inline, 5) => vec![1, 2, 4, 5, 3], (Layout::Inline, 6) => vec![1, 5, 3, 6, 2, 4],
            (Layout::V | Layout::Flat, 4) => vec![1, 3, 2, 4], (Layout::V, 8) => vec![1, 8, 7, 2, 6, 5, 4, 3], (Layout::V, 10) => vec![1, 6, 5, 10, 2, 7, 3, 8, 4, 9], (Layout::V, 12) => vec![1, 12, 5, 8, 3, 10, 6, 7, 2, 11, 4, 9],
            (Layout::Flat, 6) => vec![1, 6, 2, 4, 3, 5], _ => (1..=n).collect(),
        }
    }
    /// crank degrees from one round of every cylinder to the next
    fn round(&self) -> f64 { if self.two { 360.0 } else { 720.0 } }
    /// when each cylinder fires, crank degrees, by its number
    fn fires(&self) -> Vec<f64> {
        let mut out = vec![0.0; self.cylinders];
        for (i, c) in self.order().into_iter().enumerate() { out[c - 1] = self.degrees.as_ref().and_then(|d| d.get(i).copied()).unwrap_or(i as f64 * self.round() / self.cylinders as f64) }
        out
    }
    /// how far cylinder `c`, from 1, leans from upright, degrees
    fn lean(&self, c: usize) -> f64 {
        let n = self.cylinders;
        match self.layout {
            Layout::Radial => ((n - c + 1) % n) as f64 * (360.0 / n as f64),
            Layout::Inline => 0.0,
            _ => { let half = if self.layout == Layout::Flat { 90.0 } else { self.bank.unwrap_or(90.0) / 2.0 }; if self.banks.as_ref().and_then(|b| b.get(c - 1).copied()).unwrap_or((c - 1) % 2) != 0 { -half } else { half } }
        }
    }
    /// what is wrong with it; none: it can be built
    pub fn fault(&self) -> Option<String> {
        let (n, two) = (self.cylinders, self.two);
        if !(1..=18).contains(&n) { return Some(format!("{n} cylinders: 1 to 18 can be built")) }
        if self.layout == Layout::Radial && (n % 2 == 0 || n < 3 || two) { return Some("a radial has an odd number of cylinders, 3 or more, and four strokes".into()) }
        if self.layout != Layout::Radial && n * if two { 2 } else { 1 } > 16 { return Some("more than 16 cylinders, or 8 of a two-stroke, cannot be built".into()) }
        let mut o = self.order();
        o.sort_unstable();
        if o != (1..=n).collect::<Vec<_>>() { return Some(format!("the firing order must name each of the {n} cylinders once")) }
        if self.degrees.as_ref().is_some_and(|d| d.len() != n || d.iter().any(|v| *v < 0.0 || *v >= self.round()) || d.windows(2).any(|w| w[1] < w[0])) { return Some(format!("firing_deg wants {n} angles that rise from 0 to under {}", self.round())) }
        if self.banks.as_ref().is_some_and(|b| b.len() != n || b.iter().any(|b| *b > 1)) { return Some(format!("banks wants {n} numbers, each 0 or 1")) }
        (self.redline <= self.idle).then(|| "the redline must be over the idle".into())
    }
    pub fn script(&self) -> Result<String, String> {
        if let Some(f) = self.fault() { return Err(f) }
        let (two, diesel, radial) = (self.two, self.diesel, self.layout == Layout::Radial);
        // every cylinder the simulator is given: which one it is, and when it fires in the 720 degrees
        let cyl: Vec<(usize, f64)> = self.fires().into_iter().enumerate().flat_map(|(c, d)| if two { vec![(c, d), (c, d + 360.0)] } else { vec![(c, d)] }).collect();
        let (n, count, bore, stroke) = (cyl.len(), self.cylinders as f64, self.bore, self.stroke);
        let rod = self.rod.unwrap_or(stroke * 1.7);
        let deck = 0.35 * bore + 5.0;
        let pi = std::f64::consts::PI;
        let swept = pi / 4.0 * bore * bore * stroke / 1000.0;
        let chamber = swept / (self.compression.unwrap_or(if diesel { 17.0 } else if two { 7.5 } else { 10.0 }) - 1.0);
        let (total, revs) = (swept * count / 1000.0, self.redline);
        let cam = self.cam.unwrap_or(if diesel { 190.0 } else { (195.0 + revs / 150.0).min(270.0) });
        // valves pass what the bore and the revs ask for: a published head of a 100 mm bore at 6500 rpm is 1
        let (flow, lift) = ((swept / 700.0 * (revs / 6500.0)).max(0.12), (bore * 0.105).max(5.0));
        let (air, port) = ((total * revs / 3456.0 * 61.0 * 1.1).max(25.0), pi / 4.0 * (bore * 0.4).powi(2) / 100.0);
        let hz = js_round((9000.0 * (500.0 / swept).cbrt() * (revs / 7000.0).max(1.0)).clamp(8000.0, 30_000.0) / 500.0) * 500.0;
        let (ir, volume) = match self.muffler.as_deref() { Some("open") => ("minimal_muffling_01", 0.5), Some("sharp") => ("minimal_muffling_03", 0.5), Some("quiet") => ("default_0", 4.0), _ => ("mild_exhaust_0_reverb", 1.0) };
        let rough = self.rough.unwrap_or(if diesel { 0.5 } else { 0.25 });
        let mode = self.exhaust.as_deref().unwrap_or(if radial || self.layout == Layout::Inline { "one" } else { "banks" });
        let pipe_of = |c: usize| match mode { "one" => 0, "each" => c, _ if radial => usize::from(c * 2 >= self.cylinders), _ => self.banks.as_ref().and_then(|b| b.get(c).copied()).unwrap_or(c % 2) };
        let pipes = cyl.iter().map(|k| pipe_of(k.0)).max().unwrap_or(0) + 1;
        let (mass, header) = (0.09 * (bore / 60.0).powi(3), self.header.unwrap_or(0.5));
        let mut leans: Vec<f64> = vec![];
        for k in &cyl { let l = self.lean(k.0 + 1); if !leans.contains(&l) { leans.push(l) } }
        // the exhaust opens at a two-stroke's port, or before the bottom as valves do
        let (ex_at, in_at, ex_for, in_for) = if two { (148.0, 95.0, 215.0, 200.0) } else { (112.0, 110.0, cam + 6.0, cam) };
        let master = cyl.iter().position(|k| k.0 == 0).unwrap_or(0);
        let mut o = String::from("import \"engine_sim.mr\"\n\nunits units()\nconstants constants()\nimpulse_response_library ir_lib()\n\nlabel cycle(2 * 360 * units.deg)\n\nprivate node valves {\n    input parameters;\n    input intake_camshaft;\n    input exhaust_camshaft;\n    alias output __out: head;\n\n    function intake_flow(50 * units.thou)\n    function exhaust_flow(50 * units.thou)\n");
        macro_rules! p { ($($t:tt)*) => { { let _ = writeln!(o, $($t)*); } } }
        const IN: [f64; 10] = [0.0, 58.0, 103.0, 156.0, 214.0, 249.0, 268.0, 280.0, 280.0, 281.0];
        const EX: [f64; 10] = [0.0, 37.0, 72.0, 113.0, 160.0, 196.0, 222.0, 235.0, 245.0, 246.0];
        let reach = lift / 11.5;
        for i in 0..10 {
            p!("    intake_flow.add_sample({} * units.thou, k_28inH2O({}))", f(i as f64 * 50.0 * reach), f(IN[i] * flow));
            p!("    exhaust_flow.add_sample({} * units.thou, k_28inH2O({}))", f(i as f64 * 50.0 * reach), f(EX[i] * flow));
        }
        p!("\n    generic_cylinder_head head(\n        chamber_volume: {} * units.cc,\n        intake_runner_volume: {} * units.cc,\n        intake_runner_cross_section_area: {} * units.cm2,\n        exhaust_runner_volume: {} * units.cc,\n        exhaust_runner_cross_section_area: {} * units.cm2,\n        intake_port_flow: intake_flow,\n        exhaust_port_flow: exhaust_flow,\n        valvetrain: standard_valvetrain(intake_camshaft: intake_camshaft, exhaust_camshaft: exhaust_camshaft)\n    )\n}}\n\nprivate node made {{\n    alias output __out: engine;\n", f(chamber), f(swept * 0.3), f(port * 1.4), f(swept * 0.12), f(port));
        let name: String = self.name.clone().unwrap_or_else(|| format!("{} {}", match self.layout { Layout::Inline => "inline", Layout::V => "v", Layout::Flat => "flat", Layout::Radial => "radial" }, self.cylinders)).chars().filter(|c| c.is_ascii_alphanumeric() || " _.,()/-".contains(*c)).take(60).collect();
        p!("    engine engine(\n        name: \"{name}\",\n        starter_torque: {} * units.lb_ft,\n        starter_speed: {} * units.rpm,\n        redline: {} * units.rpm,\n        fuel: fuel(max_burning_efficiency: {}, burning_efficiency_randomness: {}{}),\n        throttle_gamma: {},\n        hf_gain: {},\n        noise: {},\n        jitter: {},\n        simulation_frequency: {hz}\n    )\n", f(40.0 + total * 60.0), f((self.idle * 0.6).min(500.0)), f(revs), if diesel { "1.0" } else { "0.95" }, f(0.15 + rough * 0.8), if diesel { ", max_turbulence_effect: 4.0" } else { "" }, if diesel { "1.2" } else { "2.0" }, f(0.004 + rough * 0.012), f(0.3 + rough), f(0.08 + rough * 0.7));
        p!("    crankshaft c0(\n        throw: {} * units.mm,\n        flywheel_mass: {} * units.kg,\n        mass: {} * units.kg,\n        friction_torque: {} * units.lb_ft,\n        moment_of_inertia: {},\n        position_x: 0.0,\n        position_y: 0.0,\n        tdc: constants.pi / 2\n    )\n", f(stroke / 2.0), f(2.0 + total * 3.0), f(3.0 + total * 5.0), f(0.5 + total), f(0.02 + total * 0.06));
        p!("    piston_parameters piston_params(\n        mass: {} * units.g,\n        compression_height: {} * units.mm,\n        wrist_pin_position: 0.0,\n        displacement: 0.0\n    )\n", f(mass * 1000.0), f(deck));
        p!("    intake intake(\n        plenum_volume: {} * units.L,\n        plenum_cross_section_area: {} * units.cm2,\n        intake_flow_rate: k_carb({}),\n        runner_flow_rate: k_carb({}),\n        runner_length: {} * units.m,\n        idle_flow_rate: k_carb(0.0),\n        idle_throttle_plate_position: {},\n        velocity_decay: 0.6\n    )\n", f((total * 0.6).max(0.3)), f(8.0 + total * 6.0), f(air * if diesel { 1.6 } else { 1.1 }), f(air / count * 2.2), f(if diesel { 0.3 } else { 0.25 }), if diesel { "0.985" } else { "0.9955" });
        p!("    exhaust_system_parameters es_params(\n        outlet_flow_rate: k_carb({}),\n        primary_tube_length: {} * units.m,\n        primary_flow_rate: k_carb({}),\n        velocity_decay: {},\n        volume: {} * units.L\n    )\n", f((air * 2.2).max(150.0)), f(header), f((air / count * 3.2).max(60.0)), if two { "0.6" } else { "0.9" }, f(4.0 + total * 6.0));
        p!("    harmonic_cam_lobe intake_lobe(duration_at_50_thou: {} * units.deg, gamma: {}, lift: {} * units.mm, steps: 100)\n    harmonic_cam_lobe exhaust_lobe(duration_at_50_thou: {} * units.deg, gamma: {}, lift: {} * units.mm, steps: 100)\n    camshaft_parameters cam_params(advance: 0.0, base_radius: {} * units.mm)\n", f(in_for), if two { "1.4" } else { "1.1" }, f(lift), f(ex_for), if two { "1.6" } else { "1.1" }, f(lift * 0.97), f((bore * 0.2).max(14.0)));
        p!("    cylinder_head_parameters head_params()\n    cylinder_bank_parameters bank_params(bore: {} * units.mm, deck_height: {} * units.mm)", f(bore), f(stroke / 2.0 + rod + deck));
        for i in 0..pipes { p!("    exhaust_system pipe{i}(es_params, length: {} * units.m, audio_volume: {}, impulse_response: ir_lib.{ir})", f(1.5 + 0.1 * i as f64), f(volume / pipes as f64 * if i > 0 { 0.85 } else { 1.0 })) }
        // the rods: on a pin each, or a radial's slaves round its master
        let slave = stroke * 0.38;
        p!("    connecting_rod_parameters rod_params(mass: {} * units.g, moment_of_inertia: {}, center_of_mass: 0.0, length: {} * units.mm)", f(mass * 1200.0), f(mass * 1.2 * (rod / 1000.0).powi(2) / 12.0), f(if radial { rod - slave } else { rod }));
        if radial {
            p!("    rod_journal pin0(angle: 0.0)\n    c0.add_rod_journal(pin0)\n    connecting_rod master(connecting_rod_parameters(rod_params, slave_throw: {} * units.mm, length: {} * units.mm))", f(slave), f(rod));
            for (i, k) in cyl.iter().enumerate() { p!("    rod_journal slave{i}(angle: {} * units.deg)\n    master.add_slave_journal(slave{i})", f(self.lean(k.0 + 1))) }
        } else {
            // the pin stands under its cylinder at the moment that fires
            for (i, k) in cyl.iter().enumerate() { p!("    rod_journal pin{i}(angle: {} * units.deg)\n    c0.add_rod_journal(pin{i})", f((k.1 + self.lean(k.0 + 1) + 720.0) % 360.0)) }
        }
        for i in 0..n { p!("    ignition_wire wire{i}()") }
        for (b, lean) in leans.iter().enumerate() {
            p!("    camshaft in{b}(cam_params, lobe_profile: intake_lobe)\n    camshaft ex{b}(cam_params, lobe_profile: exhaust_lobe)\n    cylinder_bank bank{b}(bank_params, angle: {} * units.deg)", f(*lean));
            for (i, k) in cyl.iter().enumerate().filter(|(_, k)| self.lean(k.0 + 1) == *lean) {
                p!("    in{b}.add_lobe({} * units.deg)\n    ex{b}.add_lobe({} * units.deg)", f((360.0 + in_at + k.1) % 720.0), f((360.0 - ex_at + k.1 + 720.0) % 720.0));
                let (rod, pin) = (if radial && i == master { "master" } else { "connecting_rod(rod_params)" }, if radial { if i == master { "pin0".into() } else { format!("slave{i}") } } else { format!("pin{i}") });
                p!("    bank{b}.add_cylinder(\n        piston: piston(piston_params, blowby: k_28inH2O({})),\n        connecting_rod: {rod},\n        rod_journal: {pin},\n        intake: intake,\n        exhaust_system: pipe{},\n        ignition_wire: wire{i},\n        primary_length: {} * units.m,\n        sound_attenuation: {}\n    )", f(0.02 + 0.03 * ((i * 7) % 3) as f64), pipe_of(k.0), f(header * (0.05 + 0.04 * ((k.0 * 3) % 4) as f64)), f(0.92 + 0.03 * ((k.0 * 5) % 4) as f64));
            }
            p!("    bank{b}.set_cylinder_head(valves(parameters: head_params, intake_camshaft: in{b}, exhaust_camshaft: ex{b}))\n    engine.add_cylinder_bank(bank{b})");
        }
        let at = if diesel { [8, 12, 16, 18] } else { [12, 24, 32, 34] };
        p!("    engine.add_crankshaft(c0)\n\n    function timing_curve({} * units.rpm)\n    timing_curve\n        .add_sample(0, {} * units.deg)\n        .add_sample({} * units.rpm, {} * units.deg)\n        .add_sample({} * units.rpm, {} * units.deg)\n        .add_sample({} * units.rpm, {} * units.deg)\n\n    ignition_module ignition(timing_curve: timing_curve, rev_limit: {} * units.rpm, limiter_duration: 0.1)", f(revs / 5.0), at[0], f(revs * 0.33), at[1], f(revs * 0.66), at[2], f(revs * 1.2), at[3], f(revs * 1.03));
        for (i, k) in cyl.iter().enumerate() { p!("    ignition.connect_wire(wire{i}, {} * units.deg)", f(k.1)) }
        o.push_str("    engine.add_ignition_module(ignition)\n}\n\npublic node main {\n    set_engine(made())\n    set_vehicle(vehicle())\n    set_transmission(transmission().add_gear(3.0))\n}\n");
        Ok(o)
    }
}
fn js_round(v: f64) -> f64 { (v + 0.5).floor() }
/// a number to five places, as the TypeScript writes it
fn f(v: f64) -> String { let v = js_round(v * 1e5) / 1e5; if v == 0.0 { "0".into() } else { format!("{v}") } }
