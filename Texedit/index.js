#!/usr/bin/env node
/**
 * Texedit - めっちゃいいTUIコードエディタ
 * 簡単・高機能・使いやすい
 */

const fs = require('fs');
const path = require('path');
const readline = require('readline');
const { Readable } = require('stream');
const { exec } = require('child_process');

// --- ANSI Colors & Styles ---
const C = {
    R: '\x1b[0m',
    B: '\x1b[1m',
    D: '\x1b[2m',
    Rv: '\x1b[7m',
    fg: {
        black: '\x1b[30m', red: '\x1b[31m', green: '\x1b[32m', yellow: '\x1b[33m',
        blue: '\x1b[34m', magenta: '\x1b[35m', cyan: '\x1b[36m', white: '\x1b[37m',
    },
    bg: { black: '\x1b[40m', red: '\x1b[41m', green: '\x1b[42m', blue: '\x1b[44m', }
};

// --- State ---
let lines = [''];
let filePath = null;
let dirty = false;
let cursorRow = 0;
let cursorCol = 0;
let scrollTop = 0;
let scrollLeft = 0;
let statusMsg = '';
let statusTimer = null;
let mode = 'edit';  // edit | search | gotoline | open | command
let searchStr = '';
let searchDir = 1;  // 1=down, -1=up
let clipboard = '';
let undoStack = [];
let redoStack = [];
const MAX_UNDO = 100;

// Explorer
let showExplorer = false;
let explorerDir = process.cwd();
let explorerFiles = [];
let explorerIndex = 0;
let explorerScrollTop = 0;
const EXPLORER_WIDTH = 25;

// Layout
const HEADER = 2;
const FOOTER = 2;
const LINE_NUM_WIDTH = 6;
const TAB_SIZE = 4;

function editHeight() { return process.stdout.rows - HEADER - FOOTER; }
function editWidth() { 
    const baseWidth = process.stdout.columns - LINE_NUM_WIDTH - 2;
    return showExplorer ? baseWidth - EXPLORER_WIDTH - 1 : baseWidth;
}

// --- Explorer ---
function updateExplorer(dir) {
    try {
        explorerDir = path.resolve(dir);
        const entries = fs.readdirSync(explorerDir, { withFileTypes: true });
        explorerFiles = [
            { name: '..', isDirectory: true, path: path.join(explorerDir, '..') },
            ...entries.map(e => ({
                name: e.name + (e.isDirectory() ? '/' : ''),
                isDirectory: e.isDirectory(),
                path: path.join(explorerDir, e.name)
            }))
        ];
        // Sort: directories first, then files
        explorerFiles.sort((a, b) => {
            if (a.name === '../') return -1;
            if (b.name === '../') return 1;
            if (a.isDirectory && !b.isDirectory) return -1;
            if (!a.isDirectory && b.isDirectory) return 1;
            return a.name.localeCompare(b.name);
        });
        explorerIndex = 0;
        explorerScrollTop = 0;
    } catch (e) {
        showStatus(`Explorer Error: ${e.message}`);
    }
}

function scrollExplorer() {
    const h = editHeight();
    if (explorerIndex < explorerScrollTop) explorerScrollTop = explorerIndex;
    if (explorerIndex >= explorerScrollTop + h) explorerScrollTop = explorerIndex - h + 1;
}

function toggleExplorer() {
    showExplorer = !showExplorer;
    if (showExplorer && explorerFiles.length === 0) {
        updateExplorer(explorerDir);
    }
    render();
}

// --- Undo ---
function pushUndo() {
    const snapshot = lines.map(l => l);
    if (undoStack.length >= MAX_UNDO) undoStack.shift();
    undoStack.push(snapshot);
    redoStack = [];
}

function undo() {
    if (undoStack.length === 0) return;
    redoStack.push(lines.map(l => l));
    lines = undoStack.pop().map(l => l);
    dirty = true;
    showStatus('Undo');
}

function redo() {
    if (redoStack.length === 0) return;
    undoStack.push(lines.map(l => l));
    lines = redoStack.pop().map(l => l);
    dirty = true;
    showStatus('Redo');
}

// --- Status ---
function showStatus(msg, persist = false) {
    statusMsg = msg;
    if (!persist && statusTimer) clearTimeout(statusTimer);
    if (!persist) {
        statusTimer = setTimeout(() => { statusMsg = ''; render(); }, 2500);
    }
    render();
}

// --- Syntax highlighting ---
function getLang() {
    if (!filePath) return '';
    const ext = path.extname(filePath).toLowerCase();
    const map = { 
        '.js': 'js', '.ts': 'js', '.json': 'json', 
        '.html': 'html', '.htm': 'html', '.xml': 'html',
        '.css': 'css', '.py': 'py', '.md': 'md', '.markdown': 'md',
        '.bat': 'py', '.sh': 'py', '.yaml': 'py', '.yml': 'py'
    };
    return map[ext] || '';
}

function highlightLine(line, lang) {
    if (!lang || line.length === 0) return [{ text: line, color: null }];
    
    const rules = [];
    if (lang === 'js' || lang === 'json' || lang === 'css') {
        if (lang !== 'json') {
            rules.push({ p: /\/\/.*$/g, c: C.fg.green }); // Line comment
            rules.push({ p: /\/\*.*?\*\//g, c: C.fg.green }); // Block comment
        }
        rules.push({ p: /"(?:[^"\\]|\\.)*"/g, c: C.fg.yellow }); // Double quotes
        if (lang !== 'json') {
            rules.push({ p: /'(?:[^'\\]|\\.)*'/g, c: C.fg.yellow }); // Single quotes
            rules.push({ p: /`(?:[^`\\]|\\.)*`/g, c: C.fg.yellow }); // Template literals
            rules.push({ p: /\b(function|const|let|var|return|if|else|for|while|class|import|export|from|async|await|new|try|catch|finally|throw|break|continue|switch|case|default|static|get|set|extends|super|yield)\b/g, c: C.fg.magenta });
            rules.push({ p: /\b(true|false|null|undefined|NaN|this|window|process|console|require|module|exports|global|Array|Object|String|Number|Boolean|Promise|Set|Map)\b/g, c: C.fg.cyan });
        } else {
            rules.push({ p: /\b(true|false|null)\b/g, c: C.fg.cyan });
        }
        rules.push({ p: /\b\d+(\.\d+)?\b/g, c: C.fg.red }); // Numbers
    } else if (lang === 'py') {
        rules.push({ p: /#.*$/g, c: C.fg.green }); // Comment
        rules.push({ p: /"(?:[^"\\]|\\.)*"/g, c: C.fg.yellow });
        rules.push({ p: /'(?:[^'\\]|\\.)*'/g, c: C.fg.yellow });
        rules.push({ p: /\b(def|class|return|if|elif|else|for|while|import|from|as|try|except|finally|with|lambda|yield|pass|break|continue|in|is|not|and|or|global|nonlocal|del|assert)\b/g, c: C.fg.magenta });
        rules.push({ p: /\b(True|False|None|self|cls|print|range|len|int|str|list|dict|set|tuple|enumerate|zip|open)\b/g, c: C.fg.cyan });
        rules.push({ p: /\b\d+(\.\d+)?\b/g, c: C.fg.red });
    } else if (lang === 'html') {
        rules.push({ p: /<!--.*?-->/g, c: C.fg.green }); // Comment
        rules.push({ p: /<\/?[a-zA-Z0-9]+( [^>]*?)?\/?>/g, c: C.fg.magenta }); // Tags
        rules.push({ p: /"[^"]*"/g, c: C.fg.yellow }); // Attributes
        rules.push({ p: /&[a-zA-Z0-9]+;/g, c: C.fg.cyan }); // Entities
    } else if (lang === 'md') {
        rules.push({ p: /^#{1,6}\s.*$/gm, c: C.fg.cyan }); // Headings
        rules.push({ p: /`[^`]+`/g, c: C.fg.yellow }); // Code
        rules.push({ p: /\*\*.*?\*\*/g, c: C.B }); // Bold
        rules.push({ p: /\[.*?\]\(.*?\)/g, c: C.fg.blue }); // Links
        rules.push({ p: /^>\s.*$/gm, c: C.fg.green }); // Blockquote
    }

    if (rules.length === 0) return [{ text: line, color: null }];

    const parts = [];
    let pos = 0;
    while (pos < line.length) {
        let bestMatch = null;
        let bestRule = null;

        for (const r of rules) {
            r.p.lastIndex = pos;
            const m = r.p.exec(line);
            if (m && (bestMatch === null || m.index < bestMatch.index)) {
                bestMatch = m;
                bestRule = r;
            }
        }

        if (bestMatch && bestMatch.index === pos) {
            const text = bestMatch[0];
            parts.push({ text, color: bestRule.c });
            pos += text.length;
        } else {
            const nextPos = bestMatch ? bestMatch.index : line.length;
            parts.push({ text: line.slice(pos, nextPos), color: null });
            pos = nextPos;
        }
    }
    return parts;
}

// --- Load / Save ---
function loadFile(p) {
    try {
        const content = fs.readFileSync(p, 'utf8');
        lines = content.split(/\r?\n/);
        if (lines.length === 0) lines = [''];
        filePath = path.resolve(p);
        dirty = false;
        cursorRow = 0;
        cursorCol = 0;
        undoStack = [];
        redoStack = [];
        showStatus(`Opened: ${path.basename(filePath)}`);
    } catch (e) {
        showStatus(`Error: ${e.message}`, true);
    }
}

function saveFile() {
    if (!filePath) {
        showStatus('No file path. Use Ctrl+O to save as.', true);
        return false;
    }
    try {
        fs.writeFileSync(filePath, lines.join('\n'), 'utf8');
        dirty = false;
        showStatus(`Saved: ${path.basename(filePath)}`);
        return true;
    } catch (e) {
        showStatus(`Error: ${e.message}`, true);
        return false;
    }
}

function newFile() {
    if (dirty && !confirmDirty('Discard unsaved changes?')) return;
    lines = [''];
    filePath = null;
    dirty = false;
    cursorRow = 0;
    cursorCol = 0;
    undoStack = [];
    redoStack = [];
    mode = 'edit';
    showStatus('New file');
}

function confirmDirty(msg) {
    // Simple: for now we'll just show status and require explicit save
    showStatus(msg + ' Save first with Ctrl+S.', true);
    return false;
}

// --- Edit operations ---
function insertChar(ch) {
    pushUndo();
    const line = lines[cursorRow];
    lines[cursorRow] = line.slice(0, cursorCol) + ch + line.slice(cursorCol);
    cursorCol++;
    dirty = true;
}

function insertTab() {
    pushUndo();
    const spaces = ' '.repeat(TAB_SIZE - (cursorCol % TAB_SIZE));
    const line = lines[cursorRow];
    lines[cursorRow] = line.slice(0, cursorCol) + spaces + line.slice(cursorCol);
    cursorCol += spaces.length;
    dirty = true;
}

function deleteChar() {
    if (cursorCol > 0) {
        pushUndo();
        const line = lines[cursorRow];
        lines[cursorRow] = line.slice(0, cursorCol - 1) + line.slice(cursorCol);
        cursorCol--;
        dirty = true;
    } else if (cursorRow > 0) {
        pushUndo();
        const prevLen = lines[cursorRow - 1].length;
        lines[cursorRow - 1] += lines[cursorRow];
        lines.splice(cursorRow, 1);
        cursorRow--;
        cursorCol = prevLen;
        dirty = true;
    }
}

function deleteForward() {
    const line = lines[cursorRow];
    if (cursorCol < line.length) {
        pushUndo();
        lines[cursorRow] = line.slice(0, cursorCol) + line.slice(cursorCol + 1);
        dirty = true;
    } else if (cursorRow < lines.length - 1) {
        pushUndo();
        lines[cursorRow] += lines[cursorRow + 1];
        lines.splice(cursorRow + 1, 1);
        dirty = true;
    }
}

function insertNewline() {
    pushUndo();
    const line = lines[cursorRow];
    const after = line.slice(cursorCol);
    lines[cursorRow] = line.slice(0, cursorCol);
    lines.splice(cursorRow + 1, 0, after);
    cursorRow++;
    cursorCol = 0;
    dirty = true;
}

function clampCursor() {
    cursorRow = Math.max(0, Math.min(cursorRow, lines.length - 1));
    cursorCol = Math.max(0, Math.min(cursorCol, lines[cursorRow].length));
}

// --- Search ---
function findNext(dir) {
    if (!searchStr) return;
    const startRow = dir > 0 ? cursorRow : cursorRow - 1;
    const startCol = dir > 0 ? cursorCol + 1 : cursorCol - 1;
    const re = new RegExp(searchStr.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
    for (let i = 0; i < lines.length; i++) {
        const row = dir > 0 ? (startRow + i) % lines.length : (startRow - i + lines.length) % lines.length;
        const line = lines[row];
        let start = row === cursorRow && dir > 0 ? startCol : (row === cursorRow && dir < 0 ? startCol : (dir > 0 ? 0 : line.length));
        if (dir < 0) start = Math.min(start, line.length - 1);
        const slice = dir > 0 ? line.slice(start) : line.slice(0, start + 1).split('').reverse().join('');
        const m = slice.match(re);
        if (m) {
            const col = dir > 0 ? start + m.index : start - m.index;
            cursorRow = row;
            cursorCol = col;
            scrollToCursor();
            showStatus(`Found at ${row + 1}:${col + 1}`);
            return true;
        }
    }
    showStatus('Not found');
    return false;
}

// --- Scroll ---
function scrollToCursor() {
    const h = editHeight();
    const w = editWidth();
    if (cursorRow < scrollTop) scrollTop = cursorRow;
    if (cursorRow >= scrollTop + h) scrollTop = cursorRow - h + 1;
    if (cursorCol < scrollLeft) scrollLeft = cursorCol;
    if (cursorCol >= scrollLeft + w) scrollLeft = cursorCol - w + 1;
}

// --- Render ---
function render() {
    const w = process.stdout.columns;
    const h = process.stdout.rows;
    const eH = editHeight();
    const eW = editWidth();
    const lang = getLang();

    process.stdout.write('\x1b[2J\x1b[H');
    const title = filePath ? path.basename(filePath) : '(new file)';
    const mod = dirty ? ' *' : '';
    process.stdout.write(`${C.B}${C.fg.cyan} ✏️ Texedit ${C.R} ${C.fg.yellow}${title}${mod}${C.R} | ${C.D}Row ${cursorRow + 1}:${cursorCol + 1}${C.R}\n`);
    process.stdout.write(`${C.D}${'─'.repeat(w)}${C.R}\n`);

    for (let i = 0; i < eH; i++) {
        // Render Explorer
        if (showExplorer) {
            const fileIdx = explorerScrollTop + i;
            if (fileIdx < explorerFiles.length) {
                const f = explorerFiles[fileIdx];
                const isSelected = fileIdx === explorerIndex && mode === 'explorer';
                let name = f.name.slice(0, EXPLORER_WIDTH - 2);
                name = name.padEnd(EXPLORER_WIDTH - 1);
                process.stdout.write(isSelected ? C.Rv : '');
                process.stdout.write(f.isDirectory ? C.fg.blue : C.fg.white);
                process.stdout.write(name + C.R + `${C.bg.black}${C.fg.white}│${C.R}`);
            } else {
                process.stdout.write(' '.repeat(EXPLORER_WIDTH - 1) + `${C.bg.black}${C.fg.white}│${C.R}`);
            }
        }

        const row = scrollTop + i;
        if (row >= lines.length) {
            process.stdout.write(`${C.D}${' '.repeat(LINE_NUM_WIDTH)}│${C.R}\n`);
            continue;
        }
        const line = lines[row];
        const num = (row + 1).toString().padStart(LINE_NUM_WIDTH - 1) + ' ';
        const isCurRow = row === cursorRow;
        const visible = line.slice(scrollLeft, scrollLeft + eW);
        const parts = highlightLine(visible, lang);

        process.stdout.write(isCurRow && mode !== 'explorer' ? C.Rv : '');
        process.stdout.write(`${C.D}${num}${C.R}│`);
        let cx = 0;
        for (const p of parts) {
            const seg = p.text;
            if (p.color) process.stdout.write(p.color);
            for (let j = 0; j < seg.length; j++) {
                const col = scrollLeft + cx + j;
                const isCur = isCurRow && col === cursorCol && mode === 'edit';
                if (isCur) process.stdout.write(C.Rv);
                const ch = seg[j];
                process.stdout.write(ch === '\t' ? ' '.repeat(TAB_SIZE) : ch);
                if (isCur) process.stdout.write(C.Rv);
            }
            if (p.color) process.stdout.write(C.R);
            cx += seg.length;
        }
        if (isCurRow && cursorCol >= line.length && mode === 'edit') {
            process.stdout.write(C.Rv + ' ' + C.R);
        }
        process.stdout.write(C.R + '\n');
    }

    process.stdout.write(`\x1b[${h};1H`);
    if (mode === 'search') {
        process.stdout.write(`${C.B}${C.fg.green}Search: ${C.R}${searchStr}${'_'}`);
    } else if (mode === 'gotoline') {
        process.stdout.write(`${C.B}${C.fg.green}Go to line: ${C.R}${inputBuffer}_`);
    } else if (mode === 'open') {
        process.stdout.write(`${C.B}${C.fg.green}Open file: ${C.R}${inputBuffer}_`);
    } else if (mode === 'createfile') {
        process.stdout.write(`${C.B}${C.fg.green}New file name: ${C.R}${inputBuffer}_`);
    } else if (mode === 'createfolder') {
        process.stdout.write(`${C.B}${C.fg.green}New folder name: ${C.R}${inputBuffer}_`);
    } else if (statusMsg) {
        process.stdout.write(`${C.B}${C.Rv} ${statusMsg} ${C.R}`);
    } else if (mode === 'explorer') {
        const hints = 'a:New File | d:New Folder | Enter:Open | ←:Back | Esc:Editor';
        process.stdout.write(`${C.fg.green}${hints}${C.R}`);
    } else {
        const hints = 'Ctrl+E:Explorer | Ctrl+S:Save | Ctrl+O:Open | Ctrl+F:Search | Ctrl+Q:Quit';
        process.stdout.write(`${C.fg.green}${hints}${C.R}`);
    }
    
    if (mode === 'explorer') {
        process.stdout.write(`\x1b[${explorerIndex - explorerScrollTop + HEADER + 1};1H`);
    } else if (mode === 'createfile' || mode === 'createfolder') {
        // Cursor at the bottom prompt
    } else {
        const expOff = showExplorer ? EXPLORER_WIDTH : 0;
        process.stdout.write(`\x1b[${cursorRow - scrollTop + HEADER + 1};${expOff + LINE_NUM_WIDTH + 1 + (cursorCol - scrollLeft)}H`);
    }
}

// --- Input ---
let inputBuffer = '';

function handleKeypress(str, key) {
    if (mode === 'createfile' || mode === 'createfolder') {
        if (key.name === 'escape') { mode = 'explorer'; inputBuffer = ''; render(); return; }
        if (key.name === 'return') {
            const name = inputBuffer.trim();
            if (name) {
                const fullPath = path.join(explorerDir, name);
                try {
                    if (mode === 'createfile') {
                        if (!fs.existsSync(fullPath)) {
                            fs.writeFileSync(fullPath, '', 'utf8');
                            showStatus(`Created file: ${name}`);
                        } else showStatus('File already exists');
                    } else {
                        if (!fs.existsSync(fullPath)) {
                            fs.mkdirSync(fullPath, { recursive: true });
                            showStatus(`Created folder: ${name}`);
                        } else showStatus('Folder already exists');
                    }
                    updateExplorer(explorerDir);
                } catch (e) {
                    showStatus(`Error: ${e.message}`);
                }
            }
            inputBuffer = '';
            mode = 'explorer';
            render();
            return;
        }
        if (key.name === 'backspace') { inputBuffer = inputBuffer.slice(0, -1); render(); return; }
        if (str && str.length >= 1 && !key.ctrl && !key.meta) { inputBuffer += str; render(); return; }
        return;
    }

    if (mode === 'explorer') {
        if (key.name === 'escape' || (key.ctrl && key.name === 'e')) { mode = 'edit'; render(); return; }
        if (key.name === 'up') { explorerIndex = Math.max(0, explorerIndex - 1); scrollExplorer(); render(); return; }
        if (key.name === 'down') { explorerIndex = Math.min(explorerFiles.length - 1, explorerIndex + 1); scrollExplorer(); render(); return; }
        if (key.name === 'return') {
            const f = explorerFiles[explorerIndex];
            if (f.isDirectory) {
                updateExplorer(f.path);
                explorerIndex = 0;
                explorerScrollTop = 0;
            } else {
                if (dirty && !confirmDirty('Discard unsaved changes?')) return;
                loadFile(f.path);
                mode = 'edit';
            }
            render();
            return;
        }
        if (key.name === 'left') {
            updateExplorer(path.join(explorerDir, '..'));
            explorerIndex = 0;
            explorerScrollTop = 0;
            render();
            return;
        }
        if (str === 'a') { mode = 'createfile'; inputBuffer = ''; render(); return; }
        if (str === 'd') { mode = 'createfolder'; inputBuffer = ''; render(); return; }
        return;
    }

    if (mode === 'search') {
        if (key.name === 'escape') { mode = 'edit'; render(); return; }
        if (key.name === 'return') { findNext(searchDir); mode = 'edit'; render(); return; }
        if (key.name === 'up' || (key.ctrl && key.name === 'r')) { findNext(-1); render(); return; }
        if (key.name === 'down') { findNext(1); render(); return; }
        if (key.name === 'backspace') { searchStr = searchStr.slice(0, -1); render(); return; }
        if (str && str.length === 1) { searchStr += str; render(); return; }
        return;
    }
    if (mode === 'gotoline') {
        if (key.name === 'escape') { mode = 'edit'; render(); return; }
        if (key.name === 'return') {
            const n = parseInt(inputBuffer, 10);
            if (!isNaN(n) && n >= 1 && n <= lines.length) {
                cursorRow = n - 1;
                cursorCol = 0;
                scrollToCursor();
                showStatus(`Jumped to line ${n}`);
            }
            inputBuffer = '';
            mode = 'edit';
            render();
            return;
        }
        if (key.name === 'backspace') { inputBuffer = inputBuffer.slice(0, -1); render(); return; }
        if (/^\d$/.test(str)) { inputBuffer += str; render(); return; }
        return;
    }
    if (mode === 'open') {
        if (key.name === 'escape') { mode = 'edit'; render(); return; }
        if (key.name === 'return') {
            const p = (inputBuffer.trim() || inputBuffer).replace(/^["']|["']$/g, '');
            if (p) {
                const full = path.isAbsolute(p) ? p : path.join(process.cwd(), p);
                if (fs.existsSync(full) && fs.statSync(full).isDirectory()) {
                    updateExplorer(full);
                    showExplorer = true;
                    mode = 'explorer';
                } else if (fs.existsSync(full) && fs.statSync(full).isFile()) {
                    loadFile(full);
                } else {
                    filePath = path.resolve(full);
                    lines = [''];
                    dirty = true;
                    cursorRow = 0;
                    cursorCol = 0;
                    showStatus('New file: ' + path.basename(filePath));
                }
            }
            inputBuffer = '';
            if (mode === 'open') mode = 'edit';
            render();
            return;
        }
        if (key.name === 'backspace') { inputBuffer = inputBuffer.slice(0, -1); render(); return; }
        if (str && str.length >= 1) { inputBuffer += str; render(); return; }
        return;
    }

    // Edit mode
    if (key.ctrl && key.name === 'e') {
        if (!showExplorer) {
            showExplorer = true;
            updateExplorer(explorerDir);
        }
        mode = 'explorer';
        render();
        return;
    }
    if (key.ctrl && key.name === 'q') {
        if (dirty) { showStatus('Unsaved changes. Ctrl+S to save, then Ctrl+Q to quit.', true); return; }
        quit();
        return;
    }
    if (key.ctrl && key.name === 's') { saveFile(); return; }
    if (key.ctrl && key.name === 'o') { mode = 'open'; inputBuffer = filePath ? path.dirname(filePath) + path.sep : process.cwd() + path.sep; render(); return; }
    if (key.ctrl && key.name === 'f') { mode = 'search'; searchStr = ''; searchDir = 1; render(); return; }
    if (key.ctrl && key.name === 'g') { mode = 'gotoline'; inputBuffer = (cursorRow + 1).toString(); render(); return; }
    if (key.ctrl && key.name === 'z') { undo(); return; }
    if (key.ctrl && key.name === 'y') { redo(); return; }
    if (key.ctrl && key.name === 'n') { newFile(); return; }
    if (key.ctrl && key.name === 'c') {
        clipboard = lines[cursorRow];
        showStatus('Line copied');
        return;
    }
    if (key.ctrl && key.name === 'v' && clipboard) {
        pushUndo();
        const line = lines[cursorRow];
        lines[cursorRow] = line.slice(0, cursorCol) + clipboard + line.slice(cursorCol);
        cursorCol += clipboard.length;
        dirty = true;
        showStatus('Pasted');
        render();
        return;
    }

    if (key.name === 'up') { cursorRow = Math.max(0, cursorRow - 1); cursorCol = Math.min(cursorCol, lines[cursorRow].length); scrollToCursor(); render(); return; }
    if (key.name === 'down') { cursorRow = Math.min(lines.length - 1, cursorRow + 1); cursorCol = Math.min(cursorCol, lines[cursorRow].length); scrollToCursor(); render(); return; }
    if (key.name === 'left') { cursorCol = Math.max(0, cursorCol - 1); scrollToCursor(); render(); return; }
    if (key.name === 'right') { cursorCol = Math.min(lines[cursorRow].length, cursorCol + 1); scrollToCursor(); render(); return; }
    if (key.name === 'home') { cursorCol = 0; scrollToCursor(); render(); return; }
    if (key.name === 'end') { cursorCol = lines[cursorRow].length; scrollToCursor(); render(); return; }
    if (key.name === 'pageup') { cursorRow = Math.max(0, cursorRow - editHeight()); scrollToCursor(); render(); return; }
    if (key.name === 'pagedown') { cursorRow = Math.min(lines.length - 1, cursorRow + editHeight()); scrollToCursor(); render(); return; }

    if (key.name === 'backspace') { deleteChar(); render(); return; }
    if (key.name === 'delete') { deleteForward(); render(); return; }
    if (key.name === 'return') { insertNewline(); scrollToCursor(); render(); return; }
    if (key.name === 'tab') { insertTab(); scrollToCursor(); render(); return; }

    if (str && str.length >= 1 && !key.ctrl && !key.meta) {
        insertChar(str);
        scrollToCursor();
        render();
    }
}

function quit() {
    process.stdout.write('\x1b[?25h\x1b[?1000l\x1b[?1002l\x1b[?1006l');
    process.exit(0);
}

function main() {
    const arg = process.argv[2];
    if (arg) {
        const p = path.resolve(arg);
        if (fs.existsSync(p)) {
            if (fs.statSync(p).isDirectory()) {
                updateExplorer(p);
                showExplorer = true;
                mode = 'explorer';
            } else {
                loadFile(p);
            }
        } else {
            lines = [''];
            filePath = p;
            dirty = true;
            showStatus('New file (will save to ' + path.basename(p) + ')');
        }
    }

    process.stdout.write('\x1b[?25l');
    if (process.stdin.isTTY) {
        process.stdin.setRawMode(true);
        process.stdout.write('\x1b[?1000h\x1b[?1006h');
    }
    process.stdin.setEncoding('utf8');

    const keyStream = new Readable({ read() {} });
    keyStream.setEncoding('utf8');
    keyStream.isTTY = process.stdin.isTTY;

    let stdinBuffer = '';
    process.stdin.on('data', (data) => {
        stdinBuffer += data.toString();
        
        // 1. Aggressively strip SGR Mouse sequences (\x1b[<...m/M)
        // These are the most common source of "garbage" text
        stdinBuffer = stdinBuffer.replace(/\x1b\[<(\d+);(\d+);(\d+)([mM])/g, (match, btn, x, y, type) => {
            const button = parseInt(btn, 10);
            const mx = parseInt(x, 10);
            const my = parseInt(y, 10);
            
            // Only handle "Press" events (Type 'M') for clicking/scrolling
            if (type === 'M') {
                if (button === 0) { // Left click
                    if (showExplorer && mx <= EXPLORER_WIDTH) {
                        const explorerRow = my - HEADER - 1;
                        if (explorerRow >= 0) {
                            const newIdx = explorerScrollTop + explorerRow;
                            if (newIdx < explorerFiles.length) {
                                explorerIndex = newIdx;
                                mode = 'explorer';
                                render();
                            }
                        }
                    } else {
                        const expOff = showExplorer ? EXPLORER_WIDTH : 0;
                        const contentLeft = expOff + LINE_NUM_WIDTH + 2;
                        const editRow = my - HEADER - 1;
                        const editCol = mx - contentLeft;
                        if (editRow >= 0 && editCol >= 0) {
                            const newRow = Math.min(lines.length - 1, scrollTop + editRow);
                            cursorRow = newRow;
                            cursorCol = Math.min(lines[newRow].length, Math.max(0, scrollLeft + editCol));
                            if (mode === 'explorer') mode = 'edit';
                            scrollToCursor();
                            render();
                        }
                    }
                } else if (button === 64) { // Scroll Up
                    scrollTop = Math.max(0, scrollTop - 3);
                    render();
                } else if (button === 65) { // Scroll Down
                    scrollTop = Math.min(Math.max(0, Math.max(0, lines.length - editHeight())), scrollTop + 3);
                    render();
                }
            }
            return ''; // Always remove from buffer, including releases ('m')
        });
        
        // 2. Strip traditional X11 mouse and other tracking sequences
        stdinBuffer = stdinBuffer.replace(/\x1b\[M[\x20-\xff]{3}/g, '');
        stdinBuffer = stdinBuffer.replace(/\x1b\[[IOm]/g, ''); // Focus and other noise

        // 3. Forward to keyStream only when we have a stable buffer
        if (stdinBuffer.length > 0) {
            const lastEsc = stdinBuffer.lastIndexOf('\x1b');
            if (lastEsc === -1) {
                // No escape sequence in progress, safe to push all
                keyStream.push(stdinBuffer);
                stdinBuffer = '';
            } else {
                // Potential escape sequence at the end
                const tail = stdinBuffer.slice(lastEsc);
                let isComplete = false;
                
                if (tail.length > 2 && tail.startsWith('\x1b[')) {
                    // CSI sequence: ends with 0x40-0x7E
                    if (/[\x40-\x7E]/.test(tail.slice(2))) isComplete = true;
                } else if (tail.length > 1 && !tail.startsWith('\x1b[')) {
                    // Alt+Key or simple ESC sequence
                    isComplete = true;
                } else if (tail === '\x1b') {
                    // Pure ESC key - might need a timeout to distinguish from sequence
                    // For simplicity, we wait a bit or push if no more data comes
                }

                if (isComplete) {
                    keyStream.push(stdinBuffer);
                    stdinBuffer = '';
                } else if (stdinBuffer.length > 32) {
                    // Buffer too long, likely not a valid sequence
                    keyStream.push(stdinBuffer);
                    stdinBuffer = '';
                }
            }
        }
    });

    readline.emitKeypressEvents(keyStream);
    keyStream.on('keypress', handleKeypress);
    process.stdout.on('resize', () => { scrollToCursor(); render(); });

    process.on('SIGINT', () => {
        if (dirty) showStatus('Use Ctrl+Q to quit (save with Ctrl+S first)');
        else quit();
    });

    render();
}

main();
