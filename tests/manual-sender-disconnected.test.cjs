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
        socket, WebSocket: { OPEN: 1 }, counter: 0, textEl,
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
