; Startup, NMI and the few routines C cannot do well (cc65 / ca65, NROM, no IRQs).
;
; Frame protocol (src/nes.h): the C main loop prepares shadow OAM ($0200), pal_buf and the
; VRAM update list vbuf, then calls ppu_wait_nmi(). That sets nmi_ready, so the next NMI uploads
; OAM (DMA), the palette and vbuf during vblank, clears nmi_ready and bumps nmi_frame. If the
; game ever overruns a frame, NMI only re-applies scroll/mask: no half-built frame is shown.
; While rendering is off (ppu_off), NMI generation is off too, so C may write VRAM directly.

        .export         __STARTUP__ : absolute = 1
        .export         _pal_buf, _vbuf, _ppu_wait_nmi, _pad_read
        .exportzp       _nmi_frame, _nmi_ready, _ppu_mask, _ppu_ctrl
        .import         _main, copydata
        .import         __STACK_START__, __STACKSIZE__
        .importzp       sp

PPUCTRL   = $2000
PPUMASK   = $2001
PPUSTATUS = $2002
OAMADDR   = $2003
PPUSCROLL = $2005
PPUADDR   = $2006
PPUDATA   = $2007
OAMDMA    = $4014
JOY1      = $4016

.segment "ZEROPAGE"
_nmi_frame:  .res 1         ; +1 every NMI (wall frames)
_nmi_ready:  .res 1         ; 1 = upload OAM/palette/vbuf at the next NMI
_ppu_mask:   .res 1         ; PPUMASK value NMI writes every frame
_ppu_ctrl:   .res 1         ; PPUCTRL value NMI writes every frame (keep bit 7 set)
pad_tmp:     .res 1

.segment "BSS"
_pal_buf:    .res 32        ; 4 BG + 4 sprite palettes, uploaded every ready NMI
_vbuf:       .res 80        ; [addr_hi, addr_lo, len, bytes...]... $FF

; ---------------------------------------------------------------- iNES header
.segment "HEADER"
        .byte   "NES", $1A
        .byte   2               ; PRG-ROM: 2 x 16 KiB (NROM-256)
        .byte   1               ; CHR-ROM: 1 x 8 KiB
        .byte   %00000001       ; flags 6: mapper 0 low nibble, no battery/trainer, vertical mirroring
        .byte   %00000000       ; flags 7: mapper 0 high nibble, iNES 1.0
        .byte   0, 0, 0, 0, 0, 0, 0, 0

; ---------------------------------------------------------------- reset
.segment "STARTUP"
reset:
        sei
        cld
        ldx     #$40
        stx     $4017           ; APU frame IRQ off
        ldx     #$FF
        txs
        inx                     ; X = 0
        stx     PPUCTRL         ; NMI off
        stx     PPUMASK         ; rendering off
        stx     $4010           ; DMC IRQ off
        bit     PPUSTATUS
@vb1:   bit     PPUSTATUS       ; PPU warm-up: wait two vblanks
        bpl     @vb1
        txa
@clr:   sta     $0000,x         ; clear all 2 KiB of RAM (games must not depend on power-on RAM)
        sta     $0100,x
        sta     $0300,x
        sta     $0400,x
        sta     $0500,x
        sta     $0600,x
        sta     $0700,x
        inx
        bne     @clr
        lda     #$FF
@oam:   sta     $0200,x         ; all sprites off-screen
        inx
        bne     @oam
@vb2:   bit     PPUSTATUS
        bpl     @vb2
        lda     #<(__STACK_START__ + __STACKSIZE__)
        sta     sp
        lda     #>(__STACK_START__ + __STACKSIZE__)
        sta     sp+1
        jsr     copydata        ; initialised C data from ROM to RAM
        lda     #$FF
        sta     _vbuf
        jmp     _main

; ---------------------------------------------------------------- NMI
nmi:
        pha
        txa
        pha
        tya
        pha
        lda     _nmi_ready
        beq     @late
        lda     #0
        sta     OAMADDR
        lda     #$02
        sta     OAMDMA          ; shadow OAM $0200 -> PPU
        bit     PPUSTATUS
        lda     #$3F
        sta     PPUADDR
        lda     #$00
        sta     PPUADDR
        ldx     #0
@pal:   lda     _pal_buf,x
        sta     PPUDATA
        inx
        cpx     #32
        bne     @pal
        ldx     #0
@vb:    lda     _vbuf,x         ; update list
        cmp     #$FF
        beq     @vdone
        sta     PPUADDR
        inx
        lda     _vbuf,x
        sta     PPUADDR
        inx
        ldy     _vbuf,x
        inx
@vbyte: lda     _vbuf,x
        sta     PPUDATA
        inx
        dey
        bne     @vbyte
        jmp     @vb
@vdone: lda     #$FF
        sta     _vbuf
        lda     #0
        sta     _nmi_ready
@late:  lda     #0
        sta     PPUSCROLL
        sta     PPUSCROLL
        lda     _ppu_ctrl
        sta     PPUCTRL
        lda     _ppu_mask
        sta     PPUMASK
        inc     _nmi_frame
        pla
        tay
        pla
        tax
        pla
irq:    rti

; ---------------------------------------------------------------- C helpers
.segment "CODE"
; void ppu_wait_nmi(void): hand this frame's OAM/palette/vbuf to NMI and wait for it.
_ppu_wait_nmi:
        lda     #1
        sta     _nmi_ready
        lda     _nmi_frame
@w:     cmp     _nmi_frame
        beq     @w
        rts

; unsigned char pad_read(void): controller 1, bit 7 A .. bit 0 Right.
_pad_read:
        lda     #1
        sta     JOY1
        lsr     a
        sta     JOY1
        ldx     #8
@l:     lda     JOY1
        and     #%00000011
        cmp     #1
        rol     pad_tmp
        dex
        bne     @l
        lda     pad_tmp
        ldx     #0
        rts

; ---------------------------------------------------------------- vectors and CHR
.segment "VECTORS"
        .word   nmi, reset, irq

.segment "CHARS"
        .incbin "chr.bin"       ; build/gen/chr.bin from art/gen_art.py + tools/png2chr.py
