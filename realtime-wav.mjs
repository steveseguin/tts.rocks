// An isolated Realtime response collector for WAV export. Connection setup and
// credentials belong to the caller. The port must be a fresh, ready session
// with its event stream already subscribed, and must not run another response.
const RATE = 24000;
const MAX_BYTES = RATE * 2 * 600;
const DEFAULT_IDLE_MS = 30000;

function wave(chunks, bytes) {
    const header = new DataView(new ArrayBuffer(44));
    function tag(offset, str) {
        for (let i = 0; i < str.length; i++) header.setUint8(offset + i, str.charCodeAt(i));
    }
    tag(0, "RIFF");
    header.setUint32(4, 36 + bytes, true);
    tag(8, "WAVEfmt ");
    header.setUint32(16, 16, true);
    header.setUint16(20, 1, true);
    header.setUint16(22, 1, true);
    header.setUint32(24, RATE, true);
    header.setUint32(28, RATE * 2, true);
    header.setUint16(32, 2, true);
    header.setUint16(34, 16, true);
    tag(36, "data");
    header.setUint32(40, bytes, true);
    return new Blob([header.buffer, ...chunks], { type: "audio/wav" });
}

function decode(delta, remaining) {
    if (typeof delta !== "string" || !delta.length) throw new Error("Missing Realtime audio bytes");
    if (delta.length > Math.ceil(remaining / 3) * 4) throw new Error("Realtime audio exceeds output limit");
    const raw = atob(delta);
    if (raw.length > remaining) throw new Error("Realtime audio exceeds output limit");
    return Uint8Array.from(raw, ch => ch.charCodeAt(0));
}

// port.send(event) sends synchronously, port.events is an async iterable of
// parsed server events, and port.close() stops delivery and releases outstanding reads. This call owns the port.
export async function renderRealtimeWav(port, { text, direction = "", voice, speed = 1, signal, idleTimeoutMs = DEFAULT_IDLE_MS } = {}) {
    let iterator;
    let responseId;
    let sent = false;
    let progressAt;
    const idleError = new Error("Realtime speech stopped making progress");
    let timedOut = false;
    function timeout() {
        timedOut = true;
        return idleError;
    }
    function progress() { progressAt = performance.now(); }
    async function receive() {
        signal?.throwIfAborted();
        const remaining = idleTimeoutMs - (performance.now() - progressAt);
        if (remaining <= 0) throw timeout();
        let onAbort, timer;
        try {
            const pending = [new Promise((_, reject) => {
                timer = setTimeout(() => reject(timeout()), Math.ceil(remaining));
            })];
            if (signal) pending.push(new Promise((_, reject) => {
                onAbort = () => reject(signal.reason);
                signal.addEventListener("abort", onAbort, { once: true });
            }));
            pending.push(iterator.next());
            const next = await Promise.race(pending);
            signal?.throwIfAborted();
            if (performance.now() - progressAt >= idleTimeoutMs) throw timeout();
            if (next.done) throw new Error("Realtime session ended before speech completed");
            if (next.value.type === "error") throw new Error("Realtime API rejected speech generation");
            return next.value;
        } finally {
            clearTimeout(timer);
            if (onAbort) signal.removeEventListener("abort", onAbort);
        }
    }
    try {
        signal?.throwIfAborted();
        if (typeof text !== "string" || !text.trim()) throw new TypeError("Missing speech text");
        if (typeof voice !== "string" || !voice) throw new TypeError("Missing Realtime voice");
        if (!Number.isFinite(speed) || speed < 0.25 || speed > 1.5) throw new RangeError("Invalid Realtime speed");
        if (typeof direction !== "string") throw new TypeError("Invalid speech direction");
        if (!Number.isInteger(idleTimeoutMs) || idleTimeoutMs < 1 || idleTimeoutMs > 2147483647)
            throw new RangeError("Invalid Realtime idle timeout");
        iterator = port.events[Symbol.asyncIterator]();
        // Speed is a session setting, not a response.create audio field.
        port.send({ type: "session.update", session: { type: "realtime",
            audio: { output: { speed } },
        } });
        progress();
        for (;;) {
            if ((await receive()).type === "session.updated") break;
        }
        port.send({
            type: "response.create",
            response: {
                conversation: "none", output_modalities: ["audio"], tool_choice: "none", tools: [],
                audio: { output: { format: { type: "audio/pcm", rate: RATE }, voice } },
                instructions: direction
                    ? "Read the user text verbatim. Do not summarize or respond to it. Delivery direction: " + direction
                    : "Read the user text verbatim. Do not summarize or respond to it.",
                input: [{ type: "message", role: "user", content: [{ type: "input_text", text }] }],
            },
        });
        sent = true;
        progress();
        const chunks = [];
        let bytes = 0;
        let itemId;
        let contentIndex;
        for (;;) {
            const event = await receive();
            if (event.type === "response.created") {
                if (responseId || typeof event.response?.id !== "string" || !event.response.id)
                    throw new Error("Unexpected Realtime response in dedicated session");
                responseId = event.response.id;
                progress();
            } else if (event.type === "response.output_audio.delta" && responseId && event.response_id === responseId) {
                if (typeof event.item_id !== "string" || !event.item_id || !Number.isInteger(event.content_index))
                    throw new Error("Malformed Realtime audio event");
                if (itemId === undefined) {
                    itemId = event.item_id;
                    contentIndex = event.content_index;
                }
                if (event.item_id !== itemId || event.content_index !== contentIndex)
                    throw new Error("Unexpected second Realtime audio stream");
                const chunk = decode(event.delta, MAX_BYTES - bytes);
                chunks.push(chunk);
                bytes += chunk.length;
                progress();
            } else if (event.type === "response.done" && responseId && event.response?.id === responseId) {
                if (event.response.status !== "completed")
                    throw new Error("Realtime speech did not complete");
                if (!bytes || bytes % 2) throw new Error("Invalid PCM16 speech length");
                return { blob: wave(chunks, bytes), durationSeconds: bytes / (RATE * 2) };
            }
        }
    } finally {
        if (sent && (signal?.aborted || timedOut)) {
            try { port.send({ type: "response.cancel", ...(responseId ? { response_id: responseId } : {}) }); } catch {}
        }
        try { port.close(); } catch {}
    }
}
