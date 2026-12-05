# Request to RW_2: a portrait of every character face, taken by the test runner

From the Recondo Wars Backend Manager (RWBM), December 2026. This is a probe for the test runner only. Nothing in it
changes RW_2's normal play. **The user wants the shots taken during the night's tests, not before.**

## Why

RWBM gives the people of POW, Bright Light and HVT missions RW_2's character faces (`docs/CHARACTERS.md`). Each face
is one man for the whole campaign. The user wants the team's order (and the players' web board) to carry an
intelligence photo of the man they are sent for.

A man may be an advisor taken prisoner in one campaign and a downed pilot in another, and a Vietnamese face may be an
HVT, an ARVN officer or a local source. So the photo is a **file photo**: his ID card or personnel file picture for an
American, a copied ID card or document photo for a Vietnamese man. It is taken before the mission, so his clothes
need not match. One plain portrait per face covers every use. RWBM turns each into a black and white period photo
itself (crop, grain, border), so the shot only needs to be clean and the same for every face.

## What we ask

A probe, `tools/probes/portraits.sqf`, run like the faces probe (`tools/test-run.ps1 -Mode probe`, hosted or
dedicated with the test client). It needs a client, as the shots are taken by the client.

### The faces

Every **plain** face in the `rtbf_campaign_*` addons: each `rtbf_cc_*` class in `CfgFaces` that does not end in
`_camo`. That is 65 today: 10 US Advisors, 5 LDNN, 10 PRU, 15 young, 15 middle age and 10 older. The `_camo` faces are
not wanted.

### Each shot the same

- **One man at a time**, standing, facing the camera, eyes level, in a neutral idle pose (no weapon, no gestures,
  AI animation off so he does not turn his head).
- **Period clothes, by set** (the first shots, `probe_portraits_ded1`, put everyone in vanilla Arma's blue polo
  `U_C_Man_casual_1_F`: it reads as a modern civilian and will not do for a 1968 file photo). Dress each man in the
  uniform of a SOG unit class, read from its config, so no uniform classname is guessed:
  `forceAddUniform getText (configFile >> "CfgVehicles" >> <unit class> >> "uniformClass")`.
  - **US Advisors** (`rtbf_cc_us_advisors_*`, `rtbf_cc_us_rafael_ortega`): plain US Army OG-107 jungle fatigues, the
    uniform of a SOG US Army or MACV rifleman class (a `vn_b_men_army_*` or `vn_b_men_sog_*` class whose uniform is
    plain olive drab, no tiger stripe or camouflage). Same class for all of them. This is his personnel file photo.
  - **Vietnamese faces** (LDNN, PRU, young, middle age, older): a plain dark period civilian shirt, the uniform of one
    of SOG's `vn_c_men_*` villager classes (black or dark peasant shirt, no print, no stripes). Same class for all of
    them. This is his identity card photo, and it suits a local source, a party cadre or an officer in civilian
    clothes alike.
  - **A second shot of every Vietnamese face, in uniform** (the user's choice of 3 December 2026: it is the HVT's
    photo, copied from a captured document): the plain khaki or green NVA uniform of a SOG `vn_o_men_nva_*` class,
    no camouflage. Same class for all of them, still bareheaded, same framing and light as the plain shot.
  - Please log the unit class and uniform class used for each set, and look at one shot of each before the rest.
  - **Bareheaded**: no headgear, no facewear, no goggles, no NVGs, no vest, no webbing, no backpack.
- **Framing**: head and shoulders, from a little above the top of the head to the upper chest, the face centred and
  filling roughly the middle third of the frame's width. The same camera distance, height and field of view for every
  face.
- **Light**: midday, clear weather, soft even light on the face, no hard shadows across it. The same for every shot.
- **Background**: plain and light, the same for every shot (a plain wall object behind him works). No terrain,
  trees or sky detail. In the first shots the wall's top edge, palms and sky showed across the top 45 px: raise the
  wall (stack a second one) or lower the camera so the wall fills the whole frame.
- **Headroom**: in the first shots the hair touched the top edge. Leave a little space above the head (FOV about 0.24,
  or the camera about 1.8 m away), the face still centred.
- **Clean image**: HUD and all UI hidden, no depth of field blur, no post-process effects, no film grain (RWBM adds
  its own).
- Give the face a moment to load its texture before the shot (the faces probe already waits).

### Files and log

- One PNG per face, named `rw_portrait_<faceclass>.png`, for example `rw_portrait_rtbf_cc_us_advisors_05.png`, in
  the game's usual screenshot folder; and for each Vietnamese face its uniform shot, `rw_portrait_<faceclass>_uniform.png`
  (120 in all). The `_alt` spares a moment later, in case of a blink, are welcome; RWBM uses one only when the main
  shot is missing.
- A line per face: `RWT PROBE portrait <faceclass> <file name>` (or `... failed <reason>`).
- A last line: `portraits: <n> of <total> taken` (uniform shots counted).
- Please report back the folder the files landed in, the image size, and any face that did not load.

## What RWBM does with them

RWBM takes the 65 PNGs in once. It crops each to a head-and-shoulders portrait, makes it black and white with grain
and a worn print border, and ships them with the app. They are shown in the order on the S-3 Shop and on the
team's encrypted web board beside the task, for the men the team is sent for. Nothing is written back to RW_2.
