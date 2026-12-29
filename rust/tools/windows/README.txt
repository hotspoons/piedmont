PIEDMONT

It needs Windows 10 or 11 of 64 bits and a graphics card with a driver of
the last few years. It is in the Start menu. The map is inside
(Crofton, Odenton, Gambrills and Bowie, Maryland, in one piece); it plays
without a network, and asks no service for anything.

INSTALLING
  The installer is not signed by a publisher Windows knows, so Windows may
  say "Windows protected your PC". If you have it from somebody you trust:
  "More info", and then "Run anyway". Otherwise do not run it.

KEYS
  W A S D or arrows  drive, walk        G    get in, get out
  left shift         handbrake, run     Tab  the next vehicle
  space              jump               B    on foot      C  camera
  F                  horn               L    lights       V  fly freely
  Escape             the menu: map, vehicle, weather, time, season, sound,
                     and what every key and button does
  M                  hides the display  `    memory and times
  F11, Alt+Enter     the whole screen, or a window

A PAD (Xbox, or another that Windows takes for one)
  RT, LT             drive, brake       left stick     steer, walk
  A                  handbrake, jump    Y              get in, get out
  View               camera             Y, held        back on the road
  cross left, right  the vehicle before, the next one
  X                  lights             left stick in  run
  right stick        look about
  Start              the menu

IF IT DOES NOT START, or stops
  First bring the graphics card's driver up to date. Then try the other
  way to the card: press Windows+R, paste this line, and press Enter:

     "%LOCALAPPDATA%\Programs\Piedmont\Piedmont.exe" --backend dx12

  If that does not help, please send back its log. Windows+R and

     %LOCALAPPDATA%\Piedmont

  opens the folder: piedmont.log, and piedmont.old.log of the time before.
  It names the version of Windows, the processor, the graphics card and the
  game's folder, which has your Windows user name in it. It is sent nowhere
  by itself.

OTHER MAPS
  Put them in  %APPDATA%\Piedmont\sites\<name>  and choose one in the menu.

TAKING IT AWAY
  Settings > Apps > Installed apps > Piedmont > Uninstall. Your settings and
  your own maps stay in %APPDATA%\Piedmont; delete that folder too if you
  want nothing left.

WHO MADE WHAT
  Piedmont is made by Richard Siomporas and patapsco.ai.
  Map data (c) OpenStreetMap contributors, under the Open Database License,
  https://www.openstreetmap.org/copyright. The rest of the maps' sources are
  in sites\CREDITS.txt, the sounds' in sounds\CREDITS.md, and the licences of
  the program and all that is in it in licenses.
