const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const html = fs.readFileSync(path.join(__dirname, '../caption-bridge.html'), 'utf8');
const inline = html.match(/<script>\s*([\s\S]*?)<\/script>/)[1];

function fixture({query='', stored='', denyRead=false, denyWrite=false, denyHistory=false}={}) {
    const ids = new Map(), historyCalls=[], storageCalls=[], joins=[];
    let randomCalls=0;
    let socket;
    const context=vm.createContext({
        URLSearchParams,
        location:{search:query,pathname:'/caption-bridge.html'},
        document:{getElementById(id){
            if(!ids.has(id)) ids.set(id,{textContent:'',hidden:false});
            return ids.get(id);
        }},
        history:{replaceState(_state,_title,url){
            if(denyHistory) throw new Error('history unavailable');
            historyCalls.push(url);
        }},
        localStorage:{
            getItem(key){storageCalls.push(['get',key]);if(denyRead) throw new Error('storage unavailable');return stored;},
            setItem(key,value){storageCalls.push(['set',key,value]);if(denyWrite) throw new Error('storage full');}
        },
        Math:Object.assign(Object.create(Math),{random(){randomCalls++;return 0;}}),
        WebSocket:class {
            constructor(){socket=this;}
            send(value){joins.push(JSON.parse(value));}
        },
        TTS:{configure(){},TTSProvider:'system',speech:false},
        console:{warn(){}},
        setTimeout(){throw new Error('Unexpected reconnect');}
    });
    context.window=context;
    vm.runInContext(inline,context);
    assert.ok(socket,'bridge opens one subscriber');
    socket.onopen();
    assert.equal(joins.length,1);
    return {room:joins[0].join,shown:ids.get('room').textContent,historyCalls,storageCalls,randomCalls};
}
function assertRoom(h,expected,{updated=true}={}) {
    assert.equal(h.room,expected);
    assert.equal(h.shown,expected,'Room card must show the exact joined room');
    assert.equal(h.historyCalls.length,updated?1:0);
    if(updated) {
        const url=new URL(h.historyCalls[0],'https://example.invalid');
        assert.equal(url.searchParams.get('room'),expected);
        assert.equal(url.pathname,'/caption-bridge.html');
    }
}
test('explicit room remains unchanged without touching localStorage/history',()=>{
    const h=fixture({query:'?room=explicit-room&tts=en-US'});
    assertRoom(h,'explicit-room',{updated:false});
    assert.deepEqual(h.storageCalls,[]);
    assert.equal(h.randomCalls,0);
});
test('stored room is displayed, joined and copied to the URL',()=>{
    const h=fixture({query:'?tts=en-US',stored:'StoredRoom123456'});
    assertRoom(h,'StoredRoom123456');
    assert.equal(new URL(h.historyCalls[0],'https://example.invalid').searchParams.get('tts'),'en-US');
    assert.deepEqual(h.storageCalls,[['get','cn_room_id']]);
    assert.equal(h.randomCalls,0);
});
test('generated room is displayed, persisted, joined and copied to the URL',()=>{
    const h=fixture({query:'?ttsprovider=system',stored:'invalid'});
    assertRoom(h,'A'.repeat(16));
    assert.deepEqual(h.storageCalls,[['get','cn_room_id'],['set','cn_room_id','A'.repeat(16)]]);
    assert.equal(new URL(h.historyCalls[0],'https://example.invalid').searchParams.get('ttsprovider'),'system');
    assert.equal(h.randomCalls,16);
});
test('storage read denial still displays and exposes the chosen room in its URL',()=>{
    const h=fixture({query:'?ttsprovider=system',denyRead:true});
    assertRoom(h,'A'.repeat(16));
    assert.equal(h.randomCalls,16);
});
test('storage write denial still joins and displays its generated room',()=>{
    const h=fixture({denyWrite:true});
    assertRoom(h,'A'.repeat(16));
    assert.equal(h.randomCalls,16);
});
test('history denial never replaces a valid stored room with a different one',()=>{
    const h=fixture({stored:'StoredRoom123456',denyHistory:true});
    assertRoom(h,'StoredRoom123456',{updated:false});
    assert.equal(h.randomCalls,0);
});
