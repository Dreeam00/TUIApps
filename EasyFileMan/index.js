const fs = require('fs');
const path = require('path');
const readline = require('readline');
const { exec } = require('child_process');

// --- Configuration & Constants ---
const COLORS = {
    reset: '\x1b[0m',
    bright: '\x1b[1m',
    dim: '\x1b[2m',
    reverse: '\x1b[7m',
    fg: {
        blue: '\x1b[34m',
        cyan: '\x1b[36m',
        white: '\x1b[37m',
        yellow: '\x1b[33m',
        green: '\x1b[32m',
        magenta: '\x1b[35m',
    }
};

const ICONS = {
    dir: '📁',
    parent: '⬆️ ',
    file: '📄',
    image: '🖼️ ',
    code: '📜',
    archive: '📦',
    exe: '⚙️ ',
    error: '❌'
};

const EXT_MAP = {
    '.js': ICONS.code, '.ts': ICONS.code, '.py': ICONS.code, '.html': ICONS.code, '.css': ICONS.code, '.json': ICONS.code,
    '.png': ICONS.image, '.jpg': ICONS.image, '.jpeg': ICONS.image, '.gif': ICONS.image, '.svg': ICONS.image,
    '.zip': ICONS.archive, '.rar': ICONS.archive, '.7z': ICONS.archive, '.tar': ICONS.archive, '.gz': ICONS.archive,
    '.exe': ICONS.exe, '.bat': ICONS.exe, '.sh': ICONS.exe
};

// --- State ---
let currentDir = process.cwd();
let files = [];
let selectedIndex = 0;
let lastClickTime = 0;
let statusMessage = '';
let statusTimer = null;
let mode = 'nav'; // 'nav' or 'input'
let inputBuffer = '';
let inputType = ''; // 'file' or 'folder'

const HEADER_OFFSET = 4;
const terminalHeight = () => process.stdout.rows - HEADER_OFFSET - 1;

// --- Helper Functions ---
function getIcon(file) {
    if (file.name === '..') return ICONS.parent;
    if (file.isDir) return ICONS.dir;
    const ext = path.extname(file.name).toLowerCase();
    return EXT_MAP[ext] || ICONS.file;
}

function formatSize(bytes) {
    if (typeof bytes !== 'number' || isNaN(bytes)) return '-';
    if (bytes === 0) return '0 B';
    const k = 1024;
    const sizes = ['B', 'KB', 'MB', 'GB', 'TB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return parseFloat((bytes / Math.pow(k, i)).toFixed(1)) + ' ' + sizes[i];
}

function formatDate(date) {
    if (!(date instanceof Date) || isNaN(date)) return '-';
    return date.toISOString().replace(/T/, ' ').replace(/\..+/, '');
}

function showStatus(msg) {
    statusMessage = msg;
    if (statusTimer) clearTimeout(statusTimer);
    statusTimer = setTimeout(() => {
        statusMessage = '';
        render();
    }, 3000);
    render();
}

function setMode(newMode, type = '') {
    mode = newMode;
    if (mode === 'input') {
        inputType = type;
        inputBuffer = '';
        // Disable mouse reporting during input to avoid escape sequences in buffer
        process.stdout.write('\x1b[?1000l');
    } else {
        // Re-enable mouse reporting for navigation
        process.stdout.write('\x1b[?1000h');
    }
    render();
}

function createItem() {
    if (!inputBuffer) {
        setMode('nav');
        return;
    }

    const fullPath = path.join(currentDir, inputBuffer);
    try {
        if (inputType === 'file') {
            if (fs.existsSync(fullPath)) {
                showStatus(`Error: File already exists.`);
            } else {
                fs.writeFileSync(fullPath, '');
                showStatus(`File created: ${inputBuffer}`);
            }
        } else if (inputType === 'folder') {
            if (fs.existsSync(fullPath)) {
                showStatus(`Error: Folder already exists.`);
            } else {
                fs.mkdirSync(fullPath, { recursive: true });
                showStatus(`Folder created: ${inputBuffer}`);
            }
        }
    } catch (err) {
        showStatus(`Error: ${err.message}`);
    }

    inputBuffer = '';
    setMode('nav');
    loadFiles();
}function openItem(item) {
    if (!item) return;
    const fullPath = path.resolve(currentDir, item.name);

    if (item.isDir) {
        currentDir = fullPath;
        selectedIndex = 0;
        loadFiles();
        render();
    } else {
        const ext = path.extname(item.name).toLowerCase();
        const isImage = ['.png', '.jpg', '.jpeg', '.gif', '.svg'].includes(ext);
        const isCode = ['.js', '.ts', '.py', '.html', '.css', '.json', '.txt'].includes(ext);

        let command;
        if (isImage) {
            // Try to find the viewer in the same directory (for exe) or in sibling directory (for development)
            let viewerDir = path.join(__dirname, "..", "ImageView");
            if (!fs.existsSync(viewerDir)) {
                viewerDir = path.join(__dirname, "ImageView");
            }
            if (!fs.existsSync(viewerDir)) {
                // Fallback for when they are all in the same 'apps' folder
                viewerDir = __dirname;
            }
            
            const viewerJs = path.join(viewerDir, "index.js");
            const viewerExe = path.join(viewerDir, "imageview.exe");
            
            const useExe = fs.existsSync(viewerExe);

            const tempBat = path.join(viewerDir, "imageview_loop.bat");
            const batContent = `
@echo off
:loop
${useExe ? `"${viewerExe}"` : `node "${viewerJs}"`} "${fullPath}"
ver >nul
choice /c 1X /n /m "Press 1 to restart, any other key to exit"
if errorlevel 2 (
    exit
)
if errorlevel 1 goto loop

`;
            fs.writeFileSync(tempBat, batContent);

            command = `start "" /d "${viewerDir}" cmd /c "${tempBat}"`;
        
        } else if(isCode){
            let editorDir = path.join(__dirname, "..", "Texedit");
            if (!fs.existsSync(editorDir)) {
                editorDir = path.join(__dirname, "Texedit");
            }
            if (!fs.existsSync(editorDir)) {
                editorDir = __dirname;
            }

            const editorJs = path.join(editorDir, "index.js");
            const editorExe = path.join(editorDir, "texedit.exe");
            const useExe = fs.existsSync(editorExe);

            const tempBat2 = path.join(editorDir, "texedit_loop.bat");
            const batContent2 = `
@echo off
:loop
${useExe ? `"${editorExe}"` : `node "${editorJs}"`} "${fullPath}"
`;
            fs.writeFileSync(tempBat2, batContent2);

            command = `start "" /d "${editorDir}" cmd /c "${tempBat2}"`;
        
        } else {
            command = `start "" "${fullPath}"`;
        }

        showStatus(`Opening: ${item.name}...`);
        exec(command, (err) => {
            if (err) showStatus(`Error: Could not open file.`);
        });
    }
}
function copyPath(item) {
    if (!item) return;
    const fullPath = path.resolve(currentDir, item.name);
    const command = `echo ${fullPath} | clip`;
    exec(command, (err) => {
        if (err) showStatus(`Error: Could not copy path.`);
        else showStatus(`Path copied to clipboard!`);
    });
}

function openTerminal() {
    const command = `start cmd /k "cd /d ${currentDir}"`;
    showStatus(`Opening terminal...`);
    exec(command, (err) => {
        if (err) showStatus(`Error: Could not open terminal.`);
    });
}

function goUp() {
    const parent = path.dirname(currentDir);
    if (parent !== currentDir) {
        currentDir = parent;
        selectedIndex = 0;
        loadFiles();
        render();
    }
}

function loadFiles() {
    try {
        const rawNames = fs.readdirSync(currentDir);
        const parentDir = path.dirname(currentDir);

        files = [];
        if (parentDir !== currentDir) {
            files.push({ name: '..', isDir: true, size: '-', mtime: '-' });
        }

        rawNames.forEach(name => {
            const fullPath = path.join(currentDir, name);
            try {
                const stats = fs.statSync(fullPath);
                files.push({
                    name,
                    isDir: stats.isDirectory(),
                    size: stats.isDirectory() ? '-' : stats.size,
                    mtime: stats.mtime
                });
            } catch (e) {
                files.push({ name, isDir: false, size: NaN, mtime: NaN });
            }
        });

        files.sort((a, b) => {
            if (a.name === '..') return -1;
            if (b.name === '..') return 1;
            if (a.isDir && !b.isDir) return -1;
            if (!a.isDir && b.isDir) return 1;
            return a.name.localeCompare(b.name);
        });

        if (files.length === 0) {
            files.push({ name: '(Empty)', isDir: false, size: 0, mtime: new Date() });
        }

        if (selectedIndex >= files.length) selectedIndex = Math.max(0, files.length - 1);
    } catch (err) {
        files = [{ name: 'Error: ' + err.message, isDir: false, size: 0, mtime: new Date() }];
    }
}

function render() {
    const width = process.stdout.columns;
    const height = terminalHeight();

    process.stdout.write('\x1b[2J\x1b[H');
    process.stdout.write(`${COLORS.bright}${COLORS.fg.cyan} ✨ EasyFileMan v5.0 ${COLORS.reset} | ${COLORS.dim}${currentDir}${COLORS.reset}\n\n`);

    const nameColWidth = Math.floor(width * 0.5);
    const sizeColWidth = 10;
    const dateColWidth = 20;

    process.stdout.write(`${COLORS.bright}${COLORS.fg.yellow}${'  Name'.padEnd(nameColWidth)} ${'Size'.padStart(sizeColWidth)}   ${'Modified'}${COLORS.reset}\n`);
    process.stdout.write(`${COLORS.dim}${'-'.repeat(width)}${COLORS.reset}\n`);

    const start = Math.max(0, selectedIndex - Math.floor(height / 2));
    const end = Math.min(files.length, start + height);

    for (let i = start; i < end; i++) {
        const file = files[i];
        const isSelected = i === selectedIndex;
        const style = isSelected ? COLORS.reverse : '';
        const color = file.isDir ? COLORS.fg.blue : COLORS.fg.white;
        const prefix = isSelected ? '>' : ' ';
        const icon = getIcon(file);

        let name = file.isDir && file.name !== '..' ? `[${file.name}]` : file.name;
        if (name.length > nameColWidth - 6) name = name.substring(0, nameColWidth - 9) + '...';

        const namePart = (prefix + icon + ' ' + name).padEnd(nameColWidth);
        const sizePart = formatSize(file.size).padStart(sizeColWidth);
        const datePart = formatDate(file.mtime).padStart(dateColWidth);

        process.stdout.write(`${style}${color}${namePart} ${sizePart}   ${datePart}${COLORS.reset}\n`);
    }

    process.stdout.write(`\x1b[${process.stdout.rows};1H`);
    if (mode === 'input') {
        const prompt = inputType === 'file' ? 'New File: ' : 'New Folder: ';
        process.stdout.write(`${COLORS.bright}${COLORS.fg.magenta}${prompt}${inputBuffer}${COLORS.reset}\x1b[K`);
    } else if (statusMessage) {
        process.stdout.write(`${COLORS.bright}${COLORS.reverse}${statusMessage}${COLORS.reset}\x1b[K`);
    } else {
        process.stdout.write(`${COLORS.fg.green}Enter: Open | Alt+Up: Up | f: New File | d: New Folder | c: Copy | t: Term | q: Quit${COLORS.reset}\x1b[K`);
    }
}

function handleInput() {
    readline.emitKeypressEvents(process.stdin);
    if (process.stdin.isTTY) {
        process.stdin.setRawMode(true);
        // Only 1000h (click/release) and 1006h (SGR) - removing 1003h (move)
        process.stdout.write('\x1b[?1000h\x1b[?1006h');
    }

    process.stdin.on('data', (data) => {
        if (mode !== 'nav') return;
        const str = data.toString();
        // Mouse handling remains same, but 1003h is gone so less noise
        const mouseMatch = str.match(/\x1b\[<(\d+);(\d+);(\d+)([mM])/);
        if (mouseMatch) {
            const [_full, buttonStr, x, y, type] = mouseMatch;
            const button = parseInt(buttonStr);

            if (type === 'M') {
                if (button === 0) { // Left click
                    const row = parseInt(y);
                    const height = terminalHeight();
                    const start = Math.max(0, selectedIndex - Math.floor(height / 2));
                    const clickedIndex = start + (row - HEADER_OFFSET); // Adjusted calculation

                    if (clickedIndex >= 0 && clickedIndex < files.length) {
                        const now = Date.now();
                        if (clickedIndex === selectedIndex && (now - lastClickTime < 500)) {
                            openItem(files[clickedIndex]);
                        } else {
                            selectedIndex = clickedIndex;
                            render();
                        }
                        lastClickTime = now;
                    }
                } else if (button === 64) { // Scroll Up
                    if (selectedIndex > 0) {
                        selectedIndex--;
                        render();
                    }
                } else if (button === 65) { // Scroll Down
                    if (selectedIndex < files.length - 1) {
                        selectedIndex++;
                        render();
                    }
                }
            }
        }
    });

    process.stdin.on('keypress', (str, key) => {
        if (!key) return;
        const height = terminalHeight();

        if (mode === 'input') {
            if (key.name === 'return') {
                createItem();
            } else if (key.name === 'escape') {
                setMode('nav');
            } else if (key.name === 'backspace') {
                inputBuffer = inputBuffer.slice(0, -1);
                render();
            } else if (str && str.length === 1 && !key.ctrl && !key.meta && str.charCodeAt(0) >= 32) {
                inputBuffer += str;
                render();
            }
            return;
        }

        if (key.name === 'q' || (key.ctrl && key.name === 'c')) {
            process.stdout.write('\x1b[?1000l\x1b[?1003l\x1b[?1006l\x1b[?25h');
            process.exit();
        } else if (key.name === 'up') {
            if (selectedIndex > 0) selectedIndex--;
        } else if (key.name === 'down') {
            if (selectedIndex < files.length - 1) selectedIndex++;
        } else if (key.name === 'pageup') {
            selectedIndex = Math.max(0, selectedIndex - height);
        } else if (key.name === 'pagedown') {
            selectedIndex = Math.min(files.length - 1, selectedIndex + height);
        } else if (key.name === 'home') {
            selectedIndex = 0;
        } else if (key.name === 'end') {
            selectedIndex = files.length - 1;
        } else if (key.name === 'return') {
            openItem(files[selectedIndex]);
        } else if (key.name === 'backspace' || (key.meta && key.name === 'up')) {
            goUp();
        } else if (key.name === 'c') {
            copyPath(files[selectedIndex]);
        } else if (key.name === 't') {
            openTerminal();
        } else if (key.name === 'f') {
            setMode('input', 'file');
        } else if (key.name === 'd') {
            setMode('input', 'folder');
        }
        render();
    });

    process.stdout.on('resize', render);
}

process.on('SIGINT', () => {
    process.stdout.write('\x1b[?1000l\x1b[?1003l\x1b[?1006l\x1b[?25h');
    process.exit();
});

process.stdout.write('\x1b[?25l');
loadFiles();
render();
handleInput();
