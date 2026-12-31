const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const source = fs.readFileSync(path.join(__dirname, '..', 'main-enhanced-v2.js'), 'utf8');

// Only compile the actual selector/settings methods and the pre-side-effect
// generation guards, with a fake select, storage, DOM and provider listing.
async function fixture(source, assert) {
    const methods = (start, end) => {
        const a = source.indexOf(start), b = source.indexOf(end, a + start.length);
        assert.ok(a >= 0 && b > a, start);
        return source.slice(a, b);
    };
    assert.ok(source.includes("if (engine !== 'elevenlabs' && saved &&"), 'engine switch must not bypass confirmation');
    assert.ok(source.includes("if (this.currentEngine === 'elevenlabs') this.confirmElevenLabsVoice();"), 'user change must confirm');
    const constants = methods('const legacyElevenLabsVoiceIds', 'class TTSApp');
    const selection = methods('    elevenLabsVoiceEntry(', '    set openAIRealtimePort');
    const shared = methods('    setVoices(', '    async onEngineChange(');
    const save = methods('    saveSettings()', '    readStorage(');
    const refresh = methods('    async refreshAPIVoices()', '    saveAPIKey()');
    const generatePrefix = methods('    async generateSpeech()', '        this.isGenerating = true;') +
        '        this.reachedRecordingClear = true;\n    }\n';
    const apiPrefix = methods('    async generateWithAPI(', '        const speed = Number(this.speedSlider.value);') +
        '        this.reachedApiRequest = true;\n    }\n';

    class Option {
        constructor(text, value) { this.textContent = text; this.value = value; }
    }
    class Select {
        constructor() { this.options = []; this.value = ''; }
        add(option) { this.options.push(option); if (this.options.length === 1) this.value = option.value; }
        replaceChildren() { this.options = []; this.value = ''; }
    }
    const element = { value: '', checked: false };
    const document = { getElementById: () => element };
    const localStorage = { setItem() {} };
    let reply = { voices: [] };
    let voiceListRequests = 0;
    const fetch = async () => {
        voiceListRequests++;
        return { ok: true, json: async () => reply };
    };
    class AbortController { constructor() { this.signal = { aborted: false }; } abort() { this.signal.aborted = true; } }
    const App = new Function('Option', 'document', 'localStorage', 'fetch', 'AbortController', constants +
        'return class {\n' + selection + shared + save + refresh + generatePrefix + apiPrefix + '}')(Option, document, localStorage, fetch, AbortController);
    function app(saved) {
        const a = new App();
        Object.assign(a, {
            currentEngine: 'elevenlabs', accountVoices: {}, apiKeyInput: { value: 'mock-key' },
            voiceSelect: new Select(), languageSelect: { value: 'en' },
            settings: { voices: saved ? { elevenlabs: saved, 'elevenlabs:en': saved } : {}, },
            podcastVoices: {}, speedSlider: element, pitchSlider: element,
            stabilitySlider: element, similaritySlider: element, textInput: { value: 'Text only' },
            library: { currentName: () => 'selected' }, textLimit: () => 1000,
            showStatus: message => { a.lastStatus = message; }
        });
        return a;
    }
    const account = (a, voices) => { a.accountVoices.elevenlabs = { key: a.apiKeyInput.value, voices }; };
    const select = (a, id) => { a.voiceSelect.value = id; a.confirmElevenLabsVoice(); a.saveSettings(); };

    // No account list, removed saved custom ID, and fresh account are never
    // silently redirected to the provider's first available voice.
    const missing = app('missing-id');
    missing.setElevenLabsVoices();
    missing.saveSettings();
    assert.equal(missing.voiceSelect.value, '');
    assert.equal(missing.savedVoice(), 'missing-id');
    reply = { voices: [{ voice_id: 'available-id', name: 'Other' }] };
    await missing.refreshAPIVoices();
    assert.equal(missing.voiceSelect.value, '');
    assert.equal(missing.savedVoice(), 'missing-id');
    await missing.generateSpeech();
    assert.equal(missing.reachedRecordingClear, undefined);
    await assert.rejects(missing.generateWithAPI('elevenlabs', 'text'), /choose a voice/);
    assert.equal(missing.reachedApiRequest, undefined);
    const fresh = app();
    await fresh.refreshAPIVoices();
    assert.equal(fresh.voiceSelect.value, '');
    select(fresh, 'available-id');
    await fresh.generateSpeech();
    assert.equal(fresh.reachedRecordingClear, true);
    await fresh.generateWithAPI('elevenlabs', 'text');
    assert.equal(fresh.reachedApiRequest, true);

    // Prior custom IDs still round-trip; a built-in ID under another label
    // requires an actual explicit choice even if the account returns that ID.
    const retained = app('available-id');
    account(retained, [['available-id', 'Other']]);
    retained.setElevenLabsVoices();
    assert.equal(retained.voiceSelect.value, 'available-id');
    const legacy = '21m00Tcm4TlvDq8ikWAM';
    const redirected = app(legacy);
    account(redirected, [[legacy, 'Different speaker']]);
    redirected.setElevenLabsVoices();
    assert.equal(redirected.voiceSelect.value, '');
    redirected.saveSettings();
    assert.equal(redirected.savedVoice(), legacy);
    select(redirected, legacy);
    assert.equal(redirected.isElevenLabsVoiceVerified(), true);
    redirected.setElevenLabsVoices();
    assert.equal(redirected.voiceSelect.value, legacy);
    account(redirected, [[legacy, 'Changed again']]);
    redirected.setElevenLabsVoices();
    assert.equal(redirected.voiceSelect.value, '');

    // Key changes or empty account lists cannot authorize a stale selection.
    retained.apiKeyInput.value = 'new-mock-key';
    assert.equal(retained.isElevenLabsVoiceVerified(), false);
    await retained.generateSpeech();
    assert.equal(retained.reachedRecordingClear, undefined);
    retained.setElevenLabsVoices();
    assert.equal(retained.voiceSelect.value, '');
    assert.equal(retained.savedVoice(), 'available-id');
    reply = { voices: [] };
    await fresh.refreshAPIVoices();
    assert.equal(fresh.voiceSelect.value, '');
    assert.equal(fresh.savedVoice(), 'available-id');
    assert.equal(fresh.isElevenLabsVoiceVerified(), false);

    // Other providers still use the original generic selector fallback.
    const google = app();
    google.currentEngine = 'google';
    google.setVoices([['google-first', 'First']]);
    google.saveSettings();
    assert.equal(google.voiceSelect.value, 'google-first');
    assert.equal(google.savedVoice(), 'google-first');
    assert.equal(voiceListRequests, 3);
}
fixture(source, assert).then(() => console.log('PASS ElevenLabs account selection, explicit legacy confirmation, saved ID, key/empty-list guards, and Google fallback')).catch(error => {
    console.error(error);
    process.exitCode = 1;
});
