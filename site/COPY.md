# Shutta site: the story and the words

Shutta is free and open source (AGPL-3.0, https://github.com/marcomargittai/shutta). No paid plan. The site also shows who made it: Marco Margittai.

## Round 5 (17 Dec 2026): "Your board is your film"

The app moved past the old story (take films apart, then make your own). Its core now is that board and cut are one: a section on the board plays as a film with the timeline under it, the living pen sends marks to Claude, cards make the next card through wires. The homepage was rebuilt around that. The old 4-step story (paste, shots, make, cut) and the "One app" and "Time" sections are gone; breaking films down is one section further down.

**Look:** the page is drawn like the app's board after ElevenLabs Flows: the dotted ground (#0f0f10) to the edges, the top bar as two floating blurred groups (logo left; GitHub and the button right), media in rounded sections. Greys only, colour from the footage. Styles in `assets/home.css`, motion in `assets/home.js`; the other pages keep `assets/site.css`.

**Visuals, a mix:** real captures of the app (dark theme, demo board "Night ride" made from the site's own Mixkit clips, never Marco's own boards) plus small coded animations. See media/ASSETS.md section 5.

**Hero**
- Eyebrow: Free · Open source, for Mac
- Headline (round 6, 17 Dec 2026, replaces "Your board is your film.", which read as an ad): **Figma, ElevenLabs and CapCut in one board.** The three apps people know, in the order you work: collect, make, cut. "Board", not "app".
- Subline: Collect shots and references, make what's missing with AI, and cut it into a film on a timeline.
- The one button and the trust row, as before.
- Under it: a coded scene, not a recording (home.js, .hs), in four stages with tabs that jump to any stage, the open one filling as its stage plays: Paste a link (links from everywhere flick through the field, each lighting its chip: Pinterest, Cosmos, Instagram, TikTok, LinkedIn, X, Vimeo, your files, then YouTube; the film it found, "Finding the cuts") / Every shot and sound (cuts found along the film, the shots fly into the Night ride section, the sound splits into voice, music and effects, "A hit on every cut") / Double-click: it plays (the section becomes the playing film, its shots fly into a timeline) / Esc: back to the board. The real recordings stay in the sections below.
- Step 2 runs its whole length: the cuts found one by one, the film splits into 8 shots, they land on the board, the sound splits into voice, then music, then effects, a hit lights on every cut, then a playhead runs through the sound and lights each shot as it passes. A caption under the scene names the step as it happens: Paste a link from anywhere / Shutta finds the film / It finds every cut / 8 shots / Every shot lands on your board / The sound splits into voice, music and effects / A sound hit on every cut / Double-click the section / It plays as a film, the shots become the timeline / Esc: the shots go back to the board.

**One canvas** ("From the first idea to the final cut, in one place.")
1. Collect everything for one film. (board still, full width)
2. Double-click a section. It plays. (edit mode still, full width)
3. Draw what you want. Claude does it. (pen recording: the pen circles a shot, "Make this one at dusk, rain on the road", Run)

**Make the shots you are missing.** Coded: a shot card and a Prompt card wire into a made Picture (GPT Image 2), which wires into a Clip (Kling 3.0 Pro, 5 s) as its start frame; role tags on the wires; the made cards shimmer then fill; the clip plays real footage. Four boxes: Pictures, Clips, Sound, Your keys.

**Fix a picture without leaving the board.** Picture editor still.

**Take any film apart.** Coded: the film strip, a scan finds the cuts, Voice/Music/Effects lanes, four shot cards with length and a line each.

**A real editor underneath.** Six tiles: Layers and keyframes, Captions from the words, Isolate a sound, Reframe to 9:16, Review, Skills.

**Yours, on your Mac.** Your files stay here / Your own Claude / Exports on your Mac.

Then, kept: Free and open source, Support, About (last paragraph now says "one canvas where the board is the film"), FAQ (the "Do I need Claude" answer says the pen and the chat need Claude), and the close "Start your first film."

---

## Before round 5 (kept for the record)

## Hero

**Eyebrow:** Free · Open source, for Mac (links to support.html)

**Headline:** Take any film apart. Make your own.

**Subline:** Paste any film or ad. Get every shot as a prompt and the sound split into voice, music and effects. Make your own shots with AI and cut the film with Claude. Free and open source, on your Mac.

### Headline options (5), and the angle each takes

| # | Headline | Subline | Angle |
|---|---|---|---|
| 1 (picked) | Take any film apart. Make your own. | Paste any film or ad. Get every shot as a prompt and the sound split into voice, music and effects. Make your own shots with AI and cut the film with Claude. Free and open source, on your Mac. | The whole loop in two verbs: take apart (study), make (create). Short, concrete, the reader is the maker. |
| 2 | Every film is a lesson. Shutta makes it a starting point. | Break any film or ad into prompts and sound layers, then remake it shot by shot and cut it with Claude. | Learning angle; strong for people who study ads, but longer and more abstract. |
| 3 | From someone's film to yours. | Every shot as a prompt, the sound in voice, music and effects, new shots with AI, the cut with Claude. All on your Mac. | Transformation angle; elegant, but "someone's film" hints at copying. |
| 4 | See how any film is made. Then make yours. | Shutta takes a film apart into shots and sound, helps you make your own shots, and cuts the film with Claude. Free, on your Mac. | Curiosity angle; clear, slightly weaker verb than "take apart". |
| 5 | Break it down. Make it new. Cut it with Claude. | Paste any film or ad; every shot comes back as a prompt and the sound in three layers. Free and open source, for Mac. | Three-beat rhythm that names each step; reads like a slogan, a little generic without the word "film". |

Why 1: it covers analysis and making in seven words, it is concrete (a film, apart, your own), and the subline fills in the how (prompts, sound split, AI shots, Claude) plus free and local.

**One call to action, everywhere (nav top right, hero, closing, Install page):** one pill, "Copy prompt", with the marks of Claude, Codex and Cursor overlapping on its left (each on a small disc), so it reads as the same prompt for every agent. No dropdown, no "for Claude". A click copies the install prompt; the label turns to "Copied. Paste it into your agent" ("Copied" in the nav) for 4 s. In the nav group (12 px corners, 5 px padding) the button and GitHub link have 7 px corners so the curves nest.

- The prompt, exact (only in `INSTALL_PROMPT`, assets/site.js): `Install Shutta on this Mac by following https://github.com/marcomargittai/shutta/blob/main/INSTALL-AGENT.md`
- There is no app download. Install is only through the prompt (the code is on GitHub). download.html is now a short "Install Shutta" page with the same button; `site/llms.txt` points agents to INSTALL-AGENT.md.
- The product story peeks under the button in the first viewport (desktop and phone).

5-second test: what (take any film apart, make your own), who (people who make films and ads: the subline names films and ads), free (eyebrow and subline), what to do (one button).

## Round 4 changes

- **Top bar:** logo left; right: "Star on GitHub" (outlined pill with the GitHub mark, opens the repo in a new tab; shows the live count, e.g. "1.2k stars", only when the GitHub API answers and the count is 50 or more) and the CTA, labelled just "Copy prompt" there. No other nav links (Open source stays in the footer).
- **Phone:** logo and a burger. The menu slides in from the right over a dimmed, blurred page (after storyflow.so) and holds the GitHub button and the full-width CTA.
- **CTA dropdown:** Claude (default), Cursor, Codex. Same prompt for all three.
- **Trust row** right under the hero button, in the tools' own colours: Claude (orange mark), Pinterest (red), ElevenLabs, Higgsfield (its lime icon), Cosmos, Cursor. The old "Works with" section is gone.
- **Story tabs:** number and title only, lower. Phone: every step plays as it scrolls in; a tap (or the replay icon) plays it again.
- **Page load:** eyebrow, headline, subline, button, trust row and the story blur, rise and settle in a short stagger (1 s each, 140 ms apart, after flask.do). Off for reduced motion.
- **No dots through small things:** the badge, buttons, tabs and chips have solid backgrounds.
- **New section "One app"** (after the story):
  - Label: One app. Headline: **Figma, CapCut and ElevenLabs Flows, in one. Open source.** Line: "A canvas for the whole film, a timeline to cut it, and node flows to make what is missing. In one app on your Mac."
  - Three cards: **A canvas** (Every reference, shot and note for one film on one board.), **A timeline** (Cut picture and sound in layers, with captions and looks.), **Node flows** (Prompt to image to video, and a voice, wired together.).
  - **Connect your tools** / "Shutta plugs into the tools you already use.": Claude (Edits the cut, fills in shot notes), Cursor and Codex (Installs it, works on your boards), Higgsfield (Images and clips), ElevenLabs (Voices, sounds and music), Pinterest (References onto the board), Cosmos (More like this, from any shot).

## The 4-step story (right under the hero)

Desktop: one window with four tabs (it starts in the first viewport, under the button), steps advance on their own while on screen; a click jumps. Phone (720 px and under): no tabs, the four steps stack as cards, each plays once as it scrolls in.

| Step | Tab label | Small line | What the visual shows |
|---|---|---|---|
| 1 | Paste a link | Any film or ad | The link field cycles through real-looking links: YouTube, Vimeo, Instagram, TikTok, X, then a dropped file (night-ride-final.mov, the key says "Drop"). A row of the names lights up with each. The film's card shows its source and "Finding the cuts". |
| 2 | Get every shot | With its prompt and sound | A scanline marks every cut on the strip; shot cards fall out, each with frame, length and prompt. Then one mixed waveform ("Sound") splits into three labelled layers, Voice, Music and Effects; the cut lines run across them and "A hit on every cut" marks the Effects hits. |
| 3 | Make your own | Higgsfield, ElevenLabs | A node canvas (dotted, rounded nodes, ports, curved wires with flowing dashes): Shot 5 (frame and prompt) to Prompt (text with @sunglasses, a caret) to Higgsfield Image to Higgsfield Video, and Prompt to ElevenLabs Voice. Each output fills in after a shimmer. |
| 4 | Cut your film | In the Studio | The Studio: the film plays above a timeline with Picture, Voice, Music and Effects; the playhead follows the film. |

With reduced motion nothing moves; every step shows its finished state.

## Sections after it (one claim each)

- One app: see Round 4 above.
- Board: Everything for one film, on one board.
- Make: Make the shots you are missing.
- Studio: Cut it in the Studio.
- Claude, on your Mac: **Claude edits the film itself.** "Ask in plain words. Claude changes the cut by code, and every change is one step you can undo." Points: Runs on your Mac. Your footage never leaves it. / One plain file per project in ~/Documents/Shutta. / Uses the Claude account you already have. The mock: "Cut on the drum hits." in the chat, four ops lines (`{ "op": "trim" ... }`, `{ "op": "move" ... }`) light up under `studio/night-ride.json` "on this Mac", the clips slide onto the drum hits, Claude answers. (Says "footage", not "files": what you ask about does go to Claude.)
- Review: Keep the good parts.
- Tiles: Sound study, More like this, Your pins, Claude or Cursor.
- Time: Hours of busywork, gone. Rough times, labelled as such: Break a 30 second ad into shots (about 2 hrs by hand, about 30 s with Shutta); Write a prompt for every shot (about 1 hr, about 30 s); Split voice, music and effects (about 1 hr, about 30 s); Captions from the words (about 45 min, about 10 s); Move the cuts onto the drum hits (about 30 min, about 20 s). Note: "Rough times. They depend on the film, its length and your Mac. Prompts and the sound split come with the breakdown."
- Open source: **Free and open source.** "Every feature, no account, no paid plan. The code is on GitHub under AGPL-3.0: read it, change it, build it yourself." Button: Star on GitHub. Beside it, **Support Shutta**: "Shutta is made by one person. If it saves you time, chip in what you like. You pick the amount; cards and Apple Pay work." Button "Support Shutta" (DONATE_URL), link "Or sponsor on GitHub" (SPONSORS_URL).
- About: Why I built Shutta (below).
- FAQ: Is it really free, How do I install it, Which Macs, Which links, Do I need Claude/Higgsfield/ElevenLabs, Where does my work live, Offline.
- Close: Take your first film apart. "Free and open source. Copy the prompt, your agent does the rest." The one button.

## Why I built Shutta (DRAFT: Marco, rewrite this in your own words)

> I run Tunnelvision, my own glasses brand. I make its films and ads, and car care films for Sunday Garage.
>
> For every film I collected references, shot ideas and notes about the sound, and they ended up spread across too many apps and folders. When I wanted to know how a great ad was built, I took it apart by hand, shot by shot.
>
> So I built one canvas where a film can be taken apart and remade, with Claude working alongside me. It is the tool I wanted, and now it is yours too.

Then his signature, written in as the section comes into view, and "Marco Margittai, Founder of Tunnelvision, creator of Shutta", then his LinkedIn, Instagram and X as icon buttons (also small in every footer; URLs in `LINKEDIN_URL`, `INSTAGRAM_URL`, `X_URL` in assets/site.js; marks from simple-icons in assets/logos/*-white.svg).

- Photo: `site/assets/marco.jpg`. If it is ever missing, a grey "MM" placeholder shows; nothing breaks.
- Signature: `assets/signature.svg` is Marco's real ink, traced from `assets/signature-src.webp` with potrace. Eight pen strokes in a mask follow the writing order (the left loop and the long rise, down the first tall stroke, the small loop and up the second tall stroke, down it, the short stroke and the u, the stem, then the long loop and the cross stroke last), each at its own speed, about 4.6 s in all. Reduced motion or no JavaScript: it shows finished. `signature-src.webp` is the source only: do not deploy it.

## Support page (support.html; pricing.html redirects there)

Nav says "Open source". Free and open source, Star on GitHub, what AGPL means in four plain lines, Support Shutta (DONATE_URL, SPONSORS_URL), FAQ (no paid version, what you pay Claude/Higgsfield/ElevenLabs, what a donation pays for, bugs on GitHub).

## Links still to fill in (assets/site.js, top)

- `DONATE_URL`: the Stripe payment link where people choose the amount (Apple Pay and cards). Now `https://DONATE_URL_PLACEHOLDER`.
- `SPONSORS_URL`: GitHub Sponsors. Now `https://SPONSORS_URL_PLACEHOLDER`.
- privacy.html: `PRIVACY_EMAIL_PLACEHOLDER`. terms.html: still a placeholder.

## Rules kept

No em dashes. No team or collaboration claims on the site for now (Shutta is shown as a one-person tool). No testimonials or customer logos until there are real ones. No numbers beyond the labelled rough times. Shutta's neutral greys; colour only comes from the footage. No pink. Fast: no frameworks, no fonts to load, films load only near the screen, phones get a 0.55 MB copy of the film (media/film-sm.mp4).
