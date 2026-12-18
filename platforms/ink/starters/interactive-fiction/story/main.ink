# title: The Tide That Stayed Out
# byline: A short story in ink
# stat: hours / Hours to moonrise
# stat: satchel / Satchel

// The Tide That Stayed Out: the kit's starter story. Replace it with your own.
// Layout: main.ink (state, opening, the boardwalk hub), places.ink (one knot per place),
// endings.ink (moonrise and the endings). Tags the player understands are listed in README.md.

INCLUDE places.ink
INCLUDE endings.ink

// ---------------------------------------------------------------- state
CONST START_HOURS = 6
VAR hours = START_HOURS         // hours left until moonrise; every place costs time
VAR pell = 0                    // how far Pell trusts you, 0 to 4
VAR knows_bell = false          // Harrow told you what the Tidebell is for
VAR knows_below = false         // Harrow told you what lies under the bay
VAR sluice_open = false         // the old sea gate stands open
VAR clapper_hung = false        // the Tidebell can ring again
VAR pell_with_you = false       // Pell walks the seabed with you
LIST satchel = (almanac), lamp, rope, honeycake, clapper, whistle

-> wake

// ---------------------------------------------------------------- helpers

=== function pass(n) ===
{ hours > n:
    ~ hours = hours - n
- else:
    ~ hours = 0
}

=== function trust(n) ===
~ pell = pell + n
{ pell > 4:
    ~ pell = 4
}
{ pell < 0:
    ~ pell = 0
}

// ---------------------------------------------------------------- opening
=== wake ===
# scene: Before dawn
You wake to silence, and that is how you know something is wrong.

Skerrow has never been silent. The village stands on stilts over the bay, and all your life the sea has talked underneath it: slapping the posts, sucking at the ladders, muttering in the dark like an old dog dreaming.

Tonight there is nothing. You lie still in Corra's bed, which is your bed now, and listen to the nothing until it frightens you.
* [Get up and look]
    You pull on your boots and push open the shutter.
* [Pull the blanket over your head]
    You give the nothing a count of twenty. It does not go away. You get up.
- The moon has set and the sky is the colour of a mussel shell. Below the boardwalks, where the water should be, there is only mud: a grey plain running out to the edge of the world, shining wet, crossed by the long blue shadows of the stilts.

The tide has gone out. All of it. And it has not come back.

Along the boardwalk, shutters are banging open. Someone laughs, high and frightened, and stops. A dog barks down at the mud as if the mud has insulted it. Out at the end of the long pier the fishing boats lie tilted on their keels like dropped toys.

You have read the tide every morning and every evening for three years, first at Corra's elbow and then alone. You know the springs and the neaps, the long ebbs of autumn and the sulky slack water of midsummer. None of them looked like this.

-> margin

= margin
Corra kept the tides for Skerrow for forty years. When she died last winter, she left you her hut, her chair, and her almanac: a fat book of tide tables in her small sloped hand, every high and low water for a hundred years ahead.

You open it to today. The ink says high water was due an hour ago. Corra's tables have never been wrong, not by a minute, not in forty years. You run your finger down the column twice to be sure, the way she taught you.

Under the table, in the margin, in a newer and shakier hand, Corra has written one line.
When the sea forgets the way home, the bell must remind it. Before moonrise, Ness. Not after. # class: letter
* [Read it again]
    You read it three times. It does not get any clearer, but the word _moonrise_ sits in your stomach like a stone. The moon rises a little after dusk tonight.
* [Close the book]
    You close the book on the line as if that will keep it quiet. It does not.
- Six hours, then, give or take, before the moon comes up. # class: aside

-> pack

= pack
You cannot carry the whole hut. Corra's satchel holds the almanac and room for two more things.
~ temp picked = 0
- (choose)
* [The storm lamp]
    ~ satchel += lamp
    The storm lamp, its glass sooted, its oil half full. Night comes early on the mud.
* [The coil of rope]
    ~ satchel += rope
    The coil of tarred rope from the hook by the door, heavy as a sleeping cat.
* [The honeycake]
    ~ satchel += honeycake
    The honeycake wrapped in waxed cloth. You were saving it, though you could not say for what.
- ~ picked = picked + 1
{ picked < 2:
    One more.
    -> choose
}
The satchel strap settles on your shoulder, and the almanac knocks against your hip like a hand on a door. You pause on the threshold. Corra's chair. Corra's cup on its hook. Corra's oilskin, still smelling of her pipe.

"Six hours," you tell the empty hut, and step out onto the boardwalk.
-> boardwalk

// ---------------------------------------------------------------- the hub
=== boardwalk ===
# scene: The boardwalk
{ hours:
- 6: The whole village is out on the boardwalks in their nightclothes, staring down. Nobody says much. Somebody's baby is crying, and it is the loudest thing in the world.
- 5: The sun is properly up. People have started lowering ladders to the mud and then not climbing down them.
- 4: Noon. The mud is drying pale at the edges and cracking like old paint. The bay smells of iron and weed.
- 3: The afternoon tilts. Gulls have found the stranded fish and are loud about it.
- 2: The light is going amber. Families are carrying bundles up to the high hut on the headland, just in case, though nobody can say in case of what.
- 1: Dusk. Lanterns are coming on along the boardwalks, one by one, a string of small brave lights over all that dark.
}
{ hours <= 1:
    The east is darkening. The moon will not wait.
}
{ hours >= 2:
    {&Someone has hung a wet shirt on the rail out of habit, and it hangs there with nothing to dry over.|Two boys are dropping pebbles off the boardwalk to hear them land. Thup. Thup. It is the wrong sound.|A woman you don't know by name catches your sleeve. "Tide-reader. Is it coming back?" She lets go before you can answer.|The stilts creak in the dry air, complaining like old knees.}
}
{ satchel ? clapper && not clapper_hung:
    The clapper drags at your satchel strap, cold through the canvas.
}
+ {hours >= 1 && pell_ferry < 3} [Walk to the stranded ferry{pell_ferry: again}]
    -> pell_ferry
+ {hours >= 1 && not harrow_loft} [Climb to Harrow's net-loft]
    -> harrow_loft
+ {hours >= 1 && (not tidebell_tower || (satchel ? clapper && not clapper_hung))} [Go up the Tidebell tower{tidebell_tower: again}]
    -> tidebell_tower
+ {hours >= 1 && not headland} [Go up to the high hut on the headland]
    -> headland
+ {hours >= 2 && not seabed} [Walk out across the seabed]
    -> seabed
+ {hours >= 1 && (not sluice || sluice_open)} [Go down to the sluice gate{sluice: again}]
    -> sluice
+ [{hours > 0: Sit on the boardwalk and wait for moonrise|Moonrise}]
    -> moonrise
