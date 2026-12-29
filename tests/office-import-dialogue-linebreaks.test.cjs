const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const read = name => fs.readFileSync(path.join(__dirname, '..', name), 'utf8');
const source = read('document-import.js');
const dialogue = read('dialogue.js');
const zipImport = "await import('./thirdparty/documents/fflate.js')";
assert.ok(source.includes(zipImport), 'office document import must be present');
const parseSource = dialogue.match(/export function parseDialogue[\s\S]*?\n}/);
assert.ok(parseSource, 'dialogue parser must be present');

// Inert document-tree fixtures. Execute the actual importer and dialogue parser;
// only the ZIP module, File and DOMParser boundaries are replaced. No media or model.
const WORD = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const ODT = 'urn:oasis:names:tc:opendocument:xmlns:text:1.0';
const text = value => ({ nodeType: 3, nodeValue: value, textContent: value });
function node(namespaceURI, localName, ...childNodes) {
    const result = { namespaceURI, localName, childNodes, nodeType: 1,
        textContent: childNodes.map(child => child.textContent || '').join('') };
    for (const child of childNodes) child.parentElement = result;
    return result;
}
const word = kind => [node(WORD, 'p', node(WORD, 'r',
    node(WORD, 't', text('A: Hello')), node(WORD, kind),
    node(WORD, 't', text(kind === 'tab' ? 'World' : 'B: World'))))];
const odt = kind => [node(ODT, 'p', text('A: Hello'), node(ODT, kind),
    text(kind === 'line-break' ? 'B: World' : 'World'))];

async function importText(ext, paragraphs) {
    class File {
        name = 'fixture.' + ext;
        size = 1;
        async arrayBuffer() { return new ArrayBuffer(1); }
    }
    class DOMParser {
        parseFromString() {
            return { getElementsByTagName: () => [], getElementsByTagNameNS: () => paragraphs };
        }
    }
    const officePath = ext === 'docx' ? 'word/document.xml' : 'content.xml';
    const zipFixture = {
        unzipSync: () => ({ [officePath]: new Uint8Array([1]) }),
        strFromU8: () => '<synthetic/>',
    };
    const sandbox = { File, DOMParser, zipFixture };
    const api = vm.runInNewContext(
        source.replaceAll('export ', '').replace(zipImport, 'zipFixture') + '\n' +
        parseSource[0].replace('export ', '') + '\n({readDocument, parseDialogue})', sandbox);
    const result = await api.readDocument(new File(), { throwIfAborted() {} }, () => {});
    return { text: result.text, turns: Array.from(api.parseDialogue(result.text), t => t.speaker) };
}

const split = 'A: Hello\nB: World';
for (const [label, ext, paragraphs, expected, speakers] of [
    ['DOCX soft line break', 'docx', word('br'), split, ['A', 'B']],
    ['DOCX carriage return', 'docx', word('cr'), split, ['A', 'B']],
    ['ODT line break', 'odt', odt('line-break'), split, ['A', 'B']],
    ['DOCX tab', 'docx', word('tab'), 'A: Hello World', ['A']],
    ['ODT tab', 'odt', odt('tab'), 'A: Hello World', ['A']],
    ['DOCX paragraph break', 'docx', [
        node(WORD, 'p', node(WORD, 't', text('A: Hello'))),
        node(WORD, 'p', node(WORD, 't', text('B: World'))),
    ], 'A: Hello\n\nB: World', ['A', 'B']],
]) {
    test(label + ' preserves the expected dialogue turns', async () => {
        assert.deepEqual(await importText(ext, paragraphs), { text: expected, turns: speakers });
    });
}
