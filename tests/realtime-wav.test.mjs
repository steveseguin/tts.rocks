import assert from "node:assert/strict";
import test from "node:test";
import { renderRealtimeWav } from "../realtime-wav.mjs";

const options = { text: "Hello world", voice: "marin", speed: 1.25, direction: "Read softly" };
const updated = { type: "session.updated" };
const created = { type: "response.created", response: { id: "one" } };
const delta = (bytes, id = "one", item = "a") => ({
    type: "response.output_audio.delta", response_id: id, item_id: item, content_index: 0,
    delta: Buffer.from(bytes).toString("base64"),
});
const done = (status = "completed") => ({ type: "response.done", response: { id: "one", status } });
function fake(events) {
    const p = { sent: [], closed: 0, send(e) { this.sent.push(e); }, close() { this.closed++; } };
    p.events = { async *[Symbol.asyncIterator]() {
        for (const event of events) yield typeof event === "function" ? await event(p) : event;
    } };
    return p;
}

test("writes ordered PCM16 WAV and keeps guidance separate from source text", async () => {
    const p = fake([
        updated, created, delta([99, 99], "wrong"), delta([1]), delta([2, 3, 4]), done(),
    ]);
    const { blob, durationSeconds } = await renderRealtimeWav(p, options);
    const b = Buffer.from(await blob.arrayBuffer());
    assert.equal(blob.type, "audio/wav");
    assert.equal(b.toString("ascii", 0, 4), "RIFF");
    assert.equal(b.readUInt32LE(4), b.length - 8);
    assert.equal(b.toString("ascii", 8, 16), "WAVEfmt ");
    assert.equal(b.readUInt16LE(20), 1);
    assert.equal(b.readUInt16LE(22), 1);
    assert.equal(b.readUInt32LE(24), 24000);
    assert.equal(b.readUInt32LE(28), 48000);
    assert.equal(b.readUInt16LE(34), 16);
    assert.equal(b.toString("ascii", 36, 40), "data");
    assert.equal(b.readUInt32LE(40), 4);
    assert.deepEqual([...b.subarray(44)], [1, 2, 3, 4]);
    assert.equal(durationSeconds, 2 / 24000);
    assert.deepEqual(p.sent.map(e => e.type), ["session.update", "response.create"]);
    assert.equal(p.sent[0].session.audio.output.speed, 1.25);
    assert.deepEqual(p.sent[1].response.audio.output.format, { type: "audio/pcm", rate: 24000 });
    assert.equal(p.sent[1].response.audio.output.speed, undefined);
    assert.equal(p.sent[1].response.input[0].content[0].text, options.text);
    assert.match(p.sent[1].response.instructions, /Read softly/);
    assert.equal(p.closed, 1);
});

for (const [name, events, pattern] of [
    ["odd final sample", [updated, created, delta([1]), done()], /Invalid PCM16/],
    ["empty output", [updated, created, done()], /Invalid PCM16/],
    ["incomplete response", [updated, created, delta([1, 2]), done("incomplete")], /did not complete/],
    ["session closed", [updated, created, delta([1, 2])], /ended before/],
    ["provider error", [{ type: "error", error: { message: "private data" } }], /API rejected/],
    ["invalid base64", [updated, created, { ...delta([1]), delta: "***" }, done()], /Invalid character/],
    ["unrelated stream", [updated, created, delta([1]), delta([2], "one", "b"), done()], /second Realtime audio stream/],
]) {
    test("rejects " + name, async () => {
        const p = fake(events);
        await assert.rejects(renderRealtimeWav(p, options), pattern);
        assert.equal(p.closed, 1);
    });
}

test("abort before setup sends nothing and closes", async () => {
    const p = fake([]);
    await assert.rejects(renderRealtimeWav(p, { ...options, signal: AbortSignal.abort() }), { name: "AbortError" });
    assert.deepEqual(p.sent, []);
    assert.equal(p.closed, 1);
});

test("abort while waiting for configuration never starts generation", async () => {
    const ctrl = new AbortController();
    const p = fake([() => { ctrl.abort(); return new Promise(() => {}); }]);
    await assert.rejects(renderRealtimeWav(p, { ...options, signal: ctrl.signal }), { name: "AbortError" });
    assert.deepEqual(p.sent.map(e => e.type), ["session.update"]);
    assert.equal(p.closed, 1);
});

test("abort while receiving audio cancels the exact response and ignores subsequent chunks", async () => {
    const ctrl = new AbortController();
    const p = fake([updated, created, delta([1, 2]), () => {
        ctrl.abort();
        return delta([3, 4]);
    }, done()]);
    await assert.rejects(renderRealtimeWav(p, { ...options, signal: ctrl.signal }), { name: "AbortError" });
    assert.deepEqual(p.sent.at(-1), { type: "response.cancel", response_id: "one" });
    assert.equal(p.closed, 1);
});

test("invalid speed never sends events", async () => {
    const p = fake([]);
    await assert.rejects(renderRealtimeWav(p, { ...options, speed: 2 }), RangeError);
    assert.deepEqual(p.sent, []);
    assert.equal(p.closed, 1);
});

const stalled = () => new Promise(() => {});

test("silent configuration stalls time out and close without starting a response", { timeout: 1000 }, async () => {
    const p = fake([stalled]);
    await assert.rejects(renderRealtimeWav(p, { ...options, idleTimeoutMs: 20 }), /stopped making progress/);
    assert.deepEqual(p.sent.map(e => e.type), ["session.update"]);
    assert.equal(p.closed, 1);
});

test("stalled audio cancels the exact response, discards partial bytes, and permits a fresh render", { timeout: 1000 }, async () => {
    const p = fake([updated, created, delta([1, 2]), stalled]);
    await assert.rejects(renderRealtimeWav(p, { ...options, idleTimeoutMs: 20 }), /stopped making progress/);
    assert.deepEqual(p.sent.at(-1), { type: "response.cancel", response_id: "one" });
    assert.equal(p.closed, 1);
    const next = fake([updated, created, delta([3, 4]), done()]);
    const { blob } = await renderRealtimeWav(next, options);
    assert.deepEqual([...new Uint8Array(await blob.arrayBuffer()).subarray(44)], [3, 4]);
});

test("unrelated events do not extend the speech progress deadline", { timeout: 1000 }, async t => {
    // A fake monotonic clock makes this independent of host load and timer firing.
    let now = 0;
    t.mock.method(performance, "now", () => now);
    const p = fake([updated, created,
        () => { now = 10; return delta([1, 2], "unrelated"); },
        () => { now = 21; return { type: "rate_limits.updated" }; },
        () => { assert.fail("collector requested another event after the progress deadline"); },
    ]);
    await assert.rejects(renderRealtimeWav(p, { ...options, idleTimeoutMs: 20 }), /stopped making progress/);
    assert.deepEqual(p.sent.at(-1), { type: "response.cancel", response_id: "one" });
    assert.equal(p.closed, 1);
});

test("matching speech progress extends the deadline", async t => {
    let now = 0;
    t.mock.method(performance, "now", () => now);
    const p = fake([
        () => { now = 15; return updated; },
        () => { now = 30; return created; },
        () => { now = 48; return delta([1, 2]); },
        () => { now = 67; return delta([3, 4]); },
        () => { now = 86; return done(); },
    ]);
    const { blob } = await renderRealtimeWav(p, { ...options, idleTimeoutMs: 20 });
    assert.deepEqual([...new Uint8Array(await blob.arrayBuffer()).subarray(44)], [1, 2, 3, 4]);
    assert.deepEqual(p.sent.map(e => e.type), ["session.update", "response.create"]);
    assert.equal(p.closed, 1);
});
