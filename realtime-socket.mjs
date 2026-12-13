// Bridges a fresh caller-owned WebSocket to the Realtime WAV collector.
// createSocket must synchronously return a new CONNECTING WebSocket for the
// OpenAI Realtime protocol, never a shared connection. Credential issuance,
// destination selection and socket construction belong to the caller.
const MAX_QUEUED_EVENTS = 256;
const MAX_QUEUED_CHARS = 4 * 1024 * 1024;

export async function openRealtimeSpeechPort(createSocket, { signal, readyTimeoutMs = 15000 } = {}) {
    signal?.throwIfAborted();
    if (!Number.isInteger(readyTimeoutMs) || readyTimeoutMs < 1 || readyTimeoutMs > 2147483647)
        throw new RangeError("Invalid Realtime ready timeout");
    const socket = createSocket();
    let closed = false;
    let failure;
    let ready = false;
    let waiter;
    let chars = 0;
    const queued = [];
    let resolveReady, rejectReady;
    const readiness = new Promise((resolve, reject) => { resolveReady = resolve; rejectReady = reject; });
    const timer = setTimeout(() => finish(new Error("Realtime session was not ready in time")), readyTimeoutMs);

    function finish(error) {
        if (closed) return;
        closed = true;
        failure = error;
        clearTimeout(timer);
        signal?.removeEventListener("abort", onAbort);
        socket.removeEventListener("message", onMessage);
        socket.removeEventListener("error", onError);
        socket.removeEventListener("close", onClose);
        queued.length = 0;
        chars = 0;
        if (!ready) rejectReady(error || new Error("Realtime session closed before readiness"));
        if (waiter) {
            const { resolve, reject } = waiter;
            waiter = undefined;
            if (error) reject(error);
            else resolve({ done: true });
        }
        if (socket.readyState < 2) {
            try { socket.close(); } catch {}
        }
    }
    // Abort during readiness only. The WAV collector owns cancellation after
    // handoff and must be able to send response.cancel before closing.
    function onAbort() { finish(signal.reason); }
    function onError() { finish(new Error("Realtime socket failed")); }
    function onClose() { finish(new Error("Realtime socket closed before speech finished")); }
    function onMessage(message) {
        if (closed) return;
        const raw = message.data;
        let event;
        try {
            if (typeof raw !== "string" || raw.length > MAX_QUEUED_CHARS) throw new Error();
            event = JSON.parse(raw);
            if (!event || typeof event.type !== "string") throw new Error();
        } catch {
            finish(new Error("Invalid Realtime socket message"));
            return;
        }
        if (!ready) {
            if (event.type === "error") finish(new Error("Realtime session rejected setup"));
            else if (event.type === "session.created" && socket.readyState === 1) {
                ready = true;
                clearTimeout(timer);
                signal?.removeEventListener("abort", onAbort);
                resolveReady();
            }
            return;
        }
        if (waiter) {
            const { resolve } = waiter;
            waiter = undefined;
            resolve({ done: false, value: event });
        } else {
            if (queued.length >= MAX_QUEUED_EVENTS || chars + raw.length > MAX_QUEUED_CHARS) {
                finish(new Error("Realtime socket event queue is full"));
                return;
            }
            queued.push({ event, length: raw.length });
            chars += raw.length;
        }
    }
    socket.addEventListener("message", onMessage);
    socket.addEventListener("error", onError);
    socket.addEventListener("close", onClose);
    signal?.addEventListener("abort", onAbort, { once: true });
    if (signal?.aborted) onAbort();
    else if (socket.readyState !== 0) finish(new Error("Realtime socket must be fresh and connecting"));
    await readiness;
    if (closed) throw failure;
    if (signal?.aborted) {
        finish();
        signal.throwIfAborted();
    }
    let iterated = false;
    return {
        send(event) {
            if (closed || socket.readyState !== 1) throw new Error("Realtime socket is not open");
            socket.send(JSON.stringify(event));
        },
        close() { finish(); },
        events: { [Symbol.asyncIterator]() {
            if (iterated) throw new Error("Realtime socket events are single-consumer");
            iterated = true;
            return {
                next() {
                    if (failure) return Promise.reject(failure);
                    if (closed) return Promise.resolve({ done: true });
                    if (queued.length) {
                        const { event, length } = queued.shift();
                        chars -= length;
                        return Promise.resolve({ done: false, value: event });
                    }
                    if (waiter) return Promise.reject(new Error("Realtime socket already has a pending read"));
                    return new Promise((resolve, reject) => { waiter = { resolve, reject }; });
                },
            };
        } },
    };
}

export async function connectRealtimeSpeech(value, { model, signal }) {
    signal.throwIfAborted();
    if (typeof value !== "string" || !/^ek_[A-Za-z0-9._-]+$/.test(value))
        throw new Error("Enter a short-lived OpenAI client secret (ek_...).");
    try {
        return await openRealtimeSpeechPort(() => new WebSocket(
            "wss://api.openai.com/v1/realtime?model=" + encodeURIComponent(model),
            ["realtime", "openai-insecure-api-key." + value]
        ), { signal });
    } catch (error) {
        signal.throwIfAborted();
        throw new Error("OpenAI Realtime could not connect. Check your connection and try a fresh client secret.", { cause: error });
    }
}

// The embedding supplies a fresh client secret from its own trusted server.
export function createRealtimeSpeechProvider(requestSession) {
    return async ({ model, signal }) => {
        signal.throwIfAborted();
        const session = await requestSession({ model, signal });
        signal.throwIfAborted();
        if (!session || typeof session.value !== "string" || !session.value.startsWith("ek_") ||
            !(session.expires_at > Date.now() / 1000)) throw new Error("A fresh OpenAI Realtime client secret is required.");
        return connectRealtimeSpeech(session.value, { model, signal });
    };
}

export const localRealtimeSpeech = createRealtimeSpeechProvider(async ({ signal }) => {
    const response = await fetch('/speech-session', {
        method: 'POST', mode: 'same-origin', credentials: 'omit', redirect: 'error',
        headers: { 'X-TTS-Rocks': 'realtime' }, signal
    });
    if (response.status === 401 || response.status === 403)
        throw new Error('Check OPENAI_API_KEY and Realtime access, then restart the local server.');
    if (response.status === 429) throw new Error('OpenAI usage limit reached. Check your quota or try again later.');
    if (!response.ok) throw new Error('Could not start OpenAI Realtime. Check the local server and try again.');
    return response.json();
});
