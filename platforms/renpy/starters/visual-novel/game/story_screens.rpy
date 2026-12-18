## Screens and styles that belong to this story (the template screens live in screens.rpy).

init offset = 1

## Every GUI button clicks (choice buttons, menus, slots).
style button:
    activate_sound "audio/gen/click.wav"

define ENDINGS = {
    "dead_air": (1, _("Dead Air"), _("The quiet way through.")),
    "open_mic": (2, _("Open Mic"), _("A voice in the dark is a kind of lighthouse.")),
    "lighthouse": (3, _("Lighthouse Frequency"), _("The true ending: everyone home by dawn.")),
}

## Shown by `call screen ending_card(ending)` at the end of every route.
screen ending_card(which):
    modal True
    add Solid("#10142ad0")
    $ number, title, line = ENDINGS[which]
    vbox:
        align (0.5, 0.45)
        spacing 18
        text _("Ending [number] of 3") style "ending_kicker"
        text title style "ending_title" id "ending_title"
        text line style "ending_line"
        null height 30
        text _("Endings found: [len(persistent.endings)] of 3") style "ending_line"
        null height 20
        textbutton _("Back to the title screen"):
            id "ending_return"
            style "ending_button"
            action Return()

style ending_kicker is text:
    color gui.accent_color
    size 26
    xalign 0.5
style ending_title is text:
    color "#f3efe6"
    size 64
    bold True
    xalign 0.5
style ending_line is text:
    color "#b9c4dc"
    size 24
    xalign 0.5
style ending_button is button:
    xalign 0.5
    padding (50, 12)
    background Frame("gui/button/choice_idle_background.png", 44, 9, 44, 9)
    hover_background Frame("gui/button/choice_hover_background.png", 44, 9, 44, 9)
style ending_button_text is button_text:
    idle_color "#f3efe6"
    hover_color "#1b1626"
    size 24
