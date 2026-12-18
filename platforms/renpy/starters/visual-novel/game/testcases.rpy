## Native Ren'Py testcases (Ren'Py 8.6 test language). `kit test` runs each case below in its own
## process, on the distributed build, with a fresh save directory, a fresh HOME and captured audio.
##
## Rules: drive the real UI (click buttons by their text or id, keysyms, advance); observe with
## `assert eval`, `assert screen`, `assert id`, text selectors (they only see buttons and the
## dialogue box; read other on-screen text with renpy.get_widget(screen, id).text) and labels;
## never set story state ($ trust = ...).
## The only $-lines allowed set test configuration (_test.*). Waits are condition-based
## (`until ...`, `timeout`); `pause N` is wall-clock and used only to let a transition settle before
## a screenshot. Screenshots go to $GT_SHOTS (the kit's run dir) so nothing is compared against
## stored images: GPU/software rendering differences would make pixel goldens brittle.

testsuite story:
    setup:
        $ import os
        $ _test.screenshot_directory = os.environ.get("GT_SHOTS", "tests/screenshots")
        $ _test.timeout = 20.0
        $ _test.transition_timeout = 3.0

    before testcase:
        # One process per case under `kit test`; this also lets `renpy.sh GAME test` run them all.
        if not screen "main_menu":
            run MainMenu(confirm=False)
        assert screen "main_menu" timeout 60

    testcase title:
        description "Title screen, music, preferences open and close"
        assert eval (renpy.music.get_playing("music") == "audio/gen/theme.wav") timeout 5.0
        assert id "endings_found"
        assert eval (len(persistent.endings) == 0)
        pause 1.5
        screenshot "title.png"
        click "Preferences"
        assert screen "preferences" timeout 5.0
        pause 0.8
        screenshot "preferences.png"
        click "Return"
        assert screen "main_menu" timeout 5.0

    testcase ending_dead_air:
        description "Unkind choices: trust 0, true ending locked, Dead Air"
        click "Start"
        advance until screen "choice"
        assert eval (trust == 0 and ending is None)
        pause 0.8
        screenshot "first_choice.png"
        click "Crack a joke about dead air"
        advance until screen "choice"
        click "Tell him the station is closed"
        advance until screen "choice"
        assert eval (trust == 0 and not welcomed)
        assert "Kill the transmitter"
        assert not "Climb the mast"
        pause 0.8
        screenshot "big_choice_locked.png"
        click "Kill the transmitter"
        advance until label ending_dead_air
        advance until screen "ending_card"
        assert eval (ending == "dead_air")
        assert eval ("dead_air" in persistent.endings)
        assert eval ("Dead Air" in renpy.get_widget("ending_card", "ending_title").text[0])
        pause 1.0
        screenshot "ending_dead_air.png"

    testcase ending_open_mic:
        description "One kindness (trust 1): true ending still locked, Open Mic"
        click "Start"
        advance until screen "choice"
        click "Hand her your thermos"
        assert eval (renpy.music.get_playing("sound") == "audio/gen/clink.wav") timeout 2.0
        assert eval (trust == 1)
        advance until screen "choice"
        click "Tell him the station is closed"
        advance until screen "choice"
        assert eval (trust == 1)
        assert not "Climb the mast"
        click "Go live on the backup"
        advance until "Listen for my voice"
        pause 1.0
        screenshot "open_mic_scene.png"
        advance until screen "ending_card"
        assert eval (ending == "open_mic")
        assert eval ("Open Mic" in renpy.get_widget("ending_card", "ending_title").text[0])
        pause 1.0
        screenshot "ending_open_mic.png"

    testcase ending_lighthouse:
        description "Both kindnesses (trust 2) unlock the third option: the true ending"
        click "Start"
        advance until screen "choice"
        click "Hand her your thermos"
        advance until screen "choice"
        assert eval (renpy.music.get_playing("sound") == "audio/gen/knock.wav") timeout 2.0
        click "Offer Bo the guest chair"
        advance until screen "choice"
        assert eval (trust == 2 and welcomed)
        assert "Climb the mast with Mira"
        pause 0.8
        screenshot "big_choice_true.png"
        click "Climb the mast with Mira"
        advance until "Feed line's here"
        pause 1.0
        screenshot "mast_climb.png"
        advance until "At dawn the ferry"
        pause 2.5
        screenshot "dawn.png"
        advance until screen "ending_card"
        assert eval (ending == "lighthouse")
        assert eval ("Lighthouse Frequency" in renpy.get_widget("ending_card", "ending_title").text[0])
        pause 1.0
        screenshot "ending_lighthouse.png"

    testcase save_load:
        description "Save mid-story in slot 1, change state, load it back, finish on the restored route"
        click "Start"
        advance until screen "choice"
        click "Hand her your thermos"
        advance until "Someone knocks on the booth door"
        assert eval (trust == 1)
        click "Save"
        assert screen "save" timeout 5.0
        click id "slot_1"
        assert not "Upload Sync"
        pause 0.8
        screenshot "save_screen.png"
        click "Return"
        assert not screen "save" timeout 5.0
        advance until screen "choice"
        click "Offer Bo the guest chair"
        advance until screen "choice"
        assert eval (trust == 2 and welcomed)
        keysym "game_menu"
        assert screen "save" timeout 5.0
        click "Load"
        assert screen "load" timeout 5.0
        click id "slot_1"
        click "Yes"
        assert "Someone knocks on the booth door" timeout 10.0
        assert eval (trust == 1 and not welcomed)
        pause 1.0
        screenshot "after_load.png"
        advance until screen "choice"
        click "Tell him the station is closed"
        advance until screen "choice"
        assert not "Climb the mast"
        click "Go live on the backup"
        advance until screen "ending_card"
        assert eval (ending == "open_mic")

    testcase restart:
        description "Finish a route, back to the title, start again: a fresh story with the ending remembered"
        click "Start"
        advance until screen "choice"
        click "Crack a joke about dead air"
        advance until screen "choice"
        click "Tell him the station is closed"
        advance until screen "choice"
        click "Kill the transmitter"
        advance until screen "ending_card"
        click id "ending_return"
        assert screen "main_menu" timeout 10.0
        assert eval ("1 of 3" in renpy.get_widget("main_menu", "endings_found").text[0]) timeout 5.0
        pause 1.5
        screenshot "title_after_ending.png"
        click "Start"
        assert "11:52 PM" timeout 10.0
        assert eval (trust == 0 and ending is None and not welcomed)
        assert eval ("dead_air" in persistent.endings)
