const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '..', 'document-import.js'), 'utf8');
const pdfImport = 'await import(/* @vite-ignore */ url.href)';
assert.ok(source.includes(pdfImport), 'PDF import boundary must be present');

// Inert PDF module and File, not real PDF files, browser workers or network.
async function importPdf(pages) {
    let read = 0, cleaned = 0, destroyed = 0, listener = null;
    class File {
        name = 'synthetic.pdf';
        size = 1;
        async arrayBuffer() { return new ArrayBuffer(1); }
    }
    class URL {
        constructor(relative) { this.href = 'https://example.invalid/' + relative; }
    }
    const signal = {
        throwIfAborted() {},
        addEventListener(name, fn, opts) {
            assert.equal(name, 'abort');
            assert.equal(opts.once, true);
            listener = fn;
        },
        removeEventListener(name, fn) {
            assert.equal(name, 'abort');
            assert.equal(fn, listener);
            listener = null;
        }
    };
    const pdfFixture = {
        GlobalWorkerOptions: {},
        getDocument() {
            return {
                promise: Promise.resolve({
                    numPages: pages.length,
                    async getPage(page) {
                        read++;
                        return {
                            async getTextContent() {
                                return { items: [{ str: pages[page - 1], hasEOL: false }] };
                            },
                            cleanup() { cleaned++; }
                        };
                    }
                }),
                async destroy() { destroyed++; }
            };
        }
    };
    const readDocument = vm.runInNewContext(
        source.replaceAll('export ', '').replace(pdfImport, 'pdfFixture') + '\nreadDocument',
        { File, URL, pdfFixture, document: { baseURI: 'https://example.invalid/' } });
    let result, error;
    try { result = await readDocument(new File(), signal, () => {}); }
    catch (err) { error = err.message; }
    assert.equal(destroyed, 1);
    assert.equal(listener, null);
    return { result, error, read, cleaned };
}

const a = count => 'a'.repeat(count);
const cases = [
    ['exact limit, one page', [a(100000)], 100000],
    ['one below, one page', [a(99999)], 99999],
    ['exact limit, two pages', [a(50000), a(49998)], 100000],
    ['blank edge pages', ['', a(100000), ''], 100000, '1, 3'],
    ['blank interior page at limit', [a(50000), '', a(49996)], 100000, '2'],
    ['CRLF normalized at limit', [a(99998) + '\r\nb'], 100000],
    ['ordinary text preserves layout', ['First\r\nline', '', 'Last'], 14 + 4, '2'],
];
for (const [label, pages, length, blankPages] of cases) {
    test('PDF accepts ' + label, async () => {
        const actual = await importPdf(pages);
        assert.equal(actual.error, undefined);
        const expected = pages.map(page => page.replace(/\r\n?/g, '\n').trim()).join('\n\n').trim();
        assert.equal(actual.result.text, expected);
        assert.equal(actual.result.text.length, length);
        assert.equal(actual.read, pages.length);
        assert.equal(actual.cleaned, pages.length);
        if (blankPages) assert.equal(actual.result.warning,
            'Pages without selectable text: ' + blankPages + '. Run OCR on those pages to include them.');
    });
}
for (const [label, pages] of [
    ['single page', [a(100001)]],
    ['two pages', [a(50000), a(49999)]],
    ['blank interior page', [a(50000), '', a(49997)]],
    ['CRLF normalized', [a(99999) + '\r\nb']],
]) {
    test('PDF rejects genuine overflow: ' + label, async () => {
        const actual = await importPdf(pages);
        assert.equal(actual.result, undefined);
        assert.ok(actual.error.includes('at most 100,000 characters'));
    });
}
test('PDF keeps blank/page-count gates and bounded cleanup', async () => {
    const blank = await importPdf(Array(500).fill(''));
    assert.equal(blank.result, undefined);
    assert.ok(blank.error.includes('No readable text found'));
    assert.equal(blank.read, 500);
    assert.equal(blank.cleaned, 500);
    const tooMany = await importPdf(Array(501).fill(''));
    assert.equal(tooMany.result, undefined);
    assert.ok(tooMany.error.includes('at most 500 pages'));
    assert.equal(tooMany.read, 0);
    const overflow = await importPdf([a(100001), 'unread']);
    assert.equal(overflow.result, undefined);
    assert.ok(overflow.error.includes('at most 100,000 characters'));
    assert.equal(overflow.read, 1);
});
