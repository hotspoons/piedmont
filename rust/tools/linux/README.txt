PIEDMONT

It needs Linux of 64 bits, a Vulkan driver, and for a window libxkbcommon
and X11. The map is inside (Crofton, Odenton, Gambrills and Bowie,
Maryland, in one piece); it plays without a network, and asks no service
for anything.

OPENING IT
  Unpack the archive and run ./piedmont from that folder. The maps, the
  sounds and the games' modules are beside the program; it looks for them
  there.

KEYS
  W A S D or arrows  drive, walk        G    get in, get out
  left shift         handbrake, run     Tab  the next vehicle
  space              jump               B    on foot      C  camera
  F                  horn               L    lights       V  fly freely
  Escape             the menu: map, vehicle, weather, time, season, sound,
                     and what every key and button does
  M                  hides the display  `    memory and times
  F11                the whole screen, or a window

A PAD
  A pad that Linux takes for an Xbox pad drives as the keys do. Nobody who
  wrote this has tried one by hand.

IF IT DOES NOT START, or stops
  First bring the graphics driver's Vulkan support up to date. Then run it
  from a terminal in the unpacked folder, so that what went wrong is
  printed:

     ./piedmont

  If it was opened without a terminal, the log is in
  ~/.cache/piedmont/piedmont.log, and piedmont.old.log of the time before.
  It names the processor, the graphics card and the game's folder. It is
  sent nowhere by itself.

OTHER MAPS
  Put them in  ~/.config/piedmont/sites/<name>  and choose one in the menu,
  or say where they are:  ./piedmont --data <folder>

WHO MADE WHAT
  Piedmont is made by Richard Siomporas and patapsco.ai.
  Map data (c) OpenStreetMap contributors, under the Open Database License,
  https://www.openstreetmap.org/copyright. The rest of the maps' sources are
  in sites/CREDITS.txt, the sounds' in sounds/CREDITS.md, and the licences of
  the program and all that is in it in licenses.
