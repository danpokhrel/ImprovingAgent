class MonsterScene extends Phaser.Scene {
    constructor() {
        super('MonsterScene');
        this.commandQueue = [];
        this.monster = {};       // holds references to current parts
        this.ws = null;
        this.connected = false;
    }

    preload() {
        // Load every body variant
        for (const color of PARTS.body.colors) {
            for (const shape of PARTS.body.shapes) {
                const key = `body_${color}${shape}`;
                this.load.image(key, `assets/${key}.png`);
            }
        }
        // Load every arm variant
        for (const color of PARTS.arm.colors) {
            for (const shape of PARTS.arm.shapes) {
                const key = `arm_${color}${shape}`;
                this.load.image(key, `assets/${key}.png`);
            }
        }
        // Load every leg variant
        for (const color of PARTS.leg.colors) {
            for (const shape of PARTS.leg.shapes) {
                const key = `leg_${color}${shape}`;
                this.load.image(key, `assets/${key}.png`);
            }
        }
        // Load every eye variant
        for (const style of PARTS.eye.styles) {
            const key = `eye_${style}`;
            this.load.image(key, `assets/${key}.png`);
        }
        // Load every mouth variant
        for (const shape of PARTS.mouth.shapes) {
            const key = `mouth${shape}`;
            this.load.image(key, `assets/${key}.png`);
        }
        for (const style of PARTS.mouth.styles) {
            const key = `mouth_${style}`;
            this.load.image(key, `assets/${key}.png`);
        }
        // Load every antenna variant
        for (const color of PARTS.antenna.colors) {
            for (const size of PARTS.antenna.sizes) {
                const key = `detail_${color}_antenna_${size}`;
                this.load.image(key, `assets/${key}.png`);
            }
        }
    }

    create() {
        this.statusText = this.add.text(10, 10, 'waiting for bridge connection...',
            { color: '#888', fontSize: '14px' });
        this.connectToBridge();

        // Experimental capability registry. New game-side commands go here,
        // NOT as new switch cases in executeCommand. Every entry MUST have
        // all three fields: description, params, handler.
        // See AGENTS.md "Rules of Engagement" for the full convention.
        this.experimental = {
            add_halo: {
                description: 'Draw a procedural halo ring (Phaser Graphics stroke circle) floating above/behind the head. ' +
                             'Rendered at depth -1 so it sits BEHIND the body. Replaces any prior halo. ' +
                             'Requires a body to exist first (position is relative to canvas center, not body bounds). ' +
                             'Limitation: ring only — no filled disc, no ellipse; ellipse is faked via scaleY.',
                params: '{ color?: "#ffd54a", radius?: 70, lineWidth?: 8, alpha?: 0.9, dx?: 0, dy?: -170, scaleY?: 1 }',
                handler: (p) => {
                    if (!this.monster.body) return 'Error: no body exists yet. Call create_body first.';
                    if (this.monster.halo) this.monster.halo.forEach(g => g && g.destroy && g.destroy());
                    const color = parseInt((p.color || '#ffd54a').replace('#', ''), 16);
                    const radius = p.radius !== undefined ? p.radius : 70;
                    const lineWidth = p.lineWidth !== undefined ? p.lineWidth : 8;
                    const alpha = p.alpha !== undefined ? p.alpha : 0.9;
                    const g = this.add.graphics();
                    g.lineStyle(lineWidth, color, alpha);
                    g.strokeCircle(0, 0, radius);
                    g.setPosition(CENTER_X + (p.dx || 0), CENTER_Y + (p.dy !== undefined ? p.dy : -170));
                    if (p.scaleY !== undefined) g.scaleY = p.scaleY;
                    g.setDepth(-1);
                    this.monster.halo = [g];
                    return `Drew halo ring r=${radius} lw=${lineWidth} at (${Math.round(g.x)}, ${Math.round(g.y)}) behind body.`;
                },
            },
            add_chest_gem: {
                description: 'Draw a procedural filled jewel (circle or diamond) on the chest, ABOVE the body (depth 1). ' +
                             'Adds a thin darker stroke of the same hue for a faceted-edge read. Replaces any prior gem. ' +
                             'Requires a body first. Default position (dy=55) sits below the mouth on body A; other body shapes need dy tuning. ' +
                             'Limitation: flat vector shapes only — no gradient/shine; the "facet" is just the stroke.',
                params: '{ color?: "#2ec4b6", shape?: "diamond"|"circle", size?: 16, dx?: 0, dy?: 55 }',
                handler: (p) => {
                    if (!this.monster.body) return 'Error: no body exists yet. Call create_body first.';
                    if (this.monster.chest_gem) this.monster.chest_gem.forEach(g => g && g.destroy && g.destroy());
                    const color = parseInt((p.color || '#2ec4b6').replace('#', ''), 16);
                    const size = p.size !== undefined ? p.size : 16;
                    const shape = p.shape || 'diamond';
                    const g = this.add.graphics();
                    g.fillStyle(color, 1);
                    g.lineStyle(3, color, 1);
                    if (shape === 'circle') {
                        g.fillCircle(0, 0, size);
                        g.strokeCircle(0, 0, size);
                    } else {
                        g.fillPoints([{ x: 0, y: -size }, { x: size * 0.8, y: 0 }, { x: 0, y: size }, { x: -size * 0.8, y: 0 }], true);
                        g.strokePoints([{ x: 0, y: -size }, { x: size * 0.8, y: 0 }, { x: 0, y: size }, { x: -size * 0.8, y: 0 }], true);
                    }
                    g.setPosition(CENTER_X + (p.dx || 0), CENTER_Y + (p.dy !== undefined ? p.dy : 55));
                    g.setDepth(1);
                    this.monster.chest_gem = [g];
                    return `Drew ${shape} chest gem size=${size} at (${Math.round(g.x)}, ${Math.round(g.y)}).`;
                },
            },
        };
    }

    connectToBridge() {
        this.ws = new WebSocket('ws://localhost:8081');

        this.ws.onopen = () => {
            this.connected = true;
            this.statusText.setText('bridge connected');
            this.statusText.setColor('#6f6');
        };

        // IMPORTANT: this handler never touches game objects.
        // It only enqueues. update() applies changes on Phaser's schedule.
        this.ws.onmessage = (event) => {
            this.commandQueue.push(JSON.parse(event.data));
        };

        this.ws.onclose = () => {
            this.connected = false;
            this.statusText.setText('bridge disconnected — retrying...');
            this.statusText.setColor('#f66');
            setTimeout(() => this.connectToBridge(), 1000);
        };
        this.ws.onerror = () => { /* onclose fires next; retry happens there */ };
    }

    update() {
        // Handle tool requests coming from the MCP server
        while (this.commandQueue.length > 0) {
            const msg = this.commandQueue.shift();
            let result;
            try {
                result = this.executeCommand(msg.command, msg.params);
            } catch (err) {
                result = `Error executing ${msg.command}: ${err.message}`;
            }
            if (result instanceof Promise) {
                result.then((res) =>
                    this.ws.send(JSON.stringify({ id: msg.id, result: res })));
            } else {
                this.ws.send(JSON.stringify({ id: msg.id, result }));
            }
        }
    }

    clearMonster() {
        for (const part of Object.values(this.monster).flat()) {
            if (part && part.destroy) part.destroy();
        }
        this.monster = {};
    }

    applyTransform(img, p) {
        const tint = normalizeHexColor(p.tint);
        if (tint) {
            img.setTint(parseInt(tint.slice(1), 16));
            img.partTint = tint;  // remembered so describe_monster_colors can report it
        }
        if (p.scaleX !== undefined) img.scaleX = p.scaleX;
        if (p.scaleY !== undefined) img.scaleY = p.scaleY;
        if (p.angle !== undefined) img.setAngle(p.angle);
        return img;
    }

    // Capture the full state of every part on the canvas — texture key plus
    // all transform data — so any monster can be reproduced exactly. Used by
    // both get_monster_state and take_screenshot's sidecar JSON.
    captureMonsterState() {
        const captureImg = (img) => ({
            texture: img.texture.key,
            x: Math.round(img.x),
            y: Math.round(img.y),
            scaleX: +img.scaleX.toFixed(3),
            scaleY: +img.scaleY.toFixed(3),
            angle: Math.round(img.angle),
            tint: img.partTint || null,
            flipX: img.flipX || false,
        });
        const captureGraphics = (g) => ({
            kind: 'graphics',
            x: Math.round(g.x),
            y: Math.round(g.y),
            visible: g.visible,
        });
        const state = {};
        if (this.monster.body) state.body = captureImg(this.monster.body);
        if (this.monster.arms) state.arms = this.monster.arms.map(captureImg);
        if (this.monster.legs) state.legs = this.monster.legs.map(captureImg);
        if (this.monster.eyes) state.eyes = this.monster.eyes.map(captureImg);
        if (this.monster.mouth) state.mouth = captureImg(this.monster.mouth);
        if (this.monster.antennas) state.antennas = this.monster.antennas.map(captureImg);
        if (this.monster.kelp_antennas) state.kelp_antennas = this.monster.kelp_antennas.map(captureGraphics);
        if (this.monster.barnacle_spots) state.barnacle_spots = this.monster.barnacle_spots.map(captureGraphics);
        if (this.monster.halo) state.halo = this.monster.halo.map(captureGraphics);
        if (this.monster.chest_gem) state.chest_gem = this.monster.chest_gem.map(captureGraphics);
        return state;
    }

    executeCommand(command, params) {
        switch (command) {
            case 'clear_monster':
                this.clearMonster();
                return 'Monster cleared.';

            case 'create_body': {
                this.clearMonster();  // provided in starter code
                const key = `body_${params.color}${params.shape}`;
                const body = this.add.image(CENTER_X + (params.dx || 0), CENTER_Y + (params.dy || 0), key);
                this.applyTransform(body, params);
                this.monster.body = body;
                const bodyBase = baseColorForKey(key);
                return `Created a ${params.color} type-${params.shape} body${tintNote(bodyBase.label, bodyBase.hex, normalizeHexColor(params.tint))}.`;
            }
            case 'add_arms': {
                if (!this.monster.body) return 'Error: no body exists yet. Call create_body first.';
                const key = `arm_${params.color}${params.pose}`;
                const off = PARTS.arm.offset;  // from the manifest
                const dx = params.dx || 0;
                const dy = params.dy || 0;

                const rightArm = this.add.image(CENTER_X + off.x + dx, CENTER_Y + off.y + dy, key);
                this.applyTransform(rightArm, params);
                const leftArm = this.add.image(CENTER_X - off.x + dx, CENTER_Y + off.y + dy, key)
                    .setFlipX(true);
                this.applyTransform(leftArm, params);

                this.monster.arms = [leftArm, rightArm];
                const armBase = baseColorForKey(key);
                return `Added a mirrored pair of ${params.color} arms${tintNote(armBase.label, armBase.hex, normalizeHexColor(params.tint))}.`;
            }
            case 'add_legs': {
                if (!this.monster.body) return 'Error: no body exists yet. Call create_body first.';
                if (this.monster.legs) this.monster.legs.forEach(l => l && l.destroy && l.destroy());
                const key = `leg_${params.color}${params.shape}`;
                const off = PARTS.leg.offset;
                const dx = params.dx || 0;
                const dy = params.dy || 0;

                const rightLeg = this.add.image(CENTER_X + off.x + dx, CENTER_Y + off.y + dy, key);
                this.applyTransform(rightLeg, params);
                const leftLeg = this.add.image(CENTER_X - off.x + dx, CENTER_Y + off.y + dy, key)
                    .setFlipX(true);
                this.applyTransform(leftLeg, params);

                this.monster.legs = [leftLeg, rightLeg];
                const legBase = baseColorForKey(key);
                return `Added a mirrored pair of ${params.color} legs${tintNote(legBase.label, legBase.hex, normalizeHexColor(params.tint))}.`;
            }

            case 'add_eyes': {
                if (!this.monster.body) return 'Error: no body exists yet. Call create_body first.';
                if (this.monster.eyes) this.monster.eyes.forEach(e => e && e.destroy && e.destroy());
                const off = PARTS.eye.offset;
                const spacing = PARTS.eye.spacing;
                const eyes = params.eyes;
                const n = eyes.length;

                this.monster.eyes = eyes.map((spec, i) => {
                    const key = `eye_${spec.style}`;
                    const baseX = spec.offsetX !== undefined
                        ? CENTER_X + off.x + spec.offsetX
                        : CENTER_X + off.x + (i * spacing - (n - 1) * spacing / 2);
                    const baseY = CENTER_Y + off.y + (spec.offsetY !== undefined ? spec.offsetY : 0);
                    const eye = this.add.image(baseX + (spec.dx || 0), baseY + (spec.dy || 0), key);
                    this.applyTransform(eye, spec);
                    return eye;
                });
                return `Added ${n} eye(s): ${eyes.map(e => {
                    const eb = baseColorForKey(`eye_${e.style}`);
                    return e.style + tintNote(eb.label, eb.hex, normalizeHexColor(e.tint));
                }).join(', ')}.`;
            }

            case 'add_mouth': {
                if (!this.monster.body) return 'Error: no body exists yet. Call create_body first.';
                if (this.monster.mouth && this.monster.mouth.destroy) this.monster.mouth.destroy();
                const key = params.style ? `mouth_${params.style}` : `mouth${params.shape}`;
                const off = PARTS.mouth.offset;

                const mouth = this.add.image(CENTER_X + off.x + (params.dx || 0), CENTER_Y + off.y + (params.dy || 0), key);
                this.applyTransform(mouth, params);
                this.monster.mouth = mouth;
                const mouthBase = baseColorForKey(key);
                return `Added ${params.style ? params.style : 'shape ' + params.shape} mouth${tintNote(mouthBase.label, mouthBase.hex, normalizeHexColor(params.tint))}.`;
            }

            case 'add_antennas': {
                if (!this.monster.body) return 'Error: no body exists yet. Call create_body first.';
                if (this.monster.antennas) this.monster.antennas.forEach(a => a && a.destroy && a.destroy());
                const key = `detail_${params.color}_antenna_${params.size}`;
                const off = PARTS.antenna.offset;
                const spacing = PARTS.antenna.spacing;
                const dx = params.dx || 0;
                const dy = params.dy || 0;

                const rightAntenna = this.add.image(CENTER_X + off.x + spacing / 2 + dx, CENTER_Y + off.y + dy, key);
                this.applyTransform(rightAntenna, params);
                const leftAntenna = this.add.image(CENTER_X + off.x - spacing / 2 + dx, CENTER_Y + off.y + dy, key)
                    .setFlipX(true);
                this.applyTransform(leftAntenna, params);

                this.monster.antennas = [leftAntenna, rightAntenna];
                const antBase = baseColorForKey(key);
                return `Added a mirrored pair of ${params.color} ${params.size} antennas${tintNote(antBase.label, antBase.hex, normalizeHexColor(params.tint))}.`;
            }

            case 'get_monster_state': {
                const state = this.captureMonsterState();
                if (Object.keys(state).length === 0) return 'Monster is empty.';
                return JSON.stringify(state);
            }

            case 'describe_monster_colors': {
                if (!this.monster.body) return 'No monster on the canvas. Call create_body first.';
                // Ground truth from code: base color comes from the texture key,
                // tint from what applyTransform recorded, effective color and
                // luminance from the math in parts.js.
                const describeImg = (img) => {
                    const base = baseColorForKey(img.texture.key);
                    const tint = img.partTint || null;
                    const eff = (tint && base.hex) ? effectiveColor(base.hex, tint) : base.hex;
                    return { base, tint, eff, lum: eff ? luminance(eff) : null };
                };
                const fmt = (name, img, bodyLum) => {
                    const d = describeImg(img);
                    if (d.lum === null) return `${name}: ${img.texture.key} (no base color data)`;
                    let s = `${name}: base ${d.base.label} ${d.base.hex}`;
                    s += d.tint ? `, tint ${d.tint} -> effective \u2248 ${d.eff}` : ', no tint';
                    s += `, luminance ${d.lum}`;
                    if (bodyLum === null) {
                        s += ' (reference)';
                    } else {
                        const delta = d.lum - bodyLum;
                        s += ` (${delta >= 0 ? '+' : ''}${delta} vs body)`;
                    }
                    return s;
                };
                const bodyLum = describeImg(this.monster.body).lum;
                const rows = [fmt('body', this.monster.body, null)];
                if (this.monster.arms) rows.push(fmt('arms (pair)', this.monster.arms[0], bodyLum));
                if (this.monster.legs) rows.push(fmt('legs (pair)', this.monster.legs[0], bodyLum));
                if (this.monster.eyes) this.monster.eyes.forEach((e, i) => rows.push(fmt(`eye ${i + 1}`, e, bodyLum)));
                if (this.monster.mouth) rows.push(fmt('mouth', this.monster.mouth, bodyLum));
                if (this.monster.antennas) rows.push(fmt('antennas (pair)', this.monster.antennas[0], bodyLum));
                return 'Monster color report (luminance 0-255, delta = part minus body):\n' + rows.join('\n');
            }

            case 'list_experimental_commands': {
                const names = Object.keys(this.experimental);
                if (names.length === 0) return 'No experimental commands yet.';
                return JSON.stringify(names.map(n => ({
                    name: n,
                    description: this.experimental[n].description,
                    params: this.experimental[n].params,
                })), null, 2);
            }

            case 'build_monster': {
                if (!params.body) return 'Error: body params are required for build_monster.';
                const results = [];
                results.push(this.executeCommand('create_body', params.body));
                if (params.arms) results.push(this.executeCommand('add_arms', params.arms));
                if (params.legs) results.push(this.executeCommand('add_legs', params.legs));
                if (params.eyes) results.push(this.executeCommand('add_eyes', { eyes: params.eyes }));
                if (params.mouth) results.push(this.executeCommand('add_mouth', params.mouth));
                if (params.antennas) results.push(this.executeCommand('add_antennas', params.antennas));
                return `Built monster. ${results.join(' ')}`;
            }

            case 'take_screenshot': {
                // Returns JSON string { b64, state } so the server can save
                // both the PNG and a reproducible sidecar in one round-trip.
                return new Promise((resolve) => {
                    this.game.renderer.snapshot((image) => {
                        const b64 = image.src.split(',')[1];
                        const state = this.captureMonsterState();
                        resolve(JSON.stringify({ b64, state }));
                    });
                });
            }

            default: {
                // Experimental commands: if the command name matches a
                // registry entry, invoke its handler. This is the escape
                // hatch — new capabilities land here without touching index.js.
                const exp = this.experimental[command];
                if (exp) return exp.handler(params);
                return `Unknown command: ${command}`;
            }
        }
    }
}
