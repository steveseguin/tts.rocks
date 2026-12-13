import { env, ort as gpuRuntime, phonemize, phonemizeKokoro, AutoTokenizer, MusicgenForConditionalGeneration } from './thirdparty/neural/runtime.js';
import { splitText, speechChunks, makePronouncer, joinAudio, pcmToWav, chunksToWav } from './audio-utils.js';
import { compactVoices, gpuEngines, perVoiceModels } from './speech-models.js';
import { cachedFetch } from './model-assets.js';

const runtimeURL = 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.30.0/dist/';
const threads = self.crossOriginIsolated ? Math.max(1, Math.min(4, Math.floor((navigator.hardwareConcurrency || 2) / 2))) : 1;
gpuRuntime.env.wasm.numThreads = threads;
gpuRuntime.env.wasm.wasmPaths = runtimeURL;
env.backends.onnx.wasm.numThreads = threads;
env.backends.onnx.wasm.wasmPaths = runtimeURL;
env.allowLocalModels = false;
env.remotePathTemplate = '{model}/resolve/1939ad2a8e416c0acfeecc08a694d14ef25f2231/';

const kokoroBase = 'https://huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX/resolve/1939ad2a8e416c0acfeecc08a694d14ef25f2231/';
let assetBase, reportProgress, tokenizer, ort, cpuRuntime;
let languageModule, languageResult, kittenDictionary;
let instance;
let instanceKey;
let device;
let dtype;
let activeId, stopped;
let kittenModels;
let kokoroVoices;
const styles = new Map();
const supertonicBase = 'https://huggingface.co/supertone-oss-archive/supertonic-3/resolve/aafc6e32416a594460b32413efc49d7fe4ce6d46';

function downloadProgress(name, info, progress) {
    if (info.cached) { progress({ message: `Loading cached ${name}...` }); return; }
    const size = (info.loaded / 1048576).toFixed(1);
    const total = info.total ? ` / ${(info.total / 1048576).toFixed(1)} MB` : ' MB';
    progress({ message: `${info.done ? 'Preparing' : 'Downloading'} ${name}: ${size}${total}`,
        percent: info.total ? Math.min(100, info.loaded / info.total * 100) : undefined });
}

async function runtime(file) {
    const response = await fetch(new URL(file, assetBase));
    if (!response.ok) throw new Error('Could not load ' + file + '. Reload the page and try again.');
    return response.arrayBuffer();
}

async function download(url) {
    const name = url.split('/').pop();
    const progress = reportProgress;
    const response = await cachedFetch(url, info => downloadProgress(name, info, progress));
    return response.arrayBuffer();
}

async function inferenceRuntime() {
    if (device === 'webgpu') return gpuRuntime;
    if (!cpuRuntime) {
        // The CPU-only build skips the GPU bridge and uses a smaller WASM binary.
        cpuRuntime = await import(/* @vite-ignore */ new URL('ort.wasm.min.mjs', assetBase).href);
        cpuRuntime.env.wasm.numThreads = threads;
        cpuRuntime.env.wasm.wasmPaths = assetBase;
    }
    return cpuRuntime;
}

async function initialize(options, progress, recovery) {
    const { engine, voice, quality } = options;
    const model = perVoiceModels.includes(engine) ? voice : engine === 'kittenpico' ? voice.slice(0, 2)
        : engine === 'kitten-v08' ? options.model : '';
    const key = [engine, model, gpuEngines.includes(engine) ? options.device : '', engine === 'kokoro' ? quality : ''].join(':');
    if (instance && instanceKey === key && !recovery) return;
    if (instance) {
        if (instance.release) await instance.release();
        if (instance.model && instance.model.dispose) await instance.model.dispose();
        if (instance.session) await instance.session.release();
        for (const name of ['dpOrt', 'textEncOrt', 'vectorEstOrt', 'vocoderOrt']) {
            if (instance[name]) await instance[name].release();
        }
    }
    instance = null;
    for (const style of styles.values()) {
        if (style.ttl) style.ttl.dispose();
        if (style.dp) style.dp.dispose();
    }
    styles.clear();
    device = 'wasm';
    dtype = 'fp32';
    const requested = recovery?.device || options.device;
    let adapter;
    if (gpuEngines.includes(engine) && requested !== 'wasm' && (engine !== 'supertonic' || requested === 'webgpu')) {
        const preference = ['low-power', 'high-performance'].includes(options.powerPreference) ? options.powerPreference : undefined;
        gpuRuntime.env.webgpu.powerPreference = preference;
        env.backends.onnx.webgpu.powerPreference = preference;
        try { adapter = navigator.gpu && await navigator.gpu.requestAdapter(preference ? { powerPreference: preference } : {}); } catch (_) {}
        if (adapter) device = 'webgpu';
        else if (requested === 'webgpu') throw new Error('WebGPU is unavailable. Select CPU or Automatic.');
    }
    const { vendor, architecture } = adapter?.info || {};
    const windows = /^Win/.test(navigator.platform);
    const rdna4 = windows && vendor === 'amd' && architecture === 'rdna-4';
    const invalidHalf = rdna4 || (windows && ((vendor === 'intel' && architecture === 'xe-lpg') ||
        (vendor === 'nvidia' && architecture === 'turing')));
    // Only the second upsampler of these pinned graphs needs CPU execution on Windows RDNA 4.
    function provider() {
        if (device === 'webgpu' && rdna4 && ['kokoro', 'kittenmini'].includes(engine)) {
            const prefix = engine === 'kokoro' ? '/decoder/decoder/generator' : '';
            return { name: 'webgpu', forceCpuNodeNames: [prefix + '/ups.1/ConvTranspose'] };
        }
        return device;
    }
    if (engine === 'kokoro') {
        dtype = recovery?.dtype || quality;
        if (dtype === 'auto') dtype = device === 'wasm' ? 'q8' : !invalidHalf && adapter.features.has('shader-f16') ? 'fp16' : 'fp32';
        if (dtype === 'fp16' && invalidHalf) dtype = 'fp32';
        if (dtype === 'fp16' && device === 'webgpu' && !adapter.features.has('shader-f16')) throw new Error('This GPU cannot use FP16. Choose Automatic, Compact or Full quality.');
        if (rdna4 && dtype === 'q8') {
            device = 'wasm';
            progress({ message: 'Using CPU for Compact on this AMD GPU.' });
        }
    }
    try {
        await loadModel(options, progress, provider());
    } catch (error) {
        if (device !== 'webgpu') throw error;
        if (dtype === 'fp16' && quality === 'auto') {
            progress({ message: 'Trying full precision on the GPU...' });
            return initialize(options, progress, { device: 'webgpu', dtype: 'fp32' });
        }
        if (options.device !== 'auto') throw error;
        progress({ message: 'GPU initialization failed. Loading the CPU model...' });
        return initialize(options, progress, { device: 'wasm', dtype: quality === 'fp32' ? 'fp32' : 'q8' });
    }
    instanceKey = key;
}

async function loadModel(options, progress, provider) {
    const { engine, voice } = options;
    if (Object.hasOwn(compactVoices, engine)) {
        if (!Object.hasOwn(compactVoices[engine], voice)) throw new Error('Choose a valid voice for this model.');
        dtype = { phonon: 'q8', nanoedge: 'fp32', melo: 'fp32', 'piper-multi': 'fp32' }[engine] || 'int8';
        if (engine === 'melo') {
            const { loadMelo } = await import('./melo.js');
            instance = await loadMelo(await inferenceRuntime(), voice, device, download);
        } else {
            const { loadCompactVoice } = await import('./compact-engines.js');
            const backend = ['mesm', 'phonon', 'sano'].includes(engine) ? null : await inferenceRuntime();
            instance = await loadCompactVoice(options, download, runtime, kokoroBase, multilingualPhonemes, backend, provider);
            if (instance.dtype) dtype = instance.dtype;
        }
    } else if (engine === 'kokoro') {
        env.remotePathTemplate = '{model}/resolve/1939ad2a8e416c0acfeecc08a694d14ef25f2231/';
        const file = dtype === 'fp32' ? 'model.onnx' : dtype === 'fp16' ? 'model_fp16.onnx' : 'model_quantized.onnx';
        const [backend, bytes, encoder] = await Promise.all([inferenceRuntime(), download(kokoroBase + 'onnx/' + file),
            tokenizer || AutoTokenizer.from_pretrained('onnx-community/Kokoro-82M-v1.0-ONNX')]);
        ort = backend;
        tokenizer = encoder;
        instance = { session: await ort.InferenceSession.create(bytes, { executionProviders: [provider], graphOptimizationLevel: 'all' }) };
    } else if (options.engine === 'musicgen') {
        device = 'wasm';
        dtype = 'q8 / FP32 audio decoder';
        env.remotePathTemplate = '{model}/resolve/6a8096dabfff72909ef5eae41461408e29ae20fd/';
        const modelId = 'Xenova/musicgen-small';
        const progress_callback = item => progress({ message: item.file ? `Loading MusicGen ${item.file}` : 'Preparing MusicGen…', percent: item.progress });
        const tokenizer = await AutoTokenizer.from_pretrained(modelId, { progress_callback });
        const model = await MusicgenForConditionalGeneration.from_pretrained(modelId, { device: 'wasm',
            dtype: { text_encoder: 'q8', decoder_model_merged: 'q8', encodec_decode: 'fp32' }, progress_callback });
        instance = { tokenizer, model };
    } else if (options.engine === 'kitten-v08') {
        device = 'wasm';
        ort = await inferenceRuntime();
        if (!kittenModels) kittenModels = await (await fetch(new URL('./thirdparty/neural/kitten-models.json', import.meta.url))).json();
        const model = kittenModels[options.model] || kittenModels.nano;
        progress({ message: `Loading Kitten ${options.model || 'nano'} 0.8…` });
        const bytes = await (await cachedFetch(model.base + model.config.model_file,
            info => downloadProgress(`Kitten ${options.model || 'nano'}`, info, progress))).arrayBuffer();
        instance = { session: await ort.InferenceSession.create(bytes, { executionProviders: ['wasm'], graphOptimizationLevel: 'all' }), config: model };
        dtype = options.model === 'nano' ? 'int8' : 'fp32';
    } else if (options.engine === 'supertonic') {
        const helper = await import('./thirdparty/neural/supertonic.js');
        const backend = await inferenceRuntime();
        const loaded = await helper.loadTextToSpeech(supertonicBase + '/onnx', {
            executionProviders: [device], graphOptimizationLevel: 'all'
        }, (name, index, count, info) => info ? downloadProgress(name, info, progress) : progress({ message: `Loading Supertonic ${index}/${count}: ${name}...` }), backend);
        instance = loaded.textToSpeech;
        dtype = 'fp32';
    } else throw new Error('Unknown local engine');
}

async function kittenStyle(voice) {
    const { config } = instance;
    const voiceId = config.config.voice_aliases[voice];
    const table = config.voices[voiceId];
    if (!table) throw new Error('Choose a Kitten voice');
    if (!styles.has(voiceId)) styles.set(voiceId, new Float32Array(await runtime(table.file)));
    return { table, voiceId };
}

async function kitten(text, voice, speed) {
    const { config, session } = instance;
    const { table, voiceId } = await kittenStyle(voice);
    const symbols = '$' + ';:,.!?¡¿—…"«»"" ' + 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz' + "ɑɐɒæɓʙβɔɕçɗɖðʤəɘɚɛɜɝɞɟʄɡɠɢʛɦɧħɥʜɨɪʝɭɬɫɮʟɱɯɰŋɳɲɴøɵɸθœɶʘɹɺɾɻʀʁɽʂʃʈʧʉʊʋⱱʌɣɤʍχʎʏʑʐʒʔʡʕʢǀǁǂǃˈˌːˑʼʴʰʱʲʷˠˤ˞↓↑→↗↘'̩'ᵻ";
    const dictionary = kittenDictionary ??= new Map(Array.from(symbols, (symbol, index) => [symbol, index]));
    const phonemes = (await phonemize(text, 'en-us')).join(' ');
    // Match the upstream Unicode word/punctuation tokenizer, including stress marks.
    const normalized = (phonemes.match(/[\p{L}\p{N}_]+|[^\p{L}\p{N}_\s]/gu) || []).join(' ');
    const ids = [0, ...Array.from(normalized).filter(char => dictionary.has(char)).map(char => dictionary.get(char)), 10, 0];
    const width = table.shape[table.shape.length - 1];
    const row = Math.min(Array.from(text).length, table.shape[0] - 1);
    const feeds = {
        input_ids: new ort.Tensor('int64', BigInt64Array.from(ids.map(BigInt)), [1, ids.length]),
        style: new ort.Tensor('float32', styles.get(voiceId).slice(row * width, (row + 1) * width), [1, width]),
        speed: new ort.Tensor('float32', [speed * (config.config.speed_priors[voiceId] || 1)], [1])
    };
    let output;
    try {
        output = await session.run(feeds);
        const tensor = output[session.outputNames[0]];
        // Keep voiced samples at the end of short words such as "hi".
        const samples = tensor.data;
        let end = samples.length;
        if (end < 24000) {
            const limit = Math.max(1, end - 5000);
            while (end > limit && Math.abs(samples[end - 1]) < 0.003) end--;
            end = Math.min(samples.length, end + 480);
        } else end -= 5000;
        const audio = samples.slice(0, end);
        return audio;
    } finally {
        Object.values(feeds).forEach(value => value.dispose());
        if (output) Object.values(output).forEach(value => value.dispose());
    }
}

async function loadLanguageModule() {
    if (!languageModule) {
        const { createPiperPhonemize } = await import(/* @vite-ignore */ new URL('../piper/piper-o91UDS6e.js', assetBase).href);
        languageModule = await createPiperPhonemize({
            locateFile: name => new URL('../piper/' + name, assetBase).href,
            print: line => { if (languageResult) languageResult(line); },
            printErr: line => console.warn(line)
        });
    }
}

async function multilingualPhonemes(text, language, raw = false) {
    if (!languageModule) await loadLanguageModule();
    const phonemes = await new Promise((resolve, reject) => {
        const timer = setTimeout(() => { languageResult = null; reject(new Error('Speech pronunciation timed out.')); }, 15000);
        languageResult = line => {
            try {
                const value = JSON.parse(line);
                if (!Array.isArray(value.phonemes)) return;
                clearTimeout(timer); languageResult = null; resolve(raw ? value.phonemes : value.phonemes.join(''));
            } catch (_) {}
        };
        try { languageModule.callMain(['-l', language, '--input', JSON.stringify([{ text }]), '--espeak_data', '/espeak-ng-data']); }
        catch (error) { clearTimeout(timer); languageResult = null; reject(error); }
    });
    if (raw) return phonemes;
    return phonemes.replace(/d\u0292/g, '\u02a4').replace(/t\u0283/g, '\u02a7').replace(/dz/g, '\u02a3').replace(/ts/g, '\u02a6').replace(/-/g, '').trim();
}

function prepareAudio(samples, gpu, normalize) {
    // A tight loop avoids a callback for every sample on the real-time path.
    if (samples.length) {
        let i = 0, peak = 0;
        // Invalid GPU output can include isolated spikes tens of times above full scale.
        for (; i < samples.length; i++) {
            const value = Math.abs(samples[i]);
            if (!Number.isFinite(value) || (gpu && value >= 4)) break;
            if (normalize && value > peak) peak = value;
        }
        if (i === samples.length) {
            // Reduce only over-range phrases, before streaming or writing the WAV.
            if (peak > 1) {
                const gain = 0.98 / peak;
                for (let j = 0; j < samples.length; j++) samples[j] *= gain;
            }
            return;
        }
    }
    const error = new Error('Speech model returned invalid audio.');
    if (gpu) error.neuralInferenceFailure = true;
    throw error;
}

async function kokoroStyle(voice) {
    if (!kokoroVoices) kokoroVoices = await (await fetch(new URL('./thirdparty/neural/kokoro-voices.json', import.meta.url))).json();
    if (!Object.hasOwn(kokoroVoices, voice)) throw new Error('Choose a valid Kokoro voice.');
    const sources = kokoroVoices[voice].blend || { [voice]: 1 };
    for (const source of Object.keys(sources)) {
        if (styles.has(source)) continue;
        const data = new Float32Array(await download(kokoroBase + 'voices/' + source + '.bin'));
        if (data.length !== 510 * 256) throw new Error('The Kokoro voice download is incomplete. Clear its downloads and try again.');
        styles.set(source, data);
    }
    return sources;
}

async function kokoro(text, voice, speed) {
    const sources = await kokoroStyle(voice);
    const language = { e: 'es', p: 'pt-br', f: 'fr', i: 'it', h: 'hi' }[voice[0]];
    const phonemes = language ? await multilingualPhonemes(text, language) : await phonemizeKokoro(text, voice[0]);
    const { input_ids } = tokenizer(phonemes, { truncation: false });
    if (input_ids.dims.at(-1) > 510) return false;
    const offset = 256 * Math.min(Math.max(input_ids.dims.at(-1) - 2, 0), 509);
    const values = new Float32Array(256);
    for (const [source, weight] of Object.entries(sources)) {
        const data = styles.get(source);
        for (let i = 0; i < values.length; i++) values[i] += data[offset + i] * weight;
    }
    const feeds = {
        input_ids: new ort.Tensor('int64', input_ids.data, input_ids.dims),
        style: new ort.Tensor('float32', values, [1, 256]),
        speed: new ort.Tensor('float32', [speed], [1])
    };
    let output;
    try {
        output = await instance.session.run(feeds);
        return output.waveform.data.slice();
    } catch (error) {
        error.neuralInferenceFailure = true;
        throw error;
    } finally {
        Object.values(feeds).forEach(t => t.dispose());
        if (output) Object.values(output).forEach(t => t.dispose());
    }
}

async function supertonicStyle(voice) {
    if (!styles.has(voice)) {
        const helper = await import('./thirdparty/neural/supertonic.js');
        styles.set(voice, await helper.loadVoiceStyle([supertonicBase + '/voice_styles/' + voice + '.json']));
    }
    return styles.get(voice);
}

async function prepareVoice(options) {
    const { engine, voice, language } = options;
    if (engine === 'kokoro') await kokoroStyle(voice);
    if (engine === 'kitten-v08') await kittenStyle(voice);
    if (engine === 'supertonic') await supertonicStyle(voice);
    if (instance.prepare) await instance.prepare(voice);
    if (engine === 'piper-multi' || (['kittenpico', 'kittenmini', 'paradee', 'kokoro'].includes(engine) && !language.startsWith('en'))) {
        await loadLanguageModule();
    }
}

async function synthesize(text, voice, options, emit) {
    const { engine, speed } = options;
    if (instance.speak) return (await instance.speak(text, emit, voice, speed)) !== false;
    if (engine === 'kokoro') {
        const audio = await kokoro(text, voice, speed);
        if (!audio) return false;
        emit(audio);
    } else if (engine === 'kitten-v08') {
        emit(await kitten(text, voice, speed));
    } else {
        const style = await supertonicStyle(voice);
        try {
            const result = await instance._infer([text], [options.language.split('-')[0]], style, options.steps || 5, speed);
            emit(result.wav.subarray(0, Math.round(result.duration[0] * instance.sampleRate)));
        } catch (error) {
            error.neuralInferenceFailure = true;
            throw error;
        }
    }
    return true;
}

// A GPU can fail on the first inference even after loading successfully.
// Retry only the unfinished sentence and never replay samples already emitted.
async function generatePart(text, voice, options, progress, onSamples) {
    let emitted = false;
    function emit(samples) {
        if (stopped) throw new Error('Generation stopped.');
        prepareAudio(samples, device === 'webgpu', options.engine === 'kokoro' || options.engine === 'supertonic');
        emitted = true;
        onSamples(samples);
    }
    while (true) {
        try {
            const generated = await synthesize(text, voice, options, emit);
            if (generated && !emitted) throw new Error('No speech generated. Enter words in the selected language.');
            if (generated) instance.warmedUp = true;
            return generated;
        } catch (error) {
            if (stopped || emitted || !error.neuralInferenceFailure || device !== 'webgpu') throw error;
            if (dtype === 'fp16') {
                progress({ message: 'Trying full precision on the GPU...' });
                await initialize(options, progress, { device: 'webgpu', dtype: 'fp32' });
            } else if (options.device === 'auto') {
                progress({ message: 'GPU unavailable. Loading the CPU voice...' });
                await initialize(options, progress, { device: 'wasm', dtype: options.quality === 'fp32' ? 'fp32' : 'q8' });
            } else throw error;
        }
    }
}

self.onmessage = async ({ data: { id, type, options } }) => {
    if (type === 'stop') {
        if (id === activeId) stopped = true;
        return;
    }
    if (activeId != null) { self.postMessage({ id, error: 'A speech request is already running' }); return; }
    activeId = id;
    stopped = false;
    const progress = data => self.postMessage({ id, type: 'progress', ...data }, data.chunk ? [data.chunk.buffer] : []);
    try {
        if (type === 'voices') {
            if (!kokoroVoices) kokoroVoices = await (await fetch(new URL('./thirdparty/neural/kokoro-voices.json', import.meta.url))).json();
            self.postMessage({ id, result: kokoroVoices });
            return;
        }
        assetBase = options.assetBase;
        reportProgress = progress;
        await initialize(options, progress);
        if (stopped) throw new Error('Generation stopped.');
        progress({ device, dtype, message: `Model ready on ${device === 'webgpu' ? 'GPU (WebGPU)' : 'CPU'}.` });
        if (type === 'prepare') {
            await prepareVoice(options);
            if (stopped) throw new Error('Generation stopped.');
            if (device === 'webgpu' && !instance.warmedUp) {
                progress({ message: 'Warming up the GPU...' });
                const lang = options.language.split('-')[0];
                const text = { ja: 'はい', ko: '네', zh: '好', hi: 'हाँ', ru: 'да' }[lang] || 'Hi.';
                await generatePart(text, options.voice, options, progress, () => {});
            }
            self.postMessage({ id, result: { device, dtype } });
            return;
        }
        if (options.engine === 'musicgen') {
            const seconds = Math.max(3, Math.min(15, Number(options.musicSeconds) || 5));
            progress({ message: `Creating ${seconds} seconds of instrumental music on CPU. This can take several minutes; Stop cancels it.` });
            const started = performance.now();
            const inputs = instance.tokenizer(options.text);
            let output;
            try {
                output = await instance.model.generate({ ...inputs, max_new_tokens: Math.round(seconds * 50), do_sample: true, guidance_scale: 3 });
                const samples = Float32Array.from(output.data);
                const sampleRate = instance.model.config.audio_encoder.sampling_rate;
                self.postMessage({ id, result: { blob: pcmToWav(samples, sampleRate), duration: samples.length / sampleRate,
                    seconds: (performance.now() - started) / 1000, device, dtype, cues: [] } });
            } finally {
                if (output?.dispose) output.dispose();
                for (const tensor of Object.values(inputs)) if (tensor.dispose) tensor.dispose();
            }
            return;
        }
        const chunks = [];
        const pauses = [];
        const cues = [];
        let sampleOffset = 0;
        let generatedSamples = 0;
        const sampleRate = instance.sampleRate || 24000;
        // Phonon and mesm emit consecutive blocks of one waveform.
        const continuous = options.engine === 'phonon' || options.engine === 'mesm';
        const chunkSize = Math.max(60, Math.min(240, Number(options.chunkSize) || 240));
        const maxLength = options.engine === 'supertonic' && /^(ko|ja)/.test(options.language) ? Math.min(120, chunkSize) : chunkSize;
        const turns = options.turns || [{ text: options.text, voice: options.voice }];
        const pronounce = makePronouncer(options.pronunciations);
        const sentences = turns.flatMap((turn, turnIndex) => speechChunks(turn.text, maxLength, pronounce).map(chunk => ({ ...chunk, voice: turn.voice, speaker: turn.speaker, turnIndex })));
        function subdivide(index, limit) {
            const part = sentences[index];
            sentences.splice(index, 1, ...splitText(part.text, limit).map((text, i) => ({
                ...part, text, caption: i && part.caption !== undefined ? '' : part.caption
            })));
        }
        // Start a long opening sentence sooner, keeping later chunks at the chosen size.
        if (options.stream && sentences.length && Array.from(sentences[0].text).length > 120) {
            subdivide(0, 120);
        }
        const started = performance.now();
        const metrics = () => ({ device, dtype, duration: generatedSamples / sampleRate, seconds: (performance.now() - started) / 1000 });
        function stream(samples, gap) {
            const chunk = continuous ? samples.slice() : joinAudio([samples], sampleRate);
            progress({ chunk, sampleRate, gap, ...metrics() });
        }
        for (let index = 0; index < sentences.length; index++) {
            progress({ message: `Generating part ${index + 1} of ${sentences.length}…`, percent: index / sentences.length * 100 });
            const sentence = sentences[index];
            let length = 0;
            const generated = await generatePart(sentence.text, sentence.voice, options, progress, samples => {
                // Hold one block until we know whether a sentence pause follows it.
                if (options.stream && length) stream(chunks.at(-1), 0);
                chunks.push(samples);
                pauses.push(0);
                length += samples.length;
                generatedSamples += samples.length;
            });
            if (!generated) {
                const size = Array.from(sentence.text).length;
                if (size < 2 || length) throw new Error('This text cannot fit in the speech model');
                subdivide(index, Math.floor(size / 2));
                index--;
                continue;
            }
            const next = sentences[index + 1];
            const pause = next ? (next.turnIndex !== sentence.turnIndex ? options.turnPauseMs || 0 : options.pauseMs || 0) : 0;
            pauses[pauses.length - 1] = pause;
            if (sentence.speaker) {
                if (!cues[sentence.turnIndex]) cues[sentence.turnIndex] = { speaker: sentence.speaker, text: turns[sentence.turnIndex].text, start: sampleOffset / sampleRate };
                cues[sentence.turnIndex].end = (sampleOffset + length) / sampleRate;
            } else if (options.includeCues) {
                const end = (sampleOffset + length) / sampleRate;
                if (sentence.caption === '') cues.at(-1).end = end;
                else cues.push({ text: sentence.caption ?? sentence.text, start: sampleOffset / sampleRate, end });
            }
            sampleOffset += length + Math.round(sampleRate * pause / 1000);
            if (options.stream) stream(chunks.at(-1), pause / 1000);
            else progress(metrics());
        }
        self.postMessage({ id, result: { blob: chunksToWav(chunks, sampleRate, pauses, !continuous), duration: sampleOffset / sampleRate, generatedDuration: generatedSamples / sampleRate,
            seconds: (performance.now() - started) / 1000, device, dtype, chunks: chunks.length, cues, sampleRate } });
    } catch (error) {
        self.postMessage({ id, error: error.message || String(error) });
    } finally { activeId = null; reportProgress = null; }
};
