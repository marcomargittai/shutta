# Board as film, 11 Dec 2026

Marco's direction: the board feels like Figma. A film's section is the film; its frames are its shots, and they move. Board and timeline are one thing, and both feel live.

## The model

- One film section is one cut: the cut you get when you double-click it (`studio/<board>/<whole film id>.json`).
- The big whole-film player is not drawn on the board (like the sound line); its data stays for the Studio and Claude.
- A film section's shots sit in auto layout: a wrap grid in cut order, fixed shot size, even gaps. Resize the section and they reflow live. A button in the section's bar turns it off (then you place them freely).
- Take a shot out of a film section: Shutta asks first, then the shot leaves that cut too.
- Move a shot inside the section: the cut's order changes with it. Drop a shot in from elsewhere: it goes into the cut there.
- Change the cut in the Studio: the section follows (order, shots added).
- Click a shot: shots like it from Cosmos come first; the notes (beat, camera, light, sound) are folded away under "Notes for Claude".

## Stories (now)

1. I want the board to show shots, not a big player. Hidden, not deleted.
2. Double-click a film section to open its timeline.
3. Shots in auto layout; resizing reflows them live.
4. Turn auto layout off and place shots freely.
5. Drag a shot out of a film: "Take Shot 4 out of the film?" Yes removes it from the cut.
6. Reorder shots on the board to change the cut.
7. Drop a shot from another film into a film: it joins the cut where dropped, with its own sound.
8. Studio changes show on the board.
9. Click a shot and see shots like it at once (Cosmos), notes folded.
10. Smooth with 40+ moving shots.

## Next

- Duplicate a shot (a second clip of it), duplicate a whole film (a new cut section).
- Drag a Cosmos result straight into a film.
- "New film": an empty film section; everything dropped in is the cut, in order.
- See where a shot is used ("in 2 films").
- Deleting a film section asks about its cut.
- Claude builds a film on the board: a new section appears and fills shot by shot.
- One undo across board and timeline.

## Later

- Compare two films side by side, shot for shot.
- Group a film's shots by story beat.
- Phone: each film as a list of moving shots, like and comment, shortlist from Cosmos.

## Risks

- Order: with auto layout on, the cut decides where shots sit. With it off, position is free.
- A shot on the board is placed by where its centre is, so the layout never puts a shot outside its section.
- Shots from many films in one cut: a card for a shot of another film is a copy of that film's shot card.

## Built on 2026-12-11

- The whole-film player and the sound are hidden on the board; a film's section shows its shots as frames in auto layout (toggle in the selection bar, live reflow on resize, the film's order restored when it is turned back on).
- Double-click anywhere in a film's section opens its timeline.
- Board to timeline: reorder cards (order op), drop a shot from another film in (added), drag a shot out or delete it (asks first, leaves the cut), undo follows. Changes show as BOARD in the Studio's Changes.
- Timeline to board: the cards follow the cut's order; a clip from a shot with a card elsewhere brings a copy; shots no longer in the cut are dimmed at the end.
- Shot panel: Cosmos "More like this" first, notes folded under "Notes · for Claude".

## Still open

- Many animated shots at once: cap live videos and stop animating when zoomed out.
- Dragging a Cosmos result straight into a film's section.
- "New film" as an empty section that fills as you add shots.
- Image search in Cosmos (needs their API; seeds are words from the notes for now).
