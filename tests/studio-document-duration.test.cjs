const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const library = fs.readFileSync(path.join(__dirname, '../studio-library.js'), 'utf8');
const studio = fs.readFileSync(path.join(__dirname, '../document-studio.js'), 'utf8');
const methods = library.slice(library.indexOf('    async save(copy)'), library.indexOf('    async removeProject()'));
const wave = studio.slice(studio.indexOf('async function waveInfo('), studio.indexOf('export class DocumentStudio'));
const status = studio.slice(studio.indexOf('    status() {'), studio.indexOf('    refresh() {'));

// PCM silence fixture, no audio device, playback, synthesis, provider, or decoding.
function wav(seconds, rate = 8000) {
    const bytes = new Uint8Array(44 + seconds * rate * 2);
    const view = new DataView(bytes.buffer);
    for (const [offset, tag] of [[0, 'RIFF'], [8, 'WAVE'], [12, 'fmt '], [36, 'data']]) {
        for (let i = 0; i < 4; i++) bytes[offset + i] = tag.charCodeAt(i);
    }
    view.setUint32(4, bytes.length - 8, true);
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, 1, true);
    view.setUint32(24, rate, true);
    view.setUint32(28, rate * 2, true);
    view.setUint16(32, 2, true);
    view.setUint16(34, 16, true);
    view.setUint32(40, bytes.length - 44, true);
    return new Blob([bytes], { type: 'audio/wav' });
}

function fixture({ documentMode = true, audio, cues = [], includeAudio = true } = {}) {
    const elements = new Map(), projects = new Map(), played = [], urls = [];
    const el = id => {
        if (!elements.has(id)) elements.set(id, { value: '', textContent: '', close() {} });
        return elements.get(id);
    };
    el('projectName').value = 'Silence test';
    el('projectList').value = 'fixture';
    el('projectIncludeAudio').checked = includeAudio;
    const stored = async (store, method, value) => {
        assert.equal(store, 'projects');
        if (method === 'put') projects.set(value.id, value);
        else if (method === 'get') return projects.get(value);
        else throw new Error('Unexpected fixture storage operation');
    };
    const makeStatus = Function('return class { ' + status + ' };')();
    const documents = new makeStatus();
    documents.reset = function () { this.parts = []; this.plan = null; this.episode = null; this.duration = 0; };
    documents.refresh = () => {};
    const app = {
        documents,
        settings: { documentMode, documentName: 'Silence', voices: {} },
        currentEngine: 'kokoro',
        audioPlaybackSupported: true, downloadBtn: {},
        stopGeneration() {}, clearAudioOutput() { this.audioBlob = null; this.audioCues = []; },
        clearReferenceVoice() {}, async restoreState() {}, updateStudioControls() {},
        saveSettings() {}, showStatus() {}, showAudioOutput(value) { this.outputVisible = value; },
        waveformPlayer: { async loadAudio(blob) { played.push(blob); } }
    };
    const Entry = Function('el', 'stored', 'extras', 'MAX_AUDIO', 'structuredClone', 'URL',
        wave + '\nreturn class { ' + methods + ' };'
    )(el, stored, () => [], 128 * 1024 * 1024, value => JSON.parse(JSON.stringify(value)), {
        createObjectURL(blob) { urls.push(blob); return 'blob:inert'; }
    });
    const instance = new Entry();
    Object.assign(instance, { app, projectId: 'fixture', recording: audio ? { audio, cues, script: 'Synthetic silence' } : null,
        listProjects: async () => {}, refresh() {}, updateCurrent() {} });
    return { instance, app, documents, el, played, urls, projects };
}

async function roundtrip(options) {
    const p = fixture(options);
    await p.instance.save(false);
    p.instance.recording = null;
    await p.instance.load();
    return p;
}

test('saved document duration includes uncaptioned trailing audio', async () => {
    const audio = wav(3);
    const p = await roundtrip({ audio, cues: [{ start: 0, end: 1.25, text: 'fixture' }] });
    assert.equal(p.documents.status().duration, 3);
    assert.equal(p.documents.episode, audio);
    assert.equal(p.el('documentPlayer').src, 'blob:inert');
    assert.equal(p.urls[0], audio);
    assert.equal(p.played.length, 0);
    assert.equal(p.documents.cues[0].end, 1.25);
});

test('saved document with no cues still reports audio duration', async () => {
    const p = await roundtrip({ audio: wav(2) });
    assert.equal(p.documents.status().duration, 2);
    assert.equal(p.documents.status().state, 'complete');
});

test('unexpected WAV format keeps the previous cue-duration fallback and player', async () => {
    const audio = new Blob([new Uint8Array(8)], { type: 'audio/wav' });
    const p = await roundtrip({ audio, cues: [{ end: 1.5 }] });
    assert.equal(p.documents.status().duration, 1.5);
    assert.equal(p.documents.episode, audio);
    assert.equal(p.el('documentPlayer').src, 'blob:inert');
});

test('non-WAV document recording is not treated as a WAV episode', async () => {
    const p = await roundtrip({ audio: new Blob([new Uint8Array(8)], { type: 'audio/mpeg' }) });
    assert.equal(p.documents.episode, null);
    assert.equal(p.documents.status().duration, 0);
    assert.equal(p.urls.length, 0);
});

test('project saved without audio remains ready without duration or player changes', async () => {
    const p = await roundtrip({ audio: wav(2), includeAudio: false });
    assert.equal(p.documents.status().state, 'ready');
    assert.equal(p.documents.episode, null);
    assert.equal(p.documents.status().duration, 0);
    assert.equal(p.urls.length, 0);
});

test('ordinary non-document waveform restoration is unchanged', async () => {
    const audio = wav(2);
    const p = await roundtrip({ documentMode: false, audio, cues: [{ end: 1 }] });
    assert.equal(p.app.audioBlob, audio);
    assert.equal(p.app.audioCues[0].end, 1);
    assert.equal(p.app.downloadBtn.disabled, false);
    assert.deepEqual(p.played, [audio]);
    assert.equal(p.app.outputVisible, true);
    assert.equal(p.documents.episode, null);
});

test('missing project follows existing explicit error path', async () => {
    const p = fixture();
    await assert.rejects(p.instance.load(), /no longer available/);
});
