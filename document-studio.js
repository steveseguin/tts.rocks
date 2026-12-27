import { narrationEngines, supportsDialogue } from './speech-models.js';
import { checkedText, readDocument } from './document-import.js';
import { parseDialogue, captions } from './dialogue.js';
import { chatterboxReference } from './reference-audio.js';

const el = id => document.getElementById(id);
const safeName = name => name.replace(/\.[^.]+$/, '').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 80) || 'document';
const MAX_AUDIO = 512 * 1024 * 1024;

// Keep every word, with each request small enough for the existing speech workers.
export function sections(text, mode, byParagraph = false) {
    const turns = mode === 'dialogue' ? parseDialogue(text, 10000) : text.split(/\n\s*\n/).filter(part => part.trim()).map((part, index) => ({ text: part, speaker: mode === 'alternating' ? (index % 2 ? 'B' : 'A') : undefined }));
    const result = [];
    for (const turn of turns) {
        let rest = turn.text.trim();
        while (rest) {
            let end = Math.min(3000, rest.length);
            if (rest.length > end) {
                const prefix = rest.slice(0, end);
                const sentences = [...prefix.matchAll(/[.!?]["'”’]?\s+/g)];
                const sentence = sentences.at(-1);
                const whitespace = prefix.search(/\s+\S*$/);
                end = sentence && sentence.index > 1500 ? sentence.index + sentence[0].length : whitespace > 0 ? whitespace : end;
                if (/[\uD800-\uDBFF]/.test(rest[end - 1])) end--;
            }
            result.push({ text: rest.slice(0, end).trim(), speaker: turn.speaker });
            rest = rest.slice(end).trim();
        }
    }
    // Merge short adjacent paragraphs for single-voice recordings only.
    if (byParagraph || mode !== 'narration') return result;
    const grouped = [];
    for (const part of result) {
        const last = grouped.at(-1);
        if (last && last.text.length + part.text.length + 2 <= 3000) last.text += '\n\n' + part.text;
        else grouped.push({ ...part });
    }
    return grouped;
}

async function waveInfo(blob) {
    const bytes = await blob.slice(0, 44).arrayBuffer();
    const view = new DataView(bytes);
    const tag = offset => String.fromCharCode(...new Uint8Array(bytes, offset, 4));
    if (bytes.byteLength !== 44 || tag(0) !== 'RIFF' || tag(8) !== 'WAVE' || tag(12) !== 'fmt ' || view.getUint32(16, true) !== 16 || view.getUint16(20, true) !== 1 || view.getUint16(22, true) !== 1 || view.getUint16(34, true) !== 16 || tag(36) !== 'data' || view.getUint32(40, true) !== blob.size - 44) throw new Error('The engine returned an unsupported audio format. Download the completed sections separately.');
    const rate = view.getUint32(24, true);
    if (!rate || (blob.size - 44) % 2) throw new Error('The engine returned invalid audio.');
    return { header: bytes, rate, duration: (blob.size - 44) / (rate * 2) };
}

export class DocumentStudio {
    constructor(app) {
        this.app = app;
        this.active = Boolean(app.settings.documentMode);
        this.name = app.settings.documentName || 'document';
        this.parts = [];
        this.state = 'idle';
        this.message = '';
        this.textRevision = 0;
        this.api = Object.freeze({
            import: file => this.import(file),
            useText: (text, name = 'document') => this.useText(text, name),
            status: () => this.status(),
            generate: () => this.generate(),
            cancel: () => { this.cancel(); return this.status(); },
            download: (format = 'wav', section) => this.download(format, section)
        });
        el('documentFile').addEventListener('change', event => { const file = event.target.files[0]; event.target.value = ''; if (file) this.import(file).catch(error => this.error(error)); });
        el('uploadDocument').addEventListener('click', () => el('documentFile').click());
        el('useDocumentText').addEventListener('click', () => {
            if (this.busy()) return;
            try {
                if (app.textInput.value.trim()) this.useText(app.textInput.value, 'Long text');
                else {
                    this.reset(); this.active = true; this.name = 'Long text'; this.update('', 'ready');
                    app.updateCharCount(); app.updateStudioControls(); app.updateGenerateButtonState();
                }
                app.textInput.focus();
            } catch (error) { this.error(error); }
        });
        el('leaveDocument').addEventListener('click', () => {
            if (this.busy()) return;
            this.active = false;
            if (el('scriptMode').value === 'alternating') {
                el('scriptMode').value = 'narration';
                app.library.updateCurrent();
            }
            this.refresh(); app.updateCharCount(); app.updateStudioControls(); app.updateGenerateButtonState();
        });
        el('cancelDocumentImport').addEventListener('click', () => this.cancel());
        el('byParagraph').addEventListener('change', () => {
            app.saveSettings();
            if (this.parts.length) this.update('Generate Episode to apply the new paragraph setting.');
        });
        for (const format of ['wav', 'vtt', 'srt', 'txt']) el(`documentDownload_${format}`).addEventListener('click', () => { try { this.download(format); } catch (error) { this.error(error); } });
        this.refresh();
        app.textInput.addEventListener('input', () => {
            this.textRevision++;
            if (this.active && (this.parts.length || this.episode) && app.textInput.value.trim() !== this.script) {
                this.update(this.separate && el('byParagraph').checked
                    ? 'Text changed. Generate Episode reuses unchanged paragraphs with the same voice settings.'
                    : 'Text changed. Generate Episode starts a new recording. Downloads still contain the previous script.');
            }
        });
    }

    busy() { return this.importing || this.running || this.app.isGenerating || this.app.clearingDownloads || this.app.localText?.busy; }
    error(error) { this.app.showStatus(error.message, 'error'); }
    status() { return { active: this.active, name: this.name, state: this.state, message: this.message, completed: this.parts.length, total: this.plan?.length || 0, duration: this.duration || 0 }; }
    refresh() {
        el('documentControls').hidden = !this.active;
        this.app.downloadBtn.hidden = this.active;
        el('documentName').textContent = this.name;
        el('byParagraph').disabled = Boolean(this.busy());
        el('sectionTitle').textContent = this.separate ? 'Review paragraphs' : 'Sections';
        el('documentSections').classList.toggle('can-redo', Boolean(this.active && this.episode && !this.running));
        el('alternateNarrators').disabled = !this.active;
        el('alternateNarrators').hidden = !this.active;
        el('documentFile').disabled = Boolean(this.busy());
        el('uploadDocument').disabled = Boolean(this.busy());
        el('useDocumentText').hidden = this.active;
        el('useDocumentText').disabled = Boolean(this.busy());
        el('leaveDocument').disabled = Boolean(this.busy());
        el('cancelDocumentImport').hidden = !this.importing;
        el('documentProgress').textContent = this.message;
        el('documentProgress').dataset.state = this.state;
        el('documentProgress').hidden = !this.message || !this.active && !['importing', 'error'].includes(this.state);
        el('documentResults').hidden = !this.parts.length && !this.episode;
        el('documentSections').parentElement.hidden = !this.parts.length;
        el('documentDownload_wav').disabled = !this.episode;
        el('documentDownload_srt').disabled = el('documentDownload_vtt').disabled = !this.episode;
        window.dispatchEvent(new CustomEvent('ttsrocks:document', { detail: this.status() }));
    }
    update(message, state = this.state) { this.message = message; this.state = state; this.refresh(); }
    reset() {
        if (this.app.library?.playingButton?.classList.contains('play-part')) this.app.library.stopPreview();
        if (this.url) URL.revokeObjectURL(this.url);
        this.url = null; this.episode = null; this.parts = []; this.plan = null; this.duration = 0;
        this.separate = false;
        this.signature = null; this.referenceFile = null; this.script = null; this.cues = [];
        el('documentPlayer').removeAttribute('src'); el('documentPlayer').load();
        el('documentSections').replaceChildren();
    }
    useText(text, name = 'document') {
        if (this.busy()) throw new Error('Stop the current operation before replacing the document.');
        if (typeof text !== 'string' || typeof name !== 'string') throw new Error('Pass document text and a filename as strings.');
        const checked = checkedText(text);
        this.reset(); this.active = true; this.name = name.slice(0, 200); this.app.textInput.value = checked;
        this.update('', 'ready');
        this.app.updateCharCount(); this.app.updateStudioControls(); this.app.updateGenerateButtonState();
        return this.status();
    }
    async import(file) {
        if (this.busy()) throw new Error('Stop the current operation before importing a document.');
        this.importing = true;
        this.importController = new AbortController();
        const textBeforeImport = this.app.textInput.value;
        const revisionBeforeImport = this.textRevision;
        this.update('Reading document…', 'importing'); this.app.updateGenerateButtonState();
        try {
            const result = await readDocument(file, this.importController.signal, message => this.update(message));
            this.importController.signal.throwIfAborted();
            if (this.textRevision !== revisionBeforeImport || this.app.textInput.value !== textBeforeImport) {
                throw new Error('Text changed while importing. Your edits were kept. Import again to replace them.');
            }
            this.importing = false;
            this.useText(result.text, file.name);
            this.update(result.warning || '', 'ready');
            return this.status();
        } catch (error) {
            this.update(this.importController.signal.aborted ? 'Import cancelled. Existing text is unchanged.' : error.message, 'error');
            throw error;
        } finally { this.importing = false; this.refresh(); this.app.updateGenerateButtonState(); }
    }
    cancel() {
        if (this.importing) this.importController.abort();
        if (this.running) this.app.stopGeneration();
    }
    planRecording(text, mode, separate, reuse) {
        const plan = sections(text, mode, separate);
        // Match occurrences individually, including repeated lines and alternating speakers.
        if (reuse) {
            const available = new Map();
            const key = section => (section.speaker || '') + '\n' + section.text;
            for (let i = this.plan.length - 1; i >= 0; i--) {
                const section = this.plan[i];
                const part = this.parts[i] || section.cached;
                if (!part) continue;
                const id = key(section);
                if (!available.has(id)) available.set(id, []);
                available.get(id).push(part);
            }
            for (const section of plan) section.cached = available.get(key(section))?.pop();
        }
        this.reset();
        this.plan = plan;
        this.separate = separate;
        this.script = text;
    }
    showPart(index) {
        const list = el('documentSections');
        const download = document.createElement('button');
        download.className = 'secondary';
        const seconds = Math.round(this.parts[index].duration);
        download.addEventListener('click', () => this.download('wav', index));
        if (!this.separate) {
            download.textContent = `Download section ${index + 1} (${seconds}s)`;
            list.append(download);
            return;
        }
        const row = document.createElement('div');
        row.className = 'part';
        const label = document.createElement('button');
        label.className = 'text-action play-part';
        label.setAttribute('aria-pressed', 'false');
        label.setAttribute('aria-label', `Play paragraph ${index + 1}`);
        label.addEventListener('click', () => this.app.library.playSample(this.parts[index].blob, label));
        label.textContent = `${index + 1}. ${this.plan[index].text}`;
        label.title = 'Play · ' + this.plan[index].text;
        download.textContent = `WAV (${seconds}s)`;
        download.setAttribute('aria-label', `Download paragraph ${index + 1}`);
        const redo = document.createElement('button');
        redo.className = 'secondary redo';
        redo.textContent = 'Regenerate';
        redo.setAttribute('aria-label', `Regenerate paragraph ${index + 1}`);
        redo.addEventListener('click', () => this.generate(index).catch(error => {
            if (error.name !== 'AbortError') this.error(error);
        }));
        row.append(label, download, redo);
        if (list.children[index]) list.children[index].replaceWith(row);
        else list.append(row);
    }
    async generate(redo) {
        const app = this.app;
        if (this.busy() || app.library?.busy) throw new Error('Another operation is still running. Wait for it to finish.');
        if (!this.active) throw new Error('Upload a file or choose Long text first.');
        const text = checkedText(app.textInput.value);
        const options = { ...app.studioOptions('', false), includeCues: true };
        const mode = el('scriptMode').value;
        if (!narrationEngines.includes(options.engine)) throw new Error('Choose a local narration engine such as Kokoro or Kitten 2 Mini for documents.');
        if (mode !== 'narration' && !supportsDialogue(options.engine)) throw new Error('Choose Single voice for this engine or switch to Kitten 2 Mini or Kokoro for two narrators.');
        if (mode !== 'narration' && app.backgroundMusic) throw new Error('Clear the music bed for document generation. You can add music to the downloaded episode in your video or audio editor.');
        const voice = app.library.currentName();
        const secondVoice = el('secondVoice').value;
        const pauseMs = mode === 'narration' ? options.pauseMs : Number(el('turnPause').value);
        const referenceFile = options.engine === 'chatterbox' ? el('referenceAudio').files[0] : null;
        const separate = el('byParagraph').checked;
        const signature = JSON.stringify({ options, mode, secondVoice, pauseMs, separate });
        const compatible = this.signature === signature && this.referenceFile === referenceFile;
        const replacing = redo !== undefined;
        let revised;
        if (replacing) {
            if (!this.episode || !this.parts[redo] || !separate || !compatible) {
                throw new Error('Settings changed. Choose Generate Episode to apply them first.');
            }
            if (this.script !== text) {
                revised = sections(text, mode, true);
                if (revised.length !== this.plan.length || revised.some((part, i) =>
                    i !== redo && (part.text !== this.plan[i].text || part.speaker !== this.plan[i].speaker))) {
                    throw new Error('Other paragraphs changed. Choose Generate Episode to apply all edits.');
                }
            }
        } else if (!compatible || this.script !== text) {
            this.planRecording(text, mode, separate, compatible && separate);
            this.signature = signature;
            this.referenceFile = referenceFile;
        } else if (this.episode) {
            this.update('Episode already complete. Download it below.', 'complete');
            return this.status();
        }
        let bytes = this.parts.reduce((sum, part) => sum + part.blob.size, 0);
        if (bytes > MAX_AUDIO) throw new Error('This episode exceeds 512 MB. Download completed sections and divide the text into smaller documents.');
        this.running = true; app.isGenerating = true;
        if (!replacing) app.library.clearRecording();
        app.library.stopPreview();
        el('documentPlayer').pause();
        const id = ++app.generationId;
        const controller = app.requestController = new AbortController();
        app.clearAudioOutput();
        app.stopBtn.style.display = 'inline-block';
        const locked = [app.textInput, app.clearBtn, el('scriptMode'), el('summarizeBtn'), el('improveBtn'), el('translateBtn')].map(node => [node, node.disabled]);
        locked.forEach(([node]) => { node.disabled = true; });
        const first = replacing ? redo : this.parts.length;
        const end = replacing ? redo + 1 : this.plan.length;
        this.update(`Generating section ${Math.min(first + 1, end)} of ${this.plan.length}...`, 'generating'); app.updateGenerateButtonState();
        try {
            if (options.engine === 'chatterbox') options.reference = await chatterboxReference(referenceFile, controller.signal);
            const parts = replacing ? this.parts.slice() : this.parts;
            for (let index = first; index < end; index++) {
                controller.signal.throwIfAborted();
                const section = (revised || this.plan)[index];
                let part = section.cached;
                if (!part || replacing) {
                    const result = await app.neural.request('generate', { ...options, text: section.text, voice: section.speaker === 'B' ? secondVoice : options.voice }, progress => {
                        if (id === app.generationId) this.update(`Section ${index + 1} of ${this.plan.length}: ${progress.message || 'Generating…'}`);
                    });
                    controller.signal.throwIfAborted();
                    const info = await waveInfo(result.blob);
                    controller.signal.throwIfAborted();
                    part = { ...info, blob: result.blob, cues: (result.cues || []).map(cue => ({ ...cue, speaker: section.speaker })) };
                    app.updateGenerationMetrics(result);
                }
                if (parts.length && parts[0].rate !== part.rate) throw new Error('The audio sample rate changed. Download completed sections and start again with the same engine settings.');
                bytes += part.blob.size - (parts[index]?.blob.size || 0);
                parts[index] = part;
                delete section.cached;
                if (!replacing) {
                    this.duration += part.duration;
                    this.showPart(index);
                    this.update(`${this.parts.length} of ${this.plan.length} sections complete.`, 'generating');
                }
                if (bytes > MAX_AUDIO) throw new Error('This episode exceeds 512 MB. Download the completed sections and divide the text into smaller documents.');
            }
            controller.signal.throwIfAborted();
            this.assemble(pauseMs, parts);
            this.parts = parts;
            if (revised) { this.plan = revised; this.script = text; }
            if (replacing) this.showPart(redo);
            if (this.url) URL.revokeObjectURL(this.url);
            this.url = URL.createObjectURL(this.episode); el('documentPlayer').src = this.url;
            app.library.record({ audio: this.episode, script: text, cues: this.cues, engine: options.engine, voice });
            this.update(`Ready · ${(this.duration / 60).toFixed(1)} min`, 'complete');
            return this.status();
        } catch (error) {
            if (replacing) this.update('Previous recording kept.', 'complete');
            else if (controller.signal.aborted) this.update(`Paused · ${this.parts.length}/${this.plan.length} sections saved. Generate Episode to resume.`, 'paused');
            else this.update(`${error.message} Completed sections remain available.`, 'error');
            throw error;
        } finally {
            this.running = false;
            locked.forEach(([node, disabled]) => { node.disabled = disabled; });
            if (id === app.generationId) { app.isGenerating = false; app.stopBtn.style.display = 'none'; }
            this.refresh(); app.updateGenerateButtonState();
        }
    }
    assemble(pauseMs, parts) {
        const first = parts[0];
        const gap = new Uint8Array(Math.round(first.rate * pauseMs / 1000) * 2);
        const buffers = [], cues = [];
        let size = 0, offset = 0;
        for (let index = 0; index < parts.length; index++) {
            const part = parts[index];
            if (index) { buffers.push(gap); size += gap.length; offset += gap.length / (first.rate * 2); }
            buffers.push(part.blob.slice(44)); size += part.blob.size - 44;
            cues.push(...part.cues.map(cue => ({ ...cue, start: cue.start + offset, end: cue.end + offset })));
            offset += part.duration;
        }
        if (size > MAX_AUDIO) throw new Error('The combined episode exceeds 512 MB. Download the sections separately.');
        const header = first.header.slice(0), view = new DataView(header);
        view.setUint32(4, 36 + size, true); view.setUint32(40, size, true);
        this.episode = new Blob([header, ...buffers], { type: 'audio/wav' }); this.cues = cues; this.duration = offset;
    }
    download(format, section) {
        let blob, suffix = '';
        if (section !== undefined) {
            if (format !== 'wav' || !Number.isInteger(section) || !this.parts[section]) throw new Error('Choose an available WAV section (zero-based index).');
            blob = this.parts[section].blob; suffix = `-section-${section + 1}`;
        } else if (format === 'txt') blob = new Blob([this.script || this.app.textInput.value], { type: 'text/plain;charset=utf-8' });
        else {
            if (!this.episode) throw new Error('Finish generating the episode before downloading the complete recording or captions.');
            if (format === 'wav') blob = this.episode;
            else if (format === 'vtt' || format === 'srt') {
                blob = new Blob([captions(this.cues, format)], { type: format === 'vtt' ? 'text/vtt' : 'application/x-subrip' });
            } else throw new Error('Choose wav, vtt, srt or txt.');
        }
        const url = URL.createObjectURL(blob), link = document.createElement('a');
        link.href = url;
        const base = this.app.library.filename(format, `${safeName(this.name)}.${format}`).slice(0, -(format.length + 1));
        link.download = `${base}${suffix}.${format}`; link.click();
        setTimeout(() => URL.revokeObjectURL(url), 60000);
        return { filename: link.download, bytes: blob.size };
    }
}
