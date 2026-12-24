const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const source = fs.readFileSync(path.join(__dirname, '../tts.js'), 'utf8');

function fixture(afterCutoff = false) {
    const calls = [], logs = [], plays = [];
    const mockURL = class extends URL {
        static createObjectURL() { return 'blob:fixture'; }
        static revokeObjectURL() {}
    };
    const mockDate = class extends Date {
        static now() { return Date.UTC(2027, 0, afterCutoff ? 7 : 5); }
    };
    const context = vm.createContext({
        URL: mockURL, URLSearchParams, Date: mockDate, AbortController, Blob,
        location: {origin:'https://example.invalid'},
        document: {
            baseURI:'https://example.invalid/overlay', documentElement:{hasAttribute:()=>false},
            addEventListener(){}, getElementsByTagName:()=>[], getElementById:()=>null,
            createElement(tag) {
                assert.equal(tag,'audio');
                return {play: async()=>{plays.push('play');}, pause(){}};
            }
        },
        AudioContext: class {constructor(){this.state='running';}},
        speechSynthesis:{getVoices:()=>[{name:'fixture'}]}, navigator:{},
        console:{error:(...v)=>logs.push(v),warn:(...v)=>logs.push(v),info(){}},
        fetch: async (url, request) => {
            calls.push({url,...request});
            return {ok:true, blob: async()=>new Blob(['not actual audio'])};
        }
    });
    context.window = context;
    vm.runInContext(source,context);
    const T=context.TTS;
    function configure(options) {
        T.configure(new URLSearchParams({tts:'en-US',ttsprovider:'openai',...options}));
    }
    async function speak() {
        assert.equal(T.TTSProvider,'openai','requested OpenAI-compatible endpoint must stay selected');
        await T.openAITTS('synthetic text');
        T.cancelOpenAISpeech();
    }
    return {T,configure,speak,calls,logs,plays};
}
for (const afterCutoff of [false,true]) {
    test('keyless custom HTTP remains selected '+(afterCutoff?'after':'before')+' cutoff', async () => {
        const h=fixture(afterCutoff);
        h.configure({openaiendpoint:'http://127.0.0.1:5555/v1/audio/speech'});
        await h.speak();
        assert.equal(h.calls.length,1);
        assert.equal(h.calls[0].url,'http://127.0.0.1:5555/v1/audio/speech');
        assert.equal(h.calls[0].headers.Authorization,undefined);
        assert.equal(JSON.parse(h.calls[0].body).model,'tts-1');
        assert.equal(h.plays.length,1);
    });
}
test('relative custom endpoint is still HTTP even when Realtime is supplied',async()=>{
    const h=fixture(true);
    h.T.openAIRealtimePort=()=>{throw new Error('wrong transport');};
    h.configure({openaiendpoint:'/local/speech',openaimodel:'gpt-4o-mini-tts'});
    await h.speak();
    assert.equal(h.calls.length,1);assert.equal(h.calls[0].url,'/local/speech');
    assert.equal(h.calls[0].headers.Authorization,undefined);
});
test('configured custom key still goes to existing HTTP transport',async()=>{
    const h=fixture(true);
    h.configure({openaiendpoint:'https://speech.example.invalid/v1/audio/speech',openaikey:'fake-key',openaimodel:'custom-tts'});
    await h.speak();
    assert.equal(h.calls[0].headers.Authorization,'Bearer fake-key');
    assert.equal(JSON.parse(h.calls[0].body).model,'custom-tts');
});
test('default official HTTP requires key before cutoff; supplied key still works',async()=>{
    const h=fixture(); h.configure({});
    assert.equal(h.T.TTSProvider,'system');assert.equal(h.calls.length,0);
    const keyed=fixture();keyed.configure({openaikey:'fake-key'});
    await keyed.speak();assert.equal(keyed.calls[0].url,'https://api.openai.com/v1/audio/speech');
    assert.equal(keyed.calls[0].headers.Authorization,'Bearer fake-key');
});
test('official saved model after cutoff retains existing migration without HTTP fetch',async()=>{
    const h=fixture(true);h.configure({openaimodel:'tts-1-hd'});
    assert.equal(h.T.TTSProvider,'openai');await h.T.openAITTS('synthetic');
    assert.equal(h.calls.length,0);assert.equal(h.plays.length,0);
    assert.ok(h.logs.some(line=>line.join(' ').includes('choose GPT Realtime')));
});
test('official saved model with host Realtime provider still uses Realtime',async()=>{
    const h=fixture(true);
    h.T.openAIRealtimePort=()=>{};
    h.T.renderOpenAIRealtime=async(provider,options)=>{
        assert.equal(provider,h.T.openAIRealtimePort);assert.equal(options.text,'synthetic text');
        return {blob:new Blob(['mock only'])};
    };
    h.configure({openaimodel:'gpt-4o-mini-tts-2025-12-15'});
    await h.speak();assert.equal(h.calls.length,0);assert.equal(h.plays.length,1);
});
test('malformed, non-HTTP and official endpoint spellings do not opt into keyless HTTP',()=>{
    for (const openaiendpoint of ['http://[','data:text/plain,test','https://API.OPENAI.COM/v1/audio/speech','https://example.invalid/api.openai.com']) {
        const h=fixture();h.configure({openaiendpoint});
        assert.equal(h.T.TTSProvider,'system',openaiendpoint);assert.equal(h.calls.length,0);
    }
});

function drainPublicSpeech() {
    return new Promise(resolve => setImmediate(resolve));
}
for (const afterCutoff of [false,true]) {
    test('public speak invokes configured keyless custom HTTP '+(afterCutoff?'after':'before')+' cutoff',async()=>{
        const h=fixture(afterCutoff);
        h.configure({openaiendpoint:'http://127.0.0.1:5555/v1/audio/speech'});
        h.T.speak('synthetic text');
        await drainPublicSpeech();
        assert.equal(h.calls.length,1);
        assert.equal(JSON.parse(h.calls[0].body).input,'synthetic text');
        assert.equal(h.calls[0].headers.Authorization,undefined);
        assert.equal(h.plays.length,1);
        h.T.cancelOpenAISpeech();
    });
}
test('public speak drains keyless custom relative endpoint queue in order',async()=>{
    const h=fixture(true);
    h.T.openAIRealtimePort=()=>{throw new Error('wrong transport');};
    h.configure({openaiendpoint:'/local/speech',openaimodel:'gpt-4o-mini-tts'});
    h.T.speak('first');
    h.T.speak('second');
    await drainPublicSpeech();
    assert.equal(h.calls.length,1);
    assert.equal(JSON.parse(h.calls[0].body).input,'first');
    assert.equal(h.T.premiumQueueTTS.length,1);
    h.T.audio.onended();
    await drainPublicSpeech();
    assert.equal(h.calls.length,2);
    assert.equal(h.calls[1].url,'/local/speech');
    assert.equal(JSON.parse(h.calls[1].body).input,'second');
    assert.equal(h.calls[1].headers.Authorization,undefined);
    assert.equal(h.plays.length,2);
    h.T.cancelOpenAISpeech();
});
test('public speak retains custom keyed and official keyed HTTP routes',async()=>{
    for (const options of [{openaikey:'fake-key'},{openaikey:'fake-key',openaiendpoint:'https://speech.example.invalid/v1/audio/speech'}]) {
        const h=fixture();h.configure(options);h.T.speak('synthetic text');
        await drainPublicSpeech();
        assert.equal(h.calls.length,1);
        assert.equal(h.calls[0].headers.Authorization,'Bearer fake-key');
        assert.equal(h.calls[0].url,options.openaiendpoint||'https://api.openai.com/v1/audio/speech');
        h.T.cancelOpenAISpeech();
    }
});
test('public speak retains migration and Realtime routing for official endpoint',async()=>{
    const h=fixture(true);h.configure({openaimodel:'tts-1-hd'});
    h.T.speak('synthetic text');await drainPublicSpeech();
    assert.equal(h.calls.length,0);assert.equal(h.plays.length,0);
    assert.ok(h.logs.some(line=>line.join(' ').includes('choose GPT Realtime')));
    const r=fixture(true);r.T.openAIRealtimePort=()=>{};
    r.T.renderOpenAIRealtime=async(provider,options)=>{
        assert.equal(provider,r.T.openAIRealtimePort);assert.equal(options.text,'synthetic text');
        return {blob:new Blob(['mock only'])};
    };
    r.configure({openaimodel:'gpt-4o-mini-tts-2025-12-15'});
    r.T.speak('synthetic text');await drainPublicSpeech();
    assert.equal(r.calls.length,0);assert.equal(r.plays.length,1);r.T.cancelOpenAISpeech();
});
