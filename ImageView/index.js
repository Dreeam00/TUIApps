#!/usr/bin/env node

import { createRequire } from 'node:module';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

// SEA環境では process.execPath を使って外部の node_modules を探す
const require = createRequire(process.cwd() + '/index.js');

const sharp = require('sharp');
import chalk from 'chalk';
import terminalSize from 'terminal-size';
import { Command } from 'commander';

const program = new Command();

program
    .name('viu-node')
    .description('A TUI image viewer inspired by viu, built with Node.js')
    .version('1.0.0')
    .argument('<image>', 'Path to the image file')
    .option('-w, --width <number>', 'Width of the rendered image in characters')
    .option('-h, --height <number>', 'Height of the rendered image in characters (half-blocks)')
    .action(async (imagePath, options) => {
        try {
            const { columns, rows } = terminalSize();

            // Load image metadata
            const image = sharp(imagePath);
            const metadata = await image.metadata();

            // Calculate dimensions
            let width = options.width ? parseInt(options.width) : columns;
            let height = options.height ? parseInt(options.height) : null;

            if (!height) {
                // Maintain aspect ratio. 
                const aspectRatio = metadata.width / metadata.height;
                // Each terminal row = 2 vertical pixels (half-blocks).
                // Terminal characters are typically 2x taller than they are wide.
                // To maintain physical aspect ratio, we need to halve the row count.
                height = Math.floor((width / aspectRatio) / 2);
            }

            // Resize image
            // We need height * 2 pixels because each character shows 2 pixels vertically
            const resizedImageBuffer = await image
                .resize(width, height * 2, {
                    fit: 'fill'
                })
                .toColorspace('srgb')
                .removeAlpha()
                .raw()
                .toBuffer();

            const { channels } = metadata;
            const pixelData = new Uint8Array(resizedImageBuffer);

            let output = '';
            for (let y = 0; y < height; y++) {
                for (let x = 0; x < width; x++) {
                    const topIdx = (y * 2 * width + x) * 3;
                    const bottomIdx = ((y * 2 + 1) * width + x) * 3;

                    const tr = pixelData[topIdx];
                    const tg = pixelData[topIdx + 1];
                    const tb = pixelData[topIdx + 2];

                    const br = pixelData[bottomIdx];
                    const bg = pixelData[bottomIdx + 1];
                    const bb = pixelData[bottomIdx + 2];

                    // Use half-block character ▄ (U+2584)
                    // Top pixel = background, Bottom pixel = foreground
                    output += chalk.rgb(br, bg, bb).bgRgb(tr, tg, tb)('▄');
                }
                output += '\n';
            }

            process.stdout.write(output);
        } catch (error) {
            console.error(chalk.red('Error:'), error.message);
            process.exit(1);
        }
    });

program.parse();
