// The headlight switch (L, or X on a pad): what the player said about the lamps of the vehicle they are in.
//
// It goes with that vehicle. It used to be one switch for all of them, so lamps put out in an aircraft left
// the car taken after it dark at night, a new one too. Any other vehicle follows the night.

export class LightSwitch {
  private said: { of: object | null; on: 0 | 1; night: boolean } | null = null

  /** the switch in `of` is worked: it holds until the night changes, or the player is in something else */
  say(of: object | null, night: boolean, on: 0 | 1): void {
    this.said = { of, on, night }
  }

  /** the player is in a new one */
  forget(): void {
    this.said = null
  }

  /** how lit the lamps of `of` are, 0…1; `auto` is what the night asks for */
  level(of: object | null, night: boolean, auto: number): number {
    if (this.said && (this.said.of !== of || this.said.night !== night)) this.said = null
    return this.said?.on ?? auto
  }
}
