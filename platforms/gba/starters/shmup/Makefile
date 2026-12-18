#---------------------------------------------------------------------------------------------------
# Butano project Makefile (gametime GBA kit). Build through the kit, not by hand:
#   ./gametime build <game>      (runs `make` in the pinned devkitARM image, see platforms/gba/build.sh)
# The container sees this game at /work/game and Butano read-only at /opt/butano, so paths compiled
# into the ROM are the same on every host. Variables are documented in Butano's template Makefile.
#---------------------------------------------------------------------------------------------------
include $(dir $(abspath $(firstword $(MAKEFILE_LIST))))game.mk

TARGET          :=  rom
BUILD           :=  build
LIBBUTANO       :=  /opt/butano/butano
PYTHON          :=  python3
SOURCES         :=  src
INCLUDES        :=  include
DATA            :=
GRAPHICS        :=  graphics
AUDIO           :=  audio
AUDIOBACKEND    :=  maxmod
AUDIOTOOL       :=
DMGAUDIO        :=
DMGAUDIOBACKEND :=  null
USERFLAGS       :=
USERCXXFLAGS    :=
USERASFLAGS     :=
USERLDFLAGS     :=
USERLIBDIRS     :=
USERLIBS        :=
DEFAULTLIBS     :=
STACKTRACE      :=
USERBUILD       :=  graphics audio
# Regenerates graphics/ and audio/ from assets/ before Butano converts them.
EXTTOOL         :=  @$(PYTHON) -B tools/make_assets.py

ifndef LIBBUTANOABS
	export LIBBUTANOABS	:=	$(realpath $(LIBBUTANO))
endif

include $(LIBBUTANOABS)/butano.mak
