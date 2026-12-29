# Doors and the rooms behind them

Any building with a usable door can be gone into, and up its stairs where it has floors over the ground
floor. This page says how the rooms are made and furnished. The code is in `apps/game/src/world/interiors/`.

| File | What it holds |
|---|---|
| `doorplan.ts` | which doors a building has. Pure |
| `rooms.ts` | its rooms as data (`Interior`), then as faces (`shellOf`) and as solid boxes (`solidsOf`). Pure |
| `stairs.ts` | where the staircase stands, its steps and rails, and the slope that carries feet. Pure |
| `cut.ts` | cutting a box out of triangles. Pure |
| `furnish.ts` | what a room gets and where it stands: rules by use and trade. Pure |
| `things.ts` | each piece of furniture as a few boxes (`MAKE`). Pure |
| `interiors.ts` | `Interiors`: opening buildings up near the player, the moving leaves, the physics |

## Near the player only

A cell of buildings stays one merged mesh, with solid boxes for the physics. When a building comes within
34 m, `Interiors.update` opens that one up:

1. The triangles its doorways go through are taken out of the cell's index and drawn again in pieces,
   without the doorway. The vertices are not touched.
2. The piece that was in the doorway becomes the door's leaf. It keeps every attribute, so a shut door
   looks as it did before.
3. The shell is added behind it, and is drawn only while a door is open or somebody is inside.
4. `WorldPhysics.hollow` takes the building's solid boxes away. Its walls, partitions, floor and porch
   steps take their place; everything above the ground floor stays solid.

Past 55 m it is all put back. At most eight buildings are open at once, and at most one is planned or
opened in a frame. A building with a car left in it stays open.

## Which doors

- A house has the front door and the garage door the generators hung (`dressing.ts`, `drives.ts`).
- Any other building gets doors by rule (`planDoors`): on the wall facing the street, in the middle of a
  bay, where the ground is within a step of the floor, with nothing standing in front.
- A shed big enough for a car gets a garage door. A shingled row of shops gets one door a shop, six at most.

Three kinds: `hinge` swings in, `slide` parts in the middle, `lift` runs up and back under the ceiling.

`wants` decides who a door opens for. They must fit: a horse is too tall for a front door. A `lift`
door opens for a vehicle coming at it and not for one driving past, and for anybody who is inside.

## The description of a building's rooms

`site.interiors.at(x, y)` gives the `Interior` at a point (site metres), and `doorsNear(x, y, reach)` the
doors around one. It is plain data, the same on every load:

| Field | Meaning |
|---|---|
| `id` | from where the building stands |
| `rooms[]` | `use` (`home`, `garage`, `shop`, `lobby`, `hall`, and over them `upstairs`, `office`), `level` (0 has the doors), `ring` (inside faces of the walls, counter-clockwise), `holes`, `floor` (at the door), `ceiling`; a garage has `rise`, so ask `floorAt(room, x, y)`; `split`, an upstairs of a house divided up: thin `walls` with their doorways, and `parts` (`landing`, `passage`, `bedroom`, `bath`); `finish`, what the floor is laid with and the colours |
| `doors[]` | `kind`, `at`, `z` (threshold), `yaw` (out of the building, 0 is north), `w`, `h`, and `room`, the index of the room it opens on |
| `windows[]` | `room`, `at`, `z`, `yaw`, `w`, `h` |
| `stairs[]` | a flight from room `from` to room `to`: its foot `at`, `yaw` up it, `w`, `run`, `z0`, `z1`, `open` (the side with the rail) |
| `steps[]` | solid boxes outside a door made by rule: `x`, `y`, half sizes `hx`, `hy`, `z0`, `z1`, `yaw` |

**To furnish a room**, read its `Interior` when the building is opened up (`Interiors.open`), add meshes to
that building's group and boxes to its `bodies`; both are taken away with it. Keep a clear way in from
each door.

## From the garage into the house

`intoHouse` (`rooms.ts`) puts a doorway in a wall between the garage and the house, as far from the garage door as it
can be, clear of the stairs and the front door, with steps up to it in the garage where the house's floor is higher.
It is in `Interior.ways`: `from`, `to`, `at`, `yaw`, `z`, `w`, `h`, `steps`. There is none where the floors are more
than a metre apart.

## Upstairs

A house has the floors its windows show; any other building has the storeys of its facade, four at most
with the ground floor. A house's are divided into rooms (below); any other building's are one room each. One flight a storey stands against a
wall, the same place on every floor, so each floor has one well. `placeStair` picks the wall: clear of the
doors, off the windows, with a way round.

There are no floors above when no flight fits, when the ground floor is a room squared off in a hillside,
or in sheds, parking decks and shopping villages. Only the lamps of the storey the player is on are lit,
because light goes through floors here.

### The lift

A tall building has a lift house on its roof (`roofPlant` in `massing.ts`, over 12 m). `liftIn` stands a shaft in the
lobby with its doors to whoever comes in, where there is a metre to walk all round it. The shaft is a hole in every
storey it goes through, so nothing else needs to know of it. G at its doors (`liftSource` in `main.ts`) goes to the
roof from any storey, and from the roof down to the lobby; there is a moment of black and no ride. `Interior.lift` has
its places. While a building is open its roof is solid where it is drawn, with the parapet and the plant on it.

### Bedrooms and baths

`partition` (`partitions.ts`) divides a storey of a house. The strip along the stairs' wall is the landing. Bedrooms
lie side by side across it, each with a doorway; a deep house has a passage between two rows of them. One end of the
strip is the bathroom. Walls are 0.1 m thick and never end in a window: a wall with no clear place is left out.

A wing behind the stairs' wall is bedrooms of its own. Where no end of the landing is spare, the smallest bedroom is
the bathroom.

A house can have any outline, so the plan is walked before it is used (`reached`). A part nobody can get to is given a
doorway where there is floor on both sides of its wall, from the landing or a passage if it can be; a nook is closed
up. If some part is still out of reach, the storey stays one open room. Furniture is walked too (`Floor.roomy`): a
room somebody could not get about in is furnished again with less.

`test/partitions.test.ts` does both walks over tidy houses and fifteen real outlines, wings and notches and all.

## Hills

The ground is taken as the higher of what the game stands on and what is drawn, and asked again when the
building is opened up, because its finest tile can arrive late. A house on a slope can have ground above its ground floor inside its own outline. Its room is then squared
off behind the front door as far as the ground allows (`squareRoom`). When there is not 1.5 m of room, the door
stays a picture on the wall.

A door made by rule has a frame, and where the ground is more than a stride below it a landing and a flight
of steps (`Interior.steps`). They show once the building is opened up, about 34 m away, door shut or not.

## Furniture

`furnish(interior, seed, { kinds, storeys })` answers a list of things: what, where, how big, which way it
faces. The seed comes from where the building stands, so it is the same on every load.

- What a room gets follows its `use`. A shop goes by its trade (`tradeOf`), read from the map's own places
  inside the outline (`shop=bakery`, `amenity=pub`). Where the map names nobody, it gets a counter and plain
  shelves: a trade is never made up.
- `Floor` finds the places: against a wall (`wall`), out in the room (`open`), or in rows (`rows`). Nothing
  stands in a doorway, in front of a window it is taller than, on something else, or in a garage's middle.
- A building's furniture is one mesh in the shell's own material, so one draw call, and only while a door is
  open or somebody is inside. It is built the frame after the building is opened up, 150 things at most.
- To walk into, each solid thing is one box.

To add a piece, add a row to `MAKE` in `things.ts` and ask for it in a rule in `furnish.ts`.
`test/furnish.test.ts` checks every kind of room, and that most of the floor can still be walked to.

## Limits

- The ground floor of a house is one room beside its garage.
- Doorways inside a house have no doors.
- From inside, windows are lit panels. You cannot see out through them.
- Buildings open up near the player only. There, people on foot (`docs/dev/people.md`) have doors opened for
  them too and can follow you in; traffic does not, and nobody sets out for a door on purpose.

`DOORS` in the tuning panel turns it all off.

## A garage's floor and the way up to it

`garageFloor` (`world/dressing.ts`) looks at the ground under the whole garage, not only at its door, and puts the floor just
over the highest of it, never over the house's own floor. The drawn door, the room and the physics all take their height from
that one number. Where the floor then stands over the drive, `apronTo` (`interiors/rooms.ts`) lays a concrete ramp, 14% at most
unless the drive itself falls away.

Before this the door stood 3 cm over the ground at its foot, and any rise behind it was a hill in the way. In Crofton 303 of
1,096 garages opened. With it 638 of 664 do in the area measured; the rest stand in a real slope.
