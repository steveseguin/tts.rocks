const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const source = fs.readFileSync(path.join(__dirname, '..', 'main-enhanced-v2.js'), 'utf8');
const indexSource = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');

// Only compile the actual selector/settings methods and the pre-side-effect
// generation guards, with a fake select, storage, DOM and provider listing.
async function fixture(source, indexSource, assert) {
    const methods = (start, end, file = source) => {
        const a = file.indexOf(start), b = file.indexOf(end, a + start.length);
        assert.ok(a >= 0 && b > a, start);
        return file.slice(a, b);
    };
    assert.ok(source.includes("if (engine !== 'elevenlabs' && saved &&"), 'engine switch must not bypass confirmation');
    assert.ok(source.includes("if (this.currentEngine === 'elevenlabs' && engine !== 'elevenlabs') this.voiceListController?.abort();"), 'engine switch must cancel old account-list request');
    assert.ok(source.includes("if (this.currentEngine === 'elevenlabs') this.confirmElevenLabsVoice();"), 'user change must confirm');
    const constants = methods('const legacyElevenLabsVoiceIds', 'class TTSApp');
    const selection = methods('    elevenLabsVoiceEntry(', '    set openAIRealtimePort');
    const shared = methods('    setVoices(', '    async onEngineChange(');
    const save = methods('    saveSettings()', '    readStorage(');
    const language = methods('    onLanguageChange()', '    updateComputeModeDisplay()');
    const captionParams = methods('        function paramsFromTTS()', '        function paramsFromURL()', indexSource);
    const captionClick = methods("        document.getElementById('cnFromTTS').onclick", "        document.getElementById('cnFromURL').onclick", indexSource);
    const refresh = methods('    async fetchElevenLabsVoices(', '    saveAPIKey()');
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
    let reply = { voices: [], has_more: false, next_page_token: null };
    let voiceListRequests = 0;
    let queued = null;
    const requests = [];
    const fetch = async (url, options) => {
        voiceListRequests++;
        requests.push({ url, options });
        if (queued) {
            assert.ok(queued.length > 0, 'unexpected extra page');
            const item = queued.shift();
            if (typeof item === 'function') return item();
            if (item.httpStatus) return { ok: false, status: item.httpStatus };
            return { ok: true, json: async () => item };
        }
        return { ok: true, json: async () => reply };
    };
    class AbortController { constructor() { this.signal = { aborted: false }; } abort() { this.signal.aborted = true; } }
    const App = new Function('Option', 'document', 'localStorage', 'fetch', 'AbortController', 'window', 'narrationEngines', constants +
        'return class {\n' + selection + shared + save + language + refresh + generatePrefix + apiPrefix + '}')(
            Option, document, localStorage, fetch, AbortController, { TTS: {} }, []);
    function app(saved) {
        const a = new App();
        Object.assign(a, {
            currentEngine: 'elevenlabs', accountVoices: {}, apiKeyInput: { value: 'mock-key' },
            voiceSelect: new Select(), languageSelect: { value: 'en' },
            settings: { voices: saved ? { elevenlabs: saved, 'elevenlabs:en': saved } : {}, },
            podcastVoices: {}, speedSlider: element, pitchSlider: element,
            stabilitySlider: element, similaritySlider: element, textInput: { value: 'Text only' },
            library: { currentName: () => 'selected' }, textLimit: () => 1000,
            updateLanguageOptions() {},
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
    reply = { voices: [{ voice_id: 'available-id', name: 'Other' }], has_more: false, next_page_token: null };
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

    // Rebuild the account selection on each language change before saving.
    const localized = app('en-id');
    localized.settings.voices['elevenlabs:fr'] = 'missing-fr';
    localized.settings.voices['elevenlabs:de'] = 'de-id';
    account(localized, [['en-id', 'English'], ['de-id', 'German']]);
    localized.setElevenLabsVoices();
    localized.languageSelect.value = 'fr';
    localized.onLanguageChange();
    assert.equal(localized.voiceSelect.value, '');
    assert.equal(localized.savedVoice(), 'missing-fr');
    assert.equal(localized.isElevenLabsVoiceVerified(), false);
    localized.languageSelect.value = 'de';
    localized.onLanguageChange();
    assert.equal(localized.voiceSelect.value, 'de-id');
    assert.equal(localized.savedVoice(), 'de-id');
    localized.languageSelect.value = 'en';
    localized.onLanguageChange();
    assert.equal(localized.voiceSelect.value, 'en-id');
    assert.equal(localized.settings.voices['elevenlabs:fr'], 'missing-fr');

    // Current-settings links must not omit the selected speaker and fall back
    // to a legacy/default voice. Capture params only; do not create/open URLs.
    function linkFromStudio(a, model = 'eleven_flash_v2_5') {
        const elements = {
            engineSelect: { value: a.currentEngine },
            voiceSelect: a.voiceSelect, languageSelect: a.languageSelect,
            speedSlider: { value: '1' }, pitchSlider: { value: '1' },
            apiKeyInput: a.apiKeyInput, elevenlabsModel: { value: model },
            cnFromTTS: {}
        };
        let applied = null;
        new Function('document', 'window', 'apply', captionParams + captionClick)(
            { getElementById: id => elements[id] }, { ttsApp: a, TTS: {} },
            params => { applied = params; });
        elements.cnFromTTS.onclick();
        return applied;
    }
    assert.equal(linkFromStudio(missing), null);
    assert.ok(missing.lastStatus.includes('before creating a Caption.Ninja link'));
    assert.equal(linkFromStudio(redirected), null);
    const matchedLink = linkFromStudio(retained);
    assert.equal(matchedLink.ttsprovider, 'elevenlabs');
    assert.equal(matchedLink.voice11, 'available-id');
    const browser = app();
    browser.currentEngine = 'browser';
    browser.voiceSelect.value = 'browser-voice';
    assert.equal(linkFromStudio(browser).ttsprovider, 'system');

    // Key changes or empty account lists cannot authorize a stale selection.
    retained.apiKeyInput.value = 'new-mock-key';
    assert.equal(retained.isElevenLabsVoiceVerified(), false);
    assert.equal(linkFromStudio(retained), null);
    await retained.generateSpeech();
    assert.equal(retained.reachedRecordingClear, undefined);
    retained.setElevenLabsVoices();
    assert.equal(retained.voiceSelect.value, '');
    assert.equal(retained.savedVoice(), 'available-id');
    reply = { voices: [], has_more: false, next_page_token: null };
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

    // A saved custom ID may be on page 2; don't commit page 1 before
    // completing all pages. Cursor is opaque, total_count can drift.
    const paged = app('later-id');
    let releaseSecond, secondStarted;
    const second = new Promise(resolve => { releaseSecond = resolve; });
    const started = new Promise(resolve => { secondStarted = resolve; });
    const page1 = { voices: [{ voice_id: 'first-id', name: 'First' }], has_more: true,
        next_page_token: 'opaque+/=? cursor', total_count: 1 };
    const page2 = { voices: [{ voice_id: 'first-id', name: 'First' }, { voice_id: 'later-id', name: 'Later' }],
        has_more: false, next_page_token: null, total_count: 999 };
    const startRequests = requests.length;
    queued = [page1, () => { secondStarted(); return second; }];
    const loading = paged.refreshAPIVoices();
    await started;
    assert.equal(paged.accountVoices.elevenlabs, undefined);
    assert.equal(paged.voiceSelect.value, '');
    assert.equal(paged.savedVoice(), 'later-id');
    await paged.generateSpeech();
    assert.equal(paged.reachedRecordingClear, undefined);
    releaseSecond({ ok: true, json: async () => page2 });
    await loading;
    assert.equal(paged.voiceSelect.value, 'later-id');
    assert.equal(paged.isElevenLabsVoiceVerified(), true);
    assert.equal(JSON.stringify(paged.accountVoices.elevenlabs.voices), JSON.stringify([['first-id', 'First'], ['later-id', 'Later']]));
    assert.equal(requests[startRequests].url, 'https://api.elevenlabs.io/v2/voices?page_size=100&include_total_count=false');
    assert.equal(requests[startRequests + 1].url, 'https://api.elevenlabs.io/v2/voices?page_size=100&include_total_count=false&next_page_token=opaque%2B%2F%3D%3F%20cursor');
    assert.equal(requests[startRequests].options.headers['xi-api-key'], 'mock-key');
    assert.equal(requests[startRequests].options.signal, requests[startRequests + 1].options.signal);
    assert.equal(queued.length, 0);

    // Errors on any page invalidate current verification without forgetting
    // the user's persisted voice or retaining the partial page.
    const invalid = [
        [{ voices: page1.voices, has_more: true }],
        [page1, { voices: page1.voices, has_more: true, next_page_token: page1.next_page_token }],
        [page1, { voices: [{ voice_id: 'first-id', name: 'Changed' }], has_more: false }],
        [page1, { voices: [{ voice_id: '', name: 'Broken' }], has_more: false }],
        [page1, { voices: [], has_more: false, next_page_token: 'unexpected' }],
        [page1, { voices: [], next_page_token: null }],
        [page1, { voices: [], has_more: true, next_page_token: 'another' }],
        [page1, { httpStatus: 503 }]
    ];
    for (const pages of invalid) {
        const failing = app('later-id');
        account(failing, [['later-id', 'Previously available']]);
        failing.setElevenLabsVoices();
        queued = pages.slice();
        await failing.refreshAPIVoices();
        assert.equal(failing.accountVoices.elevenlabs, undefined);
        assert.equal(failing.voiceSelect.value, '');
        assert.equal(failing.savedVoice(), 'later-id');
        assert.equal(failing.isElevenLabsVoiceVerified(), false);
        assert.ok(failing.lastStatus);
        assert.equal(queued.length, 0);
    }

    // A delayed page from a superseded request cannot publish stale voices.
    const race = app('later-id');
    let late, lateStarted;
    const latePage = new Promise(resolve => { late = resolve; });
    const waiting = new Promise(resolve => { lateStarted = resolve; });
    queued = [page1, () => { lateStarted(); return latePage; }];
    const oldRefresh = race.refreshAPIVoices();
    await waiting;
    queued = [{ voices: [{ voice_id: 'fresh-id', name: 'Fresh' }], has_more: false }];
    await race.refreshAPIVoices();
    late({ ok: true, json: async () => page2 });
    await oldRefresh;
    assert.equal(JSON.stringify(race.accountVoices.elevenlabs.voices), JSON.stringify([['fresh-id', 'Fresh']]));
    assert.equal(race.voiceSelect.value, '');
    assert.equal(race.savedVoice(), 'later-id');

    // A changed API key during a pending page likewise cannot commit.
    const keyRace = app('later-id');
    queued = [page1, () => { keyRace.apiKeyInput.value = 'different-key'; return { ok: true, json: async () => page2 }; }];
    await keyRace.refreshAPIVoices();
    assert.equal(keyRace.accountVoices.elevenlabs, undefined);
    assert.equal(keyRace.savedVoice(), 'later-id');
    assert.equal(keyRace.voiceSelect.value, '');

    // Bound an endless sequence of unique cursors without committing partial voices.
    const bounded = app('later-id');
    queued = Array.from({ length: 1000 }, (_, i) => ({ voices: page1.voices, has_more: true, next_page_token: 'cursor-' + i }));
    await bounded.refreshAPIVoices();
    assert.equal(queued.length, 0);
    assert.equal(bounded.accountVoices.elevenlabs, undefined);
    assert.equal(bounded.savedVoice(), 'later-id');
    assert.ok(bounded.lastStatus.includes('pagination limit'));

    // Google keeps its single-page endpoint and generic voice selection.
    google.languageSelect.value = 'en';
    queued = [{ voices: [{ name: 'google-new', ssmlGender: 'NEUTRAL', languageCodes: ['en'] }] }];
    await google.refreshAPIVoices();
    assert.equal(google.voiceSelect.value, 'google-new');
    assert.equal(requests[requests.length - 1].url, 'https://texttospeech.googleapis.com/v1/voices');
    assert.equal(requests[requests.length - 1].options.headers['X-Goog-Api-Key'], 'mock-key');
}
fixture(source, indexSource, assert).then(() => console.log('PASS ElevenLabs verified account selection, language/link guards, complete v2 pagination, malformed pages, races, and Google fallback')).catch(error => {
    console.error(error);
    process.exitCode = 1;
});
