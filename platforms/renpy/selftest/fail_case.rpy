## Selftest fixture: copied into a scratch game's game/ dir. This case plays the Dead Air route and
## then expects the true ending, so it MUST fail; `kit test` must report it and exit 1.

testcase zz_selftest_must_fail:
    description "Deliberately wrong expectation (selftest negative)"
    assert screen "main_menu" timeout 60
    click "Start"
    advance until screen "choice"
    click "Crack a joke about dead air"
    advance until screen "choice"
    click "Tell him the station is closed"
    advance until screen "choice"
    click "Kill the transmitter"
    advance until screen "ending_card"
    assert eval (ending == "lighthouse")
