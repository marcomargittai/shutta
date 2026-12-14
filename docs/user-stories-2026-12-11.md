# Shutta user stories, 11 Dec 2026

How we judge the app: small, concrete things a person wants to do, and whether the way to do them is the shortest and friendliest one. Each was tried in the app (hidden dev copy, test data).

## Board to timeline

| I want to | How it works now | State |
|---|---|---|
| Open a film's timeline | Double-click the film on the board | Works |
| Open the timeline on the shot I'm looking at | Double-click the shot card: the timeline opens with that shot selected, playhead on it, zoomed in | Fixed today (it opened the whole film) |
| Play the timeline with Space | Space plays only the timeline, never a board video behind it; starting the timeline quiets any board film | Fixed today (Space hit both) |
| Work without the board slowing things down | Full size is edge to edge; the board under it stops drawing and its films pause | Fixed today (it was a pop-up with the board alive behind) |
| Take a shot out of the Studio onto the board | Drag it up to the top edge ("Up here for the board"); the Studio steps aside; drop it; you stay on the board | Fixed today (you had to hit the small Board tab, and the Studio jumped back after the drop) |
| Get back to the Studio from the board | Click its tab in the dock, or the Board tab again | Works |
| A clean board | Sound lines are gone from the board (sound lives in the Studio, its data still feeds Claude) | Fixed today |

## Editing

| I want to | How it works now | State |
|---|---|---|
| Move a shot without its sound | Linked sound switch in the toolbar (chain icon), or U. Off: every clip moves on its own | Fixed today (sound always came along) |
| Not stack clips on top of each other | A clip dropped onto another clip goes to a new layer next to it (above for pictures, below for sound) | Fixed today (clips overlapped) |
| Start a film from shots across many references | Select shots on the board (any films), right-click, "Start a film from these": a new timeline, shots in board reading order, each with its own sound | New today |
| Tell Claude the story and watch it build | Claude starts a new cut (clear, name, one add per shot), the Studio opens it as a tab by itself, every later change is live and undoable | New today (needs a signed-in Claude) |
| Know what I'm looking at with nothing selected | The right panel says the cut's length, shots and how many films; breakdown steps only while a breakdown runs | Fixed today (it showed the first film's breakdown) |

## Finding more

| I want to | How it works now | State |
|---|---|---|
| Find shots like one I love | Right-click a shot or picture (board or Studio clip), or the More like this button in Details: a Cosmos panel with films or pictures like it, hover to play | New today |
| Go deeper from a result | "More like this" on any result; the trail at the top steps back | New today |
| Keep the ones I want | Click to pick (numbered), Bring to the board: they land in one section of their own ("From Cosmos: like Shot 7"), and the board shows them | New today |
| Let Claude choose the best | "Ask Claude for the best like this" (the old way, Claude looks and picks) | Works |

## Fixed in the second round

- Long Cosmos films come in as their first 30 seconds (about 2 s instead of the whole download); the card says "The first 30 s of 54 s".
- A new film (by hand or by Claude) shows only the sound lanes its shots brought: no empty "Film sound" lane.
- Esc on the board brings the Studio back when it has stepped aside (a menu or the Cosmos panel on the board still takes Esc first).

## Next stories to try

- Writing the narrative first (words, then shots that fit), a shortlist page per film idea, comparing two cuts side by side.
- Claude making a film end to end, once the Claude sign-in is fresh (the commands it uses are tested).
