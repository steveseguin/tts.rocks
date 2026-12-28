const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const root = path.resolve(__dirname, '..');
const appSource = fs.readFileSync(path.join(root, 'main-enhanced-v2.js'), 'utf8')
    .replace(/^import .*$/gm, '')
    .replace(/\/\/ Initialize the app when DOM is ready[\s\S]*$/, '')
    .replace(/import\.meta\.url/g, "'https://example.invalid/main.js'");
const documentSource = fs.readFileSync(path.join(root, 'document-studio.js'), 'utf8');
const listener = documentSource.match(/app\.textInput\.addEventListener\('input', \(\) => \{[\s\S]*?\n        \}\);/);
assert.ok(listener, 'document input listener is present');

// Text-only stubs: exercise actual handlers without importing the browser
// application, a model, or any media/network dependency.
async function fixture(method, scenario) {
    const listeners = [], notices = [];
    let events = 0, count = 0, resolve;
    const result = new Promise(yes => { resolve = yes; });
    const transform = () => scenario === 'failure' ? Promise.reject(new Error('synthetic text failure')) : result;
    const app = {
        textInput: {
            value: 'original',
            addEventListener(name, fn) { assert.equal(name, 'input'); listeners.push(fn); },
            dispatchEvent(event) {
                assert.equal(event.type, 'input');
                assert.equal(event.bubbles, true);
                events++;
                for (const fn of listeners) fn();
            }
        },
        languageSelect: { value: 'fr-FR' },
        chromeAI: {
            detector: { detect: async () => [{ detectedLanguage: 'en' }] },
            summarizer: { summarize: transform }
        },
        aiMonitor: () => ({}),
        checkAIText: value => value,
        showStatus() {},
        updateCharCount() { count++; }
    };
    app.textInput.addEventListener('input', () => app.updateCharCount());
    const studio = {
        active: true, parts: scenario === 'empty' ? [] : [{}],
        episode: scenario === 'empty' ? null : {},
        script: 'original', separate: false, textRevision: 0,
        update(message) { notices.push(message); }
    };
    new Function('app', 'el', listener[0]).call(studio, app, () => ({ checked: false }));
    const button = { disabled: false };
    const document = { getElementById: () => button };
    const Translator = { availability: async () => 'available',
        create: async () => ({ translate: transform, destroy() {} }) };
    const Rewriter = { create: async () => ({ rewrite: transform, destroy() {} }) };
    const Event = class { constructor(type, options) { this.type = type; this.bubbles = options.bubbles; } };
    const TTSApp = new Function('document', 'Translator', 'Rewriter', 'Event', 'console',
        appSource + '\nreturn TTSApp;')(document, Translator, Rewriter, Event, { error() {} });
    const run = TTSApp.prototype[method].call(app);
    // The result is deferred while the operator can still edit the text.
    if (scenario === 'stale') app.textInput.value = 'operator edit';
    if (scenario !== 'failure') resolve(scenario === 'same' ? 'original' : 'new text');
    await run;
    return { text: app.textInput.value, events, count, notices, buttonDisabled: button.disabled };
}

for (const method of ['translateText', 'summarizeText', 'improveText']) {
    test(method + ' notifies Studio when text changes after a recording', async () => {
        const updated = await fixture(method, 'recorded');
        assert.equal(updated.text, 'new text');
        assert.deepEqual(updated.notices, ['Text changed. Generate Episode starts a new recording. Downloads still contain the previous script.']);
        assert.equal(updated.events, 1);
        assert.equal(updated.count, 1);
        assert.equal(updated.buttonDisabled, false);
    });
    test(method + ' keeps empty and unchanged recordings, newer text and failed operations intact', async () => {
        for (const scenario of ['empty', 'same', 'stale', 'failure']) {
            const actual = await fixture(method, scenario);
            const successful = scenario === 'empty' || scenario === 'same';
            assert.equal(actual.text, scenario === 'empty' ? 'new text' : scenario === 'stale' ? 'operator edit' : 'original');
            assert.deepEqual(actual.notices, []);
            assert.equal(actual.events, successful ? 1 : 0);
            assert.equal(actual.count, successful ? 1 : 0);
            assert.equal(actual.buttonDisabled, false);
        }
    });
}
