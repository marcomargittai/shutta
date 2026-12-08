# Making images and clips in Shutta

How generation works in the board, from first principles. Draft for review.

## What it is for

You make 10 to 30 second ads, shot by shot. For each shot (a block) you need one great image or clip that:
- matches the story beat and the timing,
- looks like the brand (light, colour, grain),
- uses the same assets every time (the kit, the mitt, the car, the logo lights),
- and is found fast: few words from you, few clicks, cheap retries.

Today you describe what you want to Claude in a separate chat, Claude writes a prompt, you paste it into ElevenLabs or Higgsfield, get 4 versions, download the one you like, drop it on the board, and repeat. Every hop loses context: Claude cannot see the board, the generator cannot see the brand, the board cannot see what made a picture.

## The idea in one line

The board already holds the context (the block, its note, its references, the brand assets, earlier takes). So generation happens **in the block**, Claude writes the prompts **from that context**, and results land **next to the prompt that made them**. You talk (or type), point at things, and pick.

## The pieces

1. **Prompt card** (the existing generate card, upgraded). Holds the prompt, the model, its settings (aspect ratio, resolution, quality, duration, audio, number of takes) and its references (wired items and @names). Its takes sit in a row beside it. A take remembers the exact prompt, model and settings that made it, even after the card changes.

2. **Composer**: one bar at the bottom of the screen (press `/` or click the sparkle in the toolbar). It always says what it acts on, from the selection:
   - a block or section: "In 7. The wash"
   - a prompt card: "Card in 7. The wash"
   - one take: "From take 2" (edits and variations of that picture)
   - several pictures: "Using 3 pictures" (combine them)
   - nothing: "New block"
   The bar shows the references it will use as small thumbnails (the selection, the card's wires, every @name), a model chip, a settings chip (only the settings this model has), and the number of takes. Typing `@` picks an asset. A mic button (or holding `⌥ Space`) records; local Whisper turns speech into text.

3. **Two ways to send**, one bar:
   - **Ask Claude** (Enter): you say what you want in plain words. Claude reads the board context (and can look at the actual pictures), writes or revises the prompt, picks a model and settings if you left them on Auto, and puts a draft card in the block. With "Run right away" on (default), it runs at once; off, the draft waits for your ⌘Enter.
   - **Run** (⌘Enter): runs the card as it is, no Claude involved. For when you edited the prompt yourself.

4. **Claude panel** (right side, next to the details panel): the conversation for this project, so you can scroll back, see what Claude changed (the old and new prompt), and reply. It is the history; the board is the result. Claude runs on your own Claude account through the Claude Code that ships with the Claude app.

5. **Results land in place.** A run of 4 takes appears at once as 4 placeholders beside the card, each filling in when ready (a quiet shimmer while waiting). Failed takes say why (moderated, timeout) and cost nothing. Takes are grouped per run, newest first.

6. **Iterate by pointing.** Select a take and say "warmer light, lose the badge": Claude makes an edit card that uses that take as the reference (the generator reuses its own result, no upload), and new takes land beside it with a line back to their parent. Select a take and say "make it move": a video card with the take as the start frame. Select two pictures and say "the mitt from this one on that car": a combine card. The star on a take picks it for the film strip.

7. **Engine.** The board calls ElevenLabs' image and video API directly with the user's API key (its own macOS Keychain item, "Film Board ElevenLabs", read through Apple's `security` tool so the app never asks for a password): one request per take, local pictures sent inline, takes reused by generation id, results downloaded into the data folder. Claude never needs the key; it only writes cards. Whisper runs locally.

## Why this shape

- **Sections are the canvas of a generator.** Higgsfield and ElevenLabs keep results in a history feed; a feed has no idea which shot a picture is for. Our blocks do, so results land where they belong and the film strip updates.
- **Chat and cards are one flow, not two modes.** Talk when you know the intent but not the words; edit the card when you know the words. Both end in the same card, so nothing is lost when you switch.
- **The prompt is always visible and editable before money is spent**, unless you chose auto-run.
- **Context is free.** Claude gets the block note, the beat, the seconds, the brand world note, the asset names and pictures, the earlier prompts and which takes were liked or skipped and why. the user never repeats himself.

## What the reviews changed

Two review agents (one product, one engineering) went through this. What changed because of them:

- **Iterating stays on the card.** A new run of the same card is a new row of takes below the last one; earlier takes never move. A new card is for a new direction (Claude makes one when you edit a take, or when you ask for something different).
- **One bar, two clear texts.** The card's prompt sits in the bar as its own line, editable in place (⌘Enter runs it as written). The box below is what you say to Claude (Enter). Without Claude connected, Enter runs your words as the prompt.
- **What runs by itself.** With "Run right away" on, Claude's image cards run at once; video cards always wait for ⌘Enter, since they cost more and the motion deserves a look. Claude only proposes; the board decides what runs.
- **Takes say where they stand.** Starting, making (with seconds), done, or failed with the reason, Try again and Fix with Claude. Failed takes are not charged by ElevenLabs.
- **Looking at takes.** Space opens a take full screen (arrows step through the card's takes, P picks it for the film, L likes); with two selected, Space compares them with a divider.
- **Safety.** Claude in the board can only read: no editing, no commands, none of the user's other connected services. The ElevenLabs key is checked, stored encrypted outside the data folder, and never reaches Claude. The local server refuses requests that do not come from the board's own window. Runs are never retried automatically, so nothing is charged twice.

Credits: the API has no price list or estimate, so the board learns prices. It reads the balance before a run and after its versions finish, and keeps the price per version for that model and those settings (only from runs that were alone). The chat box shows the credits left and, once known, "≈ N" for the next run.

Not possible yet: a price before the first run with a setting, and cancelling a take once ElevenLabs has started it (no cancel in the API).

## Where it lives

- `src/Composer.tsx` the bar; `src/Chat.tsx` the conversation; `src/Viewer.tsx` looking and comparing; `src/make.ts` running cards, laying out takes, the context Claude gets, reading Claude's cards; `src/models.json` every image and video model with its settings (from ElevenLabs' own model schemas).
- `electron/generate.mjs` the ElevenLabs calls and the key; `electron/agent.mjs` Claude Code per message; `electron/agent-prompt.md` what Claude is told.
