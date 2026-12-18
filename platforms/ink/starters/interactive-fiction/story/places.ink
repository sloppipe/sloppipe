// One knot per place on the boardwalk. Each place costs time with pass(n) and returns to the
// hub with -> boardwalk.

// ---------------------------------------------------------------- Pell and the stranded ferry
VAR pell_offer = false          // Pell asked you to take the inland road with her

=== pell_ferry ===
~ pass(1)
# scene: The stranded ferry
{ pell_ferry > 1: -> again }
The ferry _Gannet_ lies on her side in the mud below the landing, like a horse that has lain down and refused to get up. Pell is sitting on the high rail with her boots dangling, throwing pebbles at nothing.

Her father took the cart inland to the market at Fennow two days ago. That leaves Pell, sixteen and furious, in charge of a ferry with no water to float on.

You and Pell were never quite friends. She was the ferry-keeper's girl, loud and quick and always on the water; you were the tide-reader's girl, always at Corra's elbow with a pencil. But you have known each other all your lives, the way you know a neighbour's door.

"Don't," she says, before you have said anything.
* ["Are you all right?"]
    ~ trust(1)
    She throws another pebble. "No." A long pause. "Thanks for asking, though. Nobody else has. They've all just come to look at the boat."
* ["Did you see it go?"]
    "I was up with the lamp. I saw it."
* ["The _Gannet_ looks ridiculous like that."]
    ~ trust(-1)
    "Oh, does she? I hadn't noticed." Pell looks at you as if you are a gull that has landed on her lunch.
- "It went all at once," she says. "Three in the morning. No ebb, no slack, nothing. The whole bay just breathed in. I heard it go out past the Kelp Crown like a sheet being pulled off a bed."
She hugs her knees. "Where does a sea _go_, Ness?"
* {satchel ? honeycake} [Share the honeycake with her]
    ~ satchel -= honeycake
    ~ trust(1)
    You unwrap the honeycake and break it in two. Pell stares at it, then at you, then takes the bigger half without apology. You sit on the rail together, getting sticky, watching the gulls.
    "Corra's recipe," she says with her mouth full. "You burnt the bottom. Just like she did."
* [Tell her about Corra's note]
    ~ trust(1)
    You show her the margin of the almanac. She reads it twice, lips moving.
    "The bell," she says. "The Tidebell? It hasn't rung in my whole life. It hasn't got a clapper." She hands the book back carefully, the way you would hand back a bird. "But Corra was never wrong about the water. Not once."
* [Keep the note to yourself]
    You say nothing about the almanac. It feels like Corra's secret, and now it is yours, and you are not ready to put it down.
    Pell doesn't notice. She is looking out at the long grey plain where the sea used to be.
- "Go on, then," she says at last. "You're the tide-reader now. Go and read it."
{ pell >= 2:
    As you climb back up the landing ladder she calls after you. "Ness. If you need a hand with anything. I'm not doing much else."
}
-> boardwalk

= again
{ pell < 1:
    Pell sees you coming and turns her back. She is scraping weed off the _Gannet_'s hull with a knife, very hard, as if the weed has done something to her personally. You take the hint.
    -> boardwalk
}
{ pell_offer:
    Pell is packing a bag on the landing: bread, a knife, her father's good coat. She looks up and does not stop packing.
    "The offer stands," she says. "Moonrise. Whatever happens."
    -> boardwalk
}
Pell has climbed down onto the mud. She is walking slow circles around the _Gannet_, as if the boat might explain herself if asked the right way.
Someone has chalked SOLD? on the _Gannet_'s stern, with the question mark very large. Pell has not rubbed it off.

"I've been thinking," she says. "Da always said Skerrow was dying. Fewer fish every year. Fewer boats. He wanted us to sell the _Gannet_ and go inland, take the road through Fennow and keep walking until nobody had ever heard of a tide." She kicks the hull, gently. "Maybe the sea's just saying it first."
* ["Come with me to the bell."]
    { pell >= 2:
        ~ pell_with_you = true
        ~ trust(1)
        She looks at you for a long moment. Then she wipes her knife on her trousers and slides it into her boot.
        "All right. Somebody has to stop you falling off things."
    - else:
        "I don't even know you that well," she says, not unkindly. "Go ring your bell. I'll listen for it."
    }
* ["Maybe your father is right."]
    ~ trust(1)
    Pell blinks. She expected an argument. "Maybe he is," she says slowly. "Maybe there's more out there than mud and gulls and a bell nobody rings."
+ ["Skerrow isn't dying."]
    "Tell that to the bay," says Pell.
- { pell >= 3 && not pell_offer:
    ~ pell_offer = true
    She looks at you sidelong. "If it doesn't come back. The sea. I'm taking the road at moonrise." A breath. "You could come. A tide-reader could learn to read other things. Roads. Weather. People."
}
-> boardwalk

// ---------------------------------------------------------------- Harrow, who remembers
=== harrow_loft ===
~ pass(1)
# scene: The net-loft
Old Harrow lives at the top of the net-loft, among a hundred years of nets that hang from the rafters like grey weather. He is mending one now, the shuttle flicking in his crooked hands, and he does not look up when you come in.

"Corra's girl," he says. "I wondered which of you would come. I hoped it would be you and not the fools with the ladders."

"You know what's happening," you say.

"I've seen it before. Once. I was eight." The shuttle stops. "Sit."
- (questions)
* [Ask about the Tidebell]
    ~ knows_bell = true
    "Sixty years ago the sea went out just like this," Harrow says. "In one breath, in the small hours. The whole village stood on the boardwalks and wept. And at dusk a girl climbed the Tidebell and rang it until her hands bled, and before midnight the sea came home, running, like a dog that has heard its name."
    You think of the bell rope, frayed to a stub, that hangs in the tower. You had always thought the frayed end was age.
    "Corra," you say.
    "Corra." He nods. "Seventeen years old and stubborn as a post. After, the elders were afraid. A bell that can call the sea can call it at the wrong time. So they took the clapper out, and they carried it to the Kelp Crown, and they threw it in the deep pool there." He laughs, a dry sound like a net dragged on stone. "Where nobody could ever reach it. Unless the sea went out."
    -> questions
* [Ask what is out there, under the bay]
    ~ knows_below = true
    ~ satchel += whistle
    Harrow is quiet for so long you think he hasn't heard.
    "There was a Skerrow before this one," he says at last. "Down on the flat, before the bay came in. Stone houses. A church. The sea took it in one night, a long time ago, and the people built again on stilts and never spoke of it." He puts down the shuttle. "My mother used to say the old town is not empty. That on the night of the long low tide, its people walk their streets again, and sweep their steps, and wait for somebody to come and visit."
    He reaches into the nets and brings out a small spiral shell, bored through at the tip and polished by years of pockets.
    "Corra's," he says. "She gave it to me to keep, after. She said if you blow it out on the flat on the night of the long low tide, the old town opens its doors." He presses it into your hand. "I never had the nerve to try."
    -> questions
* (warned) [Ask whether the sea will come back on its own]
    "It might," says Harrow. "It might not. Sixty years ago nobody waited to find out." He picks the shuttle up again. "But I will tell you one thing for nothing. Whatever you do, keep the sluice gate shut. The sea comes home hungry. It goes for any open door."
    { sluice_open:
        You think of the big iron wheel down at the harbour mouth, and the way you left it, and your face goes hot.
    }
    -> questions
* [Thank him and go]
    -> leave
- (leave)
"Go on," Harrow says, already bent back over his net. "Moonrise comes whether you're ready or not. It did for her."
At the door you look back. He has stopped mending. He is looking at the empty chair beside his own, the one with the cushion nobody sits on, and you go down the ladder quietly so as not to make him look up.
-> boardwalk

// ---------------------------------------------------------------- the Tidebell tower
=== tidebell_tower ===
~ pass(1)
# scene: The Tidebell
The Tidebell tower is the tallest thing in Skerrow, four storeys of salt-grey timber on the thickest stilts in the bay. The ladder inside is worn to a dip in every rung. {pell_with_you: Pell climbs behind you, complaining about splinters the whole way.}

At the top, under a pointed roof, the bell hangs: green bronze, as wide as a cartwheel, crusted with the white ghosts of old barnacles. You put your palm on it. It is cold, and it does not make a sound.
{ not clapper_hung:
    You duck underneath and look up into the dark of it. The iron eye where the clapper should hang is empty and rusted.
}
{ tidebell_tower > 1 && clapper_hung:
    The clapper hangs where you left it, a heavy dark tongue, waiting.
}
The wind is stronger up here. It hums in the bell's hollow, a long low note just under hearing, like a word on the tip of a tongue.
From up here you can see the whole bay laid bare: the cracked mud, the stranded boats, the stilts of Skerrow like a forest of thin grey trees{ knows_below or seabed:, and far out on the flat, where the water was deepest, the stumps of old stone chimneys}.
{ satchel ? clapper && not clapper_hung:
    -> hang
}
-> down

= hang
You have the clapper in your satchel, dragging at the strap like a sleeping child.
* { satchel ? rope } [Tie the clapper into the bell with the rope]
    ~ clapper_hung = true
    ~ satchel -= rope
    ~ satchel -= clapper
    It takes the whole coil of rope and most of your skin. You loop it through the iron eye, haul the clapper up hand over hand, and lash it tight. When you let go, it swings, and stops a finger's width from the bronze.
    You do not let it touch. Not yet.
* { pell_with_you && not (satchel ? rope) } [Lift the clapper into the bell with Pell]
    ~ clapper_hung = true
    ~ satchel -= clapper
    ~ trust(1)
    You lift together, Pell braced against a beam, you on the ladder with your arms shaking. The iron hook goes into the iron eye with a clank you feel in your teeth.
    "There," Pell says, sucking a split knuckle. "Now it's a bell."
+ { not pell_with_you && not (satchel ? rope) } [Try to lift the clapper into the bell alone]
    You try. The clapper weighs as much as you do, and the iron eye is above your head. You get it as high as your chest twice before your arms give out.
    You will need rope, or another pair of hands.
- -> down

= down
You climb back down. Your legs remember every rung.
-> boardwalk

// ---------------------------------------------------------------- the high hut on the headland
=== headland ===
~ pass(1)
# scene: The high hut
The high hut stands on the only rock in Skerrow that the sea never covers, at the top of a steep path worn into steps by generations of boots. It was built for storms. Today half the village is crammed inside it with their bundles and their babies and their grandmothers, and the other half is standing outside arguing about whether they should be.
Marrit Fell, who settles fishing quarrels and decides who mends the boardwalk, sees you coming and holds up her hand. The arguing stops. Everyone turns to look at the satchel on your hip.
"Tide-reader," Marrit says. Nobody has ever called you that before. Corra was the tide-reader. "What does the almanac say?"
* ["Wait. It will come back."]
    You say it firmly, the way Corra would have. Shoulders loosen all around the hut. Somebody passes round a flask.
    Marrit looks at you a moment longer than the others do. "I hope you're right," she says quietly. "Corra always sounded like that too. Even when she was guessing."
* { knows_bell } ["The Tidebell has to ring before moonrise."]
    There is a murmur at that. The old ones look at each other. Somebody says _Corra_ under their breath, and somebody else says _the clapper_, and Marrit holds up her hand again.
    "Then you'll need things," she says, and looks round the hut. "Brannoc. Your rope. The good one."
    { not (satchel ? rope):
        ~ satchel += rope
        A big man with a beard like a doormat hands you a coil of new rope, still smelling of the chandler's. "Bring it back," he says. "Or don't. Just ring the thing."
    - else:
        You show her the rope already in your satchel, and for the first time today Marrit Fell smiles.
    }
    { not (satchel ? lamp):
        ~ satchel += lamp
        Marrit takes the lantern off her own hook and gives it to you. "It'll be dark on the mud before you know it."
    }
* ["I don't know."]
    The silence goes on a long time.
    "Well," says Marrit at last. "That's honest. Corra never knew either, half the time. She just looked like she did." She turns back to the hut. "Somebody find the tide-reader a cup of something hot. She's got work to do."
- On your way down the path, you pass Pell's father's empty cart shed, and the gulls, and the long view of the bay with nothing in it. From up here, Skerrow looks very small, and the dry bay looks very large.
-> boardwalk

// ---------------------------------------------------------------- the seabed
=== seabed ===
~ pass(2)
# scene: The seabed
You climb down the ladder off the end of the boardwalk and step onto the bottom of the sea.

The mud takes your boot to the ankle and lets it go with a kiss. Out here everything is the wrong way round: crabs scuttling in the open, weed lying flat and glossy like wet hair, a lost oar standing upright where it was dropped years ago. {pell_with_you: Pell walks beside you, quiet for once, her hand closing now and then on your sleeve.}

You walk for an hour, out past the last stilts, out past where the fishing boats anchor, toward the Kelp Crown: a ring of black rocks that you have only ever seen as a white boil of breakers.

Halfway there you find a seal pup stranded in a hollow of mud, grey and spotted, the size of a sack of flour. It looks up at you with huge wet eyes and makes a sound like a rusty gate.
* [Carry it to the Kelp Crown pool]
    You wrap it in your coat and carry it, staggering, all the rest of the way. It bites your thumb, gently, twice, as if to make a point. {pell_with_you: Pell laughs so hard she has to sit down in the mud.} At the Crown you lower it into the deep pool among the rocks, and it vanishes in a flick, and then comes up, whiskers first, to look at you.
* [Leave it for its mother]
    There is a darker shape further out on the mud, watching. You leave the pup where it is. When you look back, the dark shape is humping its way toward it, slow and careful, and you let out a breath you didn't know you were holding.
- Inside the ring of the Crown the pool is deep and clear, and at the bottom of it something dark and heavy lies on the sand. A great iron teardrop, as long as your arm.
{ knows_bell:
    The clapper. Harrow's elders threw it here so nobody could ever reach it, and here you are.
}
* { satchel ? rope } [Tie the rope to a rock and climb down for it]
    You make the rope fast around the tallest rock and lower yourself hand over hand into the pool. The water is so cold it feels like being hit. You get both arms around the iron and kick, and kick, and come up gasping with it.
    ~ satchel += clapper
* { pell_with_you && not (satchel ? rope) } [Ask Pell to help you reach it]
    ~ trust(1)
    "Hold my ankles," Pell says, and before you can argue she is lying on the rock with her head and shoulders in the pool. You hold on. She comes up blue-lipped and swearing, with the iron hugged to her chest like a baby.
    ~ satchel += clapper
* [Leave it where it lies]
    The pool is too deep, and the water too cold, and you have nothing to climb down with. You leave the iron where it lies.
- { knows_below:
    Further out, where the bay was deepest, you can see them now: the stumps of stone chimneys, a fallen arch, a street of doorways full of sand. The old Skerrow. It looks like it is waiting.
}
{ not (satchel ? lamp) && hours <= 2:
    -> dark
}
You turn back toward the stilts while there is still light to walk by.
-> boardwalk

= dark
By the time you turn back, the light is going. Without a lamp the mud is all one colour, and the stilts of Skerrow are a smudge you can only find by the cries of the gulls. You walk in a circle once, and know it, and have to stop and breathe.
~ pass(1)
At last a lantern comes on along the boardwalk, and you walk toward it with mud to your knees, and lose another hour you did not have.
-> boardwalk

// ---------------------------------------------------------------- the sluice gate
=== sluice ===
~ pass(1)
# scene: The sluice gate
At the harbour mouth the old sea gate stands between two stone piers: a wall of black timber, and above it an iron wheel as tall as a man. Before the boardwalks there was a pond for keeping live fish here, and the gate let the tide in and out of it. Nobody has turned the wheel in years.
{ sluice_open:
    -> is_open
}
{ harrow_loft.warned:
    You remember Harrow's warning. The sea comes home hungry.
}
+ [Wind the gate open, to show the sea the way]
    ~ sluice_open = true
    If the sea has forgotten the way home, perhaps it needs a door. You set your shoulder to the wheel. It shrieks, and gives, and turns, and the gate grinds up out of its slot and stands open on the dry bay.
    Nothing happens. Of course nothing happens. There is no sea to come in.
+ [Leave it shut]
    You leave the wheel alone. Some doors are shut for a reason.
- -> back

= is_open
The gate stands open, as you left it, a dark mouth onto the empty bay.
+ [Wind the gate shut again]
    ~ sluice_open = false
    You throw your weight on the wheel. It goes back easier than it came, and the gate closes with a boom you feel in the stone.{ harrow_loft.warned: Harrow would be glad.}
+ [Leave it open]
    You leave it. An open door is an open door.
- -> back

= back
You climb back up to the boardwalk.
-> boardwalk
