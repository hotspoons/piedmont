// What each number of a handling profile is called on screen, and what turning it up does.
//
// The form is still generated from the engine's own list of numbers: one that is not here shows under its
// own name in "Not named yet", and handlingwords.test.ts fails until somebody names it.
export interface HandlingWord { key: string; label: string; more: string }

export const HANDLING_WORDS: { title: string; words: HandlingWord[] }[] = [
  {
    title: 'Tyres',
    words: [
      { key: 'gripFront', label: 'Front grip', more: 'less than the rear and it runs wide in a bend' },
      { key: 'gripRear', label: 'Rear grip', more: 'less than the front and the tail slides' },
      { key: 'sideStiffness', label: 'Tyre bite', more: 'more: it answers the wheel more sharply' },
      { key: 'offroadGrip', label: 'Grip off the road', more: 'the share of the grip that is left on grass and dirt' },
      { key: 'driveShare', label: 'Pull while cornering', more: 'the share of the grip the engine always keeps in a bend' },
      { key: 'tractionFloor', label: 'Pull over a crest', more: 'how much a wheel that goes light can still push' },
    ],
  },
  {
    title: 'Steering',
    words: [
      { key: 'steerMax', label: 'Most steering (rad)', more: 'how far the front wheels turn when it stands still' },
      { key: 'steerRate', label: 'Steering speed (rad/s)', more: 'more: nimble as a kart. Less: slow as a bus' },
      { key: 'steerAtSpeed', label: 'Steering left at top speed', more: 'the share of the steering that is still there flat out' },
      { key: 'steerFullSpeed', label: 'Full steering from (m/s)', more: 'below this it steers less, so it does not spin on the spot' },
      { key: 'counterSteer', label: 'Help catching a slide', more: '0 is none, 1 steers out of it for you' },
    ],
  },
  {
    title: 'Drifting',
    words: [
      { key: 'yawAssist', label: 'Turns by the wheel, not the tyres', more: '0 is a simulator, 1 is an arcade game' },
      { key: 'yawGripLimited', label: 'Runs wide instead of spinning', more: '1: too fast in a bend turns less and never spins' },
      { key: 'driftHold', label: 'Slide kept on the handbrake', more: 'more: a longer drift' },
      { key: 'driftYaw', label: 'Extra turn on the handbrake (rad/s)', more: 'more: the tail comes round faster' },
      { key: 'slideDecay', label: 'Slide fades (per second)', more: 'more: it straightens up sooner' },
      { key: 'handbrakePerKg', label: 'Handbrake (m/s²)', more: 'how hard the handbrake holds the rear wheels' },
    ],
  },
  {
    title: 'Suspension',
    words: [
      { key: 'suspensionStiffness', label: 'Spring stiffness', more: 'more: firm and flat. Less: soft and rolling' },
      { key: 'suspensionRest', label: 'Spring length (m)', more: 'how far a wheel hangs down' },
      { key: 'suspensionTravel', label: 'Wheel travel (m)', more: 'how far a wheel can move up and down' },
      { key: 'compression', label: 'Damping going down', more: 'more: a bump is taken up more slowly' },
      { key: 'relaxation', label: 'Damping coming up', more: 'too little and it bounces on' },
      { key: 'maxSuspensionForce', label: 'Hardest push of one wheel (N)', more: 'less: a kerb throws it up less' },
      { key: 'antiRollPerKg', label: 'Anti-roll bar', more: 'more: it leans less in a bend' },
      { key: 'rollResist', label: 'Stays off its roof', more: '1 cannot be rolled over' },
    ],
  },
  {
    title: 'Speed and air',
    words: [
      { key: 'powerPerKg', label: 'Pull from a standstill (m/s²)', more: 'comes from the engine until you set it here' },
      { key: 'topSpeed', label: 'Engine runs out at (m/s)', more: 'comes from the gearing until you set it here' },
      { key: 'brakePerKg', label: 'Braking (m/s²)', more: 'comes from the brakes until you set it here' },
      { key: 'reverse', label: 'Power in reverse', more: 'the share of the forward power' },
      { key: 'rollingPerKg', label: 'Rolling drag (m/s²)', more: 'more: it slows sooner off the throttle' },
      { key: 'dragPerKg', label: 'Air drag', more: 'more: a lower top speed' },
      { key: 'downforcePerKg', label: 'Downforce', more: 'more: grips harder the faster it goes' },
      { key: 'fanPerKg', label: 'Fan suction (m/s²)', more: 'pulls it onto the road at any speed. 0 is no fan' },
      { key: 'fanRearBias', label: 'Fan toward the rear', more: '0 is the middle, 1 is all at the rear wheels' },
    ],
  },
  {
    title: 'Jumps and scrapes',
    words: [
      { key: 'airPitch', label: 'Nose up and down in the air (rad/s²)', more: 'how much the driver can tip it. 0 is not at all' },
      { key: 'airRoll', label: 'Roll in the air (rad/s²)', more: 'how much the driver can roll it' },
      { key: 'airYaw', label: 'Turn in the air (rad/s²)', more: 'how much the driver can turn it' },
      { key: 'airDamping', label: 'Settles in the air (per second)', more: 'more: a tumble stops sooner' },
      { key: 'landingTolerance', label: 'Landing without damage (m/s)', more: 'how fast it may come down unhurt' },
      { key: 'chassisFriction', label: 'Body scrapes', more: 'less: the nose slides along what it touches' },
    ],
  },
]

/** what the engine uses for the numbers a profile may leave out (vendor .../physics/vehicle.ts) */
export const HANDLING_UNSET: Record<string, number> = { driveShare: 0.33, tractionFloor: 0.25, chassisFriction: 0.4 }
