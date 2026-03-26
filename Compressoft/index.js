#!/usr/bin/env node
const fs = require('fs');
const path = require('path');
const readline = require('readline');
const { exec } = require('child_process');

// --- ANSI & Terminal Setup ---
const ESC = '\x1b';
const CSI = '\x1b[';
const SGR_MOUSE_ENABLE = CSI + '?1000h' + CSI + '?1003h' + CSI + '?1006h';
const SGR_MOUSE_DISABLE = CSI + '?1006l' + CSI + '?1003l' + CSI + '?1000l';
const HIDE_CURSOR = CSI + '?25l';
const SHOW_CURSOR = CSI + '?25h';
const CLEAR_SCREEN = CSI + '2J' + CSI + 'H';

const THEME = {
    bg: { default: 40, panel: 44, button: 42, buttonHover: 104, active: 46, error: 41, dark: 235 },
    fg: { default: 37, title: 33, dim: 90, highlight: 97, black: 30 },
    reset: ESC + '[0m',
    color: (fg, bg) => {
        let res = ESC + '[' + fg;
        if (bg !== undefined) {
            if (bg <= 107) res += ';' + bg;
            else res += ';48;5;' + bg;
        }
        return res + 'm';
    }
};

// --- State Management ---
const STATE = {
    screen: 'dashboard', // dashboard, browser, viewer
    width: process.stdout.columns,
    height: process.stdout.rows,
    mouseX: -1,
    mouseY: -1,
    mouseBtn: -1,
    stagedFiles: [],
    history: [],
    browserDir: process.cwd(),
    browserFiles: [],
    browserScroll: 0,
    browserSelectMode: 'multi', // multi, inspect, extract, pick_dir
    
    // Pending Operations
    pendingAction: null, // 'compress' or 'extract'
    pendingSource: null, // filePath for extraction or staged list
    pendingName: null,   // filename for compression
    
    archivePath: null,
    archiveEntries: [],
    viewerScroll: 0,
    statusMsg: 'Ready',
    statusType: 'info'
};

const WIDGETS = [];
class Widget {
    constructor(id, x, y, w, h, props = {}) {
        this.id = id; this.x = x; this.y = y; this.w = w; this.h = h;
        this.props = props;
    }
    contains(mx, my) { return mx >= this.x && mx < this.x + this.w && my >= this.y && my < this.y + this.h; }
    onClick() { if (this.props.onClick) this.props.onClick(); }
}

function registerWidget(widget) { WIDGETS.push(widget); }
function clearWidgets() { WIDGETS.length = 0; }

// --- Buffering System ---
let frameBuffer = '';
function flushBuffer() {
    process.stdout.write(CSI + 'H' + frameBuffer);
    frameBuffer = '';
}
function drawRect(x, y, w, h, color, char = ' ') {
    for (let i = 0; i < h; i++) {
        if (y + i >= STATE.height) break;
        frameBuffer += CSI + (y + i + 1) + ';' + (x + 1) + 'H' + color + char.repeat(w);
    }
}
function drawText(x, y, text, color, maxLength = 0) {
    if (y >= STATE.height) return;
    if (maxLength > 0 && text.length > maxLength) text = text.substring(0, maxLength - 1) + '…';
    frameBuffer += CSI + (y + 1) + ';' + (x + 1) + 'H' + color + text;
}

// --- Logic ---
function setStatus(msg, type='info') {
    STATE.statusMsg = msg; STATE.statusType = type;
    setTimeout(() => { if (STATE.statusMsg === msg) { STATE.statusMsg = 'Ready'; STATE.statusType = 'info'; render(); } }, 4000);
}

function loadFiles(dir) {
    try {
        const entries = fs.readdirSync(dir, { withFileTypes: true });
        STATE.browserFiles = [{ name: '..', isDir: true }, ...entries.map(e => {
            let stats = {}; try { stats = fs.statSync(path.join(dir, e.name)); } catch(e){}
            return { name: e.name, isDir: e.isDirectory(), size: stats.size || 0 };
        })].sort((a,b) => {
            if (a.name === '..') return -1; if (b.name === '..') return 1;
            if (a.isDir !== b.isDir) return a.isDir ? -1 : 1;
            return a.name.localeCompare(b.name);
        });
    } catch (e) { setStatus(`Error: ${e.message}`, 'error'); }
}

function addToStage(file) {
    const fullPath = path.join(STATE.browserDir, file.name);
    if (!STATE.stagedFiles.find(f => f.path === fullPath)) {
        STATE.stagedFiles.push({ name: file.name, path: fullPath, isDir: file.isDir, size: file.size });
        setStatus(`Added ${file.name}`, 'success');
    }
}

function inspectArchive(filePath) {
    setStatus('Reading archive...', 'info'); render();
    const cmd = `powershell -NoProfile -Command "Add-Type -AssemblyName System.IO.Compression.FileSystem; [System.IO.Compression.ZipFile]::OpenRead('${filePath}').Entries | Select-Object FullName, Length | ConvertTo-Json"`;
    exec(cmd, { maxBuffer: 10 * 1024 * 1024 }, (err, stdout) => {
        if (err) { setStatus('Failed to read archive', 'error'); return; }
        try {
            const data = JSON.parse(stdout || '[]');
            STATE.archiveEntries = Array.isArray(data) ? data : [data];
            STATE.archivePath = filePath; STATE.screen = 'viewer'; STATE.viewerScroll = 0;
            STATE.history.unshift({ type: 'Inspect', file: path.basename(filePath), time: new Date() });
            setStatus(`Opened ${path.basename(filePath)}`, 'success'); render();
        } catch (e) { setStatus('Error parsing archive', 'error'); }
    });
}

function compressStaged() {
    if (STATE.stagedFiles.length === 0) { setStatus('No files staged!', 'error'); return; }
    prompt('Enter output filename (e.g. bundle.zip): ', (name) => {
        if (!name) return; if (!name.endsWith('.zip')) name += '.zip';
        STATE.pendingAction = 'compress';
        STATE.pendingName = name;
        STATE.screen = 'browser';
        STATE.browserSelectMode = 'pick_dir';
        loadFiles(STATE.browserDir);
    });
}

function startExtraction(filePath) {
    STATE.pendingAction = 'extract';
    STATE.pendingSource = filePath;
    STATE.screen = 'browser';
    STATE.browserSelectMode = 'pick_dir';
    loadFiles(STATE.browserDir);
}

function executePendingAction() {
    const destDir = STATE.browserDir;
    
    if (STATE.pendingAction === 'extract') {
        const sourcePath = STATE.pendingSource;
        const targetDir = path.join(destDir, path.basename(sourcePath, '.zip'));
        setStatus('Extracting...', 'info'); render();
        const cmd = `powershell -NoProfile -Command "if (!(Test-Path '${targetDir}')) { New-Item -ItemType Directory -Path '${targetDir}' -Force }; Expand-Archive -Path '${sourcePath}' -DestinationPath '${targetDir}' -Force"`;
        exec(cmd, (err) => {
            if (err) setStatus('Extraction Failed', 'error');
            else {
                setStatus(`Extracted to ${path.basename(targetDir)}/`, 'success');
                STATE.history.unshift({ type: 'Extract', file: path.basename(sourcePath), time: new Date() });
                STATE.screen = 'dashboard';
                render();
            }
        });
    } else if (STATE.pendingAction === 'compress') {
        const destPath = path.join(destDir, STATE.pendingName);
        const paths = STATE.stagedFiles.map(f => `'${f.path}'`).join(',');
        setStatus('Compressing...', 'info'); render();
        const cmd = `powershell -NoProfile -Command "Compress-Archive -Path ${paths} -DestinationPath '${destPath}' -Force"`;
        exec(cmd, (err) => {
            if (err) setStatus('Compression Failed!', 'error');
            else {
                setStatus(`Saved to ${STATE.pendingName}`, 'success');
                STATE.stagedFiles = [];
                STATE.history.unshift({ type: 'Compress', file: STATE.pendingName, time: new Date() });
                STATE.screen = 'dashboard';
                render();
            }
        });
    }
}

// --- Components ---
function renderButton(label, x, y, w, onClick, style = 'default') {
    const isHover = STATE.mouseX >= x && STATE.mouseX < x + w && STATE.mouseY === y;
    const color = isHover ? THEME.color(THEME.fg.black, THEME.bg.buttonHover) : (style === 'danger' ? THEME.color(THEME.fg.highlight, THEME.bg.error) : THEME.color(THEME.fg.black, THEME.bg.button));
    drawRect(x, y, w, 1, color);
    drawText(x + Math.floor((w - label.length) / 2), y, label, color);
    registerWidget(new Widget('btn-' + label, x, y, w, 1, { onClick }));
}

function renderDashboard() {
    drawRect(0, 0, STATE.width, 1, THEME.color(THEME.fg.title, THEME.bg.panel));
    drawText(2, 0, ' COMPRESSOFT PRO ', THEME.color(THEME.fg.highlight, THEME.bg.panel));
    const leftW = Math.floor(STATE.width * 0.6);
    drawText(2, 2, '📦 Staged Files', THEME.color(THEME.fg.title, 233));
    drawRect(2, 3, leftW - 4, STATE.height - 10, THEME.color(THEME.fg.default, 235));
    if (STATE.stagedFiles.length === 0) drawText(4, 5, 'No files added.', THEME.color(THEME.fg.dim, 235));
    else STATE.stagedFiles.forEach((f, i) => {
        const y = 3 + i; if (y >= STATE.height - 8) return;
        const isHover = STATE.mouseY === y && STATE.mouseX < leftW;
        const bg = isHover ? 238 : 235;
        drawRect(2, y, leftW - 4, 1, THEME.color(THEME.fg.default, bg));
        drawText(4, y, f.name, THEME.color(THEME.fg.highlight, bg), 40);
        renderButton('X', leftW - 5, y, 3, () => { STATE.stagedFiles.splice(i, 1); render(); }, 'danger');
    });
    renderButton('+ ADD FILES', 2, STATE.height - 6, 16, () => { STATE.screen = 'browser'; STATE.browserSelectMode = 'multi'; loadFiles(STATE.browserDir); });
    renderButton('⤓ COMPRESS', 20, STATE.height - 6, 15, compressStaged);
    
    const rightX = leftW + 2;
    drawText(rightX, 2, '🛠 Tools', THEME.color(THEME.fg.title, 233));
    renderButton('🔍 INSPECT ZIP', rightX, 4, 18, () => { STATE.screen = 'browser'; STATE.browserSelectMode = 'inspect'; loadFiles(STATE.browserDir); });
    renderButton('📂 EXTRACT ZIP', rightX, 6, 18, () => { STATE.screen = 'browser'; STATE.browserSelectMode = 'extract'; loadFiles(STATE.browserDir); });
    
    drawText(rightX, 10, '🕒 History', THEME.color(THEME.fg.title, 233));
    STATE.history.slice(0, 8).forEach((h, i) => drawText(rightX, 12 + i, `[${h.type}] ${h.file}`, THEME.color(THEME.fg.dim, 233), 30));
}

function renderBrowser() {
    drawRect(0, 0, STATE.width, 1, THEME.color(THEME.fg.highlight, THEME.bg.panel));
    let title = 'SELECT FILES';
    if (STATE.browserSelectMode === 'inspect') title = 'SELECT ZIP TO VIEW';
    if (STATE.browserSelectMode === 'extract') title = 'SELECT ZIP TO EXTRACT';
    if (STATE.browserSelectMode === 'pick_dir') title = 'PICK DESTINATION FOLDER';
    
    drawText(2, 0, title, THEME.color(THEME.fg.highlight, THEME.bg.panel));
    drawText(2, 1, `Path: ${STATE.browserDir}`, THEME.color(THEME.fg.dim, 233));
    
    if (STATE.browserSelectMode === 'pick_dir') {
        renderButton('✔ SELECT THIS DIRECTORY', 2, 2, 28, executePendingAction, 'success');
    }

    const startY = STATE.browserSelectMode === 'pick_dir' ? 4 : 2;
    const listH = STATE.height - 4 - (STATE.browserSelectMode === 'pick_dir' ? 2 : 0);
    
    STATE.browserFiles.slice(STATE.browserScroll, STATE.browserScroll + listH).forEach((f, i) => {
        const y = startY + i; const isHover = STATE.mouseY === y;
        const bg = isHover ? 238 : 233;
        drawRect(0, y, STATE.width, 1, THEME.color(THEME.fg.default, bg));
        drawText(2, y, (f.isDir ? '📁 ' : '📄 ') + f.name, THEME.color(isHover ? THEME.fg.highlight : (f.isDir ? THEME.fg.title : THEME.fg.default), bg));
        registerWidget(new Widget('f-'+i, 0, y, STATE.width, 1, { onClick: () => {
            if (f.name === '..') { STATE.browserDir = path.dirname(STATE.browserDir); STATE.browserScroll = 0; loadFiles(STATE.browserDir); }
            else if (f.isDir) { STATE.browserDir = path.join(STATE.browserDir, f.name); STATE.browserScroll = 0; loadFiles(STATE.browserDir); }
            else { 
                const fullPath = path.join(STATE.browserDir, f.name);
                if (STATE.browserSelectMode === 'multi') addToStage(f); 
                else if (f.name.endsWith('.zip')) {
                    if (STATE.browserSelectMode === 'extract') startExtraction(fullPath);
                    else if (STATE.browserSelectMode === 'inspect') inspectArchive(fullPath);
                }
            }
        }}));
    });
    renderButton('BACK', 2, STATE.height - 2, 10, () => STATE.screen = 'dashboard');
}

function renderViewer() {
    drawRect(0, 0, STATE.width, 1, THEME.color(THEME.fg.highlight, THEME.bg.panel));
    drawText(2, 0, ` ARCHIVE: ${path.basename(STATE.archivePath)} `, THEME.color(THEME.fg.highlight, THEME.bg.panel));
    const listH = STATE.height - 4;
    STATE.archiveEntries.slice(STATE.viewerScroll, STATE.viewerScroll + listH).forEach((e, i) => {
        const y = 2 + i;
        drawText(2, y, e.FullName, THEME.color(THEME.fg.default, 233), STATE.width - 25);
    });
    renderButton('BACK', 2, STATE.height - 2, 10, () => STATE.screen = 'dashboard');
    renderButton('EXTRACT THIS...', 14, STATE.height - 2, 18, () => startExtraction(STATE.archivePath));
}

function render() {
    clearWidgets(); frameBuffer = '';
    drawRect(0, 0, STATE.width, STATE.height, THEME.color(THEME.fg.default, 233));
    if (STATE.screen === 'dashboard') renderDashboard();
    else if (STATE.screen === 'browser') renderBrowser();
    else if (STATE.screen === 'viewer') renderViewer();
    const sCol = STATE.statusType === 'error' ? THEME.bg.error : (STATE.statusType === 'success' ? 28 : 236);
    drawRect(0, STATE.height - 1, STATE.width, 1, THEME.color(THEME.fg.highlight, sCol));
    drawText(2, STATE.height - 1, STATE.statusMsg, THEME.color(THEME.fg.highlight, sCol));
    flushBuffer();
}

// --- Input ---
function handleMouse(buf) {
    const s = buf.toString(); if (!s.startsWith(ESC + '[<')) return;
    const parts = s.slice(3, -1).split(';'); const btn = parseInt(parts[0]);
    const x = parseInt(parts[1]) - 1; const y = parseInt(parts[2]) - 1; const type = s.slice(-1);
    STATE.mouseX = x; STATE.mouseY = y;
    if (type === 'M' && btn === 0) { const w = WIDGETS.find(w => w.contains(x, y)); if (w) w.onClick(); }
    else if (type === 'M' && btn === 64) { 
        if (STATE.screen === 'browser') STATE.browserScroll = Math.max(0, STATE.browserScroll - 1); 
        if (STATE.screen === 'viewer') STATE.viewerScroll = Math.max(0, STATE.viewerScroll - 1);
    }
    else if (type === 'M' && btn === 65) { 
        if (STATE.screen === 'browser') STATE.browserScroll++; 
        if (STATE.screen === 'viewer') STATE.viewerScroll++;
    }
    render();
}

function prompt(question, callback) {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    process.stdout.write(SGR_MOUSE_DISABLE + SHOW_CURSOR + CSI + STATE.height + ';1H' + CSI + 'K');
    rl.question(question, (ans) => { rl.close(); process.stdout.write(SGR_MOUSE_ENABLE + HIDE_CURSOR); callback(ans); });
}

process.stdin.setRawMode(true); process.stdin.resume();
process.stdout.write(SGR_MOUSE_ENABLE + HIDE_CURSOR + CLEAR_SCREEN);
process.stdin.on('data', (buf) => {
    if (buf[0] === 3 || buf.toString() === 'q') { process.stdout.write(SGR_MOUSE_DISABLE + SHOW_CURSOR + CLEAR_SCREEN); process.exit(0); }
    if (buf[0] === 0x1b && buf.toString().includes('<')) handleMouse(buf);
});
process.stdout.on('resize', () => { STATE.width = process.stdout.columns; STATE.height = process.stdout.rows; render(); });
render();
