import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { setImmediate as turn } from 'node:timers/promises';

const source = readFileSync(new URL('../tts.js', import.meta.url), 'utf8');
const handlers = ['cleanPunctuation', 'finishedAudio', 'speak', 'openAITTS'].map(name => {
    const start = source.indexOf('TTS.' + name + ' = function(');
    const end = source.indexOf('\n};', start);
    assert.ok(start >= 0 && end > start, name);
    return source.slice(start, end + 3);
}).join('\n');

function deferred() {
    let resolve, reject;
    const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
    return { promise, resolve, reject };
}

function fixture({ neuro = false, firstPlay = async () => {}, firstNeuro = async () => {}, firstStatus = 200,
    firstResume = async () => {} } = {}) {
    const input = [], errors = [], audioBlobs = [], neuroBlobs = [];
    let plays = 0, resumes = 0;
    const audio = { play() { const p = plays++ ? Promise.resolve() : firstPlay(); p.catch(() => {}); return p; } };
    const TTS = {
        speech: true, TTSProvider: 'openai', OpenAIAPIKey: 'test-key-not-used',
        openAISettings: { endpoint: 'https://api.openai.com/v1/audio/speech',
            model: 'tts-1', voice: 'alloy', responseFormat: 'mp3', speed: 1 },
        premiumQueueTTS: [], premiumQueueActive: false, audio: null,
        audioContext: { state: 'running', resume: async () => {
            if (!resumes++) await firstResume();
            TTS.audioContext.state = 'running';
        } },
        initAudioContext() {}, volume: 1, neuroSyncEnabled: neuro,
        async sendToNeuroSync(blob) { neuroBlobs.push(blob); if (neuroBlobs.length === 1) await firstNeuro(); },
    };
    runInNewContext(handlers, { TTS, Blob,
        window: { URL: { createObjectURL(blob) { audioBlobs.push(blob); return 'blob:mock'; } } },
        document: { createElement() { return audio; } }, console: { error(...args) { errors.push(args); } },
        fetch: async (_url, req) => {
            input.push(JSON.parse(req.body).input);
            const status = input.length === 1 ? firstStatus : 200;
            return { ok: status === 200, status, headers: { get: () => '' },
                blob: async () => new Blob([input.at(-1)]) };
        },
    });
    return { TTS, audio, input, errors, audioBlobs, neuroBlobs, plays: () => plays,
        enqueue() { TTS.speak('first'); TTS.speak('second'); } };
}

test('successful local playback keeps the second item queued until ended', async () => {
    const f = fixture();
    f.enqueue();
    await turn();
    assert.deepEqual(f.input, ['first']);
    assert.equal(f.plays(), 1);
    assert.equal(f.TTS.premiumQueueActive, true);
    f.audio.onended();
    await turn();
    assert.deepEqual(f.input, ['first', 'second']);
    assert.equal(f.plays(), 2);
    f.audio.onended();
    assert.equal(f.TTS.premiumQueueActive, false);
});
test('autoplay rejection advances the queue without waiting for ended', async () => {
    const f = fixture({ firstPlay: async () => { throw new DOMException('Not allowed', 'NotAllowedError'); } });
    f.enqueue();
    await turn();
    assert.deepEqual(f.input, ['first', 'second']);
    assert.equal(f.plays(), 2);
    assert.equal(f.errors.length, 1);
    f.audio.onended();
    assert.equal(f.TTS.premiumQueueActive, false);
});
for (const failed of [false, true]) test('NeuroSync ' + (failed ? 'rejection' : 'completion') + ' advances the queue after settlement', async () => {
    const gate = deferred();
    const f = fixture({ neuro: true, firstNeuro: () => gate.promise });
    f.enqueue();
    await turn();
    assert.deepEqual(f.input, ['first']);
    assert.equal(f.TTS.premiumQueueActive, true);
    if (failed) gate.reject(new Error('offline mock'));
    else gate.resolve();
    await turn();
    assert.deepEqual(f.input, ['first', 'second']);
    assert.equal(f.audioBlobs.length, 0);
    assert.equal(f.plays(), 0);
    assert.equal(f.TTS.premiumQueueActive, false);
    assert.equal(f.errors.length, failed ? 1 : 0);
    assert.deepEqual(await Promise.all(f.neuroBlobs.map(blob => blob.text())), ['first', 'second']);
});
test('HTTP failure still advances to the next item', async () => {
    const f = fixture({ firstStatus: 503 });
    f.enqueue();
    await turn();
    assert.deepEqual(f.input, ['first', 'second']);
    assert.equal(f.plays(), 1);
    assert.equal(f.errors.length, 1);
    f.audio.onended();
    assert.equal(f.TTS.premiumQueueActive, false);
});
test('audio context resume failure still advances to the next item', async () => {
    const f = fixture({ firstResume: async () => { throw new Error('resume failed'); } });
    f.TTS.audioContext.state = 'suspended';
    f.enqueue();
    await turn();
    assert.deepEqual(f.input, ['first', 'second']);
    assert.equal(f.plays(), 1);
    assert.equal(f.errors.length, 1);
    f.audio.onended();
    assert.equal(f.TTS.premiumQueueActive, false);
});
