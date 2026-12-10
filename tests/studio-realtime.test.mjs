import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';
import { renderRealtimeWav } from '../realtime-wav.mjs';

const script = readFileSync(new URL('../main-enhanced-v2.js', import.meta.url), 'utf8');
const models = ['tts-1', 'tts-1-hd', 'gpt-4o-mini-tts', 'gpt-4o-mini-tts-2025-03-20', 'gpt-4o-mini-tts-2025-12-15'];
function fixture({ model = models[2], voice = 'coral', speed = '1.5', disabled = false, realtime = true } = {}) {
    const fields = { openaiModel: { value: model }, speechInstructions: { value: ' calm ', disabled },
        elevenlabsModel: { value: 'eleven_v3' } };
    const http = [], connect = [], wire = [];
    // Load the actual Studio class without launching its DOM and audio subsystems.
    const App = vm.runInNewContext(script.replace(/^import .*;\r?$/gm, '').replaceAll('import.meta.url', 'undefined') + '\nTTSApp;', {
        renderRealtimeWav,
        document: { addEventListener() {}, getElementById(id) { return fields[id]; } },
        async fetch(url, options) { http.push([url, options]); return { ok: true, blob: async () => new Blob(['HTTP']) }; },
    });
    const app = Object.create(App.prototype);
    let keyReads = 0, closes = 0;
    Object.assign(app, {
        apiKeyInput: { get value() { keyReads++; return 'test-only'; } },
        voiceSelect: { value: voice }, speedSlider: { value: speed },
        stabilitySlider: { value: '0.5' }, similaritySlider: { value: '0.5' },
        requestController: new AbortController(),
    });
    if (realtime) app.openAIRealtimePort = async options => {
        connect.push(options);
        return {
            send(event) { wire.push(event); }, close() { closes++; },
            events: { async *[Symbol.asyncIterator]() {
                yield { type: 'session.updated' };
                yield { type: 'response.created', response: { id: 'r' } };
                yield { type: 'response.output_audio.delta', response_id: 'r', item_id: 'i', content_index: 0, delta: 'AQACAA==' };
                yield { type: 'response.done', response: { id: 'r', status: 'completed' } };
            } },
        };
    };
    return { app, fields, http, connect, wire, keyReads: () => keyReads, closes: () => closes };
}
for (const model of models) test('Studio opt-in routes ' + model + ' without reading the HTTP credential', async () => {
    const f = fixture({ model, disabled: model === 'tts-1' || model === 'tts-1-hd' });
    const text = 'Hi, café. «Hello!»';
    const wave = Buffer.from(await (await f.app.generateWithAPI('openai', text)).arrayBuffer());
    assert.equal(wave.subarray(0, 4).toString(), 'RIFF');
    assert.equal(wave.readUInt32LE(24), 24000);
    assert.deepEqual([...wave.subarray(44)], [1, 0, 2, 0]);
    assert.equal(f.connect.length, 1);
    assert.equal(f.connect[0].model, 'gpt-realtime-2.1-mini');
    assert.equal(f.connect[0].signal, f.app.requestController.signal);
    assert.deepEqual(Object.keys(f.connect[0]).sort(), ['model', 'signal']);
    assert.equal(f.keyReads(), 0);
    assert.equal(f.http.length, 0);
    assert.equal(f.wire[0].session.audio.output.speed, 1.5);
    const r = f.wire[1].response;
    assert.equal(r.audio.output.voice, 'coral');
    assert.equal(r.input[0].content[0].text, text);
    assert.equal(r.instructions.includes('calm'), !f.fields.speechInstructions.disabled);
    assert.equal(f.closes(), 1);
});
test('without a broker, official HTTP Speech uses the saved model and options', async () => {
    const f = fixture({ realtime: false });
    assert.equal(await (await f.app.generateWithAPI('openai', 'hello')).text(), 'HTTP');
    const [url, request] = f.http[0];
    assert.equal(url, 'https://api.openai.com/v1/audio/speech');
    assert.equal(request.headers.Authorization, 'Bearer test-only');
    assert.deepEqual(JSON.parse(request.body), { input: 'hello', voice: 'coral', model: models[2], speed: 1.5,
        response_format: 'wav', instructions: 'calm' });
});
test('another provider and an unrecognized OpenAI model do not use the broker', async () => {
    const f = fixture({ model: 'another-model' });
    await f.app.generateWithAPI('openai', 'hello');
    await f.app.generateWithAPI('elevenlabs', 'hello');
    assert.equal(f.connect.length, 0);
    assert.equal(f.http.length, 2);
    assert.equal(f.http[1][0], 'https://api.elevenlabs.io/v1/text-to-speech/coral');
});
for (const [options, words, expected] of [
    [{ voice: 'nova' }, 'test', /voice is unavailable/],
    [{ speed: '2' }, 'test', /Choose a speed/],
    [{}, 'X'.repeat(4097), /4096/],
]) test('unsupported Studio request stops before opening the broker: ' + expected, async () => {
    const f = fixture(options);
    await assert.rejects(f.app.generateWithAPI('openai', words), expected);
    assert.equal(f.connect.length + f.http.length + f.keyReads(), 0);
});
test('broker failure never retries through Speech', async () => {
    const f = fixture();
    f.app.openAIRealtimePort = async () => { throw new Error('broker unavailable'); };
    await assert.rejects(f.app.generateWithAPI('openai', 'hello'), /broker unavailable/);
    assert.equal(f.http.length + f.keyReads(), 0);
});
test('Stop during broker startup closes the later port without starting synthesis', async () => {
    const f = fixture();
    let resolve;
    f.app.openAIRealtimePort = () => new Promise(r => { resolve = r; });
    const pending = f.app.generateWithAPI('openai', 'hello');
    f.app.requestController.abort();
    let closed = 0;
    resolve({ close: () => closed++, send: () => assert.fail('aborted generation sent an event') });
    await assert.rejects(pending, { name: 'AbortError' });
    assert.equal(closed, 1);
    assert.equal(f.http.length + f.keyReads(), 0);
});
