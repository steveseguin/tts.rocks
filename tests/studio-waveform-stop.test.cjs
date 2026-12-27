const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const root = path.resolve(__dirname, '..');

// Evaluate the actual methods, with inert media/DOM dependencies. Do not import
// the browser app, create a real AudioContext, or instantiate the model worker.
function fixture() {
    const nodes = new Map();
    const element = () => ({ disabled: false, hidden: false, style: {}, value: '0',
        textContent: '', setAttribute() {}, pause() {} });
    const document = {
        getElementById(id) {
            if (!nodes.has(id)) nodes.set(id, element());
            return nodes.get(id);
        }
    };
    document.getElementById('scriptMode').value = 'narration';
    document.getElementById('streamSpeech').value = 'off';
    const window = {};
    const playerSource = fs.readFileSync(path.join(root, 'waveform-player.js'), 'utf8');
    const WaveformPlayer = new Function('window', 'setTimeout', playerSource + '\nreturn WaveformPlayer;')(window, () => 0);
    const appSource = fs.readFileSync(path.join(root, 'main-enhanced-v2.js'), 'utf8')
        .replace(/^import .*$/gm, '')
        .replace(/\/\/ Initialize the app when DOM is ready[\s\S]*$/, '')
        .replace(/import\.meta\.url/g, "'https://example.invalid/main.js'");
    class MockAbortController {
        constructor() { this.signal = { aborted: false }; }
        abort() { this.signal.aborted = true; }
    }
    const TTSApp = new Function('window', 'document', 'narrationEngines', 'performance', 'AbortController',
        appSource + '\nreturn TTSApp;')(window, document, ['kokoro'], { now: () => 0 }, MockAbortController);

    const decodes = [];
    const context = {
        decodeAudioData: () => new Promise(resolve => decodes.push(resolve)),
        close() {}
    };
    const player = Object.assign(Object.create(WaveformPlayer.prototype), {
        audioBuffer: null, source: null, animationFrame: null, audioContext: context,
        volumeSlider: { value: '100' }, playPauseBtn: element(), playIcon: element(), pauseIcon: element(),
        currentTimeEl: element(), totalTimeEl: element(),
        waveformCanvas: { width: 1, height: 1 }, waveformCtx: { clearRect() {} },
        progressCanvas: { width: 1, height: 1, setAttribute() {} }, progressCtx: { clearRect() {} },
        resizeCanvases() {}, playCalls: 0,
        play() { this.playCalls++; }
    });
    const records = [];
    const app = Object.assign(Object.create(TTSApp.prototype), {
        generationId: 0, isGenerating: false, currentEngine: 'kokoro',
        audioPlaybackSupported: true, audioBlob: null, audioCues: [],
        textInput: { value: 'Synthetic test text' },
        library: { currentName: () => 'Synthetic voice', clearRecording() {},
            stopPreview() {}, record(entry) { records.push(entry); } },
        neural: { request: async () => ({ blob: new ArrayBuffer(1), cues: [] }), stop() {} },
        studioOptions: () => ({}),
        waveformPlayer: player, waveformContainer: element(),
        stopBtn: element(), downloadBtn: element(), audioSection: element(),
        updateGenerationMetrics() {}, updateComputeModeDisplay() {}, showStatus() {},
        hideInlineProgress() {}, setButtonProgress() {}, updateGenerateButtonState() {}
    });
    async function pendingDecode(number) {
        for (let n = 0; n < 20 && decodes.length < number; n++) await Promise.resolve();
        assert.equal(decodes.length, number, 'reached waveform decode using app generation');
    }
    return { app, player, decodes, records, pendingDecode };
}

test('normal generation installs waveform and starts preview once', async () => {
    const { app, player, decodes, records, pendingDecode } = fixture();
    const generation = app.generateSpeech();
    await pendingDecode(1);
    assert.equal(app.downloadBtn.disabled, false);
    assert.equal(records.length, 1);
    decodes[0]({ duration: 2 });
    await generation;
    assert.equal(player.audioBuffer.duration, 2);
    assert.equal(player.playPauseBtn.disabled, false);
    assert.equal(player.playCalls, 1);
    assert.equal(app.isGenerating, false);
});

test('Stop during waveform decode leaves the completed recording playable but does not autoplay', async () => {
    const { app, player, decodes, records, pendingDecode } = fixture();
    const generation = app.generateSpeech();
    await pendingDecode(1);
    const recording = app.audioBlob;
    assert.equal(records[0].audio, recording);
    app.stopGeneration();
    decodes[0]({ duration: 2 });
    await generation;
    assert.equal(app.audioBlob, recording);
    assert.equal(app.downloadBtn.disabled, false);
    assert.equal(player.audioBuffer?.duration, 2);
    assert.equal(player.playPauseBtn.disabled, false);
    assert.equal(player.playCalls, 0);
    assert.equal(app.isGenerating, false);
});

test('repeated Stop during waveform decode remains safe and keeps Play available', async () => {
    const { app, player, decodes, pendingDecode } = fixture();
    const generation = app.generateSpeech();
    await pendingDecode(1);
    app.stopGeneration();
    app.stopGeneration();
    decodes[0]({ duration: 2 });
    await generation;
    assert.equal(player.audioBuffer?.duration, 2);
    assert.equal(player.playPauseBtn.disabled, false);
    assert.equal(player.playCalls, 0);
});

test('a new recording invalidates the old pending decode even after Stop', async () => {
    const { app, player, decodes, records, pendingDecode } = fixture();
    const first = app.generateSpeech();
    await pendingDecode(1);
    const oldRecording = app.audioBlob;
    app.stopGeneration();
    const second = app.generateSpeech();
    await pendingDecode(2);
    const newRecording = app.audioBlob;
    assert.notEqual(newRecording, oldRecording);
    decodes[1]({ duration: 3 });
    await second;
    decodes[0]({ duration: 2 });
    await first;
    assert.equal(app.audioBlob, newRecording);
    assert.equal(records.length, 2);
    assert.equal(player.audioBuffer.duration, 3);
    assert.equal(player.playPauseBtn.disabled, false);
    assert.equal(player.playCalls, 1);
});

test('clearing audio invalidates any pending waveform decode', async () => {
    const { app, player, decodes } = fixture();
    const pending = player.loadAudio(new ArrayBuffer(1));
    app.clearAudioOutput();
    decodes[0]({ duration: 2 });
    await pending;
    assert.equal(player.audioBuffer, null);
    assert.equal(player.playPauseBtn.disabled, true);
    assert.equal(app.downloadBtn.disabled, true);
});

test('Stop still stops and disconnects active preview playback', () => {
    const { app, player } = fixture();
    let stopped = 0, disconnected = 0;
    const source = { stop() { stopped++; }, disconnect() { disconnected++; } };
    app.audioBlob = new ArrayBuffer(1);
    player.audioBuffer = { duration: 2 };
    player.source = source;
    player.isPlaying = true;
    player.pauseTime = 1;
    app.stopGeneration();
    assert.equal(stopped, 1);
    assert.equal(disconnected, 1);
    assert.equal(player.source, null);
    assert.equal(player.isPlaying, false);
    assert.equal(player.pauseTime, 0);
    assert.equal(player.audioBuffer.duration, 2);
    assert.equal(player.playPauseBtn.disabled, false);
});
