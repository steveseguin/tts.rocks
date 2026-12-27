const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
const studioSource = read('document-studio.js').replace(/^import .*\r?\n/gm, '').replace(/^export /gm, '');
const textSource = read('document-import.js').split('export async function readDocument')[0].replace(/^export /gm, '');
const clearSource = read('main-enhanced-v2.js').match(/    clearText\(\) \{[\s\S]*?\r?\n    \}/)[0];

function fixture() {
    let resolve, reject;
    const pending = new Promise((yes, no) => { resolve = yes; reject = no; });
    const nodes = new Map();
    const node = () => ({
        value: '', disabled: false, classList: { toggle() {} },
        dataset: {}, parentElement: {}, handlers: {},
        addEventListener(event, callback) { this.handlers[event] = callback; },
        dispatchEvent(event) { this.handlers[event.type]?.(event); },
        removeAttribute() {}, load() {}, replaceChildren() {}
    });
    const document = { getElementById(id) {
        if (!nodes.has(id)) nodes.set(id, node());
        return nodes.get(id);
    } };
    class Event { constructor(type) { this.type = type; } }
    class Controller {
        constructor() { this.signal = { aborted: false, throwIfAborted() {
            if (this.aborted) throw new Error('aborted');
        } }; }
        abort() { this.signal.aborted = true; }
    }
    const Studio = new Function('document', 'window', 'CustomEvent', 'AbortController', 'readDocument',
        textSource + '\n' + studioSource + '\nreturn DocumentStudio')(
        document, { dispatchEvent() {} }, Event, Controller, () => pending);
    const app = {
        settings: {}, textInput: node(), downloadBtn: node(),
        updateGenerateButtonState() {}, updateCharCount() {}, updateStudioControls() {}
    };
    app.textInput.value = 'old text';
    const studio = new Studio(app);
    const oldRecording = {};
    studio.episode = oldRecording;
    studio.script = 'old text';
    const edit = value => { app.textInput.value = value; app.textInput.dispatchEvent(new Event('input')); };
    // Exercise the actual Clear method, not a fabricated user event.
    const clear = new Function('Event', 'return ({' + clearSource + '}).clearText')(Event).bind(app);
    const finish = () => resolve({ text: 'file text', warning: 'Review document' });
    return { studio, app, oldRecording, edit, clear, finish, reject };
}

test('unchanged editor receives imported text and resets old recording', async () => {
    const f = fixture();
    const result = f.studio.import({ name: 'document.txt' });
    f.finish();
    await result;
    assert.equal(f.app.textInput.value, 'file text');
    assert.equal(f.studio.episode, null);
    assert.equal(f.studio.state, 'ready');
    assert.equal(f.studio.importing, false);
});

for (const [name, mutate, expected] of [
    ['typing', f => f.edit('new text'), 'new text'],
    ['Clear', f => f.clear(), ''],
    ['typing the same text again', f => { f.edit('different'); f.edit('old text'); }, 'old text'],
    ['programmatic text update without event', f => { f.app.textInput.value = 'new text'; }, 'new text']
]) {
    test(name + ' during import preserves subsequent edits and previous recording', async () => {
        const f = fixture();
        const result = f.studio.import({ name: 'document.txt' });
        mutate(f);
        f.finish();
        await assert.rejects(result, /Text changed while importing/);
        assert.equal(f.app.textInput.value, expected);
        assert.equal(f.studio.episode, f.oldRecording);
        assert.equal(f.studio.importing, false);
        assert.equal(f.studio.state, 'error');
    });
}

test('read error preserves edits and previous recording', async () => {
    const f = fixture();
    const result = f.studio.import({ name: 'document.txt' });
    f.edit('new text');
    f.reject(new Error('Failed to read'));
    await assert.rejects(result, /Failed to read/);
    assert.equal(f.app.textInput.value, 'new text');
    assert.equal(f.studio.episode, f.oldRecording);
    assert.equal(f.studio.importing, false);
});

test('cancel preserves edits even if pending reader resolves', async () => {
    const f = fixture();
    const result = f.studio.import({ name: 'document.txt' });
    f.edit('new text');
    f.studio.cancel();
    f.finish();
    await assert.rejects(result, /aborted/);
    assert.equal(f.app.textInput.value, 'new text');
    assert.equal(f.studio.episode, f.oldRecording);
    assert.equal(f.studio.importing, false);
    assert.match(f.studio.message, /Import cancelled/);
});
