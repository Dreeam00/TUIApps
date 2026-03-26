import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { render, Text, Box, useInput, useApp } from 'ink';
import TextInput from 'ink-text-input';
import Spinner from 'ink-spinner';
import { GoogleGenerativeAI } from '@google/generative-ai';
import * as dotenv from 'dotenv';
import path from 'path';
import fs from 'fs';
import clipboard from 'clipboardy';
import { JSDOM } from 'jsdom';
import { execa } from 'execa';
import mime from 'mime-types';

// .envファイルの読み込み
dotenv.config({ path: path.resolve(process.cwd(), '.env') });

const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY || '');
const SESSIONS_DIR = path.join(process.cwd(), 'sessions');
const MEMORY_FILE = path.join(process.cwd(), 'memory.json');

const COMMANDS = [
    '/file', '/model', '/copy', '/clear', '/exit', '/help',
    '/save', '/load', '/sessions', '/remember', '/forget', '/memories',
    '/web', '/image', '/shell'
];

const AVAILABLE_MODELS = [
    'gemini-flash-latest',
    'gemini-2.0-flash',
    'gemini-1.5-pro',
    'gemini-1.5-flash'
];

type Message = {
	role: 'user' | 'model' | 'system' | 'function';
	text: string;
    timestamp?: string;
};

// --- Helper Functions (復活) ---

const fetchWebPage = async (url: string) => {
    try {
        const dom = await JSDOM.fromURL(url);
        const reader = new JSDOM(dom.serialize()).window.document.body;
        const scripts = reader.getElementsByTagName('script');
        while(scripts.length > 0) scripts[0].parentNode?.removeChild(scripts[0]);
        const styles = reader.getElementsByTagName('style');
        while(styles.length > 0) styles[0].parentNode?.removeChild(styles[0]);
        return reader.textContent?.replace(/\s+/g, ' ').trim().slice(0, 10000) || "No content found.";
    } catch (e: any) {
        return `Failed to fetch URL: ${e.message}`;
    }
};

const loadImage = (filePath: string) => {
    try {
        const absolutePath = path.resolve(process.cwd(), filePath);
        const mimeType = mime.lookup(absolutePath) || 'image/jpeg';
        const data = fs.readFileSync(absolutePath).toString('base64');
        return { mimeType, data };
    } catch (e: any) {
        throw new Error(`Failed to load image: ${e.message}`);
    }
};

const executeShell = async (cmd: string) => {
    try {
        const { stdout, stderr } = await execa(cmd, { shell: true });
        return stdout || stderr;
    } catch (e: any) {
        return `Command failed: ${e.message}`;
    }
};

const App = () => {
	const [input, setInput] = useState('');
	const [messages, setMessages] = useState<Message[]>([]);
	const [isLoading, setIsLoading] = useState(false);
    const [currentModelName, setCurrentModelName] = useState('gemini-flash-latest');
    const [status, setStatus] = useState('Ready (Interactive Mode 🎮)');
    const [memory, setMemory] = useState<string[]>([]);
    const [suggestions, setSuggestions] = useState<string[]>([]);
    const [pendingToolCall, setPendingToolCall] = useState<{ name: string, args: any } | null>(null);

    const [selection, setSelection] = useState<{
        items: string[];
        index: number;
        title: string;
        onSelect: (item: string) => void;
    } | null>(null);

	const { exit } = useApp();

    useEffect(() => {
        if (!fs.existsSync(SESSIONS_DIR)) fs.mkdirSync(SESSIONS_DIR);
        if (fs.existsSync(MEMORY_FILE)) {
            try { setMemory(JSON.parse(fs.readFileSync(MEMORY_FILE, 'utf-8'))); } catch (e) {}
        }
    }, []);

    const model = useMemo(() => {
        const memoryContext = memory.length > 0 ? `\n\n[USER INFO]:\n${memory.join('\n')}` : '';
        const today = new Date().toLocaleDateString('ja-JP');
        return genAI.getGenerativeModel({ 
            model: currentModelName,
            systemInstruction: `あなたは極めて優秀なAIアシスタントです。日本語で回答してください。今日の日は ${today} です。最近の情報については必ず \`read_web_page\` を使用してください。`,
            tools: [
                {
                    functionDeclarations: [
                        {
                            name: "read_web_page",
                            description: "Reads a web page from a URL.",
                            parameters: { type: "OBJECT" as any, properties: { url: { type: "STRING" as any } }, required: ["url"] }
                        },
                        {
                            name: "run_shell_command",
                            description: "Runs a shell command. ASK FOR CONFIRMATION.",
                            parameters: { type: "OBJECT" as any, properties: { command: { type: "STRING" as any } }, required: ["command"] }
                        }
                    ]
                }
            ]
        });
    }, [currentModelName, memory]);

    useEffect(() => {
        if (input.startsWith('/')) {
            const matches = COMMANDS.filter(cmd => cmd.startsWith(input.split(' ')[0]));
            setSuggestions(matches);
        } else setSuggestions([]);
    }, [input]);

    const handleChat = async (prompt: string, imagePart?: { mimeType: string, data: string }) => {
        setIsLoading(true);
        setStatus('Thinking...');
		try {
            const historyForApi = messages
                .filter(m => m.role !== 'system' && m.role !== 'function')
                .map(m => ({
                    role: m.role as 'user' | 'model',
                    parts: [{ text: m.text }]
                }));

			const chat = model.startChat({ history: historyForApi });
            
            let result;
            if (imagePart) {
                result = await chat.sendMessage([{ text: prompt }, { inlineData: { mimeType: imagePart.mimeType, data: imagePart.data } }]);
            } else {
                result = await chat.sendMessage(prompt);
            }

            const response = await result.response;
            const functionCalls = response.functionCalls();

            if (functionCalls && functionCalls.length > 0) {
                const call = functionCalls[0];
                if (call.name === 'read_web_page') {
                    setStatus(`Web: ${call.args.url}...`);
                    const content = await fetchWebPage(call.args.url as string);
                    const res2 = await chat.sendMessage([{ functionResponse: { name: 'read_web_page', response: { content } } }]);
                    setMessages(prev => [...prev, { role: 'model', text: res2.response.text(), timestamp: new Date().toLocaleTimeString() }]);
                } else if (call.name === 'run_shell_command') {
                    setPendingToolCall({ name: call.name, args: call.args });
                    setMessages(prev => [...prev, { role: 'system', text: `⚠️ Run command: ${call.args.command}? (y/n)` }]);
                    setIsLoading(false);
                    return;
                }
            } else {
                setMessages(prev => [...prev, { role: 'model', text: response.text(), timestamp: new Date().toLocaleTimeString() }]);
            }
            setStatus('Ready');
		} catch (error: any) {
            setStatus(`Error: ${error.message}`);
			setMessages(prev => [...prev, { role: 'model', text: `Error: ${error.message}` }]);
		} finally {
            if (!pendingToolCall) setIsLoading(false);
		}
    };

    const runCommand = useCallback(async (cmd: string) => {
        const fullCmd = cmd.trim();
        if (!fullCmd) return;

        if (pendingToolCall) {
            if (fullCmd.toLowerCase() === 'y') {
                const out = await executeShell(pendingToolCall.args.command);
                setMessages(prev => [...prev, { role: 'system', text: `Output:\n${out}` }]);
                setPendingToolCall(null);
                handleChat(`コマンドを実行しました。結果は:\n${out}`);
            } else {
                setPendingToolCall(null);
                setStatus('Cancelled');
            }
            return;
        }

        if (fullCmd === '/exit') exit();
        if (fullCmd === '/clear') { setMessages([]); setStatus('Cleared'); return; }

        if (fullCmd === '/model') {
            setSelection({
                title: "Select AI Model:",
                items: AVAILABLE_MODELS,
                index: 0,
                onSelect: (m) => { setCurrentModelName(m); setStatus(`Switched to ${m}`); setSelection(null); }
            });
            return;
        }

        if (fullCmd.startsWith('/web ')) {
            const url = fullCmd.replace('/web ', '').trim();
            const content = await fetchWebPage(url);
            handleChat(`URL: ${url} を読んで要約してください:\n${content}`);
            return;
        }

        if (fullCmd.startsWith('/image ')) {
            const p = fullCmd.replace('/image ', '').trim();
            try {
                const img = loadImage(p);
                handleChat("この画像について説明してください。", img);
            } catch (e: any) { setStatus(`Error: ${e.message}`); }
            return;
        }

        setMessages(prev => [...prev, { role: 'user', text: fullCmd, timestamp: new Date().toLocaleTimeString() }]);
        handleChat(fullCmd);
    }, [messages, currentModelName, pendingToolCall, exit]);

    useInput((inputStr, key) => {
        if (key.escape || (key.ctrl && inputStr === 'c')) exit();
        if (selection) {
            if (key.upArrow) setSelection(prev => prev ? { ...prev, index: Math.max(0, prev.index - 1) } : null);
            else if (key.downArrow) setSelection(prev => prev ? { ...prev, index: Math.min(prev.items.length - 1, prev.index + 1) } : null);
            else if (key.return) selection.onSelect(selection.items[selection.index]);
        }
    });

	return (
		<Box flexDirection="column" padding={1} minHeight={20}>
			<Box borderStyle="double" borderColor="cyan" paddingX={1} justifyContent="space-between" marginBottom={1}>
				<Text bold color="cyan">🎮 GemAI Interactive v2.1</Text>
				<Text color="gray">{currentModelName}</Text>
			</Box>

			<Box flexDirection="column" flexGrow={1}>
				{messages.slice(-8).map((msg, index) => (
					<Box key={index} marginBottom={1} flexDirection="column">
                        <Box justifyContent="space-between">
                            <Text color={msg.role === 'user' ? 'green' : msg.role === 'system' ? 'yellow' : 'blue'} bold>
                                {msg.role === 'user' ? '👤 User' : msg.role === 'system' ? '⚙️ System' : '🤖 Gemini'}
                            </Text>
                            <Text color="gray" dimColor>[{msg.timestamp || '-'}]</Text>
                        </Box>
						<Box paddingLeft={2} borderStyle="single" borderColor="dim" borderLeft borderRight={false} borderTop={false} borderBottom={false}>
                            <Text>{msg.text}</Text>
                        </Box>
					</Box>
				))}
				{isLoading && <Box paddingLeft={2}><Text color="cyan"><Spinner type="dots" /> AI is thinking...</Text></Box>}
			</Box>

            {selection && (
                <Box flexDirection="column" borderStyle="round" borderColor="yellow" paddingX={1} marginY={1}>
                    <Text bold color="yellow">{selection.title}</Text>
                    {selection.items.map((item, i) => (
                        <Text key={item} color={i === selection.index ? 'cyan' : 'white'}>
                            {i === selection.index ? ' > ' : '   '} {item}
                        </Text>
                    ))}
                </Box>
            )}

            {suggestions.length > 0 && !selection && (
                <Box paddingX={1} borderStyle="single" borderColor="gray" borderBottom={false}>
                    {suggestions.map((s, idx) => <Text key={s} color={idx === 0 ? "cyan" : "gray"}> {s} </Text>)}
                </Box>
            )}

            <Box paddingX={1} backgroundColor={pendingToolCall ? "red" : "gray"}>
                <Text color="white" bold> STATUS: </Text>
                <Text color="white">{status}</Text>
            </Box>

			<Box borderStyle="single" borderColor="magenta" paddingX={1}>
				<Text color="magenta">❯ </Text>
				{!selection ? (
                    <TextInput value={input} onChange={setInput} onSubmit={(val) => { setInput(''); runCommand(val); }} />
                ) : (
                    <Text color="gray italic">Please make a choice above...</Text>
                )}
			</Box>
		</Box>
	);
};

render(<App />);
