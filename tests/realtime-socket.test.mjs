import assert from "node:assert/strict";
import test from "node:test";
import { openRealtimeSpeechPort } from "../realtime-socket.mjs";
import { renderRealtimeWav } from "../realtime-wav.mjs";

class FakeSocket extends EventTarget {
    readyState = 0;
    closed = 0;
    sent = [];
    push(event) { this.raw(JSON.stringify(event)); }
    raw(data) { this.dispatchEvent(new MessageEvent("message", { data })); }
    open() { this.readyState = 1; this.dispatchEvent(new Event("open")); }
    ready() { this.open(); this.push({ type: "session.created" }); }
    close() { this.readyState = 3; this.closed++; this.dispatchEvent(new Event("close")); }
    send(raw) { this.sent.push(JSON.parse(raw)); }
}

test("waits for session.created, not transport open, and delivers queued and live events in order", async () => {
    const ws = new FakeSocket();
    let admitted = false;
    const pending = openRealtimeSpeechPort(() => ws).then(port => { admitted = true; return port; });
    ws.open();
    await Promise.resolve();
    assert.equal(admitted, false);
    ws.push({ type: "session.created" });
    ws.push({ type: "one" });
    const p = await pending;
    const events = p.events[Symbol.asyncIterator]();
    assert.deepEqual(await events.next(), { done: false, value: { type: "one" } });
    const waiting = events.next();
    ws.push({ type: "two" });
    assert.deepEqual(await waiting, { done: false, value: { type: "two" } });
    p.send({ type: "test" });
    assert.deepEqual(ws.sent, [{ type: "test" }]);
    assert.throws(() => p.events[Symbol.asyncIterator](), /single-consumer/);
    const released = events.next();
    p.close();
    assert.deepEqual(await released, { done: true });
    p.close();
    assert.equal(ws.closed, 1);
});

test("timed out and aborted pre-ready sockets close without sending", { timeout: 1000 }, async () => {
    const ws = new FakeSocket();
    const slow = openRealtimeSpeechPort(() => ws, { readyTimeoutMs: 20 });
    ws.open();
    await assert.rejects(slow, /not ready in time/);
    const ws2 = new FakeSocket();
    const ctrl = new AbortController();
    const aborted = openRealtimeSpeechPort(() => ws2, { signal: ctrl.signal });
    ctrl.abort();
    await assert.rejects(aborted, { name: "AbortError" });
    assert.equal(ws.closed, 1);
    assert.equal(ws2.closed, 1);
    assert.deepEqual([...ws.sent, ...ws2.sent], []);
    await assert.rejects(openRealtimeSpeechPort(() => assert.fail("opened after abort"), { signal: ctrl.signal }),
                         { name: "AbortError" });
});

test("abort at readiness closes even after the session-created event was queued", async () => {
    const ws = new FakeSocket();
    const ctrl = new AbortController();
    const pending = openRealtimeSpeechPort(() => ws, { signal: ctrl.signal });
    ws.ready();
    ctrl.abort();
    await assert.rejects(pending, { name: "AbortError" });
    assert.equal(ws.closed, 1);
});

test("setup errors are generic; socket closure does not leave the consumer waiting", async () => {
    const ws = new FakeSocket();
    const pending = openRealtimeSpeechPort(() => ws);
    ws.open();
    ws.push({ type: "error", error: { message: "private setup detail" } });
    await assert.rejects(pending, { message: "Realtime session rejected setup" });
    assert.equal(ws.closed, 1);
    const ws2 = new FakeSocket();
    const next = openRealtimeSpeechPort(() => ws2);
    ws2.ready();
    const port = await next;
    const wait = port.events[Symbol.asyncIterator]().next();
    ws2.close();
    await assert.rejects(wait, /closed before speech finished/);
});

test("malformed messages and an overfull event queue fail closed", async () => {
    for (const [inject, expected] of [
        [ws => ws.raw("{"), /Invalid Realtime socket message/],
        [ws => { for (let i = 0; i < 257; i++) ws.push({ type: "queued" }); }, /event queue is full/],
    ]) {
        const ws = new FakeSocket();
        const pending = openRealtimeSpeechPort(() => ws);
        ws.ready();
        const port = await pending;
        inject(ws);
        await assert.rejects(port.events[Symbol.asyncIterator]().next(), expected);
        assert.equal(ws.closed, 1);
    }
});

test("real collector receives byte-ordered WAV through the socket adapter", async () => {
    const ws = new FakeSocket();
    const pending = openRealtimeSpeechPort(() => ws);
    ws.ready();
    const port = await pending;
    const rendering = renderRealtimeWav(port, { text: "test", voice: "marin" });
    ws.push({ type: "session.updated" });
    ws.push({ type: "response.created", response: { id: "r" } });
    ws.push({ type: "response.output_audio.delta", response_id: "r", item_id: "i",
              content_index: 0, delta: "AQIDBA==" });
    ws.push({ type: "response.done", response: { id: "r", status: "completed" } });
    const { blob } = await rendering;
    assert.deepEqual([...new Uint8Array(await blob.arrayBuffer()).subarray(44)], [1, 2, 3, 4]);
    assert.deepEqual(ws.sent.map(e => e.type), ["session.update", "response.create"]);
    assert.equal(ws.closed, 1);
});

test("collector cancellation after socket handoff is sent before close", async () => {
    const ws = new FakeSocket();
    const ctrl = new AbortController();
    const pending = openRealtimeSpeechPort(() => ws, { signal: ctrl.signal });
    ws.ready();
    const port = await pending;
    const rendering = renderRealtimeWav(port, { text: "test", voice: "marin", signal: ctrl.signal });
    ws.push({ type: "session.updated" });
    await new Promise(resolve => setImmediate(resolve));
    ws.push({ type: "response.created", response: { id: "r" } });
    await new Promise(resolve => setImmediate(resolve));
    ctrl.abort();
    await assert.rejects(rendering, { name: "AbortError" });
    assert.deepEqual(ws.sent.at(-1), { type: "response.cancel", response_id: "r" });
    assert.equal(ws.closed, 1);
});
