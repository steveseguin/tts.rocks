export class NeuralClient {
    constructor() {
        this.worker = null;
        this.pending = new Map();
        this.nextId = 0;
    }

    request(type, options, onProgress) {
        const preference = options.powerPreference || 'default';
        const workerKind = options.engine === 'chatterbox' ? `chatterbox:${options.device}` : 'neural';
        if (this.worker && (this.powerPreference !== preference || this.workerKind !== workerKind)) this.cancel();
        this.powerPreference = preference;
        this.workerKind = workerKind;
        if (!this.worker) {
            this.worker = options.engine === 'chatterbox'
                ? new Worker(new URL('./chatterbox-worker.js', import.meta.url), { type: 'module' })
                : new Worker(new URL('./neural-worker.js', import.meta.url), { type: 'module' });
            const worker = this.worker;
            worker.onmessage = ({ data }) => {
                if (this.worker !== worker) return;
                if (data.id === this.draining) {
                    if (data.type !== 'progress') {
                        this.draining = null;
                        clearTimeout(this.drainTimer);
                        for (const request of this.pending.values()) request.send();
                    }
                    return;
                }
                const request = this.pending.get(data.id);
                if (!request) return;
                if (data.type === 'progress') {
                    if (data.device) this.gpuEngine = data.device === 'webgpu' ? request.engine : null;
                    try {
                        if (request.onProgress) request.onProgress(data);
                    } catch (error) {
                        this.cancel(error);
                    }
                    return;
                }
                this.pending.delete(data.id);
                if (data.error) {
                    request.reject(new Error(data.error));
                    if (this.workerKind.startsWith('chatterbox:')) this.cancel();
                }
                else request.resolve(data.result);
            };
            this.worker.onerror = event => this.cancel(new Error(event.message || 'Speech worker failed to load'));
            this.worker.onmessageerror = () => this.cancel(new Error('Speech worker returned unreadable audio data'));
        }
        const id = ++this.nextId;
        return new Promise((resolve, reject) => {
            const send = () => {
                try {
                    if (this.gpuEngine !== options.engine || options.device === 'wasm') this.gpuEngine = null;
                    this.worker.postMessage({ id, type, options: { ...options, assetBase: new URL('./thirdparty/neural/', document.baseURI).href } });
                } catch (error) {
                    this.pending.delete(id);
                    reject(error);
                }
            };
            this.pending.set(id, { resolve, reject, onProgress, engine: options.engine, send });
            if (!this.draining) send();
        });
    }

    stop() {
        // A warm GPU graph can already be running before its first progress message.
        // Reject immediately, then let that pass finish before sending the next job.
        if (!this.draining) {
            if (this.workerKind !== 'neural' || !this.gpuEngine || this.pending.size !== 1) return this.cancel();
            const id = this.pending.keys().next().value;
            this.draining = id;
            this.worker.postMessage({ id, type: 'stop' });
            this.drainTimer = setTimeout(() => this.cancel(new Error('GPU did not respond. Try CPU.')), 30000);
        }
        for (const job of this.pending.values()) job.reject(new DOMException('Generation stopped', 'AbortError'));
        this.pending.clear();
    }

    cancel(error = new DOMException('Generation stopped', 'AbortError')) {
        clearTimeout(this.drainTimer);
        this.gpuEngine = null;
        this.draining = null;
        if (this.worker) this.worker.terminate();
        this.worker = null;
        for (const request of this.pending.values()) request.reject(error);
        this.pending.clear();
    }
}
