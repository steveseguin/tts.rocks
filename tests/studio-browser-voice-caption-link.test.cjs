const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const match = html.match(/function paramsFromTTS\(\)\{[\s\S]*?\r?\n        \}\r?\n\r?\n        function paramsFromURL/);
assert.ok(match, 'link builder must be present');
const fn = match[0].replace(/\r?\n\r?\n        function paramsFromURL$/, '');

function params(engine, voice, overrides = {}) {
    const values = {
        engineSelect: engine, voiceSelect: voice, languageSelect: 'en-US',
        speedSlider: '1.2', pitchSlider: '0.9', ...overrides,
    };
    const document = { getElementById: id => ({ value: values[id] || '' }) };
    const result = vm.runInNewContext(fn + '; paramsFromTTS()', { document, window: { TTS: {} } });
    return JSON.parse(JSON.stringify(result));
}

test('Browser Native preserves the selected voice in Caption.Ninja params', () => {
    const result = params('browser', 'Example voice B (EN)');
    assert.deepEqual(result, {
        tts: 'en-US', rate: 1.2, pitch: 0.9,
        ttsprovider: 'system', voice: 'Example voice B (EN)',
    });
});

test('Browser Native omits voice when none is selected', () => {
    assert.deepEqual(params('browser', ''), {
        tts: 'en-US', rate: 1.2, pitch: 0.9, ttsprovider: 'system',
    });
});

test('System voice parameters preserve punctuation and Unicode', () => {
    const chosen = 'Français & English';
    assert.equal(params('system', chosen).voice, chosen);
});

test('Local engines still use provider-specific voice fields', () => {
    const choices = { kokoro: 'voicekokoro', piper: 'pipervoice', espeak: 'espeakvoice', kitten: 'kittenvoice' };
    for (const [engine, key] of Object.entries(choices)) {
        const result = params(engine, 'mock-local-voice');
        assert.equal(result.ttsprovider, engine);
        assert.equal(result.ttslib, 'rocks');
        assert.equal(result[key], 'mock-local-voice');
        assert.equal('voice' in result, false);
    }
});
