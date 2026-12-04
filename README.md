# Spirekeeper

A TaleSpire Symbiote that imports a D&D Beyond character and lets you play it from
the side panel — attacks, spells, skills, saves, advantage, and results posted to chat.

Feasibility research that led here: [`docs/feasibility.md`](docs/feasibility.md).

```
symbiote/           the Symbiote itself — this folder is what TaleSpire loads
  manifest.json     entry point, API version, interop id, event subscriptions
  sheet.html        one page; TaleSpire re-runs API injection on every navigation
  sheet.css         styled with the CSS vars TaleSpire injects ("colorStyles")
  app.js            UI, TaleSpire glue, and the global subscription handlers
  lib/ddb.js        D&D Beyond JSON -> normalized sheet (the real work)
  lib/store.js      5 MB global + campaign blobs: sheet library and mini bindings
  lib/rolls.js      dice staging, advantage, chat output
  lib/party.js      passing effects between players over TS.sync
prototype/
  normalize-cli.js  run the normalizer from the terminal against a saved payload
  sample-character.json   # a real D&D Beyond export, identities scrubbed
extension/          the browser importer, loaded unpacked into Chrome or Firefox
dev/install.sh      symlink the Symbiote into TaleSpire's folder for hot reload
docs/               feasibility research
```

## Try it without TaleSpire

`app.js` stubs the `TS` API when it isn't there, so the panel runs in a normal browser:

Run it **from the repo root**, not from `symbiote/` — the path is relative:

```bash
cd /path/to/talespire-char-sheet     # the repo root
node dev/serve.mjs                   # http://localhost:8777/sheet.html
node dev/serve.mjs --open            # and launch a browser at it
node dev/serve.mjs --port 9000
```

(`Cannot find module .../symbiote/dev/serve.mjs` means you are still inside
`symbiote/` from an older instruction — `cd ..` and try again.)

Narrow the window to roughly panel width to see the real layout.

It has to be served, not opened as a file: the bestiary fetches
`data/monsters.json`, and a `file://` origin refuses that. The server sends
`no-store` on everything, which matters more than it sounds — a plain
`python3 -m http.server` caches hard enough that editing a script and reloading
can silently run the old one, and the panel then throws somewhere unrelated.

What the stub gives you:

- **Dice** resolve with real random results about 400 ms after staging, so the
  whole attack → hit → damage loop works.
- **You are a GM**, so the Party, Monsters and Fights views are all reachable.
- **Storage persists** in the browser's own localStorage, so imported characters
  and built encounters survive a reload. `localStorage.clear()` resets it.
- **Picking** is simulated: set `window.devPick` to `owned`, `foreign`, `missing`,
  `tile`, `prop` or `cancel` before pressing a pick button to choose the outcome.
- **Chat and clipboard** calls log to the console rather than going anywhere.
- A **fixture party** of five minis backs the Party view, spanning healthy,
  bloodied, critical, down and stats-hidden.

## Install into TaleSpire

```bash
./dev/install.sh          # symlink, so edits hot-reload in game
./dev/install.sh --copy   # if your setup won't follow symlinks
```

The script probes the known Symbiote directories. If it can't find yours, open
TaleSpire → Settings → Modding → **Open Symbiotes Directory** and pass the path:

```bash
./dev/install.sh --path "/that/path"
```

Then enable Symbiotes in TaleSpire's settings and open the Symbiote panel. A warning
marker next to the entry means manifest validation failed — check `.debug/log.txt`
inside the Symbiote folder.

## First run in TaleSpire

Validate before every load — TaleSpire reports a bad manifest as a small warning
marker with the detail buried in a log file:

```bash
node dev/preflight.mjs
```

It checks that the entry point and every referenced script exist, that each
subscription names a real namespace/event source *and* a handler some script
actually defines as a global, and that an interop id is present if sync is used.

Then work through this in order, so a failure tells you which subsystem broke:

| # | Do this | Confirms |
|---|---|---|
| 1 | Open the Symbiote panel — "Spirekeeper" listed with no warning marker | manifest validates |
| 2 | Open it; colours match TaleSpire's UI | API injection, `colorStyles` extra |
| 3 | Paste a character's JSON and import | 5 MB storage write |
| 4 | Close and reopen the panel — the sheet is still there | storage read |
| 5 | Click a skill, throw the dice | `putDiceInTray`, `onRollResults`, chat |
| 6 | Shift-click a skill — two d20s land, one result shown | advantage, quiet override, `sendDiceResult` |
| 7 | Click an attack, then **Damage** on the bar that appears | the split attack/damage flow |
| 8 | Select your mini, **Link selected mini**, roll again | `getSelectedCreatures`, `sendAsCreature` |
| 9 | Click a different linked mini | `onCreatureSelectionChange` |
| 10 | **Pick target**, click a mini | `startPicking`, `onPickingEvent` |
| 10b | Start initiative in TaleSpire — the bar tracks whose turn it is | `getQueue`, `onInitiativeEvent` |
| 11 | Cast a spell, long rest, check slots came back | play state persistence |
| 12 | Add Bless, **Grant…** to another player | `TS.sync` — needs a second client |

Step 12 is the only one you cannot test alone: sync only reaches *other* clients
running the Symbiote, so it needs a second person or a second machine. Everything
else works solo.

If the Symbiote doesn't appear at all, the likely cause is the symlink — TaleSpire
scans for directories containing a `manifest.json`, and whether its scanner follows
symlinks isn't documented. Re-run with `./dev/install.sh --copy` and see if it shows
up. If it appears with a warning marker, read `symbiote/.debug/log.txt`.

## Check the normalizer from the terminal

```bash
node prototype/normalize-cli.js prototype/sample-character.json
node prototype/normalize-cli.js prototype/sample-character.json --json
```

The CLI and the Symbiote share one copy of the logic in `symbiote/lib/ddb.js`.

## How importing works today

D&D Beyond sends no CORS headers, so the panel can't fetch a character itself.
There are three ways in:

- **Fetch**, with the bridge running (bridge 0.7.0 or later): paste the
  character link into *Character link* and press *Fetch*. The plugin isn't a
  web page, so it fetches the character and hands it to the panel. No D&D
  Beyond login is stored or sent.
- **Get JSON link**, with or without the bridge: the same box gives the
  address of the character's data. Open it in your browser, copy what it shows,
  and paste it into *Paste character JSON*.
- **The extension** copies a character with your own signed-in session, so
  private characters work. Paste what it copied into the same box.

Fetch and Get JSON link both need the character set to Public on D&D Beyond.
Enter in the link box fetches when the bridge is running and gives the JSON
link when it isn't.

Importing a character that's already in the library updates it in place and
keeps its table state: current HP, spent slots and resources, conditions,
effects and what's equipped. Only what D&D Beyond owns (level, features, spells,
items) changes. With the bridge running, each D&D Beyond character in the
library has a *Refresh* button, and *Refresh all* updates every one, so a GM can
pick up the party's level-ups in one go. A private character can't be
refreshed this way; *Refresh all* names any it skipped.

Only the machine running the bridge can fetch. Players without it import with
the extension or by hand, as before.

## Layout

A GM gets a row of tabs across the top of every view: their character (or
**Characters** when none is open), **Party**, **Monsters** and **Fights**. A GM
doesn't need a character at all: with none imported the panel opens on Party,
and it reopens on whichever view was last open. A GM who also plays a character
switches between it and the GM views with the same tabs. The Fights tab shows
how many damage rolls are waiting. Players don't see the tabs.

Everything above the sheet's own tabs is one compact header, so the tab you're
on starts near the top of the panel:

- Name, and whether a mini is linked (*link selected mini* / *unlink*).
  **☰** switches characters.
- A vitals card: AC, speed and initiative, and the HP bar
  with temp HP in blue. *more* opens max HP changes, hit dice and rests.
  **INIT** is outlined as a button with *roll* under it: click it to roll
  initiative. When TaleSpire goes into initiative and you haven't rolled this
  fight, the combat card shows a *Roll initiative* button and INIT glows until
  you do.
- A row of pills: concentration (blue, × drops it), running effects (green),
  conditions (red, × removes; *+ Condition* adds), and the roll mode.
- In initiative, or with a target picked, a combat card: the round, whose turn,
  the target, this turn's movement, and Action / Bonus / Reaction.

Inside the tabs: attacks are cards whose *To hit* tile rolls (damage waits for
the hit, as always; the Damage and Crit tiles are for reading). Class features
are rows with pips and *Use*; one with options, like Channel Divinity, opens to
pick which on the first press. Spells are rows with *Cast* (the cheapest way
to pay; open the row to upcast or use a pact slot), and casting opens the row
on its rolls. Checks are tiles; proficient saves are outlined.

Colours follow TaleSpire's theme where it provides them; the gold is its accent.

## Recent events and undo

A **Recent events** card at the bottom of the sheet lists what this panel posted
to chat, with times: rolls and results, casts, conditions, uses, undos. Changes
that post nothing (taking damage) are listed too. It covers this session.

**↶ Undo** reverses the newest change, and again for the one before: a stack,
so an older change is undone by undoing what came after it. Each undoable step
keeps the sheet's state from just before it, and any board writes made along
the way: the bridge reads a mini before writing it, so undo writes the old HP
or temp HP back. One click is one step: a damage roll that cast Divine Smite
gives the slot back too. The turn tracker's bookkeeping is never rewound.

Covered: HP, temp HP, max HP changes, conditions (on the mini too), slots,
casts and concentration, feature uses and pools, effects, rests, hit dice,
damage or temp HP received, and a GM's HP and temp edits to minis (party view,
fights, automated monster hits). Not undone: dice already rolled, and messages
already sent to other panels (a revoked Bless isn't granted back); chat gets an
"undid: ..." line, which says so when that applies.

## Play state

A sheet has two halves. Everything from the import is a frozen snapshot of what
D&D Beyond said; everything under `sheet.play` is what has happened since —
current HP, temp HP, spent slots, used resources, spent hit dice. It persists to
TaleSpire's campaign storage as you play.

- **HP** — one box under the HP bar: `-7` (or a bare `7`) is damage, `+5` is
  healing, `=20` sets it. Damage eats temporary hit points first.
- **Temp HP** — type the amount and press *Temp* to grant a pool. Temporary hit points don't stack, so
  granting less than you already have is refused with a note rather than applied.
- **Max HP changes** — Aid, a wraith's Life Drain and the like change your
  *maximum*, which is not the same as temp HP. Enter the amount (negative to
  lower it) and a name, and press *Max HP*. A raise lifts current HP by the same
  amount; a drop only pulls current HP down if it's now over the new maximum.
  Each change shows as a chip with `×` to end it early, the HP readout gets an
  asterisk and explains itself on hover, and a long rest ends them all.
- **Spell slots** — click a slot pip to spend one, right-click to give it back.
  A multiclass caster gets a line showing how the caster level was reached, e.g.
  *"Caster level 10: Rogue (Arcane Trickster) 8 → 2, Sorcerer 8 → 8. Warlock levels
  feed pact magic separately."* Slots are the most-derived number on the sheet and
  the easiest to get quietly wrong, so the panel shows its working.
  Casting a spell from its card spends the slot for you.
- **Limited-use resources** — Channel Divinity and friends track uses, with an undo.
  Where a resource has choices, they appear as a dropdown: D&D Beyond models them as
  sibling actions named `Channel Divinity` and `Channel Divinity: Divine Spark`, so
  children are matched to their parent by that prefix. Picking one shows its save DC,
  dice and rules text; **Use** spends a charge, announces which option you chose, and
  rolls its dice. Choices that cost nothing (Circle Spell options) get the same menu
  without a counter.
  Rules text is template-resolved on import — `DC {{savedc:wis}}` becomes `DC 13`, and
  `{{1+(classlevel/7)@rounddown}}d8{{modifier:wis}}` becomes `1d8+3`. Tokens the panel
  can't evaluate are left visible rather than blanked or guessed at.
  Decoration is peeled off a token before it's read, because it hangs off every kind:
  `{{classlevel#signed}}` and `{{modifier:wis@min:1#unsigned}}` resolve like any other.
  Where an option states its dice only in its prose and carries no dice of its own —
  Twilight Sanctuary's `1d6` plus your cleric level is a snippet and nothing more —
  the first dice expression in the resolved text becomes its roll. A `d20` in that
  text is skipped: in an action's prose a d20 is a check someone else is being asked
  to make, not the action's own roll.
- **Spells that come with their own uses** — Magic Initiate grants a level-1 spell with
  one free cast per long rest, which the payload states on the spell and nowhere else.
  Those spells are marked *free use* and offer the free cast as a way to pay alongside
  any slots: `Cast using [Free 1/1] [L1] [L2]`. The free use is preselected, because
  that's what it's for, and falls back to a slot at the spell's own level once spent —
  never up to a bigger slot, which would change the dice without being asked.
- **Short rest** — restores pact slots and anything that resets on a short rest.
  Hit dice stay spent; spend them individually to heal.
- **Long rest** — HP to full, all slots and resources back, and half your *total*
  hit dice (minimum one). For a multiclass character that is deliberately not half of
  each pool: a Fighter 5 / Wizard 5 has ten dice and gets five back, where halving
  each pool would return four. The rules let you choose which dice come back, so this
  restores the most-spent pools first and leaves `↺` on each pool to redistribute.
- **Hit dice** — one pool per die type, not per class: a Fighter 3 / Paladin 2 has a
  single 5d10 pool, since both classes roll d10. *Spend* rolls the die plus your
  Constitution modifier through the real dice tray and applies the healing; `↺` puts
  one back.

## Gear

The **Gear** tab lists the inventory and lets you wear, remove, attune and
unattune anything. This is not bookkeeping — equipment feeds the numbers, so a
change re-derives the sheet rather than editing the display:

- Taking off the Bracers of the Shadow Archer drops AC by 1 and every saving
  throw by 1.
- Taking off a Ruby Ring drops Charisma, which drops a Draconic Sorcerer's
  unarmoured AC with it, and their Charisma saves.
- An item that requires attunement grants nothing until it is attuned, so a Gem
  of Seeing sitting equipped-but-unattuned hands out no Truesight.

The header shows attunement slots used and warns past three. Nothing is patched
in place: armour class depends on ability scores, which depend on what's worn,
so the only reliable answer is to run the normalizer again. Play state — hit
points, spent slots, conditions, active effects — is keyed by name and survives
the recalculation untouched.

To make that possible the sheet keeps a trimmed copy of the D&D Beyond payload
alongside the derived sheet. `dev/compaction-test.mjs` proves the trimming is
lossless by normalizing both and comparing:

```sh
node dev/compaction-test.mjs path/to/character.json
```

Characters imported before this existed have no stored payload; the tab says so
and asks for a re-import.

## Session notes

The **Notes** tab is a scratchpad for the things a session generates and a character
sheet has nowhere to put: a name, a rumour, what the door was trapped with. Type and
press Enter to keep a note; they list newest first with the time they were taken.
Click a note to edit it in place, and `×` twice to delete it — twice because
everything else on the panel can be re-derived from the import or handed back with
`↺`, and a note that's gone is gone.

Notes are play state, so they belong to the character, survive a re-import, and a rest
doesn't clear them. They're never posted to chat and never leave the machine: the point
is writing something down without leaving TaleSpire, not sending it anywhere.

## Storage

TaleSpire gives a Symbiote two 5 MB string blobs **per machine**: one global
(follows you between campaigns — the sheet library lives here) and one per
campaign (mini-to-sheet bindings). It is local storage, not shared, so the size
question only ever bites whoever holds the most characters:

- A **player** keeping their own character uses a fraction of a percent. There is
  no scenario in which they run out.
- A **GM** holding the party is the only one who can approach the limit, and only
  because each sheet carries its payload so gear changes can be recalculated.

The library is gzipped before it is stored, which is worth about six to one on
data this repetitive:

| Library | Stored |
| --- | --- |
| 1 level-20 with a full pack | 0.22 MB — 4% |
| 4 level-20s | 0.87 MB — 17% |
| 6 level-20s | 1.30 MB — 26% |
| 10 level-20s | 2.17 MB — 43% |

The import screen shows current usage. Two safeguards sit behind it: writing a
library that would exceed the cap fails with a message naming the size rather
than truncating, and a blob that exists but cannot be read is never written over
— the panel refuses the write instead of replacing someone's library with an
empty one. Blobs written by the previous uncompressed build still load, and are
rewritten compressed on the next save.

## Initiative and conditions

**Roll initiative** rolls `d20` + your initiative modifier and posts it to chat.
It cannot write into TaleSpire's turn tracker — `TS.initiative` exposes `getQueue()`
and nothing else — so someone still types the number in. The panel *reads* the queue,
so it shows whose turn it is and highlights **Your turn** when the mini linked to this
sheet is up.

**Conditions are editable.** The import seeds them from D&D Beyond, and after that the
table owns them: add from the dropdown, `×` to remove, and Exhaustion gets `−`/`+`
level steppers. Adding or removing one announces it in chat so the DM sees it. The
picker hides conditions already applied.

Conditions live in the panel because TaleSpire minis have no condition concept.
`creatureInfo` exposes hp, stats, flying, hidden, and `idsOfActivePersistentEmotes` —
and nothing writable, since Symbiotes can't modify the board. The emote ids are
readable but opaque: nothing in the API maps an id to "Poisoned", so reading them back
off a mini would need a lookup table built by hand per content pack.

### What a condition does

Conditions arrive from D&D Beyond as bare ids — no rules text — so the mod
carries its own, following the 2024 Player's Handbook. Each condition shows a
one-line summary of what it does *to you* under the chips, and the full entry on
hover. Exhaustion does the arithmetic for the level you're on: at level 3 it
reads `-6 to every D20 Test · Speed -15 ft.` rather than making you multiply.

The picker previews a condition before you add it, and the three table states
that aren't PHB conditions — Concentrating, Dodging, Hidden — carry the same
help.

None of it is applied to rolls. A panel that silently rolls at Disadvantage is
harder to trust than one that reminds you to hold Ctrl, so the reminder is
visible and the choice stays yours: shift-click a roll for advantage, ctrl-click
for disadvantage.

### Turns

While initiative runs, the bar shows the round (*Round 2 · Your turn*), and if
the linked mini is in the queue a strip under it tracks this turn:

- **Movement.** `Move 15 / 30 ft`, counted from the linked mini's moves during
  your turn, diagonals as one square. TaleSpire reports where a mini is
  dropped, not the path it took, so a winding route counts short: `+5`/`−5`
  correct it. *Dash* adds your speed again; Haste doubles it; Grappled,
  Restrained and the conditions that stop you make it 0. Going over says so in
  red and stops nothing.
- **Action, Bonus, Reaction.** Tap to mark one used. They come back when your
  turn starts; the reaction shows on everyone's turns, since that's when it's
  usually spent.

The round goes up when the queue wraps back to the top. A GM adding or removing
someone mid-round doesn't count as a new round.

## Active effects

Buffs handed to you by other people — Bless, Bardic Inspiration, Shield of Faith —
appear nowhere in your imported sheet, because they come from someone else's turn.
Add them from the preset row (or *Custom…* for anything else) and they fold into the
right rolls automatically:

| Effect | Bonus | Applies to |
|---|---|---|
| Bless / Bane | ±1d4 | attack rolls, saving throws |
| Guidance | +1d4 | ability and skill checks, until you end it |
| Resistance | +1d4 | saving throws, once |
| Bardic Inspiration | +1d6 | attacks, saves, checks, once |
| Shield of Faith / Haste | +2 | AC |
| Shield | +5 | AC |

**Weapon effects replace part of an attack rather than adding to it.** Shillelagh
swaps both the ability used for attack and damage *and* the damage die, which a flat
bonus can't express — so those presets ask which weapon they apply to, then rebuild
that attack from its parts. On a Wisdom caster, a Club goes from `1d4+2 / +4` (Strength,
bludgeoning) to `1d8+3 / +5` (Wisdom, force). Affected weapons are marked `✦` and name
the effect. Magic Weapon +1 works the same way with a flat bonus.

A custom effect takes a name, a bonus like `+2` or `1d4`, and which rolls it touches.
**How long it lasts.** Effects can run until removed, until the start or end
of your next turn, or a number of rounds (1, 10 for a minute, 100 for ten
minutes). They count down at turn boundaries while initiative runs, and end
themselves with a note: concentration effects end your concentration too, and
anything you granted is withdrawn. The presets come with sensible lengths:
Shield until the start of your next turn, Bless, Bane, Guidance, Haste and
Shillelagh a minute, Shield of Faith and Bardic Inspiration ten. *End of your
next turn* cast on your own turn skips that turn's end. A granted effect counts
on the caster's turns, not yours, so a debuff that lasts "until the start of
Kree's next turn" ends when Kree goes. Out of initiative nothing counts down.

Click an effect to suspend it, `×` to remove it. Anything marked *once* suspends
itself after the roll that used it. Guidance isn't one of them — it runs its minute
and the panel can't know which check you're saving the die for, so it keeps applying
until you suspend it, remove it, or drop concentration. AC effects change the displayed AC, which shows
an asterisk and explains itself on hover. A long rest clears every effect.

## Vigilant Blessing

A Twilight Domain cleric's sheet shows a bar under the roll-mode buttons
saying who holds Vigilant Blessing, gold while nobody does, so it gets given
before the fight. *Give* offers yourself, every player with a panel open
(they get the usual Accept prompt) and players without the mod (said in
chat). Giving it again ends the last one. The holder's next initiative roll is
made with advantage (cancelled by disadvantage) and spends it; the giver's
bar hears that it was used and goes back to gold. For a chat-only player,
clear it with × once they've rolled. It's also under *+ Effect*, for a player
blessed by a cleric without the mod.

## Passing effects to other players

A caster can push an effect straight into other people's panels rather than telling
them to add it by hand. **Grant…** on any effect you own lists everyone on the board,
marked by whether their panel is actually open — `sync.getClientsConnected()`
excludes clients that have the mod installed but closed, so anyone unreachable gets a
chat message naming them instead.

Recipients are asked, not told: an inbox card offers **Accept** / **Decline**, and the
answer comes back as a receipt on the granter's effect row — `→ Kree ✓, Gronk chat`.

Effects target **players**, not minis, so the recipient list is a checklist of people
rather than a board interaction. (TaleSpire's picking tool returns one creature at a
time anyway; multi-select via lasso goes up to 50, but mapping minis to owners is a
detour when what you want is a list of players.)

### Concentration

Concentration is what makes granting safe: it's the mechanism that takes effects back.

- Granting a concentration effect (Bless, Bane, Guidance, Resistance, Shield of Faith,
  Haste) marks you as concentrating, shown in a bar above the effects list.
- Casting a second concentration effect ends the first **and revokes it from everyone
  holding it** — their panels drop it with a note saying you stopped concentrating.
- Casting a concentration spell from the Spells tab (Moonbeam, Faerie Fire) does the
  same: the spell before it ends, its kept zone leaves the board, and chat says so.
  Adding the effect for the spell you just cast (cast Bless, then add Bless) joins
  that concentration instead of ending it.
- **Drop** ends it manually. A long rest ends it too.

Wire format is JSON under TaleSpire's 500-character sync cap, broadcast to `"board"`
so each panel decides whether a message is addressed to it — that avoids per-client
addressing and the 20-target `multiSend` limit. Unknown protocol versions are ignored
rather than guessed at.

### What this does not survive

If a recipient is offline when you drop concentration, the revoke never reaches them
and their copy of the effect persists in their own storage. Effects show their source
(`from Tor`) and can be removed by hand, which is the cheap mitigation. Pinging the
source client on load to confirm it's still live would be the thorough one.

**Buff dice are staged as their own roll group, not appended to the d20 string.**
With advantage that distinction is the difference between right and wrong: Bless is
one d4 added to whichever d20 survives, not a d4 rolled twice and compared along
with it.

## Adding spells

Under the Spells tab, *Add a spell by name* puts any spell on the sheet: a
scroll, a feat, a homebrew grant, anything D&D Beyond didn't send. The box
suggests the bundled 2024 SRD and spells filled in by hand; any other name
opens the fill-in form (paste the text, check the fields, save). Added spells
sit under *Added here*, cast with your first spellcasting class's numbers,
and can be removed again. They're kept on this sheet's play state.

A monster's stat block in Fights has the same box. Added spells go in an
*Added spells* block at will, with the first spellcasting block's DC and
attack bonus (use the spell's ✎ to set them on a monster without
spellcasting). They're kept with the encounter, like other spell changes.

## Spells a feature grants

D&D Beyond's character export has one specific hole: spells a subclass grants
through its feature table are never exported as spell objects. The fixture character, a level 3
Twilight Domain cleric, should have faerie fire, moonbeam, see invisibility and
sleep always prepared. His payload contains nine class spells and none of those
four. Walking every string in the export, "Faerie Fire" appears three times:

    data.classes.0.subclassDefinition.classFeatures.0.description   <- prose table
    data.classes.0.classFeatures.0.definition.description           <- same table again
    data.choices.choiceDefinitions.6.options.63.label               <- an unrelated picker

`spellListIds` is empty on the feature, and a fresh uncached fetch
(`providedFrom: "storage"`) returns the same. The website shows them because it
merges the subclass's spell list in from a separate service the panel can't call.

So the names are parsed out of the feature's table, at compaction time because
compaction strips the prose they live in, and the definitions come from the 2024
SRD bundled in `symbiote/data/spells.js`:

    node dev/fetch-spells.mjs

The 2024 SRD specifically, not 2014 — the editions genuinely differ on some of
these. 2014 sleep drops creatures by hit point total; 2024 sleep is a Wisdom save
against Incapacitated. Shipping the wrong one would be quietly wrong on exactly
the spell someone is about to cast.

Two Open5e quirks are worth knowing. `attack_roll` is unreliable — Faerie Fire
carries it despite being a Dexterity save with no attack — so a spell that names
a saving throw is treated as a save spell. And healing spells put their dice in
`damage_roll` with no `damage_types`, which is how Cure Wounds is recognised as
healing rather than damage.

### Spells the SRD doesn't have

Two things cover the gap, without shipping more data.

- **Renamed spells.** The 2024 SRD dropped the wizards' names, so Leomund's
  Tiny Hut is *Tiny Hut*, Tasha's Hideous Laughter is *Hideous Laughter*, and
  Bigby's Hand is *Arcane Hand*. A name is tried as written, then without its
  owner, then by the few renamed outright, so these find their SRD versions on
  their own (`lib/spells.js`).
- **Filling in by hand.** A spell still missing (Aura of Vitality, Circle of
  Power, anything from Xanathar's or homebrew) shows **Fill in**: on a
  character's granted spells, and on a monster's spell marked "not in the
  bundled list". The form takes level, school, casting time, range, duration,
  components, concentration and ritual, how it lands (spell attack or which
  save), damage or healing dice and type, extra dice per slot level, an area,
  and the description. Paste the spell's text from D&D Beyond or the book into
  the box at the top and the fields fill in (`lib/spellparse.js`); check them
  and save.

A filled-in spell is saved once, by name, in the library on that computer, in
the bundled spells' own shape, so it casts through the same code as an SRD
spell: slots, concentration, typed damage, saves, upcasting, zones. Every
character and monster on that computer that has the spell gets it. A
character's filled-in spell has an edit link under its card, a monster's a
*Details* button; *Forget it* removes it. It isn't shared with other players'
panels, so each machine fills in its own once.

## Class resources

**Riders on a hit.** When a weapon attack is called a hit, the damage card lists
what the hit could add (`lib/classfx.js`). Tap one to add its dice; the Damage
and Crit buttons show the total, and a crit doubles the riders' dice too.

- **Smite spells** you have (Divine Smite, Searing Smite, Shining Smite...), on
  melee weapon hits, with a slot-level picker. The slot is spent, and the cast
  announced, when you roll the damage.
- **Hunter's Mark / Hex** while you're concentrating on it: already ticked.
  Hunter's Mark adds to weapon hits, Hex to any attack.
- **Sneak Attack**: half your rogue level in d6 (rounded up), on a finesse or
  ranged weapon. Once per turn during initiative; whether you have advantage
  or an ally beside the target is your call.
- **Radiant Strikes / Improved Divine Smite**: +1d8 radiant on melee weapon
  hits, ticked.

Nothing is added without a tap except those last two and an active mark, which
the rules make automatic.

**Point pools.** A resource spent in amounts (Lay on Hands, Sorcery Points, or
anything with more than eight uses) gets a number box instead of pips. Lay on
Hands heals: with no one else targeted it heals you, otherwise it announces who.

**Feature options with an area or a duration.** An option whose text names an
area around you ("each Undead within 30 ft. of you", "a 30-foot Emanation") gets
a Zone button, like a spell. One that runs for a while ("for 1 minute") starts a
timed effect when used, which counts down with the turn tracker and ends itself.
Turn Undead does both.

**Effects that act every turn.** Some run for a minute and give something each
turn: Twilight Sanctuary grants 1d6 + your cleric level as temp HP to a creature
that ends its turn in it. The text is read for "whenever a creature ends (or
starts) its turn" or "at the start/end of each of your turns", and the dice,
with "plus your Cleric level" filled in. Such an effect gets a **↻** button on
its row to roll it any time, and during initiative a prompt appears as each
turn ends: *Twilight Sanctuary · Doran's turn ended* with *Roll 1d6+2 temp HP*
or *Skip*. If the zone is open on the card, the prompt says whether that
creature is inside. Temp HP rolled for you applies at once; for someone else it
goes to their panel over sync, which keeps the larger pool (temp HP doesn't
stack). One prompt per effect is kept: a newer turn replaces an unanswered one.

## Attacks, damage, and upcasting

**Attack and damage are separate rolls.** Clicking an attack rolls the d20 only and
parks the damage. When the DM calls the hit, one click rolls it — and a natural 20
offers a *Crit* button that doubles the dice but not the modifier. This is deliberate:
hit and miss is the DM's call (a player's client can't read an enemy's AC), so rolling
damage up front rolls dice you often don't need and front-runs the table.

**Leveled spells show the slots they can be cast with.** Pick a level and the dice
update — Guiding Bolt reads 4d6 at level 1 and 6d6 at level 3. *Cast* spends the
chosen slot; warlocks get a separate pact chip.

Upcast scaling is not shipped as data by D&D Beyond — `atHigherLevels` is empty even
for spells that plainly scale — so it is parsed from the rules text, which is reliably
boilerplate: "The damage increases by 1d6 for each spell slot level above 1." A spell
whose scaling doesn't parse still upcasts, it just doesn't change dice, which is
correct for spells that scale in targets or duration instead.

**Healing carries the caster's modifier.** "Regains Hit Points equal to 2d4 plus your
spellcasting ability modifier" is a flag on the payload's modifier (`usePrimaryStat`),
never part of the dice string — so Healing Word reads `2d4+3` for a +3 Wisdom cleric,
and keeps the `+3` at every slot level (`4d4+3`, `6d4+3`), because the modifier is
added once per cast and not once per die. Spells filled in from the bundled SRD carry
no such flag at all, so there the same sentence is read out of the spell's own text.

**Conditional damage is offered, never assumed.** Toll the Dead's "1d12 if the target
is missing any of its Hit Points" is pulled from the same text and shown as an
alternate button labelled with its condition. The panel cannot see whether the target
is hurt, so the player chooses.

## Advantage, disadvantage, and misclicks

The mode bar is the primary control and stays on your choice until you change it.
Shift-click and Ctrl-click still work, but they cannot be relied on: TaleSpire's
webview delivers a click without modifier flags, so `ev.shiftKey` is false in game
even while the key is held. The panel therefore also tracks Shift and Ctrl from
`keydown`/`keyup` and uses that when the mouse event carries nothing — verified in
a browser by dispatching a flag-less click with the key held. If the host swallows
the key events too, the bar still works.

Dice cannot be retracted. `putDiceInTray` is one-way; the API has no remove, and
the only removal signal is the `rollRemoved` event TaleSpire fires when a player
dismisses them in the tray. So the panel shows what it is waiting on and offers
**Ignore**, which drops its own tracking — the dice themselves are yours to clear
in game. `rollRemoved` also clears tracking, so dismissing in the tray is enough.

Tracking also expires on its own after two minutes (`Rolls.STALE_AFTER_MS`),
swept every ten seconds. This is not a board cleanup and cannot be: no Symbiote
can remove dice. It stops the panel staying armed on a roll that was never
thrown, which would otherwise narrate a misclick and arm a damage button off it,
possibly an hour later in a different fight. The bar shows the wait once it
passes twenty seconds.

## Targeting

`TS.picking.startPicking()` hands control to a board tool that reports back what
was clicked. Three things about it shape the code:

- **It returns scenery too.** `kindOfPicked` can be `tile`, `prop` or `unknown`
  as easily as `creature`. Ignoring those silently left the "click a mini" prompt
  on screen, which read as the panel having hung.
- **It can be cancelled.** `pickingCanceled` arrives when the player backs out;
  the prompt has to come down then too.
- **The tool stays active.** There is no `stopPicking` in the API — TaleSpire
  keeps the picker until the player dismisses it with Esc or right-click, so the
  prompt says so.

Stats are subject to TaleSpire's own visibility rules: a player sees the name of
a mini they do not own and nothing else, so `stats` comes back empty and the
panel reports the target without an AC rather than treating it as a failure. GMs
see everything. Every one of these outcomes is reproducible outside the game —
set `window.devPick` to `owned`, `foreign`, `missing`, `tile`, `prop` or `cancel`
before pressing **Pick target** in browser dev mode.

## GM: the party view

A GM's client is given full stats on every mini, where a player sees only their
own. The **Party** tab, shown only when `players.getMoreInfo` reports `canGm`,
opens a live read-only view built on that: name, owner, HP with
a bar, AC, and flying/hidden markers, with the left edge coloured as a character
passes half and quarter health.

It stays current through `creatures.onCreatureStateChange`, which fires per
changed property. A single hit can produce several events, so they're coalesced
into one refetch 150 ms later rather than a call per event. Structural events
(`creatureAdded`, `creatureRemoved`) force a full re-read; the rest are ignored
unless they name a mini already on the list.

Who counts as the party: `parties.getParties()` when the GM has set parties up,
otherwise every mini owned by a player, which needs no configuration and is the
same set in practice. Both of those calls are GM-gated — a player's client gets
`insufficientRights` — which is the other reason the button stays hidden for them.

It is read-only because the API is: a Symbiote cannot write hit points, move a
mini, or set a condition. The board stays the source of truth and this reflects it.

## GM: monsters

Monsters live inside **Fights** (there's no separate Monsters tab). With an
encounter open, *Add monsters* at the bottom searches a bundled copy of the 322
SRD monsters. Set *How many* and *HP* (Average, Max or Rolled; rolled is rolled
for each one), then press *Add* on a result. Clicking a result's name previews
its stat block there.

A combatant's **Stats** button opens its stat block under its own row, without
leaving the fight; *Hide stats* folds it away. Attacks stage to-hit and damage
in one throw, abilities roll saves, skills roll checks. A combatant linked to a
mini posts its rolls through `chat.sendAsCreature`, so the chat reads as that
mini rather than as you (a GM-only call).

### A combatant's hit points, changes and conditions

- **Hit points.** Chosen when added: the printed average, the most its hit
  dice allow, or a roll. The stat block's *Max HP* row changes it later: *Avg*,
  *Max*, *Roll*, or any number. Damage already taken carries over (a goblin 3
  down stays 3 down). On a linked mini with the bridge, the new numbers go onto
  the mini.
- **Changes for this fight.** ✎ on an attack or save action changes its name,
  to hit or save DC, damage dice and damage type: a scimitar that bites with
  cold. ✎ on a spell does the same, including its name: a cultist's Fireball as
  a cold Frostball. The changed damage type goes onto the dice, so the GM's
  inbox and resistances see it. Changes apply to every one of that monster in
  the encounter and are saved with it.
- **Conditions.** Each combatant has condition chips and *+ Condition*. On a
  linked mini, a condition paired with a TaleSpire status (see §TaleSpire
  statuses and conditions) is set on the mini too, and one set from the radial
  menu shows up here. Adding a condition its stat block is immune to warns, and
  adds it anyway.

Open5e is the second source, behind a checkbox. Its catalogue is 3,207 monsters
across Tome of Beasts 1/2/3/2023, Creature Codex, Monstrous Menagerie, Tal'Dorei
and Black Flag, all OGL/CC/ORC. Unlike D&D Beyond it sends
`access-control-allow-origin: *`, so the panel queries it directly — no paste, no
server. It is opt-in because it is the only request this mod makes off your
machine, and the search term travels with it.

`node dev/fetch-monsters.mjs` rebuilds the bundled file; `--source tob` bundles a
different document instead. The licence of each source travels with the data and
is shown on the sheet.

### Reading a statblock

Open5e's data is structured, which is why this needed no statblock parsing — but
three things in it are not trustworthy and the normalizer works around each:

- **`attack_bonus` is not the to-hit.** It disagrees with the printed text on ten
  of the SRD's 507 attacks, most memorably a Vampire Spawn whose field says 61
  and whose text says +6. The text is the published statblock, so it wins.
- **A breath weapon carries `attack_bonus: 0`.** Treating a number as proof of an
  attack turns a DC 21 Dexterity save into a +0 attack roll. The signal is the
  phrase "Melee/Ranged Weapon Attack:", which 5e statblocks always print.
- **`damage_dice` is sometimes missing** when the text plainly states the dice, so
  the parenthesised groups are the fallback: a Vampire Spawn's bite reads
  "6 (1d6 + 3) piercing plus 7 (2d6) necrotic" and rolls 1d6+3+2d6. Where there
  are no dice at all ("Hit: 1 piercing damage") the flat number is shown rather
  than rolled — the leading figure on a dice attack is the average, and rolling
  it would be wrong.

### A monster's spells

Everything else in a statblock arrives structured; spells arrive as a paragraph.
Open5e keeps a caster's whole repertoire as one block of prose inside a
`Spellcasting` trait — a sentence naming the save DC, then a bulleted list of
level headings and comma-separated names:

    The mage is a 9th-level spellcaster. Its spellcasting ability is Intelligence
    (spell save DC 14, +6 to hit with spell attacks)...
    * 3rd level (3 slots): counterspell, fireball, fly

That reads fine and plays badly: the GM has a fireball to throw and has to go
look up what fireball does. So the paragraph is parsed into groups and every name
is resolved against the same bundled 2024 SRD spell list the character sheet uses
for feature-granted spells — which turns "fireball" into `8d6` fire against DC 14,
with a button that rolls it.

Four heading shapes cover the SRD, and the parse keeps what each one means:

| Printed | Costs |
|---|---|
| `Cantrips (at will)` | nothing |
| `1st level (4 slots)` | a slot, shared across every spell at that level |
| `At will` | nothing |
| `3/day each` | one of *that spell's* three uses, not three between them |

Slots draw as pips on the level heading; per-spell uses draw on the spell's own
row. Click to spend, right-click to give one back, and **Cast** does both at once
and announces it. Where the numbers could disagree the monster wins: the save DC
and attack bonus come from the statblock, which states them once for everything
the creature casts, while the dice come from the spell. A healing spell adds the
creature's own modifier for the ability its statblock names, so a Couatl's cure
wounds heals `2d8+4`.

All 39 Spellcasting traits in the bundled SRD parse, and all 347 spell entries in
them resolve. The single-spell form is included — a Dust Mephit's
"can innately cast _sleep_", whose budget is in the trait's *name* rather than its
text — as are the bracketed restrictions ("conjure elemental (air elemental only)"),
which are kept as a note beside the spell rather than parsed into its name.

### Changing a monster's spells

A statblock is a starting point at least as often as it is a rule. The cult in
*this* fight worships a frost god, so its mages throw fireballs that come out
cold; the boss hits harder than the page says. So every spell has `✎`, which
opens four fields — dice, damage type, save DC, to hit — each showing what it
would be if left alone. Clearing a field is how you put it back; **Reset** puts
back all four.

Where a change is kept follows from what it is. What a monster has *spent* is
that individual's: three mages in a fight have their own slots, and one of them
emptying theirs doesn't touch the others, so it lives on the combatant. What has
been *changed* is the fight's: reskinning a cultist's fireball means every
cultist in that encounter, so it lives on the encounter, keyed by statblock. A
monster opened from the search belongs to no fight, so it still casts and still
takes changes — they just last until the panel closes, and the panel says so.

## GM: encounters and initiative

### Adventures

Encounters are grouped into **adventures**, folders within the campaign, so a
West Marches game running dozens of adventures keeps each one's fights
together. The **Adventure** picker at the top of Fights chooses which one's
encounters are listed, and *Create* adds new encounters to it. *+ New
adventure…* at the bottom of the picker makes one; **⋯** renames, archives or
deletes the chosen adventure. *Archive* moves a finished adventure into an
*Archived* group in the picker, encounters kept; *Restore* brings it back.
*Delete* takes two taps, because it deletes the adventure's encounters too.
Each encounter has *Move…* to put it in another adventure.

Adventures are stored per campaign, with the encounters, because a linked
monster points at a mini on that campaign's boards. Encounters saved before
0.28 are put in an adventure called *Unsorted* on first load. The chosen
adventure is remembered per computer.


While Fights is open the turn order stays current without redrawing for
nothing. With the bridge (0.7.1 or later), the panel asks which of TaleSpire's
three modes the board is in, shows it in the Fights header (Exploration,
Initiative or Cutscene mode), and reads the turn order only in initiative
mode. Without the bridge it relies on TaleSpire's initiative event, checking
every 3 seconds while a turn is active and every 15 seconds otherwise. The
fight redraws only when the order actually changes, and a redraw keeps the
cursor where it was (typing in the monster search, say).

**Fights** holds prepared encounters, saved by name in campaign storage, so both
of the evening's fights can sit ready and be called up when the party walks into
them. Adding a monster three times makes three combatants rather than one with a
count, because three goblins take damage and die separately.

**Linking a mini** to a combatant is what ties the panel to the board, and it
decides who owns the hit points. There are two possible truths and they are
ranked deliberately:

- If the linked mini has hit points set in TaleSpire, **the board wins**. The
  panel reports them live and hides its own controls — a Symbiote cannot write
  HP, and showing an editable number that changes nothing would be a lie.
- If it doesn't — and plenty of GMs never fill them in — **the panel keeps the
  count**, and the hit points themselves are the control: the number on each row
  is an input. Typing `12` sets it, `-5` and `+3` change it. The relative form is
  the one that matters in play, because a player calls out their damage and the
  GM types it with no arithmetic and nothing to aim at but the row in front of
  them. A shared amount box above the list did the same job at first and was
  wrong: it sat nowhere near the rows it acted on.

Either way there is one number, and hovering it says where it came from.

**Turn order** is TaleSpire's. `initiative.getQueue()` is read-only and there is
no writer, so the tracker reflects the queue rather than keeping an order of its
own. It is fetched when the view opens and then polled every three seconds while
it stays open, because `initiativeUpdated` fires when the turn moves or the queue
is edited — not dependably when initiative first starts. It reads `items[]` and
`activeItemIndex`, and clicking a turn opens that monster's statblock with its
attacks ready to roll.

Matching a turn to a combatant is not as simple as it looks. The obvious key is
the creature id, but the API describes a turn item's `id` as identifying *the
turn entry*, and it does not match the creature. So the id is tried first and the
mini's **name** second — which means the name has to be known, and links made
before it was stored get backfilled from the board the next time the encounter is
opened, rather than asking a GM to re-link a fight they already set up.

Matching runs in three passes, strongest key first, each claiming from one pool
so no combatant is ever handed to two turns:

1. **`turnId`** — the GM bound this turn to this combatant by hand. Nothing
   overrides it.
2. **`creatureId`** — the mini the combatant is linked to, when the queue keys on
   creatures.
3. **name** — a guess, resolved last, from whatever is left, paired in queue order.

Names come last because they are deliberately decoupled. A GM may run a Goblin
Boss statblock on a mini called Goblin Captain simply because they liked the
model; the statblock's name and the mini's name are different facts about the
same combatant and neither is an identifier. Storing the mini's name at link time
covers that case, but it breaks the moment a mini is renamed — so every turn
carries a dropdown naming which combatant is taking it. Choosing one writes
`turnId` and the guessing stops. Rows say how they were matched: `assigned`,
nothing (by id), or `by name`.

The link itself was never ambiguous: it stores the mini's creature id, unique per
mini. Only the fallback deals with names at all.

A turn matching nothing gets no label at all. Most of those are the party, and
calling a player's character an outsider to the fight reads worse than silence.

TaleSpire keeps the queue after you leave turn-based mode, reporting it with no
active index. The tracker still shows the order, marks nothing as current, and
says why.

**Applying the party's damage.** A Symbiote is told about every roll on the
board, not only its own — the docs are explicit that the `clientId` on a result
exists so you can filter out your own rolls if you want to. That makes the
useful direction possible: when a player rolls damage, it appears in the GM's
encounter as an offer. Select a combatant, press the button, done.

Which number to take is a guess made carefully. A roll staged by this mod names
its damage group "<something> damage", so when such a group exists only those are
summed and the attack roll beside them is ignored; anything else is taken whole.
Nothing is ever applied automatically — a roll is not a hit, and only the GM
knows whether it landed. Offers older than the last three are dropped.

A combatant whose hit points belong to the board refuses the damage and says so,
rather than quietly changing a number that isn't the one on screen.

Monsters from Open5e travel with the encounter that uses them; bundled SRD ones
are stored by slug and re-read from the shipped file.

## Link probe: could a browser extension drive this?

Scaffolding that has been removed from the shipping mod now that it answered
its question. It is kept in `dev/attic/linkprobe.js` with instructions for
putting it back, because it is the tool for re-testing the finding below if a
TaleSpire update ever changes it.

TaleSpire registers a `talespire://` protocol handler. Two verbs matter:

    talespire://dice/Guiding%20Bolt:d20+5/4d6      no mod needed; dice land in the tray
    talespire://symbiote/<interopId>/<payload>     delivered to us via urls.onUrlMessage

The second is the interesting one, because the message arrives as *our code* —
so advantage still keeps the higher d20, chat still posts as the linked
creature, damage still reaches the GM's inbox. The API docs also say a Symbiote
that isn't running "will be loaded and then receives the message", which would
mean an extension could wake the panel.

The probe's log persists across panel restarts, because the case that matters
most is the coldest one — game shut, URL opened from a browser, panel launched
to receive the message. An in-memory log is empty by the time anyone can read
it, which makes a delivered message look identical to a dropped one. TaleSpire
writes no `.debug/log.txt` for console output, so this log is the only evidence
channel.

Open the library (☰) and expand **Link probe**. It reads the prefix, walks a
ladder of payload sizes through `TS.urls.submit()`, and stops at the first
size that fails — counting a *truncated* arrival as a failure, since a silently
shortened message is worse than a dropped one. **Copy 512-char URL** puts a probe
URL on the clipboard for the other test: paste it into a browser address bar,
which is the path an extension actually takes (Chrome → OS handler → TaleSpire).
That hop has its own, usually lower, ceiling.

**Result — measured in the game, 0.10.6.** The mechanism works.

| Question | Answer |
|---|---|
| Does a browser-opened URL reach the panel? | Yes, via `onUrlMessage` |
| Does TaleSpire launch to receive one? | Yes, from fully closed |
| Payload limit | **1984 chars** (URL 2046 — a 2048 cap) |
| Over the limit | `urlRejected`, an explicit error, not a silent drop |
| Latency, in-game `submit` | ~7 ms |
| Latency, browser paste | ~7 s, mostly app focus switching |

Three rounds of false negatives came from the probe rather than the mechanism,
and each is worth remembering:

1. The handler guessed which event field held the payload, and guessed wrong —
   it now takes the whole event and digs the payload out.
2. **TaleSpire delivers the raw URL segment still percent-encoded.** `p1:512:abc…`
   arrives as `p1%3A512%3Aabc…`, four characters longer and unrecognisable to a
   parser expecting colons. The dev stub now encodes the same way.
3. The doubling ladder reported the last rung that passed, not the limit — off
   by up to 2x. It now binary-searches the gap.

**The limit that stopped rolling (0.10.8, measured on macOS).** A Symbiote URL
is delivered only when TaleSpire is *not already running*:

| How the URL is sent | TaleSpire closed | TaleSpire running |
|---|---|---|
| Browser address bar, typed by hand | **arrives** (~7 s, cold launch) | **never arrives** |
| `TS.urls.submit()` from inside the panel | n/a | arrives in 6–9 ms |

Chrome reports `Launched external handler` in both browser cases, so the
browser's part succeeds either way — the message is lost after the hand-off.
The in-game path proves the panel, its `urls` subscription and its handler are
all fine, and the probe log records every arrival, so an arriving message could
not have been missed.

**It is the `symbiote` verb specifically, not external URLs in general.**
Pasted by hand with TaleSpire running: `talespire://symbiote/<id>/…` produces
nothing, while `talespire://dice/PasteTest:1d20+7` puts dice in the tray. So
the game accepts external URLs mid-session and declines to route them to a
Symbiote.

That leaves a way round, because the `dice` verb takes named, slash-separated
groups (`talespire://dice/Shillelagh:1d20+5/Bless:1d4`) and **the panel already
sees every roll on the board** through `onRollResults` — the same path the GM's
damage inbox uses for other players' rolls. An extension can put correctly
named dice in the tray, and the panel can recognise them as they land and do
the rest.

What that route cannot carry is anything only the panel knows. Active effects
are the real loss: the extension has no way to learn that Bless is running, and
by the time the panel sees the dice it is too late to add a die. Advantage
survives, because the extension can send two identically named groups and let
the panel pick; so do chat attribution, hit/miss against a target, and the GM's
damage inbox, all of which are decided after the dice land.

Worth re-testing the Symbiote verb after a TaleSpire update — it may be a bug
rather than a policy.

Design consequences:

- **Rolling over a Symbiote URL is comfortable.** A roll is ~130 characters
  against a 1984 budget, and it arrives as our own code, so advantage, chat
  attribution and the GM's damage inbox keep working.
- **Use base64url, never plain base64.** `+` and `/` are escaped or, worse,
  split the path. base64url travels unescaped, which is where the 1488 bytes per
  message comes from.
- **Don't chunk a character across 14 URLs.** An extension can read the
  character directly with the user's own session — no CORS problem, and no
  "set privacy to Public" — then hand it over via the clipboard in one step.
  That is fewer moving parts than chunking and removes a real privacy concession.

What the numbers decide:

| Payload | gzip + base64 | Messages needed |
|---|---|---|
| One roll | ~130 chars | 1 |
| Normalized sheet | 12 KB | 7 |
| Compacted source (what we store) | 26 KB | 15 |

Rolling is viable at almost any ceiling. Carrying a whole character is the part
that depends on the answer — and the reason to measure before building.

Removed from `symbiote/` in 0.10.7 — the file, its script tag, the `urls`
subscription, the `onUrlMessage` global, the dev stub and the styles.

## What a file origin forbids

A Symbiote installed locally is loaded from a file origin, not served over http.
Three consequences, each of which works fine in `dev/serve.mjs` and fails only in
the game — the worst way for a bug to behave:

- **No ES modules.** Every script is a plain classic script; `preflight` fails the
  build if a `type="module"` appears.
- **No same-origin `fetch`.** Fetching a relative path is blocked, so the bundled
  monsters arrive through an injected `<script>` that assigns
  `window.SPIREKEEPER_MONSTERS`, and the panel's own version is a constant in
  `app.js` rather than read from the manifest. `preflight` fails on any relative
  `fetch()` and on the version drifting from the manifest.
- **Cross-origin `fetch` is fine** where the server allows it. Open5e sends
  `access-control-allow-origin: *`, which covers the `null` origin a file page
  presents, so the opt-in online search still works.

The monster data is ~540 KB, so it loads on first use of Fights' monster search rather
than at startup: a character sheet should not wait on a bestiary.

## Where TaleSpire keeps the data

Not in the browser. TaleSpire writes a Symbiote's storage into the Symbiote's own
folder:

```
symbiote/.localStorage/global      <- the sheet library, follows you between campaigns
symbiote/.localStorage/<campaignId> <- bindings and encounters for one campaign
```

Two things follow. The data travels with the folder, so renaming the folder in
`Symbiotes/` moves it too and loses nothing. And the folder must never be
packaged or committed as-is — `.gitignore` excludes it, because it holds real
characters.

It is also the proof that compression works in the game and not only in a dev
browser: those files open with `{"format":"sheetbridge/gzip-base64"...}`.

## An API quirk worth knowing

`TS.creatures.getMoreInfo` is documented as taking `Array[fragmentOrId]` — either
`{ id }` objects or bare id strings. Bare strings come back empty. The symptom was
a GM being told that a mini they had just placed themselves was not visible to
them, which is the least helpful thing the panel could possibly have said.

Every call in this mod that worked happened to pass fragments (`players.getMoreInfo([me])`);
every one that failed passed strings. `lib/board.js` now wraps the call, asking
with fragments and falling back to ids, so it survives whichever form a future
build prefers — and the dev stub reproduces the quirk so a regression shows up
outside the game.

Linking never depended on the answer anyway: it needs an id, which the picker
already gave us. A failed lookup now costs the mini's name, not the link.

## Two declarations, one name

Twice now a function has been declared twice in the same scope — `renderBindBar`
early on, and `refreshInitiative` later, where one copy fed the character sheet
and one fed the GM's encounter tracker. JavaScript takes the later declaration
and silently discards the earlier, so every existing call site starts running the
other body. Nothing throws. The symptom was an initiative tracker that sat on
"Not in initiative" no matter what the game was doing.

`dev/preflight.mjs` now fails the build on any function declared twice at the same
nesting level within a file. It found a third case on its first run — a duplicated
`cantripMultiplier` in `lib/ddb.js`, harmless because the bodies were identical,
but dead code that had been shipping for a while.

## Writing to the board

`plugin/` holds an optional BepInEx plugin, the bridge, that gives the panel the
one thing the Symbiote API withholds: writing to minis. Only the GM installs it;
changes sync to every client through TaleSpire itself, so players keep plain
TaleSpire. See `plugin/README.md` for install, the Apple Silicon workarounds and
the security model.

When the panel finds the bridge (it checks on startup, then every 30 seconds
while it's missing) and the client is a GM:

- **Fights:** a linked combatant's HP box writes to its mini, including when the
  mini already has hit points, which used to make the row read-only. A mini with
  no hit points gets the statblock maximum, so the board shows a proper bar.
  Applying damage rolled on the board goes the same way.
- **Party:** each row's HP becomes the same box: `12` sets, `-5` / `+3` change.
- A toast says *Bridge connected* when it's picked up.

If a write fails, the panel says so and, where it was keeping its own count,
keeps it. Without the bridge nothing changes from before. Browser dev mode fakes
the plugin; set `window.devBridge = false` before load to see the panel without it.

## Temp HP across the table

Temporary hit points are their own pool everywhere, never folded into HP:
damage takes them first, healing never touches them, a new pool replaces the
old only if it's larger, and a long rest clears them.

Where a mini's temp pool lives depends on the campaign, and the panel never
renames stats to change that:

- **The campaign has a Temp HP stat** (any of the 8 named stats called *Temp
  HP*, *Temporary HP*, *THP*...). The stat on the mini is the truth. The GM's
  party and fight rows read and write it through the bridge, and TaleSpire shows
  it like any other stat.
- **It doesn't.** The player's own panel holds the pool and reports it, with HP
  and maximum, to the GM's panel over sync whenever it changes. A party row whose
  player hasn't reported shows `?` rather than assuming zero. Monsters keep theirs
  on the combatant.

Each player's report also keeps the board in step: with the bridge, the GM's
panel writes the player's HP and maximum onto their mini, so max HP changes show
on the board too. In the other direction, a player's panel follows its linked
mini when the board changes, but only when the board value actually moved, so a
stale board never overwrites a change made a moment ago.

GM rows get a small temp box under the HP bar, set exactly. Typing `-5` in the HP
box is damage and takes temp first; `12` and `+3` never touch temp.

## TaleSpire statuses and conditions

TaleSpire's radial-menu statuses (Knocked down and the rest) are persistent
emotes, and the symbiote API reports them only as opaque ids. The radial menu
keeps its own list of statuses, and the bridge (0.6.1 or later) reads it, so
every status has its name.

The Party view's *Conditions → TaleSpire statuses* list has a row for every 5e
condition, each with a picker of TaleSpire's statuses. TaleSpire has fewer
statuses than 5e has conditions, so several conditions can share one: put
Paralyzed and Stunned both on the same status, say. A row notes which other
conditions share its status, and each picker option says which conditions it
already stands for. Where a status's name matches a condition it's suggested
(Knocked down → Prone, Asleep → Unconscious), and *Pair N suggested* takes all
the suggestions at once. *Reload statuses* reads TaleSpire's list again, for
when the bridge connected before a board was open. Without the bridge the
pickers offer only statuses seen on minis, named by the minis wearing them.

Status ids are TaleSpire's own content ids, the same in every campaign, so
pairings live in the global library beside your characters and are set once for
every campaign. Pairings from before 0.23 (each status pointing at one
condition) are turned round on first load. The GM's panel shares them over
sync; a player's panel asks for them when it opens.

The list is folded away under its heading at the bottom of the Party view,
with a count of how many conditions are paired; it stays open or closed as you
left it.

Once a condition is paired, it works in both directions:

- **Board → panel.** A player's sheet follows the statuses on its linked mini:
  set Knocked down from the radial menu and the sheet gains Prone, with its rules
  text; clear it and Prone goes. Pairing a status a mini already wears counts as
  a change too. A shared status can't say which condition it means, so the
  sheet asks you to add whichever applies rather than guessing; clearing a
  shared status clears every condition it stands for. The sheet only follows
  what changed on the board, so conditions added in the panel are never wiped.
  Party rows show each mini's conditions (a shared status as "Paralyzed or
  Stunned") and how many statuses aren't paired yet, and fight rows show a
  linked combatant's conditions beside its AC.
- **Panel → board.** Adding or removing a paired condition puts the status on
  the mini or takes it off. A shared status stays on while any of its
  conditions does. A GM does it directly through the bridge, from their own
  sheet or from *+ Condition* and `×` on a party row; a player's panel asks the
  GM's bridge over sync, so it needs the GM's panel open.

## Spell zones

A spell with an area (D&D Beyond's "20 ft. Sphere", the SRD's shape and size, or
"20-foot-radius Sphere" in its text) gets a *Zone* button on its card. It opens
TaleSpire's own ruler already set to the right shape; drag it out and let go,
and a card lists who's inside.

- **Shapes.** Sphere, cylinder and emanation use the sphere ruler; cone and line
  their own (cubes below).
- **Cubes.** On the GM's machine with the bridge, a cube spell (Faerie Fire,
  Thunderwave) opens TaleSpire's box ruler: drag it corner to corner. The
  symbiote API has no box ruler, so a player's panel places a cube with the
  sphere ruler, centre to the middle of a face, and the GM's plugin still keeps
  it on the board as a cube.
- **Who counts.** 5e counts a creature if any part of its space is in the area,
  so each mini counts as a disc half its size across (one tile for Medium, two
  for Large). Close to the grid rule, not identical.
- **Who's checked.** On the GM's machine with the bridge: every mini on the
  board. A GM without it: the party, linked fight minis and anything lassoed. A
  player's panel asks the GM's panel, which checks every mini it can see and
  answers with the names inside, leaving hidden minis out. If no GM panel
  answers in a couple of seconds, it checks the player's own mini and anything
  they've lassoed, and says so.
- **Moving it.** The card follows the ruler until you close it: drag a handle
  and let go, and the list is checked again.
- **The ruler's size.** If the ruler is more than half a tile off the spell's
  size, the card says so: it measures, it can't resize.
- **Keep on board.** Leaves the area on the board as one of TaleSpire's area
  markers, through the GM's bridge (a player's panel asks the GM's). For a
  concentration spell it becomes your concentration, so dropping concentration,
  or casting another concentration spell, clears it from the board. Progress
  and any error show on the card. Move the ruler after keeping it and Keep
  again to replace the marker. If the ruler has been put away, the GM's plugin
  builds the marker from the shape the card last saw.
- **Out of the way.** Keeping a zone shrinks the card to a one-line strip at
  the bottom (*Moonbeam · 2: Aranis, Doran*) that keeps updating; tap it for
  the full card, or × to stop tracking (the marker stays). *Minimize* does the
  same for a zone you haven't kept. The page leaves room so nothing is hidden.
- **While the card or strip is open** it re-checks once a second, so minis walking in or
  out show up, and so does dragging a kept marker (TaleSpire doesn't tell
  symbiotes about markers; the GM's bridge reads them). A player's card asks
  the GM's panel every few seconds.
- *Post to chat* lists who's inside, leaving hidden minis out.

## The GM's monster attacks

The table rolls and a person calls hit or miss, as before. The exception is the
GM's own turn: when a monster's stat block in Fights attacks a picked target
whose AC is known, the panel calls it.

**Picking the target.** A monster's stat block opens with a *Target* line:
*◎ Pick target*, then click the creature it's attacking. The line shows the
target's AC and how far it is from this monster's mini. The AC comes from an
*AC* or *Armor Class* stat on the mini, or, when the mini has none, from the
player's own panel, which reports its AC (Shield and Shield of Faith included)
along with its HP.

- A natural 1 misses and a natural 20 crits; otherwise the total against AC.
- A hit applies the damage rolled in the same throw. A crit rolls the extra
  damage dice first, then applies both.
- Damage comes off temp HP first. With the bridge it's written onto the mini and
  the player's panel follows; without it, the player's panel is told to apply it
  (if it's open). Chat says what happened either way, e.g. *Goblin: Scimitar hits
  Doran for 7 (3 from temp HP) → 19/23*.

A monster's roll never goes to the damage inbox (that's for the party's hits on
monsters). When it can't land on its own, a card asks the GM:

- **No target picked:** *Who is it attacking?* with *◎ Pick target*, or *On
  <current target>*. Once picked, a known AC settles it; otherwise the next
  question.
- **Target with no known AC:** *Hit or miss?* *Hit* applies the damage as above;
  *Miss* says so in chat.
- **A damage roll without an attack** (a breath weapon's dice, say): *Apply it
  to <target>?*

## Damage to a group

The same damage on several creatures at once, for hits with no saving throw: a
cave-in, a trap, a monster's sweep, an area spell that just deals damage. Lasso
the minis on the board, then:

- **From a roll.** A damage card in the Fights inbox (a player's hit) and a
  monster's waiting roll both have *Apply to N lassoed* beside their usual
  Apply.
- **From nothing rolled.** The *Damage* box on the Party tab: what it was
  (*Collapsing ceiling*), the amount (a number like `7`, or dice like `2d6+3`,
  which are rolled in the tray first) and the damage type, then *Apply to N
  lassoed*.

Each creature takes it through its own defenses: a monster in the open
encounter by its stat block, a player's mini by the resistances their sheet
reported. Monsters in the encounter go through their rows (onto the mini with
the bridge); players' minis are written with the bridge, or their panels apply
it. Chat gets one line for the group, and one *Undo* in Recent events reverses
all of it. A mini that's neither in the encounter nor a player's, without the
bridge, is listed for applying by hand.

## Bloodied

Bloodied isn't a condition, but the 2024 rules name it: half your hit points
or less. It's in the status pairing list; pair it with a TaleSpire status
(Bleeding, say) and the panel keeps it on the mini by itself.

- A player's panel puts Bloodied on at half HP or less and takes it off when
  healed above half or dropped to 0.
- The GM's bridge does the same for linked monsters in the open encounter as
  their HP changes. A monster first seen unhurt is left alone, so a status the
  GM placed by hand isn't cleared.

## Death saving throws

At 0 HP the sheet shows a Dying card with three success and three failure pips
and *Roll death save*: a plain d20 (Bless still adds), 10 or more a success, 9
or less a failure, a natural 1 two failures, a natural 20 back up with 1 HP.
Three successes is Stable (both counts reset, as the rules say); three
failures is Dead. The card glows on your turn in initiative.

- Damage while down is a failure, two for a crit, including the GM's monster
  attacks (with or without the bridge). Damage that leaves as much over 0 as
  your maximum HP, or damage at 0 HP of at least your maximum, kills outright.
- Any healing clears the count. A natural 20, a long rest or the HP box all do.
- *Stabilize* covers Spare the Dying or a Medicine check; damage starts the
  saves again. Click a pip to correct the count; *Reset* clears it.
- Unconscious goes on at 0 HP and comes off when you're up (if this put it
  on), so its paired TaleSpire status follows. Prone goes on with it and
  stays when you wake, as the rules have it: standing up costs movement.
- The GM's Party view shows a downed player's count (dying 1✓ 2✗, stable,
  DEAD), reported by their panel with their vitals.
- A D&D Beyond import at 0 HP brings its recorded death saves.

## Saving throws

Ask for a save and the table runs it, ZeroGear style (`lib/saves.js`):

- **Asking.** A spell with a save gets *Request DEX saves* on its card, and a
  zone card for it gets *Ask for saves*: everyone inside is asked. Without a
  zone, it's the lassoed minis, then the target. A monster's save action in
  a monster's stat block in Fights gets the same button.
- **Who rolls.** Player characters (minis a player owns) get a prompt on their
  own panel, *Save asked: Dexterity save · Fireball*, with a Roll button. The DC
  is never sent. Monsters roll on the GM's panel, all in one throw, with their
  stat block's save bonus.
- **The table** lives on the GM's panel: each creature, its total, SUCCESS or
  FAIL against the DC (which the GM can change), and ✓ / ✗ to overrule
  (Legendary Resistance, a ruling). A player's request goes there; if no GM
  panel answers, it runs on the player's own panel and monsters are ✓ / ✗ by
  hand.
- **Damage** is rolled once. *Apply* gives each creature the full amount on a
  fail and half on a success (when the spell says half), through its own
  resistances, onto the board where it can. It's one undoable step.

## Damage types and resistances

Damage keeps its types (`lib/damage.js`): a weapon's dice and each rider are
separate groups named like `Rapier damage [piercing]` and `Divine Smite
[radiant]`, so the GM's panel can read the types off anyone's roll. Applying
damage in Fights, each type gets Normal / Resist / Vuln / Immune, defaulting
from the monster's stat block (a qualified one like "nonmagical" is flagged),
and the total follows. Players' panels report their resistances with their
vitals, so a GM's automated monster hit halves poison against a dwarf.

## Range and reach

With a target picked, the target line says how far it is (squares counted the
5e way, edge to edge), and each attack card says whether the target is in
reach, in range, at long range (Disadvantage) or out of it. A ranged attack
with an enemy within 5 ft warns of Disadvantage; with the GM's bridge every
non-party mini counts, without it only the target. An open spell says whether
the target is within its range. Measurements follow the minis as they move.

## The GM's monsters, turn by turn

In Fights, the monster whose turn it is shows its movement (counted from its
mini, with Dash, −5 / +5 and reset). Any monster can take *Shield +5* (or any
+AC) or *Dodge* until its next turn; when its next turn starts they end. With
the bridge and an AC stat on its mini, the AC change goes onto the mini, so
players' attack rolls see it, and comes off again.

## Following turns

Every panel watches TaleSpire's turn order the whole time it's open, not just
while Fights is showing: every 3 seconds in a fight, every 6 otherwise, and at
once when TaleSpire reports a change. With the bridge, whose turn it is comes
from TaleSpire's initiative manager itself. An initiative event the panel
can't read is taken as a nudge to look again, never as "initiative ended".

The *Roll initiative* prompt is for round 1: it shows until you roll (kept on
the sheet, so a reload doesn't ask again) or your place in the order has come
round, and goes when the fight ends.

To stay light, Party and Fights don't redraw while they're hidden or when a
refresh found nothing new, and a linked mini moving only redraws Fights when
its hit points or statuses changed.

## Initiative into TaleSpire

TaleSpire's initiative is an order with no numbers. With the bridge (plugin
0.6.0), *Roll initiative* on a player's sheet sends the result to the GM's
panel, which sorts TaleSpire's order by the numbers rolled this fight
(highest first, ties to the higher Dexterity). Fights has *Roll monster
initiative* for every linked monster in one throw. Minis already in the order
without a number keep their places after. The numbers are forgotten when
initiative ends.

Linking monsters to minis: select a mini on the board and click *Link mini*
on the monster's row, and it links to that mini. Several at once: lasso the
minis and click *Link lassoed* by Combatants; a mini named like a monster's
label (Ghoul 2) goes to that monster, then by monster name, then in order.
Linking puts the monster's HP (and AC, when the campaign has an AC stat) onto
the mini; the statblock is what's run, the mini shows it.

Monsters that join later: click *Hold* on their rows. Held monsters stay out
of *Roll monster initiative*. When they arrive, click *Bring in* on one; it
and every other held monster of its kind roll and slot into TaleSpire's order
by their numbers, and whoever's turn it is stays current. Every placement
of a mini has its own id, so four ghouls from one asset are four minis; rows
show the end of that id (#a3f9) when names repeat. With nothing selected,
*Link mini* falls back to TaleSpire's picker, which has been seen handing back
the previous pick.

Monsters that share one mini get one roll and one place, because TaleSpire's
order is a list of minis; the panel says which ones it folded together. A mini
that isn't on the current board is left out and named, and the rest are still
placed (the bridge refuses the whole list otherwise).

Every step says what happened, because a roll that silently stays in chat
looks exactly like one that worked:

- **The roller.** An unlinked sheet is told its roll goes to chat only (the
  mini is what gets placed). A linked player's panel waits for the GM's panel
  to answer: *Your initiative is in TaleSpire's turn order*, or the reason it
  couldn't be placed. With no answer in five seconds, it says no GM panel
  answered.
- **The GM.** Each roll that arrives says whether it was placed, or why not
  (no bridge, no board open, the bridge's error).
- **Fights** lists this fight's rolls under *Turn order*, highest first; a
  solid chip is in TaleSpire's order, a dashed one isn't. *Place N in
  TaleSpire's order* tries again for the ones that aren't.

## Known gaps

These are deliberate omissions, not bugs to trip over later:

- **No HP write-back to minis without the bridge.** Symbiotes cannot modify the
  board. With the optional bridge plugin on the GM's machine, the GM's party and
  encounter edits do reach the minis (see §Writing to the board). A player's own
  sheet still tracks its HP in the panel only.
- **No stopPicking.** Once the picker is on, only the player can dismiss it
  (Esc or right-click). The panel says so but cannot do it for you.
- **Hit/miss needs a visible AC.** A player's client can only read stats on minis
  they own, so targeting usually reports the name without a verdict. GMs see both.
- **Monster HP reaches minis only through the bridge.** Without it, the encounter
  tracker keeps its own count, or defers to the board when the mini already has
  hit points.
- **Initiative is roll-and-tell.** The rolled number can't be pushed into TaleSpire's
  turn tracker; the API has no writer for it.
- **Only paired conditions reach the mini.** TaleSpire has no condition concept,
  so a condition shows on the board only through a status the GM has paired with
  it (see §TaleSpire statuses and conditions), and only with the bridge running
  on the GM's machine. Unpaired conditions stay in the panel. Exhaustion's level
  doesn't travel; the status just means "exhausted".
- **Linking a sheet takes over the mini's HP.** Once a sheet is linked, its HP,
  maximum and temp pool are written to the mini (with the bridge), replacing
  whatever the mini had.
- **One character sheet, 5e only.** Pathbuilder and Demiplane would each be a new
  adapter feeding the same normalized shape.
- **Feature-granted spells are filled from the SRD, not from D&D Beyond.** The
  character export names a subclass's always-prepared spells only inside the
  feature's prose — `spellListIds` is empty and they never appear in `classSpells`
  — so the panel parses the names out and looks them up in the bundled 2024 SRD.
  A granted spell that isn't in the SRD is listed by name with a note. See
  §Spells a feature grants.
- **Modifier-key rolling depends on the host.** Shift and Ctrl reach the panel in a
  browser but not always inside TaleSpire; the mode bar is the control that always
  works.
- **A staged roll can't be recalled.** The panel can stop listening, but the dice
  stay in TaleSpire's tray until you dismiss them there. No API exists for it.
- **Conditional modifiers are shown, never applied.** A restriction like "advantage
  to avoid the Poisoned condition" is displayed as a caveat rather than folded into
  a number, because folding it in would be silently wrong.
- **Concentration has no saving throws.** Taking damage should force a CON save to
  keep it; the panel can't see incoming damage, so it doesn't ask. Drop it manually.
- **Only granted effects are concentration-aware.** An effect you add for yourself and
  never grant is tracked, but a spell cast purely from the Spells tab doesn't start
  concentration — the two systems aren't linked yet.
- **Weapon effects cover ability, die, damage type and flat bonuses.** Anything odder
  than that (extra attacks, reach changes, conditional riders) isn't modelled.
- **Effects are a tracker, not a rules engine.** Nothing stops you stacking two
  copies of Shield of Faith or applying a buff that shouldn't apply — the panel
  records what you tell it.
- **Resource options are matched by name.** A feature whose options aren't named
  `Parent: Child` won't group — they surface under their own prefix instead of
  vanishing, but the pairing is textual, not structural.
- **Notes are private and local.** They're stored with the character on that machine,
  never broadcast to the party and never synced anywhere. A player on another client
  can't see them, and neither can the GM.
- **Monster spells come from the 2024 SRD, and the statblocks are 2014.** The
  bundled spell list is the one the character sheet uses, and the editions differ
  on a few spells — 2014 sleep drops creatures by hit point total, 2024 sleep is a
  save. The printed trait is always one click away on the statblock, and `✎` is
  there for where it matters.
- **A spell rolls one set of dice.** Open5e records a single `damage_roll` per
  spell, so Ice Storm arrives as its bludgeoning dice without the cold ones, and
  a spell whose text alone states its dice arrives with none. The dice field on
  `✎` is the fix, and it is why that field exists as well as the damage type.
- **Monster spells never upcast.** A statblock lists each spell under the level it
  is cast at, so there is no scaling to work out; casting one from a higher group
  means typing the bigger dice in.
- **Storage is finite, but generous.** See §Storage. A GM would need well past ten
  level-20 characters to run out; a player never will.
- **Ability score caps assume the modifiers are honest.** The 20 cap is applied and
  raised by `ability-score-maximum` bonuses, which is how Epic Boons legally reach
  26. A homebrew item that raises a score without also raising the maximum will be
  clamped — matching D&D Beyond, which does the same.
- **Rest rules are the common ones.** Hit dice regain half on a long rest; class
  features that break that rule (Warlock's Pact of the Tome variants, Durable, and
  similar) aren't special-cased.

## Verified

Against the bundled fixture (Dwarf Cleric 2 — a real export with its identities
replaced, see `dev/scrub-sample.mjs`), the normalizer computes
AC 18, HP 23, Init +0, passive perception 13, spell DC 13 / attack +5, three level-1
slots, Channel Divinity 2/2, Club `d20+4` / `1d4+2`, Shortbow `d20+2` / `1d6`.

Spell slot progressions were checked against eleven class combinations, including
the single-class versus multiclass half-caster difference: a lone Paladin 5 gets
4/2, while Paladin 5 / Cleric 1 contributes `floor(5/2)` and also gets 4/2, and a
Champion Fighter 7 gets nothing while an Eldritch Knight 7 gets 4/2.

Rolling was exercised end to end in browser dev mode, which simulates the dice tray:
an attack rolls the d20 alone and parks its damage, a natural 20 offers crit damage
at doubled dice, advantage stages two d20 groups quietly and keeps the higher, and
hit dice, rests, slot spending and upcasting all round-trip through stored play state.

Effect routing was checked per roll type: with Bless and Guidance both active, an
attack stages `d20+4` plus a `Bless 1d4` group, a skill check stages `Guidance 1d4`
instead, a saving throw gets Bless again, and Guidance keeps adding its die to later checks
until it's ended, while Bardic Inspiration suspends itself after the roll that used it.
Temp HP refuses a smaller pool, and 9 damage against 6 temp HP leaves 20/23.

A Rogue 8 / Sorcerer 8 / Warlock 4 resolves as: 12d8 (Rogue and Warlock merged) plus
8d6, twenty dice returning ten on a long rest; shared slots of 4/3/3/3/2 if the Rogue
is an Arcane Trickster or 4/3/3/2 if not; and two level-2 pact slots on a short rest,
correctly excluded from the shared pool. Arcane Trickster and Eldritch Knight are
detected from the subclass's casting ability, its `canCastSpells` flag, or its name,
because missing it costs a whole slot tier.

Multiclass hit dice were checked across five splits: pools merge by die type
(Fighter 3 / Paladin 2 is one 5d10 pool, not two), spending from one pool leaves the
others untouched, and long-rest recovery returns half the total — 5 of 10 for a
Fighter 5 / Wizard 5, 3 of 6 for a Fighter 3 / Wizard 2 / Rogue 1, and a minimum of
one for a level-1 character.

Every Spellcasting trait in the bundled SRD was parsed and checked: 39 of 39
traits produce groups, and all 347 spell entries in them resolve against the
bundled spell list — slot casters (Mage, Lich, Archmage), innate casters
(Couatl, Pit Fiend, Drow), the single-spell form (Dust Mephit, Magma Mephit,
whose save DC sits in brackets where the name ends), and the two-trait case
(Green Hag, which has an innate list and a coven list). In the panel, a Mage's
fire bolt scales to `2d10` at its stated 9th caster level, fireball rolls `8d6`
against DC 14, casting it spends a third-level slot and the pips follow, and
reskinning it to `10d6` cold changes the button, the roll that reaches the tray
and nothing else on the statblock. Across a reload, a two-Mage encounter kept the
reskin on both mages and the spent slots on only the one that spent them.

Healing, action dice and free casts were checked against a live Twilight Domain cleric
export re-derived through the normalizer: Healing Word heals `2d4+3` and upcasts to
`4d4+3`, Twilight Sanctuary offers `1d6+3` at cleric 3 where it previously offered no
roll at all and printed `1d6{{classlevel#signed}}` in its rules text, Divine Spark still
resolves its capped scaling expression to `1d8+3`, and Goodberry spends its one free
cast, falls back to an L1 slot, and gets the cast back on a long rest. Notes round-trip
through storage across a reload, including an in-place edit and a delete.

Weapon effects were checked both ways: Shillelagh on a Club rebuilds it as
`1d8+3 / +5` from Wisdom while leaving the Shortbow untouched, and a sheet saved by an
earlier version — carrying only `damageRoll: "1d4+2"` with no breakdown — recovers the
same result instead of producing `NaN`.

Effect passing was exercised through a sync loopback in dev mode: granting Bless to two
players records `Kree …, Gronk chat`, an inbound acknowledgement flips it to `Kree ✓`,
an inbound grant raises an Accept/Decline card, and granting a second concentration
effect drops Bless from the list and broadcasts a revoke.
