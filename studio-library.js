import { chatterboxReference } from './reference-audio.js';
import { captions } from './dialogue.js';
import { waveInfo } from './document-studio.js';
import { narrationEngines, supportsDialogue } from './speech-models.js';
const el = id => document.getElementById(id);
const MAX_AUDIO = 128 * 1024 * 1024;
const extras = engine => engine === 'openai' ? ['openaiModel', 'speechInstructions'] : engine === 'elevenlabs' ? ['elevenlabsModel'] : [];
const samples = {
    kokoro: [['af_aoede', 'Aoede', 'kokoro-af_aoede'], ['af_heart', 'Heart', 'kokoro-af_heart'], ['am_michael', 'Michael', 'kokoro-am_michael'], ['ef_dora', 'Dora', 'kokoro-ef_dora']],
    kittenmini: [['en-eleanor', 'Eleanor', 'kittenmini-en-eleanor'], ['en-otis', 'Otis', 'kittenmini-en-otis'], ['es-lucia', 'Lucia', 'kittenmini-es-lucia']],
    kittenpico: [['en-eleanor', 'Eleanor', 'kittenpico-en-eleanor'], ['es-sofia', 'Sofia', 'kittenpico-es-sofia']],
    phonon: [['zoey', 'Zoey', 'phonon-zoey'], ['captain-silas-blackwater', 'Captain Silas', 'phonon-captain-silas-blackwater']],
    mesm: [['heart', 'Heart', 'mesm-heart']],
    kale: [['kenzie', 'Kenzie', 'kale-kenzie']],
    kaletiny: [['amy', 'Amy', 'kaletiny-amy']],
    nanoedge: [['af_heart', 'Heart', 'nanoedge-af_heart']],
    paradee: [['en-heart', 'Heart', 'paradee-en-heart']],
    sano: [['en-heartnano', 'Heart Nano', 'sano-en-heartnano']],
    melo: [['ja', 'Japanese', 'melo-ja']],
    'piper-multi': [['es_ES-davefx-medium', 'DaveFX', 'piper-multi-es_ES-davefx-medium']],
    'kitten-v08': [['Bella', 'Bella', 'kitten-bella'], ['Jasper', 'Jasper', 'kitten-jasper'], ['Luna', 'Luna', 'kitten-luna']]
};
const labelOf = select => select.selectedOptions[0]?.textContent || '';
const baseLanguage = code => code.split('-')[0];
const searchable = text => text.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '');
function button(label, className, action) {
    const node = document.createElement('button');
    node.className = className;
    node.textContent = label;
    if (action) node.addEventListener('click', action);
    return node;
}
function description(title, detail) {
    const node = document.createElement('div');
    node.className = 'voice-info';
    const name = document.createElement('strong');
    name.textContent = title;
    const summary = document.createElement('small');
    summary.textContent = detail;
    node.append(name, summary);
    return node;
}
const safeName = name => name.trim().replace(/\.(wav|mp3|zip|vtt|srt|txt)$/i, '').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 80).replace(/^(con|prn|aux|nul|com\d|lpt\d)$/i, '$1_') || 'narration';
let database;
function db() {
    if (typeof indexedDB === 'undefined') return Promise.reject(new Error('This browser cannot save projects locally. Download your recording instead.'));
    if (!database) database = new Promise((resolve, reject) => {
        const request = indexedDB.open('tts-rocks-library', 1);
        request.onupgradeneeded = () => {
            for (const name of ['projects', 'voices']) request.result.createObjectStore(name, { keyPath: 'id' });
        };
        request.onerror = () => reject(request.error);
        request.onblocked = () => reject(new Error('Close other TTS.Rocks tabs, then try saving again.'));
        request.onsuccess = () => {
            request.result.onversionchange = () => { request.result.close(); database = null; };
            resolve(request.result);
        };
    }).catch(error => { database = null; throw error; });
    return database;
}
async function stored(store, method, value) {
    const connection = await db();
    return new Promise((resolve, reject) => {
        const tx = connection.transaction(store, ['get', 'getAll'].includes(method) ? 'readonly' : 'readwrite');
        const request = tx.objectStore(store)[method](value);
        tx.oncomplete = () => resolve(request.result);
        tx.onabort = () => reject(tx.error || request.error || new Error('Browser storage is unavailable. Download your files instead.'));
        tx.onerror = () => {};
    });
}
export class StudioLibrary {
    constructor(app) {
        this.app = app;
        this.initializing = true;
        this.preview = new Audio();
        this.takes = [];
        this.favorites = new Set();
        try {
            const saved = JSON.parse(app.readStorage('tts_voice_favorites'));
            if (Array.isArray(saved)) this.favorites = new Set(saved);
        } catch (_) { /* Favorites are optional. */ }
        this.engineNames = new Map(Array.from(app.engineSelect.options, option => [option.value, option.text]));
        this.languages = new Map(Array.from(app.languageSelect.options, option => [baseLanguage(option.value), option.text.split(' (')[0]]));
        this.showFeatured();
        el('openPronunciations').addEventListener('click', () => this.openPronunciations());
        el('addPronunciation').addEventListener('click', () => this.addPronunciation().focus());
        el('savePronunciations').addEventListener('click', () => this.savePronunciations());
        el('cancelPronunciations').addEventListener('click', () => el('pronunciationDialog').close());
        el('editVoice').addEventListener('click', () => {
            app.switchTab(el('voice-tab-button'));
            app.voiceSelect.focus();
        });
        el('browseVoices').addEventListener('click', () => this.openVoices(false));
        el('browseSamples').addEventListener('click', () => this.openVoices(true));
        el('closeVoices').addEventListener('click', () => el('voiceDialog').close());
        el('compareVoices').addEventListener('click', () => this.toggleComparison(!this.pair));
        el('compareText').addEventListener('input', () => this.clearComparisonAudio());
        el('renderPair').addEventListener('click', () => this.generatePair());
        el('voiceDialog').addEventListener('close', () => {
            this.stopPreview();
            if (this.pair) this.toggleComparison(false);
            if (this.catalogIncomplete) this.catalog = null;
        });
        for (const id of ['voiceSearch', 'voiceLanguage']) el(id).addEventListener('input', () => this.filterVoices());
        for (const id of ['samplesOnly', 'favoritesOnly']) el(id).addEventListener('click', () => {
            el(id).setAttribute('aria-pressed', String(el(id).getAttribute('aria-pressed') !== 'true'));
            this.filterVoices();
        });
        for (const id of ['voiceSelect', 'languageSelect', 'secondVoice', 'scriptMode', 'referenceAudio']) {
            el(id).addEventListener('change', () => {
                if (this.previewId === app.generationId) app.stopGeneration();
                this.stopPreview();
                this.updateCurrent();
            });
        }
        el('clearReference').addEventListener('click', () => this.updateCurrent());
        el('openTakes').addEventListener('click', () => this.showTakes());
        el('closeTakes').addEventListener('click', () => el('takesDialog').close());
        el('takesDialog').addEventListener('close', () => {
            for (const player of el('takeList').querySelectorAll('audio')) {
                player.pause();
                URL.revokeObjectURL(player.src);
            }
            el('takeList').replaceChildren();
        });
        el('clearTakes').addEventListener('click', () => {
            this.takes.length = 0;
            el('openTakes').hidden = true;
            el('takesDialog').close();
        });
        const episode = el('documentPlayer');
        episode.addEventListener('play', () => {
            if (episode.paused) return;
            this.stopPreview();
            app.waveformPlayer?.pause();
            if (app.streamPlayer && !app.streamPlayer.paused) void app.toggleStreamPause();
        });
        app.waveformContainer.addEventListener('play', () => {
            this.stopPreview();
            episode.pause();
        });
        for (const [id, task] of [
            ['taskVoiceover', () => this.task('voiceover')], ['taskDocument', () => this.task('document')],
            ['taskClone', () => this.task('clone')], ['taskSummarize', () => this.task('summarize')],
            ['openProjects', () => this.openDialog()], ['saveProject', () => this.save(false)],
            ['saveProjectCopy', () => this.save(true)], ['loadProject', () => this.load()],
            ['deleteProject', () => this.removeProject()], ['downloadBundle', () => this.bundle()],
            ['saveReference', () => this.saveVoice()], ['loadReference', () => this.loadVoice()],
            ['deleteReference', () => this.deleteVoice()]
        ]) el(id).addEventListener('click', () => { void this.run(task); });
        el('closeProjects').addEventListener('click', () => { if (!this.busy) el('projectDialog').close(); });
        el('projectDialog').addEventListener('cancel', event => { if (this.busy) event.preventDefault(); });
        el('projectList').addEventListener('change', () => this.refresh());
        el('savedReference').addEventListener('change', () => this.refresh());
        el('exportName').addEventListener('input', () => this.refresh());
        for (const event of ['select', 'click', 'keyup', 'selectionchange']) app.textInput.addEventListener(event, () => this.updateSelection());
        el('previewSelection').addEventListener('click', () => this.previewSelection());
        app.textInput.addEventListener('input', () => this.refresh());
        app.engineSelect.addEventListener('change', () => this.stopPreview());
        new MutationObserver(() => this.refreshSamples()).observe(app.voiceSelect, { childList: true });
        el('stopVoiceSample').addEventListener('click', () => this.stopPreview());
        this.preview.onended = () => this.stopPreview();
        this.preview.onerror = () => {
            if (this.preview.getAttribute('src')) this.previewError('Could not play this preview. Check your connection or try another voice.');
        };
        el('savedVoices').addEventListener('toggle', () => { if (el('savedVoices').open) void this.run(() => this.listVoices()); });
        void app.ready.then(() => { this.initializing = false; this.refreshSamples(); this.refresh(); });
        this.refresh();
    }
    working() {
        const app = this.app;
        return Boolean(this.initializing || this.busy || app.isGenerating || app.clearingDownloads || app.documents.importing || app.documents.running || app.localText.busy);
    }
    async run(task) {
        if (this.working()) return;
        this.busy = true;
        this.app.updateGenerateButtonState();
        try { await task(); }
        catch (error) {
            const message = error.name === 'QuotaExceededError' ? 'Browser storage is full. Download your recording, or save the project without audio.' : error.message;
            if (el('voiceDialog').open) el('catalogStatus').textContent = message;
            else if (el('takesDialog').open) el('takeStatus').textContent = message;
            else el('projectStatus').textContent = message;
            this.app.showStatus(message, 'error');
        } finally { this.busy = false; this.app.updateGenerateButtonState(); }
    }
    openPronunciations() {
        this.stopPreview();
        const input = this.app.textInput;
        const selected = input.value.slice(input.selectionStart, input.selectionEnd).trim();
        const entries = this.app.settings.pronunciations || [];
        el('pronunciationRows').replaceChildren();
        for (const [word, spoken] of entries) this.addPronunciation(word, spoken);
        const addSelection = selected && selected.length <= 80 && !selected.includes('\n') && !entries.some(([word]) => word === selected);
        if (!entries.length || addSelection) this.addPronunciation(addSelection ? selected : '');
        el('pronunciationDialog').showModal();
        if (addSelection) el('pronunciationRows').lastElementChild.querySelectorAll('input')[1].focus();
    }
    addPronunciation(word = '', spoken = '') {
        const row = document.createElement('div');
        for (const [name, value, example, limit] of [['As written', word, 'VDO.Ninja', 80], ['Say as', spoken, 'Video Ninja', 120]]) {
            const label = document.createElement('label');
            label.textContent = name;
            const input = document.createElement('input');
            input.type = 'text';
            input.maxLength = limit;
            input.value = value;
            input.placeholder = example;
            input.addEventListener('input', () => input.setCustomValidity(''));
            label.append(input);
            row.append(label);
        }
        row.append(button('Remove', 'text-action', () => row.remove()));
        el('pronunciationRows').append(row);
        return row.querySelector('input');
    }
    savePronunciations() {
        const entries = new Map();
        for (const row of el('pronunciationRows').children) {
            const [word, spoken] = row.querySelectorAll('input');
            const from = word.value.trim(), to = spoken.value.trim();
            if (!from && !to) continue;
            word.setCustomValidity(!from ? 'Enter a word or phrase.' : entries.has(from) ? 'This entry already exists.' : '');
            spoken.setCustomValidity(to ? '' : 'Enter how to pronounce it.');
            if (!word.reportValidity() || !spoken.reportValidity()) return;
            entries.set(from, to);
        }
        this.app.settings.pronunciations = [...entries];
        this.app.saveSettings();
        this.refresh();
        el('pronunciationDialog').close();
    }
    filename(extension, fallback) {
        return el('exportName').value.trim() ? `${safeName(el('exportName').value)}.${extension}` : fallback;
    }
    refresh() {
        const busy = this.working();
        this.updateSelection();
        const count = this.app.settings.pronunciations?.length;
        el('openPronunciations').hidden = !narrationEngines.includes(this.app.currentEngine);
        const label = count ? `Pronunciation (${count})` : 'Pronunciation';
        if (el('openPronunciations').textContent !== label) el('openPronunciations').textContent = label;
        for (const id of ['openPronunciations', 'savePronunciations', 'browseVoices', 'browseSamples', 'hearCurrent', 'openTakes', 'taskVoiceover', 'taskDocument', 'taskClone', 'taskSummarize', 'openProjects', 'saveProject', 'saveProjectCopy', 'saveReference']) el(id).disabled = busy;
        for (const id of ['loadProject', 'deleteProject']) el(id).disabled = busy || !el('projectList').value;
        for (const id of ['loadReference', 'deleteReference']) el(id).disabled = busy || !el('savedReference').value;
        el('downloadBundle').disabled = busy || !this.recording;
        el('closeProjects').disabled = this.busy;
        el('saveProjectCopy').hidden = !this.projectId;
        const stale = this.recording && this.recording.script.trim() !== this.app.textInput.value.trim();
        el('exportStatus').textContent = !this.recording ? 'Generate audio to download a bundle with the recording, script and captions.' : stale ? 'The last recording uses earlier text. Generate again to include your edits.' : 'Bundle includes the last completed recording, its script, timing details and any captions.';
        for (const button of document.querySelectorAll('#voiceSamples button, #featuredVoices button')) button.disabled = busy;
    }
    record(recording) {
        this.recording = { ...recording, name: el('exportName').value.trim(), cues: structuredClone(recording.cues || []), createdAt: new Date().toISOString() };
        if (recording.audio.size <= MAX_AUDIO) {
            this.takes.unshift(this.recording);
            let bytes = 0;
            this.takes = this.takes.filter((take, index) => {
                bytes += take.audio.size;
                return index < 5 && bytes <= MAX_AUDIO;
            });
            el('openTakes').hidden = false;
        }
        this.refresh();
    }
    showTakes() {
        if (this.working()) return;
        this.stopPreview();
        this.app.waveformPlayer?.pause();
        el('documentPlayer').pause();
        el('takeStatus').textContent = '';
        for (const take of this.takes) {
            const row = document.createElement('div');
            row.className = 'take-row';
            const time = new Date(take.createdAt).toLocaleTimeString();
            const title = [take.voice, this.engineNames.get(take.engine)].filter(Boolean).join(' · ');
            const player = new Audio();
            player.controls = true;
            player.preload = 'metadata';
            player.setAttribute('aria-label', title + ' ' + time);
            player.src = URL.createObjectURL(take.audio);
            player.addEventListener('play', () => {
                for (const other of el('takeList').querySelectorAll('audio')) if (other !== player) other.pause();
            });
            const name = safeName(take.name || 'take-' + take.createdAt.slice(11, 23).replace(/\D/g, ''));
            const format = take.audio.type.includes('mpeg') ? 'mp3' : 'wav';
            row.append(description(title, time + ' · ' + take.script), button(format.toUpperCase(), 'secondary', () => this.app.downloadFile(take.audio, name + '.' + format)),
                button('ZIP', 'secondary', () => this.run(() => this.bundle(take, name))), player);
            el('takeList').append(row);
        }
        el('takesDialog').showModal();
    }
    clearRecording() { this.recording = null; this.refresh(); }
    async task(kind) {
        const app = this.app;
        this.stopPreview();
        if (kind === 'summarize') {
            if (!app.textInput.value.trim()) {
                app.textInput.focus();
                app.showStatus('Paste text or select a passage of up to 3,000 characters, then choose Summarize.', 'info');
                return;
            }
            el('localTextAction').value = 'summarize';
            app.localText.open();
            return;
        }
        if (kind === 'voiceover') {
            if (app.documents.active) el('leaveDocument').click();
            el('scriptMode').value = 'narration';
            el('scriptMode').dispatchEvent(new Event('change', { bubbles: true }));
            if (['musicgen', 'browser'].includes(app.currentEngine)) {
                app.engineSelect.value = 'kokoro'; await app.onEngineChange();
            }
            app.textInput.focus();
        }
        if (kind === 'document') {
            // Keep the file picker in the click handler's user gesture.
            let ready;
            if (!narrationEngines.includes(app.currentEngine)) {
                app.engineSelect.value = 'kitten-v08'; ready = app.onEngineChange();
            }
            el('uploadDocument').click();
            await ready;
        }
        if (kind === 'clone') {
            if (!['chatterbox', 'pocket'].includes(app.currentEngine) || app.documents.active && app.currentEngine === 'pocket') {
                app.engineSelect.value = 'chatterbox';
                await app.onEngineChange();
            }
            app.switchTab(el('engine-tab-button'));
            el('referenceAudio').focus();
        }
    }
    stopPreview() {
        this.previewVersion = (this.previewVersion || 0) + 1;
        if (this.preview.getAttribute('src')) {
            this.preview.pause();
            if (this.preview.src.startsWith('blob:')) URL.revokeObjectURL(this.preview.src);
            this.preview.removeAttribute('src');
            this.preview.load();
        }
        if (this.playingButton) this.playingButton.setAttribute('aria-pressed', 'false');
        this.playingButton = null;
        this.updateSelection();
        el('stopVoiceSample').hidden = true;
        el('voiceSampleStatus').textContent = '';
    }
    updateSelection() {
        const app = this.app;
        const input = app.textInput;
        const control = el('previewSelection');
        const active = this.previewId === app.generationId || this.playingButton === control;
        const available = input.selectionStart !== input.selectionEnd && el('scriptMode').value === 'narration' && narrationEngines.includes(app.currentEngine);
        control.hidden = !active && !available;
        control.disabled = !active && this.working();
        control.textContent = active ? 'Stop preview' : 'Preview selection';
        control.setAttribute('aria-pressed', String(active));
    }
    async previewSelection() {
        const app = this.app;
        if (this.previewId === app.generationId) return app.stopGeneration();
        if (this.playingButton === el('previewSelection')) return this.stopPreview();
        if (this.working() || el('scriptMode').value !== 'narration' || !narrationEngines.includes(app.currentEngine)) return;
        const input = app.textInput;
        const text = input.value.slice(input.selectionStart, input.selectionEnd).trim();
        if (!text || text.length > 5000) return app.showStatus('Select up to 5,000 characters to preview.', 'info');
        // Keep the completed recording, its captions and any document progress intact.
        app.stopGeneration();
        const id = ++app.generationId;
        this.previewId = id;
        const options = app.studioOptions(text);
        app.isGenerating = true;
        app.requestController = new AbortController();
        app.stopBtn.style.display = 'inline-block';
        app.updateGenerateButtonState();
        let result;
        try {
            if (options.engine === 'chatterbox') options.reference = await chatterboxReference(el('referenceAudio').files[0], app.requestController.signal);
            if (id !== app.generationId) return;
            result = await app.neural.request('generate', options, progress => {
                if (id === app.generationId && progress.message) app.showInlineProgress(progress.message);
            });
        } catch (error) {
            if (id === app.generationId && error.name !== 'AbortError') app.showStatus(error.message, 'error');
        } finally {
            if (id === app.generationId) {
                this.previewId = null;
                app.isGenerating = false;
                app.stopBtn.style.display = app.audioBlob ? 'inline-block' : 'none';
                app.updateGenerateButtonState();
            }
        }
        if (result && id === app.generationId) {
            app.hideInlineProgress();
            this.playSample(result.blob, el('previewSelection'));
        }
    }
    previewError(message) {
        this.stopPreview();
        if (el('voiceDialog').open) el('catalogStatus').textContent = message;
        else this.app.showStatus(message, 'error');
    }
    playSample(file, control) {
        if (this.working()) return;
        const playing = control && control === this.playingButton;
        this.stopPreview();
        if (playing) return;
        this.app.waveformPlayer?.pause();
        el('documentPlayer').pause();
        this.playingButton = control;
        control?.setAttribute('aria-pressed', 'true');
        this.preview.src = file instanceof Blob ? URL.createObjectURL(file) : new URL(`./voice-samples/${file}.wav`, import.meta.url).href;
        this.updateSelection();
        const version = this.previewVersion;
        void this.preview.play().catch(() => {
            if (version === this.previewVersion) this.previewError('Audio preview is unavailable in this browser.');
        });
    }
    sampleControl(file, label, control = button('', 'sample-play')) {
        control.setAttribute('aria-label', `Play sample: ${label}`);
        control.setAttribute('aria-pressed', 'false');
        control.title = `Play or stop ${label} without downloading the model`;
        control.onclick = () => this.playSample(file, control);
        return control;
    }
    currentName() {
        const app = this.app;
        if (app.currentEngine === 'musicgen') return 'Music';
        if (['chatterbox', 'pocket'].includes(app.currentEngine) && el('referenceAudio').files.length) return 'Reference voice';
        const first = labelOf(app.voiceSelect).split(' (')[0];
        return el('scriptMode').value === 'narration' ? first : `${first} + ${labelOf(el('secondVoice')).split(' (')[0]}`;
    }
    updateCurrent() {
        const app = this.app;
        el('currentVoice').hidden = !app.voiceSelect.options.length || app.currentEngine === 'musicgen';
        el('currentName').textContent = this.currentName();
        el('currentLanguage').textContent = `${labelOf(app.engineSelect)} · ${labelOf(app.languageSelect)}`;
        const sample = samples[app.currentEngine]?.find(([id]) => id === app.voiceSelect.value);
        el('hearCurrent').hidden = !sample;
        if (sample) this.sampleControl(sample[2], sample[1], el('hearCurrent'));
    }
    showFeatured() {
        const featured = [['kokoro', 'af_heart', 'en'], ['kittenpico', 'en-eleanor', 'en'], ['phonon', 'captain-silas-blackwater', 'en'], ['kittenmini', 'es-lucia', 'es']];
        for (const [engine, id, language] of featured) {
            const [, name, file] = samples[engine].find(([key]) => key === id);
            const row = document.createElement('div');
            row.className = 'shelf-voice';
            row.append(this.sampleControl(file, name), description(name, this.engineNames.get(engine) + (language === 'es' ? ' · ES' : '')),
                this.useButton({ engine, id, name }, language));
            el('featuredVoices').append(row);
        }
    }
    useButton(voice, language) {
        const use = button('Use', 'text-action', () => this.run(() => this.useVoice(voice, language)));
        use.setAttribute('aria-label', `Use ${voice.name} with ${this.engineNames.get(voice.engine)}`);
        return use;
    }
    localeFor(voice, language) {
        const locales = Array.from(this.app.languageSelect.options);
        return locales.find(option => option.value.toLowerCase() === voice.locale)
            || locales.find(option => option.selected && baseLanguage(option.value) === language)
            || locales.find(option => baseLanguage(option.value) === language);
    }
    async useVoice(voice, language) {
        const { engine, id } = voice;
        const app = this.app;
        this.stopPreview();
        const locale = this.localeFor(voice, language);
        if (!locale) throw new Error('This language is unavailable.');
        if (engine === 'kokoro') await app.initializeKokoro();
        if (app.currentEngine !== engine) {
            app.engineSelect.value = engine;
            await app.onEngineChange();
        }
        if (app.languageSelect.value !== locale.value) {
            app.languageSelect.value = locale.value;
            app.languageSelect.dispatchEvent(new Event('change', { bubbles: true }));
        }
        if (!Array.from(app.voiceSelect.options).some(option => option.value === id)) throw new Error('This voice is unavailable.');
        app.voiceSelect.value = id;
        app.voiceSelect.dispatchEvent(new Event('change', { bubbles: true }));
        app.syncPodcastVoices();
        this.updateCurrent();
        el('voiceDialog').close();
        app.switchTab(el(el('scriptMode').value === 'narration' ? 'engine-tab-button' : 'voice-tab-button'));
        el('voice-settings-title').scrollIntoView({ block: 'nearest' });
    }
    clearComparisonAudio() {
        for (const audio of el('comparePair').querySelectorAll('audio')) {
            audio.pause();
            URL.revokeObjectURL(audio.src);
            audio.remove();
        }
        el('catalogStatus').textContent = '';
    }
    toggleComparison(enabled) {
        if (this.comparisonId === this.app.generationId) this.app.stopGeneration();
        this.stopPreview();
        this.pair = enabled ? [null, null] : null;
        const input = this.app.textInput;
        const selected = input.value.slice(input.selectionStart, input.selectionEnd).trim();
        el('compareText').value = enabled ? (selected || input.value.trim()).slice(0, 500).replace(/[\uD800-\uDBFF]$/, '') : '';
        el('compareVoices').setAttribute('aria-pressed', String(enabled));
        el('comparison').hidden = !enabled;
        this.showPair();
        if (el('voiceDialog').open) this.filterVoices();
    }
    showPair() {
        this.clearComparisonAudio();
        const ready = Boolean(this.pair?.every(Boolean));
        el('voiceDialogTitle').textContent = this.pair ? 'Compare voices' : 'Local voices';
        for (const id of ['voiceQuery', 'samplesOnly', 'favoritesOnly', 'voiceCount', 'voiceResults']) el(id).hidden = ready;
        el('compareEditor').hidden = !ready;
        el('compareVoices').textContent = this.pair ? 'Back to voices' : 'Compare';
        el('comparePair').replaceChildren();
        if (!this.pair) return;
        for (const [index, side] of ['A', 'B'].entries()) {
            const entry = this.pair[index];
            const panel = document.createElement('div');
            if (!entry) panel.append(description('Voice ' + side, 'Choose from the list'));
            else {
                const { voice, language } = entry;
                panel.append(description(side + ' · ' + voice.name, this.engineNames.get(voice.engine) + ' · ' + this.languages.get(language)),
                    button('Change', 'text-action', () => {
                        this.pair[index] = null;
                        el('voiceSearch').value = '';
                        this.showPair();
                        this.filterVoices();
                    }), this.useButton(voice, language));
            }
            el('comparePair').append(panel);
        }
    }
    async generatePair() {
        const app = this.app;
        if (this.comparisonId === app.generationId) return app.stopGeneration();
        if (this.working() || !this.pair?.every(Boolean)) return;
        const text = el('compareText').value.trim();
        if (!text) { el('compareText').focus(); return; }
        this.clearComparisonAudio();
        app.stopGeneration();
        const id = ++app.generationId;
        this.comparisonId = id;
        app.isGenerating = true;
        app.updateGenerateButtonState();
        el('compareText').disabled = el('compareVoices').disabled = true;
        el('renderPair').textContent = 'Stop';
        for (const button of el('comparePair').querySelectorAll('button')) button.disabled = true;
        try {
            // One model at a time. Leave the editor, its selected voice and its recording alone.
            for (const [index, { voice, language }] of this.pair.entries()) {
                const options = app.studioOptions(text, false, voice.engine);
                options.voice = voice.id;
                options.language = this.localeFor(voice, language).value;
                const report = message => {
                    if (id === app.generationId) el('catalogStatus').textContent = voice.name + ' · ' + message;
                };
                report('Generating...');
                const result = await app.neural.request('generate', options, progress => {
                    if (progress.message) report(progress.message);
                });
                if (id !== app.generationId) return;
                const player = new Audio();
                player.controls = true;
                player.setAttribute('aria-label', 'Play ' + voice.name + ' with ' + this.engineNames.get(voice.engine));
                player.src = URL.createObjectURL(result.blob);
                player.addEventListener('play', () => {
                    for (const other of el('comparePair').querySelectorAll('audio')) if (other !== player) other.pause();
                });
                el('comparePair').children[index].append(player);
            }
            el('catalogStatus').textContent = '';
        } catch (error) {
            if (id === app.generationId) el('catalogStatus').textContent = error.message;
        } finally {
            if (this.comparisonId === id) {
                this.comparisonId = null;
                el('compareText').disabled = el('compareVoices').disabled = false;
                el('renderPair').textContent = 'Generate both';
                for (const button of el('comparePair').querySelectorAll('button')) button.disabled = false;
                if (id !== app.generationId) el('catalogStatus').textContent = '';
            }
            if (id === app.generationId) {
                app.isGenerating = false;
                app.updateGenerateButtonState();
            }
        }
    }
    async openVoices(samplesOnly) {
        this.stopPreview();
        el('voiceSearch').value = '';
        el('voiceLanguage').value = '';
        el('samplesOnly').setAttribute('aria-pressed', String(samplesOnly));
        el('favoritesOnly').setAttribute('aria-pressed', 'false');
        el('catalogStatus').textContent = '';
        el('voiceDialog').showModal();
        if (matchMedia('(pointer: fine)').matches) el('voiceSearch').focus();
        if (!this.catalog) {
            el('voiceCount').textContent = 'Loading...';
            this.catalogIncomplete = false;
            const voices = [];
            for (const engine of narrationEngines) {
                if (engine === 'chatterbox') continue; // The active reference file overrides the default voice.
                try {
                    for (const voice of await window.ttsRocks.listVoices({ engine })) {
                        const languages = voice.languages || [baseLanguage(voice.language)];
                        const name = ['kittenpico', 'kittenmini', 'paradee', 'sano', 'piper-multi'].includes(engine)
                            ? voice.name.replace(/^[A-Za-z ]+ - /, '') : voice.name;
                        const file = samples[engine]?.find(([id]) => id === voice.id)?.[2];
                        const detail = engine === 'kokoro' ? ` (${voice.language}, ${voice.gender})` : '';
                        const key = engine + ':' + voice.id;
                        const search = searchable([name, detail, key, this.engineNames.get(engine), ...languages.map(code => this.languages.get(code))].join(' '));
                        voices.push({ engine, id: voice.id, key, name: name + detail, file, languages, search, locale: voice.language });
                    }
                } catch (_) {
                    this.catalogIncomplete = true;
                    el('catalogStatus').textContent = `Could not load ${this.engineNames.get(engine)} voices. Reopen to retry.`;
                }
            }
            this.catalog = voices.sort((a, b) => Number(Boolean(b.file)) - Number(Boolean(a.file)) || a.name.localeCompare(b.name));
            const supported = new Set(voices.flatMap(voice => voice.languages));
            el('voiceLanguage').length = 1;
            for (const [code, label] of this.languages) if (supported.has(code)) el('voiceLanguage').add(new Option(label, code));
        }
        this.filterVoices();
    }
    filterVoices() {
        this.stopPreview();
        if (!this.catalog || el('voiceResults').hidden) return;
        const current = baseLanguage(this.app.languageSelect.value);
        const selected = el('voiceLanguage').value;
        const terms = searchable(el('voiceSearch').value.trim()).split(/\s+/);
        const dialogue = el('scriptMode').value !== 'narration';
        const favorites = el('favoritesOnly').getAttribute('aria-pressed') === 'true';
        const samplesOnly = el('samplesOnly').getAttribute('aria-pressed') === 'true';
        const rows = document.createDocumentFragment();
        for (const voice of this.catalog) {
            if ((dialogue && !supportsDialogue(voice.engine)) || (selected && !voice.languages.includes(selected))) continue;
            if ((samplesOnly && !voice.file) || (favorites && !this.favorites.has(voice.key))) continue;
            if (!terms.every(term => voice.search.includes(term))) continue;
            const match = voice.languages.length > 1 && voice.languages.find(code => terms.includes(searchable(this.languages.get(code))));
            const language = selected || match || (voice.languages.includes(current) ? current : voice.languages[0]);
            const chosen = this.pair?.some(item => item?.voice === voice && item.language === language);
            if (chosen) continue;
            const comparing = Boolean(this.pair);
            if (voice.row && voice.language === language && voice.comparing === comparing) {
                rows.append(voice.row);
                continue;
            }
            voice.language = language;
            voice.comparing = comparing;
            const row = document.createElement('div');
            voice.row = row;
            row.className = 'voice-row';
            row.setAttribute('role', 'listitem');
            const favorite = button('', 'text-action favorite', () => {
                if (this.favorites.has(voice.key)) this.favorites.delete(voice.key);
                else this.favorites.add(voice.key);
                try { localStorage.setItem('tts_voice_favorites', JSON.stringify([...this.favorites])); } catch (_) { /* Tab only. */ }
                markFavorite();
                if (el('favoritesOnly').getAttribute('aria-pressed') === 'true') this.filterVoices();
            });
            const markFavorite = () => {
                const starred = this.favorites.has(voice.key);
                favorite.textContent = starred ? '★' : '☆';
                favorite.setAttribute('aria-pressed', String(starred));
                favorite.setAttribute('aria-label', `Favorite ${voice.name}, ${this.engineNames.get(voice.engine)}`);
            };
            markFavorite();
            row.append(favorite);
            if (voice.file) row.append(this.sampleControl(voice.file, voice.name));
            const action = comparing ? button('Add', 'text-action', () => {
                this.pair[this.pair.indexOf(null)] = { voice, language };
                el('voiceSearch').value = '';
                this.showPair();
                this.filterVoices();
            }) : this.useButton(voice, language);
            if (comparing) action.setAttribute('aria-label', 'Add ' + voice.name + ' to comparison');
            row.append(description(voice.name, `${this.engineNames.get(voice.engine)} · ${this.languages.get(language)}`), action);
            rows.append(row);
        }
        const count = rows.childElementCount;
        el('voiceCount').textContent = `${count} voice${count === 1 ? '' : 's'}`;
        el('voiceResults').replaceChildren(rows);
        el('voiceResults').scrollTop = 0;
        if (!count) el('voiceResults').textContent = favorites && !this.favorites.size ? 'Star a voice to find it here.' : 'No matching voices. Try another search or language.';
    }
    refreshSamples() {
        this.stopPreview();
        const app = this.app;
        this.updateCurrent();
        const available = new Set(Array.from(app.voiceSelect.options, option => option.value));
        const choices = (samples[app.currentEngine] || []).filter(([id]) => available.has(id));
        el('voiceSamplesSection').hidden = !choices.length;
        el('voiceSamples').replaceChildren();
        for (const [voice, label, file] of choices) {
            const button = document.createElement('button');
            button.className = 'secondary'; button.textContent = `Hear ${label}`;
            button.addEventListener('click', () => {
                if (this.working()) return;
                this.stopPreview();
                app.voiceSelect.value = voice; app.voiceSelect.dispatchEvent(new Event('change', { bubbles: true }));
                this.playSample(file);
                el('stopVoiceSample').hidden = false;
                el('voiceSampleStatus').textContent = `${label} selected. Playing a prerecorded sample.`;
            });
            el('voiceSamples').append(button);
        }
        this.refresh();
    }
    async listProjects() {
        const projects = await stored('projects', 'getAll');
        el('projectList').replaceChildren(new Option('Choose a saved project', ''));
        for (const project of projects.sort((a, b) => b.updated - a.updated)) el('projectList').add(new Option(`${project.name} · ${new Date(project.updated).toLocaleDateString()}`, project.id));
        if (this.projectId) el('projectList').value = this.projectId;
        this.refresh();
    }
    async openDialog() {
        el('projectStatus').textContent = '';
        el('projectName').value = el('exportName').value || (this.app.documents.active ? this.app.documents.name : '') || '';
        el('projectDialog').showModal();
        await this.listProjects();
    }
    async save(copy) {
        const name = el('projectName').value.trim();
        if (!name) throw new Error('Enter a project name.');
        const app = this.app;
        app.saveSettings();
        const recording = el('projectIncludeAudio').checked ? this.recording : null;
        if (recording?.audio.size > MAX_AUDIO) throw new Error('For recordings over 128 MB, uncheck Include audio and download the recording separately.');
        const settings = structuredClone(app.settings);
        const controls = Object.fromEntries(extras(app.currentEngine).filter(id => el(id)).map(id => [id, el(id).value]));
        const id = !copy && this.projectId || crypto.randomUUID();
        await stored('projects', 'put', { id, name, updated: Date.now(), settings, controls, recording });
        this.projectId = id; el('exportName').value = name;
        await this.listProjects();
        el('projectStatus').textContent = 'Saved on this device. Reference recordings and music files are not included.';
    }
    async load() {
        const project = await stored('projects', 'get', el('projectList').value);
        if (!project) throw new Error('This project is no longer available.');
        const app = this.app;
        app.stopGeneration();
        app.documents.reset(); app.documents.active = Boolean(project.settings.documentMode);
        app.documents.name = project.settings.documentName || project.name;
        app.documents.state = app.documents.active ? 'ready' : 'idle'; app.documents.message = '';
        app.clearAudioOutput();
        app.backgroundMusic = null; el('backgroundMusic').value = ''; el('musicBedName').textContent = 'No music selected';
        el('referenceAudio').value = ''; app.clearReferenceVoice();
        app.settings = structuredClone(project.settings); app.podcastVoices = app.settings.podcastVoices || {};
        await app.restoreState();
        app.settings.voices = structuredClone(project.settings.voices || {});
        for (const id of extras(app.currentEngine)) if (el(id) && project.controls?.[id] !== undefined) {
            el(id).value = project.controls[id];
            el(id).dispatchEvent(new Event('change', { bubbles: true }));
        }
        this.projectId = project.id; el('exportName').value = project.name;
        this.recording = project.recording;
        if (this.recording) {
            const record = this.recording;
            if (app.documents.active && record.audio.type.includes('wav')) {
                app.documents.episode = record.audio; app.documents.cues = record.cues;
                app.documents.script = record.script;
                const info = await waveInfo(record.audio).catch(() => null);
                app.documents.duration = info?.duration ?? (record.cues.at(-1)?.end || 0);
                app.documents.url = URL.createObjectURL(record.audio); el('documentPlayer').src = app.documents.url;
                app.documents.state = 'complete'; app.documents.message = 'Saved recording ready. Generate Episode makes a new recording from your current text.';
            } else if (!app.documents.active) {
                app.audioBlob = record.audio; app.audioCues = record.cues; app.downloadBtn.disabled = false;
                app.showAudioOutput(app.audioPlaybackSupported);
                if (app.audioPlaybackSupported) {
                    try { await app.waveformPlayer.loadAudio(record.audio); }
                    catch (_) { app.showAudioOutput(false); }
                }
            }
        }
        app.documents.refresh(); app.updateStudioControls(); app.saveSettings(); this.updateCurrent();
        el('projectDialog').close();
        app.showStatus('Project opened. Select a saved reference voice or music file again if needed.', 'success');
        this.refresh();
    }
    async removeProject() {
        const id = el('projectList').value;
        await stored('projects', 'delete', id);
        if (this.projectId === id) this.projectId = null;
        await this.listProjects(); el('projectStatus').textContent = 'Saved project deleted. The open script and recording are still available.';
    }
    async bundle(record = this.recording, name = safeName(el('exportName').value)) {
        if (!record) throw new Error('Generate a recording first.');
        if (record.audio.size > MAX_AUDIO) throw new Error('For recordings over 128 MB, download the audio and captions separately.');
        const { zipSync, strToU8 } = await import('./thirdparty/documents/fflate.js');
        const format = record.audio.type.includes('mpeg') ? 'mp3' : 'wav';
        const files = { [`${name}.${format}`]: new Uint8Array(await record.audio.arrayBuffer()), [`${name}.txt`]: strToU8(record.script),
            [`${name}.json`]: strToU8(JSON.stringify({ engine: record.engine, createdAt: record.createdAt, format, bytes: record.audio.size, cues: record.cues }, null, 2)) };
        if (record.cues.length) {
            for (const format of ['vtt', 'srt']) files[`${name}.${format}`] = strToU8(captions(record.cues, format));
        }
        this.app.downloadFile(new Blob([zipSync(files, { level: 0 })], { type: 'application/zip' }), name + '.zip');
    }
    async listVoices() {
        const voices = await stored('voices', 'getAll');
        el('savedReference').replaceChildren(new Option('Choose a saved reference', ''));
        for (const voice of voices.sort((a, b) => a.name.localeCompare(b.name))) el('savedReference').add(new Option(voice.name, voice.id));
        this.refresh();
    }
    async saveVoice() {
        const file = el('referenceAudio').files[0], name = el('referenceName').value.trim();
        if (!file) throw new Error('Choose a reference recording first.');
        if (!name) throw new Error('Give this reference voice a name.');
        if (file.size > 20 * 1024 * 1024) throw new Error('Choose a reference recording smaller than 20 MB.');
        const id = crypto.randomUUID();
        await stored('voices', 'put', { id, name, file });
        await this.listVoices(); el('savedReference').value = id;
        this.app.showStatus('Reference voice saved on this device.', 'success');
    }
    async loadVoice() {
        const voice = await stored('voices', 'get', el('savedReference').value);
        if (!voice) throw new Error('This saved voice is no longer available.');
        const transfer = new DataTransfer();
        transfer.items.add(new File([voice.file], voice.file.name || 'reference.wav', { type: voice.file.type }));
        el('referenceAudio').files = transfer.files;
        el('referenceAudio').dispatchEvent(new Event('change', { bubbles: true }));
        el('referenceName').value = voice.name;
        this.app.showStatus(`Reference selected: ${voice.name}`, 'success');
    }
    async deleteVoice() {
        await stored('voices', 'delete', el('savedReference').value);
        await this.listVoices();
        this.app.showStatus('Saved reference deleted. Clear reference also removes it from this recording.', 'success');
    }
}
