# Compressoft

Advanced TUI Compression Suite. A modern, mouse-driven terminal interface for managing archives.

## Features

- **Dashboard Interface**: Central hub for staging files and managing tasks.
- **Mouse Support**: Full click, scroll, and hover interaction (SGR Mouse Mode).
- **Staging Area**: Select multiple files from different locations before compressing.
- **Archive Inspector**: Peek inside `.zip` files without extracting them.
- **History**: Keep track of your recent compression and extraction tasks.
- **No Dependencies**: Runs with standard Node.js and PowerShell.

## Usage

1. Run `node index.js` (or use the batch loop).
2. **Dashboard**:
   - Click `+ ADD FILES` to open the file picker.
   - Click `INSPECT ARCHIVE` to view zip contents.
   - Click `COMPRESS STAGED` to create an archive from your list.
3. **File Browser**:
   - Click folders to navigate.
   - Click files to select them.
   - Use Mouse Wheel to scroll.
4. **Viewer**:
   - View file sizes and structure inside zips.
   - Click `EXTRACT ALL` to unzip.

## Requirements
- Node.js
- Windows (PowerShell required for zip operations)
- Terminal with Mouse Support (Windows Terminal, VSCode, etc.)
