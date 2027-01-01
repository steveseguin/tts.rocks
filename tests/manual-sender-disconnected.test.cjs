const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const html = fs.readFileSync(path.join(__dirname, '..', 'manual-sender.html'), 'utf8');
const match = html.match(/function send\(kind\)\{[\s\S]*?\r?\n      \}\r?\n      function log/);
assert.ok(match, 'manual sender function must be present');
const fn = match[0].replace(/\r?\n      function log$/, '');

// WebSocket.send throws during CONNECTING, but silently discards in CLOSING/CLOSED.
function send(state, kind, throws = false) {
    const textEl = { value: 'Example caption' };
    const wire = [], logs = [], statuses = [];
    const socket = {
        readyState: state,
        send(payload) {
            if (throws || state === 0) throw new Error('Mock send rejected');
            if (state === 1) wire.push(JSON.parse(payload));
        },
    };
    const sandbox = {
        socket, WebSocket: { OPEN: 1 }, counter: 0, textEl, joinedRoom: 'fixture-room',
        roomEl: { value: 'fixture-room' }, labelEl: { value: 'Example label' },
        localStorage: { setItem() {} },
        status: text => statuses.push(text), log: text => logs.push(text), console: { warn() {} },
    };
    vm.runInNewContext(fn + '; send(' + JSON.stringify(kind) + ')', sandbox);
    return { remaining: textEl.value, wire, logs, statuses };
}

test('Final on OPEN sends once and clears the input', () => {
    assert.deepEqual(send(1, 'final'), {
        remaining: '', wire: [{ msg: true, id: 1, label: 'Example label', final: 'Example caption' }],
        logs: ['→ FINAL: Example caption'], statuses: [],
    });
});

for (const [name, state] of [['CONNECTING', 0], ['CLOSING', 2], ['CLOSED', 3]]) {
    test('Final on ' + name + ' retains text and does not log success', () => {
        assert.deepEqual(send(state, 'final'), {
            remaining: 'Example caption', wire: [], logs: [],
            statuses: ['Not connected yet. Your text is retained; retry when connected.'],
        });
    });
}

test('Thrown OPEN send retains text and displays failure', () => {
    assert.deepEqual(send(1, 'final', true), {
        remaining: 'Example caption', wire: [], logs: [],
        statuses: ['Send failed. Your text is retained; retry when connected.'],
    });
});

test('Interim on OPEN sends once without clearing the input', () => {
    assert.deepEqual(send(1, 'interm'), {
        remaining: 'Example caption', wire: [{ msg: true, id: 1, label: 'Example label', interm: 'Example caption' }],
        logs: ['→ INTERM: Example caption'], statuses: [],
    });
});

const scriptMatch = html.match(/<script>\s*([\s\S]*?)<\/script>/);
assert.ok(scriptMatch, 'manual sender full script must be present');
function page() {
    const ids = ['room', 'label', 'text', 'status', 'log', 'send', 'stream', 'clear'];
    const elements = Object.fromEntries(ids.map(id => [id, {
        value: '', textContent: '', addEventListener() {}
    }]));
    const sockets = [], timers = [], storage = {};
    class MockSocket {
        static OPEN = 1;
        constructor() {
            this.readyState = 0;
            this.joined = '';
            this.wire = [];
            sockets.push(this);
        }
        open() { this.readyState = 1; this.onopen?.(); }
        send(raw) {
            if (this.readyState === 0) throw new Error('Mock CONNECTING send');
            if (this.readyState !== 1) return;
            const p = JSON.parse(raw);
            if ('join' in p) {
                if (this.rejectJoin) throw new Error('Mock join failed');
                this.joined = p.join;
            }
            this.wire.push({ room: this.joined, payload: p });
        }
        close() { if (this.readyState !== 3) this.readyState = 2; }
        fireClose() { this.readyState = 3; this.onclose?.(); }
    }
    vm.runInNewContext(scriptMatch[1], {
        location: { search: '?room=RoomA' },
        URLSearchParams, WebSocket: MockSocket,
        document: { getElementById: id => elements[id] },
        localStorage: {
            getItem: k => storage[k] || null,
            setItem: (k, v) => { storage[k] = v; }
        },
        setTimeout: fn => { timers.push(fn); return timers.length; },
        console: { warn() {} }
    });
    return { elements, sockets, timers, storage };
}
const messages = ws => ws.wire.filter(x => x.payload.msg === true);

test('Editing the room retains a final until the new socket is joined', () => {
    const { elements: e, sockets: s, timers, storage } = page();
    s[0].open();
    e.room.value = 'RoomB';
    e.text.value = 'Example caption';
    e.send.onclick();
    assert.equal(messages(s[0]).length, 0);
    assert.equal(e.text.value, 'Example caption');
    assert.equal(e.log.textContent, '');
    assert.equal(s.length, 2);
    assert.equal(storage.cn_room_id, 'RoomB');
    assert.ok(e.status.textContent.includes('Your text is retained'));
    s[0].onerror(new Error('Stale error'));
    s[0].fireClose();
    s[0].onopen();
    assert.equal(timers.length, 0);
    assert.equal(s[1].readyState, 0);
    assert.equal(s[1].wire.length, 0);
    s[1].open();
    assert.deepEqual(s[1].wire, [{ room: 'RoomB', payload: { join: 'RoomB' } }]);
    assert.equal(e.text.value, 'Example caption');
    e.send.onclick();
    assert.deepEqual(messages(s[1]), [{ room: 'RoomB', payload: { msg: true, id: 1, final: 'Example caption' } }]);
    assert.equal(e.text.value, '');
    assert.equal(e.log.textContent.trim(), '→ FINAL: Example caption');
});

test('Editing the room again while CONNECTING joins the latest room and never auto-sends', () => {
    const { elements: e, sockets: s } = page();
    s[0].open();
    e.room.value = 'RoomB';
    e.text.value = 'Interim caption';
    e.stream.onclick();
    assert.equal(messages(s[0]).length, 0);
    assert.equal(e.text.value, 'Interim caption');
    assert.equal(e.log.textContent, '');
    assert.equal(s.length, 2);
    e.room.value = 'RoomC';
    e.send.onclick();
    assert.equal(s.length, 2);
    assert.equal(e.text.value, 'Interim caption');
    assert.equal(s[1].wire.length, 0);
    s[1].open();
    assert.deepEqual(s[1].wire, [{ room: 'RoomC', payload: { join: 'RoomC' } }]);
    assert.equal(e.text.value, 'Interim caption');
    e.stream.onclick();
    assert.deepEqual(messages(s[1]), [{ room: 'RoomC', payload: { msg: true, id: 1, interm: 'Interim caption' } }]);
    assert.equal(e.text.value, 'Interim caption');
    e.send.onclick();
    assert.deepEqual(messages(s[1]).map(x => x.payload.id), [1, 2]);
    assert.equal(messages(s[1])[1].room, 'RoomC');
    assert.equal(e.text.value, '');
});

test('Disconnected edits retain text; reconnect joins latest room and a stale timer cannot replace it', () => {
    const { elements: e, sockets: s, timers } = page();
    s[0].open();
    s[0].fireClose();
    assert.equal(timers.length, 1);
    e.room.value = 'RoomB';
    e.text.value = 'Retry text';
    e.send.onclick();
    assert.equal(e.text.value, 'Retry text');
    assert.equal(messages(s[0]).length, 0);
    const reconnect = timers.shift();
    reconnect();
    assert.equal(s.length, 2);
    s[1].open();
    assert.equal(s[1].joined, 'RoomB');
    // Adversarial re-invocation of a captured old timer, not a claim that browsers fire a timer twice.
    reconnect();
    assert.equal(s.length, 2);
    assert.equal(s[1].readyState, 1);
    assert.equal(e.text.value, 'Retry text');
    assert.equal(messages(s[1]).length, 0);
    e.send.onclick();
    assert.deepEqual(messages(s[1]), [{ room: 'RoomB', payload: { msg: true, id: 1, final: 'Retry text' } }]);
    assert.equal(e.text.value, '');
});

test('Join throwing leaves text intact and requires explicit retry after reconnect', () => {
    const { elements: e, sockets: s, timers } = page();
    e.text.value = 'Join failure';
    s[0].rejectJoin = true;
    s[0].open();
    assert.equal(s[0].readyState, 2);
    assert.equal(s[0].joined, '');
    assert.ok(e.status.textContent.includes('Could not join'));
    e.send.onclick();
    assert.equal(e.text.value, 'Join failure');
    assert.equal(e.log.textContent, '');
    assert.equal(messages(s[0]).length, 0);
    s[0].fireClose();
    timers.shift()();
    s[1].open();
    assert.equal(messages(s[1]).length, 0);
    assert.equal(e.text.value, 'Join failure');
    e.send.onclick();
    assert.deepEqual(messages(s[1]), [{ room: 'RoomA', payload: { msg: true, id: 1, final: 'Join failure' } }]);
    assert.equal(e.text.value, '');
});
