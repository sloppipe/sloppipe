// Moonrise and the five endings. Every ending's last line carries
//   # ending: <id> # ending-title: <Title>
// so the player can show the ending card and the tests can count endings.

=== moonrise ===
~ hours = 0
# scene: Moonrise
The sun goes down behind the headland. For a while the bay is all shadow, and Skerrow is a scatter of lanterns on thin legs above a plain of dark.

Then the moon comes up out of the east, huge and orange and slow, and lays a road of light across the mud, all the way from the horizon to the foot of the stilts.

The whole village goes quiet to watch it. {pell_with_you: Pell stands beside you with her hands jammed in her pockets.}
{ not clapper_hung && not (satchel ? whistle) && not pell_offer:
    You feel the almanac in your satchel, heavy with every tide it promised. _Before moonrise, Ness._ And here is the moon.
}
+ { clapper_hung } [Climb the Tidebell and ring it]
    -> ring
+ { satchel ? whistle && knows_below } [Walk out on the moon road and blow the shell whistle]
    -> below
+ { pell_offer } [Find Pell and take the inland road]
    -> inland
+ [Sit down on the boardwalk and watch the moon]
    -> dry

=== ring ===
You climb the tower in the dark with the moonlight coming in through the slats in stripes, and at the top you take the bell rope in both hands. {pell_with_you: Pell takes it too, her hands next to yours.}
You pull.
The clapper swings, and touches, and the Tidebell speaks.
It is not loud the way you expected. It is deep, so deep you feel it in the boards under your feet and the bones of your face, a sound that goes out across the empty bay and keeps going, past the Kelp Crown, past the edge of the world. You ring it again. And again. {pell_with_you: Pell is laughing, or crying, you can't tell which.}
{ sluice_open: -> flood }
-> bell

=== bell ===
For a long time, nothing.
Then, very far away, a line of white. A whisper that becomes a hush that becomes a roar. The sea comes home across the bay under the moon, running, glittering, a dog that has heard its name. It fills the Kelp Crown. It lifts the stranded boats one by one and sets them right way up. It finds the stilts of Skerrow and wraps around them, slapping, muttering, talking under the boardwalks exactly the way it always has.
{ pell >= 3:
    Down at the landing the _Gannet_ floats free and knocks against her post, and Pell runs all the way down the boardwalk to catch her rope. She looks back up at the tower and lifts her hand, and you lift yours.
- else:
    Down at the landing the _Gannet_ floats free and knocks against her post. Someone runs to catch her rope.
}
In the morning you open Corra's almanac and, under her line in the margin, in your own careful hand, you write the date, and: _Rang it. It came._ # ending: bell # ending-title: The Sea Comes Home
-> END

=== flood ===
And far out across the bay, the sea answers.
It comes fast. Too fast. A wall of black water with a white crest, roaring under the moon, and it does not slow at the Kelp Crown, and it does not slow at the stilts. It finds the open sluice gate at the harbour mouth and goes through it like a fist through a door.
The old fish pond fills in a heartbeat and bursts its banks, and the wave comes up under the boardwalks from below, lifting planks, snapping ladders, tearing the lower huts off their legs. You cling to the bell rope while the tower shudders and the Tidebell groans and swings on its own.
By dawn the sea has settled back to its old voice, as if nothing happened. But a third of Skerrow is gone, Corra's hut with it, and the almanac is a sodden block you dry page by page on the roof of the net-loft. { harrow_loft.warned: Harrow does not say _I told you so_. He does not need to.}
You leave the sluice wheel alone forever after. It goes for any open door. # ending: flood # ending-title: The Hungry Sea
-> END

=== below ===
You climb down the ladder and walk out on the road of moonlight across the mud. Behind you somebody calls your name. You do not turn around.
{ pell_with_you:
    Pell's hand finds yours. "You're not going alone," she says. "Don't be stupid."
}
Out past the Kelp Crown, where the old chimneys stand, you lift Corra's shell to your lips and blow.
It makes a thin high note like wind in a keyhole. And all around you, one by one, the doors of the drowned town open.
There are lights inside. There are people on the steps, pale and patient, sweeping sand from their thresholds with brooms of weed. An old woman in a doorway smiles at you as if she has been expecting you a long time, and she has Corra's sloped way of standing, and Corra's eyes.
"Ness," she says. "Come in. The tide will be back soon, and we have so much to tell you."
In Skerrow on its stilts, they say the sea came back before midnight, gently, the way it always had. They say the tide-reader's apprentice went out on the moon road and never came back. And they say that on the night of every long low tide, if you stand at the end of the boardwalk, you can hear a shell whistle far out on the flat, and a bell under the water, ringing. # ending: below # ending-title: The Town Below
-> END

=== inland ===
Pell is waiting at the landward end of the boardwalk with two bags, and she hands you one without a word.
You look back once. The village on its stilts, the lanterns, the mud shining under the moon. The Tidebell standing over it all, silent.
"It might come back on its own," Pell says.
"It might," you say.
You take the road through Fennow in the moonlight, and by dawn you can't smell the sea at all. You learn other things. How rain smells two days before it comes. How rivers rise. How to read a face across a market and know who is lying. You are good at it. Corra would have said it is all just tides.
Years later, in a town where nobody has ever heard of Skerrow, you hear a traveller say the sea came back to a stilt village on the coast after three days away, all at once, in the night. You keep the almanac on your shelf. You never open it again, but you never give it away. # ending: inland # ending-title: The Long Road
-> END

=== dry ===
You sit down on the edge of the boardwalk with your boots hanging over the mud, and you watch the moon climb until it is small and white and ordinary.
The sea does not come back that night. Or the next. Or ever.
Skerrow changes. The ladders become stairs. The mud dries, and salt grass comes, and then sheep, and children who have never heard the water talk under their beds. The stilts stand on in the meadow like a forest of grey trees, and people come from inland to marvel at a village built for a sea that left.
You become the tide-reader for a bay with no tide. You keep Corra's tables anyway, every day, high water and low water, written in the almanac in your careful hand. Somebody should remember where it went. # ending: dry # ending-title: A Field of Salt
-> END
