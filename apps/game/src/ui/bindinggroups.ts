// The controls page, by what you are in: which actions are shown together, for the Escape menu and the
// developer's settings. The bindings themselves are session/gamesettings.ts; a new scheme is a row here.
import type { Action } from '../game/session/gamesettings'

export interface BindingGroup { title: string; /** one line on what the buttons do together, where the list alone does not say */ note?: string; actions: readonly Action[] }

export const BINDING_GROUPS: readonly BindingGroup[] = [
  { title: 'In anything', note: 'One pad button gets you in and out when it is pressed and resets the vehicle when it is held', actions: ['enter', 'gear', 'recover', 'camera', 'pause', 'map', 'mapIn', 'mapOut', 'mapReset', 'drive', 'freefly', 'walk', 'interface'] },
  { title: 'Driving', actions: ['throttle', 'brake', 'steerLeft', 'steerRight', 'handbrake', 'lights', 'horn'] },
  { title: 'Weapons in a vehicle', note: 'With weapons aboard: the missile and the machine gun. Without: hold the first to put your own gun out of the window, aim with the right stick or the mouse, and fire with the second', actions: ['fire', 'gun'] },
  { title: 'On foot and as an animal', note: 'On a pad a click of the left stick switches running on and the next one off; it also ends when you let the stick go. On the keyboard running is held', actions: ['run', 'sprint', 'jump', 'turnLeft', 'turnRight'] },
  { title: 'As an animal', note: 'The strike bites whoever or whatever is close in front: a person, a vehicle, another animal. With nothing there the head goes down and it grazes until it moves. It bites and leaves heaps at any time; it dodges only in a fight', actions: ['poop', 'leap'] },
  { title: 'In the air', note: 'Helicopter: the left stick tilts it, the shoulders turn it, the triggers climb and sink. Wings: the triggers are the throttle, the shoulders are only the rudder. Plane and jet: the stick over rolls for as long as you hold it and the bank stays when you let go, back pulls: into a climb, round a turn, over a loop. To turn, roll and then pull. What flaps banks with the stick and levels by itself', actions: ['rise', 'sink', 'noseUp', 'noseDown', 'rollLeft', 'rollRight', 'yawLeft', 'yawRight', 'airFire', 'airRocket', 'airLights'] },
  { title: 'Fighting and magic', note: 'The heavy blow shares its pad button with the door: it is the blow with somebody after you at arm’s length, and the door beside anything you can get into', actions: ['strike', 'heavy', 'guard', 'dodge', 'cast', 'nextSpell', 'nextWeapon'] },
  { title: 'Games', note: 'The D-pad belongs to the game being played: its menus are moved with it, chosen from with A and left with B. While the game has no use for them, left and right change what you get about in, as Tab does, and down opens and shuts the whole map', actions: ['objPrev', 'objNext', 'objList', 'confirm'] },
]
