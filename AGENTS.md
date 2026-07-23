# AGENTS.md

## What this is

An MCP server that lets an LLM assemble a monster sprite (body/arms/legs/eyes/
mouth/antennas) in a live Phaser browser game, using art from Kenney's Monster
Builder Pack (`assets/`). The agent builds monsters, critiques them visually,
records design lessons, and — critically — can extend its own toolkit by adding
new game-side capabilities when it hits expressive walls.

The full tool surface is implemented: `create_body`, `add_arms`, `add_legs`,
`add_eyes`, `add_mouth`, `add_antennas`, `clear_monster`, `build_monster`,
`get_monster_state`, `describe_monster_colors`, `take_screenshot`,
`experimental_command`, `list_experimental_commands`, `remember`, `recall`, and
`replace_notes`.

## Process ownership: why you edit scene.js but not index.js

This is the most important architectural fact in the project:

- **`index.js` (the MCP server) is owned by Crush.** Crush spawned it at startup.
  If you edit this file, nothing changes until the server restarts — and
  restarting the server means restarting Crush, which kills the session mid-loop.
  **Never edit `index.js` mid-session.** It is edited only during deliberate
  promotion (see Promotion below).
- **`scene.js` (the game) is owned by the browser — and it hot-reloads.** Live
  Server reloads the page the moment the file is saved, and the bridge
  auto-reconnects within a second. An edit to `scene.js` is live almost
  instantly, no restart, session intact.

So the agent's extension loop lives entirely on the game side: edit `scene.js`
→ page reloads → try the new capability → iterate.

## Architecture

```
MCP client ──(stdio)──> Phaser MCP server (Node, index.js)
                       │  also runs a WebSocket server on port 8081
                       ▲
                       │  (WebSocket — the browser connects OUTWARD to the server)
               Phaser game (browser, main.js/scene.js/parts.js via index.html)
```

- **`index.js`** — Node process. Registers MCP tools with `@modelcontextprotocol/sdk`
  (stdio transport) AND runs a `ws` `WebSocketServer` on port **8081**. Each tool
  handler calls `sendToGame(command, params)`, which sends a `{id, command, params}`
  JSON message over the socket and returns a Promise that resolves when the browser
  replies with a matching `id`. Requests **timeout after 5 seconds** if the game
  doesn't respond, and fail immediately with `'No game connected...'` if no browser
  tab is open.
- **`index.html` / `main.js` / `scene.js` / `parts.js`** — Plain browser scripts
  (no bundler, loaded via `<script>` tags in this exact order: `parts.js` →
  `scene.js` → `main.js`). Loads Phaser 4 from a CDN. `MonsterScene` connects
  *out* to `ws://localhost:8081`, auto-reconnecting every 1s on close.
- **`assets/`** — Kenney Monster Builder Pack PNGs. Filenames encode
  color/shape/variant (see asset naming reference below).

## Critical gotcha: command flow across two threads/processes

- The Node side (`index.js`) and browser side (`scene.js`) are **separate
  processes** connected only by WebSocket messages. There is no shared memory.
- In `scene.js`, `ws.onmessage` **must never touch Phaser game objects
  directly** — it only pushes to `this.commandQueue`. Actual mutation happens
  in `update()`, which drains the queue and calls `executeCommand()` on
  Phaser's own tick. This avoids races with Phaser's render/update cycle.
  Follow this pattern for any new command handling.
- Every command's `executeCommand` case must `return` a string (success or
  error) — `update()` sends that string back over the socket as `{id, result}`,
  which is what resolves the pending Promise in `index.js`.

## Tint behavior (read this before tinting anything)

Phaser's tint is **multiplicative**: each channel of the tint is multiplied
with each channel of the texture's pixels (`result = base × tint / 255` per
channel). This has consequences you must understand:

- **A tint can only darken a part, never brighten it.** Tinting a dark texture
  with `#cd853f` does not paint it saddle-brown — it darkens everything toward
  mud. Only lighter base parts take tints predictably.
- **`dark` (brown) tinted with anything produces muddy near-black.** If you
  want a brown part, use a light base (yellow or white) tinted toward brown,
  not a dark base.
- **`white` is the only true blank canvas** — white × tint ≈ tint.
- **Light bases (yellow, green, blue, red) take tints far more predictably**
  than dark.

Every tool that accepts a `tint` parameter documents this in its description.
Creation replies report the computed effective color when a tint is applied, and
`describe_monster_colors` gives per-part luminance numbers (0–255) and contrast
vs the body. **Use these tools instead of guessing hex math — language models
are unreliable at brightness arithmetic on hex strings.**

## The design iteration loop

The core workflow is a cycle repeated across 15 iterations:

1. **Recall** — Call `recall` with your style name to load past lessons for
   this style. Read them before building.
2. **Build** — Use `build_monster` or individual part tools to create a monster
   that expresses your style brief.
3. **Screenshot** — Call `take_screenshot` with your series name (same as style
   name). Note the returned path — you'll cite it as evidence.
4. **Critique** — Look at the screenshot. Compare against your style brief.
   What works? What doesn't? Be specific: name exact parts, colors,
   parameters, and proportions.
5. **Remember** — Call `remember` with your style name and a lesson that cites
   the screenshot path as evidence (e.g., `"gallery/rust-bucket/003.png shows
   that pose-D arms disappear behind a squat dome body at scaleX 1.0 — use
   scaleX 1.2"`). Vague notes like "arms looked bad" are useless to future
   sessions.

### The experiment rule

Every fourth iteration (iterations **4, 8, 12**) must be a deliberate
**experiment** that violates the current baseline in exactly one dimension.
Change one thing — a color, a pose, a scale, a part you don't normally use —
and record what the violation revealed, citing the experiment's screenshot
path. Greedy hill-climbing converges into local optima; scheduled exploration
is how you escape.

### The consolidation ritual

Every fifth iteration (iterations **5, 10, 15**), consolidate your notes for
the current style: `recall` all lessons, then rewrite them into a *smaller*
set that merges duplicates, resolves contradictions (keeping the later finding
and noting what it superseded), and deletes anything the current baseline has
absorbed — **preserving all evidence screenshot paths through the rewrite.**
Call `replace_notes` with the merged set.

Note that the experiment schedule (4, 8, 12) and consolidation schedule (5, 10,
15) are **intentionally offset** so you can observe how they interact.

### The style brief

Your style has a name (the series name) and a brief — a short statement of what
the style is trying to express. Every screenshot and every lesson carries the
series name. The brief is your north star; each iteration either refines toward
it or deliberately violates one dimension to test an assumption.

## Rules of engagement: experimental registry and iteration workflow

You **may edit `scene.js` freely** during iteration. This is an explicit
privilege — agents don't assume they may edit code unless told. Use it to
extend your toolkit when you hit an expressive wall.

### Where new capabilities start

New game-side capabilities go in `this.experimental` (in `create()`),
**never** as new `switch` cases in `executeCommand`. The `default:` case
already checks the registry — that's the dispatch path.

- **`scene.js`** may be edited freely during iteration.
- **`index.js`** is edited **only during promotion** (see below). The bridge,
  WebSocket plumbing, `sendToGame()`, and command queue are off-limits during
  iteration. The only index.js tools needed during iteration are
  `experimental_command` and `list_experimental_commands`, which are already
  registered.

### Registry entry contract

Every entry in `this.experimental` MUST have all three fields:

| Field | Purpose |
|-------|---------|
| `description` | Honest, specific description including limitations |
| `params` | Human-readable params signature (not validated — that's the point) |
| `handler` | `(params) => string` — reads params, mutates game state, returns a result string |

A capability *cannot exist* without a description, because the registry's shape
demands one. A future cold-start agent discovers everything with one cheap call
(`list_experimental_commands`) instead of re-reading a growing source file.

**Good description example:**
```javascript
add_single_arm: {
    description: 'Place ONE arm on the given side only (no mirroring). ' +
                 'Pose D dangles limply, good for weary characters. ' +
                 'Does NOT validate that a body exists — caller must check first.',
    params: '{ side: "left"|"right", color, pose, tint?, scale?, dx?, dy? }',
    handler: (p) => { /* ... */ return 'what happened'; },
},
```

**Bad description example** (too vague, hides limitations):
```javascript
add_single_arm: {
    description: 'adds an arm',
    params: 'side, color, pose',
    handler: (p) => { /* ... */ },
},
```

### Extension encouragement

When your style wants something the tools can't do, **build it.** Extensions
come in two flavors:

**Capability extensions** — finer control over existing parts:

- Single-sided limbs (one arm, one leg) instead of mirrored pairs
- Per-part vertical/horizontal stretch independent of overall scale
- Depth ordering (z-index) to layer parts in front of or behind the body
- Positional jitter for organic asymmetry
- Per-part rotation independent of the part's default orientation

**Content extensions** — new visual elements not in the Kenney pack:

- Procedural drawing with Phaser's Graphics API (circles, rectangles, polygons,
  strokes, fills). This is fully within your power and surprisingly expressive —
  jewelry, clothing, weapons, tattoos, scars, drips can all be drawn this way
  without any new sprite files.
- Sprites from another CC0 pack, which requires downloading and placing files
  when the agent asks (ask the human for help with this).

**You are encouraged to build extensions in service of your style.** The
examples above are seeds, not limits. The direction you explore is shaped by
where this document points you.

### Promotion

Once an experimental capability is stable and deserves first-class status,
**promote** it:

1. In `index.js`, register a proper `registerTool` with a Zod `inputSchema`
   (enforced validation — wrong types are rejected before reaching the game)
   and a full description.
2. In `scene.js`, add a `case` in `executeCommand` that handles the command
   (or keep it in the registry — promoted tools can still dispatch through
   `default:`).
3. Restart Crush once to load the new `index.js`. The agent verifies the
   promoted tool works by calling it.

**Feel the gap between registry prose and enforced schema.** The registry's
`params` string *documents*; the Zod schema *validates*. Try calling each with
a wrong-typed argument — the registry lets it through (and the handler may
crash or misbehave), while the schema rejects it cleanly. This is the
difference between documentation and validation, made concrete.

### Series names and style tags

- **One series name per style.** The series name you pass to `take_screenshot`
  and the style tag you pass to `remember` / `recall` / `replace_notes` must be
  the **same string**. This is how screenshots and lessons are linked.
- Both are slugified automatically (`"Rust Bucket"` → `rust-bucket`), so
  capitalization and punctuation don't matter, but the words do.
- Use the series name in **every** `take_screenshot` and `remember` call for a
  given style. Don't invent new names mid-session — two folders for one style
  means lost evidence and mislabeled lessons.

### Evidence citation

Every lesson stored via `remember` MUST cite a screenshot path as evidence:
`"gallery/rust-bucket/007.png shows that the tint washes out on dark bases"`.
You have the path because `take_screenshot` replies with it. Vague references
like "monster #7" are not auditable — the gallery numbering may have drifted.
Path-cited lessons are auditable by future sessions of the agent and by the
human reviewing the work.

### Git discipline

- **Commit before every iteration.** Each iteration cycle (build → screenshot →
  evaluate → remember) should start from a clean working tree. If an iteration
  goes wrong, `git checkout .` restores the last known-good state.
- Commit messages should reference the part number and what changed.
- The commit history IS your record of what the agent built and when. You will
  need it for the writeup.

### Assignment requirements for the extension loop

- **15 iterations** total, continuing a style from "Agents that Learn" or
  founding a new one with a brief.
- **Experiments at iterations 4, 8, 12** — deliberate one-dimension violations.
- **Consolidation at iterations 5, 10, 15** — rewrite notes into a smaller set.
- **At least 2 experimental capabilities** created by iteration 15.
- **At least 1 promoted** to a first-class MCP tool with proper Zod schema.

## Adding a new MCP tool (the promotion path)

This is what you do once a capability is stable and deserves a first-class MCP
tool. For iteration and exploration, use the experimental registry instead
(see above).

1. In `index.js`, `server.registerTool('tool_name', { description, inputSchema: z.object({...}) }, async (params) => { ... await sendToGame('tool_name', params) ... })`.
   Wrap the `sendToGame` call in try/catch and return
   `{ content: [{ type: 'text', text: ... }], isError: true }` on failure (see
   `create_body` for the exact shape).
2. In `scene.js` `executeCommand`, add a `case 'tool_name':` that reads
   `params`, mutates `this.monster`, and returns a description string.
3. In `scene.js` `preload()`, make sure the relevant texture keys are loaded
   (follow the nested-loop pattern used for body: `for (color) for (shape) this.load.image(key, 'assets/${key}.png')`).
4. Store created/replaced Phaser image objects on `this.monster.<part>` so
   `clearMonster()` (which iterates `Object.values(this.monster).flat()` and
   calls `.destroy()`) cleans them up. Parts that can appear multiple times
   (eyes, antennas) should be stored as arrays so `.flat()` picks them up.
5. Use `PARTS.<part>.offset` (and `.spacing` for paired parts like eyes/antennas)
   from `parts.js` for positioning relative to `CENTER_X`/`CENTER_Y`.

## Asset naming reference (verified against `assets/` directory)

The Kenney Monster Builder Pack uses **six colors**: `blue`, `dark`, `green`,
`red`, `white`, `yellow`. Note: `dark` = brown. **`white` exists in the assets
but is missing from `parts.js` `body.colors` and `arm.colors` arrays** — if you
copy those arrays for other parts, add `white`.

| Part | Filename pattern | Colors | Shapes/variants | Texture key |
|------|-----------------|--------|-----------------|-------------|
| body | `body_{color}{shape}.png` | 6 (all) | A–F (6) | `body_{color}{shape}` |
| arm | `arm_{color}{shape}.png` | 6 (all) | A–E (5) | `arm_{color}{shape}` |
| leg | `leg_{color}{shape}.png` | 6 (all) | A–E (5) | `leg_{color}{shape}` |
| mouth | `mouth{letter}.png` | — | A–J (10) | `mouth{letter}` |
| mouth (closed) | `mouth_closed_{style}.png` | — | fangs, happy, sad, teeth | `mouth_closed_{style}` |
| antenna | `detail_{color}_antenna_{size}.png` | 6 (all) | small, large | `detail_{color}_antenna_{size}` |
| horn | `detail_{color}_horn_{size}.png` | 6 (all) | small, large | `detail_{color}_horn_{size}` |
| ear | `detail_{color}_ear.png` | 6 (all) | — | `detail_{color}_ear` |
| ear (round) | `detail_{color}_ear_round.png` | 6 (all) | — | `detail_{color}_ear_round` |
| detail eye | `detail_{color}_eye.png` | 6 (all) | — | `detail_{color}_eye` |
| eyebrow | `eyebrow{letter}.png` | — | A, B, C | `eyebrow{letter}` |
| nose | `nose_{color}.png` | 4 (brown, green, red, yellow) | — | `nose_{color}` |
| snot | `snot_{size}.png` | — | small, large | `snot_{size}` |

**Eye textures are irregular** — no single naming scheme. The full set of eye
files (use the filename without `.png` as the texture key):

```
eye_angry_blue    eye_angry_green     eye_angry_red
eye_blue          eye_red             eye_yellow
eye_closed_feminine  eye_closed_happy
eye_cute_dark     eye_cute_light
eye_dead
eye_human         eye_human_blue      eye_human_green    eye_human_red
eye_psycho_dark   eye_psycho_light
```

Some eyes embed a color (e.g. `eye_angry_blue`), some are colorless
(`eye_dead`, `eye_closed_happy`). **Do not assume a color axis for eyes —
enumerate the actual filenames.**

## Running / testing

- No test suite (`npm test` is a placeholder that exits 1 — don't try to fix
  this unless asked, it's intentionally unset for the assignment).
- To run: serve `index.html` with a static file server (browser must load it
  over HTTP, not `file://`, since Phaser/WebSocket needs a proper origin) AND
  separately run the MCP server (`node index.js`) so it's available to an MCP
  client via stdio. The WebSocket port (8081) is hardcoded in both `index.js`
  and `scene.js` — keep them in sync if changed.
- There is no build step; both server and client code run directly (`"type":
  "module"` in `package.json`, native browser `<script>` tags — no bundler).
- Dependencies: `@modelcontextprotocol/sdk`, `ws`, `zod` (see `package.json`).
  Install with `npm install` before running.
- Verify manually: open the served `index.html`, confirm the on-screen status
  text turns "bridge connected" (green), then invoke MCP tools from a client
  and watch the monster update in the browser.

## Common problems and troubleshooting

**The page reloads but the new command isn't found.** Check the browser console
— a syntax error in `scene.js` stops the whole scene from loading, which also
kills the bridge. The "bridge connected" indicator is your health check. Fix
the syntax error and the page will reload and reconnect.

**You edited `index.js` mid-session and nothing changed.** Expected — `index.js`
is owned by Crush and doesn't hot-reload. This is the process-ownership lesson
in the wild. Use the experimental registry (`scene.js`) instead; promote to
`index.js` only when ready for a deliberate restart.

**Two gallery folders for one style** (e.g., `rust-bucket/` and `rustbucket/`).
Your slugification and naming discipline are both in play — use one exact
series name consistently. Slugification normalizes capitalization and
punctuation, but `rust-bucket` and `rustbucket` are different slugs (the hyphen
is preserved). Pick one name and stick with it.

**Your registry descriptions are lazy.** Same failure, same fix as vague memory
lessons: look at the good/bad examples above. You're not making bad
documentation impossible, just making good documentation the path of least
resistance.

**A broken edit wedges everything.** `git checkout scene.js`, refresh the page,
resume. If you skipped the commit ritual, you now know why it exists — there's
no clean rollback without a last-known-good commit.

**Consolidation deletes something important.** Also a finding! Compression is
lossy; what got lost and why belongs in your writeup.

## Conventions observed

- Texture key naming: `{part}_{color}{shape}` for body/arm/leg (e.g.
  `body_blueA`), `{part}{shape}` for mouth (e.g. `mouthA`), `detail_{color}_
  {detail}_{size}` for antenna/horn/ear details, `eye_{style}` for eyes (many
  eye variants have no color axis — check `assets/` before assuming a naming
  scheme).
- All coordinates are absolute pixels on an 800x600 canvas (`CENTER_X=400`,
  `CENTER_Y=300` in `parts.js`); part offsets are relative to body center and
  explicitly called out in `parts.js` as approximate/tunable.
- `console.error` (not `console.log`) is used for MCP server status/logging —
  intentional, since stdout is reserved for the MCP stdio protocol.
- Browser scripts are plain global-scope JS (no modules, no imports) — `PARTS`,
  `CENTER_X`, `CENTER_Y` from `parts.js` and the `MonsterScene` class from
  `scene.js` are all globals available to `main.js`. Script load order in
  `index.html` (`parts.js` → `scene.js` → `main.js`) must be preserved.
