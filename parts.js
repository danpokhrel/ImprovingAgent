// Attachment offsets are relative to the body center, in pixels.
// These are starting points — students are expected to tune them.
const PARTS = {
    body:   {
        colors: ['blue', 'dark', 'green', 'red', 'white', 'yellow'],
        shapes: ['A', 'B', 'C', 'D', 'E', 'F'],
        // texture key pattern: body_{color}{shape}
        offset: { x: 0,   y: 0 }
    },
    arm:     { 
        colors: ['blue', 'dark', 'green', 'red', 'white', 'yellow'],
        shapes: ['A', 'B', 'C', 'D', 'E'],
        // arm_{color}{A|B|C|D|E}
        offset: { x: 90,  y: 10  } 
    },  
    leg:     {
        colors: ['blue', 'dark', 'green', 'red', 'white', 'yellow'],
        shapes: ['A', 'B', 'C', 'D', 'E'],
        // leg_{color}{shape}
        offset: { x: 45,  y: 100 }
    },
    eye:     {
        // eye_{style} — eyes don't follow a color/shape axis; style is the full suffix after eye_
        styles: ['angry_blue', 'angry_green', 'angry_red', 'blue', 'red', 'yellow',
                 'closed_feminine', 'closed_happy', 'cute_dark', 'cute_light', 'dead',
                 'human', 'human_blue', 'human_green', 'human_red',
                 'psycho_dark', 'psycho_light'],
        offset: { x: 0,   y: -30 }, spacing: 40
    },
    mouth:   {
        // mouth{shape} for lettered variants (mouthA..mouthJ)
        shapes: ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J'],
        // mouth_{style} for named variants
        styles: ['closed_fangs', 'closed_happy', 'closed_sad', 'closed_teeth'],
        offset: { x: 0,   y: 30  }
    },
    antenna: {
        colors: ['blue', 'dark', 'green', 'red', 'white', 'yellow'],
        sizes:  ['small', 'large'],
        // detail_{color}_antenna_{size}
        offset: { x: 0,   y: -95 }, spacing: 50
    },
};
const CENTER_X = 400;
const CENTER_Y = 300;

// --- Color ground truth -------------------------------------------------------
// Approximate average rendered color of each sprite, sampled from the actual
// PNGs in assets/ (opaque pixels only). Rough by design: these anchor tint
// predictions and luminance comparisons, they are not precise measurements.
// (Arms/legs/antennas of a color average within ~10% of that color's body.)
const PART_BASE_COLORS = {
    blue:   '#43d8e7',
    dark:   '#504030',   // dark = brown
    green:  '#2ecd72',
    red:    '#ff4564',
    white:  '#efeded',
    yellow: '#ffb803',
};

// Eye sprites have no color axis — one entry per eye style (texture key minus "eye_").
const EYE_BASE_COLORS = {
    angry_blue: '#bbd5d5', angry_green: '#c8ddcf', angry_red: '#dfb4b9',
    blue: '#49cdda', red: '#d63e54', yellow: '#dda712',
    closed_feminine: '#33291e', closed_happy: '#33291e',
    cute_dark: '#433527', cute_light: '#8c857e',
    dead: '#33291e',
    human: '#b9b5b0', human_blue: '#bed9da', human_green: '#bbd8c5', human_red: '#d38f97',
    psycho_dark: '#5b534a', psycho_light: '#dddad6',
};

// Mouths likewise — one entry per mouth texture key.
const MOUTH_BASE_COLORS = {
    mouthA: '#a97b7d', mouthB: '#826360', mouthC: '#79625d', mouthD: '#5b403a',
    mouthE: '#735c57', mouthF: '#6f4d49', mouthG: '#654d48', mouthH: '#985358',
    mouthI: '#512d28', mouthJ: '#774b4a',
    mouth_closed_fangs: '#635b52', mouth_closed_happy: '#33291e',
    mouth_closed_sad: '#33291e', mouth_closed_teeth: '#716a63',
};

// Phaser's setTint() is multiplicative: out = base * tint / 255 per channel.
// A tint can only ever darken a part, never brighten it.
function effectiveColor(baseHex, tintHex) {
    const b = parseInt(baseHex.slice(1), 16);
    const t = parseInt(tintHex.slice(1), 16);
    const ch = (shift) => Math.round(((b >> shift & 0xff) * (t >> shift & 0xff)) / 255);
    return '#' + [16, 8, 0].map(s => ch(s).toString(16).padStart(2, '0')).join('');
}

// Perceived brightness, 0 (black) to 255 (white), BT.709 luma weights.
function luminance(hex) {
    const v = parseInt(hex.slice(1), 16);
    return Math.round(0.2126 * (v >> 16 & 255)
                    + 0.7152 * (v >> 8 & 255)
                    + 0.0722 * (v & 255));
}

// Normalize "#abc", "abc", "0xAABBCC" etc. to "#aabbcc"; null if not valid hex.
function normalizeHexColor(str) {
    if (!str) return null;
    let h = String(str).trim().replace(/^#/, '').replace(/^0x/i, '');
    if (/^[0-9a-fA-F]{3}$/.test(h)) h = h.split('').map(c => c + c).join('');
    if (!/^[0-9a-fA-F]{6}$/.test(h)) return null;
    return '#' + h.toLowerCase();
}

// Resolve a texture key to its base color: { label, hex }.
// label is the color name for color-axis parts, the style or key otherwise.
// hex is null when the key is unknown.
function baseColorForKey(key) {
    const m = key.match(/^(?:body|arm|leg)_([a-z]+)[A-F]$/)
           || key.match(/^detail_([a-z]+)_antenna_(?:small|large)$/);
    if (m && PART_BASE_COLORS[m[1]]) return { label: m[1], hex: PART_BASE_COLORS[m[1]] };
    if (key.startsWith('eye_')) {
        const style = key.slice(4);
        if (EYE_BASE_COLORS[style]) return { label: style, hex: EYE_BASE_COLORS[style] };
    }
    if (key.startsWith('mouth') && MOUTH_BASE_COLORS[key]) {
        return { label: key, hex: MOUTH_BASE_COLORS[key] };
    }
    return { label: key, hex: null };
}

// Parenthetical color note for part-creation replies: '' when no tint is
// applied, tint-only when the base is unknown, full prediction otherwise.
// (Non-ASCII like ≈ and — is safe in these strings: index.html declares charset utf-8.)
function tintNote(baseLabel, baseHex, tintHex) {
    if (!tintHex) return '';
    if (!baseHex) return ` (tint ${tintHex} applied)`;
    const eff = effectiveColor(baseHex, tintHex);
    const lum = luminance(eff);
    let tone = '';
    if (lum < 60) tone = ' — very dark';
    else if (lum < 100) tone = ' — dark';
    else if (lum > 220) tone = ' — very light';
    return ` (base ${baseLabel}, tint ${tintHex}, effective ≈ ${eff}, luminance ≈ ${lum}${tone})`;
}