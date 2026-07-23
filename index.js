import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { WebSocketServer } from 'ws';
import * as z from 'zod';
import fs from 'fs';
import path from 'path';

// Create the server
const server = new McpServer({
    name: 'phaser-monster-tools',
    version: '1.0.0',
});

// Optional transform fields shared by all creation tools
const transformFields = {
    // This description is the agent's ONLY documentation of how tint behaves.
    tint: z.string().optional().describe(
        'Hex color string (e.g. "#ffcc00") applied via setTint(). ' +
        'Phaser tint is MULTIPLICATIVE, not paint: each channel of the tint is multiplied with each channel of the texture pixels (result = base x tint / 255 per channel). ' +
        'Consequences: a tint can only darken a part, never brighten it; tinting the dark (brown) base with any color produces muddy near-black, e.g. dark x #cd853f gives about #40210c, not saddle-brown; ' +
        'white is the only true blank canvas (white x tint is approximately tint), and the light bases (yellow, green, blue, red) take tints far more predictably than dark. ' +
        'To recolor a part, prefer a light base plus tint over tinting a dark base. ' +
        'Creation replies report the computed effective color when a tint is applied; call describe_monster_colors for per-part luminance numbers and contrast vs the body.'
    ),
    scaleX: z.number().optional().describe('Horizontal scale factor (1 = original size)'),
    scaleY: z.number().optional().describe('Vertical scale factor (1 = original size)'),
    angle: z.number().optional().describe('Rotation in degrees'),
    dx: z.number().optional().describe('Horizontal pixel nudge from default attachment point'),
    dy: z.number().optional().describe('Vertical pixel nudge from default attachment point'),
};

// --- WebSocket bridge to the Phaser game ---
const wss = new WebSocketServer({ port: 8081 });
let gameSocket = null;          // the currently connected game, if any
const pending = new Map();      // message id -> resolve function
let nextId = 1;

wss.on('connection', (ws) => {
    console.error('[bridge] Phaser game connected');
    gameSocket = ws;

    ws.on('message', (data) => {
        const msg = JSON.parse(data.toString());
        // Find the promise waiting for this reply, and resolve it
        const resolve = pending.get(msg.id);
        if (resolve) {
            resolve(msg);
            pending.delete(msg.id);
        }
    });

    ws.on('close', () => {
        console.error('[bridge] game disconnected');
        if (gameSocket === ws) gameSocket = null;
    });
});

// Send a command to the game and wait for its reply
function sendToGame(command, params = {}) {
    return new Promise((resolve, reject) => {
        if (!gameSocket) {
            reject(new Error('No game connected. Is the game page open in your browser?'));
            return;
        }
        const id = nextId++;
        pending.set(id, resolve);
        gameSocket.send(JSON.stringify({ id, command, params }));

        // Don't wait forever
        setTimeout(() => {
            if (pending.delete(id)) {
                reject(new Error('Game did not respond within 5 seconds.'));
            }
        }, 5000);
    });
}

// --- Slug helper for screenshot series naming ---
function slugify(series) {
    return series.toLowerCase().replace(/[^a-z0-9]+/g, '-');
}

// --- Filesystem-based NNN counter (restart-proof, no in-memory state) ---
function nextShotNumber(dir) {
    if (!fs.existsSync(dir)) return 1;
    const files = fs.readdirSync(dir);
    let max = 0;
    for (const f of files) {
        const m = f.match(/^(\d{3})\.png$/);
        if (m) {
            const n = parseInt(m[1], 10);
            if (n > max) max = n;
        }
    }
    return max + 1;
}

// --- Register tools ---

server.registerTool(
    'create_body',
    {
        description: 'Create the monster body. Must be called before adding any other parts. Replaces any existing monster.',
        inputSchema: z.object({
            color: z.enum(['blue', 'dark', 'green', 'red', 'white', 'yellow']).describe('Body color, dark=brown; white is the best base for tinting'),
            shape: z.enum(['A', 'B', 'C', 'D', 'E', 'F']).describe('Body shape variant: A=rounded square, B=circle, C=tall oval, D=squat dome, E=long capsule, F=long capsule with hair tufts'),
            ...transformFields,
        }),
    },
    async (params) => {
        try {
            const reply = await sendToGame('create_body', params);
            return { content: [{ type: 'text', text: reply.result }] };
        } catch (err) {
            return { content: [{ type: 'text', text: `Error: ${err.message}` }], isError: true };
        }
    }
);

server.registerTool(
    'add_arms',
    {
        description: 'Add a mirrored pair of arms to the monster. A body must exist first.',
        inputSchema: z.object({
            color: z.enum(['blue', 'dark', 'green', 'red', 'white', 'yellow']).describe('Arm color, dark=brown; white is the best base for tinting'),
            pose: z.enum(['A', 'B', 'C', 'D', 'E']).describe('Arm pose variant: A=upward curved with round ball hand, B=straight thin with three fingers, C=curved with large open claw, D=curved with small stubby fist, E=thick straight stub with three rounded bumps'),
            ...transformFields,
        }),
    },
    async (params) => {
        try {
            const reply = await sendToGame('add_arms', params);
            return { content: [{ type: 'text', text: reply.result }] };
        } catch (err) {
            return { content: [{ type: 'text', text: `Error: ${err.message}` }], isError: true };
        }
    }
);

server.registerTool(
    'add_legs',
    {
        description: 'Add a mirrored pair of legs to the monster. A body must exist first.',
        inputSchema: z.object({
            color: z.enum(['blue', 'dark', 'green', 'red', 'white', 'yellow']).describe('Leg color, dark=brown'),
            shape: z.enum(['A', 'B', 'C', 'D', 'E']).describe('Leg shape variant: A=straight vertical with flat foot, B=curved with rounded foot, C=short crouching with small forward foot, D=short stubby with tapered foot, E=straight with flat forward-pointing foot'),
            ...transformFields,
        }),
    },
    async (params) => {
        try {
            const reply = await sendToGame('add_legs', params);
            return { content: [{ type: 'text', text: reply.result }] };
        } catch (err) {
            return { content: [{ type: 'text', text: `Error: ${err.message}` }], isError: true };
        }
    }
);

server.registerTool(
    'add_eyes',
    {
        description: 'Add any number of eyes of any style to the monster. A body must exist first. Each eye can optionally specify offsetX/offsetY to override auto-distribution.',
        inputSchema: z.object({
            eyes: z.array(z.object({
                style: z.enum(['angry_blue', 'angry_green', 'angry_red', 'blue', 'red', 'yellow',
                               'closed_feminine', 'closed_happy', 'cute_dark', 'cute_light', 'dead',
                               'human', 'human_blue', 'human_green', 'human_red',
                               'psycho_dark', 'psycho_light']).describe('Eye style variant'),
                offsetX: z.number().optional().describe('Horizontal offset from eye anchor (default: auto-distribute evenly)'),
                offsetY: z.number().optional().describe('Vertical offset from eye anchor (default: 0)'),
                ...transformFields,
            })).min(1).describe('Array of eyes to add'),
        }),
    },
    async ({ eyes }) => {
        try {
            const reply = await sendToGame('add_eyes', { eyes });
            return { content: [{ type: 'text', text: reply.result }] };
        } catch (err) {
            return { content: [{ type: 'text', text: `Error: ${err.message}` }], isError: true };
        }
    }
);

server.registerTool(
    'add_mouth',
    {
        description: 'Add a mouth to the monster. A body must exist first. Provide either shape (lettered variant) or style (named variant).',
        inputSchema: z.object({
            shape: z.enum(['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J']).optional().describe('Lettered mouth variant: A=wide open smile with teeth, B=open with two fangs, C=open with three teeth, D=open with one tooth, E=closed grin with teeth, F=open worried with two teeth, G=small closed rounded, H=tongue sticking out right, I=jagged sharp teeth, J=open with buck tooth'),
            style: z.enum(['closed_fangs', 'closed_happy', 'closed_sad', 'closed_teeth']).optional().describe('Named mouth variant'),
            ...transformFields,
        }),
    },
    async (params) => {
        try {
            const reply = await sendToGame('add_mouth', params);
            return { content: [{ type: 'text', text: reply.result }] };
        } catch (err) {
            return { content: [{ type: 'text', text: `Error: ${err.message}` }], isError: true };
        }
    }
);

server.registerTool(
    'add_antennas',
    {
        description: 'Add a mirrored pair of antennas to the monster. A body must exist first.',
        inputSchema: z.object({
            color: z.enum(['blue', 'dark', 'green', 'red', 'white', 'yellow']).describe('Antenna color, dark=brown'),
            size: z.enum(['small', 'large']).describe('Antenna size'),
            ...transformFields,
        }),
    },
    async (params) => {
        try {
            const reply = await sendToGame('add_antennas', params);
            return { content: [{ type: 'text', text: reply.result }] };
        } catch (err) {
            return { content: [{ type: 'text', text: `Error: ${err.message}` }], isError: true };
        }
    }
);

server.registerTool(
    'clear_monster',
    {
        description: 'Remove all parts from the monster, clearing the canvas.',
        inputSchema: z.object({}),
    },
    async () => {
        try {
            const reply = await sendToGame('clear_monster', {});
            return { content: [{ type: 'text', text: reply.result }] };
        } catch (err) {
            return { content: [{ type: 'text', text: `Error: ${err.message}` }], isError: true };
        }
    }
);

// Promoted from the experimental registry: add_barnacle_spots. This now has
// a Zod-validated schema (count must be a positive integer, color must be a
// valid hex, radii must be non-negative) so wrong-typed calls are rejected
// cleanly before reaching the game. The actual implementation still lives in
// scene.js's experimental registry — the default: switch case dispatches by
// name, so the tool works without changing scene.js.
server.registerTool(
    'add_barnacle_spots',
    {
        description:
            'Scatter small filled circles on the monster body to look like barnacles, ' +
            'lichen, or salt deposits. Positions are deterministic from the seed param so ' +
            'the same params produce the same pattern. Barnacles are drawn ABOVE the body ' +
            'but BELOW the face parts (eyes/mouth) that are added after the body, so the ' +
            'face will partly cover barnacles near the eye/mouth region — this is on-theme ' +
            'for the tide-pool look. Caller must have called create_body first. ' +
            'Replaces any prior barnacle pattern.',
        inputSchema: z.object({
            count: z.number().int().min(1).max(50).optional()
                .describe('How many barnacle spots to scatter (1-50). Default 7.'),
            color: z.string().regex(/^#?[0-9a-fA-F]{6}$/).optional()
                .describe('Hex color of the barnacle dots, e.g. "#dfd0a8". Default pale barnacle cream #dfd0a8.'),
            minRadius: z.number().min(1).max(30).optional()
                .describe('Minimum spot radius in pixels. Default 3.'),
            maxRadius: z.number().min(1).max(40).optional()
                .describe('Maximum spot radius in pixels. Default 7. Must be >= minRadius.'),
            seed: z.number().int().optional()
                .describe('Integer seed for the deterministic scatter pattern. Default 1337.'),
            minDistance: z.number().min(0).max(100).optional()
                .describe('Minimum distance between spots in pixels (rejection sampling). Default 16.'),
        }).refine(
            (p) => p.maxRadius === undefined || p.minRadius === undefined || p.maxRadius >= p.minRadius,
            { message: 'maxRadius must be >= minRadius' }
        ),
    },
    async (params) => {
        try {
            const reply = await sendToGame('add_barnacle_spots', params);
            return { content: [{ type: 'text', text: reply.result }] };
        } catch (err) {
            return { content: [{ type: 'text', text: `Error: ${err.message}` }], isError: true };
        }
    }
);

server.registerTool(
    'add_halo',
    {
        description:
            'Draw a procedural halo ring (Phaser Graphics stroke circle) floating above the ' +
            'head, rendered BEHIND the body (depth -1). A body must exist first. Replaces ' +
            'any prior halo. Placement is relative to canvas center, not body bounds: on ' +
            'body shape A, dy=-150 rests the ring on the crown; the default dy=-170 floats ' +
            'visibly detached. Taller bodies (e.g. shape C) need dy around -175. ' +
            'Ring only — no filled disc; ellipse can be faked via scaleY.',
        inputSchema: z.object({
            color: z.string().regex(/^#?[0-9a-fA-F]{6}$/).optional()
                .describe('Hex color of the ring, e.g. "#ffd54a". Default pale gold #ffd54a.'),
            radius: z.number().min(10).max(300).optional()
                .describe('Ring radius in pixels. Default 70; 78 with lineWidth 12 gives a monumental ring on body A.'),
            lineWidth: z.number().min(1).max(50).optional()
                .describe('Ring stroke width in pixels. Default 8.'),
            alpha: z.number().min(0).max(1).optional()
                .describe('Ring opacity 0-1. Default 0.9.'),
            dx: z.number().optional()
                .describe('Horizontal pixel nudge from canvas center. Default 0.'),
            dy: z.number().optional()
                .describe('Vertical offset from canvas center. Default -170 (floats); -150 kisses the crown of body A.'),
            scaleY: z.number().optional()
                .describe('Vertical squash/stretch of the ring (ellipse fake). Default 1.'),
        }),
    },
    async (params) => {
        try {
            const reply = await sendToGame('add_halo', params);
            return { content: [{ type: 'text', text: reply.result }] };
        } catch (err) {
            return { content: [{ type: 'text', text: `Error: ${err.message}` }], isError: true };
        }
    }
);

server.registerTool(
    'get_monster_state',
    {
        description: 'Return the current monster state as a JSON object of texture keys and transforms for each part.',
        inputSchema: z.object({}),
    },
    async () => {
        try {
            const reply = await sendToGame('get_monster_state', {});
            return { content: [{ type: 'text', text: reply.result }] };
        } catch (err) {
            return { content: [{ type: 'text', text: `Error: ${err.message}` }], isError: true };
        }
    }
);

server.registerTool(
    'describe_monster_colors',
    {
        description:
            'Report the colors of the current monster as numbers you can compare. For each part: ' +
            'base color, tint (if any), the computed effective color (Phaser tints are multiplicative: ' +
            'effective = base x tint / 255 per channel), and luminance (0-255 brightness, BT.709 weights). ' +
            'Every non-body part also shows its luminance difference from the body — that delta is contrast. ' +
            'Use this after building or tinting to check that parts read distinctly (e.g. limbs vs body) ' +
            'instead of guessing from hex strings; follow with take_screenshot for a visual check.',
        inputSchema: z.object({}),
    },
    async () => {
        try {
            const reply = await sendToGame('describe_monster_colors', {});
            return { content: [{ type: 'text', text: reply.result }] };
        } catch (err) {
            return { content: [{ type: 'text', text: `Error: ${err.message}` }], isError: true };
        }
    }
);

server.registerTool(
    'build_monster',
    {
        description: 'Build a complete monster in one call. Body is required; all other parts are optional. Replaces any existing monster.',
        inputSchema: z.object({
            body: z.object({
                color: z.enum(['blue', 'dark', 'green', 'red', 'white', 'yellow']),
                shape: z.enum(['A', 'B', 'C', 'D', 'E', 'F']),
                ...transformFields,
            }).describe('Body parameters (required)'),
            arms: z.object({
                color: z.enum(['blue', 'dark', 'green', 'red', 'white', 'yellow']),
                pose: z.enum(['A', 'B', 'C', 'D', 'E']),
                ...transformFields,
            }).optional().describe('Arms parameters'),
            legs: z.object({
                color: z.enum(['blue', 'dark', 'green', 'red', 'white', 'yellow']),
                shape: z.enum(['A', 'B', 'C', 'D', 'E']),
                ...transformFields,
            }).optional().describe('Legs parameters'),
            eyes: z.array(z.object({
                style: z.enum(['angry_blue', 'angry_green', 'angry_red', 'blue', 'red', 'yellow',
                               'closed_feminine', 'closed_happy', 'cute_dark', 'cute_light', 'dead',
                               'human', 'human_blue', 'human_green', 'human_red',
                               'psycho_dark', 'psycho_light']).describe('Eye style variant'),
                offsetX: z.number().optional().describe('Horizontal offset from eye anchor (default: auto-distribute evenly)'),
                offsetY: z.number().optional().describe('Vertical offset from eye anchor (default: 0)'),
                ...transformFields,
            })).min(1).optional().describe('Array of eyes to add'),
            mouth: z.object({
                shape: z.enum(['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J']).optional(),
                style: z.enum(['closed_fangs', 'closed_happy', 'closed_sad', 'closed_teeth']).optional(),
                ...transformFields,
            }).optional().describe('Mouth parameters (provide shape or style)'),
            antennas: z.object({
                color: z.enum(['blue', 'dark', 'green', 'red', 'white', 'yellow']),
                size: z.enum(['small', 'large']),
                ...transformFields,
            }).optional().describe('Antennas parameters'),
        }),
    },
    async (params) => {
        try {
            const reply = await sendToGame('build_monster', params);
            return { content: [{ type: 'text', text: reply.result }] };
        } catch (err) {
            return { content: [{ type: 'text', text: `Error: ${err.message}` }], isError: true };
        }
    }
);

// --- Part 1d: Named-series screenshot system ---
// No in-memory counter. The filesystem IS the counter — scan gallery/<slug>/
// for the highest NNN.png and add 1. This is restart-proof: passing series
// on every call means nothing about previous calls needs to be remembered.
server.registerTool(
    'take_screenshot',
    {
        description:
            'Capture an image of the current monster and save it to a named series folder. ' +
            'The series name is slugified (lowercased, non-alphanumerics become hyphens) so ' +
            '"Rust Bucket", "rust_bucket", and "rust-bucket" all land in gallery/rust-bucket/. ' +
            'Screenshots are numbered NNN.png (zero-padded) by scanning the folder — the ' +
            'filesystem is the counter, so numbering survives restarts. A sidecar NNN.json ' +
            'containing the full monster state (textures, positions, scales, tints) is saved ' +
            'alongside each PNG, making the gallery a reproducible dataset. ' +
            'Use the SAME series name as your memory style tag so screenshots and lessons ' +
            'are linked.',
        inputSchema: z.object({
            series: z.string().describe(
                'Series name for this screenshot — should match your memory style tag. ' +
                'Example: "rust-bucket" or "Rust Bucket" (slugified automatically).'
            ),
        }),
    },
    async ({ series }) => {
        try {
            const reply = await sendToGame('take_screenshot');
            // scene.js returns JSON: { b64: <base64>, state: <monster state object> }
            const { b64, state } = JSON.parse(reply.result);

            const slug = slugify(series);
            const dir = path.join('gallery', slug);
            fs.mkdirSync(dir, { recursive: true });

            const num = nextShotNumber(dir);
            const padded = String(num).padStart(3, '0');
            const pngPath = path.join(dir, `${padded}.png`);
            const jsonPath = path.join(dir, `${padded}.json`);

            fs.writeFileSync(pngPath, Buffer.from(b64, 'base64'));
            fs.writeFileSync(jsonPath, JSON.stringify({
                screenshot: `${padded}.png`,
                series: slug,
                timestamp: new Date().toISOString(),
                monster: state,
            }, null, 2));

            const relPath = `gallery/${slug}/${padded}.png`;
            console.error(`[screenshot] saved ${relPath}`);
            return {
                content: [
                    { type: 'image', data: b64, mimeType: 'image/png' },
                    { type: 'text', text: `Saved ${relPath}` },
                ],
            };
        } catch (err) {
            return { content: [{ type: 'text', text: `Error: ${err.message}` }], isError: true };
        }
    }
);

// --- Part 2a: Experimental escape hatch ---
// These tools let the agent invoke game-side capabilities that live in the
// experimental registry (scene.js this.experimental) without requiring a new
// MCP tool registration or index.js edit for each one. The contract:
//   1. New capability is added to this.experimental in scene.js
//   2. Agent discovers it via list_experimental_commands
//   3. Agent invokes it via experimental_command
//   4. Once stable, it gets promoted to a real tool in index.js
server.registerTool(
    'experimental_command',
    {
        description:
            'Invoke an experimental game capability by name. Use list_experimental_commands ' +
            'first to see what is available. Each experimental command has a description ' +
            '(including honest notes about limitations) and a params signature. ' +
            'This is an escape hatch: capabilities start here, get tested, and are then ' +
            'promoted to proper MCP tools. Experimental commands may be rough or incomplete.',
        inputSchema: z.object({
            command: z.string().describe('Experimental command name (from list_experimental_commands)'),
            params: z.record(z.any()).optional().describe('Parameters object — check the command\'s params signature from list_experimental_commands'),
        }),
    },
    async ({ command, params }) => {
        try {
            const reply = await sendToGame(command, params ?? {});
            return { content: [{ type: 'text', text: String(reply.result) }] };
        } catch (err) {
            return { content: [{ type: 'text', text: `Error: ${err.message}` }], isError: true };
        }
    }
);

server.registerTool(
    'list_experimental_commands',
    {
        description:
            'List all experimental game capabilities currently registered in the browser. ' +
            'Returns each command\'s name, description (including honest notes about ' +
            'limitations), and params signature. Use this to discover what experimental ' +
            'commands are available before invoking them with experimental_command.',
        inputSchema: z.object({}),
    },
    async () => {
        try {
            const reply = await sendToGame('list_experimental_commands', {});
            return { content: [{ type: 'text', text: reply.result }] };
        } catch (err) {
            return { content: [{ type: 'text', text: `Error: ${err.message}` }], isError: true };
        }
    }
);

// --- Part 3: Long-term memory with style namespacing ---
// design_notes.json is structured as { "style-slug": [ {timestamp, lesson}, ... ] }.
// One brain per style. The style tag is the same string used as the screenshot
// series name, so lessons and evidence are linked.
const NOTES_FILE = 'design_notes.json';

function loadNotes() {
    if (!fs.existsSync(NOTES_FILE)) {
        return {};
    }
    const text = fs.readFileSync(NOTES_FILE, 'utf8');
    const parsed = JSON.parse(text);
    // Migrate old flat-array format if encountered
    if (Array.isArray(parsed)) {
        return {};
    }
    return parsed;
}

function saveNotes(notes) {
    fs.writeFileSync(NOTES_FILE, JSON.stringify(notes, null, 2));
}

function styleSlug(style) {
    return slugify(style);
}

server.registerTool(
    'remember',
    {
        description:
            'Store a design lesson for a specific style, so future design sessions for the ' +
            'same style can benefit from it. The style tag is the same string you use as the ' +
            'screenshot series name — they must match so lessons link to visual evidence. ' +
            'Lessons MUST cite evidence by screenshot path, e.g. ' +
            '"gallery/rust-bucket/003.png shows that pose-D arms on a squat dome body ' +
            '(shape D) disappear behind the body at scaleX 1.0 — use scaleX 1.2 or pose A" — ' +
            'not vague statements like "arms looked bad". ' +
            'Be specific and actionable: cite the screenshot path, name the exact parts, ' +
            'colors, and parameters that produced the result, and state what to do differently.',
        inputSchema: z.object({
            style: z.string().describe(
                'Style/series name — must match your take_screenshot series name. ' +
                'Example: "rust-bucket" or "Rust Bucket" (slugified automatically).'
            ),
            lesson: z.string().describe(
                'The design lesson to store. Must cite a screenshot path as evidence, ' +
                'e.g. "gallery/rust-bucket/003.png shows...".'
            ),
        }),
    },
    async ({ style, lesson }) => {
        const notes = loadNotes();
        const slug = styleSlug(style);
        if (!notes[slug]) {
            notes[slug] = [];
        }
        notes[slug].push({
            timestamp: new Date().toISOString(),
            lesson: lesson,
        });
        saveNotes(notes);
        const count = notes[slug].length;
        console.error(`[memory] stored lesson for "${slug}" (now ${count})`);
        return {
            content: [{ type: 'text', text: `Lesson stored for style "${slug}". You now have ${count} lesson(s) for this style.` }],
        };
    }
);

server.registerTool(
    'recall',
    {
        description:
            'Retrieve design lessons previously stored with the remember tool. ' +
            'If a style is given, returns only lessons for that style. If no style ' +
            'is given, returns lessons across all styles. ' +
            'Call this at the start of a design session to recall what past sessions ' +
            'learned (e.g. color choices that read poorly, proportions that looked off, ' +
            'effective part combinations). Use the same style tag you use for screenshots. ' +
            'Every 5 iterations within a style, consolidate: recall all for the style, ' +
            'merge duplicates, resolve contradictions, delete absorbed lessons (preserving ' +
            'evidence paths), then call replace_notes with the smaller merged set.',
        inputSchema: z.object({
            style: z.string().optional().describe(
                'Style/series name to filter by — must match your take_screenshot series name. ' +
                'If omitted, returns lessons for all styles.'
            ),
        }),
    },
    async ({ style }) => {
        const notes = loadNotes();

        if (style) {
            const slug = styleSlug(style);
            const entries = notes[slug] || [];
            if (entries.length === 0) {
                return {
                    content: [{ type: 'text', text: `No design lessons stored for style "${slug}".` }],
                };
            }
            const text = entries.map((n, i) =>
                `${i + 1}. [${n.timestamp}] ${n.lesson}`
            ).join('\n');
            return {
                content: [{ type: 'text', text: `${entries.length} lesson(s) for style "${slug}":\n\n${text}` }],
            };
        }

        // No style filter — return all
        const allSlugs = Object.keys(notes);
        if (allSlugs.length === 0) {
            return {
                content: [{ type: 'text', text: 'No design lessons stored yet.' }],
            };
        }
        const parts = [];
        let total = 0;
        for (const slug of allSlugs) {
            const entries = notes[slug];
            if (entries.length === 0) continue;
            total += entries.length;
            parts.push(`## ${slug} (${entries.length})`);
            parts.push(entries.map((n, i) =>
                `${i + 1}. [${n.timestamp}] ${n.lesson}`
            ).join('\n'));
            parts.push('');
        }
        return {
            content: [{ type: 'text', text: `${total} lesson(s) across ${allSlugs.length} style(s):\n\n${parts.join('\n')}` }],
        };
    }
);

server.registerTool(
    'replace_notes',
    {
        description:
            'Replace ALL lessons for a given style with a new set. This is the consolidation ' +
            'tool: every 5 iterations within a style, recall all lessons for that style, ' +
            'then rewrite them into a smaller, denser set — merge duplicates, resolve ' +
            'contradictions, delete lessons that have been absorbed into broader lessons, ' +
            'and preserve all evidence screenshot paths. Then call replace_notes with the ' +
            'merged set to overwrite the old notes. ' +
            'This keeps the style brain small and high-signal rather than growing ' +
            'indefinitely with each iteration.',
        inputSchema: z.object({
            style: z.string().describe(
                'Style/series name whose lessons to replace — must match your take_screenshot series name.'
            ),
            lessons: z.array(z.string()).min(1).describe(
                'The new, consolidated set of lessons. Each should cite a screenshot path ' +
                'as evidence. The old lessons for this style are completely replaced.'
            ),
        }),
    },
    async ({ style, lessons }) => {
        const notes = loadNotes();
        const slug = styleSlug(style);
        const oldCount = (notes[slug] || []).length;
        notes[slug] = lessons.map((lesson) => ({
            timestamp: new Date().toISOString(),
            lesson: lesson,
        }));
        saveNotes(notes);
        console.error(`[memory] replaced "${slug}": ${oldCount} -> ${lessons.length} lessons`);
        return {
            content: [{ type: 'text', text: `Replaced notes for style "${slug}": ${oldCount} lesson(s) → ${lessons.length} lesson(s).` }],
        };
    }
);

// -- Start the server on stdio
async function main() {
    const transport = new StdioServerTransport();
    await server.connect(transport);
    console.error('MCP server running — waiting for connections.');
}

main().catch((err) => {
    console.error('Fatal error:', err);
    process.exit(1);
});
