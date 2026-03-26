import React, { useState, useEffect } from 'react';
import { render, Box, Text, useInput, useApp } from 'ink';
import { execa } from 'execa';
import path from 'path';
import fs from 'fs';

const APPS = [
  { name: 'Calcer', dir: 'Calcer', command: 'npm start' },
  { name: 'Compressoft', dir: 'Compressoft', command: 'npm start' },
  { name: 'EasyFileMan', dir: 'EasyFileMan', command: 'node index.js' },
  { name: 'GemAI', dir: 'GemAI', command: 'npm start' },
  { name: 'ImageView', dir: 'ImageView', command: 'node index.js', note: '(Needs image path)' },
  { name: 'TextEdit', dir: 'Texedit', command: 'node index.js welcome.md' },
];

const Launcher = () => {
  const [selectedIndex, setSelectedIndex] = useState(0);
  const { exit } = useApp();

  useInput((input, key) => {
    if (key.upArrow) {
      setSelectedIndex((prev) => (prev > 0 ? prev - 1 : APPS.length - 1));
    }
    if (key.downArrow) {
      setSelectedIndex((prev) => (prev < APPS.length - 1 ? prev + 1 : 0));
    }
    if (key.return) {
      const app = APPS[selectedIndex];
      launchApp(app);
    }
    if (input === 'q') {
      exit();
    }
  });

  const launchApp = async (app: typeof APPS[0]) => {
    const fullDir = path.resolve('..', app.dir);
    
    // Clear screen before launching
    process.stdout.write('\x1b[2J\x1b[H');
    
    try {
      const [cmd, ...args] = app.command.split(' ');
      await execa(cmd, args, {
        cwd: fullDir,
        stdio: 'inherit',
      });
    } catch (error) {
      // Ignore errors from the app itself (e.g. SIGINT)
    }

    // Clear screen after returning
    process.stdout.write('\x1b[2J\x1b[H');
  };

  return (
    <Box flexDirection="column" padding={1} borderStyle="round" borderColor="cyan">
      <Box marginBottom={1}>
        <Text bold color="yellow">🚀 ShorTUI Launcher</Text>
      </Box>
      
      {APPS.map((app, index) => (
        <Box key={app.name}>
          <Text color={index === selectedIndex ? 'cyan' : 'white'}>
            {index === selectedIndex ? ' > ' : '   '}
            {app.name.padEnd(15)}
            <Text dimColor> {app.note || ''}</Text>
          </Text>
        </Box>
      ))}

      <Box marginTop={1} flexDirection="column">
        <Text dimColor>─────────────────────────</Text>
        <Text dimColor>↑/↓: Navigate | Enter: Launch | q: Quit</Text>
      </Box>
    </Box>
  );
};

render(<Launcher />);
