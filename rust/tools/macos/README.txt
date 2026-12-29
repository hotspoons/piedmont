PIEDMONT

1. Drag Piedmont.app into Applications and open it there.

2. macOS will say that it could not check the app, because it is not signed
   by a developer Apple knows. Press Done (not "Move to Trash"). Then:

     System Settings > Privacy & Security, scroll down to Security,
     "Piedmont was blocked ...": press Open Anyway, and confirm it.

   This is needed once. The same from Terminal:

     xattr -dr com.apple.quarantine /Applications/Piedmont.app

It needs a Mac with Apple silicon and macOS 11 or later. The map is
inside (Crofton, Odenton, Gambrills and Bowie, Maryland, in one piece); it
plays without a network.

KEYS
  W A S D or arrows  drive, walk        G    get in, get out
  left shift         handbrake, run     Tab  the next vehicle
  space              jump               B    on foot      C  camera
  F                  horn               L    lights       V  fly freely
  Escape             the menu: map, vehicle, weather, time, season, sound,
                     and what every key and button does
  M                  hides the display  `    memory and times

A PAD (the names are those of an Xbox pad)
  RT, LT             drive, brake       left stick     steer, walk
  A                  handbrake, jump    Y              get in, get out
  View               camera             Y, held        back on the road
  cross left, right  the vehicle before, the next one; the last press
                     kept down (Tab too) brings a new one
  X                  lights             left stick in  run
  right stick        look about
  Start              the menu

IF IT DOES NOT START, or stops, please send back:

  - its log:    ~/Library/Logs/Piedmont/piedmont.log
    (in Finder: Go > Go to Folder, and paste that line. The one of the
    time before is piedmont.old.log beside it.)
  - what Terminal says after this line:

     /Applications/Piedmont.app/Contents/MacOS/piedmont

  - if there is one, the newest file whose name begins with "piedmont" in
     ~/Library/Logs/DiagnosticReports

  The log has the kind of Mac, the version of macOS and the graphics card
  in it, and the folder of the map. It is sent nowhere by itself.

OTHER MAPS
  Put them in  ~/Library/Application Support/Piedmont/sites/<name>
  and choose one in the menu. Or say where they are:

     open /Applications/Piedmont.app --args --data <folder or address>

WHO MADE IT
  Richard Siomporas and patapsco.ai. The program is under the Apache License
  2.0. Map data (c) OpenStreetMap contributors; the maps' other sources and
  the sounds' are named in the app (Show Package Contents > Contents >
  Resources: sites/CREDITS.txt, sounds/CREDITS.md, NOTICE).
