export const compactModels = {
    melo: 'MiaoMint/MeloTTS-ONNX/resolve/7a50512ba14a067701943e18b6636a6a18e7c69a/',
    phonon: 'gradium/phonon-31m-en/resolve/0a1604157a6c659480e779361a61f809451d0d49/',
    voices: 'gradium/phonon-voices/resolve/bedb08b99d9e5470eb17fc0005b0049c7e54f748/',
    nanoedge: 'drmhse/nano-edge-tts-standalone/resolve/4a13cf6c24be11412108a1f31d63da86137ca815/',
    kale: 'KaleComputer/kale-tts-1-nano/resolve/5421c973389b50a0100f91070157a3879e7a3889/',
    mesm: 'mesmertech/mesm-tts/resolve/1b14d5c9f905ab40a43bac50c0c80babca407b02/',
    'piper-multi': 'rhasspy/piper-voices/resolve/5e5cbfd83ff2692b1220d72e3effc4a4a62c6dd7/',
    sano: 'ampixa/sanoTTS/resolve/72ad9e997d03724e100aa0ca86200cd67ab5e8f2/',
    paradee: 'sahilmahendrakar/Paradee-8M-v1.3/resolve/b569f5efb789af5ba643a44af348427242ceb784/',
    kittenmini: 'KittenML/kitten-tts-2-mini/resolve/8e89ae2a718ee4bb893c67d67657e520e6112faf/',
    kaletiny: 'KaleComputer/kale-tts-1-tiny/resolve/ceb608294c99428dafb093b4a12613415b215720/',
    kittenpico: 'KittenML/kitten-tts-2-pico/resolve/a5632deac7d92f6178db814d933eba746a97f2dc/'
};

export async function cachedFetch(url, onProgress) {
    let cache;
    try {
        cache = await caches.open('tts-rocks-models-v1');
        let response = await cache.match(url);
        if (!response && String(url).includes('/Kokoro-82M-v1.0-ONNX/')) {
            // Reuse downloads from the previous Kokoro.js and Transformers.js loaders.
            response = await caches.match(url, { cacheName: url.includes('/voices/') ? 'kokoro-voices' : 'transformers-cache' });
        }
        if (response) {
            if (onProgress) onProgress({ cached: true, done: true });
            return response;
        }
    } catch (_) { /* Synthesis also works when persistent storage is unavailable. */ }
    let response;
    for (let attempt = 0; attempt < 2; attempt++) {
        try {
            response = await fetch(url);
            if (response.status < 500) break;
        } catch (error) {
            if (attempt) throw new Error('Model download failed. Check your connection and try again.');
        }
        if (!attempt) await new Promise(resolve => setTimeout(resolve, 350));
    }
    if (!response.ok) throw new Error(`Model download failed (${response.status}): ${new URL(url).pathname.split('/').pop()}`);
    if (onProgress && response.body) {
        let loaded = 0;
        const total = Number(response.headers.get('Content-Length')) || 0;
        let lastUpdate = 0;
        response = new Response(response.body.pipeThrough(new TransformStream({
            transform(chunk, controller) {
                loaded += chunk.byteLength;
                const now = performance.now();
                if (now - lastUpdate > 500) {
                    lastUpdate = now;
                    onProgress({ loaded, total, done: false });
                }
                controller.enqueue(chunk);
            },
            flush() { onProgress({ loaded, total, done: true }); }
        })), { status: response.status, statusText: response.statusText, headers: response.headers });
    }
    if (cache) {
        // Consume both tee branches concurrently so the caller can read while caching.
        // This optional write finishes while the caller reads and initializes the model.
        void cache.put(url, response.clone()).catch(() => { /* Storage may be full. */ });
    }
    return response;
}

export async function clearModelCache(engine) {
    const repositories = {
        kokoro: ['onnx-community/Kokoro-82M-v1.0-ONNX'],
        chatterbox: ['onnx-community/chatterbox-ONNX'],
        'kitten-v08': ['KittenML/kitten-tts-nano-0.8-int8', 'KittenML/kitten-tts-micro-0.8', 'KittenML/kitten-tts-mini-0.8'],
        supertonic: ['supertone-oss-archive/supertonic-3'],
        pocket: ['vlapky/pocket-tts-onnx'],
        musicgen: ['Xenova/musicgen-small'],
        text: ['onnx-community/Qwen3-0.6B-ONNX']
    };
    if (Object.hasOwn(compactModels, engine) && engine !== 'voices') {
        repositories[engine] = [compactModels[engine].split('/resolve/')[0]];
        if (engine === 'phonon') repositories[engine].push('gradium/phonon-voices');
    }
    const prefixes = repositories[engine]?.map(repo => `https://huggingface.co/${repo}/`);
    if (engine === 'sano') prefixes.push('https://raw.githubusercontent.com/Ampixa/sanoTTS/');
    if (!prefixes) throw new Error('Select a supported local neural engine first.');
    if (typeof caches === 'undefined') throw new Error('Model cache storage is unavailable in this browser.');
    const buckets = ['musicgen', 'chatterbox', 'text'].includes(engine) ? ['transformers-cache'] : engine === 'kokoro' ? ['transformers-cache', 'kokoro-voices', 'tts-rocks-models-v1']
        : engine === 'pocket' ? ['pocket-tts-js-v1'] : ['tts-rocks-models-v1'];
    const available = await caches.keys();
    let removed = 0;
    for (const name of buckets) {
        if (!available.includes(name)) continue;
        const cache = await caches.open(name);
        for (const request of await cache.keys()) {
            if (prefixes.some(prefix => request.url.startsWith(prefix)) && await cache.delete(request)) removed++;
        }
    }
    return removed;
}
